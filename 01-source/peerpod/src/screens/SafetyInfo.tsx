import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import facts from '../../shared/safety-facts.json';
import { Body, Card, Header, Scroll } from '../components/ui';
import { colors, radius, space } from '../lib/theme';

// "How Peerpod keeps everyone safe": the same list as the website's Safety &
// security page (shared/safety-facts.json), so the app and site never disagree.

type Audience = (typeof facts.audiences)[number];

export default function SafetyInfo({ onBack, first = 'parents' }: { onBack: () => void; first?: 'parents' | 'schools' | 'authorities' }) {
  const [tab, setTab] = useState<string>(first);
  const a = facts.audiences.find((x) => x.id === tab) as Audience;
  return (
    <View style={{ flex: 1 }}>
      <Header title="Safety & security" onBack={onBack} />
      <View style={{ flexDirection: 'row', gap: 6, padding: space(3), backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line }}>
        {facts.audiences.map((x) => (
          <Pressable
            key={x.id}
            onPress={() => setTab(x.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === x.id }}
            style={{ flex: 1, minHeight: 40, paddingHorizontal: 6, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: tab === x.id ? colors.blue : colors.blueSoft }}
          >
            <Text style={{ fontWeight: '800', fontSize: 13, color: tab === x.id ? '#fff' : colors.blue }} numberOfLines={1}>
              {x.id === 'parents' ? 'Parents' : x.id === 'schools' ? 'Schools' : 'Authorities'}
            </Text>
          </Pressable>
        ))}
      </View>
      <Scroll resetKey={tab}>
        <Text style={{ fontSize: 20, fontWeight: '900', color: colors.ink }}>{a.title}</Text>
        <Body soft style={{ marginBottom: space(2) }}>{a.intro}</Body>
        {a.items.map((it) => (
          <Card key={it.title}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16, flex: 1 }}>{it.title}</Text>
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: '800',
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: radius.pill,
                  overflow: 'hidden',
                  color: it.status === 'built' ? colors.good : colors.warn,
                  backgroundColor: it.status === 'built' ? colors.goodSoft : colors.warnSoft,
                }}
              >
                {it.status === 'built' ? '✓ In the app' : 'Before launch'}
              </Text>
            </View>
            <Body style={{ marginTop: 4, fontSize: 15 }}>{it.text}</Body>
          </Card>
        ))}
        <Card>
          <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16, marginBottom: 4 }}>Contact</Text>
          {facts.contacts.map((c) => (
            <Body key={c.label} style={{ fontSize: 14 }}>
              {c.label}: <Text style={{ fontWeight: '700' }}>{c.value}</Text>
            </Body>
          ))}
          <Body soft style={{ fontSize: 13, marginTop: 6 }}>Updated {facts.updated}. Kids Helpline (free, 24/7): 1800 55 1800. In an emergency call 000.</Body>
        </Card>
      </Scroll>
    </View>
  );
}
