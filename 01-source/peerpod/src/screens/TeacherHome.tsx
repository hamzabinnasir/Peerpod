import React, { useState } from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';
import { del, get, patch, post } from '../api/client';
import { useLoad, useRealtime } from '../api/session';
import { AuthImage, Avatar, Body, Button, Card, Empty, ErrorText, Field, Header, Label, Pill, Scroll, useAction } from '../components/ui';
import { shortDate } from '../lib/plans';
import { colors, radius, space } from '../lib/theme';
import ChatScreen, { ChatSummary } from './ChatScreen';
import TeacherShop from './TeacherShop';
import SafetyInfo from './SafetyInfo';

export default function TeacherHome({ onSignOut }: { onSignOut: () => void }) {
  const me = useLoad(() => get<any>('/teacher/me'));
  const classes = useLoad(() => get<any[]>('/teacher/classes'));
  const [open, setOpen] = useState<string | null>(null);
  const [chat, setChat] = useState<ChatSummary | null>(null);
  const [area, setArea] = useState<'classes' | 'shop'>('classes');
  const [safety, setSafety] = useState(false);
  const [f, setF] = useState({ name: '', yearLevel: '', subject: '' });
  const a = useAction();

  if (safety) return <SafetyInfo onBack={() => setSafety(false)} first="schools" />;
  if (chat) return <ChatScreen chat={chat} viewer="teacher" onBack={() => setChat(null)} />;
  if (open) return <ClassDetail id={open} onBack={() => { setOpen(null); classes.reload(); }} onChat={setChat} />;

  const pending = me.data && me.data.status !== 'approved';
  return (
    <View style={{ flex: 1 }}>
      <Header
        title={area === 'shop' ? 'School shop' : 'My classes'}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <Pressable
              onPress={() => setSafety(true)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Safety"
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: radius.pill,
                backgroundColor: colors.blueSoft,
                justifyContent: 'center',
                alignItems: 'center',
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ color: colors.blue, fontWeight: '700', fontSize: 14 }}>Safety</Text>
            </Pressable>
            <Pressable
              onPress={onSignOut}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Sign out"
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: radius.pill,
                backgroundColor: colors.bg,
                borderWidth: 1,
                borderColor: colors.line,
                justifyContent: 'center',
                alignItems: 'center',
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 14 }}>Sign out</Text>
            </Pressable>
          </View>
        }
      />
      {me.data?.can_manage_shop && (
        <View style={{ flexDirection: 'row', gap: 6, padding: space(3), backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line }}>
          {(['classes', 'shop'] as const).map((k) => (
            <Pressable key={k} onPress={() => setArea(k)} accessibilityRole="tab" accessibilityState={{ selected: area === k }} style={{ flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center', backgroundColor: area === k ? colors.blue : colors.blueSoft }}>
              <Text style={{ fontWeight: '800', color: area === k ? '#fff' : colors.blue }}>{k === 'classes' ? 'Classes' : 'School shop'}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {area === 'shop' ? (
        <TeacherShop />
      ) : (
        <Scroll>
          {me.data && (
            <Card>
              <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16 }}>{me.data.name}</Text>
              <Body soft>{me.data.school_name}</Body>
              {pending ? <Pill text={me.data.status === 'pending' ? 'Waiting for approval' : me.data.status} tone="warn" /> : <Pill text="✓ Verified teacher" tone="good" />}
            </Card>
          )}
          {pending && (
            <Card style={{ backgroundColor: colors.warnSoft, borderColor: colors.warnSoft }}>
              <Body>We&apos;re checking your teacher registration and confirming with your school. You&apos;ll get an email when you&apos;re approved, usually within 1–2 school days.</Body>
              <Button title="Check again" kind="secondary" onPress={() => me.reload()} style={{ marginTop: space(3) }} />
            </Card>
          )}
          <ErrorText>{classes.error ?? a.error}</ErrorText>
          {classes.data?.length === 0 && !pending && <Empty icon="school-outline" title="No classes yet" body="Create one below. Parents join their child with the class code." />}
          {classes.data?.map((c) => (
            <Card key={c.id} onPress={() => setOpen(c.id)}>
              <Text style={{ fontWeight: '800', fontSize: 17, color: colors.ink }}>{c.name}</Text>
              <Body soft style={{ fontSize: 14 }}>
                {c.year_level} · {c.subject} · {c.students} student{c.students === 1 ? '' : 's'}
              </Body>
              <Text style={{ marginTop: 6, color: colors.blue, fontWeight: '800', letterSpacing: 2 }}>Class code {c.join_code}</Text>
            </Card>
          ))}
          {!pending && (
            <Card>
              <Label>New class</Label>
              <Field label="Class name" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} placeholder="e.g. 6B Science" />
              <Field label="Year level" value={f.yearLevel} onChangeText={(v) => setF({ ...f, yearLevel: v })} placeholder="e.g. Year 6" />
              <Field label="Subject" value={f.subject} onChangeText={(v) => setF({ ...f, subject: v })} placeholder="e.g. Science" />
              <Button title="Create class" disabled={!f.name || !f.yearLevel || !f.subject || a.busy} onPress={() => a.run(async () => { await post('/teacher/classes', f); setF({ name: '', yearLevel: '', subject: '' }); await classes.reload(); })} />
            </Card>
          )}
          {me.data && (
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Body style={{ flex: 1, fontSize: 14 }}>Learning offers for teachers from verified partners (optional). Your email is never shared.</Body>
              <Switch value={me.data.offers_opt_in} onValueChange={async (v) => { await patch('/teacher/me', { offersOptIn: v }); me.reload(); }} trackColor={{ true: colors.blue }} />
            </Card>
          )}
        </Scroll>
      )}
    </View>
  );
}

const KINDS = ['assignment', 'quiz', 'lesson', 'announcement'] as const;
type Kind = (typeof KINDS)[number];
interface Q {
  question: string;
  options: string[];
  answer: number;
}

function ClassDetail({ id, onBack, onChat }: { id: string; onBack: () => void; onChat: (c: ChatSummary) => void }) {
  const d = useLoad(() => get<any>(`/teacher/classes/${id}`), [id]);
  const lib = useLoad(() => get<any[]>('/teacher/library'));
  const classes = useLoad(() => get<any[]>('/teacher/classes'));
  const [kind, setKind] = useState<Kind>('assignment');
  const [form, setForm] = useState({ title: '', body: '', dueDate: '', maxMark: '' });
  const [questions, setQuestions] = useState<Q[]>([{ question: '', options: ['', ''], answer: 0 }]);
  const [editingPost, setEditingPost] = useState<string | null>(null);
  const [confirmDeletePost, setConfirmDeletePost] = useState<string | null>(null);
  const [handIns, setHandIns] = useState<string | null>(null);
  const a = useAction();
  useRealtime((e) => e.type === 'class:update' && d.reload());
  const chatId = classes.data?.find((c) => c.id === id)?.chat_id;

  if (handIns) return <HandIns postId={handIns} onBack={() => { setHandIns(null); d.reload(); }} />;
  if (!d.data) return <View style={{ flex: 1 }}><Header title="Class" onBack={onBack} /><ErrorText>{d.error}</ErrorText></View>;
  const cl = d.data.class;
  const assignedIds = new Set(d.data.assigned.map((x: any) => x.id));
  const quizReady = questions.every((q) => q.question.trim() && q.options.every((o) => o.trim()));
  const setQ = (i: number, q: Partial<Q>) => setQuestions(questions.map((x, j) => (j === i ? { ...x, ...q } : x)));

  const submit = () =>
    a.run(async () => {
      const quiz = questions.map((q) => ({ question: q.question.trim(), options: q.options.map((o) => o.trim()), answer: q.answer }));
      const cleanDue = form.dueDate.trim().replace(/\//g, '-');
      if (editingPost) {
        await patch(`/teacher/posts/${editingPost}`, {
          title: form.title,
          body: form.body,
          dueDate: kind === 'assignment' || kind === 'quiz' ? cleanDue || null : null,
          maxMark: kind === 'assignment' ? Number(form.maxMark) || null : null,
          ...(kind === 'quiz' ? { quiz } : {}),
        });
      } else {
        await post(`/teacher/classes/${id}/posts`, {
          kind,
          title: form.title,
          body: form.body,
          ...((kind === 'assignment' || kind === 'quiz') && cleanDue ? { dueDate: cleanDue } : {}),
          ...(kind === 'assignment' && form.maxMark ? { maxMark: Number(form.maxMark) } : {}),
          ...(kind === 'quiz' ? { quiz } : {}),
        });
      }
      setEditingPost(null);
      setForm({ title: '', body: '', dueDate: '', maxMark: '' });
      setQuestions([{ question: '', options: ['', ''], answer: 0 }]);
      await d.reload();
    });

  return (
    <View style={{ flex: 1 }}>
      <Header title={cl.name} onBack={onBack} />
      <Scroll>
        <Card style={{ alignItems: 'center', backgroundColor: colors.blueSoft, borderColor: colors.blueSoft }}>
          <Label>Class code for parents</Label>
          <Text selectable style={{ fontSize: 30, fontWeight: '800', letterSpacing: 5, color: colors.navy }}>{cl.join_code}</Text>
          <Body soft style={{ fontSize: 13, textAlign: 'center' }}>Send this in your class newsletter. Parents add their child in the Peerpod parent app.</Body>
        </Card>
        {chatId && <Button title="Open class chat" onPress={() => onChat({ id: chatId, kind: 'class', title: cl.name, avatar: '🏫', paused: false })} style={{ marginBottom: space(4) }} />}

        <Label>Students ({d.data.students.length})</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: space(4) }}>
          {d.data.students.map((s: any, i: number) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: colors.line }}>
              <Text>{s.avatar}</Text>
              <Text style={{ color: colors.ink, fontWeight: '600' }}>{s.first_name}</Text>
            </View>
          ))}
        </View>

        <Card>
          <Label>{editingPost ? 'Edit class post' : 'Post to the class'}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: space(3) }}>
            {KINDS.map((k) => (
              <Pressable key={k} onPress={() => setKind(k)} disabled={!!editingPost} accessibilityRole="tab" accessibilityState={{ selected: kind === k, disabled: !!editingPost }} style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: kind === k ? colors.blue : colors.blueSoft, opacity: editingPost ? 0.6 : 1 }}>
                <Text style={{ color: kind === k ? '#fff' : colors.blue, fontWeight: '700', textTransform: 'capitalize' }}>{k}</Text>
              </Pressable>
            ))}
          </View>
          <Field label="Title" value={form.title} onChangeText={(v) => setForm({ ...form, title: v })} />
          <Field label={kind === 'quiz' ? 'Instructions' : 'Details'} value={form.body} onChangeText={(v) => setForm({ ...form, body: v })} multiline style={{ minHeight: 70, textAlignVertical: 'top' }} />
          {(kind === 'assignment' || kind === 'quiz') && <Field label="Due date (YYYY-MM-DD, optional)" value={form.dueDate} onChangeText={(v) => setForm({ ...form, dueDate: v.replace(/\//g, '-') })} placeholder="2026-11-20" />}
          {kind === 'assignment' && <Field label="Marked out of (optional)" value={form.maxMark} onChangeText={(v) => setForm({ ...form, maxMark: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="e.g. 10" />}
          {kind === 'quiz' && (
            <View style={{ marginBottom: space(3) }}>
              <Label>Questions (marked automatically)</Label>
              {questions.map((q, i) => (
                <View key={i} style={{ backgroundColor: colors.bg, borderRadius: 12, padding: space(3), marginBottom: space(3) }}>
                  <TextInput value={q.question} onChangeText={(v) => setQ(i, { question: v })} accessibilityLabel={`Question ${i + 1}`} placeholder={`Question ${i + 1}`} placeholderTextColor={colors.inkSoft} style={{ backgroundColor: '#fff', borderRadius: 8, padding: 10, fontSize: 15, color: colors.ink, marginBottom: 8, borderWidth: 1, borderColor: colors.line }} />
                  {q.options.map((o, j) => (
                    <View key={j} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <Pressable onPress={() => setQ(i, { answer: j })} accessibilityLabel="Mark as the right answer" style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: q.answer === j ? colors.good : colors.line, backgroundColor: q.answer === j ? colors.good : '#fff', alignItems: 'center', justifyContent: 'center' }}>
                        {q.answer === j && <Text style={{ color: '#fff', fontWeight: '800' }}>✓</Text>}
                      </Pressable>
                      <TextInput value={o} onChangeText={(v) => setQ(i, { options: q.options.map((x, k) => (k === j ? v : x)) })} accessibilityLabel={`Question ${i + 1} option ${j + 1}`} placeholder={`Option ${j + 1}`} placeholderTextColor={colors.inkSoft} style={{ flex: 1, minWidth: 0, backgroundColor: '#fff', borderRadius: 8, padding: 9, fontSize: 14, color: colors.ink, borderWidth: 1, borderColor: colors.line }} />
                    </View>
                  ))}
                  <View style={{ flexDirection: 'row', gap: 12 }}>
                    {q.options.length < 4 && <Text onPress={() => setQ(i, { options: [...q.options, ''] })} style={{ color: colors.blue, fontWeight: '700' }}>+ Option</Text>}
                    {questions.length > 1 && <Text onPress={() => setQuestions(questions.filter((_, k) => k !== i))} style={{ color: colors.bad, fontWeight: '700' }}>Remove question</Text>}
                  </View>
                </View>
              ))}
              <Body soft style={{ fontSize: 12, marginBottom: 6 }}>Tap the circle next to the right answer.</Body>
              {questions.length < 20 && <Button title="+ Add question" kind="ghost" onPress={() => setQuestions([...questions, { question: '', options: ['', ''], answer: 0 }])} />}
            </View>
          )}
          <ErrorText>{a.error}</ErrorText>
          <Button title={editingPost ? 'Save changes' : 'Post'} disabled={!form.title || !form.body || a.busy || (kind === 'quiz' && !quizReady)} onPress={submit} />
          {editingPost && <Button title="Cancel editing" kind="ghost" onPress={() => { setEditingPost(null); setForm({ title: '', body: '', dueDate: '', maxMark: '' }); setQuestions([{ question: '', options: ['', ''], answer: 0 }]); }} />}
        </Card>

        {d.data.posts.map((p: any) => (
          <Card key={p.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 16 }}>{p.kind === 'quiz' ? '❓' : p.kind === 'assignment' ? '📝' : p.kind === 'lesson' ? '🎓' : '📣'}</Text>
              <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>{p.title}</Text>
              {p.to_mark > 0 && <Pill text={`${p.to_mark} to mark`} tone="warn" />}
            </View>
            <Body soft style={{ fontSize: 14 }}>{p.body}</Body>
            {(p.kind === 'assignment' || p.kind === 'quiz') && (
              <>
                <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 4 }}>
                  {p.handed_in} of {d.data.students.length} {p.kind === 'quiz' ? 'done' : 'handed in'}
                  {p.due_date ? ` · due ${shortDate(p.due_date)}` : ''}
                  {p.kind === 'quiz' ? ` · ${p.questions} questions` : ''}
                </Text>
                <Button title={p.kind === 'quiz' ? 'See results' : 'See hand-ins'} kind="secondary" onPress={() => setHandIns(p.id)} style={{ marginTop: space(2), paddingVertical: 9 }} />
              </>
            )}
            {p.kind === 'lesson' && <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 4 }}>{p.done_count} of {d.data.students.length} marked done</Text>}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: space(2) }}>
              <Button
                title="Edit"
                kind="secondary"
                onPress={() => {
                  setEditingPost(p.id);
                  setKind(p.kind);
                  setForm({ title: p.title, body: p.body, dueDate: p.due_date ? String(p.due_date).slice(0, 10) : '', maxMark: p.max_mark ? String(p.max_mark) : '' });
                  setQuestions(p.quiz?.length ? p.quiz : [{ question: '', options: ['', ''], answer: 0 }]);
                }}
                style={{ flex: 1, paddingVertical: 8 }}
              />
              {confirmDeletePost === p.id ? (
                <View style={{ flex: 2, gap: 6 }}>
                  <Text style={{ color: colors.bad, fontSize: 12 }}>Delete this post permanently?</Text>
                  <Button title="Confirm delete" kind="danger" disabled={a.busy || p.handed_in > 0 || p.done_count > 0} onPress={() => a.run(async () => { await del(`/teacher/posts/${p.id}`); setConfirmDeletePost(null); await d.reload(); })} style={{ paddingVertical: 8 }} />
                  <Button title="Cancel" kind="ghost" onPress={() => setConfirmDeletePost(null)} style={{ paddingVertical: 6 }} />
                </View>
              ) : (
                <Button
                  title={p.handed_in > 0 || p.done_count > 0 ? 'Delete unavailable' : 'Delete'}
                  kind="danger"
                  disabled={p.handed_in > 0 || p.done_count > 0}
                  onPress={() => setConfirmDeletePost(p.id)}
                  style={{ flex: 1, paddingVertical: 8 }}
                />
              )}
            </View>
            {(p.handed_in > 0 || p.done_count > 0) && <Body soft style={{ fontSize: 12 }}>Student work or completion exists, so this post can be edited but not deleted.</Body>}
          </Card>
        ))}

        <Label>Learning Library</Label>
        <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>Assign a resource and it appears for your students (without prices). Parents decide whether to buy.</Body>
        {lib.data?.length === 0 && <Body soft>No resources yet.</Body>}
        {lib.data?.map((i) => (
          <Card key={i.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar emoji={i.emoji} size={40} tint={colors.purpleSoft} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700', color: colors.ink }}>{i.title}</Text>
              <Text style={{ color: colors.inkSoft, fontSize: 12 }}>{i.publisher} · {i.year_level} · {i.subject}</Text>
            </View>
            {assignedIds.has(i.id) ? <Pill text="Assigned" tone="good" /> : <Button title="Assign" kind="secondary" onPress={() => a.run(async () => { await post(`/teacher/classes/${id}/assign`, { itemId: i.id }); await d.reload(); })} style={{ paddingVertical: 7, paddingHorizontal: 14 }} />}
          </Card>
        ))}
      </Scroll>
    </View>
  );
}

function HandIns({ postId, onBack }: { postId: string; onBack: () => void }) {
  const d = useLoad(() => get<any>(`/teacher/posts/${postId}/submissions`), [postId]);
  const [marking, setMarking] = useState<any | null>(null);
  const [mark, setMark] = useState('');
  const [feedback, setFeedback] = useState('');
  const a = useAction();
  if (!d.data) return <View style={{ flex: 1 }}><Header title="Hand-ins" onBack={onBack} /><ErrorText>{d.error}</ErrorText></View>;
  const p = d.data.post;

  if (marking) {
    return (
      <View style={{ flex: 1 }}>
        <Header title={`${marking.first_name}'s work`} onBack={() => setMarking(null)} />
        <Scroll>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>{p.title}</Text>
          <Text style={{ color: colors.inkSoft, fontSize: 12, marginBottom: space(3) }}>Handed in {new Date(marking.submitted_at).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
          {marking.body && (
            <Card>
              <Body>{marking.body}</Body>
            </Card>
          )}
          {marking.has_photo && <AuthImage path={marking.image_url ?? `/submissions/${marking.id}/image`} style={{ width: '100%', height: 300, borderRadius: 12, marginBottom: space(3), backgroundColor: colors.line }} resizeMode="contain" />}
          <Field label={p.max_mark ? `Mark (out of ${p.max_mark})` : 'Mark (optional)'} value={mark} onChangeText={setMark} placeholder={p.max_mark ? `e.g. 8/${p.max_mark}` : 'e.g. B+'} />
          <Field label="Feedback for the student" value={feedback} onChangeText={setFeedback} multiline style={{ minHeight: 90, textAlignVertical: 'top' }} />
          <Body soft style={{ fontSize: 12, marginBottom: space(3) }}>The student and their parents will see this. Classmates never do.</Body>
          <ErrorText>{a.error}</ErrorText>
          <Button
            title="Return to student"
            disabled={a.busy || (!mark.trim() && !feedback.trim())}
            onPress={() => a.run(async () => { await post(`/teacher/submissions/${marking.id}/return`, { mark: mark.trim() || undefined, feedback: feedback.trim() || undefined }); setMarking(null); await d.reload(); })}
          />
        </Scroll>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Header title={p.title} onBack={onBack} />
      <Scroll>
        {p.kind === 'quiz' && p.quiz && (
          <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>Quizzes are marked automatically. Students see the right answers after they finish.</Body>
        )}
        {d.data.students.map((s: any, i: number) => (
          <Card key={i} onPress={s.id && p.kind === 'assignment' ? () => { setMarking(s); setMark(s.mark ?? ''); setFeedback(s.feedback ?? ''); } : undefined} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar emoji={s.avatar} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: colors.ink }}>{s.first_name}</Text>
              <Text style={{ color: colors.inkSoft, fontSize: 12 }} numberOfLines={1}>
                {!s.id ? 'Not handed in yet' : p.kind === 'quiz' ? `Score ${s.mark}` : s.body ? s.body : s.has_photo ? '📷 Photo' : ''}
              </Text>
            </View>
            {!s.id ? <Pill text="Waiting" tone="grey" /> : s.status === 'returned' ? <Pill text={s.mark ? `Marked ${s.mark}` : 'Returned'} tone="good" /> : <Pill text="To mark" tone="warn" />}
          </Card>
        ))}
      </Scroll>
    </View>
  );
}
