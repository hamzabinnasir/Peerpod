import React, { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { get, patch, post } from '../api/client';
import { useLoad, useRealtime } from '../api/session';
import { Body, Button, Card, Empty, ErrorText, Field, Label, Pill, Scroll, useAction } from '../components/ui';
import { money, shortDate } from '../lib/plans';
import { colors, space } from '../lib/theme';

// School shop for staff the school has authorised: orders, inventory/variants,
// coupons, partial refunds, cancellations and sales/inventory reports.

const CATS = ['uniform', 'stationery', 'excursion', 'event', 'canteen', 'books', 'other'] as const;

export default function TeacherShop() {
  const d = useLoad(() => get<any>('/teacher/shop'));
  const reports = useLoad(() => get<any>('/teacher/shop/reports'));
  const [seg, setSeg] = useState<'orders' | 'items' | 'coupons' | 'reports'>('orders');
  const [f, setF] = useState({
    name: '',
    description: '',
    category: 'uniform' as (typeof CATS)[number],
    price: '',
    options: '',
    colours: '',
    stockQty: '',
    lowStockThreshold: '5',
    required: false,
    classId: null as string | null,
    dueDate: '',
    allergens: '',
  });
  const [partialRefunds, setPartialRefunds] = useState<Record<string, string>>({});
  const [deliveryFeeInput, setDeliveryFeeInput] = useState<string | null>(null);
  const [deliveryNotes, setDeliveryNotes] = useState<Record<string, string>>({});
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [pickupInstructions, setPickupInstructions] = useState<string | null>(null);
  const [pickupTimes, setPickupTimes] = useState<string | null>(null);
  const [couponForm, setCouponForm] = useState({ code: '', percent: '', fixedDollars: '', maxUses: '' });
  const a = useAction();

  useRealtime((e) => {
    if (e.type === 'shop:update') {
      d.reload();
      reports.reload();
    }
  });

  if (!d.data) return <Scroll><ErrorText>{d.error}</ErrorText></Scroll>;
  const { school, items, orders, classes, coupons = [], paymentsLive = false } = d.data;
  const livePayments = Boolean(school.payments_ready && paymentsLive);
  const open = orders.filter((o: any) => ['paid', 'ready', 'out_for_delivery'].includes(o.status));
  const deliveryFeeValue = deliveryFeeInput ?? ((school.delivery_fee_cents ?? 0) / 100).toFixed(2);

  const reloadAll = async () => {
    await Promise.all([d.reload(), reports.reload()]);
  };

  const saveDeliverySettings = (patchBody: { deliveryEnabled?: boolean; deliveryFeeCents?: number; pickupInstructions?: string | null; pickupTimes?: string | null }) =>
    a.run(async () => {
      setSettingsSaved(false);
      await patch('/teacher/shop/settings', patchBody);
      setSettingsSaved(true);
      await d.reload();
    });

  const saveDeliveryFee = () => {
    const cents = Math.round(Number(deliveryFeeValue) * 100);
    if (!Number.isFinite(cents) || cents < 0 || cents > 100_000) return a.setError('Enter a delivery fee between $0 and $1,000, e.g. 7.50');
    a.setError(null);
    saveDeliverySettings({ deliveryFeeCents: cents });
  };

  const orderAction = (o: any, status: string) =>
    a.run(async () => {
      const note = deliveryNotes[o.id]?.trim();
      await post(`/teacher/shop/orders/${o.id}`, { status, ...(note ? { deliveryNote: note } : {}) });
      setDeliveryNotes({ ...deliveryNotes, [o.id]: '' });
      await reloadAll();
    });

  const add = () =>
    a.run(async () => {
      const cents = Math.round(Number(f.price) * 100);
      if (!Number.isFinite(cents)) throw new Error('Enter a price, e.g. 35.00');
      const stockNum = f.stockQty.trim() ? Number(f.stockQty.trim()) : null;
      if (stockNum !== null && (!Number.isInteger(stockNum) || stockNum < 0)) throw new Error('Stock quantity must be 0 or more.');
      const lowThreshold = Number(f.lowStockThreshold || '5');
      await post('/teacher/shop/items', {
        name: f.name,
        description: f.description,
        category: f.category,
        priceCents: cents,
        options: f.options.split(',').map((s) => s.trim()).filter(Boolean),
        colours: f.colours.split(',').map((s) => s.trim()).filter(Boolean),
        stockQty: stockNum,
        lowStockThreshold: Number.isInteger(lowThreshold) && lowThreshold >= 0 ? lowThreshold : 5,
        required: f.required,
        classId: f.classId,
        dueDate: f.dueDate.trim().replace(/\//g, '-') || null,
        allergens: f.category === 'canteen' ? f.allergens : null,
      });
      setF({ ...f, name: '', description: '', price: '', options: '', colours: '', stockQty: '', dueDate: '', allergens: '' });
      await reloadAll();
    });

  const addCoupon = () =>
    a.run(async () => {
      const pct = couponForm.percent.trim() ? Number(couponForm.percent.trim()) : undefined;
      const cents = couponForm.fixedDollars.trim() ? Math.round(Number(couponForm.fixedDollars.trim()) * 100) : undefined;
      const maxUses = couponForm.maxUses.trim() ? Number(couponForm.maxUses.trim()) : null;
      await post('/teacher/shop/coupons', {
        code: couponForm.code.trim().toUpperCase(),
        ...(pct ? { discountPercent: pct } : {}),
        ...(cents ? { discountCents: cents } : {}),
        maxUses,
      });
      setCouponForm({ code: '', percent: '', fixedDollars: '', maxUses: '' });
      await d.reload();
    });

  return (
    <Scroll>
      <Card>
        <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16 }}>{school.name}</Text>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
          <Pill
            text={!school.shop_enabled ? 'Shop closed' : livePayments ? 'Shop open' : paymentsLive ? 'Shop paused (Stripe setup needed)' : 'Shop open (test mode)'}
            tone={!school.shop_enabled ? 'grey' : livePayments ? 'good' : 'warn'}
          />
          <Pill
            text={livePayments ? 'Real payments active' : !paymentsLive ? 'Test mode: no real card charges' : 'Stripe account not connected'}
            tone={livePayments ? 'good' : !paymentsLive ? 'warn' : 'bad'}
          />
          {school.pass_stripe_fees && <Pill text="School pays Stripe fees" tone="purple" />}
          <Pill text={school.delivery_enabled ? `Home delivery on · ${money(school.delivery_fee_cents ?? 0)}` : 'Home delivery off'} tone={school.delivery_enabled ? 'good' : 'grey'} icon="bicycle-outline" />
        </View>
        <Body soft style={{ fontSize: 13, marginTop: 6 }}>
          {!school.shop_enabled
            ? "Peerpod switches the shop on once your school's ABN and payment account are confirmed. Real payments are unavailable until then."
            : livePayments
              ? 'Real card, Apple Pay and Google Pay payments are active for this shop.'
              : !paymentsLive
                ? 'Real payments are not active in this test build. Parents can place test orders without a real card charge.'
                : "Real payments are unavailable because this school's Stripe account is not connected yet. Parents cannot pay until Stripe is connected."}
        </Body>
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', color: colors.ink }}>Home delivery</Text>
            <Body soft style={{ fontSize: 13 }}>
              Let parents choose home delivery at checkout for a flat fee. Pickup stays available either way.
            </Body>
          </View>
          <Switch
            value={!!school.delivery_enabled}
            disabled={a.busy}
            onValueChange={(v) => { saveDeliverySettings({ deliveryEnabled: v }); }}
            trackColor={{ true: colors.blue }}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space(2) }}>
          <View style={{ flex: 1 }}>
            <Field
              label="Delivery fee ($)"
              value={deliveryFeeValue}
              onChangeText={(v) => {
                setDeliveryFeeInput(v.replace(/[^\d.]/g, ''));
                setSettingsSaved(false);
              }}
              keyboardType="decimal-pad"
              placeholder="e.g. 7.50"
              style={{ paddingVertical: 8 }}
            />
          </View>
          <Button title="Save fee" kind="secondary" disabled={a.busy} onPress={saveDeliveryFee} style={{ marginBottom: space(4), paddingVertical: 10 }} />
        </View>
        {settingsSaved && <Body style={{ fontSize: 13, color: colors.good, fontWeight: '700' }}>Shop settings saved.</Body>}
        <View style={{ marginTop: space(3) }}>
          <Text style={{ fontWeight: '800', color: colors.ink }}>School pickup</Text>
          <Body soft style={{ fontSize: 13 }}>Shown to parents at checkout, on receipts and in the ready-to-collect email.</Body>
          <Field
            label="Pickup times"
            value={pickupTimes ?? school.pickup_times ?? ''}
            onChangeText={(v) => { setPickupTimes(v); setSettingsSaved(false); }}
            placeholder="e.g. Mon-Fri 8:30am-3:30pm, school office"
          />
          <Field
            label="Pickup instructions"
            value={pickupInstructions ?? school.pickup_instructions ?? ''}
            onChangeText={(v) => { setPickupInstructions(v); setSettingsSaved(false); }}
            placeholder="e.g. Bring your order number. Uniform orders are at the front desk."
          />
          <Button
            title="Save pickup details"
            kind="secondary"
            disabled={a.busy}
            onPress={() => saveDeliverySettings({ pickupInstructions: (pickupInstructions ?? school.pickup_instructions ?? '').trim() || null, pickupTimes: (pickupTimes ?? school.pickup_times ?? '').trim() || null })}
            style={{ paddingVertical: 10 }}
          />
        </View>
      </Card>

      <View style={{ flexDirection: 'row', gap: 6, marginBottom: space(3), flexWrap: 'wrap' }}>
        {(
          [
            ['orders', `Orders (${open.length})`],
            ['items', `Items (${items.length})`],
            ['coupons', `Coupons (${coupons.length})`],
            ['reports', 'Reports'],
          ] as const
        ).map(([k, lbl]) => (
          <Pressable
            key={k}
            onPress={() => setSeg(k)}
            style={{ flexGrow: 1, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 999, alignItems: 'center', backgroundColor: seg === k ? colors.navy : '#fff', borderWidth: 1, borderColor: colors.line }}
          >
            <Text style={{ fontWeight: '800', fontSize: 13, color: seg === k ? '#fff' : colors.ink }}>{lbl}</Text>
          </Pressable>
        ))}
      </View>
      <ErrorText>{a.error}</ErrorText>

      {seg === 'orders' && (
        <>
          {orders.length === 0 && <Empty icon="receipt-outline" title="No orders yet" />}
          {orders.map((o: any) => (
            <Card key={o.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>For {o.child_name}</Text>
                <Pill
                  text={
                    o.status === 'paid'
                      ? 'Paid - to pack'
                      : o.status === 'ready'
                        ? o.fulfilment_mode === 'delivery'
                          ? 'Ready for delivery'
                          : 'Ready to collect'
                        : o.status === 'out_for_delivery'
                          ? 'Out for delivery'
                          : o.status === 'delivered'
                            ? 'Delivered'
                            : o.status === 'collected'
                              ? 'Collected'
                              : o.status
                  }
                  tone={o.status === 'paid' || o.status === 'out_for_delivery' ? 'warn' : o.status === 'ready' || o.status === 'delivered' ? 'good' : o.status === 'cancelled' ? 'bad' : 'grey'}
                />
              </View>
              {o.items.map((l: any, i: number) => (
                <Body key={i} style={{ fontSize: 14 }}>
                  {l.qty} × {l.name}
                  {l.option || l.colour ? ` (${[l.option, l.colour].filter(Boolean).join(', ')})` : ''}
                </Body>
              ))}
              <View style={{ flexDirection: 'row', marginTop: 4 }}>
                <Pill text={o.fulfilment_mode === 'delivery' ? 'Home delivery' : 'School pickup'} tone={o.fulfilment_mode === 'delivery' ? 'purple' : 'grey'} icon={o.fulfilment_mode === 'delivery' ? 'bicycle-outline' : 'bag-handle-outline'} />
              </View>
              {o.fulfilment_mode === 'delivery' && (
                <Body soft style={{ fontSize: 13, marginTop: 4 }}>
                  Deliver to {o.delivery_line1}, {o.delivery_suburb} {o.delivery_state} {o.delivery_postcode}
                  {o.delivery_fee_cents > 0 ? ` · delivery fee ${money(o.delivery_fee_cents)}` : ''}
                  {o.delivery_note ? `\nNote: ${o.delivery_note}` : ''}
                </Body>
              )}
              <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 4 }}>
                {money(o.total_cents)}
                {o.discount_cents > 0 ? ` · discount -${money(o.discount_cents)} (${o.coupon_code})` : ''}
                {o.refunded_cents > 0 ? ` · refunded ${money(o.refunded_cents)}` : ''}
                {' · '}
                {shortDate(o.created_at)} · {o.id.slice(0, 8).toUpperCase()}
              </Text>
              {o.fulfilment_mode === 'delivery' && ['paid', 'ready', 'out_for_delivery'].includes(o.status) && (
                <Field
                  label="Delivery note for the parent (optional)"
                  value={deliveryNotes[o.id] ?? ''}
                  onChangeText={(v) => setDeliveryNotes({ ...deliveryNotes, [o.id]: v })}
                  placeholder="e.g. Arriving between 3 and 5 pm"
                  maxLength={200}
                  style={{ paddingVertical: 8 }}
                />
              )}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: space(3), flexWrap: 'wrap' }}>
                {o.status === 'paid' && o.fulfilment_mode !== 'delivery' && (
                  <Button title="Ready to collect" disabled={a.busy} onPress={() => orderAction(o, 'ready')} style={{ flex: 1, paddingVertical: 9 }} />
                )}
                {o.status === 'ready' && o.fulfilment_mode !== 'delivery' && (
                  <Button title="Collected" disabled={a.busy} onPress={() => orderAction(o, 'collected')} style={{ flex: 1, paddingVertical: 9 }} />
                )}
                {o.fulfilment_mode === 'delivery' && o.status === 'paid' && (
                  <Button title="Mark ready" kind="secondary" disabled={a.busy} onPress={() => orderAction(o, 'ready')} style={{ flex: 1, paddingVertical: 9 }} />
                )}
                {o.fulfilment_mode === 'delivery' && ['paid', 'ready'].includes(o.status) && (
                  <Button title="Out for delivery" icon="bicycle-outline" disabled={a.busy} onPress={() => orderAction(o, 'out_for_delivery')} style={{ flex: 1, paddingVertical: 9 }} />
                )}
                {o.fulfilment_mode === 'delivery' && o.status === 'out_for_delivery' && (
                  <Button title="Delivered" icon="checkmark-done-outline" disabled={a.busy} onPress={() => orderAction(o, 'delivered')} style={{ flex: 1, paddingVertical: 9 }} />
                )}
                {['paid', 'ready'].includes(o.status) && (
                  <Button
                    title="Cancel"
                    kind="secondary"
                    onPress={() => a.run(async () => { await post(`/teacher/shop/orders/${o.id}`, { status: 'cancelled' }); await reloadAll(); })}
                    style={{ paddingVertical: 9, paddingHorizontal: 14 }}
                  />
                )}
                {['paid', 'ready', 'collected', 'out_for_delivery', 'delivered'].includes(o.status) && o.total_cents > (o.refunded_cents ?? 0) && (
                  <Button
                    title="Full refund"
                    kind="danger"
                    onPress={() => a.run(async () => { await post(`/teacher/shop/orders/${o.id}`, { status: 'refunded' }); await reloadAll(); })}
                    style={{ paddingVertical: 9, paddingHorizontal: 14 }}
                  />
                )}
              </View>
              {['paid', 'ready', 'collected', 'out_for_delivery', 'delivered'].includes(o.status) && o.total_cents > (o.refunded_cents ?? 0) && (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space(2) }}>
                  <View style={{ flex: 1 }}>
                    <Field
                      label="Partial refund ($)"
                      value={partialRefunds[o.id] ?? ''}
                      onChangeText={(v) => setPartialRefunds({ ...partialRefunds, [o.id]: v.replace(/[^\d.]/g, '') })}
                      keyboardType="decimal-pad"
                      placeholder="e.g. 10.00"
                      style={{ paddingVertical: 8 }}
                    />
                  </View>
                  <Button
                    title="Partial refund"
                    kind="danger"
                    disabled={!partialRefunds[o.id] || a.busy}
                    onPress={() =>
                      a.run(async () => {
                        const cents = Math.round(Number(partialRefunds[o.id]) * 100);
                        if (!Number.isFinite(cents) || cents <= 0) throw new Error('Enter a valid refund amount.');
                        await post(`/teacher/shop/orders/${o.id}`, { status: 'refunded', amountCents: cents });
                        setPartialRefunds({ ...partialRefunds, [o.id]: '' });
                        await reloadAll();
                      })
                    }
                    style={{ marginBottom: space(4), paddingVertical: 10 }}
                  />
                </View>
              )}
            </Card>
          ))}
        </>
      )}

      {seg === 'items' && (
        <>
          {items.map((it: any) => {
            const low = typeof it.stock_qty === 'number' && it.stock_qty <= (it.low_stock_threshold ?? 5);
            return (
              <Card key={it.id} style={{ opacity: it.active ? 1 : 0.55 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>{it.name}</Text>
                  <Text style={{ fontWeight: '800', color: colors.ink }}>{money(it.price_cents)}</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  <Pill text={it.category} tone="grey" />
                  {it.required && <Pill text="Shown to students" tone="purple" />}
                  {it.class_name && <Pill text={it.class_name} />}
                  {it.options.length > 0 && <Pill text={`Sizes: ${it.options.join(' / ')}`} tone="grey" />}
                  {it.colours?.length > 0 && <Pill text={`Colours: ${it.colours.join(' / ')}`} tone="purple" />}
                  {typeof it.stock_qty === 'number' && (
                    <Pill text={it.stock_qty === 0 ? 'Out of stock' : low ? `Low stock: ${it.stock_qty}` : `Stock: ${it.stock_qty}`} tone={it.stock_qty === 0 ? 'bad' : low ? 'warn' : 'good'} />
                  )}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space(2) }}>
                  <Body style={{ flex: 1, fontSize: 14 }}>{it.active ? 'On sale' : 'Hidden'}</Body>
                  {typeof it.stock_qty === 'number' && (
                    <Button
                      title="+10 stock"
                      kind="secondary"
                      onPress={() => a.run(async () => { await patch(`/teacher/shop/items/${it.id}`, { stockQty: it.stock_qty + 10 }); await reloadAll(); })}
                      style={{ paddingVertical: 6, paddingHorizontal: 12 }}
                    />
                  )}
                  <Switch value={it.active} onValueChange={(v) => { a.run(async () => { await patch(`/teacher/shop/items/${it.id}`, { active: v }); await reloadAll(); }); }} trackColor={{ true: colors.blue }} />
                </View>
              </Card>
            );
          })}
          <Card>
            <Label>Add an item</Label>
            <Field label="Name" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} placeholder="e.g. School polo" />
            <Field label="Description (optional)" value={f.description} onChangeText={(v) => setF({ ...f, description: v })} />
            <Label>Category</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space(3) }}>
              {CATS.map((c) => (
                <Pressable key={c} onPress={() => setF({ ...f, category: c })} style={{ paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, backgroundColor: f.category === c ? colors.blue : colors.blueSoft }}>
                  <Text style={{ color: f.category === c ? '#fff' : colors.blue, fontWeight: '700', textTransform: 'capitalize' }}>{c}</Text>
                </Pressable>
              ))}
            </View>
            <Field label="Price incl. GST ($)" value={f.price} onChangeText={(v) => setF({ ...f, price: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" placeholder="35.00" />
            <Field label="Sizes or options (comma separated, optional)" value={f.options} onChangeText={(v) => setF({ ...f, options: v })} placeholder="8, 10, 12, 14" />
            <Field label="Colours (comma separated, optional)" value={f.colours} onChangeText={(v) => setF({ ...f, colours: v })} placeholder="Navy, White" />
            <Field label="Stock quantity (blank = unlimited)" value={f.stockQty} onChangeText={(v) => setF({ ...f, stockQty: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="e.g. 25" />
            <Field label="Low-stock alert threshold" value={f.lowStockThreshold} onChangeText={(v) => setF({ ...f, lowStockThreshold: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="5" />
            {f.category === 'canteen' && <Field label="Allergens (required)" value={f.allergens} onChangeText={(v) => setF({ ...f, allergens: v })} placeholder='e.g. Gluten, dairy, or "None"' />}
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: colors.ink }}>Students need this</Text>
                <Body soft style={{ fontSize: 13 }}>
                  Shows in students&apos; &quot;Your school needs&quot; (no price) so they can tell a parent. Use for camps, excursions and required items only.
                </Body>
              </View>
              <Switch value={f.required} onValueChange={(v) => setF({ ...f, required: v })} trackColor={{ true: colors.blue }} />
            </Card>
            {f.required && (
              <>
                <Label>For</Label>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space(3) }}>
                  {[{ id: null, name: 'Whole school' }, ...classes].map((c: any) => (
                    <Pressable key={c.id ?? 'all'} onPress={() => setF({ ...f, classId: c.id })} style={{ paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, backgroundColor: f.classId === c.id ? colors.blue : colors.blueSoft }}>
                      <Text style={{ color: f.classId === c.id ? '#fff' : colors.blue, fontWeight: '700' }}>{c.name}</Text>
                    </Pressable>
                  ))}
                </View>
                <Field label="Needed by (YYYY-MM-DD, optional)" value={f.dueDate} onChangeText={(v) => setF({ ...f, dueDate: v.replace(/\//g, '-') })} placeholder="2026-11-27" />
              </>
            )}
            <Button title="Add item" disabled={!f.name || !f.price || a.busy} onPress={add} />
          </Card>
        </>
      )}

      {seg === 'coupons' && (
        <>
          {coupons.map((cp: any) => (
            <Card key={cp.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16 }}>{cp.code}</Text>
                <Body soft style={{ fontSize: 13 }}>
                  {cp.discount_percent ? `${cp.discount_percent}% off` : `${money(cp.discount_cents)} off`} · used {cp.uses_count}
                  {cp.max_uses ? ` / ${cp.max_uses}` : ''}
                </Body>
              </View>
              <Switch value={cp.active} onValueChange={(v) => { a.run(async () => { await patch(`/teacher/shop/coupons/${cp.id}`, { active: v }); await d.reload(); }); }} trackColor={{ true: colors.blue }} />
            </Card>
          ))}
          <Card>
            <Label>Create discount coupon</Label>
            <Field label="Coupon code" value={couponForm.code} onChangeText={(v) => setCouponForm({ ...couponForm, code: v.toUpperCase() })} autoCapitalize="characters" placeholder="e.g. TERM1" />
            <Field label="Discount % (1–100, optional)" value={couponForm.percent} onChangeText={(v) => setCouponForm({ ...couponForm, percent: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="10" />
            <Field label="OR Fixed discount ($)" value={couponForm.fixedDollars} onChangeText={(v) => setCouponForm({ ...couponForm, fixedDollars: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" placeholder="5.00" />
            <Field label="Max uses (optional)" value={couponForm.maxUses} onChangeText={(v) => setCouponForm({ ...couponForm, maxUses: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="50" />
            <Button title="Create coupon" disabled={!couponForm.code || (!couponForm.percent && !couponForm.fixedDollars) || a.busy} onPress={addCoupon} />
          </Card>
        </>
      )}

      {seg === 'reports' && (
        <>
          <ErrorText>{reports.error}</ErrorText>
          {reports.data && (
            <>
              <Card>
                <Label>Sales summary</Label>
                <Body style={{ fontWeight: '800', fontSize: 18 }}>Net sales: {money(reports.data.summary.net_cents)}</Body>
                <Body soft style={{ fontSize: 13, marginTop: 4 }}>
                  Gross: {money(reports.data.summary.gross_cents)} · Discounts: {money(reports.data.summary.discount_cents)} · Refunds: {money(reports.data.summary.refunded_cents)}
                </Body>
                <Body soft style={{ fontSize: 13 }}>
                  Orders: {reports.data.summary.completed_orders} active · {reports.data.summary.cancelled_orders} cancelled · {reports.data.summary.refunded_orders} refunded
                </Body>
              </Card>
              {reports.data.lowStock.length > 0 && (
                <Card style={{ borderColor: colors.warn, borderWidth: 1.5 }}>
                  <Label>Low-stock inventory</Label>
                  {reports.data.lowStock.map((it: any) => (
                    <Body key={it.id} style={{ fontSize: 14 }}>
                      • {it.name}: {it.stock_qty} left (alert at {it.low_stock_threshold})
                    </Body>
                  ))}
                </Card>
              )}
              <Card>
                <Label>Top items</Label>
                {reports.data.topItems.length === 0 && <Body soft>No sales yet.</Body>}
                {reports.data.topItems.map((it: any) => (
                  <Body key={it.name} style={{ fontSize: 14 }}>
                    {it.units_sold} × {it.name} — {money(it.revenue_cents)}
                  </Body>
                ))}
              </Card>
            </>
          )}
        </>
      )}
    </Scroll>
  );
}
