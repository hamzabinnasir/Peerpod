import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { get, post } from '../api/client';
import { useLoad } from '../api/session';
import { Body, Button, Card, Empty, ErrorText, Field, Header, Label, Loading, Pill, Scroll, useAction } from '../components/ui';
import { shortDate } from '../lib/plans';
import { colors, radius, space } from '../lib/theme';

// School administrator (Phase 2): approve this school's teachers and run bulk
// classroom/student imports scoped to this school. Accounts are created by the
// platform team in the admin console; there is no self sign-up.

type TeacherStatus = 'pending' | 'approved' | 'rejected';
type ImportKind = 'classrooms' | 'students';

interface ImportResult {
  total: number;
  ok: number;
  failed: number;
  results: { row: number; status: string; error?: string; joinCode?: string }[];
}

const CSV_HELP: Record<ImportKind, { title: string; body: string; placeholder: string }> = {
  classrooms: {
    title: 'Import classrooms',
    body: 'One row per class. Columns: teacher_email, class_name, year_level, subject. The teacher must already be approved at your school. Existing classes are reported, not duplicated, and new classes come back with their join code.',
    placeholder: 'teacher_email,class_name,year_level,subject\njane@yourschool.edu.au,5B Maths,Year 5,Mathematics',
  },
  students: {
    title: 'Import students into classes',
    body: 'One row per student. Columns: parent_email, child_first_name, date_of_birth (YYYY-MM-DD), class_join_code. Parents and children are never created by import: the parent must have signed up and added the child first, then the child is enrolled in the class.',
    placeholder: 'parent_email,child_first_name,date_of_birth,class_join_code\nparent@example.com,Mia,2014-03-02,K7PM3Q',
  },
};

export default function SchoolAdminHome({ onSignOut }: { onSignOut: () => void }) {
  const me = useLoad(() => get<any>('/school-admin/me'));
  const [seg, setSeg] = useState<'teachers' | 'import'>('teachers');
  if (!me.data) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <Header title="School admin" />
        {me.error ? (
          <Scroll>
            <ErrorText>{me.error}</ErrorText>
            <Button title="Try again" onPress={() => me.reload()} />
            <Button title="Sign out" kind="ghost" onPress={onSignOut} style={{ marginTop: space(2) }} />
          </Scroll>
        ) : (
          <Loading />
        )}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Header
        title={me.data.schoolName ?? 'School admin'}
        right={
          <Pressable onPress={onSignOut} hitSlop={10} accessibilityRole="button" accessibilityLabel="Sign out">
            <Text style={{ color: colors.blue, fontWeight: '700' }}>Sign out</Text>
          </Pressable>
        }
      />
      <View style={{ flexDirection: 'row', gap: 6, padding: space(3), backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line }}>
        {(
          [
            ['teachers', 'Teachers'],
            ['import', 'Bulk import'],
          ] as const
        ).map(([k, lbl]) => (
          <Pressable key={k} onPress={() => setSeg(k)} accessibilityRole="tab" accessibilityState={{ selected: seg === k }} style={{ flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center', backgroundColor: seg === k ? colors.blue : colors.blueSoft }}>
            <Text style={{ fontWeight: '800', color: seg === k ? '#fff' : colors.blue }}>{lbl}</Text>
          </Pressable>
        ))}
      </View>
      {seg === 'teachers' ? <Teachers /> : <BulkImport />}
    </View>
  );
}

function Teachers() {
  const [status, setStatus] = useState<TeacherStatus>('pending');
  const d = useLoad(() => get<any[]>(`/school-admin/teachers?status=${status}`), [status]);
  const a = useAction();
  const decide = (t: any, decision: 'approve' | 'reject') =>
    a.run(async () => {
      await post(`/school-admin/teachers/${t.id}`, { decision });
      await d.reload();
    });
  return (
    <Scroll>
      <View style={{ flexDirection: 'row', gap: 6, marginBottom: space(3) }}>
        {(
          [
            ['pending', 'Waiting'],
            ['approved', 'Approved'],
            ['rejected', 'Rejected'],
          ] as [TeacherStatus, string][]
        ).map(([k, lbl]) => (
          <Pressable key={k} onPress={() => setStatus(k)} accessibilityRole="tab" accessibilityState={{ selected: status === k }} style={{ flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: 'center', backgroundColor: status === k ? colors.navy : '#fff', borderWidth: 1, borderColor: colors.line }}>
            <Text style={{ fontWeight: '800', fontSize: 13, color: status === k ? '#fff' : colors.ink }}>{lbl}</Text>
          </Pressable>
        ))}
      </View>
      {status === 'pending' && (
        <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>
          Check each teacher&apos;s registration number on their state register before approving. Approved teachers can create classes straight away.
        </Body>
      )}
      <ErrorText>{d.error ?? a.error}</ErrorText>
      {d.loading && !d.data && <Loading />}
      {d.data?.length === 0 && (
        <Empty
          icon={status === 'pending' ? 'checkmark-done-outline' : 'people-outline'}
          title={status === 'pending' ? 'No teachers waiting' : `No ${status} teachers`}
          body={status === 'pending' ? 'New teacher sign-ups for your school will appear here for approval.' : undefined}
        />
      )}
      {d.data?.map((t) => (
        <Card key={t.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, fontWeight: '800', color: colors.ink, fontSize: 15 }}>{t.name}</Text>
            <Pill text={t.status} tone={t.status === 'approved' ? 'good' : t.status === 'rejected' ? 'bad' : 'warn'} />
            {t.can_manage_shop && <Pill text="Shop manager" tone="purple" />}
          </View>
          <Body soft style={{ fontSize: 13, marginTop: 2 }}>
            {t.email}
          </Body>
          <Body soft style={{ fontSize: 13 }}>
            Registration {t.registration_state} {t.registration_number} · school contact {t.school_contact_email}
          </Body>
          <Text style={{ color: colors.inkSoft, fontSize: 12, marginTop: 2 }}>Signed up {shortDate(t.created_at)}</Text>
          {t.status === 'pending' && (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: space(3) }}>
              <Button title="Approve" icon="checkmark" disabled={a.busy} onPress={() => decide(t, 'approve')} style={{ flex: 1, paddingVertical: 10 }} />
              <Button title="Reject" kind="danger" disabled={a.busy} onPress={() => decide(t, 'reject')} style={{ flex: 1, paddingVertical: 10 }} />
            </View>
          )}
        </Card>
      ))}
    </Scroll>
  );
}

function BulkImport() {
  const [kind, setKind] = useState<ImportKind>('classrooms');
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const a = useAction();
  const help = CSV_HELP[kind];
  const run = () =>
    a.run(async () => {
      const r = await post<ImportResult>(`/school-admin/import/${kind}`, { csv });
      setResult(r);
    });
  return (
    <Scroll>
      <View style={{ flexDirection: 'row', gap: 6, marginBottom: space(3) }}>
        {(
          [
            ['classrooms', 'Classrooms'],
            ['students', 'Students'],
          ] as [ImportKind, string][]
        ).map(([k, lbl]) => (
          <Pressable
            key={k}
            onPress={() => {
              setKind(k);
              setResult(null);
              a.setError(null);
            }}
            style={{ flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: 'center', backgroundColor: kind === k ? colors.navy : '#fff', borderWidth: 1, borderColor: colors.line }}
          >
            <Text style={{ fontWeight: '800', fontSize: 13, color: kind === k ? '#fff' : colors.ink }}>{lbl}</Text>
          </Pressable>
        ))}
      </View>
      <Card>
        <Label>{help.title}</Label>
        <Body soft style={{ fontSize: 13, marginBottom: space(3) }}>
          {help.body} Paste up to 500 rows, including the header row. Each row is processed on its own, so one bad row never stops the rest.
        </Body>
        <Field
          label="Paste CSV"
          value={csv}
          onChangeText={setCsv}
          placeholder={help.placeholder}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          style={{ minHeight: 150, textAlignVertical: 'top', fontSize: 13 }}
        />
        <ErrorText>{a.error}</ErrorText>
        <Button title={a.busy ? 'Importing...' : `Import ${kind}`} icon="cloud-upload-outline" disabled={a.busy || !csv.trim()} onPress={run} />
      </Card>
      {result && (
        <Card>
          <Label>Import results</Label>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: space(2) }}>
            <Pill text={`${result.total} rows`} tone="grey" />
            <Pill text={`${result.ok} ok`} tone="good" />
            {result.failed > 0 && <Pill text={`${result.failed} failed`} tone="bad" />}
          </View>
          {result.results.map((r) => (
            <View key={r.row} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', paddingVertical: 5, borderTopWidth: 1, borderTopColor: colors.line }}>
              <Text style={{ fontWeight: '800', color: colors.inkSoft, fontSize: 13, width: 52 }}>Row {r.row}</Text>
              <View style={{ flex: 1 }}>
                <Pill text={r.status} tone={r.status === 'error' ? 'bad' : r.status === 'exists' ? 'warn' : 'good'} />
                {r.joinCode && (
                  <Body style={{ fontSize: 13, marginTop: 2 }}>
                    Class join code: <Text style={{ fontWeight: '800' }}>{r.joinCode}</Text>
                  </Body>
                )}
                {r.error && (
                  <Body style={{ fontSize: 13, marginTop: 2, color: colors.bad }}>
                    {r.error}
                  </Body>
                )}
              </View>
            </View>
          ))}
        </Card>
      )}
    </Scroll>
  );
}