import React, { useState } from 'react';
import { Platform, Pressable, Switch, Text, View } from 'react-native';
import { post } from '../api/client';
import { useSession } from '../api/session';
import { Body, Button, Card, ErrorText, Field, IconBadge, IconName, Label, Logo, Scroll, Title, useAction } from '../components/ui';
import { colors, space } from '../lib/theme';

type Screen = 'start' | 'parent' | 'child' | 'teacher' | 'school-admin';

export default function Auth() {
  const [screen, setScreen] = useState<Screen>('start');
  if (screen === 'parent') return <ParentAuth onBack={() => setScreen('start')} />;
  if (screen === 'child') return <ChildPair onBack={() => setScreen('start')} />;
  if (screen === 'teacher') return <TeacherAuth onBack={() => setScreen('start')} />;
  if (screen === 'school-admin') return <SchoolAdminAuth onBack={() => setScreen('start')} />;
  return <Start go={setScreen} />;
}

function Start({ go }: { go: (s: Screen) => void }) {
  return (
    <Scroll>
      <View style={{ alignItems: 'center', marginTop: space(6), marginBottom: space(6) }}>
        <Logo width={200} />
      </View>
      <Title style={{ textAlign: 'center' }}>Safe chat and learning for kids 10–15</Title>
      <Body soft style={{ textAlign: 'center', marginBottom: space(6) }}>
        Friends your parents approve. Classes your school runs. Every message checked before it arrives.
      </Body>
      {(
        [
          ['shield-checkmark', 'Checked before delivery', 'Hate, nudity, threats and swearing are stopped before your child sees them.', 'blue'],
          ['people', 'Parents set it up', 'A verified parent creates every account and approves every friend.', 'purple'],
          ['school', 'Built for learning', 'Class spaces, homework and a teacher-picked Learning Library.', 'good'],
          ['ban', 'No ads. No feed. No strangers.', 'We never sell data or show ads to children.', 'warn'],
        ] as [IconName, string, string, 'blue' | 'purple' | 'good' | 'warn'][]
      ).map(([icon, h, b, tone]) => (
        <View key={h} style={{ flexDirection: 'row', gap: 14, marginBottom: space(4), alignItems: 'flex-start' }}>
          <IconBadge name={icon} tone={tone} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600', fontSize: 16, color: colors.ink, marginBottom: 2 }}>{h}</Text>
            <Body soft style={{ fontSize: 14, lineHeight: 20 }}>
              {b}
            </Body>
          </View>
        </View>
      ))}
      <Button title="I'm a parent" onPress={() => go('parent')} style={{ marginTop: space(4) }} />
      <Button title="Set up my phone (kids)" kind="secondary" onPress={() => go('child')} style={{ marginTop: space(3) }} />
      <Button title="I'm a teacher" kind="ghost" onPress={() => go('teacher')} style={{ marginTop: space(2) }} />
      <Button title="I'm a school administrator" kind="ghost" onPress={() => go('school-admin')} style={{ marginTop: space(1) }} />
    </Scroll>
  );
}

function ParentAuth({ onBack }: { onBack: () => void }) {
  const { signIn } = useSession();
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [f, setF] = useState({ name: '', email: '', mobile: '', password: '', offersOptIn: false });
  const a = useAction();
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const submit = () =>
    a.run(async () => {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const r =
        mode === 'register'
          ? await post<{ token: string }>('/parent/register', { ...f, timezone })
          : await post<{ token: string }>('/parent/login', { email: f.email, password: f.password });
      await signIn('parent', r.token);
    });
  return (
    <Scroll>
      <Title>{mode === 'register' ? 'Create your parent account' : 'Welcome back'}</Title>
      <Body soft style={{ marginBottom: space(5) }}>
        {mode === 'register' ? 'Safety alerts are sent to this email and mobile.' : 'Sign in to your parent account.'}
      </Body>
      {mode === 'register' && <Field label="Your full name" value={f.name} onChangeText={set('name')} placeholder="e.g. Sarah Mitchell" autoComplete="name" />}
      <Field label="Email" value={f.email} onChangeText={set('email')} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
      {mode === 'register' && <Field label="Mobile" value={f.mobile} onChangeText={set('mobile')} placeholder="04xx xxx xxx" keyboardType="phone-pad" />}
      <Field label="Password (10+ characters)" value={f.password} onChangeText={set('password')} secureTextEntry autoComplete={mode === 'register' ? 'new-password' : 'current-password'} />
      {mode === 'register' && (
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 2 }}>Learning offers (optional)</Text>
            <Body soft style={{ fontSize: 14 }}>
              Send me offers from verified education partners. Peerpod sends them; your email is never shared. Unsubscribe any time.
            </Body>
          </View>
          <Switch value={f.offersOptIn} onValueChange={set('offersOptIn')} trackColor={{ true: colors.blue }} />
        </Card>
      )}
      <ErrorText>{a.error}</ErrorText>
      <Button title={a.busy ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'} onPress={submit} disabled={a.busy} />
      <Pressable onPress={() => setMode(mode === 'register' ? 'login' : 'register')} style={{ padding: space(4) }}>
        <Text style={{ textAlign: 'center', color: colors.blue, fontWeight: '600' }}>{mode === 'register' ? 'I already have an account' : 'Create a new account'}</Text>
      </Pressable>
      <Button title="Back" kind="ghost" onPress={onBack} />
    </Scroll>
  );
}

function ChildPair({ onBack }: { onBack: () => void }) {
  const { signIn } = useSession();
  const [code, setCode] = useState('');
  const a = useAction();
  return (
    <Scroll>
      <View style={{ alignItems: 'center', marginTop: space(6), marginBottom: space(4) }}>
        <IconBadge name="phone-portrait" size={64} />
      </View>
      <Title style={{ textAlign: 'center' }}>Set up your phone</Title>
      <Body soft style={{ textAlign: 'center', marginBottom: space(6) }}>
        Ask your parent to open Peerpod, go to Family and tap &quot;Sign in [your name]&apos;s phone&quot;. Then type the code they show you.
      </Body>
      <Field label="Code from your parent" value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder="e.g. K7PM3QXA" autoCapitalize="characters" autoCorrect={false} style={{ fontSize: 24, letterSpacing: 4, textAlign: 'center' }} />
      <ErrorText>{a.error}</ErrorText>
      <Button
        title={a.busy ? 'Checking…' : "Let's go"}
        disabled={code.length < 6 || a.busy}
        onPress={() =>
          a.run(async () => {
            const r = await post<{ token: string }>('/child/pair', { code: code.trim(), deviceLabel: `${Platform.OS} phone` });
            await signIn('child', r.token);
          })
        }
      />
      <Button title="Back" kind="ghost" onPress={onBack} style={{ marginTop: space(2) }} />
    </Scroll>
  );
}

const STATES = ['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'NT', 'ACT'];

function TeacherAuth({ onBack }: { onBack: () => void }) {
  const { signIn } = useSession();
  const [mode, setMode] = useState<'register' | 'login'>('login');
  const [f, setF] = useState({ name: '', email: '', password: '', registrationNumber: '', registrationState: 'QLD', schoolName: '', schoolContactEmail: '' });
  const a = useAction();
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Scroll>
      <Title>{mode === 'register' ? 'Teacher sign-up' : 'Teacher sign-in'}</Title>
      <Body soft style={{ marginBottom: space(5) }}>
        {mode === 'register'
          ? "We check your teacher registration and confirm with your school before you can reach students. This usually takes 1–2 school days."
          : 'Sign in to manage your classes.'}
      </Body>
      {mode === 'register' && <Field label="Full name" value={f.name} onChangeText={set('name')} />}
      <Field label="School email" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
      <Field label="Password (10+ characters)" value={f.password} onChangeText={set('password')} secureTextEntry />
      {mode === 'register' && (
        <>
          <Label>Registered in</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space(4) }}>
            {STATES.map((st) => (
              <Pressable key={st} onPress={() => set('registrationState')(st)} style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, backgroundColor: f.registrationState === st ? colors.blue : colors.blueSoft }}>
                <Text style={{ color: f.registrationState === st ? '#fff' : colors.blue, fontWeight: '600' }}>{st}</Text>
              </Pressable>
            ))}
          </View>
          <Field label="Teacher registration number" value={f.registrationNumber} onChangeText={set('registrationNumber')} />
          <Field label="School name" value={f.schoolName} onChangeText={set('schoolName')} />
          <Field label="Principal or office email (to confirm you work there)" value={f.schoolContactEmail} onChangeText={set('schoolContactEmail')} keyboardType="email-address" autoCapitalize="none" />
        </>
      )}
      <ErrorText>{a.error}</ErrorText>
      <Button
        title={a.busy ? 'Please wait…' : mode === 'register' ? 'Submit for approval' : 'Sign in'}
        disabled={a.busy}
        onPress={() =>
          a.run(async () => {
            const r = mode === 'register' ? await post<{ token: string }>('/teacher/register', f) : await post<{ token: string }>('/teacher/login', { email: f.email, password: f.password });
            await signIn('teacher', r.token);
          })
        }
      />
      <Pressable onPress={() => setMode(mode === 'register' ? 'login' : 'register')} style={{ padding: space(4) }}>
        <Text style={{ textAlign: 'center', color: colors.blue, fontWeight: '600' }}>{mode === 'register' ? 'I already have an account' : 'New teacher? Sign up'}</Text>
      </Pressable>
      <Button title="Back" kind="ghost" onPress={onBack} />
    </Scroll>
  );
}

function SchoolAdminAuth({ onBack }: { onBack: () => void }) {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const a = useAction();
  return (
    <Scroll>
      <View style={{ alignItems: 'center', marginTop: space(6), marginBottom: space(4) }}>
        <IconBadge name="business" size={64} tone="purple" />
      </View>
      <Title style={{ textAlign: 'center' }}>School administrator sign-in</Title>
      <Body soft style={{ textAlign: 'center', marginBottom: space(6) }}>
        Approve your school&apos;s teachers and import classrooms and students. Accounts are created by the Peerpod team for your school.
      </Body>
      <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@yourschool.edu.au" keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
      <ErrorText>{a.error}</ErrorText>
      <Button
        title={a.busy ? 'Signing in...' : 'Sign in'}
        disabled={a.busy || !email.trim() || !password}
        onPress={() =>
          a.run(async () => {
            const r = await post<{ token: string }>('/school-admin/login', { email: email.trim(), password });
            await signIn('school-admin', r.token);
          })
        }
      />
      <Button title="Back" kind="ghost" onPress={onBack} style={{ marginTop: space(2) }} />
    </Scroll>
  );
}