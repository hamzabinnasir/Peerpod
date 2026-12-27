import React from 'react';
import { ActivityIndicator, Image, ImageStyle, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, shadow, space, type } from '../lib/theme';
import { API_URL, apiFetch, authHeader } from '../api/client';

// Peerpod logo (option C, Nov 2026). The original supplied logo is kept unchanged at assets/peerpod-logo.png.
export const LOGO = require('../../assets/logo-stacked.png');           // 412 x 379
export const LOGO_WIDE = require('../../assets/logo-horizontal.png');   // 755 x 233

export function Logo({ width = 220, wide = false }: { width?: number; wide?: boolean }) {
  const ratio = wide ? 233 / 755 : 379 / 412;
  return <Image source={wide ? LOGO_WIDE : LOGO} style={{ width, height: width * ratio }} resizeMode="contain" accessibilityLabel="Peerpod" />;
}

// ---------------------------------------------------------------------------
// Icons. One icon family (Ionicons, outline style) used everywhere instead of
// emoji, so the app has a single consistent visual language.
// ---------------------------------------------------------------------------
export type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function Icon({ name, size = 20, color = colors.ink, style }: { name: IconName; size?: number; color?: string; style?: object }) {
  return <Ionicons name={name} size={size} color={color} style={style} />;
}

// An icon on a soft tinted rounded square. Used for list rows, empty states and feature lists.
export function IconBadge({ name, size = 40, tone = 'blue' }: { name: IconName; size?: number; tone?: 'blue' | 'purple' | 'good' | 'warn' | 'bad' | 'grey' }) {
  const map = {
    blue: [colors.blueSoft, colors.blue],
    purple: [colors.purpleSoft, colors.purple],
    good: [colors.goodSoft, colors.good],
    warn: [colors.warnSoft, colors.warn],
    bad: [colors.badSoft, colors.bad],
    grey: [colors.bg, colors.inkSoft],
  }[tone];
  return (
    <View style={{ width: size, height: size, borderRadius: radius.md, backgroundColor: map[0], alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={name} size={Math.round(size * 0.5)} color={map[1]} />
    </View>
  );
}

// A photo that needs the user's sign-in to load (chat photos, homework).
// Phones send the sign-in header with the image request. Browsers can't, so on
// the web the photo is fetched first and shown from memory.
export function AuthImage({ path, style, resizeMode = 'cover' }: { path: string; style: ImageStyle; resizeMode?: 'cover' | 'contain' }) {
  const isRemote = /^https?:\/\//i.test(path);
  const [webUri, setWebUri] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (isRemote || Platform.OS !== 'web') return;
    let url: string | null = null;
    let alive = true;
    apiFetch(API_URL + path, { headers: authHeader() })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && alive) setWebUri((url = URL.createObjectURL(b)));
      })
      .catch(() => { });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [isRemote, path]);
  if (isRemote) return <Image source={{ uri: path }} style={style} resizeMode={resizeMode} />;
  const uri = Platform.OS === 'web' ? webUri : API_URL + path;
  if (!uri) return <View style={[style, { backgroundColor: colors.line }]} />;
  return <Image source={Platform.OS === 'web' ? { uri } : { uri, headers: authHeader() }} style={style} resizeMode={resizeMode} />;
}

export function Title({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[s.title, style]}>{children}</Text>;
}

export function Body({ children, soft, style }: { children: React.ReactNode; soft?: boolean; style?: object }) {
  return <Text style={[s.body, soft && { color: colors.inkSoft }, style]}>{children}</Text>;
}

export function Label({ children, nativeID }: { children: React.ReactNode; nativeID?: string }) {
  return <Text nativeID={nativeID} style={s.label}>{children}</Text>;
}

// A small heading that introduces a group of cards.
export function SectionTitle({ children, style }: { children: React.ReactNode; style?: object }) {
  return <Text style={[s.section, style]}>{children}</Text>;
}

type BtnKind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerSolid';
export function Button({ title, onPress, kind = 'primary', disabled, style, icon }: { title: string; onPress: () => void; kind?: BtnKind; disabled?: boolean; style?: ViewStyle; icon?: IconName }) {
  const bg = { primary: colors.blue, secondary: colors.blueSoft, ghost: 'transparent', danger: colors.badSoft, dangerSolid: colors.bad }[kind];
  const fg = { primary: '#fff', secondary: colors.blue, ghost: colors.blue, danger: colors.bad, dangerSolid: '#fff' }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 }, (kind === 'primary' || kind === 'dangerSolid') && !disabled && shadow.card, style]}
    >
      {icon ? <Ionicons name={icon} size={18} color={fg} style={{ marginRight: 8 }} /> : null}
      <Text style={[s.btnText, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Card({ children, style, onPress }: { children: React.ReactNode; style?: ViewStyle; onPress?: () => void }) {
  if (onPress) {
    return (
      <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85 }]}>
        {children}
      </Pressable>
    );
  }
  return <View style={[s.card, style]}>{children}</View>;
}

export function Field(props: TextInputProps & { label: string }) {
  const { label, style, secureTextEntry, accessibilityLabel, accessibilityLabelledBy, ...rest } = props;
  const [hidden, setHidden] = React.useState(true);
  const labelId = React.useId();
  const a11yLabel = accessibilityLabel ?? label;
  const a11yLabelledBy = accessibilityLabelledBy ?? labelId;
  if (!secureTextEntry) {
    return (
      <View style={{ marginBottom: space(4) }}>
        <Label nativeID={labelId}>{label}</Label>
        <TextInput
          placeholderTextColor="#98A2B3"
          accessibilityLabel={a11yLabel}
          accessibilityLabelledBy={a11yLabelledBy}
          style={[s.input, style]}
          {...rest}
        />
      </View>
    );
  }
  return (
    <View style={{ marginBottom: space(4) }}>
      <Label nativeID={labelId}>{label}</Label>
      <View style={[s.input, { flexDirection: 'row', alignItems: 'center', paddingVertical: 0, paddingRight: 6 }]}>
        <TextInput
          placeholderTextColor="#98A2B3"
          secureTextEntry={hidden}
          accessibilityLabel={a11yLabel}
          accessibilityLabelledBy={a11yLabelledBy}
          style={[{ flex: 1, minWidth: 0, paddingVertical: 13, fontSize: 16, color: colors.ink }, style]}
          {...rest}
        />
        <Pressable
          onPress={() => setHidden((h) => !h)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
          style={{ paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center', alignItems: 'center' }}
        >
          <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={colors.inkSoft} />
        </Pressable>
      </View>
    </View>
  );
}

export function Pill({ text, tone = 'blue', icon }: { text: string; tone?: 'blue' | 'purple' | 'good' | 'warn' | 'bad' | 'grey'; icon?: IconName }) {
  const map = {
    blue: [colors.blueSoft, colors.blue],
    purple: [colors.purpleSoft, colors.purple],
    good: [colors.goodSoft, colors.good],
    warn: [colors.warnSoft, colors.warn],
    bad: [colors.badSoft, colors.bad],
    grey: [colors.bg, colors.inkSoft],
  }[tone];
  return (
    <View style={[s.pill, { backgroundColor: map[0] }]}>
      {icon ? <Ionicons name={icon} size={12} color={map[1]} style={{ marginRight: 4 }} /> : null}
      <Text style={[s.pillText, { color: map[1] }]}>{text}</Text>
    </View>
  );
}

// Children pick an animal avatar when they sign up. That is their own content, so it stays an
// emoji, but it now sits in a quiet tinted circle with a thin ring instead of floating loose.
export function Avatar({ emoji, size = 44, tint = colors.blueSoft }: { emoji: string; size?: number; tint?: string }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tint, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line }}>
      <Text style={{ fontSize: size * 0.48 }}>{emoji}</Text>
    </View>
  );
}

export function Header({ title, onBack, right }: { title: string; onBack?: () => void; right?: React.ReactNode }) {
  const leftAlignTitle = !onBack && !!right;
  return (
    <View style={s.header}>
      {onBack ? (
        <Pressable onPress={onBack} hitSlop={12} accessibilityLabel="Back" accessibilityRole="button" style={{ width: 28 }}>
          <Ionicons name="chevron-back" size={26} color={colors.ink} />
        </Pressable>
      ) : leftAlignTitle ? null : (
        <View style={{ width: 28 }} />
      )}
      <Text style={[s.headerTitle, leftAlignTitle && { textAlign: 'left', marginLeft: 0 }]} numberOfLines={1}>
        {title}
      </Text>
      <View style={{ minWidth: 28, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}

export function Scroll({ children, padded = true, resetKey }: { children: React.ReactNode; padded?: boolean; resetKey?: string | number }) {
  const ref = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  React.useEffect(() => {
    if (resetKey !== undefined) ref.current?.scrollTo({ y: 0, animated: false });
  }, [resetKey]);
  return (
    <ScrollView ref={ref} style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={padded ? { padding: space(5), paddingBottom: space(10) } : undefined} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export interface Tab {
  key: string;
  label: string;
  // Ionicons base name WITHOUT the "-outline" suffix, e.g. 'chatbubbles'. The bar shows the
  // outline version when idle and the filled version when selected.
  icon: IconName;
  badge?: number;
}
export function TabBar({ tabs, active, onChange }: { tabs: Tab[]; active: string; onChange: (k: string) => void }) {
  return (
    <View style={s.tabbar}>
      {tabs.map((t) => {
        const on = t.key === active;
        const name = (on ? t.icon : `${t.icon}-outline`) as IconName;
        return (
          <Pressable key={t.key} onPress={() => onChange(t.key)} style={s.tab} accessibilityRole="tab" accessibilityState={{ selected: on }}>
            <View>
              <Ionicons name={name} size={23} color={on ? colors.blue : '#98A2B3'} />
              {!!t.badge && (
                <View style={s.badge}>
                  <Text style={s.badgeText}>{t.badge > 99 ? '99+' : t.badge}</Text>
                </View>
              )}
            </View>
            <Text style={[s.tabLabel, { color: on ? colors.blue : colors.inkSoft }]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ErrorText({ children }: { children?: string | null }) {
  if (!children) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.badSoft, borderRadius: radius.sm, padding: space(3), marginBottom: space(3) }}>
      <Ionicons name="alert-circle" size={18} color={colors.bad} style={{ marginRight: 8 }} />
      <Text style={{ flex: 1, color: colors.bad, fontWeight: '600', fontSize: 14 }}>{children}</Text>
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
      <ActivityIndicator size="large" color={colors.blue} />
    </View>
  );
}

export function Empty({ icon, title, body }: { icon: IconName; title: string; body?: string }) {
  return (
    <View style={[s.card, { alignItems: 'center', paddingVertical: space(8) }]}>
      <IconBadge name={icon} size={52} tone="grey" />
      <Text style={{ fontWeight: '600', fontSize: 16, color: colors.ink, marginTop: space(3) }}>{title}</Text>
      {body ? <Text style={{ color: colors.inkSoft, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 4, paddingHorizontal: space(4) }}>{body}</Text> : null}
    </View>
  );
}

// Runs an async action, shows a spinner state and catches the error message.
export function useAction() {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const run = React.useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

export function Steps({ step, total }: { step: number; total: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, marginBottom: space(5) }}>
      {Array.from({ length: total }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < step ? colors.blue : colors.line }} />
      ))}
    </View>
  );
}

// A bulleted line with a proper bullet instead of a typed "•" character.
export function Bullet({ children, style }: { children: React.ReactNode; style?: object }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 4 }}>
      <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: colors.inkSoft, marginTop: 9, marginRight: 10 }} />
      <Text style={[s.body, { flex: 1, fontSize: 14, lineHeight: 21 }, style]}>{children}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  title: { ...type.title, color: colors.ink, marginBottom: space(2) },
  body: { ...type.body, color: colors.ink },
  label: { ...type.label, color: colors.ink, marginBottom: 6 },
  section: { fontSize: 12, fontWeight: '600', color: colors.inkSoft, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: space(3), marginBottom: space(2) },
  btn: { flexDirection: 'row', paddingVertical: 14, paddingHorizontal: 20, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 15, fontWeight: '600', letterSpacing: 0.1 },
  card: { backgroundColor: colors.card, borderRadius: radius.md, padding: space(4), borderWidth: 1, borderColor: colors.line, marginBottom: space(3), ...shadow.card },
  input: { borderWidth: 1, borderColor: '#D0D5DD', backgroundColor: '#fff', borderRadius: radius.sm + 2, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.ink },
  pill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill },
  pillText: { fontSize: 12, fontWeight: '600' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space(4), paddingVertical: space(3), backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: colors.ink, marginHorizontal: 8 },
  tabbar: { flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8, paddingBottom: 6 },
  tab: { flex: 1, alignItems: 'center', gap: 3 },
  tabLabel: { fontSize: 11, fontWeight: '600' },
  badge: { position: 'absolute', top: -5, right: -10, backgroundColor: colors.bad, borderRadius: 9, minWidth: 18, height: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, borderWidth: 1.5, borderColor: '#fff' },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
});
