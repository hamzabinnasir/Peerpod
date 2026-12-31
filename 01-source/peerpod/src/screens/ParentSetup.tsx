import React, { useEffect, useState } from 'react';
import { Linking, Pressable, Switch, Text, View } from 'react-native';
import { patch, post } from '../api/client';
import { Body, Button, Card, ErrorText, Field, Label, Pill, Scroll, Steps, Title, useAction } from '../components/ui';
import { purchasePlan, restorePurchases } from '../lib/billing';
import { AVATARS, PlanId, PLANS, RENEWAL_REMINDER_DAYS, TRIAL_DAYS } from '../lib/plans';
import { colors, radius, space } from '../lib/theme';

export interface ParentMe {
  parent: { id: string; name: string; email: string; mobile: string; email_verified_at: string | null; emailDeliveryStatus?: 'sent' | 'pending' | 'failed'; idv_status: string; idv_ref: string | null; offers_opt_in: boolean };
  children: {
    id: string;
    first_name: string;
    birth_year: number;
    avatar: string;
    age_check_status: string;
    recheck_reason?: string | null; // set when warning signs mean the age must be confirmed again
    status: string;
    invite_code: string;
    quiet_from: string;
    quiet_to: string;
    daily_limit_mins: number;
    location_sharing_enabled?: boolean;
    holds_to_review: number;
    apologies_owed: number;
  }[];
  subscription: { plan: PlanId; status: string; expires_at: string } | null;
  planActive: boolean;
  unreadAlerts: number;
}

// Which setup step the parent is up to, worked out from the server's data.
export function setupStep(me: ParentMe): number | null {
  if (!me.parent.email_verified_at) return 1;
  if (me.parent.idv_status !== 'verified') return 2;
  if (me.children.length === 0) return 3;
  // A safety re-check is handled in Family, not by sending the parent back through setup.
  if (me.children.some((c) => c.age_check_status !== 'passed' && !c.recheck_reason)) return 4;
  if (!me.planActive) return 5;
  return null;
}

export default function ParentSetup({ me, reload, onSignOut }: { me: ParentMe; reload: () => Promise<void>; onSignOut: () => void }) {
  const step = setupStep(me)!;
  return (
    <Scroll>
      <Steps step={step} total={5} />
      {step === 1 && <EmailStep email={me.parent.email} emailDeliveryStatus={me.parent.emailDeliveryStatus} reload={reload} />}
      {step === 2 && <IdStep status={me.parent.idv_status} reload={reload} />}
      {step === 3 && <AddChild reload={reload} />}
      {step === 4 && <AgeCheck child={me.children.find((c) => c.age_check_status !== 'passed')!} reload={reload} />}
      {step === 5 && <PlanStep parentId={me.parent.id} reload={reload} />}
      <Button title="Sign out" kind="ghost" onPress={onSignOut} style={{ marginTop: space(6) }} />
    </Scroll>
  );
}

function EmailStep({ email, emailDeliveryStatus, reload }: { email: string; emailDeliveryStatus?: 'sent' | 'pending' | 'failed'; reload: () => Promise<void> }) {
  const [code, setCode] = useState('');
  const a = useAction();
  const [cooldown, setCooldown] = useState(0);
  const [sentNotice, setSentNotice] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const resend = () =>
    a.run(async () => {
      setSentNotice(false);
      await post('/parent/resend-email-code');
      setCooldown(30);
      setSentNotice(true);
      await reload();
    });

  return (
    <>
      <Title>Check your email</Title>
      <Body soft style={{ marginBottom: space(5) }}>
        {emailDeliveryStatus === 'failed'
          ? `We generated a 6-digit code for ${email}, but couldn't deliver the email yet.`
          : `We sent a 6-digit code to ${email}.`}
      </Body>
      {emailDeliveryStatus === 'failed' && !a.error && (
        <ErrorText>The verification email could not be sent right now. Check the server&apos;s email settings, then tap Send a new code.</ErrorText>
      )}
      <Field label="Verification code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="6-digit code" style={{ fontSize: 24, letterSpacing: 6, textAlign: 'center' }} />
      {sentNotice && (
        <Body style={{ color: colors.good, fontWeight: '700', marginBottom: space(3) }}>
          A new verification code was sent to {email}.
        </Body>
      )}
      <ErrorText>{a.error}</ErrorText>
      <Button title="Confirm email" disabled={code.length !== 6 || a.busy} onPress={() => a.run(async () => { await post('/parent/verify-email', { code }); await reload(); })} />
      <Button
        title={a.busy ? 'Sending…' : cooldown > 0 ? `Send a new code (${cooldown}s)` : 'Send a new code'}
        kind="ghost"
        disabled={cooldown > 0 || a.busy}
        onPress={resend}
        style={{ marginTop: space(2) }}
      />
    </>
  );
}

function IdStep({ status, reload }: { status: string; reload: () => Promise<void> }) {
  const a = useAction();
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const startVerification = () =>
    a.run(async () => {
      const r = await post<{ status: string; url?: string }>('/parent/verification/start');
      if (r.url) {
        setPendingUrl(r.url);
        Linking.openURL(r.url);
      } else {
        setPendingUrl(null);
        await reload();
      }
    });
  return (
    <>
      <Title>Verify you&apos;re an adult</Title>
      <Body soft style={{ marginBottom: space(5) }}>
        Peerpod never sees or keeps your ID or selfie. Our accredited verification partner checks them and tells us only &quot;verified&quot; or &quot;not verified.&quot;
      </Body>
      {[
        ['Digital ID (e.g. myID)', 'Fastest. No photos needed.'],
        ["Driver's licence + selfie", 'Scan your licence, then a live selfie match.'],
        ['Passport + selfie', 'Scan your passport, then a live selfie match.'],
      ].map(([h, b]) => (
        <Card key={h}>
          <Text style={{ fontWeight: '800', fontSize: 16, color: colors.ink }}>{h}</Text>
          <Body soft>{b}</Body>
        </Card>
      ))}
      <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>
        You&apos;ll choose your method on the verification partner&apos;s secure page.
      </Body>
      {status === 'failed' && <ErrorText>The last check didn&apos;t pass. Please try again or contact support.</ErrorText>}
      <ErrorText>{a.error}</ErrorText>
      {pendingUrl || status === 'pending' ? (
        <>
          {pendingUrl && <Button title="Open verification page" onPress={() => Linking.openURL(pendingUrl)} />}
          <Button title="I've finished – check again" kind="secondary" onPress={() => a.run(reload)} style={{ marginTop: space(3) }} />
          <Button title={a.busy ? 'Starting…' : 'Start verification again'} kind="ghost" disabled={a.busy} onPress={startVerification} style={{ marginTop: space(2) }} />
        </>
      ) : (
        <Button title={a.busy ? 'Starting…' : 'Start verification'} disabled={a.busy} onPress={startVerification} />
      )}
    </>
  );
}

export function AddChild({ reload, onDone }: { reload: () => Promise<void>; onDone?: () => void }) {
  const thisYear = new Date().getFullYear();
  const [name, setName] = useState('');
  const [birthYear, setBirthYear] = useState(thisYear - 12);
  const [avatar, setAvatar] = useState(AVATARS[0]);
  const [confirm, setConfirm] = useState(false);
  const age = thisYear - birthYear;
  const ageOk = age >= 10 && age <= 15;
  const a = useAction();
  return (
    <>
      <Title>Add your child</Title>
      <Body soft style={{ marginBottom: space(5) }}>
        Only a first name and avatar are shown to friends. No photo, surname or school is public.
      </Body>
      <Field label="Child's first name" value={name} onChangeText={setName} placeholder="e.g. Mia" />
      <Label>Year of birth</Label>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: space(2) }}>
        <Button title="–" kind="secondary" onPress={() => setBirthYear(birthYear - 1)} style={{ width: 56 }} />
        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.ink, minWidth: 70, textAlign: 'center' }}>{birthYear}</Text>
        <Button title="+" kind="secondary" onPress={() => setBirthYear(Math.min(birthYear + 1, thisYear))} style={{ width: 56 }} />
        <Pill text={`Age ${age}`} tone={ageOk ? 'good' : 'bad'} />
      </View>
      {!ageOk && <Body style={{ color: colors.bad, marginBottom: space(3) }}>Peerpod is for ages 10 to 15.</Body>}
      <Label>Avatar</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: space(5) }}>
        {AVATARS.map((x) => (
          <Pressable key={x} onPress={() => setAvatar(x)} accessibilityRole="button" accessibilityLabel={`Choose avatar ${x}`} accessibilityState={{ selected: avatar === x }} style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: avatar === x ? colors.blueSoft : '#fff', borderWidth: 2, borderColor: avatar === x ? colors.blue : colors.line }}>
            <Text style={{ fontSize: 26 }}>{x}</Text>
          </Pressable>
        ))}
      </View>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Switch value={confirm} onValueChange={setConfirm} trackColor={{ true: colors.blue }} />
        <Body style={{ flex: 1 }}>I am this child&apos;s parent or legal guardian.</Body>
      </Card>
      <ErrorText>{a.error}</ErrorText>
      <Button
        title={a.busy ? 'Adding…' : 'Continue'}
        disabled={!name.trim() || !ageOk || !confirm || a.busy}
        onPress={() =>
          a.run(async () => {
            await post('/parent/children', { firstName: name.trim(), birthYear, avatar, guardianConfirmed: true });
            await reload();
            onDone?.();
          })
        }
      />
    </>
  );
}

export function AgeCheck({ child, reload }: { child: ParentMe['children'][number]; reload: () => Promise<void> }) {
  const a = useAction();
  const [url, setUrl] = useState<string | null>(null);
  const startAgeCheck = () =>
    a.run(async () => {
      const r = await post<{ status: string; url?: string }>(`/parent/children/${child.id}/age-check/start`);
      if (r.url) {
        setUrl(r.url);
        Linking.openURL(r.url);
      } else {
        setUrl(null);
        await reload();
      }
    });
  return (
    <>
      <Title>{child.recheck_reason ? `Age re-check needed for ${child.first_name}` : `Quick age check for ${child.first_name}`}</Title>
      {child.recheck_reason && (
        <Body style={{ marginBottom: space(3), color: colors.warn, fontWeight: '700' }}>
          Some activity on {child.first_name}&apos;s account matched warning signs we watch for, so messaging is paused until this is done. If anyone else has been using the account, please tell us.
        </Body>
      )}
      <Body soft style={{ marginBottom: space(5) }}>
        Hand the phone to {child.first_name}. A short face check confirms they&apos;re a child, which stops adults pretending to be kids. The image is deleted straight away.
      </Body>
      <View style={{ alignSelf: 'center', width: 180, height: 210, borderRadius: 100, borderWidth: 4, borderColor: colors.blue, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', marginBottom: space(5) }}>
        <Text style={{ fontSize: 80 }}>{child.avatar}</Text>
      </View>
      {child.age_check_status === 'failed' && <ErrorText>The age check didn&apos;t pass. Our team will contact you.</ErrorText>}
      <ErrorText>{a.error}</ErrorText>
      {url || child.age_check_status === 'pending' ? (
        <>
          {url && <Button title="Open age check" onPress={() => Linking.openURL(url)} />}
          <Button title="Finished – check again" kind="secondary" onPress={() => a.run(reload)} style={{ marginTop: space(3) }} />
          <Button title={a.busy ? 'Starting…' : 'Start face check again'} kind="ghost" disabled={a.busy} onPress={startAgeCheck} style={{ marginTop: space(2) }} />
        </>
      ) : (
        <Button title={a.busy ? 'Starting…' : 'Start face check'} disabled={a.busy} onPress={startAgeCheck} />
      )}
    </>
  );
}

function PlanStep({ parentId, reload }: { parentId: string; reload: () => Promise<void> }) {
  const [plan, setPlan] = useState<PlanId>('yearly');
  const a = useAction();
  return (
    <>
      <Title>Choose your family plan</Title>
      <Body soft style={{ marginBottom: space(5) }}>
        {TRIAL_DAYS} days free, then monthly or yearly. Every safety feature is included in both. No ads, ever.
      </Body>
      {(Object.keys(PLANS) as PlanId[]).map((id) => {
        const p = PLANS[id];
        const on = plan === id;
        return (
          <Card key={id} onPress={() => setPlan(id)} style={{ borderColor: on ? colors.blue : colors.line, borderWidth: on ? 2 : 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', fontSize: 18, color: colors.ink }}>{p.name}</Text>
              {id === 'yearly' && <Pill text="Best value" tone="purple" />}
            </View>
            <Text style={{ marginTop: 4 }}>
              <Text style={{ fontSize: 28, fontWeight: '800', color: colors.blue }}>{p.price}</Text>
              <Text style={{ color: colors.inkSoft }}> {p.per}</Text>
            </Text>
            <Body soft style={{ fontSize: 14 }}>
              {p.note}
            </Body>
          </Card>
        );
      })}
      <Card>
        <Body style={{ fontSize: 14 }}>• Charged through your App Store or Google Play account</Body>
        <Body style={{ fontSize: 14 }}>• We email you {RENEWAL_REMINDER_DAYS} days before every renewal</Body>
        <Body style={{ fontSize: 14 }}>• Cancel any time in your store subscription settings</Body>
      </Card>
      <ErrorText>{a.error}</ErrorText>
      <Button title={a.busy ? 'Starting…' : `Start ${TRIAL_DAYS}-day free trial`} disabled={a.busy} onPress={() => a.run(async () => { await purchasePlan(plan, parentId); await reload(); })} />
      <Button title="Restore previous purchase" kind="ghost" disabled={a.busy} onPress={() => a.run(async () => { await restorePurchases(parentId); await reload(); })} style={{ marginTop: space(2) }} />
    </>
  );
}

// Quick quiet-hours and time-limit settings for one child.
export function ChildControls({ child, reload }: { child: ParentMe['children'][number]; reload: () => Promise<void> }) {
  const a = useAction();
  const limits = [60, 90, 120, 180];
  const quiet: [string, string, string][] = [
    ['20:00', '07:00', '8pm–7am'],
    ['21:00', '07:00', '9pm–7am'],
    ['22:00', '06:30', '10pm–6:30am'],
  ];
  const save = (body: object) => a.run(async () => { await patch(`/parent/children/${child.id}`, body); await reload(); });
  return (
    <View>
      <Label>Child profile avatar</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: space(3) }}>
        {AVATARS.map((avatar) => (
          <Pressable
            key={avatar}
            onPress={() => save({ avatar })}
            accessibilityRole="button"
            accessibilityState={{ selected: child.avatar === avatar }}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, borderWidth: 2, borderColor: child.avatar === avatar ? colors.blue : colors.line, backgroundColor: child.avatar === avatar ? colors.blueSoft : '#fff' }}
          >
            <Text style={{ fontSize: 22 }}>{avatar}</Text>
          </Pressable>
        ))}
      </View>
      <Body soft style={{ fontSize: 12, marginBottom: space(3) }}>Peerpod uses built-in avatars rather than children&apos;s photos to protect their identity.</Body>
      <Label>Quiet hours (no friend messages)</Label>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: space(3) }}>
        {quiet.map(([from, to, label]) => {
          const on = child.quiet_from === from && child.quiet_to === to;
          return (
            <Pressable key={label} onPress={() => save({ quietFrom: from, quietTo: to })} style={{ flex: 1, paddingVertical: 10, borderRadius: radius.sm, alignItems: 'center', backgroundColor: on ? colors.blue : colors.blueSoft }}>
              <Text style={{ fontWeight: '800', fontSize: 13, color: on ? '#fff' : colors.blue }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Label>Daily time limit</Label>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {limits.map((m) => (
          <Pressable key={m} onPress={() => save({ dailyLimitMins: m })} style={{ flex: 1, paddingVertical: 10, borderRadius: radius.sm, alignItems: 'center', backgroundColor: child.daily_limit_mins === m ? colors.blue : colors.blueSoft }}>
            <Text style={{ fontWeight: '800', color: child.daily_limit_mins === m ? '#fff' : colors.blue }}>{m < 120 ? `${m}m` : `${m / 60}h`}</Text>
          </Pressable>
        ))}
      </View>
      <ErrorText>{a.error}</ErrorText>
    </View>
  );
}
