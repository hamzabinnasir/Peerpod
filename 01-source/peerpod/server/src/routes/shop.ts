import express, { Router, type Request } from 'express';
import { z } from 'zod';
import { audit, bad, checkPassword, forbidden, HttpError, notFound, rateLimit, requireRole } from '../auth.ts';
import { config } from '../config.ts';
import { one, q, tx, type Db } from '../db.ts';
import { h, parse, uuid } from '../http.ts';
import { queueEmail } from '../mailer.ts';
import { createCheckout, paymentsConfigured, platformFee, refund, verifyStripeSignature } from '../providers/payments.ts';
import { publish } from '../realtime.ts';
import { createAlert } from '../services.ts';

// School shop. Rules:
//  - Parents buy; children never see products or prices.
//  - Children see only items their school marks as REQUIRED ("Your school needs")
//    and can tap "Let my parent know". No browsing, no promotions.
//  - The school is the seller (its own Stripe account); Peerpod is the platform.

export const shop = Router();
const me = (req: Request) => req.session!.subjectId;
export const money = (c: number) => `$${(c / 100).toFixed(2)}`;

const variantKey = (option?: string | null, colour?: string | null) =>
  option && colour ? `${option}|${colour}` : option || colour || '';

function itemAvailableQty(it: { stock_qty: number | null; variant_stocks?: Record<string, number> | null }, option?: string | null, colour?: string | null): number | null {
  const key = variantKey(option, colour);
  if (it.variant_stocks && key && typeof it.variant_stocks[key] === 'number') {
    return it.variant_stocks[key];
  }
  return it.stock_qty;
}

async function restoreOrderStock(orderId: string, db: Db) {
  const lines = await q<{ item_id: string | null; option: string | null; colour: string | null; qty: number }>(
    `SELECT item_id, option, colour, qty FROM order_items WHERE order_id = $1 AND item_id IS NOT NULL`,
    [orderId],
    db,
  );
  for (const l of lines) {
    const it = await one<{ id: string; stock_qty: number | null; variant_stocks: Record<string, number> | null }>(
      `SELECT id, stock_qty, variant_stocks FROM shop_items WHERE id = $1 FOR UPDATE`,
      [l.item_id],
      db,
    );
    if (!it) continue;
    const key = variantKey(l.option, l.colour);
    if (it.variant_stocks && key && typeof it.variant_stocks[key] === 'number') {
      const next = { ...it.variant_stocks, [key]: it.variant_stocks[key] + l.qty };
      const total = Object.values(next).reduce((s, n) => s + n, 0);
      await q(`UPDATE shop_items SET variant_stocks = $2::jsonb, stock_qty = $3, low_stock_alerted_at = NULL WHERE id = $1`, [it.id, JSON.stringify(next), total], db);
    } else if (it.stock_qty !== null) {
      await q(`UPDATE shop_items SET stock_qty = stock_qty + $2, low_stock_alerted_at = NULL WHERE id = $1`, [it.id, l.qty], db);
    }
  }
}

// A coupon use is counted when the order is created; cancelling (or an
// abandoned checkout expiring) must give the use back, otherwise a limited
// coupon is exhausted by orders that were never paid for.
export async function releaseOrderCoupon(order: { school_id: string; coupon_code: string | null }, db: Db) {
  if (!order.coupon_code) return;
  await q(
    `UPDATE shop_coupons SET uses_count = GREATEST(0, uses_count - 1)
      WHERE school_id = $1 AND upper(code) = upper($2)`,
    [order.school_id, order.coupon_code],
    db,
  );
}

// Checkout sessions that were never paid: after 24 hours the order is
// cancelled, stock is restored and any coupon use is released. Run by jobs.
export async function expireAbandonedOrders(olderThanHours = 24): Promise<number> {
  const stale = await q<{ id: string; school_id: string; coupon_code: string | null }>(
    `SELECT id, school_id, coupon_code FROM orders
      WHERE status = 'pending_payment' AND created_at < now() - ($1 || ' hours')::interval
      ORDER BY created_at LIMIT 200`,
    [String(olderThanHours)],
  );
  let expired = 0;
  for (const o of stale) {
    const done = await tx(async (db) => {
      const r = await one(
        `UPDATE orders SET status = 'cancelled', cancelled_at = now(),
           cancel_reason = 'Checkout not completed', updated_at = now()
          WHERE id = $1 AND status = 'pending_payment' RETURNING id`,
        [o.id],
        db,
      );
      if (!r) return false; // paid in the meantime
      await restoreOrderStock(o.id, db);
      await releaseOrderCoupon(o, db);
      return true;
    });
    if (done) expired++;
  }
  return expired;
}

// Schools a child belongs to, via their classes.
const childSchools = (param: string) => `SELECT DISTINCT t.school_id FROM class_enrolments e JOIN classes cl ON cl.id = e.class_id JOIN teachers t ON t.id = cl.teacher_id WHERE e.child_id = ${param} AND t.school_id IS NOT NULL`;

// ---------- Child: "Your school needs" ----------
shop.get(
  '/child/school-needs',
  requireRole('child'),
  h(async (req) =>
    q(
      `SELECT i.id, i.name, i.description, i.category, i.due_date, s.name AS school, r.created_at IS NOT NULL AS asked_parent
         FROM shop_items i JOIN schools s ON s.id = i.school_id
         LEFT JOIN shop_requests r ON r.item_id = i.id AND r.child_id = $1
        WHERE i.required AND i.active AND s.shop_enabled AND i.school_id IN (${childSchools('$1')})
          AND (i.class_id IS NULL OR i.class_id IN (SELECT class_id FROM class_enrolments WHERE child_id = $1))
        ORDER BY i.due_date NULLS LAST, i.name`,
      [me(req)],
    ),
  ),
);

shop.post(
  '/child/school-needs/:itemId/ask',
  requireRole('child'),
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    const itemId = parse(uuid, req.params.itemId);
    const item = await one(
      `SELECT i.id, i.name, i.due_date, s.name AS school FROM shop_items i JOIN schools s ON s.id = i.school_id
        WHERE i.id = $1 AND i.required AND i.active AND i.school_id IN (${childSchools('$2')})`,
      [itemId, me(req)],
    );
    if (!item) throw new HttpError(403, 'not_required', 'Only things your school needs can be sent to your parent.');
    const ins = await one(`INSERT INTO shop_requests (child_id, item_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING 1`, [me(req), itemId]);
    if (ins) {
      const c = await one<{ parent_id: string; first_name: string }>(`SELECT parent_id, first_name FROM children WHERE id = $1`, [me(req)]);
      const due = item.due_date ? ` (due ${new Date(item.due_date).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })})` : '';
      await createAlert({ parentId: c!.parent_id, childId: me(req), kind: 'account', action: `${c!.first_name} let you know ${item.school} needs: ${item.name}${due}.`, nextStep: 'See it in the School tab.', email: false });
    }
  }),
);

// ---------- Parent: browse, order, pay ----------
shop.get(
  '/parent/shop',
  requireRole('parent'),
  h(async (req) => {
    const schools = await q(
      `SELECT DISTINCT s.id, s.name, s.abn, s.shop_enabled, s.delivery_enabled, s.delivery_fee_cents, s.pickup_instructions, s.pickup_times FROM children c JOIN class_enrolments e ON e.child_id = c.id JOIN classes cl ON cl.id = e.class_id
         JOIN teachers t ON t.id = cl.teacher_id JOIN schools s ON s.id = t.school_id WHERE c.parent_id = $1`,
      [me(req)],
    );
    const ids = schools.map((s) => s.id);
    const items = await q(
      `SELECT i.id, i.school_id, i.name, i.description, i.category, i.price_cents, i.options, i.colours, i.stock_qty, i.low_stock_threshold, i.variant_stocks,
              i.required, i.due_date, i.allergens, cl.name AS class_name
         FROM shop_items i LEFT JOIN classes cl ON cl.id = i.class_id WHERE i.school_id = ANY($1::uuid[]) AND i.active ORDER BY i.required DESC, i.category, i.name`,
      [ids],
    );
    const children = await q(
      `SELECT DISTINCT c.id, c.first_name, t.school_id FROM children c JOIN class_enrolments e ON e.child_id = c.id JOIN classes cl ON cl.id = e.class_id JOIN teachers t ON t.id = cl.teacher_id WHERE c.parent_id = $1`,
      [me(req)],
    );
    const requests = await q(
      `SELECT r.item_id, r.created_at, c.first_name AS child_name, c.id AS child_id FROM shop_requests r JOIN children c ON c.id = r.child_id AND c.parent_id = $1
        WHERE NOT EXISTS (SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.child_id = r.child_id AND oi.item_id = r.item_id AND o.status IN ('paid','ready','collected','out_for_delivery','delivered'))`,
      [me(req)],
    );
    return {
      schools: schools.filter((s) => s.shop_enabled).map((s) => ({ ...s, items: items.filter((i) => i.school_id === s.id), children: children.filter((c) => c.school_id === s.id) })),
      requests,
      paymentsLive: paymentsConfigured(),
    };
  }),
);

// Face ID fallback: confirm the parent's password before sensitive actions.
shop.post(
  '/parent/confirm-password',
  requireRole('parent'),
  rateLimit(10, 15 * 60_000),
  h(async (req) => {
    const { password } = parse(z.object({ password: z.string() }), req.body);
    const p = await one<{ password_hash: string }>(`SELECT password_hash FROM parents WHERE id = $1`, [me(req)]);
    if (!p || !(await checkPassword(password, p.password_hash))) throw new HttpError(401, 'bad_password', 'That password is not right.');
    return { ok: true };
  }),
);

shop.post(
  '/parent/orders',
  requireRole('parent'),
  rateLimit(20, 60 * 60_000),
  h(async (req) => {
    const b = parse(
      z.object({
        childId: uuid,
        items: z
          .array(
            z.object({
              itemId: uuid,
              option: z.string().max(40).optional(),
              colour: z.string().max(40).optional(),
              qty: z.number().int().min(1).max(20),
            }),
          )
          .min(1)
          .max(30),
        couponCode: z.string().trim().max(40).optional(),
        fulfilmentMode: z.enum(['pickup', 'delivery']).default('pickup'),
        pickupNotes: z.string().trim().max(200).optional(),
        deliveryAddress: z
          .object({
            line1: z.string().trim().min(3).max(120),
            suburb: z.string().trim().min(2).max(60),
            state: z.enum(['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'NT', 'ACT']),
            postcode: z.string().trim().regex(/^\d{4}$/, 'must be a 4-digit postcode'),
            notes: z.string().trim().max(200).optional(),
          })
          .optional(),
      }),
      req.body,
    );

    const child = await one(`SELECT id, first_name FROM children WHERE id = $1 AND parent_id = $2`, [b.childId, me(req)]);
    if (!child) throw notFound('Child not found');
    const items = await q(`SELECT * FROM shop_items WHERE id = ANY($1::uuid[]) AND active`, [b.items.map((i) => i.itemId)]);
    if (items.length !== new Set(b.items.map((i) => i.itemId)).size) throw bad('unavailable', 'One of these items is no longer available.');
    const schoolIds = new Set(items.map((i) => i.school_id));
    if (schoolIds.size !== 1) throw bad('one_school', 'Please order from one school at a time.');
    const schoolId = [...schoolIds][0];
    const school = await one(`SELECT * FROM schools WHERE id = $1`, [schoolId]);
    const enrolled = await one(`SELECT 1 FROM (${childSchools('$1')}) x WHERE x.school_id = $2`, [b.childId, schoolId]);
    if (!school?.shop_enabled || !enrolled) throw forbidden("This school's shop isn't available for this child.");
    // Home delivery (Phase 2): only where the school has switched it on, and
    // only with a complete Australian address. The fee is the school's flat
    // delivery fee, added to the order total below.
    if (b.fulfilmentMode === 'delivery' && !school.delivery_enabled) {
      throw bad('pickup_only', "Home delivery isn't available from this school yet. Please use school pickup.");
    }
    if (b.fulfilmentMode === 'delivery' && !b.deliveryAddress) {
      throw bad('delivery_address', 'Please add a delivery address (street, suburb, state and postcode).');
    }
    const deliveryFee = b.fulfilmentMode === 'delivery' ? (school.delivery_fee_cents ?? 0) : 0;
    const lines = b.items.map((l) => {
      const it = items.find((i) => i.id === l.itemId)!;
      if (it.options.length && !it.options.includes(l.option ?? '')) throw bad('option', `Please choose an option for ${it.name}.`);
      if (it.colours?.length && !it.colours.includes(l.colour ?? '')) throw bad('colour', `Please choose a colour for ${it.name}.`);
      return {
        itemId: it.id,
        name: it.name,
        option: it.options.length ? l.option! : null,
        colour: it.colours?.length ? l.colour! : null,
        qty: l.qty,
        unitCents: it.price_cents,
      };
    });
    const subtotal = lines.reduce((s, l) => s + l.unitCents * l.qty, 0);
    const parent = await one<{ email: string }>(`SELECT email FROM parents WHERE id = $1`, [me(req)]);

    if (!paymentsConfigured() && config.isProd) throw new HttpError(503, 'payments_unavailable', 'Payments are not available right now.');
    if (paymentsConfigured() && !school.stripe_account_id) throw new HttpError(503, 'school_not_ready', "This school hasn't finished setting up payments yet.");

    const lowStockAlerts: { itemName: string; remaining: number }[] = [];
    const { orderId, total, discountCents, fee } = await tx(async (db) => {
      // Check and decrement inventory atomically.
      for (const l of lines) {
        const it = await one<{ id: string; name: string; stock_qty: number | null; low_stock_threshold: number; variant_stocks: Record<string, number> | null; low_stock_alerted_at: string | null }>(
          `SELECT id, name, stock_qty, low_stock_threshold, variant_stocks, low_stock_alerted_at FROM shop_items WHERE id = $1 FOR UPDATE`,
          [l.itemId],
          db,
        );
        if (!it) throw bad('unavailable', 'Item no longer available.');
        const avail = itemAvailableQty(it, l.option, l.colour);
        if (avail !== null && avail < l.qty) {
          throw bad('out_of_stock', avail === 0 ? `${it.name} is out of stock.` : `Only ${avail} left for ${it.name}.`);
        }
        const key = variantKey(l.option, l.colour);
        let remaining: number | null = null;
        if (it.variant_stocks && key && typeof it.variant_stocks[key] === 'number') {
          const next = { ...it.variant_stocks, [key]: it.variant_stocks[key] - l.qty };
          remaining = Object.values(next).reduce((s, n) => s + n, 0);
          await q(`UPDATE shop_items SET variant_stocks = $2::jsonb, stock_qty = $3 WHERE id = $1`, [it.id, JSON.stringify(next), remaining], db);
        } else if (it.stock_qty !== null) {
          remaining = it.stock_qty - l.qty;
          await q(`UPDATE shop_items SET stock_qty = $2 WHERE id = $1`, [it.id, remaining], db);
        }
        if (remaining !== null && remaining <= it.low_stock_threshold && !it.low_stock_alerted_at) {
          await q(`UPDATE shop_items SET low_stock_alerted_at = now() WHERE id = $1`, [it.id], db);
          lowStockAlerts.push({ itemName: it.name, remaining });
        }
      }

      // Coupon validation.
      let discount = 0;
      let appliedCode: string | null = null;
      if (b.couponCode) {
        const c = await one<{ id: string; code: string; discount_percent: number | null; discount_cents: number | null; max_uses: number | null; uses_count: number; expires_at: string | null; active: boolean }>(
          `SELECT * FROM shop_coupons WHERE school_id = $1 AND upper(code) = upper($2) FOR UPDATE`,
          [schoolId, b.couponCode],
          db,
        );
        if (!c || !c.active) throw bad('bad_coupon', 'That coupon code is not valid.');
        if (c.expires_at && new Date(c.expires_at).getTime() < Date.now()) throw bad('bad_coupon', 'That coupon code has expired.');
        if (c.max_uses !== null && c.uses_count >= c.max_uses) throw bad('bad_coupon', 'That coupon code has reached its limit.');
        discount = c.discount_cents ? Math.min(subtotal, c.discount_cents) : Math.round((subtotal * (c.discount_percent ?? 0)) / 100);
        appliedCode = c.code;
        await q(`UPDATE shop_coupons SET uses_count = uses_count + 1 WHERE id = $1`, [c.id], db);
      }

      const finalTotal = Math.max(0, subtotal - discount) + deliveryFee;
      const feeAmt = platformFee(finalTotal);
      const o = await one(
        `INSERT INTO orders (school_id, parent_id, child_id, child_name, total_cents, platform_fee_cents, payment_provider, fulfilment_mode, pickup_notes, delivery_address, coupon_code, discount_cents, delivery_fee_cents, delivery_line1, delivery_suburb, delivery_state, delivery_postcode, delivery_note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
        [
          schoolId,
          me(req),
          b.childId,
          child.first_name,
          finalTotal,
          feeAmt,
          paymentsConfigured() ? 'stripe' : 'dev',
          b.fulfilmentMode,
          b.pickupNotes ?? null,
          b.deliveryAddress ? JSON.stringify(b.deliveryAddress) : null,
          appliedCode,
          discount,
          deliveryFee,
          b.fulfilmentMode === 'delivery' ? b.deliveryAddress!.line1 : null,
          b.fulfilmentMode === 'delivery' ? b.deliveryAddress!.suburb : null,
          b.fulfilmentMode === 'delivery' ? b.deliveryAddress!.state : null,
          b.fulfilmentMode === 'delivery' ? b.deliveryAddress!.postcode : null,
          b.fulfilmentMode === 'delivery' ? (b.deliveryAddress!.notes ?? null) : null,
        ],
        db,
      );
      for (const l of lines) {
        await q(
          `INSERT INTO order_items (order_id, item_id, name, option, colour, qty, unit_cents) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [o.id, l.itemId, l.name, l.option, l.colour, l.qty, l.unitCents],
          db,
        );
      }
      return { orderId: o.id as string, total: finalTotal, discountCents: discount, fee: feeAmt };
    });

    if (lowStockAlerts.length) {
      const staff = await q<{ id: string; email: string }>(`SELECT id, email FROM teachers WHERE school_id = $1 AND can_manage_shop`, [schoolId]);
      for (const al of lowStockAlerts) {
        for (const st of staff) {
          await queueEmail(st.email, `Low stock alert: ${al.itemName}`, `${al.itemName} at ${school.name} is down to ${al.remaining} remaining in stock.`, 'account');
        }
      }
      publish(staff.map((s) => s.id), { type: 'shop:update' });
    }

    await audit('parent', me(req), 'order_created', { orderId, total, discountCents });

    if (paymentsConfigured() && total > 0) {
      const checkoutLines = lines.map((l) => {
        const tag = [l.option, l.colour].filter(Boolean).join(', ');
        return { name: tag ? `${l.name} (${tag})` : l.name, unitCents: l.unitCents, qty: l.qty };
      });
      if (discountCents > 0) {
        // Apply proportional adjustment when discount is used so Stripe total matches order total.
        // The delivery fee is not discounted, so items are adjusted to total - deliveryFee.
        const ratio = (total - deliveryFee) / Math.max(1, subtotal);
        let allocated = 0;
        checkoutLines.forEach((cl, idx) => {
          if (idx === checkoutLines.length - 1) {
            cl.unitCents = Math.max(0, Math.round((total - deliveryFee - allocated) / cl.qty));
          } else {
            cl.unitCents = Math.max(0, Math.round(cl.unitCents * ratio));
            allocated += cl.unitCents * cl.qty;
          }
        });
      }
      if (deliveryFee > 0) checkoutLines.push({ name: 'Home delivery', unitCents: deliveryFee, qty: 1 });
      const s = await createCheckout({
        orderId,
        schoolStripeAccount: school.stripe_account_id,
        parentEmail: parent!.email,
        lines: checkoutLines,
        feeCents: fee,
        discountCents,
        passStripeFees: !!school.pass_stripe_fees,
      });
      await q(`UPDATE orders SET payment_ref = $2 WHERE id = $1`, [orderId, s.id]);
      return { orderId, status: 'pending_payment', checkoutUrl: s.url, totalCents: total, discountCents, deliveryFeeCents: deliveryFee, fulfilmentMode: b.fulfilmentMode };
    }
    // Development (or 100%-discounted free coupon): mark paid immediately.
    await markPaid(orderId, paymentsConfigured() ? 'free-coupon' : 'dev-' + orderId.slice(0, 8));
    return { orderId, status: 'paid', totalCents: total, discountCents, deliveryFeeCents: deliveryFee, fulfilmentMode: b.fulfilmentMode, simulated: !paymentsConfigured() };
  }),
);

shop.post(
  '/parent/orders/:id/cancel',
  requireRole('parent'),
  h(async (req) => {
    const orderId = parse(uuid, req.params.id);
    const b = parse(z.object({ reason: z.string().trim().max(200).optional() }), req.body ?? {});
    const o = await one(
      `SELECT o.*, s.name AS school, s.stripe_account_id, s.pass_stripe_fees, p.email, p.name AS parent_name
         FROM orders o JOIN schools s ON s.id = o.school_id LEFT JOIN parents p ON p.id = o.parent_id
        WHERE o.id = $1 AND o.parent_id = $2`,
      [orderId, me(req)],
    );
    if (!o) throw notFound('Order not found');
    if (!['pending_payment', 'paid', 'ready'].includes(o.status)) {
      throw bad('cannot_cancel', 'Only orders that have not been collected can be cancelled.');
    }
    const wasPaid = o.status === 'paid' || o.status === 'ready';
    if (wasPaid && o.payment_provider === 'stripe' && o.payment_ref?.startsWith('pi_') && o.total_cents > o.refunded_cents) {
      await refund(o.payment_ref, {
        amountCents: o.total_cents - o.refunded_cents,
        stripeAccount: o.pass_stripe_fees ? o.stripe_account_id : undefined,
      });
    }
    await tx(async (db) => {
      await q(
        `UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, refunded_cents = CASE WHEN $3 THEN total_cents ELSE refunded_cents END, updated_at = now() WHERE id = $1`,
        [o.id, b.reason ?? 'Cancelled by parent before collection', wasPaid],
        db,
      );
      await restoreOrderStock(o.id, db);
      await releaseOrderCoupon(o, db);
    });
    await audit('parent', me(req), 'order_cancelled', { orderId: o.id, wasPaid });
    const staff = await q<{ id: string }>(`SELECT id FROM teachers WHERE school_id = $1 AND can_manage_shop`, [o.school_id]);
    publish(staff.map((s) => s.id), { type: 'shop:update' });
    if (o.email && wasPaid) {
      await queueEmail(
        o.email,
        `Cancelled: ${o.child_name}'s ${o.school} order`,
        `Hi ${o.parent_name.split(' ')[0]},\n\nYour ${o.school} order for ${o.child_name} has been cancelled and ${money(o.total_cents)} will be refunded to your card within 5–10 business days.`,
        'account',
      );
    }
    return { status: 'cancelled', refunded: wasPaid };
  }),
);

shop.get(
  '/parent/orders',
  requireRole('parent'),
  h(async (req) => {
    const orders = await q(
      `SELECT o.id, o.status, o.total_cents, o.discount_cents, o.delivery_fee_cents, o.refunded_cents, o.coupon_code, o.fulfilment_mode, o.delivery_line1, o.delivery_suburb, o.delivery_state, o.delivery_postcode, o.delivery_note, o.child_name, o.created_at, o.paid_at, s.name AS school, s.pickup_instructions, s.pickup_times
         FROM orders o JOIN schools s ON s.id = o.school_id WHERE o.parent_id = $1 ORDER BY o.created_at DESC LIMIT 100`,
      [me(req)],
    );
    const lines = await q(`SELECT order_id, name, option, colour, qty, unit_cents FROM order_items WHERE order_id = ANY($1::uuid[])`, [orders.map((o) => o.id)]);
    return orders.map((o) => ({ ...o, items: lines.filter((l) => l.order_id === o.id) }));
  }),
);

export async function markPaid(orderId: string, paymentRef: string) {
  const o = await one(
    `UPDATE orders SET status = 'paid', paid_at = now(), payment_ref = $2, updated_at = now() WHERE id = $1 AND status = 'pending_payment' RETURNING *`,
    [orderId, paymentRef],
  );
  if (!o) return;
  const school = await one(`SELECT name, abn, pickup_instructions, pickup_times FROM schools WHERE id = $1`, [o.school_id]);
  const parent = await one<{ email: string; name: string }>(`SELECT email, name FROM parents WHERE id = $1`, [o.parent_id]);
  const lines = await q(`SELECT name, option, colour, qty, unit_cents FROM order_items WHERE order_id = $1`, [orderId]);
  if (parent) {
    const list = lines
      .map((l) => {
        const tag = [l.option, l.colour].filter(Boolean).join(', ');
        return `  ${l.qty} × ${l.name}${tag ? ` (${tag})` : ''}  ${money(l.unit_cents * l.qty)}`;
      })
      .join('\n');
    const discLine = o.discount_cents > 0 ? `\nDiscount (${o.coupon_code ?? 'coupon'}): -${money(o.discount_cents)}` : '';
    const deliveryLine = o.delivery_fee_cents > 0 ? `\nHome delivery: ${money(o.delivery_fee_cents)}` : '';
    const pickupDetail = [school!.pickup_times ? `Pickup times: ${school!.pickup_times}.` : '', school!.pickup_instructions ?? ''].filter(Boolean).join(' ');
    const fulfilLine = o.fulfilment_mode === 'delivery' ? `We'll let you know when your order is on its way to ${o.delivery_line1}, ${o.delivery_suburb} ${o.delivery_state} ${o.delivery_postcode}.` : `We'll let you know when it's ready to collect.${pickupDetail ? ` ${pickupDetail}` : ''}`;
    await queueEmail(
      parent.email,
      `Receipt: ${school!.name} order for ${o.child_name}`,
      `Hi ${parent.name.split(' ')[0]},\n\nThanks, your payment to ${school!.name} is complete.\n\n${list}${discLine}${deliveryLine}\n\nTotal paid: ${money(o.total_cents)} (GST included where applicable)\nSeller: ${school!.name}${school!.abn ? `, ABN ${school!.abn}` : ''}\nOrder: ${o.id.slice(0, 8).toUpperCase()}\n\n${fulfilLine} For refunds or questions, contact the school office.`,
      'account',
    );
  }
  const staff = await q<{ id: string }>(`SELECT id FROM teachers WHERE school_id = $1 AND can_manage_shop`, [o.school_id]);
  publish(staff.map((s) => s.id), { type: 'shop:update' });
}

// ---------- School shop staff ----------
async function shopStaff(teacherId: string) {
  const t = await one(`SELECT school_id, can_manage_shop, status FROM teachers WHERE id = $1`, [teacherId]);
  if (!t || t.status !== 'approved' || !t.can_manage_shop || !t.school_id) throw forbidden('You are not set up to manage the school shop.');
  return t.school_id as string;
}

shop.get(
  '/teacher/shop',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const school = await one(`SELECT id, name, abn, shop_enabled, pass_stripe_fees, delivery_enabled, delivery_fee_cents, pickup_instructions, pickup_times, stripe_account_id IS NOT NULL AS payments_ready FROM schools WHERE id = $1`, [schoolId]);
    const items = await q(`SELECT i.*, cl.name AS class_name FROM shop_items i LEFT JOIN classes cl ON cl.id = i.class_id WHERE i.school_id = $1 ORDER BY i.active DESC, i.category, i.name`, [schoolId]);
    const orders = await q(
      `SELECT id, status, total_cents, discount_cents, delivery_fee_cents, refunded_cents, coupon_code, fulfilment_mode, delivery_line1, delivery_suburb, delivery_state, delivery_postcode, delivery_note, child_name, created_at, paid_at
         FROM orders WHERE school_id = $1 AND status <> 'pending_payment' ORDER BY created_at DESC LIMIT 200`,
      [schoolId],
    );
    const lines = await q(`SELECT order_id, name, option, colour, qty FROM order_items WHERE order_id = ANY($1::uuid[])`, [orders.map((o) => o.id)]);
    const classes = await q(`SELECT cl.id, cl.name FROM classes cl JOIN teachers t ON t.id = cl.teacher_id WHERE t.school_id = $1 ORDER BY cl.name`, [schoolId]);
    const coupons = await q(`SELECT * FROM shop_coupons WHERE school_id = $1 ORDER BY created_at DESC`, [schoolId]);
    return { school, items, classes, coupons, paymentsLive: paymentsConfigured(), orders: orders.map((o) => ({ ...o, items: lines.filter((l) => l.order_id === o.id) })) };
  }),
);

// School shop staff can switch home delivery on/off and set the flat fee.
shop.patch(
  '/teacher/shop/settings',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const b = parse(
      z.object({
        deliveryEnabled: z.boolean().optional(),
        deliveryFeeCents: z.number().int().min(0).max(100_000).optional(),
        pickupInstructions: z.string().trim().max(500).nullable().optional(),
        pickupTimes: z.string().trim().max(200).nullable().optional(),
      }),
      req.body,
    );
    const s = await one(
      `UPDATE schools SET delivery_enabled = COALESCE($2, delivery_enabled), delivery_fee_cents = COALESCE($3, delivery_fee_cents),
         pickup_instructions = CASE WHEN $4 THEN $5 ELSE pickup_instructions END,
         pickup_times = CASE WHEN $6 THEN $7 ELSE pickup_times END
        WHERE id = $1 RETURNING id, delivery_enabled, delivery_fee_cents, pickup_instructions, pickup_times`,
      [schoolId, b.deliveryEnabled ?? null, b.deliveryFeeCents ?? null,
       b.pickupInstructions !== undefined, b.pickupInstructions || null,
       b.pickupTimes !== undefined, b.pickupTimes || null],
    );
    await audit('teacher', me(req), 'shop_delivery_settings', { schoolId, ...b });
    return s;
  }),
);

const itemBody = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).default(''),
  category: z.enum(['uniform', 'stationery', 'excursion', 'event', 'canteen', 'books', 'other']),
  priceCents: z.number().int().min(0).max(500_000),
  options: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  colours: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  stockQty: z.number().int().min(0).max(100_000).nullable().optional(),
  lowStockThreshold: z.number().int().min(0).max(10_000).default(5),
  variantStocks: z.record(z.string(), z.number().int().min(0).max(100_000)).nullable().optional(),
  required: z.boolean().default(false),
  classId: uuid.nullable().optional(),
  dueDate: z.string().date().nullable().optional(),
  allergens: z.string().trim().max(200).nullable().optional(),
  active: z.boolean().default(true),
});

shop.post(
  '/teacher/shop/items',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const b = parse(itemBody, req.body);
    if (b.category === 'canteen' && !b.allergens) throw bad('allergens', 'Canteen items need allergen information (write "None" if there are none).');
    if (b.classId && !(await one(`SELECT 1 FROM classes cl JOIN teachers t ON t.id = cl.teacher_id WHERE cl.id = $1 AND t.school_id = $2`, [b.classId, schoolId]))) throw notFound('Class not found');
    const stockTotal = b.variantStocks ? Object.values(b.variantStocks).reduce((s, n) => s + n, 0) : (b.stockQty ?? null);
    return one(
      `INSERT INTO shop_items (school_id, name, description, category, price_cents, options, colours, stock_qty, low_stock_threshold, variant_stocks, required, class_id, due_date, allergens, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [
        schoolId,
        b.name,
        b.description,
        b.category,
        b.priceCents,
        b.options,
        b.colours,
        stockTotal,
        b.lowStockThreshold,
        b.variantStocks ? JSON.stringify(b.variantStocks) : null,
        b.required,
        b.classId ?? null,
        b.dueDate ?? null,
        b.allergens ?? null,
        b.active,
      ],
    );
  }),
);

shop.patch(
  '/teacher/shop/items/:id',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const b = parse(
      z.object({
        active: z.boolean().optional(),
        priceCents: z.number().int().min(0).max(500_000).optional(),
        stockQty: z.number().int().min(0).max(100_000).nullable().optional(),
        lowStockThreshold: z.number().int().min(0).max(10_000).optional(),
        options: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
        colours: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
        variantStocks: z.record(z.string(), z.number().int().min(0).max(100_000)).nullable().optional(),
      }),
      req.body,
    );
    const id = parse(uuid, req.params.id);
    const cur = await one(`SELECT low_stock_threshold FROM shop_items WHERE id = $1 AND school_id = $2`, [id, schoolId]);
    if (!cur) throw notFound();
    const nextStock = b.variantStocks ? Object.values(b.variantStocks).reduce((s, n) => s + n, 0) : b.stockQty;
    const threshold = b.lowStockThreshold ?? cur.low_stock_threshold;
    const clearAlert = nextStock !== undefined && nextStock !== null && nextStock > threshold;
    await one(
      `UPDATE shop_items
          SET active = COALESCE($3, active),
              price_cents = COALESCE($4, price_cents),
              stock_qty = CASE WHEN $5::boolean THEN $6::int ELSE stock_qty END,
              low_stock_threshold = COALESCE($7, low_stock_threshold),
              options = COALESCE($8, options),
              colours = COALESCE($9, colours),
              variant_stocks = CASE WHEN $10::boolean THEN $11::jsonb ELSE variant_stocks END,
              low_stock_alerted_at = CASE WHEN $12::boolean THEN NULL ELSE low_stock_alerted_at END
        WHERE id = $1 AND school_id = $2 RETURNING id`,
      [
        id,
        schoolId,
        b.active ?? null,
        b.priceCents ?? null,
        nextStock !== undefined,
        nextStock ?? null,
        b.lowStockThreshold ?? null,
        b.options ?? null,
        b.colours ?? null,
        b.variantStocks !== undefined,
        b.variantStocks ? JSON.stringify(b.variantStocks) : null,
        clearAlert,
      ],
    );
  }),
);

shop.post(
  '/teacher/shop/orders/:id',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const b = parse(
      z.object({
        status: z.enum(['ready', 'collected', 'out_for_delivery', 'delivered', 'cancelled', 'refunded']),
        amountCents: z.number().int().min(1).optional(),
        reason: z.string().trim().max(200).optional(),
        deliveryNote: z.string().trim().max(200).optional(),
      }),
      req.body,
    );
    const o = await one(
      `SELECT o.*, p.email, p.name AS parent_name, s.name AS school, s.stripe_account_id, s.pass_stripe_fees, s.pickup_instructions, s.pickup_times
         FROM orders o LEFT JOIN parents p ON p.id = o.parent_id JOIN schools s ON s.id = o.school_id
        WHERE o.id = $1 AND o.school_id = $2`,
      [parse(uuid, req.params.id), schoolId],
    );
    if (!o) throw notFound();

    let refundAmt = 0;
    let nextStatus: string = b.status;

    if (b.status === 'refunded') {
      if (!['paid', 'ready', 'collected', 'out_for_delivery', 'delivered'].includes(o.status)) throw bad('not_paid', 'Only paid orders can be refunded.');
      const refundable = o.total_cents - (o.refunded_cents ?? 0);
      if (refundable <= 0) throw bad('already_refunded', 'This order has already been fully refunded.');
      refundAmt = b.amountCents ? Math.min(b.amountCents, refundable) : refundable;
      if (b.amountCents && b.amountCents > refundable) throw bad('over_refund', `Maximum refundable amount is ${money(refundable)}.`);
      if (o.payment_provider === 'stripe' && o.payment_ref?.startsWith('pi_')) {
        await refund(o.payment_ref, {
          amountCents: refundAmt,
          stripeAccount: o.pass_stripe_fees ? o.stripe_account_id : undefined,
        });
      }
      // Partial refund keeps order status unless full total has been refunded.
      nextStatus = (o.refunded_cents ?? 0) + refundAmt >= o.total_cents ? 'refunded' : o.status;
      await q(`UPDATE orders SET status = $2, refunded_cents = refunded_cents + $3, updated_at = now() WHERE id = $1`, [o.id, nextStatus, refundAmt]);
    } else if (b.status === 'cancelled') {
      if (!['pending_payment', 'paid', 'ready'].includes(o.status)) {
        throw bad('cannot_cancel', 'Collected or already refunded orders cannot be cancelled.');
      }
      const wasPaid = o.status === 'paid' || o.status === 'ready';
      refundAmt = wasPaid ? Math.max(0, o.total_cents - (o.refunded_cents ?? 0)) : 0;
      if (refundAmt > 0 && o.payment_provider === 'stripe' && o.payment_ref?.startsWith('pi_')) {
        await refund(o.payment_ref, {
          amountCents: refundAmt,
          stripeAccount: o.pass_stripe_fees ? o.stripe_account_id : undefined,
        });
      }
      await tx(async (db) => {
        await q(
          `UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, refunded_cents = refunded_cents + $3, updated_at = now() WHERE id = $1`,
          [o.id, b.reason ?? 'Cancelled by school staff', refundAmt],
          db,
        );
        await restoreOrderStock(o.id, db);
        await releaseOrderCoupon(o, db);
      });
    } else {
      // Pickup orders: paid -> ready -> collected.
      // Delivery orders: paid -> (ready) -> out_for_delivery -> delivered.
      if (b.status === 'ready' && o.status !== 'paid') throw bad('bad_transition', 'Only a paid order can be marked ready.');
      if (b.status === 'collected' && (o.fulfilment_mode !== 'pickup' || !['paid', 'ready'].includes(o.status))) {
        throw bad('bad_transition', 'Only a paid pickup order can be marked collected.');
      }
      if (b.status === 'out_for_delivery' && (o.fulfilment_mode !== 'delivery' || !['paid', 'ready'].includes(o.status))) {
        throw bad('bad_transition', 'Only a paid delivery order can go out for delivery.');
      }
      if (b.status === 'delivered' && (o.fulfilment_mode !== 'delivery' || o.status !== 'out_for_delivery')) {
        throw bad('bad_transition', 'Only an order that is out for delivery can be marked delivered.');
      }
      await q(
        `UPDATE orders SET status = $2, delivery_note = COALESCE($3, delivery_note),
           out_for_delivery_at = CASE WHEN $2 = 'out_for_delivery' THEN now() ELSE out_for_delivery_at END,
           delivered_at = CASE WHEN $2 = 'delivered' THEN now() ELSE delivered_at END,
           updated_at = now() WHERE id = $1`,
        [o.id, b.status, b.deliveryNote ?? null],
      );
    }

    await audit('teacher', me(req), `order_${b.status}`, { orderId: o.id, refundAmt });
    if (o.email && (b.status === 'ready' || b.status === 'out_for_delivery' || b.status === 'delivered' || b.status === 'refunded' || (b.status === 'cancelled' && refundAmt > 0))) {
      const subject =
        b.status === 'ready'
          ? o.fulfilment_mode === 'delivery'
            ? `${o.child_name}'s order is being prepared for delivery`
            : `${o.child_name}'s order is ready to collect`
          : b.status === 'out_for_delivery'
            ? `${o.child_name}'s order is on its way`
            : b.status === 'delivered'
              ? `${o.child_name}'s order has been delivered`
              : b.status === 'cancelled'
                ? `Cancelled: ${o.child_name}'s order`
                : `Refund for ${o.child_name}'s order`;
      const body =
        b.status === 'ready'
          ? o.fulfilment_mode === 'delivery'
            ? `Hi ${o.parent_name.split(' ')[0]},\n\nYour ${o.school} order for ${o.child_name} is being prepared for home delivery.`
            : `Hi ${o.parent_name.split(' ')[0]},\n\nYour ${o.school} order for ${o.child_name} is ready to collect.${o.pickup_times ? ` Pickup times: ${o.pickup_times}.` : ''}${o.pickup_instructions ? ` ${o.pickup_instructions}` : ' Please come to the school office.'}`
          : b.status === 'out_for_delivery'
            ? `Hi ${o.parent_name.split(' ')[0]},\n\nYour ${o.school} order for ${o.child_name} is on its way to ${o.delivery_line1}, ${o.delivery_suburb} ${o.delivery_state} ${o.delivery_postcode}.${b.deliveryNote ? `\n\n${b.deliveryNote}` : ''}`
            : b.status === 'delivered'
              ? `Hi ${o.parent_name.split(' ')[0]},\n\nYour ${o.school} order for ${o.child_name} has been delivered.`
          : b.status === 'cancelled'
            ? `Hi ${o.parent_name.split(' ')[0]},\n\n${o.school} cancelled ${o.child_name}'s order and refunded ${money(refundAmt)}. It can take 5–10 business days to reach your card.`
            : `Hi ${o.parent_name.split(' ')[0]},\n\n${o.school} has refunded ${money(refundAmt)} for ${o.child_name}'s order. It can take 5–10 business days to reach your card.`;
      await queueEmail(o.email, subject, body, 'account');
    }
    return { status: nextStatus, refundedCents: refundAmt };
  }),
);

// ---------- Shop coupons ----------
shop.post(
  '/teacher/shop/coupons',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const b = parse(
      z.object({
        code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,24}$/, '3–24 letters, numbers, - or _'),
        discountPercent: z.number().int().min(1).max(100).optional(),
        discountCents: z.number().int().min(50).max(500_000).optional(),
        maxUses: z.number().int().min(1).max(10_000).nullable().optional(),
        expiresAt: z.string().datetime().nullable().optional(),
      }),
      req.body,
    );
    if (!b.discountPercent && !b.discountCents) throw bad('discount', 'Provide either discountPercent or discountCents.');
    return one(
      `INSERT INTO shop_coupons (school_id, code, discount_percent, discount_cents, max_uses, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [schoolId, b.code, b.discountPercent ?? null, b.discountCents ?? null, b.maxUses ?? null, b.expiresAt ?? null],
    );
  }),
);

shop.patch(
  '/teacher/shop/coupons/:id',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    const r = await one(`UPDATE shop_coupons SET active = $3 WHERE id = $1 AND school_id = $2 RETURNING id`, [parse(uuid, req.params.id), schoolId, active]);
    if (!r) throw notFound();
  }),
);

// ---------- Sales, inventory & transaction reports ----------
shop.get(
  '/teacher/shop/reports',
  requireRole('teacher'),
  h(async (req) => {
    const schoolId = await shopStaff(me(req));
    const summary = await one(
      `SELECT count(*) FILTER (WHERE status <> 'pending_payment')::int AS total_orders,
              count(*) FILTER (WHERE status IN ('paid','ready','collected','out_for_delivery','delivered'))::int AS completed_orders,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled_orders,
              count(*) FILTER (WHERE status = 'refunded' OR refunded_cents > 0)::int AS refunded_orders,
              COALESCE(sum(total_cents) FILTER (WHERE status IN ('paid','ready','collected','out_for_delivery','delivered','refunded')), 0)::int AS gross_cents,
              COALESCE(sum(discount_cents) FILTER (WHERE status <> 'pending_payment'), 0)::int AS discount_cents,
              COALESCE(sum(refunded_cents), 0)::int AS refunded_cents,
              COALESCE(sum(platform_fee_cents) FILTER (WHERE status IN ('paid','ready','collected','out_for_delivery','delivered')), 0)::int AS platform_fee_cents
         FROM orders WHERE school_id = $1`,
      [schoolId],
    );
    const topItems = await q(
      `SELECT oi.name, SUM(oi.qty)::int AS units_sold, SUM(oi.qty * oi.unit_cents)::int AS revenue_cents
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.school_id = $1 AND o.status IN ('paid','ready','collected','out_for_delivery','delivered')
        GROUP BY oi.name ORDER BY units_sold DESC, revenue_cents DESC LIMIT 25`,
      [schoolId],
    );
    const lowStock = await q(
      `SELECT id, name, category, stock_qty, low_stock_threshold, variant_stocks
         FROM shop_items WHERE school_id = $1 AND active AND stock_qty IS NOT NULL AND stock_qty <= low_stock_threshold ORDER BY stock_qty ASC`,
      [schoolId],
    );
    const recentTransactions = await q(
      `SELECT id, status, total_cents, discount_cents, refunded_cents, coupon_code, child_name, payment_provider, created_at, paid_at
         FROM orders WHERE school_id = $1 AND status <> 'pending_payment' ORDER BY created_at DESC LIMIT 50`,
      [schoolId],
    );
    return {
      summary: { ...summary, net_cents: Math.max(0, (summary?.gross_cents ?? 0) - (summary?.refunded_cents ?? 0)) },
      topItems,
      lowStock,
      recentTransactions,
    };
  }),
);

// ---------- Stripe webhook + return pages ----------
// Mounted before the JSON body parser (needs the raw body for the signature).
export const paymentsWebhook = Router();
paymentsWebhook.post(
  '/webhooks/payments',
  express.raw({ type: '*/*', limit: '512kb' }),
  h(async (req) => {
    const raw = req.body as Buffer;
    if (!verifyStripeSignature(raw, req.header('stripe-signature'))) throw new HttpError(401, 'bad_signature', 'Invalid signature');
    const e = JSON.parse(raw.toString('utf8')) as { type: string; data: { object: { metadata?: { order_id?: string }; payment_intent?: string; payment_status?: string } } };
    if (e.type === 'checkout.session.completed' && e.data.object.payment_status === 'paid' && e.data.object.metadata?.order_id) {
      await markPaid(e.data.object.metadata.order_id, e.data.object.payment_intent ?? 'stripe');
    }
    return { received: true };
  }),
);

shop.get('/shop/paid', (_req, res) => res.type('html').send('<p style="font-family:sans-serif;font-size:18px;padding:24px">✅ Payment received. You can close this page and go back to Peerpod.</p>'));
shop.get('/shop/cancelled', (_req, res) => res.type('html').send('<p style="font-family:sans-serif;font-size:18px;padding:24px">Payment cancelled. Nothing was charged. You can go back to Peerpod.</p>'));
