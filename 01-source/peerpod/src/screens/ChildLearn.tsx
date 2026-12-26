import React, { useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { get, post } from '../api/client';
import { useLoad } from '../api/session';
import { Avatar, Body, Button, Card, Empty, ErrorText, Header, Label, Pill, Scroll, useAction } from '../components/ui';
import { shortDate } from '../lib/plans';
import { colors, radius, space } from '../lib/theme';
import type { ChatSummary } from './ChatScreen';

// Child's Learn tab: class work, hand-ins, quizzes, teacher feedback,
// teacher-picked books and "Your school needs".
// Prices are never shown to children.

const ICON: Record<string, string> = { lesson: '🎓', assignment: '📝', announcement: '📣', quiz: '❓' };

export default function ChildLearn({ tick, onOpen }: { tick: number; onOpen: (c: ChatSummary) => void }) {
  const d = useLoad(() => get<any>('/child/classes'), [tick]);
  const needs = useLoad(() => get<any[]>('/child/school-needs'), [tick]);
  const [open, setOpen] = useState<{ post: any; mode: 'handin' | 'quiz' } | null>(null);
  const a = useAction();

  if (open?.mode === 'handin') return <HandIn post={open.post} onDone={() => { setOpen(null); d.reload(); }} />;
  if (open?.mode === 'quiz') return <Quiz post={open.post} onDone={() => { setOpen(null); d.reload(); }} />;

  return (
    <View style={{ flex: 1 }}>
      <Header title="Learn" />
      <Scroll>
        <ErrorText>{d.error ?? a.error}</ErrorText>

        {needs.data && needs.data.length > 0 && (
          <View style={{ marginBottom: space(4) }}>
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>Your school needs</Text>
            <Body soft style={{ fontSize: 13, marginBottom: space(2) }}>Let your parent know so they can sort it out.</Body>
            {needs.data.map((n) => (
              <Card key={n.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Text style={{ fontSize: 26 }}>{n.category === 'excursion' ? '🚌' : n.category === 'uniform' ? '👕' : n.category === 'books' ? '📚' : n.category === 'stationery' ? '✏️' : '🏫'}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '800', color: colors.ink }}>{n.name}</Text>
                  <Text style={{ color: colors.inkSoft, fontSize: 13 }}>
                    {n.school}
                    {n.due_date ? ` · by ${shortDate(n.due_date)}` : ''}
                  </Text>
                  {n.asked_parent ? (
                    <Text style={{ color: colors.good, fontWeight: '700', marginTop: 6 }}>✓ Your parent has been told</Text>
                  ) : (
                    <Button title="Let my parent know" kind="secondary" onPress={() => a.run(async () => { await post(`/child/school-needs/${n.id}/ask`); await needs.reload(); })} style={{ marginTop: 8, paddingVertical: 8 }} />
                  )}
                </View>
              </Card>
            ))}
          </View>
        )}

        {d.data?.classes.length === 0 && <Empty icon="school-outline" title="No classes yet" body="Your parent can add your class with the code from your teacher." />}
        {d.data?.classes.map((cl: any) => {
          const work = cl.posts.filter((p: any) => p.kind !== 'announcement');
          const finished = work.filter((p: any) => (p.kind === 'lesson' ? p.done : !!p.submission_id)).length;
          return (
            <View key={cl.id} style={{ marginBottom: space(5) }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: space(2) }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: colors.blue }}>{cl.name}</Text>
                  <Text style={{ color: colors.inkSoft, fontSize: 13 }}>{cl.teacher} · ✓ verified teacher</Text>
                </View>
                {cl.chat_id && <Button title="Class chat" kind="secondary" onPress={() => onOpen({ id: cl.chat_id, kind: 'class', title: cl.name, avatar: '🏫', paused: false })} style={{ paddingVertical: 8, paddingHorizontal: 14 }} />}
              </View>
              {work.length > 0 && (
                <View style={{ marginBottom: space(3) }}>
                  <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' }}>
                    <View style={{ width: `${Math.round((finished / work.length) * 100)}%`, height: 8, backgroundColor: colors.good }} />
                  </View>
                  <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 4 }}>
                    {finished} of {work.length} done
                  </Text>
                </View>
              )}
              {cl.posts.length === 0 && <Body soft style={{ fontSize: 14 }}>Nothing posted yet.</Body>}
              {cl.posts.map((p: any) => (
                <PostCard key={p.id} p={p} onHandIn={() => setOpen({ post: p, mode: 'handin' })} onQuiz={() => setOpen({ post: p, mode: 'quiz' })} onLessonDone={() => a.run(async () => { await post(`/child/posts/${p.id}/done`, { done: !p.done }); await d.reload(); })} />
              ))}
            </View>
          );
        })}

        {d.data?.assigned.length > 0 && (
          <>
            <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink, marginBottom: space(1) }}>From your teachers</Text>
            <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>Books and resources your teachers picked for you.</Body>
          </>
        )}
        {d.data?.assigned.map((l: any) => (
          <Card key={l.id} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <Avatar emoji={l.emoji} size={50} tint={colors.purpleSoft} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', color: colors.ink }}>{l.title}</Text>
              <Text style={{ color: colors.inkSoft, fontSize: 13 }}>From {l.assigned_by} · {l.subject}</Text>
              {l.asked_parent ? (
                <Text style={{ color: colors.good, fontWeight: '700', marginTop: 6 }}>✓ Your parent has been told</Text>
              ) : (
                <Button title="Let my parent know" kind="secondary" onPress={() => a.run(async () => { await post(`/child/library/${l.id}/ask-parent`); await d.reload(); })} style={{ marginTop: 8, paddingVertical: 8 }} />
              )}
            </View>
          </Card>
        ))}
      </Scroll>
    </View>
  );
}

function PostCard({ p, onHandIn, onQuiz, onLessonDone }: { p: any; onHandIn: () => void; onQuiz: () => void; onLessonDone: () => void }) {
  const overdue = !p.submission_id && p.due_date && new Date(p.due_date) < new Date(new Date().toDateString());
  let pill: React.ReactNode = null;
  if (p.kind === 'assignment' || p.kind === 'quiz') {
    if (p.submission_status === 'returned') pill = <Pill text={p.mark ? `Marked ${p.mark}` : 'Marked'} tone="good" />;
    else if (p.submission_status === 'submitted') pill = <Pill text="Handed in" tone="warn" />;
    else if (overdue) pill = <Pill text="Overdue" tone="bad" />;
    else if (p.due_date) pill = <Pill text={`Due ${new Date(p.due_date).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}`} />;
  }
  return (
    <Card style={{ borderLeftWidth: 4, borderLeftColor: p.kind === 'quiz' ? colors.purple : colors.blue }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontSize: 18 }}>{ICON[p.kind]}</Text>
        <Text style={{ flex: 1, fontWeight: '800', fontSize: 15, color: colors.ink }}>{p.title}</Text>
        {pill}
      </View>
      <Body soft style={{ marginTop: 4, fontSize: 14 }}>{p.body}</Body>
      {p.feedback && (
        <View style={{ backgroundColor: colors.goodSoft, borderRadius: 10, padding: space(3), marginTop: space(3) }}>
          <Text style={{ fontWeight: '800', color: colors.good, fontSize: 12 }}>FEEDBACK FROM YOUR TEACHER</Text>
          <Body style={{ fontSize: 14 }}>{p.feedback}</Body>
        </View>
      )}
      {p.kind === 'assignment' && p.submission_status !== 'returned' && (
        <Button title={p.submission_id ? 'Change my hand-in' : 'Hand in my work'} kind={p.submission_id ? 'secondary' : 'primary'} onPress={onHandIn} style={{ marginTop: space(3), paddingVertical: 10 }} />
      )}
      {p.kind === 'quiz' && (
        <Button title={p.submission_id ? `See results (${p.mark})` : `Start quiz · ${p.quiz?.length ?? 0} questions`} kind={p.submission_id ? 'secondary' : 'primary'} onPress={onQuiz} style={{ marginTop: space(3), paddingVertical: 10 }} />
      )}
      {p.kind === 'lesson' && <Button title={p.done ? '✓ Done' : 'Mark as done'} kind="secondary" onPress={onLessonDone} style={{ marginTop: space(3), paddingVertical: 10 }} />}
    </Card>
  );
}

function HandIn({ post: p, onDone }: { post: any; onDone: () => void }) {
  const [text, setText] = useState<string>(p.submission_text ?? '');
  const [photo, setPhoto] = useState<{ uri: string; base64: string; mime: string } | null>(null);
  const a = useAction();
  const pick = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.6 });
    if (!r.canceled && r.assets[0]?.base64) setPhoto({ uri: r.assets[0].uri, base64: r.assets[0].base64, mime: r.assets[0].mimeType === 'image/png' ? 'image/png' : 'image/jpeg' });
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Hand in" onBack={onDone} />
      <Scroll>
        <Text style={{ fontSize: 20, fontWeight: '800', color: colors.ink }}>{p.title}</Text>
        <Body soft style={{ marginBottom: space(4) }}>{p.body}</Body>
        <Label>Your answer</Label>
        <TextInput
          value={text}
          onChangeText={setText}
          multiline
          accessibilityLabel="Your answer"
          placeholder="Type your work here…"
          placeholderTextColor={colors.inkSoft}
          style={{ minHeight: 160, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.sm, backgroundColor: '#fff', padding: 12, fontSize: 16, color: colors.ink, textAlignVertical: 'top', marginBottom: space(4) }}
        />
        <Label>Photo of your work (optional)</Label>
        {photo && <Image source={{ uri: photo.uri }} style={{ width: '100%', height: 220, borderRadius: 12, marginBottom: space(2) }} resizeMode="cover" />}
        <Button title={photo ? 'Choose a different photo' : '📷 Add a photo'} kind="secondary" onPress={pick} style={{ marginBottom: space(4) }} />
        <Body soft style={{ fontSize: 12, marginBottom: space(3) }}>Only your teacher and your parents can see your work.</Body>
        <ErrorText>{a.error}</ErrorText>
        <Button
          title={a.busy ? 'Handing in…' : 'Hand it in'}
          disabled={a.busy || (!text.trim() && !photo)}
          onPress={() =>
            a.run(async () => {
              await post(`/child/posts/${p.id}/submit`, { text: text.trim() || undefined, ...(photo ? { imageBase64: photo.base64, mime: photo.mime } : {}) });
              onDone();
            })
          }
        />
      </Scroll>
    </View>
  );
}

function Quiz({ post: p, onDone }: { post: any; onDone: () => void }) {
  const done = !!p.submission_id;
  const [answers, setAnswers] = useState<(number | null)[]>(done ? (p.quiz_answers ?? []) : p.quiz.map(() => null));
  const [result, setResult] = useState<{ score: number; total: number; correctAnswers: number[] } | null>(done ? { score: p.auto_score, total: p.quiz.length, correctAnswers: p.correct_answers ?? [] } : null);
  const a = useAction();
  return (
    <View style={{ flex: 1 }}>
      <Header title={p.title} onBack={onDone} />
      <Scroll>
        {result && (
          <Card style={{ backgroundColor: colors.goodSoft, borderColor: colors.goodSoft, alignItems: 'center' }}>
            <Text style={{ fontSize: 34, fontWeight: '800', color: colors.good }}>
              {result.score}/{result.total}
            </Text>
            <Body>{result.score === result.total ? 'Perfect! 🎉' : 'Nice work. Check the right answers below.'}</Body>
          </Card>
        )}
        {p.quiz.map((qq: any, i: number) => (
          <Card key={i}>
            <Text style={{ fontWeight: '800', color: colors.ink, marginBottom: space(2) }}>
              {i + 1}. {qq.question}
            </Text>
            {qq.options.map((o: string, j: number) => {
              const picked = answers[i] === j;
              const right = result && result.correctAnswers[i] === j;
              const wrong = result && picked && !right;
              return (
                <Pressable
                  key={j}
                  disabled={!!result}
                  onPress={() => setAnswers(answers.map((x, k) => (k === i ? j : x)))}
                  style={{ padding: 12, borderRadius: radius.sm, marginBottom: 6, borderWidth: 2, borderColor: right ? colors.good : wrong ? colors.bad : picked ? colors.blue : colors.line, backgroundColor: right ? colors.goodSoft : wrong ? colors.badSoft : picked ? colors.blueSoft : '#fff' }}
                >
                  <Text style={{ color: colors.ink, fontWeight: picked ? '700' : '400' }}>
                    {right ? '✓ ' : wrong ? '✗ ' : ''}
                    {o}
                  </Text>
                </Pressable>
              );
            })}
          </Card>
        ))}
        <ErrorText>{a.error}</ErrorText>
        {!result && (
          <Button
            title="Finish quiz"
            disabled={answers.some((x) => x === null) || a.busy}
            onPress={() => a.run(async () => setResult(await post(`/child/posts/${p.id}/quiz`, { answers })))}
          />
        )}
        {!result && <Body soft style={{ fontSize: 12, textAlign: 'center', marginTop: space(2) }}>You get one go. Your score is shared with your teacher and parents only.</Body>}
      </Scroll>
    </View>
  );
}
