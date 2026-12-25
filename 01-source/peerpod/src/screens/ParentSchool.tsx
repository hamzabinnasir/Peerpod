import React, { useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { ApiError, get, post } from '../api/client';
import { useLoad } from '../api/session';
import { Body, Button, Card, Empty, ErrorText, Field, Header, Label, Pill, Scroll, useAction } from '../components/ui';
import { useConfirmParent } from '../lib/parentLock';
import { money, shortDate } from '../lib/plans';
import { colors, radius, space } from '../lib/theme';
import type { ParentMe } from './ParentSetup';

// Parent "School" tab: homework view, school shop and orders.

const CATEGORY: Record<string, string> = { uniform: '👕 Uniform', stationery: '✏️ Stationery', excursion: '🚌 Excursions & camps', event: '🎟️ Events', canteen: '🥪 Canteen', books: '📚 Books', other: '🛍️ Other' };

export default function ParentSchool({ me }: { me: ParentMe; reload: () => Promise<void> }) {
  const [seg, setSeg] = useState<'homework' | 'shop' | 'orders'>('homework');
  return (
    <View style={{ flex: 1 }}>
      <Header title="School" />
      <View style={{ flexDirection: 'row', gap: 6, padding: space(3), backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line }}>
        {(['homework', 'shop', 'orders'] as const).map((k) => (
          <Pressable key={k} onPress={() => setSeg(k)} accessibilityRole="tab" accessibilityState={{ selected: seg === k }} style={{ flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center', backgroundColor: seg === k ? colors.blue : colors.blueSoft }}>
            <Text style={{ fontWeight: '800', color: seg === k ? '#fff' : colors.blue }}>{k === 'homework' ? 'Homework' : k === 'shop' ? 'School shop' : 'Orders'}</Text>
          </Pressable>
        ))}
      </View>
      {seg === 'homework' && <Homework me={me} />}
      {seg === 'shop' && <Shop onOrdered={() => setSeg('orders')} />}
      {seg === 'orders' && <Orders />}
    </View>
  );
}

function Homework({ me }: { me: ParentMe }) {
  const [childId, setChildId] = useState(me.children[0]?.id);
  const work = useLoad(() => (childId ? get<any[]>(`/parent/children/${childId}/schoolwork`) : Promise.resolve([])), [childId]);
  const ov = useLoad(() => (childId ? get<any>(`/parent/children/${childId}/overview`) : Promise.resolve(null)), [childId]);
  const [chatView, setChatView] = useState<{ className: string; messages: any[] } | null>(null);
  const a = useAction();
  const child = me.children.find((c) => c.id === childId);
  const counts = (work.data ?? []).reduce(
    (n, w) => {
      if (w.kind === 'lesson' || w.kind === 'announcement') return n;
      if (w.status === 'returned') n.marked++;
      else if (w.status === 'submitted') n.handedIn++;
      else if (w.overdue) n.overdue++;
      else n.todo++;
      return n;
    },
    { todo: 0, overdue: 0, handedIn: 0, marked: 0 },
  );
  return (
    <Scroll>
      {me.children.length > 1 && (
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: space(3) }}>
          {me.children.map((c) => (
            <Pressable key={c.id} onPress={() => setChildId(c.id)} style={{ paddingVertical: 7, paddingHorizontal: 14, borderRadius: 999, backgroundColor: c.id === childId ? colors.navy : '#fff', borderWidth: 1, borderColor: colors.line }}>
              <Text style={{ fontWeight: '700', color: c.id === childId ? '#fff' : colors.ink }}>{c.avatar} {c.first_name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {ov.data?.classes?.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: space(3) }}>
          {ov.data.classes.map((cl: any) => (
            <Button
              key={cl.id}
              title={`💬 ${cl.name} chat`}
              kind="secondary"
              onPress={() => a.run(async () => setChatView(await get(`/parent/children/${childId}/classes/${cl.id}/chat`)))}
              style={{ paddingVertical: 8, paddingHorizontal: 14 }}
            />
          ))}
        </View>
      )}
      <ErrorText>{a.error}</ErrorText>
      <Modal visible={!!chatView} animationType="slide" onRequestClose={() => setChatView(null)}>
        <View style={{ flex: 1, backgroundColor: colors.bg }}>
          <Header title={`${chatView?.className ?? 'Class'} chat (read-only)`} onBack={() => setChatView(null)} />
          <Scroll>
            {chatView?.messages.length === 0 && <Empty icon="chatbubble-ellipses-outline" title="No messages yet" />}
            {chatView?.messages.map((m: any) => (
              <Card key={m.id}>
                <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 13 }}>
                  {m.senderName ?? 'Member'}
                  {m.senderType === 'teacher' ? ' (teacher)' : ''}
                </Text>
                <Body style={{ fontSize: 15, marginTop: 2 }}>
                  {m.state === 'blocked' ? '🛡️ Message blocked for safety' : m.kind === 'photo' ? '📷 Photo' : m.body}
                </Body>
              </Card>
            ))}
          </Scroll>
        </View>
      </Modal>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: space(4) }}>
        {[
          ['To do', counts.todo, colors.blue],
          ['Overdue', counts.overdue, colors.bad],
          ['Handed in', counts.handedIn, colors.warn],
          ['Marked', counts.marked, colors.good],
        ].map(([l, n, c]) => (
          <View key={String(l)} style={{ flex: 1, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingVertical: 10, alignItems: 'center' }}>
            <Text style={{ fontSize: 22, fontWeight: '800', color: String(c) }}>{String(n)}</Text>
            <Text style={{ fontSize: 11, color: colors.inkSoft, fontWeight: '700' }}>{String(l)}</Text>
          </View>
        ))}
      </View>
      <ErrorText>{work.error}</ErrorText>
      {work.data?.length === 0 && <Empty icon="document-text-outline" title={`No schoolwork for ${child?.first_name ?? 'your child'} yet`} body="Add their class code in the Family tab." />}
      {work.data?.map((w) => {
        const pill =
        w.kind === 'announcement' ? <Pill text="Announcement" tone="blue" />
        : w.kind === 'lesson' ? (w.lesson_done ? <Pill text="Done" tone="good" /> : <Pill text="Lesson" tone="grey" />)
          : w.status === 'returned' ? <Pill text={w.mark ? `Marked ${w.mark}` : 'Marked'} tone="good" />
          : w.status === 'submitted' ? <Pill text="Handed in" tone="warn" />
          : w.overdue ? <Pill text="Overdue" tone="bad" />
          : <Pill text="To do" />;
        return (
          <Card key={w.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 16 }}>{w.kind === 'announcement' ? '📣' : w.kind === 'quiz' ? '❓' : w.kind === 'lesson' ? '🎓' : '📝'}</Text>
              <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>{w.title}</Text>
              {pill}
            </View>
            <Text style={{ color: colors.inkSoft, fontSize: 13, marginTop: 2 }}>
              {w.class_name} · {w.teacher}
              {w.due_date ? ` · due ${shortDate(w.due_date)}` : ''}
            </Text>
            {w.kind === 'announcement' && <Body style={{ fontSize: 14, marginTop: space(2) }}>{w.body}</Body>}
            {w.feedback && (
              <View style={{ backgroundColor: colors.goodSoft, borderRadius: 10, padding: space(3), marginTop: space(2) }}>
                <Text style={{ fontWeight: '700', color: colors.good, fontSize: 12 }}>TEACHER FEEDBACK</Text>
                <Body style={{ fontSize: 14 }}>{w.feedback}</Body>
              </View>
            )}
          </Card>
        );
      })}
    </Scroll>
  );
}

interface Line {
  itemId: string;
  name: string;
  option?: string;
  colour?: string;
  qty: number;
  unitCents: number;
}

function itemStock(it: any, option?: string, colour?: string): number | null {
  const key = option && colour ? `${option}|${colour}` : option || colour || '';
  if (it.variant_stocks && key && typeof it.variant_stocks[key] === 'number') {
    return it.variant_stocks[key];
  }
  return typeof it.stock_qty === 'number' ? it.stock_qty : null;
}

function Shop({ onOrdered }: { onOrdered: () => void }) {
  const d = useLoad(() => get<any>('/parent/shop'));
  const confirm = useConfirmParent();
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [cart, setCart] = useState<Line[]>([]);
  const [opts, setOpts] = useState<Record<string, string>>({});
  const [cols, setCols] = useState<Record<string, string>>({});
  const [couponCode, setCouponCode] = useState('');
  const [fulfilment, setFulfilment] = useState<'pickup' | 'delivery'>('pickup');
  const [addr, setAddr] = useState({ line1: '', suburb: '', state: 'QLD', postcode: '', notes: '' });
  const [childId, setChildId] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const a = useAction();
  if (!d.data) return <Scroll><ErrorText>{d.error}</ErrorText></Scroll>;
  const schools: any[] = d.data.schools ?? [];
  const school = schools.find((s) => s.id === schoolId) ?? schools[0];
  if (!school) return <Scroll><Empty icon="school-outline" title="No school shop yet" body="When your child's school turns on its Peerpod shop, it appears here." /></Scroll>;
  const kids = school.children;
  const kid = kids.some((k: any) => k.id === childId) ? childId : kids[0]?.id;
  const total = cart.reduce((s, l) => s + l.qty * l.unitCents, 0);
  const deliveryEnabled = !!school.delivery_enabled;
  const mode = deliveryEnabled ? fulfilment : 'pickup';
  const deliveryFee = mode === 'delivery' ? (school.delivery_fee_cents ?? 0) : 0;
  const grandTotal = total + deliveryFee;
  const add = (it: any) => {
    if (it.options.length && !opts[it.id]) return a.setError(`Choose a size or option for ${it.name}.`);
    if (it.colours?.length && !cols[it.id]) return a.setError(`Choose a colour for ${it.name}.`);
    const avail = itemStock(it, opts[it.id], cols[it.id]);
    const inCart = cart.filter((l) => l.itemId === it.id && l.option === opts[it.id] && l.colour === cols[it.id]).reduce((s, l) => s + l.qty, 0);
    if (avail !== null && inCart + 1 > avail) return a.setError(avail === 0 ? `${it.name} is out of stock.` : `Only ${avail} left in stock.`);
    a.setError(null);
    setDone(null);
    setCart((c) => {
      const same = c.find((l) => l.itemId === it.id && l.option === opts[it.id] && l.colour === cols[it.id]);
      if (same) return c.map((l) => (l === same ? { ...l, qty: Math.min(l.qty + 1, 20) } : l));
      return [...c, { itemId: it.id, name: it.name, option: opts[it.id], colour: cols[it.id], qty: 1, unitCents: it.price_cents }];
    });
  };
  const pay = () =>
    a.run(async () => {
      if (mode === 'delivery') {
        if (addr.line1.trim().length < 3 || addr.suburb.trim().length < 2 || !/^\d{4}$/.test(addr.postcode.trim())) {
          throw new Error('Please add a complete delivery address: street, suburb, state and a 4-digit postcode.');
        }
      }
      if (!(await confirm(`Pay ${money(grandTotal)} to ${school.name}`))) return;
      let r: { orderId: string; status: string; checkoutUrl?: string; totalCents: number; discountCents?: number; deliveryFeeCents?: number };
      try {
        r = await post('/parent/orders', {
          childId: kid,
          items: cart.map((l) => ({ itemId: l.itemId, option: l.option, colour: l.colour, qty: l.qty })),
          ...(couponCode.trim() ? { couponCode: couponCode.trim().toUpperCase() } : {}),
          fulfilmentMode: mode,
          ...(mode === 'delivery'
            ? {
                deliveryAddress: {
                  line1: addr.line1.trim(),
                  suburb: addr.suburb.trim(),
                  state: addr.state,
                  postcode: addr.postcode.trim(),
                  ...(addr.notes.trim() ? { notes: addr.notes.trim() } : {}),
                },
              }
            : {}),
        });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'pickup_only') {
          setFulfilment('pickup');
          throw new Error("Home delivery isn't available from this school yet, so this order is set to school pickup. Please review the total and pay again.");
        }
        if (e instanceof ApiError && e.code === 'delivery_address') {
          throw new Error('Please add a complete delivery address: street, suburb, state and a 4-digit postcode.');
        }
        throw e;
      }
      setCart([]);
      setCouponCode('');
      if (r.checkoutUrl) Linking.openURL(r.checkoutUrl);
      else
        setDone(
          `Paid ${money(r.totalCents)}${r.discountCents ? ` (saved ${money(r.discountCents)})` : ''}${r.deliveryFeeCents ? ` including ${money(r.deliveryFeeCents)} home delivery` : ''}. Receipt emailed from ${school.name}. ${
            mode === 'delivery' ? "We'll let you know when it's on its way." : "We'll let you know when it's ready to collect."
          }`,
        );
      await d.reload();
    });
  const requested = new Map<string, string>(d.data.requests.map((r: any) => [r.item_id, r.child_name]));
  const cats: string[] = [...new Set<string>(school.items.map((i: any) => i.category))];
  return (
    <View style={{ flex: 1 }}>
      <Scroll>
        {schools.length > 1 && (
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: space(3) }}>
            {schools.map((s) => (
              <Pressable
                key={s.id}
                onPress={() => {
                  setSchoolId(s.id);
                  setCart([]);
                  setFulfilment('pickup');
                  setChildId(null);
                  a.setError(null);
                }}
                style={{ paddingVertical: 7, paddingHorizontal: 14, borderRadius: 999, backgroundColor: s.id === school.id ? colors.navy : '#fff', borderWidth: 1, borderColor: colors.line }}
              >
                <Text style={{ fontWeight: '700', color: s.id === school.id ? '#fff' : colors.ink }}>{s.name}</Text>
              </Pressable>
            ))}
          </View>
        )}
        <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>{school.name}</Text>
        <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>
          Sold by the school{school.abn ? ` (ABN ${school.abn})` : ''}.{' '}
          {deliveryEnabled ? `School pickup or home delivery (${money(school.delivery_fee_cents ?? 0)} flat fee).` : 'School pickup only.'} Prices include GST where applicable.
        </Body>
        {(school.pickup_times || school.pickup_instructions) && (
          <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>
            Pickup{school.pickup_times ? `: ${school.pickup_times}` : ''}{school.pickup_instructions ? ` — ${school.pickup_instructions}` : ''}
          </Body>
        )}
        {!d.data.paymentsLive && (
          <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
            <Body style={{ fontSize: 13 }}>Test build: payments are simulated, no card is charged.</Body>
          </Card>
        )}
        {done && (
          <Card style={{ backgroundColor: colors.goodSoft, borderColor: colors.goodSoft }}>
            <Text style={{ fontWeight: '800', color: colors.good }}>✓ {done}</Text>
            <Button title="See orders" kind="ghost" onPress={onOrdered} />
          </Card>
        )}
        {cats.map((cat) => (
          <View key={cat}>
            <Label>{CATEGORY[cat] ?? cat}</Label>
            {school.items
              .filter((i: any) => i.category === cat)
              .map((it: any) => {
                const stock = itemStock(it, opts[it.id], cols[it.id]);
                const out = stock === 0;
                return (
                  <Card key={it.id} style={requested.has(it.id) ? { borderColor: colors.purple, borderWidth: 2 } : undefined}>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: requested.has(it.id) || out ? 6 : 0 }}>
                      {requested.has(it.id) && <Pill text={`${requested.get(it.id)} let you know`} tone="purple" />}
                      {out && <Pill text="Out of stock" tone="bad" />}
                      {stock !== null && stock > 0 && stock <= (it.low_stock_threshold ?? 5) && <Pill text={`Only ${stock} left`} tone="warn" />}
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 15 }}>{it.name}</Text>
                        {!!it.description && <Body soft style={{ fontSize: 13 }}>{it.description}</Body>}
                        <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 2 }}>
                          {it.required ? 'School requirement' : 'Optional'}
                          {it.class_name ? ` · ${it.class_name}` : ''}
                          {it.due_date ? ` · due ${shortDate(it.due_date)}` : ''}
                        </Text>
                        {it.allergens && <Text style={{ color: colors.warn, fontSize: 12, marginTop: 2 }}>Allergens: {it.allergens}</Text>}
                      </View>
                      <Text style={{ fontWeight: '800', fontSize: 16, color: colors.ink }}>{money(it.price_cents)}</Text>
                    </View>
                    {it.options.length > 0 && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space(2) }}>
                        {it.options.map((o: string) => (
                          <Pressable key={o} onPress={() => setOpts({ ...opts, [it.id]: o })} style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: opts[it.id] === o ? colors.blue : colors.blueSoft }}>
                            <Text style={{ fontWeight: '700', color: opts[it.id] === o ? '#fff' : colors.blue }}>{o}</Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                    {it.colours?.length > 0 && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space(2) }}>
                        {it.colours.map((c: string) => (
                          <Pressable key={c} onPress={() => setCols({ ...cols, [it.id]: c })} style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: cols[it.id] === c ? colors.purple : colors.purpleSoft }}>
                            <Text style={{ fontWeight: '700', color: cols[it.id] === c ? '#fff' : colors.purple }}>{c}</Text>
                          </Pressable>
                        ))}
                      </View>
                    )}
                    <Button title={out ? 'Sold out' : 'Add'} disabled={out} kind="secondary" onPress={() => add(it)} style={{ marginTop: space(3), paddingVertical: 9 }} />
                  </Card>
                );
              })}
          </View>
        ))}
      </Scroll>
      {cart.length > 0 && (
        <View style={{ backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: colors.line, maxHeight: '72%' }}>
        <ScrollView contentContainerStyle={{ padding: space(4), gap: 6 }} keyboardShouldPersistTaps="handled">
          {cart.map((l, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ flex: 1, color: colors.ink }}>
                {l.qty} × {l.name}
                {l.option || l.colour ? ` (${[l.option, l.colour].filter(Boolean).join(', ')})` : ''}
              </Text>
              <Text style={{ color: colors.ink, fontWeight: '700' }}>{money(l.qty * l.unitCents)}</Text>
              <Text onPress={() => setCart(cart.filter((_, j) => j !== i))} style={{ color: colors.bad, fontWeight: '800', paddingHorizontal: 6 }}>✕</Text>
            </View>
          ))}
          {kids.length > 1 && (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {kids.map((k: any) => (
                <Pressable key={k.id} onPress={() => setChildId(k.id)} style={{ paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, backgroundColor: k.id === kid ? colors.navy : colors.blueSoft }}>
                  <Text style={{ color: k.id === kid ? '#fff' : colors.blue, fontWeight: '700' }}>For {k.first_name}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <Field label="Coupon code (optional)" value={couponCode} onChangeText={(v) => setCouponCode(v.toUpperCase())} autoCapitalize="characters" placeholder="e.g. TERM1" style={{ paddingVertical: 8 }} />
          {deliveryEnabled && (
            <>
              <Label>How would you like to receive this order?</Label>
              <View style={{ flexDirection: 'row', gap: 6, marginBottom: space(2) }}>
                {(
                  [
                    ['pickup', 'School pickup'],
                    ['delivery', `Home delivery ${money(school.delivery_fee_cents ?? 0)}`],
                  ] as const
                ).map(([k, lbl]) => (
                  <Pressable key={k} onPress={() => setFulfilment(k)} accessibilityRole="tab" accessibilityState={{ selected: mode === k }} style={{ flex: 1, paddingVertical: 9, borderRadius: 999, alignItems: 'center', backgroundColor: mode === k ? colors.blue : colors.blueSoft }}>
                    <Text style={{ fontWeight: '800', fontSize: 13, color: mode === k ? '#fff' : colors.blue }}>{lbl}</Text>
                  </Pressable>
                ))}
              </View>
              {mode === 'delivery' && (
                <>
                  <Field label="Delivery street address" value={addr.line1} onChangeText={(v) => setAddr({ ...addr, line1: v })} placeholder="e.g. 12 Smith Street" autoComplete="street-address" style={{ paddingVertical: 8 }} />
                  <Field label="Suburb" value={addr.suburb} onChangeText={(v) => setAddr({ ...addr, suburb: v })} placeholder="e.g. Paddington" style={{ paddingVertical: 8 }} />
                  <Label>State</Label>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space(3) }}>
                    {['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'NT', 'ACT'].map((st) => (
                      <Pressable key={st} onPress={() => setAddr({ ...addr, state: st })} style={{ paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, backgroundColor: addr.state === st ? colors.blue : colors.blueSoft }}>
                        <Text style={{ fontWeight: '700', color: addr.state === st ? '#fff' : colors.blue }}>{st}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Field label="Postcode" value={addr.postcode} onChangeText={(v) => setAddr({ ...addr, postcode: v.replace(/\D/g, '').slice(0, 4) })} keyboardType="number-pad" placeholder="e.g. 4064" style={{ paddingVertical: 8 }} />
                  <Field label="Delivery notes (optional)" value={addr.notes} onChangeText={(v) => setAddr({ ...addr, notes: v })} placeholder="e.g. Leave at the front door" style={{ paddingVertical: 8 }} />
                </>
              )}
            </>
          )}
          <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space(2), gap: 2 }}>
            <View style={{ flexDirection: 'row' }}>
              <Text style={{ flex: 1, color: colors.inkSoft }}>Items</Text>
              <Text style={{ color: colors.ink }}>{money(total)}</Text>
            </View>
            {mode === 'delivery' && (
              <View style={{ flexDirection: 'row' }}>
                <Text style={{ flex: 1, color: colors.inkSoft }}>Home delivery</Text>
                <Text style={{ color: colors.ink }}>{money(deliveryFee)}</Text>
              </View>
            )}
            <View style={{ flexDirection: 'row' }}>
              <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>Total before coupon</Text>
              <Text style={{ fontWeight: '800', color: colors.ink }}>{money(grandTotal)}</Text>
            </View>
          </View>
          <ErrorText>{a.error}</ErrorText>
          <Button title={a.busy ? 'Paying...' : `Pay ${money(grandTotal)} with Face ID`} disabled={a.busy} onPress={pay} />
        </ScrollView>
        </View>
      )}
      {cart.length === 0 && a.error && <View style={{ padding: space(3) }}><ErrorText>{a.error}</ErrorText></View>}
    </View>
  );
}

function Orders() {
  const d = useLoad(() => get<any[]>('/parent/orders'));
  const confirm = useConfirmParent();
  const a = useAction();
  const label: Record<string, [string, 'blue' | 'good' | 'warn' | 'bad' | 'grey']> = {
    pending_payment: ['Waiting for payment', 'grey'],
    paid: ['Paid', 'blue'],
    ready: ['Ready to collect', 'good'],
    collected: ['Collected', 'grey'],
    out_for_delivery: ['Out for delivery', 'warn'],
    delivered: ['Delivered', 'good'],
    cancelled: ['Cancelled', 'bad'],
    refunded: ['Refunded', 'warn'],
  };
  return (
    <Scroll>
      <ErrorText>{d.error ?? a.error}</ErrorText>
      {d.data?.length === 0 && <Empty icon="receipt-outline" title="No orders yet" />}
      {d.data?.map((o) => (
        <Card key={o.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>
              {o.school} · for {o.child_name}
            </Text>
            <Pill
              text={o.status === 'ready' && o.fulfilment_mode === 'delivery' ? 'Being prepared for delivery' : (label[o.status]?.[0] ?? o.status)}
              tone={label[o.status]?.[1] ?? 'grey'}
              icon={o.fulfilment_mode === 'delivery' ? 'bicycle-outline' : 'bag-handle-outline'}
            />
          </View>
          <View style={{ flexDirection: 'row', marginTop: 4 }}>
            <Pill text={o.fulfilment_mode === 'delivery' ? 'Home delivery' : 'School pickup'} tone={o.fulfilment_mode === 'delivery' ? 'purple' : 'grey'} />
          </View>
          {o.items.map((l: any, i: number) => (
            <Body key={i} style={{ fontSize: 14 }}>
              {l.qty} × {l.name}
              {l.option || l.colour ? ` (${[l.option, l.colour].filter(Boolean).join(', ')})` : ''}
            </Body>
          ))}
          {o.fulfilment_mode === 'delivery' ? (
            <Body soft style={{ fontSize: 13, marginTop: 4 }}>
              Deliver to {o.delivery_line1}, {o.delivery_suburb} {o.delivery_state} {o.delivery_postcode}
              {o.delivery_fee_cents > 0 ? ` · delivery fee ${money(o.delivery_fee_cents)}` : ''}
              {o.delivery_note ? `\n${o.delivery_note}` : ''}
            </Body>
          ) : (
            <Body soft style={{ fontSize: 13, marginTop: 4 }}>
              Collect from {o.school} when it is ready.{o.pickup_times ? ` Pickup times: ${o.pickup_times}.` : ''}{o.pickup_instructions ? ` ${o.pickup_instructions}` : ''}
            </Body>
          )}
          <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 4 }}>
            {money(o.total_cents)}
            {o.discount_cents > 0 ? ` (saved ${money(o.discount_cents)} with ${o.coupon_code})` : ''}
            {o.refunded_cents > 0 ? ` · refunded ${money(o.refunded_cents)}` : ''}
            {' · '}
            {shortDate(o.created_at)} · order {o.id.slice(0, 8).toUpperCase()}
          </Text>
          {['pending_payment', 'paid', 'ready'].includes(o.status) && (
            <Button
              title="Cancel order"
              kind="danger"
              disabled={a.busy}
              onPress={() =>
                a.run(async () => {
                  if (!(await confirm(`Cancel ${o.school} order`))) return;
                  await post(`/parent/orders/${o.id}/cancel`, {});
                  await d.reload();
                })
              }
              style={{ marginTop: space(3), paddingVertical: 9 }}
            />
          )}
        </Card>
      ))}
    </Scroll>
  );
}
