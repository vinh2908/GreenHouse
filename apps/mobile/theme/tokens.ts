// apps/mobile/theme/tokens.ts
// Unified Design System for GreenHouse Mobile (Customer & Helper)
// Fresh Friendly Emerald (#22C55E CTA, #4ADE80 highlight, #86EFAC/#DCFCE7 mint, #15803D deep ink on mint)
// Clean white / whisper-mint canvas (#F8FCF9) with accessible, crisp typography.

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
export const ICON_STROKE = 1.75;

export const TABULAR_NUMS: TextStyle = {
  fontVariant: ['tabular-nums'],
};

export const PALETTE = {
  // Brand — Fresh Friendly Leaf Green (#22C55E CTA / #4ADE80 highlight / #86EFAC mint / #15803D text on mint)
  brand: '#22C55E', // Primary CTA button background (white text), active accents
  brandHover: '#15803D', // Pressed button state & high-contrast green ink on light/mint
  brandVivid: '#4ADE80', // Fresh highlight stroke / focus / indicator
  brandBright: '#4ADE80', // Legacy alias for bright highlight
  brandSoft: '#DCFCE7', // Friendly mint surface for badges & active tiles
  brandLight: '#86EFAC', // Mint fill/highlight
  brandTint: '#F0FDF4', // Whisper mint container tint
  brandBorder: '#86EFAC', // Crisp mint container border
  brandDeep: '#15803D', // Readable forest green ink on mint/white surfaces

  // Clean White & Soft Neutral Off-White (reduces boxed look, lets white cards float with soft shadow)
  canvas: '#F5F7F6', // Soft neutral off-white canvas
  surface: '#FFFFFF', // Pure white card, header & sheet surface
  surfaceMuted: '#EEF2F0', // Cool neutral wells & inactive track surface
  surfaceWarm: '#F8FAFC', // Clean light summary surface
  surfaceDark: '#22C55E', // Friendly fresh green hero card (replaces heavy dark slabs)
  border: '#E2E8F0', // Hairline neutral border
  borderStrong: '#CBD5E1',

  // High-Contrast Accessible Ink Scale (readable metadata & labels)
  ink: '#0F172A', // Primary headings & high-emphasis text
  inkSecondary: '#334155', // Body text & form labels
  inkMuted: '#475569', // Readable timestamps, captions & wallet labels (WCAG AA+ on white)
  inkSubtle: '#64748B', // Readable placeholders & micro captions (WCAG AA on white)

  // Semantic Roles
  success: '#22C55E',
  successBg: '#F0FDF4',
  successBorder: '#86EFAC',
  successText: '#15803D',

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
  display: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.6,
    lineHeight: 32,
  } satisfies TextStyle,
  h1: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5, lineHeight: 28 } satisfies TextStyle,
  h2: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3, lineHeight: 24 } satisfies TextStyle,
  h3: { fontSize: 16, fontWeight: '700', letterSpacing: -0.2, lineHeight: 22 } satisfies TextStyle,
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.1,
    lineHeight: 21,
  } satisfies TextStyle,
  body: { fontSize: 14, fontWeight: '400', lineHeight: 20 } satisfies TextStyle,
  bodyMedium: { fontSize: 14, fontWeight: '600', lineHeight: 20 } satisfies TextStyle,
  caption: { fontSize: 13, fontWeight: '500', lineHeight: 18 } satisfies TextStyle,
  micro: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
    lineHeight: 16,
  } satisfies TextStyle,
  priceHero: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
    ...TABULAR_NUMS,
  } satisfies TextStyle,
  priceCard: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
    ...TABULAR_NUMS,
  } satisfies TextStyle,
} as const;

export const SHADOWS: Record<'none' | 'card' | 'cta' | 'sticky' | 'floating', ViewStyle> = {
  none: {},
  card:
    Platform.OS === 'web'
      ? ({
          boxShadow: '0 4px 16px rgba(15, 23, 42, 0.055), 0 1px 2px rgba(15, 23, 42, 0.03)',
        } as unknown as ViewStyle)
      : {
          shadowColor: '#0F172A',
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: 0.06,
          shadowRadius: 10,
          elevation: 2,
        },
  cta:
    Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(34, 197, 94, 0.22)' } as unknown as ViewStyle)
      : {
          shadowColor: '#22C55E',
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: 0.22,
          shadowRadius: 6,
          elevation: 3,
        },
  sticky:
    Platform.OS === 'web'
      ? ({ boxShadow: '0 -2px 10px rgba(15, 23, 42, 0.06)' } as unknown as ViewStyle)
      : {
          shadowColor: '#0F172A',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 8,
          elevation: 6,
        },
  floating:
    Platform.OS === 'web'
      ? ({ boxShadow: '0 6px 20px rgba(15, 23, 42, 0.10)' } as unknown as ViewStyle)
      : {
          shadowColor: '#0F172A',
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
