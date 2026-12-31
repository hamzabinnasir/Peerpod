import React, { useEffect, useState } from 'react';
import { AppState, Linking, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { DEMO, get, post } from '../api/client';
import { useLoad, useRealtime } from '../api/session';
import { Avatar, Body, Button, Card, Empty, ErrorText, Field, Header, Label, Logo, Pill, Scroll, TabBar, useAction } from '../components/ui';
import { QrCode } from '../components/QrCode';
import { timeAgo } from '../lib/plans';
import { sendChildLocationCheckIn } from '../lib/location';
import { getRegisteredPushToken, notifyLocalMessage } from '../lib/notifications';
import { colors, radius, space } from '../lib/theme';
import ChatScreen, { ChatSummary } from './ChatScreen';
import ChildLearn from './ChildLearn';

interface DailyUsage {
  secondsUsed: number;
  minsUsed: number;
  limitMins: number;
  remainingSecs: number;
  limitReached: boolean;
}

interface ChildMe {
  id: string;
  first_name: string;
  avatar: string;
  invite_code: string;
  status: string;
  quiet_from: string;
  quiet_to: string;
  daily_limit_mins?: number;
  location_sharing_enabled?: boolean;
  planActive: boolean;
  hold: 'parent_review' | 'apology' | null;
  usage?: DailyUsage;
}

export default function ChildHome({ onSignOut }: { onSignOut: () => void }) {
  const me = useLoad(() => get<ChildMe>('/child/me'));
  const [tab, setTab] = useState('chats');
  const [open, setOpen] = useState<ChatSummary | null>(null);
  const [tick, setTick] = useState(0);
  const [liveUsage, setLiveUsage] = useState<DailyUsage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const usage = liveUsage ?? me.data?.usage ?? null;
  const limitReached = usage?.limitReached ?? false;

  useEffect(() => {
    if (DEMO || !me.data?.id || limitReached) return;
    let appState = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      appState = next;
    });
    const timer = setInterval(() => {
      if (appState !== 'active') return;
      if (Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      post<DailyUsage>('/child/usage', { seconds: 30 })
        .then((u) => {
          if (u) {
            setLiveUsage(u);
            setUsageError(null);
          }
        })
        .catch(() => setUsageError('Screen-time tracking could not sync. Reconnect to update today’s usage.'));
    }, 30_000);
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [me.data?.id, limitReached]);

  useEffect(() => {
    if (DEMO || !me.data?.id || !me.data.location_sharing_enabled) return;
    let appState = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      appState = next;
      if (next === 'active') sendChildLocationCheckIn(false).catch(() => {});
    });
    sendChildLocationCheckIn(true).catch(() => {});
    const timer = setInterval(() => {
      if (appState !== 'active') return;
      if (Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      sendChildLocationCheckIn(false).catch(() => {});
    }, 60_000);
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [me.data?.id, me.data?.location_sharing_enabled]);

  useRealtime((e) => {
    if (['message:new', 'friends:update', 'chat:update', 'chat:removed', 'class:update', 'location:toggle'].includes(e.type)) {
      setTick((t) => t + 1);
      if (e.type === 'friends:update' || e.type === 'location:toggle') me.reload();
      if (
        e.type === 'message:new' &&
        !getRegisteredPushToken() &&
        typeof e.senderName === 'string' &&
        e.senderId !== me.data?.id &&
        e.chatId !== open?.id
      ) {
        notifyLocalMessage(e.senderName, String(e.preview ?? 'New message'), { type: 'message', chatId: e.chatId });
      }
    }
  });
  if (open) {
    return (
      <ChatScreen
        chat={open}
        viewer="child"
        timeLimitReached={limitReached}
        onBack={() => {
          setOpen(null);
          setTick((t) => t + 1);
          me.reload();
        }}
      />
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {tab === 'chats' && <Chats me={me.data} usage={usage} usageError={usageError} tick={tick} onOpen={setOpen} />}
      {tab === 'friends' && <Friends me={me.data} tick={tick} />}
      {tab === 'learn' && <ChildLearn tick={tick} onOpen={setOpen} />}
      {tab === 'help' && <Help locationEnabled={!!me.data?.location_sharing_enabled} onSignOut={onSignOut} />}
      <TabBar
        tabs={[
          { key: 'chats', label: 'Chats', icon: 'chatbubbles' },
          { key: 'friends', label: 'Friends', icon: 'people' },
          { key: 'learn', label: 'Learn', icon: 'book' },
          { key: 'help', label: 'Help', icon: 'help-circle' },
        ]}
        active={tab}
        onChange={setTab}
      />
    </View>
  );
}

function Chats({ me, usage, usageError, tick, onOpen }: { me: ChildMe | null; usage: DailyUsage | null; usageError: string | null; tick: number; onOpen: (c: ChatSummary) => void }) {
  const chats = useLoad(() => get<(ChatSummary & { lastMessage: { preview: string; at: string; mine: boolean } | null })[]>('/chats'), [tick]);
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space(5), paddingVertical: space(2), backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line }}>
        <Logo width={130} wide />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {usage && <Pill text={`${usage.minsUsed}/${usage.limitMins}m`} tone={usage.limitReached ? 'warn' : 'grey'} />}
          {me && <Avatar emoji={me.avatar} size={38} />}
        </View>
      </View>
      <Scroll>
        {usageError && <ErrorText>{usageError}</ErrorText>}
        {me && <Text style={{ fontSize: 24, fontWeight: '800', color: colors.ink, marginBottom: space(3) }}>Hi {me.first_name} 👋</Text>}
        {usage?.limitReached && (
          <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
            <Body>You have reached your daily time limit ({usage.limitMins} minutes). Friend and group chats reopen tomorrow. Classwork and Help stay open.</Body>
          </Card>
        )}
        {me && me.status !== 'active' && (
          <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
            <Body>Your account is paused while our safety team checks something. Your parent knows. You can still read messages.</Body>
          </Card>
        )}
        {me?.hold && <HoldSteps tick={tick} />}
        {me && !me.planActive && (
          <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
            <Body>Your family&apos;s Peerpod plan has ended. Ask a parent to renew it.</Body>
          </Card>
        )}
        <ErrorText>{chats.error}</ErrorText>
        {chats.data?.length === 0 && <Empty icon="chatbubbles-outline" title="No chats yet" body="Add a friend in the Friends tab. Your parents will be asked to approve." />}
        {chats.data?.map((c) => (
          <Card key={c.id} onPress={() => onOpen(c)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: c.paused ? 0.55 : 1 }}>
            <Avatar emoji={c.avatar} tint={c.kind === 'class' ? colors.blueSoft : c.kind === 'group' ? colors.purpleSoft : '#FFF6DA'} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ fontWeight: '800', fontSize: 16, color: colors.ink }}>{c.title}</Text>
                {c.kind === 'class' && <Pill text="Class" />}
                {c.paused && <Pill text="Paused" tone="grey" />}
              </View>
              <Text numberOfLines={1} style={{ color: colors.inkSoft, marginTop: 2 }}>
                {c.lastMessage ? (c.lastMessage.mine ? 'You: ' : '') + c.lastMessage.preview : 'Say hi!'}
              </Text>
            </View>
            {c.lastMessage && <Text style={{ color: colors.inkSoft, fontSize: 12 }}>{timeAgo(c.lastMessage.at)}</Text>}
          </Card>
        ))}
      </Scroll>
    </View>
  );
}

// Shown when messaging is stopped because of a rude abbreviation or a put-down.
function HoldSteps({ tick }: { tick: number }) {
  const holds = useLoad(() => get<any[]>('/child/holds'), [tick]);
  const [sorry, setSorry] = useState('');
  const a = useAction();
  const h = holds.data?.[0];
  if (!h) return null;
  if (h.kind === 'parent_review') {
    return (
      <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
        <Text style={{ fontWeight: '800', color: colors.warn, fontSize: 16 }}>✋ Your messages are paused</Text>
        <Body style={{ marginTop: 4 }}>
          You sent <Text style={{ fontWeight: '800' }}>&quot;{h.message_text}&quot;</Text>.{' '}
          {h.category === 'Rude abbreviation' ? 'That has a rude abbreviation' : 'Words like that can really hurt someone'}, so it wasn&apos;t delivered. Your parent needs to check it and unlock your messages.
        </Body>
      </Card>
    );
  }
  return (
    <Card style={{ backgroundColor: colors.badSoft, borderColor: colors.badSoft }}>
      <Text style={{ fontWeight: '800', color: colors.bad, fontSize: 16 }}>✋ Your messages are stopped</Text>
      <Body style={{ marginTop: 4 }}>
        {h.recipient}&apos;s parent reported what you sent: <Text style={{ fontWeight: '800' }}>&quot;{h.message_text}&quot;</Text>. To chat again:
      </Body>
      <View style={{ marginTop: space(3), gap: space(2) }}>
        <Text style={{ fontWeight: '800', color: colors.ink }}>{h.message_deleted ? '✓' : '1.'} Delete the message</Text>
        {!h.message_deleted && <Button title="Delete it" kind="danger" onPress={() => a.run(async () => { await post(`/child/holds/${h.id}/delete-message`); await holds.reload(); })} style={{ paddingVertical: 10 }} />}
        <Text style={{ fontWeight: '800', color: h.message_deleted ? colors.ink : colors.inkSoft }}>2. Say sorry to {h.recipient}</Text>
        {h.message_deleted && (
          <>
            <TextInput
              value={sorry}
              onChangeText={setSorry}
              multiline
              accessibilityLabel={`Say sorry to ${h.recipient}`}
              placeholder={`Sorry ${h.recipient}, …`}
              placeholderTextColor={colors.inkSoft}
              style={{ minHeight: 80, backgroundColor: '#fff', borderRadius: 10, padding: 10, fontSize: 15, color: colors.ink, textAlignVertical: 'top' }}
            />
            <Button title="Send my apology" disabled={sorry.trim().length < 10 || a.busy} onPress={() => a.run(async () => { await post(`/child/holds/${h.id}/apologise`, { text: sorry.trim() }); setSorry(''); await holds.reload(); })} style={{ paddingVertical: 10 }} />
          </>
        )}
      </View>
      <ErrorText>{a.error}</ErrorText>
    </Card>
  );
}

function Friends({ me, tick }: { me: ChildMe | null; tick: number }) {
  const friends = useLoad(() => get<any[]>('/child/friends'), [tick]);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const a = useAction();
  const active = friends.data?.filter((f) => f.status === 'active') ?? [];

  const openScanner = async () => {
    if (!camPerm?.granted) {
      const res = await requestCamPerm();
      if (!res.granted) {
        a.setError('Camera permission is needed to scan a friend QR code.');
        return;
      }
    }
    setScanning(true);
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Friends" />
      <Scroll>
        {me && (
          <Card style={{ alignItems: 'center', backgroundColor: colors.blueSoft, borderColor: colors.blueSoft, gap: 8 }}>
            <Label>Your friend code</Label>
            <QrCode value={me.invite_code} size={150} />
            <Text selectable style={{ fontSize: 28, fontWeight: '800', letterSpacing: 5, color: colors.navy }}>{me.invite_code}</Text>
            <Body soft style={{ fontSize: 13, textAlign: 'center' }}>
              Show this QR code to a friend in person. Only share it with people you know in real life.
            </Body>
          </Card>
        )}
        <Field label="Add a friend: type or scan their code" value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} />
        {Platform.OS !== 'web' && (
          <Button title="📷 Scan friend's QR code" kind="secondary" onPress={openScanner} style={{ marginBottom: space(3) }} />
        )}
        <ErrorText>{a.error}</ErrorText>
        {msg && <Body style={{ color: colors.good, fontWeight: '700', marginBottom: space(3) }}>{msg}</Body>}
        <Button
          title="Send friend request"
          disabled={code.length < 6 || a.busy}
          onPress={() =>
            a.run(async () => {
              const r = await post<{ status: string; friendName?: string }>('/child/friends', { inviteCode: code });
              setCode('');
              setMsg(r.status === 'active' ? 'You are already friends.' : `Request sent to ${r.friendName}. Both your parents will be asked to approve.`);
              await friends.reload();
            })
          }
        />
        <Modal visible={scanning} animationType="slide" onRequestClose={() => setScanning(false)}>
          <View style={{ flex: 1, backgroundColor: '#000' }}>
            <Header title="Scan friend QR code" onBack={() => setScanning(false)} />
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => {
                const clean = String(data ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
                if (clean.length >= 6 && clean.length <= 12) {
                  setCode(clean);
                  setScanning(false);
                }
              }}
            />
          </View>
        </Modal>
        <View style={{ marginTop: space(6) }}>
          <Label>Your friends</Label>
          {friends.data?.length === 0 && <Body soft>No friends yet.</Body>}
          {friends.data?.map((f) => (
            <Card key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }} onPress={f.status === 'active' ? () => setPicked((p) => (p.includes(f.child_id) ? p.filter((x) => x !== f.child_id) : [...p, f.child_id])) : undefined}>
              <Avatar emoji={f.avatar} size={40} />
              <Text style={{ flex: 1, fontWeight: '700', color: colors.ink }}>{f.first_name}</Text>
              {f.status === 'pending' && <Pill text="Waiting for parents" tone="grey" />}
              {f.status === 'active' && picked.includes(f.child_id) && <Pill text="✓ In group" />}
            </Card>
          ))}
        </View>
        {active.length === 1 && (
          <Body soft style={{ fontSize: 13, marginTop: space(1) }}>
            Add at least 2 approved friends to create a group chat.
          </Body>
        )}
        {active.length > 1 && (
          <View style={{ marginTop: space(4) }}>
            <Label>Make a group chat</Label>
            <Body soft style={{ fontSize: 13, marginBottom: space(2) }}>Tap friends above to pick them, then name the group.</Body>
            <Field label="Group name" value={groupName} onChangeText={setGroupName} placeholder="e.g. Netball squad" />
            <Button
              title={`Create group (${picked.length})`}
              kind="secondary"
              disabled={!groupName.trim() || picked.length < 1 || a.busy}
              onPress={() => a.run(async () => { await post('/child/groups', { title: groupName.trim(), memberIds: picked }); setGroupName(''); setPicked([]); setMsg('Group created. Find it in Chats.'); })}
            />
          </View>
        )}
      </Scroll>
    </View>
  );
}

function Help({ locationEnabled, onSignOut }: { locationEnabled: boolean; onSignOut: () => void }) {
  const [category, setCategory] = useState<'bullying' | 'grooming' | 'self-harm' | 'unsafe-person' | 'other'>('bullying');
  const [details, setDetails] = useState('');
  const [sent, setSent] = useState(false);
  const [locMsg, setLocMsg] = useState<string | null>(null);
  const a = useAction();
  return (
    <View style={{ flex: 1 }}>
      <Header title="Help" />
      <Scroll>
        <Card style={{ backgroundColor: colors.badSoft, borderColor: colors.badSoft }}>
          <Text style={{ fontWeight: '800', color: colors.bad, fontSize: 16 }}>In danger right now? Call 000.</Text>
          <Button title="Call 000" kind="dangerSolid" icon="call" onPress={() => Linking.openURL('tel:000')} style={{ marginTop: space(2) }} />
        </Card>
        <Card style={{ backgroundColor: colors.purpleSoft, borderColor: colors.purpleSoft }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>Need to talk to someone?</Text>
          <Body style={{ marginVertical: space(2) }}>Kids Helpline is free and open 24/7. Call 1800 55 1800 or chat online.</Body>
          <Button title="Call Kids Helpline" onPress={() => Linking.openURL('tel:1800551800')} />
          <Button title="Chat online" kind="ghost" onPress={() => Linking.openURL('https://kidshelpline.com.au')} />
        </Card>
        <Card>
          <Label>Ask for help privately</Label>
          <Body soft>Send a message to the safety team and your parent. If anyone is in immediate danger, call 000 first.</Body>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space(2) }}>
            {([
              ['bullying', 'Bullying'],
              ['grooming', 'Grooming'],
              ['self-harm', 'Feeling unsafe'],
              ['unsafe-person', 'Unsafe person'],
              ['other', 'Other'],
            ] as const).map(([key, label]) => (
              <Pressable
                key={key}
                onPress={() => setCategory(key)}
                accessibilityRole="button"
                accessibilityState={{ selected: category === key }}
                style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: category === key ? colors.blue : colors.bg, borderWidth: 1, borderColor: category === key ? colors.blue : colors.line }}
              >
                <Text style={{ color: category === key ? '#fff' : colors.ink, fontWeight: '800', fontSize: 13 }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput
            value={details}
            onChangeText={setDetails}
            multiline
            maxLength={1000}
            accessibilityLabel="Tell us what happened"
            placeholder="Tell us what happened..."
            placeholderTextColor={colors.inkSoft}
            style={{ minHeight: 90, marginTop: space(2), backgroundColor: '#fff', borderRadius: 10, padding: 10, fontSize: 15, color: colors.ink, textAlignVertical: 'top', borderWidth: 1, borderColor: colors.line }}
          />
          <ErrorText>{a.error}</ErrorText>
          {sent ? (
            <Text style={{ marginTop: space(2), color: colors.good, fontWeight: '800' }}>Your help request was sent.</Text>
          ) : (
            <Button
              title="Send help request"
              kind="danger"
              disabled={details.trim().length < 5 || a.busy}
              onPress={() => a.run(async () => {
                await post('/child/help', { category, details: details.trim() });
                setSent(true);
                setDetails('');
              })}
              style={{ marginTop: space(2) }}
            />
          )}
        </Card>
        <Card>
          <Label>Location check-in with your parent</Label>
          {locationEnabled ? (
            <>
              <Body soft>Your parent turned on location check-ins. Only your verified parent or guardian can see where you check in — never friends or teachers.</Body>
              {locMsg && <Body style={{ color: colors.good, fontWeight: '700', marginTop: space(2) }}>{locMsg}</Body>}
              <Button
                title="Share my location now"
                kind="secondary"
                icon="location-outline"
                onPress={() =>
                  a.run(async () => {
                    const pt = await sendChildLocationCheckIn(true);
                    if (!pt) throw new Error('Allow location permission on this phone so your parent can see your check-in.');
                    setLocMsg(`Location sent to your parent${pt.label ? ` (${pt.label})` : ''}.`);
                  })
                }
                style={{ marginTop: space(2) }}
              />
            </>
          ) : (
            <Body soft>Location sharing is off. Your parent can turn it on from Family if they want GPS check-ins.</Body>
          )}
        </Card>
        <Card>
          <Label>Something made you feel bad?</Label>
          <Body>Tap Report under a message (or press and hold it), and it&apos;s reported. A grown-up on our safety team will look at it, and your parent will be told.</Body>
        </Card>
        <Card>
          <Label>Staying safe</Label>
          <Body>• Never share your address, school or passwords</Body>
          <Body>• Nobody should ask you to keep secrets from your parents</Body>
          <Body>• If someone asks for photos of you, tell a grown-up</Body>
          <Button title="eSafety tips for young people" kind="ghost" onPress={() => Linking.openURL('https://www.esafety.gov.au/young-people')} />
        </Card>
        <Button title="Sign out of this phone" kind="ghost" onPress={onSignOut} />
      </Scroll>
    </View>
  );
}
