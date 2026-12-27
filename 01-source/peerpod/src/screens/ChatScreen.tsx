import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ApiError, del, get, patch, post } from '../api/client';
import { useRealtime } from '../api/session';
import { AuthImage, Button, ErrorText, Field, Header, Icon, Pill } from '../components/ui';
import { colors, radius, space } from '../lib/theme';

export interface ChatSummary {
  id: string;
  kind: 'friend' | 'group' | 'class';
  title: string;
  avatar: string;
  paused: boolean;
  caution?: boolean; // the other account has recent warning signs
}

interface Msg {
  id: string;
  mine: boolean;
  senderName: string | null;
  senderType: 'child' | 'teacher';
  state: 'delivered' | 'masked' | 'blocked' | 'support';
  kind: 'text' | 'photo';
  body: string | null;
  imageUrl: string | null;
  createdAt: string;
}

interface GroupMember {
  member_id: string;
  name: string;
  avatar: string;
  isCreator: boolean;
}

interface GroupInfo {
  title: string;
  isOwner: boolean;
}

export default function ChatScreen({ chat, onBack, viewer, timeLimitReached = false }: { chat: ChatSummary; onBack: () => void; viewer: 'child' | 'teacher'; timeLimitReached?: boolean }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [groupInfo, setGroupInfo] = useState<GroupInfo | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  const [groupTitle, setGroupTitle] = useState(chat.title);
  const [friends, setFriends] = useState<{ child_id: string; first_name: string; avatar: string; status: string }[]>([]);
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [confirmGroupAction, setConfirmGroupAction] = useState<'delete' | 'leave' | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [paused, setPaused] = useState(chat.paused || (viewer === 'child' && chat.kind !== 'class' && timeLimitReached));
  // "Think again" prompt for blame or unkind messages (nothing has been sent yet).
  const [rethink, setRethink] = useState<{ text: string } | null>(null);
  // Shown when a message had personal details, another app, a link or a meet-up.
  const [protectNote, setProtectNote] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const load = useCallback(async () => {
    try {
      const r = await get<{ messages: Msg[]; members: GroupMember[]; group: GroupInfo | null }>(`/chats/${chat.id}/messages`);
      setError(null);
      setMessages(r.messages);
      setMembers(r.members ?? []);
      setGroupInfo(r.group);
      if (r.group) setGroupTitle(r.group.title);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [chat.id]);

  useEffect(() => {
    let active = true;
    get<{ messages: Msg[]; members: GroupMember[]; group: GroupInfo | null }>(`/chats/${chat.id}/messages`)
      .then((r) => {
        if (active) {
          setMessages(r.messages);
          setMembers(r.members ?? []);
          setGroupInfo(r.group);
          if (r.group) setGroupTitle(r.group.title);
        }
      })
      .catch((e) => {
        if (active) setError((e as Error).message);
      });
    return () => {
      active = false;
    };
  }, [chat.id]);
  useRealtime((e) => {
    if (e.type === 'chat:removed' && e.chatId === chat.id) onBack();
    else if ((e.type === 'chat:update' && (!e.chatId || e.chatId === chat.id)) || (e.type === 'message:new' && e.chatId === chat.id)) load();
  });
  useEffect(() => {
    if (!showMembers || viewer !== 'child' || chat.kind !== 'group') return;
    get<typeof friends>('/child/friends')
      .then(setFriends)
      .catch((e) => setError((e as Error).message));
  }, [showMembers, viewer, chat.kind]);
  useEffect(() => {
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);
  }, [messages.length]);

  const send = async (payload: object) => {
    setSending(true);
    setError(null);
    try {
      const r = await post<{ verdict: string; category: string | null }>(`/chats/${chat.id}/messages`, payload);
      if (r.verdict === 'protect') {
        setProtectNote(true);
        return;
      }
      setProtectNote(false);
      if (r.verdict === 'rethink') {
        setRethink({ text: (payload as { text?: string }).text ?? '' });
        return;
      }
      if (r.verdict === 'hold') {
        setPaused(true);
        setError(
          r.category === 'Rude abbreviation'
            ? "That message has a rude abbreviation, so it wasn't sent. Your messages are paused until your parent checks it."
            : "That message could really hurt someone, so it wasn't sent. Your messages are paused until your parent checks it.",
        );
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && ['paused', 'suspended', 'parent_review', 'apology_required', 'age_recheck', 'daily_limit'].includes(e.code)) setPaused(true);
    } finally {
      setSending(false);
    }
  };

  const sendText = () => {
    const t = draft.trim();
    if (!t) return;
    setDraft('');
    send({ text: t });
  };

  const sendPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.6 });
    if (r.canceled || !r.assets[0]?.base64) return;
    const asset = r.assets[0];
    send({ imageBase64: asset.base64, mime: asset.mimeType === 'image/png' ? 'image/png' : 'image/jpeg' });
  };

  const report = async (m: Msg) => {
    try {
      await post(`/messages/${m.id}/report`, {});
      setError(null);
      setReportedIds((prev) => (prev.includes(m.id) ? prev : [...prev, m.id]));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const [reportedIds, setReportedIds] = useState<string[]>([]);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header
        title={`${chat.avatar}  ${groupInfo?.title ?? chat.title}`}
        onBack={onBack}
        right={
          chat.kind === 'group' && viewer === 'child' ? (
            <Pressable onPress={() => setShowMembers(true)} accessibilityRole="button">
              <Text style={{ color: colors.blue, fontWeight: '800' }}>Members · {members.length}</Text>
            </Pressable>
          ) : chat.kind === 'class' ? <Pill text="Teacher can see" /> : <Pill text="🛡️ Protected" tone="good" />
        }
      />
      <ScrollView ref={scroll} contentContainerStyle={{ padding: space(4), gap: space(2) }}>
        {chat.kind === 'class' && <Text style={{ textAlign: 'center', color: colors.inkSoft, fontSize: 12 }}>Class chats are visible to the teacher and parents.</Text>}
        {messages.length === 0 && <Text style={{ textAlign: 'center', color: colors.inkSoft, marginTop: space(10) }}>Say hi 👋</Text>}
        {messages.map((m) => (
          <Bubble key={m.id} m={m} group={chat.kind !== 'friend'} onReport={viewer === 'child' && !m.mine && m.state !== 'blocked' ? () => report(m) : undefined} reported={reportedIds.includes(m.id)} />
        ))}
      </ScrollView>
      <ErrorText>{error}</ErrorText>
      {chat.caution && viewer === 'child' && (
        <View style={{ marginHorizontal: space(3), marginTop: space(2), padding: space(3), borderRadius: radius.md, backgroundColor: colors.blueSoft }}>
          <Text style={{ color: colors.navy, fontSize: 14 }}>
            <Text style={{ fontWeight: '800' }}>Stay safe: </Text>never share where you live, your school, your number or other apps, and tell a parent straight away if anyone asks to meet you.
          </Text>
        </View>
      )}
      {protectNote && !paused && (
        <View style={{ margin: space(3), padding: space(4), borderRadius: radius.md, backgroundColor: colors.blueSoft, gap: 4 }}>
          <Text style={{ fontWeight: '800', color: colors.navy, fontSize: 16 }}>🛡️ Not sent, to keep you safe</Text>
          <Text style={{ color: colors.ink, fontSize: 15 }}>
            Addresses, phone numbers, schools, other apps, links and meet-ups can&apos;t be shared on Peerpod. Your parent has been told. If you want to catch up with a friend, ask your parent to organise it.
          </Text>
          <Pressable onPress={() => setProtectNote(false)} accessibilityRole="button" style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: colors.blue, fontWeight: '800' }}>OK</Text>
          </Pressable>
        </View>
      )}
      {rethink && !paused && (
        <View style={{ margin: space(3), padding: space(4), borderRadius: radius.md, backgroundColor: colors.warnSoft, gap: space(2) }}>
          <Text style={{ fontWeight: '800', color: colors.warn, fontSize: 16 }}>💭 Think again?</Text>
          <Text style={{ color: colors.ink, fontSize: 15 }}>
            &quot;{rethink.text}&quot; might hurt {chat.kind === 'friend' ? chat.title : 'someone'}&apos;s feelings. Blaming or putting people down makes them feel bad about themselves.
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Pressable
              onPress={() => {
                setDraft(rethink.text);
                setRethink(null);
              }}
              accessibilityRole="button"
              style={{ flexGrow: 1, minHeight: 44, borderRadius: radius.pill, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 }}
            >
              <Text style={{ color: '#fff', fontWeight: '800' }}>Change it</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                const t = rethink.text;
                setRethink(null);
                send({ text: t, confirmed: true });
              }}
              accessibilityRole="button"
              style={{ flexGrow: 1, minHeight: 44, borderRadius: radius.pill, backgroundColor: '#fff', borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 }}
            >
              <Text style={{ color: colors.inkSoft, fontWeight: '800' }}>Send anyway (counts as a warning)</Text>
            </Pressable>
          </View>
        </View>
      )}
      {paused ? (
        <View style={{ padding: space(4), backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: colors.line }}>
          <Text style={{ textAlign: 'center', color: colors.inkSoft }}>Messaging is paused right now. Check the top of your Chats to see why.</Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: space(3), backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: colors.line }}>
          <Pressable onPress={sendPhoto} accessibilityRole="button" accessibilityLabel="Send a photo" style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: colors.blueSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="image-outline" size={21} color={colors.blue} />
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            accessibilityLabel="Message"
            placeholder="Message"
            placeholderTextColor={colors.inkSoft}
            onSubmitEditing={sendText}
            returnKeyType="send"
            maxLength={2000}
            style={{ flex: 1, minWidth: 0, backgroundColor: colors.bg, borderRadius: radius.pill, paddingHorizontal: 16, paddingVertical: 11, fontSize: 16, color: colors.ink }}
          />
          <Pressable onPress={sendText} disabled={sending} accessibilityRole="button" accessibilityLabel="Send" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.blue, alignItems: 'center', justifyContent: 'center', opacity: sending ? 0.5 : 1 }}>
            <Icon name="send" size={19} color="#fff" style={{ marginLeft: 2 }} />
          </Pressable>
        </View>
      )}
      <Modal visible={showMembers} animationType="slide" onRequestClose={() => setShowMembers(false)}>
        <View style={{ flex: 1, backgroundColor: colors.bg }}>
          <Header title={`Group members (${members.length})`} onBack={() => setShowMembers(false)} />
          <ScrollView contentContainerStyle={{ padding: space(4), gap: space(2) }}>
            {groupInfo?.isOwner && (
              <View style={{ backgroundColor: '#fff', borderRadius: radius.md, padding: space(4) }}>
                <Field label="Group name" value={groupTitle} onChangeText={setGroupTitle} maxLength={40} />
                <Button
                  title="Save group name"
                  kind="secondary"
                  disabled={!groupTitle.trim() || groupTitle.trim() === groupInfo.title}
                  onPress={async () => {
                    try {
                      await patch(`/chats/${chat.id}`, { title: groupTitle.trim() });
                      await load();
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                />
              </View>
            )}
            {members.map((member) => (
              <View key={member.member_id} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: radius.md, padding: space(3), gap: 10 }}>
                <Text style={{ fontSize: 24 }}>{member.avatar}</Text>
                <Text style={{ flex: 1, color: colors.ink, fontWeight: '700' }}>{member.name}{member.isCreator ? ' · creator' : ''}</Text>
                {groupInfo?.isOwner && !member.isCreator && (
                  <Pressable
                    onPress={async () => {
                      try {
                        await del(`/chats/${chat.id}/members/${member.member_id}`);
                        await load();
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={{ color: colors.bad, fontWeight: '700' }}>Remove</Text>
                  </Pressable>
                )}
              </View>
            ))}
            {groupInfo?.isOwner && (
              <View style={{ backgroundColor: '#fff', borderRadius: radius.md, padding: space(4) }}>
                <Text style={{ color: colors.ink, fontWeight: '800', marginBottom: space(2) }}>Add approved friends</Text>
                {friends.filter((friend) => friend.status === 'active' && !members.some((member) => member.member_id === friend.child_id)).map((friend) => {
                  const picked = selectedFriends.includes(friend.child_id);
                  return (
                    <Pressable
                      key={friend.child_id}
                      onPress={() => setSelectedFriends((current) => picked ? current.filter((id) => id !== friend.child_id) : [...current, friend.child_id])}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }}
                    >
                      <Text>{picked ? '☑' : '☐'}</Text>
                      <Text style={{ color: colors.ink }}>{friend.avatar} {friend.first_name}</Text>
                    </Pressable>
                  );
                })}
                <Button
                  title={`Add selected (${selectedFriends.length})`}
                  kind="secondary"
                  disabled={!selectedFriends.length}
                  onPress={async () => {
                    try {
                      await post(`/chats/${chat.id}/members`, { memberIds: selectedFriends });
                      setSelectedFriends([]);
                      await load();
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                />
              </View>
            )}
            <ErrorText>{error}</ErrorText>
            {groupInfo?.isOwner ? (
              confirmGroupAction === 'delete' ? (
                <View style={{ gap: space(2), padding: space(3) }}>
                  <Text style={{ color: colors.bad, fontWeight: '700' }}>Delete this group and its messages? This cannot be undone. Groups with messages under safety review cannot be deleted.</Text>
                  <Button title="Confirm delete group" kind="danger" onPress={async () => {
                    try {
                      await del(`/chats/${chat.id}`);
                      onBack();
                    } catch (e) {
                      setError((e as Error).message);
                      setConfirmGroupAction(null);
                    }
                  }} />
                  <Button title="Cancel" kind="ghost" onPress={() => setConfirmGroupAction(null)} />
                </View>
              ) : (
                <Button title="Delete group" kind="danger" onPress={() => setConfirmGroupAction('delete')} />
              )
            ) : confirmGroupAction === 'leave' ? (
              <View style={{ gap: space(2), padding: space(3) }}>
                <Text style={{ color: colors.bad, fontWeight: '700' }}>Leave this group? It will disappear from your Chats.</Text>
                <Button title="Confirm leave group" kind="danger" onPress={async () => {
                  try {
                    await post(`/chats/${chat.id}/leave`);
                    onBack();
                  } catch (e) {
                    setError((e as Error).message);
                    setConfirmGroupAction(null);
                  }
                }} />
                <Button title="Cancel" kind="ghost" onPress={() => setConfirmGroupAction(null)} />
              </View>
            ) : (
              <Button title="Leave group" kind="danger" onPress={() => setConfirmGroupAction('leave')} />
            )}
          </ScrollView>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

function Bubble({ m, group, onReport, reported }: { m: Msg; group: boolean; onReport?: () => void; reported: boolean }) {
  if (m.state === 'blocked') {
    return (
      <View style={{ alignSelf: 'stretch', backgroundColor: colors.warnSoft, borderRadius: radius.md, padding: space(3), borderWidth: 1, borderColor: '#F3D9A4' }}>
        <Text style={{ fontWeight: '800', color: colors.warn }}>🛡️ {m.mine ? 'Message not sent' : `A ${m.kind === 'photo' ? 'photo' : 'message'} from ${m.senderName} was blocked`}</Text>
        <Text style={{ color: colors.ink, marginTop: 4, fontSize: 14 }}>
          {m.mine
            ? "It broke Peerpod's safety rules, so it wasn't delivered. Your parent has been told."
            : `It broke our safety rules, so you didn't see it. ${m.senderName} is paused while our team checks. Your parent has been told. You did nothing wrong.`}
        </Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <View style={{ alignSelf: m.mine ? 'flex-end' : 'flex-start', maxWidth: '80%' }}>
        {group && !m.mine && <Text style={{ fontSize: 12, color: colors.inkSoft, marginLeft: 10, marginBottom: 2 }}>{m.senderName}{m.senderType === 'teacher' ? ' (teacher)' : ''}</Text>}
        <Pressable onLongPress={onReport} delayLongPress={400} accessibilityHint="Long press to report this message">
          {m.kind === 'photo' && m.imageUrl ? (
            <AuthImage path={m.imageUrl} style={{ width: 220, height: 220, borderRadius: 16, backgroundColor: colors.line }} />
          ) : (
            <View style={{ backgroundColor: m.mine ? colors.blue : '#fff', borderRadius: 20, borderBottomRightRadius: m.mine ? 6 : 20, borderBottomLeftRadius: m.mine ? 20 : 6, paddingHorizontal: 14, paddingVertical: 10, borderWidth: m.mine ? 0 : 1, borderColor: colors.line }}>
              <Text style={{ color: m.mine ? '#fff' : colors.ink, fontSize: 16 }}>{m.body}</Text>
            </View>
          )}
        </Pressable>
        {m.state === 'masked' && <Text style={{ fontSize: 11, color: colors.warn, marginTop: 3, textAlign: m.mine ? 'right' : 'left', marginHorizontal: 8 }}>{m.mine ? 'Some words were hidden' : 'Some words were hidden. Sender warned.'}</Text>}
        {onReport && !reported && (
          <Pressable
            onPress={onReport}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={m.senderName ? `Report message from ${m.senderName}` : 'Report this message'}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              alignSelf: 'flex-start',
              marginTop: 4,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: '#fff',
              borderWidth: 1,
              borderColor: colors.line,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Icon name="flag-outline" size={13} color={colors.bad} />
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.bad }}>Report</Text>
          </Pressable>
        )}
        {reported && <Text style={{ fontSize: 11, color: colors.good, marginTop: 3, marginHorizontal: 8 }}>Reported. A grown-up on our safety team will look at it.</Text>}
      </View>
      {m.state === 'support' && (
        <View style={{ alignSelf: 'stretch', backgroundColor: colors.purpleSoft, borderRadius: radius.md, padding: space(3) }}>
          <Text style={{ fontWeight: '800', color: colors.purple }}>💜 {m.mine ? 'Are you OK?' : `${m.senderName} might need some help`}</Text>
          <Text style={{ color: colors.ink, marginTop: 4, fontSize: 14 }}>
            {m.mine ? "You don't have to deal with this alone. Kids Helpline is free, any time: 1800 55 1800." : 'Tell a grown-up you trust. Kids Helpline can help you both: 1800 55 1800.'}
          </Text>
          <Pressable onPress={() => Linking.openURL('tel:1800551800')} accessibilityRole="button" accessibilityLabel="Call Kids Helpline on 1800 55 1800">
            <Text style={{ color: colors.purple, fontWeight: '800', marginTop: 6 }}>Call Kids Helpline →</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
