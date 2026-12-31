import React, { useState } from 'react';
import { Linking, Platform, Pressable, Share, Switch, Text, View } from 'react-native';
import { del, get, patch, post } from '../api/client';
import { useLoad, useRealtime } from '../api/session';
import { Avatar, Body, Button, Card, Empty, ErrorText, Field, Header, Label, Pill, Scroll, TabBar, useAction } from '../components/ui';
import { buildMapUrl, type ChildLocationPoint } from '../lib/location';
import { money, PARTNER_PLANS, PLANS, RENEWAL_REMINDER_DAYS, shortDate } from '../lib/plans';
import { restorePurchases } from '../lib/billing';
import { colors, space } from '../lib/theme';
import { AddChild, AgeCheck, ChildControls, ParentMe } from './ParentSetup';
import { useConfirmParent } from '../lib/parentLock';
import ParentSchool from './ParentSchool';
import SafetyInfo from './SafetyInfo';

export default function ParentHome({ me, reload, onSignOut }: { me: ParentMe; reload: () => Promise<void>; onSignOut: () => void }) {
  const [tab, setTab] = useState('alerts');
  const [tick, setTick] = useState(0);
  // Live updates: new alerts and friend requests refresh the screens.
  useRealtime((e) => {
    if (e.type === 'alert:new' || e.type === 'approval:new' || e.type === 'location:update') {
      reload();
      setTick((t) => t + 1);
    }
  });
  return (
    <View style={{ flex: 1 }}>
      {tab === 'alerts' && <Alerts me={me} reload={reload} tick={tick} />}
      {tab === 'family' && <Family me={me} reload={reload} tick={tick} />}
      {tab === 'school' && <ParentSchool me={me} reload={reload} />}
      {tab === 'learning' && <Learning me={me} reload={reload} />}
      {tab === 'account' && <Account me={me} reload={reload} onSignOut={onSignOut} />}
      <TabBar
        tabs={[
          { key: 'alerts', label: 'Alerts', icon: 'notifications', badge: me.unreadAlerts },
          { key: 'family', label: 'Family', icon: 'people', badge: me.children.reduce((n, c) => n + c.holds_to_review, 0) },
          { key: 'school', label: 'School', icon: 'school' },
          { key: 'learning', label: 'Learning', icon: 'book' },
          { key: 'account', label: 'Account', icon: 'settings' },
        ]}
        active={tab}
        onChange={setTab}
      />
    </View>
  );
}

const tierTone = { critical: 'bad', high: 'bad', medium: 'warn', support: 'purple' } as const;
const tierLabel: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Warning', support: 'Wellbeing' };

interface AlertRow {
  id: string;
  kind: string;
  tier: string | null;
  category: string | null;
  sender_label: string | null;
  action: string;
  next_step: string | null;
  read_at: string | null;
  created_at: string;
  message_text: string | null;
  was_photo: boolean | null;
  reportable: boolean;
  reported_at: string | null;
}

function Alerts({ me, reload, tick }: { me: ParentMe; reload: () => Promise<void>; tick: number }) {
  const list = useLoad(() => get<AlertRow[]>('/parent/alerts'), [tick]);
  const [open, setOpen] = useState<string | null>(null);
  const a = useAction();
  const markRead = () => a.run(async () => {
    await post('/parent/alerts/read');
    await Promise.all([list.reload(), reload()]);
  });
  return (
    <View style={{ flex: 1 }}>
      <Header title="Alerts" right={me.unreadAlerts ? <Text onPress={markRead} style={{ color: colors.blue, fontWeight: '700' }}>Mark read</Text> : undefined} />
      <Scroll>
        <ErrorText>{a.error}</ErrorText>
        <Card style={{ backgroundColor: colors.goodSoft, borderColor: colors.goodSoft }}>
          <Text style={{ fontWeight: '800', color: colors.ink }}>{me.children.map((c) => c.first_name).join(' & ')} {me.children.length > 1 ? 'are' : 'is'} protected</Text>
          <Body soft style={{ fontSize: 14 }}>
            Every message is checked before delivery. Alerts go to {me.parent.email} and this app.
          </Body>
        </Card>
        <ErrorText>{list.error}</ErrorText>
        {list.data?.length === 0 && <Empty icon="partly-sunny-outline" title="No alerts. All quiet." />}
        {list.data?.map((a) => {
          const isOpen = open === a.id;
          const stripe = a.kind === 'wellbeing' ? colors.purple : a.kind === 'safety' ? (a.tier === 'medium' ? colors.warn : colors.bad) : colors.blue;
          return (
            <Card key={a.id} onPress={() => setOpen(isOpen ? null : a.id)} style={{ borderLeftWidth: 4, borderLeftColor: stripe }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                {a.tier ? <Pill text={tierLabel[a.tier] ?? a.tier} tone={tierTone[a.tier as keyof typeof tierTone] ?? 'blue'} /> : <Pill text={a.kind === 'approval' ? 'Approval' : 'Update'} />}
                <Text style={{ fontWeight: '800', color: colors.ink, flex: 1 }}>{a.category ?? ''}</Text>
                {!a.read_at && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.blue }} />}
              </View>
              <Body style={{ fontSize: 15 }}>{a.action}</Body>
              <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 4 }}>
                {new Date(a.created_at).toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit' })} · tap for {isOpen ? 'less' : 'details'}
              </Text>
              {isOpen && (
                <View style={{ marginTop: space(3), gap: space(2) }}>
                  {a.next_step && <Body style={{ fontSize: 14 }}>{a.next_step}</Body>}
                  {a.message_text && (
                    <View style={{ backgroundColor: colors.bg, borderRadius: 12, padding: space(3), borderWidth: 1, borderColor: colors.line }}>
                      <Label>The message (your child did not see it)</Label>
                      <Body style={{ fontSize: 14 }}>&quot;{a.message_text}&quot;</Body>
                    </View>
                  )}
                  {a.was_photo && <Body soft style={{ fontSize: 13 }}>For safety, blocked photos are never shown or emailed. Only our trained safety team can review them.</Body>}
                  {a.reportable &&
                    (a.reported_at ? (
                      <Text style={{ color: colors.good, fontWeight: '700' }}>✓ Reported. {a.sender_label} must delete it and apologise before chatting again.</Text>
                    ) : (
                      <Button title={`Report ${a.sender_label}`} kind="danger" onPress={async () => { await post(`/parent/alerts/${a.id}/report`); await list.reload(); }} style={{ paddingVertical: 10 }} />
                    ))}
                </View>
              )}
            </Card>
          );
        })}
      </Scroll>
    </View>
  );
}

interface Approval {
  id: string;
  child_name: string;
  friend_name: string;
  friend_avatar: string;
  friend_parent_verified: boolean;
  friend_age_checked: boolean;
}

function Family({ me, reload, tick }: { me: ParentMe; reload: () => Promise<void>; tick: number }) {
  const approvals = useLoad(() => get<Approval[]>('/parent/approvals'), [tick]);
  const confirm = useConfirmParent();
  const [adding, setAdding] = useState(false);
  const a = useAction();
  if (adding) {
    return (
      <View style={{ flex: 1 }}>
        <Header title="Add a child" onBack={() => setAdding(false)} />
        <Scroll>
          <AddChild reload={reload} onDone={() => setAdding(false)} />
        </Scroll>
      </View>
    );
  }
  const needsCheck = me.children.find((c) => c.age_check_status !== 'passed');
  return (
    <View style={{ flex: 1 }}>
      <Header title="Family" />
      <Scroll>
        {needsCheck && (
          <Card>
            <AgeCheck child={needsCheck} reload={reload} />
          </Card>
        )}
        {approvals.data && approvals.data.length > 0 && <Label>Waiting for your approval</Label>}
        {approvals.data?.map((ap) => (
          <Card key={ap.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar emoji={ap.friend_avatar} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', color: colors.ink }}>
                  {ap.friend_name} and {ap.child_name}
                </Text>
                <Text style={{ color: colors.good, fontSize: 13 }}>
                  {ap.friend_parent_verified ? '✓ Verified parent' : 'Parent not verified'} · {ap.friend_age_checked ? '✓ Age checked' : 'Age not checked'}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: space(3) }}>
              <Button title="Approve" onPress={() => a.run(async () => { if (!(await confirm(`Approve ${ap.friend_name}`))) return; await post(`/parent/approvals/${ap.id}`, { decision: 'approve' }); await approvals.reload(); })} style={{ flex: 1, paddingVertical: 10 }} />
              <Button title="Decline" kind="secondary" onPress={() => a.run(async () => { await post(`/parent/approvals/${ap.id}`, { decision: 'decline' }); await approvals.reload(); })} style={{ flex: 1, paddingVertical: 10 }} />
            </View>
          </Card>
        ))}
        <ErrorText>{a.error}</ErrorText>
        {me.children.map((c) => (
          <ChildCard key={c.id} child={c} reload={reload} tick={tick} />
        ))}
        <Button title="+ Add another child" kind="secondary" onPress={() => setAdding(true)} />
      </Scroll>
    </View>
  );
}

function ChildCard({ child, reload, tick }: { child: ParentMe['children'][number]; reload: () => Promise<void>; tick: number }) {
  const ov = useLoad(() => get<any>(`/parent/children/${child.id}/overview`), [child.id, tick]);
  const loc = useLoad(() => get<{ enabled: boolean; latest: ChildLocationPoint | null; history: ChildLocationPoint[] }>(`/parent/children/${child.id}/location`), [child.id, tick, child.location_sharing_enabled]);
  const holds = useLoad(() => get<any[]>(`/parent/children/${child.id}/holds`), [child.id, tick, child.holds_to_review, child.apologies_owed]);
  const confirm = useConfirmParent();
  const [code, setCode] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [showControls, setShowControls] = useState(false);
  const a = useAction();
  const statusPill = child.status === 'active' ? <Pill text="Account active" tone="good" /> : child.status === 'suspended' ? <Pill text="Paused for review" tone="warn" /> : <Pill text="Closed" tone="bad" />;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <Avatar emoji={child.avatar} size={50} />
        <View style={{ flex: 1, minWidth: 110 }}>
          <Text style={{ fontWeight: '800', fontSize: 18, color: colors.ink }}>{child.first_name}</Text>
        </View>
        {statusPill}
      </View>
      <Text style={{ color: colors.inkSoft, fontSize: 13, lineHeight: 19, marginTop: space(2) }}>
        Age {new Date().getFullYear() - child.birth_year}
        {ov.data ? ` · ${ov.data.warnings30d} warning(s) in 30 days` : ' · Loading activity'}
        {ov.data?.usage ? ` · ${ov.data.usage.minsUsed}/${ov.data.usage.limitMins}m today` : ''}
      </Text>
      <Text style={{ color: colors.inkSoft, fontSize: 11, marginTop: 4 }}>Account status only; this does not show whether {child.first_name} is online.</Text>

      {holds.data && holds.data.length > 0 && (
        <View style={{ backgroundColor: colors.warnSoft, borderRadius: 12, padding: space(4), marginTop: space(3), gap: 6 }}>
          <Text style={{ fontWeight: '800', color: colors.warn }}>✋ {child.first_name}&apos;s messages are stopped</Text>
          {holds.data.map((hd) => (
            <View key={hd.id} style={{ gap: 4 }}>
              <Body style={{ fontSize: 14 }}>
                {hd.kind === 'parent_review' ? `Sent to ${hd.sent_to ?? 'a friend'}:` : `Reported by ${hd.recipient}'s parent:`}{' '}
                <Text style={{ fontWeight: '800' }}>&quot;{hd.message_text}&quot;</Text>
              </Body>
              {hd.kind === 'apology' && <Body soft style={{ fontSize: 13 }}>{child.first_name} must delete it and apologise to {hd.recipient}. They&apos;ll see the steps in their Chats.</Body>}
            </View>
          ))}
          {holds.data.some((hd) => hd.kind === 'parent_review') && (
            <Button
              title="Reviewed – unlock with Face ID"
              onPress={() => a.run(async () => { if (!(await confirm(`Unlock ${child.first_name}'s messages`))) return; await post(`/parent/children/${child.id}/unlock`); await Promise.all([holds.reload(), reload()]); })}
              style={{ marginTop: 6, paddingVertical: 11 }}
            />
          )}
        </View>
      )}

      {code ? (
        <View style={{ backgroundColor: colors.blueSoft, borderRadius: 12, padding: space(4), marginTop: space(4), alignItems: 'center' }}>
          <Text style={{ color: colors.inkSoft }}>On {child.first_name}&apos;s phone, open Peerpod › &quot;Set up my phone&quot; and type:</Text>
          <Text selectable style={{ fontSize: 32, fontWeight: '800', letterSpacing: 6, color: colors.navy, marginVertical: 8 }}>{code}</Text>
          <Text style={{ color: colors.inkSoft, fontSize: 12 }}>Works once, for 15 minutes.</Text>
        </View>
      ) : (
        <Button title={`Sign in ${child.first_name}'s phone`} kind="secondary" disabled={child.age_check_status !== 'passed'} onPress={() => a.run(async () => { if (!(await confirm(`Sign in ${child.first_name}'s phone`))) return; setCode((await post<{ code: string }>(`/parent/children/${child.id}/pairing-code`)).code); })} style={{ marginTop: space(4), paddingVertical: 11 }} />
      )}
      <Button
        title="Sign out all phones"
        kind="ghost"
        onPress={() => a.run(async () => { if (!(await confirm(`Sign ${child.first_name} out of every phone`))) return; await post(`/parent/children/${child.id}/sign-out-devices`); })}
        style={{ marginTop: space(4), paddingVertical: 11, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg }}
      />

      {ov.data && (
        <View style={{ marginTop: space(4) }}>
          <Label>Friends</Label>
          {ov.data.friends.length === 0 && <Body soft style={{ fontSize: 14 }}>No friends yet. Friends are added in person by scanning a code.</Body>}
          {ov.data.friends.map((f: any) => (
            <View key={f.friendship_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
              <Text style={{ fontSize: 20 }}>{f.avatar}</Text>
              <Text style={{ flex: 1, color: colors.ink, fontWeight: '600' }}>{f.first_name}</Text>
              {f.status === 'pending' && <Pill text="Waiting" tone="grey" />}
              {f.status === 'blocked' && <Pill text="Blocked" tone="bad" />}
              {f.status === 'active' && f.child_status !== 'active' && <Pill text="Paused" tone="warn" />}
              {f.status === 'active' && (
                <Text onPress={() => a.run(async () => { await post(`/parent/children/${child.id}/friends/${f.friendship_id}/block`); await ov.reload(); })} style={{ color: colors.bad, fontWeight: '700' }}>
                  Block
                </Text>
              )}
            </View>
          ))}
          <Label>Classes</Label>
          {ov.data.classes.map((cl: any) => (
            <Body key={cl.id} style={{ fontSize: 14 }}>
              🏫 {cl.name} · {cl.teacher}, {cl.school_name}
            </Body>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space(2) }}>
            <View style={{ flex: 1 }}>
              <Field label="Class code from the teacher" value={joinCode} onChangeText={(v) => setJoinCode(v.toUpperCase())} autoCapitalize="characters" style={{ paddingVertical: 10 }} />
            </View>
            <Button title="Join" kind="secondary" disabled={joinCode.length < 4} onPress={() => a.run(async () => { await post(`/parent/children/${child.id}/classes`, { joinCode }); setJoinCode(''); await ov.reload(); })} style={{ marginBottom: space(4), paddingVertical: 11 }} />
          </View>
        </View>
      )}
      <Pressable onPress={() => setShowControls(!showControls)}>
        <Text style={{ color: colors.blue, fontWeight: '700', marginTop: space(2) }}>{showControls ? 'Hide' : 'Show'} quiet hours & time limit</Text>
      </Pressable>
      {showControls && (
        <View style={{ marginTop: space(3) }}>
          <ChildControls child={child} reload={reload} />
        </View>
      )}
      <View style={{ marginTop: space(4), padding: space(3), borderRadius: 12, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', color: colors.ink }}>GPS check-in (parent only)</Text>
            <Body soft style={{ fontSize: 12 }}>
              Updates while Peerpod is open on {child.first_name}&apos;s phone. Never shared with friends, teachers or anyone else.
            </Body>
          </View>
          <Switch
            value={!!(loc.data?.enabled ?? child.location_sharing_enabled)}
            disabled={a.busy}
            onValueChange={(v) => {
              a.run(async () => {
                await patch(`/parent/children/${child.id}`, { locationSharingEnabled: v });
                await Promise.all([reload(), loc.reload()]);
              });
            }}
            trackColor={{ true: colors.blue }}
          />
        </View>
        {(loc.data?.enabled ?? child.location_sharing_enabled) && (
          <View style={{ marginTop: space(3), gap: 6 }}>
            {loc.data?.latest ? (
              <>
                <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 14 }}>
                  📍 {loc.data.latest.label ?? `${loc.data.latest.lat.toFixed(5)}, ${loc.data.latest.lng.toFixed(5)}`}
                </Text>
                <Text style={{ color: colors.inkSoft, fontSize: 12 }}>
                  Coordinates: {loc.data.latest.lat.toFixed(5)}, {loc.data.latest.lng.toFixed(5)}
                  {loc.data.latest.accuracy_m ? ` (±${Math.round(loc.data.latest.accuracy_m)}m)` : ''} ·{' '}
                  {new Date(loc.data.latest.recorded_at).toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                  <Button
                    title="Open on map"
                    kind="secondary"
                    icon="map-outline"
                    onPress={() => Linking.openURL(buildMapUrl(loc.data!.latest!.lat, loc.data!.latest!.lng, `${child.first_name}'s check-in`))}
                    style={{ flex: 1, paddingVertical: 9 }}
                  />
                  <Button
                    title="Refresh"
                    kind="ghost"
                    onPress={() => loc.reload()}
                    style={{ paddingVertical: 9, paddingHorizontal: 14 }}
                  />
                </View>
                {loc.data.history.length > 0 && (
                  <Pressable
                    onPress={() =>
                      a.run(async () => {
                        await del(`/parent/children/${child.id}/location`);
                        await loc.reload();
                      })
                    }
                    style={{ marginTop: 4, alignSelf: 'flex-start' }}
                  >
                    <Text style={{ color: colors.inkSoft, fontSize: 12, fontWeight: '700' }}>Clear location history</Text>
                  </Pressable>
                )}
              </>
            ) : (
              <View style={{ gap: 6 }}>
                <Body soft style={{ fontSize: 13 }}>
                  Waiting for {child.first_name}&apos;s phone to share a location check-in (updates when Peerpod is open and location permission is allowed).
                </Body>
                <Button title="Refresh" kind="ghost" onPress={() => loc.reload()} style={{ alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 12 }} />
              </View>
            )}
          </View>
        )}
      </View>
      <Button
        title={`Remove ${child.first_name}'s profile`}
        kind="danger"
        onPress={() => a.run(async () => {
          if (!(await confirm(`Remove ${child.first_name}'s profile and data`))) return;
          await del(`/parent/children/${child.id}`);
          await reload();
        })}
        style={{ marginTop: space(3), paddingVertical: 10 }}
      />
      <ErrorText>{a.error ?? ov.error}</ErrorText>
    </Card>
  );
}

function Learning({ me, reload }: { me: ParentMe; reload: () => Promise<void> }) {
  const l = useLoad(() => get<any>('/parent/learning'), [me.parent.offers_opt_in]);
  const toggle = async (v: boolean) => {
    await patch('/parent/me', { offersOptIn: v });
    await reload();
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Learning" />
      <Scroll>
        <ErrorText>{l.error}</ErrorText>
        {l.data?.requests.length > 0 && <Label>From your kids</Label>}
        {l.data?.requests.map((r: any) => (
          <Card key={r.item_id + r.child_name} style={{ backgroundColor: colors.purpleSoft, borderColor: colors.purpleSoft }}>
            <Body>
              {r.teacher} assigned <Text style={{ fontWeight: '800' }}>{r.title}</Text> to {r.child_name}&apos;s class. {r.child_name} asked you to have a look.
            </Body>
            <Body soft style={{ fontSize: 13, marginTop: 4 }}>
              {r.publisher} · {r.format} · {money(r.price_cents)}. It&apos;s your call.
            </Body>
            {r.url && <Button title="View" kind="secondary" onPress={() => Linking.openURL(r.url)} style={{ marginTop: space(3), paddingVertical: 9 }} />}
          </Card>
        ))}

        <Label>Learning Library</Label>
        <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>
          Resources from verified education publishers. Your child only sees what their teacher assigns, and never sees prices.
        </Body>
        {l.data?.library.length === 0 && <Empty icon="library-outline" title="The library is being stocked" />}
        {l.data?.library.map((i: any) => (
          <Card key={i.id} style={{ flexDirection: 'row', gap: 12 }}>
            <Avatar emoji={i.emoji} size={46} tint={colors.purpleSoft} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: colors.ink }}>{i.title}</Text>
              <Text style={{ color: colors.inkSoft, fontSize: 13 }}>
                {i.publisher} ✓ · {i.year_level} · {i.format}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
                <Pill text="Paid partner" tone="grey" />
                <Text style={{ fontWeight: '800', color: colors.ink }}>{money(i.price_cents)}</Text>
              </View>
            </View>
          </Card>
        ))}

        <Label>Learning offers</Label>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Body style={{ flex: 1, fontSize: 14 }}>Get offers from verified education partners. Sent by Peerpod. Your email is never shared.</Body>
          <Switch value={me.parent.offers_opt_in} onValueChange={toggle} trackColor={{ true: colors.blue }} />
        </Card>
        {me.parent.offers_opt_in &&
          (l.data?.offers.length ? (
            l.data.offers.map((o: any) => (
              <Card key={o.id} onPress={() => post(`/parent/offers/${o.id}/open`)}>
                <Pill text="Paid partner" tone="grey" />
                <Text style={{ fontWeight: '800', color: colors.ink, marginTop: 6 }}>{o.title}</Text>
                <Body soft style={{ fontSize: 14 }}>{o.body}</Body>
                <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 6 }}>From {o.publisher}</Text>
              </Card>
            ))
          ) : (
            <Body soft style={{ fontSize: 13 }}>No offers yet.</Body>
          ))}

        <Label>For publishers: partner plans</Label>
        <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>
          Verified publishers (ABN, ID and content review) pay a monthly plan to list resources and reach opted-in parents and teachers. They never get names or emails.
        </Body>
        {PARTNER_PLANS.map((p) => (
          <Card key={p.name}>
            <Text style={{ fontWeight: '800', color: colors.ink }}>{p.name}</Text>
            {p.features.map((f) => (
              <Body key={f} style={{ fontSize: 14 }}>• {f}</Body>
            ))}
          </Card>
        ))}
      </Scroll>
    </View>
  );
}

function Account({ me, reload, onSignOut }: { me: ParentMe; reload: () => Promise<void>; onSignOut: () => void }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [safety, setSafety] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [name, setName] = useState(me.parent.name);
  const confirm = useConfirmParent();
  const a = useAction();
  const sub = me.subscription;
  if (safety) return <SafetyInfo onBack={() => setSafety(false)} first="parents" />;
  return (
    <View style={{ flex: 1 }}>
      <Header title="Account" />
      <Scroll>
        <Card style={{ backgroundColor: colors.goodSoft, borderColor: colors.goodSoft }}>
          <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16 }}>🛡️ How Peerpod keeps your family safe</Text>
          <Body soft style={{ fontSize: 14, marginTop: 2 }}>Every safety and security measure, for parents, schools and regulators.</Body>
          <Button title="See safety & security" kind="secondary" onPress={() => setSafety(true)} style={{ marginTop: space(3), paddingVertical: 10 }} />
        </Card>
        <Card>
          <Label>Parent</Label>
          {editingProfile ? (
            <>
              <Field label="Your name" value={name} onChangeText={setName} autoCapitalize="words" />
              <Button title="Save profile" disabled={!name.trim() || a.busy} onPress={() => a.run(async () => { await patch('/parent/me', { name: name.trim() }); await reload(); setEditingProfile(false); })} />
              <Button title="Cancel" kind="ghost" onPress={() => { setName(me.parent.name); setEditingProfile(false); }} />
            </>
          ) : (
            <>
              <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16 }}>{me.parent.name}</Text>
              <Button title="Edit profile" kind="ghost" onPress={() => setEditingProfile(true)} style={{ alignSelf: 'flex-start', marginTop: 4, paddingVertical: 6 }} />
            </>
          )}
          <Body soft>{me.parent.email}</Body>
          <Body soft>{me.parent.mobile}</Body>
          <Text style={{ color: colors.good, fontWeight: '700', marginTop: 4 }}>✓ Verified adult · ref {me.parent.idv_ref}</Text>
          <ErrorText>{a.error}</ErrorText>
        </Card>
        <Card>
          <Label>Family plan</Label>
          {sub ? (
            <>
              <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 18 }}>
                {PLANS[sub.plan].name} · {PLANS[sub.plan].price} {PLANS[sub.plan].per}
              </Text>
              <Body soft style={{ fontSize: 14 }}>
                {sub.status === 'trial' ? 'Free trial' : sub.status === 'cancelled' ? 'Cancelled' : sub.status === 'expired' ? 'Ended' : 'Active'} ·{' '}
                {sub.status === 'cancelled' || sub.status === 'expired' ? 'access until' : 'renews'} {shortDate(sub.expires_at)}
              </Body>
              <Body soft style={{ fontSize: 14 }}>We email you {RENEWAL_REMINDER_DAYS} days before each renewal.</Body>
            </>
          ) : (
            <Body>No plan.</Body>
          )}
          <Button title="Manage plan" kind="secondary" onPress={() => Linking.openURL(Platform.OS === 'ios' ? 'https://apps.apple.com/account/subscriptions' : 'https://play.google.com/store/account/subscriptions')} style={{ marginTop: space(3), paddingVertical: 10 }} />
          <Button title="Restore purchase" kind="ghost" onPress={() => a.run(async () => { await restorePurchases(me.parent.id); })} style={{ marginTop: space(1), paddingVertical: 8 }} />
        </Card>
        <Card>
          <Label>Your data</Label>
          <Body>Share a readable report with family, or a full JSON copy for a machine-readable backup.</Body>
          <Button
            title="Share readable data report"
            kind="secondary"
            onPress={() => a.run(async () => { const data = await get<any>('/parent/export'); await Share.share({ message: formatDataReport(data) }); })}
            style={{ marginTop: space(3), paddingVertical: 10 }}
          />
          <Button
            title="Share complete JSON export"
            kind="ghost"
            onPress={() => a.run(async () => { const data = await get('/parent/export'); await Share.share({ message: JSON.stringify(data, null, 2) }); })}
            style={{ marginTop: space(1), paddingVertical: 8 }}
          />
          {confirmDelete ? (
            <View style={{ marginTop: space(3), gap: 8 }}>
              <Body style={{ color: colors.bad, fontWeight: '700' }}>This deletes your account and your children&apos;s accounts. It can&apos;t be undone. Messages held for an open safety review are kept until it closes.</Body>
              <Button title="Yes, delete everything" kind="danger" onPress={() => a.run(async () => { if (!(await confirm('Delete your Peerpod account'))) return; await del('/parent/me'); onSignOut(); })} />
              <Button title="Cancel" kind="ghost" onPress={() => setConfirmDelete(false)} />
            </View>
          ) : (
            <Button title="Delete account" kind="danger" onPress={() => setConfirmDelete(true)} style={{ marginTop: space(3), paddingVertical: 10 }} />
          )}
          <ErrorText>{a.error}</ErrorText>
        </Card>
        <Button title="Sign out" kind="ghost" onPress={onSignOut} />
      </Scroll>
    </View>
  );
}

function formatDataReport(data: any): string {
  const lines = [
    'PEERPOD FAMILY DATA REPORT',
    `Exported: ${new Date(data.exportedAt).toLocaleString('en-AU')}`,
    '',
    'PARENT',
    `Name: ${data.parent?.name ?? '—'}`,
    `Email: ${data.parent?.email ?? '—'}`,
    `Adult verification: ${data.parent?.idv_status ?? '—'}`,
    '',
    `CHILDREN (${data.children?.length ?? 0})`,
  ];
  for (const child of data.children ?? []) {
    lines.push(`• ${child.first_name} · born ${child.birth_year} · account ${child.status}`);
  }
  lines.push('', `ALERTS (${data.alerts?.length ?? 0})`);
  for (const alert of data.alerts ?? []) {
    lines.push(`• ${new Date(alert.created_at).toLocaleDateString('en-AU')} · ${alert.category ?? alert.kind}: ${alert.action}`);
  }
  lines.push('', `MESSAGES SENT BY CHILDREN (${data.messagesSentByChildren?.length ?? 0})`);
  for (const message of data.messagesSentByChildren ?? []) {
    lines.push(`• ${message.child_name ?? 'Child'} · ${new Date(message.created_at).toLocaleString('en-AU')} · ${message.state}: ${message.body ?? '[photo or empty message]'}`);
  }
  lines.push('', `GPS CHECK-INS (${data.childLocations?.length ?? 0})`);
  for (const pt of data.childLocations ?? []) {
    lines.push(`• ${pt.child_name ?? 'Child'} · ${new Date(pt.recorded_at).toLocaleString('en-AU')} · ${pt.label ?? `${pt.lat}, ${pt.lng}`}`);
  }
  const subscription = data.subscription;
  lines.push('', 'SUBSCRIPTION', subscription ? `${subscription.plan} · ${subscription.status} · until ${new Date(subscription.expires_at).toLocaleDateString('en-AU')}` : 'No subscription');
  return lines.join('\n');
}
