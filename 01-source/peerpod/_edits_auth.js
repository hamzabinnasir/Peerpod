module.exports = {
  file: 'src/screens/Auth.tsx',
  edits: [
    [
      `import { Body, Button, Card, ErrorText, Field, Label, Logo, Scroll, Title, useAction } from '../components/ui';`,
      `import { Body, Button, Card, ErrorText, Field, IconBadge, IconName, Label, Logo, Scroll, Title, useAction } from '../components/ui';`,
    ],
    [
      `      <Text style={{ fontSize: 60, textAlign: 'center', marginTop: space(6) }}>📱</Text>`,
      `      <View style={{ alignItems: 'center', marginTop: space(6), marginBottom: space(4) }}>
        <IconBadge name="phone-portrait" size={64} />
      </View>`,
    ],
    [`<Text style={{ fontWeight: '800', color: colors.ink }}>Learning offers (optional)</Text>`, `<Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 2 }}>Learning offers (optional)</Text>`],
    [`color: colors.blue, fontWeight: '700' }}>{mode`, `color: colors.blue, fontWeight: '600' }}>{mode`, 2],
    [
      `borderRadius: 999, backgroundColor: f.registrationState === st ? colors.blue : colors.blueSoft }}>
                <Text style={{ color: f.registrationState === st ? '#fff' : colors.blue, fontWeight: '700' }}>{st}</Text>`,
      `borderRadius: 8, backgroundColor: f.registrationState === st ? colors.blue : colors.blueSoft }}>
                <Text style={{ color: f.registrationState === st ? '#fff' : colors.blue, fontWeight: '600' }}>{st}</Text>`,
    ],
  ],
};
