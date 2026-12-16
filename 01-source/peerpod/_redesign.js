// One-off redesign script: replaces emoji / typed symbols with Ionicons-based components
// and softens heavy font weights. Safe to delete after running.
const fs = require('fs');
let misses = 0;

function edit(file, fn) {
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.includes('\r\n');
  let t = raw.replace(/\r\n/g, '\n');
  t = fn(t, file);
  fs.writeFileSync(file, crlf ? t.replace(/\n/g, '\r\n') : t);
  console.log('updated', file);
}
const rep = (t, a, b) => {
  if (!t.includes(a)) { console.error('  MISS (string):', a.slice(0, 90)); misses++; return t; }
  return t.split(a).join(b);
};
const rx = (t, re, b) => {
  if (!re.test(t)) { console.error('  MISS (regex):', String(re).slice(0, 90)); misses++; return t; }
  re.lastIndex = 0;
  return t.replace(re, b);
};
const weights = (t) => t.replace(/fontWeight: '(800|900)'/g, "fontWeight: '700'");

// ---------------------------------------------------------------- ui.tsx
edit('src/components/ui.tsx', (t) => {
  const addition = `
// A tinted card title with a leading icon. Used for warnings, safety notes and help cards.
export function CardTitle({ icon, tone = 'blue', children }: { icon: IconName; tone?: 'blue' | 'purple' | 'good' | 'warn' | 'bad'; children: React.ReactNode }) {
  const fg = { blue: [colors.blue, colors.navy], purple: [colors.purple, colors.purple], good: [colors.good, colors.ink], warn: [colors.warn, colors.warn], bad: [colors.bad, colors.bad] }[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
      <Ionicons name={icon} size={20} color={fg[0]} />
      <Text style={{ flex: 1, fontSize: 16, lineHeight: 22, fontWeight: '600', color: fg[1] }}>{children}</Text>
    </View>
  );
}

// A one-line status with a leading icon, e.g. "Your parent has been told".
export function Status({ icon, tone = 'good', children }: { icon: IconName; tone?: 'blue' | 'good' | 'warn' | 'bad' | 'grey'; children: React.ReactNode }) {
  const c = { blue: colors.blue, good: colors.good, warn: colors.warn, bad: colors.bad, grey: colors.inkSoft }[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
      <Ionicons name={icon} size={16} color={c} />
      <Text style={{ flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '600', color: c }}>{children}</Text>
    </View>
  );
}

// An inline notice: tinted background, leading icon, plain message.
export function Notice({ tone = 'warn', icon = 'information-circle', children }: { tone?: 'blue' | 'purple' | 'good' | 'warn' | 'bad'; icon?: IconName; children: React.ReactNode }) {
  const m = { blue: [colors.blueSoft, colors.blue], purple: [colors.purpleSoft, colors.purple], good: [colors.goodSoft, colors.good], warn: [colors.warnSoft, colors.warn], bad: [colors.badSoft, colors.bad] }[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, backgroundColor: m[0], borderRadius: radius.md, borderWidth: 1, borderColor: m[1] + '22', padding: space(4), marginBottom: space(3) }}>
      <Ionicons name={icon} size={20} color={m[1]} style={{ marginTop: 1 }} />
      <Text style={[s.body, { flex: 1, fontSize: 14, lineHeight: 20 }]}>{children}</Text>
    </View>
  );
}
`;
  return rep(t, '\nexport const s = StyleSheet.create({', addition + '\nexport const s = StyleSheet.create({');
});

// ---------------------------------------------------------------- ChildHome
edit('src/screens/ChildHome.tsx', (t) => {
  t = rep(t, "import { Avatar, Body, Button, Card, Empty, ErrorText, Field, Header, Label, Logo, Pill, Scroll, TabBar, useAction } from '../components/ui';",
    "import { Avatar, Body, Bullet, Button, Card, CardTitle, Empty, ErrorText, Field, Header, Label, Logo, Notice, Pill, Scroll, TabBar, useAction } from '../components/ui';");
  t = rep(t, "label: 'Chats', icon: '💬'", "label: 'Chats', icon: 'chatbubbles'");
  t = rep(t, "label: 'Friends', icon: '🤝'", "label: 'Friends', icon: 'people'");
  t = rep(t, "label: 'Learn', icon: '📚'", "label: 'Learn', icon: 'library'");
  t = rep(t, "label: 'Help', icon: '🛟'", "label: 'Help', icon: 'help-buoy'");
  t = rep(t,
    "{me && <Text style={{ fontSize: 24, fontWeight: '800', color: colors.ink, marginBottom: space(3) }}>Hi {me.first_name} 👋</Text>}",
    "{me && (\n          <View style={{ marginBottom: space(4) }}>\n            <Text style={{ fontSize: 13, color: colors.inkSoft, fontWeight: '600' }}>Welcome back</Text>\n            <Text style={{ fontSize: 26, lineHeight: 32, fontWeight: '700', color: colors.ink, letterSpacing: -0.4 }}>Hi, {me.first_name}</Text>\n          </View>\n        )}");
  t = rep(t, '<Empty icon="👋"', '<Empty icon="chatbubbles-outline"');
  // Warning cards -> Notice
  const icons = ['time-outline', 'pause-circle-outline', 'card-outline'];
  let n = 0;
  t = t.replace(/<Card style=\{\{ backgroundColor: colors\.warnSoft, borderColor: colors\.warnSoft \}\}>\s*<Body>([\s\S]*?)<\/Body>\s*<\/Card>/g, (_, inner) => `<Notice tone="warn" icon="${icons[n++] ?? 'information-circle'}">${inner}</Notice>`);
  if (n !== 3) { console.error('  notices replaced:', n, '(expected 3)'); misses++; }
  t = rep(t, "<Text style={{ fontWeight: '800', color: colors.warn, fontSize: 16 }}>✋ Your messages are paused</Text>", '<CardTitle icon="pause-circle" tone="warn">Your messages are paused</CardTitle>');
  t = rep(t, "<Text style={{ fontWeight: '800', color: colors.bad, fontSize: 16 }}>✋ Your messages are stopped</Text>", '<CardTitle icon="stop-circle" tone="bad">Your messages are stopped</CardTitle>');
  t = rep(t, "{h.message_deleted ? '✓' : '1.'} Delete the message</Text>", "1. Delete the message{h.message_deleted ? ' (done)' : ''}</Text>");
  t = rep(t, `<Button title="📷 Scan friend's QR code" kind="secondary"`, `<Button title="Scan friend's QR code" icon="qr-code-outline" kind="secondary"`);
  t = rep(t, '<Pill text="✓ In group" />', '<Pill text="In group" icon="checkmark" />');
  t = rep(t, '<Body>• Never share your address, school or passwords</Body>', '<Bullet>Never share your address, school or passwords</Bullet>');
  t = rep(t, '<Body>• Nobody should ask you to keep secrets from your parents</Body>', '<Bullet>Nobody should ask you to keep secrets from your parents</Bullet>');
  t = rep(t, '<Body>• If someone asks for photos of you, tell a grown-up</Body>', '<Bullet>If someone asks for photos of you, tell a grown-up</Bullet>');
  t = rep(t, "<Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>Need to talk to someone?</Text>", '<CardTitle icon="heart-outline" tone="purple">Need to talk to someone?</CardTitle>');
  t = rep(t, '<Button title="Call Kids Helpline" onPress', '<Button title="Call Kids Helpline" icon="call" onPress');
  t = rep(t, '<Button title="Chat online" kind="ghost"', '<Button title="Chat online" icon="chatbubble-ellipses-outline" kind="ghost"');
  t = rep(t, "<Text style={{ fontWeight: '800', color: colors.bad, fontSize: 16 }}>In danger right now? Call 000.</Text>", '<CardTitle icon="warning-outline" tone="bad">In danger right now? Call 000.</CardTitle>');
  t = rep(t, '<Button title="Call 000" kind="danger"', '<Button title="Call 000" icon="call" kind="danger"');
  return weights(t);
});

// ---------------------------------------------------------------- ChildLearn
edit('src/screens/ChildLearn.tsx', (t) => {
  t = rep(t, "import { Avatar, Body, Button, Card, Empty, ErrorText, Header, Label, Pill, Scroll, useAction } from '../components/ui';",
    "import { Body, Button, Card, Empty, ErrorText, Header, Icon, IconBadge, IconName, Label, Pill, Scroll, Status, useAction } from '../components/ui';");
  t = rep(t, "const ICON: Record<string, string> = { lesson: '🎓', assignment: '📝', announcement: '📣', quiz: '❓' };",
    "const ICON: Record<string, IconName> = { lesson: 'school-outline', assignment: 'document-text-outline', announcement: 'megaphone-outline', quiz: 'help-circle-outline' };");
  t = rx(t, /<Text style=\{\{ fontSize: 26 \}\}>\{n\.category === 'excursion'[^\n]*<\/Text>/,
    "<IconBadge name={n.category === 'excursion' ? 'bus-outline' : n.category === 'uniform' ? 'shirt-outline' : n.category === 'books' ? 'book-outline' : n.category === 'stationery' ? 'pencil-outline' : 'school-outline'} />");
  t = rep(t, "<Text style={{ color: colors.good, fontWeight: '700', marginTop: 6 }}>✓ Your parent has been told</Text>",
    '<Status icon="checkmark-circle" tone="good">Your parent has been told</Status>');
  t = rx(t, /<Empty icon="[^"]*" title="No classes yet"/, '<Empty icon="school-outline" title="No classes yet"');
  t = rep(t, '{cl.teacher} · ✓ verified teacher', '{cl.teacher} · Verified teacher');
  t = rep(t, '<Avatar emoji={l.emoji} size={50} tint={colors.purpleSoft} />', '<IconBadge name="book-outline" size={44} tone="purple" />');
  t = rep(t, "<Text style={{ fontSize: 18 }}>{ICON[p.kind]}</Text>", "<IconBadge name={ICON[p.kind]} size={32} tone={p.kind === 'quiz' ? 'purple' : 'blue'} />");
  t = rep(t, "title={p.done ? '✓ Done' : 'Mark as done'} kind=\"secondary\"", "title={p.done ? 'Completed' : 'Mark as done'} icon={p.done ? 'checkmark-circle' : 'checkmark-circle-outline'} kind=\"secondary\"");
  t = rep(t, "title={photo ? 'Choose a different photo' : '📷 Add a photo'} kind=\"secondary\"", "title={photo ? 'Choose a different photo' : 'Add a photo'} icon=\"image-outline\" kind=\"secondary\"");
  t = rep(t, "'Perfect! 🎉'", "'Perfect score.'");
  t = rep(t,
    `<Text style={{ color: colors.ink, fontWeight: picked ? '700' : '400' }}>
                    {right ? '✓ ' : wrong ? '✗ ' : ''}
                    {o}
                  </Text>`,
    `<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ flex: 1, color: colors.ink, fontWeight: picked ? '600' : '400' }}>{o}</Text>
                    {right ? <Icon name="checkmark-circle" size={20} color={colors.good} /> : wrong ? <Icon name="close-circle" size={20} color={colors.bad} /> : null}
                  </View>`);
  return weights(t);
});

// ---------------------------------------------------------------- ChatScreen
edit('src/screens/ChatScreen.tsx', (t) => {
  t = rep(t, "import { AuthImage, ErrorText, Header, Pill } from '../components/ui';", "import { AuthImage, CardTitle, ErrorText, Header, Icon, Pill } from '../components/ui';");
  t = rep(t, 'title={`${chat.avatar}  ${chat.title}`}', 'title={chat.title}');
  t = rx(t, /<Pill text="[^"]*Protected" tone="good" \/>/, '<Pill text="Protected" tone="good" icon="shield-checkmark" />');
  t = rep(t, '<Pill text="Teacher can see" />', '<Pill text="Teacher can see" icon="eye-outline" />');
  t = rep(t, 'Say hi 👋', 'No messages yet. Say hi!');
  t = rx(t, /<Text style=\{\{ fontWeight: '800', color: colors\.navy, fontSize: 16 \}\}>[^\n]*Not sent, to keep you safe<\/Text>/, '<CardTitle icon="shield-checkmark" tone="blue">Not sent, to keep you safe</CardTitle>');
  t = rx(t, /<Text style=\{\{ fontWeight: '800', color: colors\.warn, fontSize: 16 \}\}>[^\n]*Think again\?<\/Text>/, '<CardTitle icon="bulb-outline" tone="warn">Think again?</CardTitle>');
  t = rep(t, "<Text style={{ fontSize: 18 }}>📷</Text>", '<Icon name="image-outline" size={20} color={colors.blue} />');
  t = rep(t, "<Text style={{ color: '#fff', fontSize: 20, fontWeight: '800' }}>↑</Text>", '<Icon name="arrow-up" size={20} color="#fff" />');
  t = rx(t, /<Text style=\{\{ fontWeight: '800', color: colors\.warn \}\}>\S+ \{m\.mine \? 'Message not sent' : (`[^`]*`)\}<\/Text>/,
    (_, tpl) => `<CardTitle icon="shield-checkmark" tone="warn">{m.mine ? 'Message not sent' : ${tpl}}</CardTitle>`);
  t = rx(t, /<Text style=\{\{ fontWeight: '800', color: colors\.purple \}\}>\S+ \{m\.mine \? 'Are you OK\?' : (`[^`]*`)\}<\/Text>/,
    (_, tpl) => `<CardTitle icon="heart-outline" tone="purple">{m.mine ? 'Are you OK?' : ${tpl}}</CardTitle>`);
  t = rep(t, 'Call Kids Helpline →', 'Call Kids Helpline');
  return weights(t);
});

// ---------------------------------------------------------------- ParentHome
edit('src/screens/ParentHome.tsx', (t) => {
  t = rep(t, "import { Avatar, Body, Button, Card, Empty, ErrorText, Field, Header, Label, Pill, Scroll, TabBar, useAction } from '../components/ui';",
    "import { Avatar, Body, Bullet, Button, Card, CardTitle, Empty, ErrorText, Field, Header, IconBadge, Label, Pill, Scroll, Status, TabBar, useAction } from '../components/ui';");
  t = rx(t, /label: 'Alerts', icon: '[^']*'/, "label: 'Alerts', icon: 'notifications'");
  t = rx(t, /label: 'Family', icon: '[^']*'/, "label: 'Family', icon: 'home'");
  t = rx(t, /label: 'School', icon: '[^']*'/, "label: 'School', icon: 'school'");
  t = rx(t, /label: 'Learning', icon: '[^']*'/, "label: 'Learning', icon: 'library'");
  t = rx(t, /label: 'Account', icon: '[^']*'/, "label: 'Account', icon: 'person-circle'");
  t = rx(t, /<Empty icon="[^"]*" title="No alerts\. All quiet\." \/>/, '<Empty icon="shield-checkmark-outline" title="No alerts. All quiet." />');
  t = rep(t, "<Text style={{ color: colors.good, fontWeight: '700' }}>✓ Reported. {a.sender_label} must delete it and apologise before chatting again.</Text>",
    '<Status icon="checkmark-circle" tone="good">Reported. {a.sender_label} must delete it and apologise before chatting again.</Status>');
  t = rep(t, "'✓ Verified parent'", "'Verified parent'");
  t = rep(t, "'✓ Age checked'", "'Age checked'");
  t = rx(t, /<Text style=\{\{ fontWeight: '800', color: colors\.warn \}\}>\S+ \{child\.first_name\}&apos;s messages are stopped<\/Text>/,
    '<CardTitle icon="pause-circle" tone="warn">{child.first_name}&apos;s messages are stopped</CardTitle>');
  t = rep(t, 'open Peerpod › &quot;Set up my phone&quot; and type:', 'open Peerpod, tap &quot;Set up my phone (kids)&quot; and type:');
  t = rep(t, '🏫 {cl.name} · {cl.teacher}, {cl.school_name}', '{cl.name} · {cl.teacher}, {cl.school_name}');
  t = rep(t, '<Empty icon="📚" title="The library is being stocked" />', '<Empty icon="library-outline" title="The library is being stocked" />');
  t = rep(t, '{i.publisher} ✓ · {i.year_level}', '{i.publisher} · {i.year_level}');
  t = rep(t, '<Avatar emoji={i.emoji} size={46} tint={colors.purpleSoft} />', '<IconBadge name="book-outline" size={44} tone="purple" />');
  t = rep(t, "<Body key={f} style={{ fontSize: 14 }}>• {f}</Body>", '<Bullet key={f}>{f}</Bullet>');
  t = rx(t, /<Text style=\{\{ fontWeight: '800', color: colors\.ink, fontSize: 16 \}\}>\S+ How Peerpod keeps your family safe<\/Text>/,
    '<CardTitle icon="shield-checkmark" tone="good">How Peerpod keeps your family safe</CardTitle>');
  t = rep(t, "<Text style={{ color: colors.good, fontWeight: '700', marginTop: 4 }}>✓ Verified adult · ref {me.parent.idv_ref}</Text>",
    '<Status icon="checkmark-circle" tone="good">Verified adult · ref {me.parent.idv_ref}</Status>');
  t = rep(t, 'title="+ Add another child"', 'title="Add another child" icon="add"');
  return weights(t);
});

// ---------------------------------------------------------------- ParentSchool
edit('src/screens/ParentSchool.tsx', (t) => {
  t = rep(t, "import { Body, Button, Card, Empty, ErrorText, Field, Header, Label, Pill, Scroll, useAction } from '../components/ui';",
    "import { Body, Button, Card, Empty, ErrorText, Field, Header, Icon, Label, Pill, Scroll, Status, useAction } from '../components/ui';");
  t = rx(t, /^const CATEGORY: Record<string, string> = .*$/m,
    "const CATEGORY: Record<string, string> = { uniform: 'Uniform', stationery: 'Stationery', excursion: 'Excursions & camps', event: 'Events', canteen: 'Canteen', books: 'Books', other: 'Other' };");
  t = rep(t, 'title={`💬 ${cl.name} chat`}', 'title={`${cl.name} chat`} icon="chatbubbles-outline"');
  t = rep(t, '<Empty icon="💬" title="No messages yet" />', '<Empty icon="chatbubbles-outline" title="No messages yet" />');
  t = rx(t, /'\S+ Message blocked for safety' : m\.kind === 'photo' \? '\S+ Photo'/, "'Message blocked for safety' : m.kind === 'photo' ? 'Photo'");
  t = rep(t, '<Empty icon="📝"', '<Empty icon="document-text-outline"');
  t = rx(t, /<Text style=\{\{ fontSize: 16 \}\}>\{w\.kind === 'quiz'[^\n]*<\/Text>/,
    "<Icon name={w.kind === 'quiz' ? 'help-circle-outline' : w.kind === 'lesson' ? 'school-outline' : 'document-text-outline'} size={20} color={colors.blue} />");
  t = rep(t, '<Empty icon="🏫" title="No school shop yet"', '<Empty icon="school-outline" title="No school shop yet"');
  t = rep(t, "<Text style={{ fontWeight: '800', color: colors.good }}>✓ {done}</Text>", '<Status icon="checkmark-circle" tone="good">{done}</Status>');
  t = rx(t, /<Text onPress=\{\(\) => setCart\(cart\.filter\(\(_, j\) => j !== i\)\)\} style=\{\{[^}]*\}\}>✕<\/Text>/,
    '<Pressable onPress={() => setCart(cart.filter((_, j) => j !== i))} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove" style={{ paddingHorizontal: 6 }}><Icon name="close" size={18} color={colors.bad} /></Pressable>');
  t = rep(t, '<Empty icon="🧾" title="No orders yet" />', '<Empty icon="receipt-outline" title="No orders yet" />');
  t = rep(t, 'disabled={a.busy} onPress={pay} />', 'disabled={a.busy} onPress={pay} icon="lock-closed" />');
  return weights(t);
});

// ---------------------------------------------------------------- ParentSetup
edit('src/screens/ParentSetup.tsx', (t) => {
  t = rep(t, "import { Body, Button, Card, ErrorText, Field, Label, Pill, Scroll, Steps, Title, useAction } from '../components/ui';",
    "import { Body, Bullet, Button, Card, ErrorText, Field, Label, Pill, Scroll, Steps, Title, useAction } from '../components/ui';");
  t = rx(t, /<Body style=\{\{ fontSize: 14 \}\}>• ([^<]*)<\/Body>/g, '<Bullet>$1</Bullet>');
  return weights(t);
});

// ---------------------------------------------------------------- SafetyInfo
edit('src/screens/SafetyInfo.tsx', (t) => {
  t = rep(t, "'✓ In the app'", "'In the app'");
  return weights(t);
});

// ---------------------------------------------------------------- TeacherHome
edit('src/screens/TeacherHome.tsx', (t) => {
  t = rep(t, "import { AuthImage, Avatar, Body, Button, Card, Empty, ErrorText, Field, Header, Label, Pill, Scroll, useAction } from '../components/ui';",
    "import { AuthImage, Avatar, Body, Button, Card, Empty, ErrorText, Field, Header, Icon, IconBadge, Label, Pill, Scroll, useAction } from '../components/ui';");
  t = rep(t, '<Pill text="✓ Verified teacher" tone="good" />', '<Pill text="Verified teacher" tone="good" icon="checkmark-circle" />');
  t = rx(t, /<Empty icon="[^"]*" title="No classes yet"/, '<Empty icon="school-outline" title="No classes yet"');
  t = rep(t, "{q.answer === j && <Text style={{ color: '#fff', fontWeight: '800' }}>✓</Text>}", '{q.answer === j && <Icon name="checkmark" size={16} color="#fff" />}');
  t = rx(t, /<Text style=\{\{ fontSize: 16 \}\}>\{p\.kind === 'quiz'[^\n]*<\/Text>/,
    "<Icon name={p.kind === 'quiz' ? 'help-circle-outline' : p.kind === 'assignment' ? 'document-text-outline' : p.kind === 'lesson' ? 'school-outline' : 'megaphone-outline'} size={20} color={colors.blue} />");
  t = rx(t, /s\.has_photo \? '\S+ Photo'/, "s.has_photo ? 'Photo attached'");
  t = rep(t, '<Avatar emoji={i.emoji} size={40} tint={colors.purpleSoft} />', '<IconBadge name="book-outline" size={40} tone="purple" />');
  t = rep(t, 'title="+ Add question"', 'title="Add question" icon="add"');
  return weights(t);
});

// ---------------------------------------------------------------- TeacherShop
edit('src/screens/TeacherShop.tsx', (t) => {
  t = rep(t, '<Empty icon="🧾" title="No orders yet" />', '<Empty icon="receipt-outline" title="No orders yet" />');
  return weights(t);
});

// ---------------------------------------------------------------- parentLock
edit('src/lib/parentLock.tsx', (t) => {
  t = rep(t, "import { Body, Button, ErrorText, Field, Logo } from '../components/ui';", "import { Body, Button, ErrorText, Field, IconBadge, Logo } from '../components/ui';");
  t = rep(t, "<Text style={{ fontSize: 30, textAlign: 'center' }}>🔒</Text>", "<View style={{ alignItems: 'center' }}>\n              <IconBadge name=\"lock-closed\" size={52} />\n            </View>");
  return weights(t);
});

console.log(misses ? `\nDONE with ${misses} miss(es), review above.` : '\nDONE, all replacements applied.');
