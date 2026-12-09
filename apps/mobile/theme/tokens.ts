// apps/mobile/theme/tokens.ts
// Unified Design System for GreenHouse Mobile (Customer & Helper)
// Style: Editorial Craft Utility — Trustworthy Forest Emerald + Warm Porcelain Neutrals
// Every color, radius, spacing step (4/8pt grid), type role, and elevation lives here.

import { Platform, type TextStyle, type ViewStyle } from 'react-native';

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  section: 24,
} as const;

export const RADII = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 16,
  xl: 20,
  xxl: 24,
  pill: 999,
} as const;

export const TOUCH_MIN = 44;
export const ICON_STROKE = 1.9;

export const TABULAR_NUMS: TextStyle = {
  fontVariant: ['tabular-nums'],
};

export const PALETTE = {
  // Brand — Trustworthy Deep Emerald & Fresh Leaf Mint
  brand: '#15803D', // Primary filled CTA, active indicators, price emphasis
  brandHover: '#166534', // Pressed dark emerald
  brandVivid: '#16A34A', // Interactive icons, brand strokes, active borders
  brandBright: '#22C55E', // Mascot harmony highlight only
  brandSoft: '#DCFCE7', // Soft mint badge background
  brandTint: '#F0FDF4', // Whisper tint for selected cards/callouts
  brandBorder: '#BBF7D0', // Crisp mint container border
  brandDeep: '#14532D', // High-contrast text on mint surfaces

  // Warm Porcelain & Botanical Charcoal Neutrals
  canvas: '#F7F7F4', // Warm porcelain app canvas
  surface: '#FFFFFF', // Crisp elevated card & sheet surface
  surfaceMuted: '#F1F2EE', // Warm stone inset wells / muted tracks
  surfaceWarm: '#FAF9F5', // Soft linen summary / subtle callout surface
  surfaceDark: '#14241B', // Deep botanical inkwell (wallet / focal dark cards)
  border: '#E5E7E1', // Hairline warm neutral border
  borderStrong: '#CFD4CA',

  ink: '#111827', // Primary headings & high-emphasis copy
  inkSecondary: '#374151', // Standard body copy & labels
  inkMuted: '#525C69', // Accessible AA secondary metadata (>= 5.7:1 on white)
  inkSubtle: '#6B7280', // Placeholders & micro helper captions on white

  // Semantic Roles
  success: '#15803D',
  successBg: '#ECFDF5',
  successBorder: '#BBF7D0',
  successText: '#166534',

  warning: '#D97706',
  warningBg: '#FFFBEB',
  warningBorder: '#FDE68A',
  warningText: '#92400E',

  error: '#DC2626',
  errorBg: '#FEF2F2',
  errorBorder: '#FECACA',
  errorText: '#991B1B',

  info: '#0F766E',
  infoBg: '#F0FDFA',
  infoBorder: '#99F6E4',
  infoText: '#115E59',
} as const;

export const TYPOGRAPHY = {
  display: { fontSize: 26, fontWeight: '800', letterSpacing: -0.6, lineHeight: 32 } satisfies TextStyle,
  h1: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5, lineHeight: 28 } satisfies TextStyle,
  h2: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3, lineHeight: 24 } satisfies TextStyle,
  h3: { fontSize: 16, fontWeight: '700', letterSpacing: -0.2, lineHeight: 22 } satisfies TextStyle,
  cardTitle: { fontSize: 15, fontWeight: '700', letterSpacing: -0.1, lineHeight: 21 } satisfies TextStyle,
  body: { fontSize: 14, fontWeight: '400', lineHeight: 20 } satisfies TextStyle,
  bodyMedium: { fontSize: 14, fontWeight: '600', lineHeight: 20 } satisfies TextStyle,
  caption: { fontSize: 12.5, fontWeight: '500', lineHeight: 17 } satisfies TextStyle,
  micro: { fontSize: 11, fontWeight: '700', letterSpacing: 0.4, lineHeight: 15 } satisfies TextStyle,
  priceHero: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, ...TABULAR_NUMS } satisfies TextStyle,
  priceCard: { fontSize: 16, fontWeight: '800', letterSpacing: -0.2, ...TABULAR_NUMS } satisfies TextStyle,
} as const;

export const SHADOWS: Record<'none' | 'card' | 'cta' | 'sticky' | 'floating', ViewStyle> = {
  none: {},
  card:
    Platform.OS === 'web'
      ? { boxShadow: '0 1px 3px rgba(17, 24, 39, 0.04)' } as unknown as ViewStyle
      : {
          shadowColor: '#111827',
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.04,
          shadowRadius: 4,
          elevation: 1,
        },
  cta:
    Platform.OS === 'web'
      ? { boxShadow: '0 2px 8px rgba(21, 128, 61, 0.18)' } as unknown as ViewStyle
      : {
          shadowColor: '#15803D',
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: 0.18,
          shadowRadius: 6,
          elevation: 3,
        },
  sticky:
    Platform.OS === 'web'
      ? { boxShadow: '0 -2px 10px rgba(17, 24, 39, 0.05)' } as unknown as ViewStyle
      : {
          shadowColor: '#111827',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.05,
          shadowRadius: 8,
          elevation: 6,
        },
  floating:
    Platform.OS === 'web'
      ? { boxShadow: '0 6px 20px rgba(17, 24, 39, 0.10)' } as unknown as ViewStyle
      : {
          shadowColor: '#111827',
          shadowOffset: { width: 0, height: 6 },
          shadowOpacity: 0.1,
          shadowRadius: 14,
          elevation: 8,
        },
};

export const TOKENS = {
  colors: PALETTE,
  spacing: SPACING,
  radii: RADII,
  typography: TYPOGRAPHY,
  shadows: SHADOWS,
  touchMin: TOUCH_MIN,
  iconStroke: ICON_STROKE,
  tabularNums: TABULAR_NUMS,
} as const;
