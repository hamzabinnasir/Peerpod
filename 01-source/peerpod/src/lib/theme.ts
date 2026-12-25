// Brand colours come from the Peerpod logo (blue bubble, purple bubble, navy
// wordmark, yellow spark). The palette below is the logo's blue/navy refined
// for UI use: restrained surfaces, quiet borders, one clear accent.
// Adjust here and the whole app follows.
import { Platform, ViewStyle } from 'react-native';

export const colors = {
  blue: '#0B6FE0',
  blueSoft: '#E8F1FC',
  purple: '#7B3FA0',
  purpleSoft: '#F2ECF7',
  navy: '#0E1A45',
  yellow: '#F2B01E',
  ink: '#101828',
  inkSoft: '#667085',
  line: '#E4E7EC',
  bg: '#F6F7FA',
  card: '#FFFFFF',
  good: '#117A4D',
  goodSoft: '#E6F4EC',
  warn: '#B25E09',
  warnSoft: '#FEF3E2',
  bad: '#C0392B',
  badSoft: '#FBEAE8',
};

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };
export const space = (n: number) => n * 4;

// Font weights: 600 for emphasis, 700 for headings. Avoid 800+, which reads as shouty.
export const type = {
  display: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.4 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.3 },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600' as const },
};

// One soft elevation for cards and floating bars (iOS shadow / Android elevation / web box-shadow).
export const shadow: { card: ViewStyle; raised: ViewStyle } = {
  card: Platform.select<ViewStyle>({
    ios: { shadowColor: '#101828', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
    android: { elevation: 1 },
    default: { boxShadow: '0 1px 3px rgba(16,24,40,0.06), 0 1px 2px rgba(16,24,40,0.04)' } as ViewStyle,
  })!,
  raised: Platform.select<ViewStyle>({
    ios: { shadowColor: '#101828', shadowOpacity: 0.1, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
    android: { elevation: 4 },
    default: { boxShadow: '0 8px 24px rgba(16,24,40,0.10)' } as ViewStyle,
  })!,
};
