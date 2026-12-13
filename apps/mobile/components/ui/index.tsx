// apps/mobile/components/ui/index.tsx
import React, { useState, useEffect, useRef } from 'react';
import {
  Animated,
  TouchableOpacity,
  Text,
  View,
  ActivityIndicator,
  TextInput,
  Image,
  Linking,
  Platform,
  type TextInputProps,
  type TouchableOpacityProps,
  type ViewProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  ClipboardList,
  Phone,
  RotateCw,
  Star,
} from 'lucide-react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OFFICIAL_CONTACT_PHONE, OFFICIAL_CONTACT_PHONE_DISPLAY } from '@homemate/constants';
import { useTranslation } from '@/hooks/use-i18n';
import { formatCurrency } from '@/services/i18n';
import { JOB_STATUS_CONFIG, jobStatusBadgeLabel } from '@/utils/job-status-badge';
import { type AppTheme, useSettingsStore } from '@/stores/settings.store';
import { useReduceMotion } from '@/components/common/motion';
import { lightImpact } from '@/services/haptics';
import {
  PALETTE,
  SPACING,
  RADII,
  TYPOGRAPHY,
  SHADOWS,
  TOUCH_MIN,
  ICON_STROKE,
  TABULAR_NUMS,
  TOKENS,
} from '@/theme/tokens';

export {
  PALETTE,
  SPACING,
  RADII,
  TYPOGRAPHY,
  SHADOWS,
  TOUCH_MIN,
  ICON_STROKE,
  TABULAR_NUMS,
  TOKENS,
};

// ─── Green House Color Palette (Fresh Friendly Leaf Green & Clean White/Mint) ─
// primary (#4ADE80): highlight tươi. primaryDark (#22C55E): CTA chính (chữ trắng).
// brandDeep (#15803D): chữ/icon trên nền mint (#DCFCE7/#86EFAC) và nền trắng.
export const RADIUS = { sm: 8, md: 14, lg: 16, xl: 20, full: 999 } as const;

export const COLORS: {
  primary: string;
  primaryVivid: string;
  primaryDark: string;
  primaryLight: string;
  primaryTint: string;
  primaryBorder: string;
  primaryGlow: string;
  secondary: string;
  secondaryLight: string;
  success: string;
  successLight: string;
  warning: string;
  warningLight: string;
  error: string;
  errorLight: string;
  dark: string;
  gray: Record<50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900, string>;
} = {
  primary: '#22C55E',
  primaryVivid: '#4ADE80',
  primaryDark: '#15803D',
  primaryLight: '#DCFCE7',
  primaryTint: '#F0FDF4',
  primaryBorder: '#86EFAC',
  primaryGlow: 'rgba(34, 197, 94, 0.18)',
  secondary: PALETTE.info,
  secondaryLight: PALETTE.infoBg,
  success: '#22C55E',
  successLight: '#F0FDF4',
  warning: PALETTE.warning,
  warningLight: PALETTE.warningBg,
  error: PALETTE.error,
  errorLight: PALETTE.errorBg,
  dark: '#22C55E',
  gray: {
    50: '#F8FCF9',
    100: '#F1F5F9',
    200: '#E2E8F0',
    300: '#CBD5E1',
    400: '#64748B',
    500: '#475569',
    600: '#334155',
    700: '#1E293B',
    800: '#1E293B',
    900: '#0F172A',
  },
};

export interface ThemeColors {
  background: string;
  canvas: string;
  surface: string;
  surfaceWarm: string;
  subtle: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
}

export const THEME_COLORS: Record<AppTheme, ThemeColors> = {
  light: {
    background: '#F8F9FA',
    canvas: PALETTE.canvas,
    surface: '#FFFFFF',
    surfaceWarm: PALETTE.surfaceWarm,
    subtle: PALETTE.surfaceMuted,
    border: PALETTE.border,
    text: PALETTE.ink,
    textSecondary: PALETTE.inkSecondary,
    textMuted: PALETTE.inkMuted,
  },
};

export function useThemeColors(): ThemeColors {
  return THEME_COLORS.light;
}

// ─── Screen Header ─────────────────────────────────────────────────────────────

interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  right?: React.ReactNode;
  centerTitle?: boolean;
  borderless?: boolean;
  surface?: 'white' | 'canvas' | 'transparent';
  style?: StyleProp<ViewStyle>;
}

export function ScreenHeader({
  title,
  subtitle,
  onBack,
  right,
  centerTitle = false,
  borderless = false,
  surface = 'white',
  style,
}: ScreenHeaderProps) {
  const { fs } = useTranslation();
  const insets = useSafeAreaInsets();
  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  const bg =
    surface === 'transparent'
      ? 'transparent'
      : surface === 'canvas'
        ? PALETTE.canvas
        : PALETTE.surface;

  const topPad = Platform.OS === 'web' ? 12 : Math.max(insets.top + 8, 16);

  return (
    <View
      style={[
        {
          backgroundColor: bg,
          paddingTop: topPad,
          paddingBottom: 12,
          paddingHorizontal: SPACING.base,
          flexDirection: 'row',
          alignItems: 'center',
          gap: SPACING.md,
          borderBottomWidth: borderless ? 0 : 1,
          borderBottomColor: PALETTE.border,
        },
        style,
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={handleBack}
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        style={{
          width: TOUCH_MIN,
          height: TOUCH_MIN,
          borderRadius: RADII.pill,
          backgroundColor: surface === 'white' ? PALETTE.surfaceMuted : PALETTE.surface,
          borderWidth: 1,
          borderColor: PALETTE.border,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ArrowLeft size={20} color={PALETTE.ink} strokeWidth={2} />
      </TouchableOpacity>

      <View style={{ flex: 1, alignItems: centerTitle ? 'center' : 'flex-start' }}>
        <Text
          numberOfLines={1}
          style={{
            fontSize: fs(17),
            fontWeight: '800',
            color: PALETTE.ink,
            letterSpacing: -0.3,
          }}
        >
          {title}
        </Text>
        {!!subtitle && (
          <Text
            numberOfLines={1}
            style={{
              fontSize: fs(12),
              fontWeight: '500',
              color: PALETTE.inkMuted,
              marginTop: 1,
            }}
          >
            {subtitle}
          </Text>
        )}
      </View>

      {right ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>{right}</View>
      ) : centerTitle ? (
        <View style={{ width: TOUCH_MIN }} />
      ) : null}
    </View>
  );
}

// ─── Button ────────────────────────────────────────────────────────────────────

interface ButtonProps extends TouchableOpacityProps {
  title: string;
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'softDanger' | 'gradient';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: React.ReactNode;
  fullWidth?: boolean;
  textStyle?: StyleProp<TextStyle>;
}

export function Button({
  title,
  variant = 'primary',
  size = 'md',
  loading,
  icon,
  fullWidth = true,
  disabled,
  style,
  textStyle,
  onPress,
  ...props
}: ButtonProps) {
  const isPrimary = variant === 'primary' || variant === 'gradient';
  const isSecondary = variant === 'secondary';
  const isOutline = variant === 'outline';
  const isDanger = variant === 'danger';
  const isSoftDanger = variant === 'softDanger';

  const bgColor = isPrimary
    ? PALETTE.brand
    : isSecondary
      ? PALETTE.surfaceMuted
      : isDanger
        ? PALETTE.error
        : isSoftDanger
          ? PALETTE.errorBg
          : isOutline
            ? PALETTE.surface
            : 'transparent';

  const textColor =
    isPrimary || isDanger
      ? '#FFFFFF'
      : isSoftDanger
        ? PALETTE.errorText
        : isOutline
          ? PALETTE.brandDeep
          : isSecondary
            ? PALETTE.ink
            : PALETTE.brandDeep;

  const { fs } = useTranslation();
  const minHeight = { sm: TOUCH_MIN, md: 48, lg: 52 }[size];
  const paddingY = { sm: 10, md: 12, lg: 14 }[size];
  const fontSize = fs({ sm: 13.5, md: 15, lg: 15.5 }[size]);

  const handlePress = (e: any) => {
    if (isPrimary) void lightImpact();
    onPress?.(e);
  };

  return (
    <TouchableOpacity
      activeOpacity={0.82}
      onPress={handlePress}
      disabled={disabled || loading}
      style={[
        {
          minHeight,
          backgroundColor: bgColor,
          borderRadius: RADII.md,
          paddingVertical: paddingY,
          paddingHorizontal: SPACING.lg,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: SPACING.sm,
          opacity: disabled || loading ? 0.55 : 1,
          borderWidth: isOutline ? 1.5 : isSecondary || isSoftDanger ? 1 : 0,
          borderColor: isOutline
            ? PALETTE.brandBorder
            : isSoftDanger
              ? PALETTE.errorBorder
              : isSecondary
                ? PALETTE.border
                : 'transparent',
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
          ...(isPrimary && !disabled ? SHADOWS.cta : {}),
        },
        style as object,
      ]}
      {...props}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <>
          {icon}
          <Text
            style={[
              { color: textColor, fontSize, fontWeight: '700', letterSpacing: 0.1 },
              textStyle,
            ]}
          >
            {title}
          </Text>
        </>
      )}
    </TouchableOpacity>
  );
}

// ─── Input ─────────────────────────────────────────────────────────────────────

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  helperText?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export function Input({
  label,
  error,
  helperText,
  leftIcon,
  rightIcon,
  style,
  onFocus,
  onBlur,
  ...props
}: InputProps) {
  const { fs } = useTranslation();
  const [focused, setFocused] = useState(false);

  return (
    <View style={{ gap: 6 }}>
      {label && (
        <Text style={{ fontSize: fs(13), fontWeight: '700', color: PALETTE.inkSecondary }}>
          {label}
        </Text>
      )}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 48,
          borderWidth: 1.5,
          borderColor: error ? PALETTE.error : focused ? PALETTE.brandVivid : PALETTE.borderStrong,
          borderRadius: RADII.sm,
          backgroundColor: props.editable === false ? PALETTE.surfaceMuted : PALETTE.surface,
          paddingHorizontal: 14,
          gap: 10,
        }}
      >
        {leftIcon}
        <TextInput
          onFocus={e => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={e => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            {
              flex: 1,
              fontSize: fs(15),
              color: PALETTE.ink,
              paddingVertical: 11,
            },
            style as object,
          ]}
          placeholderTextColor={PALETTE.inkMuted}
          {...props}
        />
        {rightIcon}
      </View>
      {error ? (
        <Text style={{ fontSize: fs(12), fontWeight: '600', color: PALETTE.error }}>{error}</Text>
      ) : helperText ? (
        <Text style={{ fontSize: fs(12), color: PALETTE.inkMuted }}>{helperText}</Text>
      ) : null}
    </View>
  );
}

// ─── Card ──────────────────────────────────────────────────────────────────────

interface CardProps extends ViewProps {
  shadow?: boolean;
  variant?: 'default' | 'muted' | 'warm' | 'accent' | 'dark';
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

export function Card({
  children,
  shadow = true,
  variant = 'default',
  padding = 'md',
  style,
  ...props
}: CardProps) {
  const bg =
    variant === 'muted'
      ? PALETTE.surfaceMuted
      : variant === 'warm'
        ? PALETTE.surfaceWarm
        : variant === 'accent'
          ? PALETTE.brandTint
          : variant === 'dark'
            ? PALETTE.surfaceDark
            : PALETTE.surface;

  const borderColor =
    variant === 'accent'
      ? PALETTE.brandBorder
      : variant === 'dark'
        ? '#16A34A'
        : variant === 'muted'
          ? PALETTE.border
          : 'rgba(15, 23, 42, 0.045)';

  const pad = { none: 0, sm: 12, md: 16, lg: 20 }[padding];

  return (
    <View
      style={[
        {
          backgroundColor: bg,
          borderRadius: RADII.lg,
          padding: pad,
          borderWidth: variant === 'default' ? 0.5 : 1,
          borderColor,
          ...(shadow && variant !== 'muted' ? SHADOWS.card : {}),
        },
        style as object,
      ]}
      {...props}
    >
      {children}
    </View>
  );
}

// ─── Badge & FilterChip ────────────────────────────────────────────────────────

export type BadgeTone = 'brand' | 'neutral' | 'success' | 'warning' | 'error' | 'info';

const BADGE_TONES: Record<BadgeTone, { bg: string; text: string; border: string }> = {
  brand: { bg: PALETTE.brandSoft, text: PALETTE.brandDeep, border: PALETTE.brandBorder },
  neutral: { bg: PALETTE.surfaceMuted, text: PALETTE.inkSecondary, border: PALETTE.border },
  success: { bg: PALETTE.successBg, text: PALETTE.successText, border: PALETTE.successBorder },
  warning: { bg: PALETTE.warningBg, text: PALETTE.warningText, border: PALETTE.warningBorder },
  error: { bg: PALETTE.errorBg, text: PALETTE.errorText, border: PALETTE.errorBorder },
  info: { bg: PALETTE.infoBg, text: PALETTE.infoText, border: PALETTE.infoBorder },
};

interface BadgeProps {
  label: string;
  color?: string;
  textColor?: string;
  borderColor?: string;
  tone?: BadgeTone;
  icon?: React.ReactNode;
  size?: 'sm' | 'md';
  pill?: boolean;
}

export function Badge({
  label,
  color,
  textColor,
  borderColor,
  tone = 'brand',
  icon,
  size = 'md',
  pill = false,
}: BadgeProps) {
  const { fs } = useTranslation();
  const resolved = BADGE_TONES[tone];
  const bg = color ?? resolved.bg;
  const ink = textColor ?? resolved.text;
  const bdr = borderColor ?? (color ? 'transparent' : resolved.border);

  return (
    <View
      style={{
        backgroundColor: bg,
        borderColor: bdr,
        borderWidth: bdr === 'transparent' ? 0 : 1,
        borderRadius: pill ? RADII.pill : RADII.xs + 2,
        paddingHorizontal: size === 'sm' ? 8 : 10,
        paddingVertical: size === 'sm' ? 3 : 5,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        alignSelf: 'flex-start',
      }}
    >
      {icon}
      <Text
        style={{
          fontSize: fs(size === 'sm' ? 11 : 12),
          fontWeight: '700',
          color: ink,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

interface FilterChipProps {
  label: string;
  active: boolean;
  onPress: () => void;
  count?: number;
  icon?: React.ReactNode;
}

export function FilterChip({ label, active, onPress, count, icon }: FilterChipProps) {
  const { fs } = useTranslation();
  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
      style={{
        minHeight: 38,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: RADII.pill,
        backgroundColor: active ? PALETTE.brand : PALETTE.surface,
        borderWidth: 1,
        borderColor: active ? PALETTE.brand : PALETTE.border,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
      }}
    >
      {icon}
      <Text
        numberOfLines={1}
        style={{
          fontSize: fs(13),
          fontWeight: active ? '700' : '600',
          color: active ? '#FFFFFF' : PALETTE.inkSecondary,
        }}
      >
        {label}
      </Text>
      {typeof count === 'number' && count > 0 && (
        <View
          style={{
            minWidth: 20,
            height: 20,
            paddingHorizontal: 5,
            borderRadius: RADII.pill,
            backgroundColor: active ? 'rgba(255,255,255,0.22)' : PALETTE.surfaceMuted,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontSize: fs(11),
              fontWeight: '700',
              color: active ? '#FFFFFF' : PALETTE.ink,
              ...TABULAR_NUMS,
            }}
          >
            {count}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

// ─── Avatar ────────────────────────────────────────────────────────────────────

interface AvatarProps {
  uri?: string | null;
  name?: string;
  size?: number;
}

export function Avatar({ uri, name, size = 44 }: AvatarProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [uri]);

  const initials = name
    ?.split(' ')
    .filter(Boolean)
    .map(w => w[0])
    .slice(-2)
    .join('')
    .toUpperCase();

  if (uri && !hasError) {
    return (
      <Image
        source={{ uri }}
        onError={() => setHasError(true)}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: PALETTE.surfaceMuted,
          borderWidth: 1,
          borderColor: PALETTE.border,
        }}
      />
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: PALETTE.brandSoft,
        borderWidth: 1.5,
        borderColor: PALETTE.brandBorder,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: PALETTE.brandDeep, fontSize: size * 0.36, fontWeight: '800' }}>
        {initials || 'GH'}
      </Text>
    </View>
  );
}

// ─── Separator ─────────────────────────────────────────────────────────────────

export function Separator({ my = 14 }: { my?: number }) {
  return <View style={{ height: 1, backgroundColor: PALETTE.border, marginVertical: my }} />;
}

// ─── Section Header ────────────────────────────────────────────────────────────

interface SectionHeaderProps {
  title: string;
  eyebrow?: string;
  action?: string;
  onAction?: () => void;
  subtitle?: string;
}

export function SectionHeader({ title, eyebrow, action, onAction, subtitle }: SectionHeaderProps) {
  const { fs } = useTranslation();
  return (
    <View style={{ marginBottom: 12 }}>
      {eyebrow && (
        <Text
          style={{
            fontSize: fs(11),
            fontWeight: '700',
            color: PALETTE.inkMuted,
            letterSpacing: 0.7,
            textTransform: 'uppercase',
            marginBottom: 4,
          }}
        >
          {eyebrow}
        </Text>
      )}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text
          style={{
            fontSize: fs(17),
            fontWeight: '800',
            color: PALETTE.ink,
            letterSpacing: -0.3,
          }}
        >
          {title}
        </Text>
        {action && (
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={onAction}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}
          >
            <Text style={{ fontSize: fs(13), color: PALETTE.brandDeep, fontWeight: '700' }}>
              {action}
            </Text>
            <ChevronRight size={15} color={PALETTE.brandDeep} strokeWidth={2.2} />
          </TouchableOpacity>
        )}
      </View>
      {subtitle && (
        <Text style={{ fontSize: fs(12.5), color: PALETTE.inkMuted, marginTop: 2 }}>
          {subtitle}
        </Text>
      )}
    </View>
  );
}

// ─── InfoRow & MenuRow ─────────────────────────────────────────────────────────

interface InfoRowProps {
  label: string;
  value: React.ReactNode;
  icon?: React.ReactNode;
  valueColor?: string;
  bold?: boolean;
  divider?: boolean;
}

export function InfoRow({
  label,
  value,
  icon,
  valueColor = PALETTE.ink,
  bold = false,
  divider = true,
}: InfoRowProps) {
  const { fs } = useTranslation();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingVertical: 11,
        borderBottomWidth: divider ? 1 : 0,
        borderBottomColor: PALETTE.border,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
        {icon}
        <Text style={{ fontSize: fs(13.5), color: PALETTE.inkMuted, fontWeight: '500' }}>
          {label}
        </Text>
      </View>
      {typeof value === 'string' || typeof value === 'number' ? (
        <Text
          style={{
            fontSize: fs(bold ? 15 : 14),
            fontWeight: bold ? '800' : '600',
            color: valueColor,
            textAlign: 'right',
            ...TABULAR_NUMS,
          }}
        >
          {value}
        </Text>
      ) : (
        value
      )}
    </View>
  );
}

interface MenuRowProps {
  icon?: React.ReactNode;
  iconBg?: string;
  label: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  danger?: boolean;
  divider?: boolean;
  onPress?: () => void;
}

export function MenuRow({
  icon,
  iconBg = PALETTE.surfaceMuted,
  label,
  subtitle,
  trailing,
  danger = false,
  divider = true,
  onPress,
}: MenuRowProps) {
  const { fs } = useTranslation();
  return (
    <TouchableOpacity
      activeOpacity={onPress ? 0.72 : 1}
      disabled={!onPress}
      onPress={onPress}
      style={{
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 11,
        paddingHorizontal: 14,
        gap: 12,
        borderBottomWidth: divider ? 1 : 0,
        borderBottomColor: PALETTE.border,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
        {icon && (
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: RADII.sm,
              backgroundColor: danger ? PALETTE.errorBg : iconBg,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {icon}
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontSize: fs(14.5),
              fontWeight: '600',
              color: danger ? PALETTE.errorText : PALETTE.ink,
            }}
          >
            {label}
          </Text>
          {!!subtitle && (
            <Text style={{ fontSize: fs(12), color: PALETTE.inkMuted, marginTop: 2 }}>
              {subtitle}
            </Text>
          )}
        </View>
      </View>
      {trailing ??
        (onPress ? <ChevronRight size={18} color={PALETTE.inkSubtle} strokeWidth={2} /> : null)}
    </TouchableOpacity>
  );
}

// ─── NoticeBanner ──────────────────────────────────────────────────────────────

const BANNER_STYLES: Record<
  BadgeTone,
  { bg: string; border: string; title: string; body: string }
> = {
  brand: {
    bg: PALETTE.brandTint,
    border: PALETTE.brandBorder,
    title: PALETTE.brandDeep,
    body: PALETTE.inkSecondary,
  },
  success: {
    bg: PALETTE.successBg,
    border: PALETTE.successBorder,
    title: PALETTE.successText,
    body: PALETTE.inkSecondary,
  },
  warning: {
    bg: PALETTE.warningBg,
    border: PALETTE.warningBorder,
    title: PALETTE.warningText,
    body: PALETTE.inkSecondary,
  },
  error: {
    bg: PALETTE.errorBg,
    border: PALETTE.errorBorder,
    title: PALETTE.errorText,
    body: PALETTE.inkSecondary,
  },
  info: {
    bg: PALETTE.infoBg,
    border: PALETTE.infoBorder,
    title: PALETTE.infoText,
    body: PALETTE.inkSecondary,
  },
  neutral: {
    bg: PALETTE.surfaceWarm,
    border: PALETTE.border,
    title: PALETTE.ink,
    body: PALETTE.inkMuted,
  },
};

interface NoticeBannerProps {
  tone?: BadgeTone;
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function NoticeBanner({
  tone = 'info',
  icon,
  title,
  description,
  action,
  style,
}: NoticeBannerProps) {
  const { fs } = useTranslation();
  const s = BANNER_STYLES[tone];
  return (
    <View
      style={[
        {
          backgroundColor: s.bg,
          borderWidth: 1,
          borderColor: s.border,
          borderRadius: RADII.lg,
          padding: 14,
          gap: 10,
        },
        style,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        {icon && <View style={{ marginTop: 1 }}>{icon}</View>}
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontSize: fs(14), fontWeight: '700', color: s.title }}>{title}</Text>
          {!!description && (
            <Text style={{ fontSize: fs(13), color: s.body, lineHeight: 19 }}>{description}</Text>
          )}
        </View>
      </View>
      {action}
    </View>
  );
}

// ─── StickyFooter ──────────────────────────────────────────────────────────────

export function StickyFooter({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        {
          backgroundColor: PALETTE.surface,
          borderTopWidth: 1,
          borderTopColor: PALETTE.border,
          paddingHorizontal: SPACING.base,
          paddingTop: 12,
          paddingBottom: Platform.OS === 'web' ? 14 : Math.max(insets.bottom + 8, 16),
          ...SHADOWS.sticky,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

// ─── Empty State ───────────────────────────────────────────────────────────────

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: string;
  onAction?: () => void;
}

export function EmptyState({ icon, title, subtitle, action, onAction }: EmptyStateProps) {
  const { fs } = useTranslation();
  return (
    <View style={{ alignItems: 'center', paddingVertical: 32, paddingHorizontal: 24 }}>
      <View
        style={{
          width: 108,
          height: 108,
          borderRadius: 54,
          backgroundColor: '#FFFFFF',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 14,
          position: 'relative',
          ...SHADOWS.card,
        }}
      >
        <Image
          source={require('@/assets/images/mascots/mascot-thinking.jpg')}
          style={{ width: 92, height: 92, borderRadius: 46 }}
          resizeMode="contain"
        />
        {icon ? (
          <View
            style={{
              position: 'absolute',
              bottom: -2,
              right: -2,
              width: 34,
              height: 34,
              borderRadius: 17,
              backgroundColor: PALETTE.brandSoft,
              borderWidth: 2,
              borderColor: '#FFFFFF',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {icon}
          </View>
        ) : null}
      </View>
      <Text
        style={{
          fontSize: fs(16),
          fontWeight: '700',
          color: PALETTE.ink,
          textAlign: 'center',
        }}
      >
        {title}
      </Text>
      {subtitle && (
        <Text
          style={{
            fontSize: fs(13.5),
            color: PALETTE.inkMuted,
            textAlign: 'center',
            marginTop: 6,
            lineHeight: Math.round(fs(20)),
            maxWidth: 300,
          }}
        >
          {subtitle}
        </Text>
      )}
      {action && onAction && (
        <Button
          title={action}
          onPress={onAction}
          fullWidth={false}
          size="sm"
          style={{ marginTop: 18 }}
        />
      )}
    </View>
  );
}

// ─── Error State ───────────────────────────────────────────────────────────────

export interface ErrorStateProps {
  title?: string;
  subtitle?: string;
  onRetry?: () => void;
  retryText?: string;
}

export function ErrorState({ title, subtitle, onRetry, retryText }: ErrorStateProps) {
  const { fs, lang } = useTranslation();
  return (
    <View
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 40,
        paddingHorizontal: 24,
      }}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: RADII.xl,
          backgroundColor: PALETTE.errorBg,
          borderWidth: 1,
          borderColor: PALETTE.errorBorder,
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 16,
        }}
      >
        <AlertTriangle size={28} color={PALETTE.error} strokeWidth={ICON_STROKE} />
      </View>
      <Text
        style={{
          fontSize: fs(16),
          fontWeight: '700',
          color: PALETTE.ink,
          textAlign: 'center',
          marginBottom: 8,
        }}
      >
        {title || (lang === 'en' ? 'Unable to load data' : 'Không thể tải dữ liệu')}
      </Text>
      <Text
        style={{
          fontSize: fs(13.5),
          color: PALETTE.inkMuted,
          textAlign: 'center',
          marginBottom: 20,
          lineHeight: 20,
          maxWidth: 300,
        }}
      >
        {subtitle ||
          (lang === 'en'
            ? 'A connection or server error occurred. Please try again.'
            : 'Đã xảy ra lỗi kết nối hoặc hệ thống. Vui lòng thử lại.')}
      </Text>
      {onRetry && (
        <Button
          title={retryText || (lang === 'en' ? 'Retry' : 'Thử lại')}
          onPress={onRetry}
          fullWidth={false}
          size="sm"
          icon={<RotateCw size={15} color="#FFFFFF" strokeWidth={2} />}
        />
      )}

      <TouchableOpacity
        onPress={() => Linking.openURL(`tel:${OFFICIAL_CONTACT_PHONE}`).catch(() => {})}
        activeOpacity={0.7}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        style={{ marginTop: 18, flexDirection: 'row', alignItems: 'center', gap: 6 }}
      >
        <Phone size={14} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
        <Text style={{ fontSize: fs(12.5), color: PALETTE.inkMuted }}>
          {lang === 'en' ? 'Support Hotline: ' : 'Tổng đài hỗ trợ: '}
          <Text style={{ color: PALETTE.brand, fontWeight: '700' }}>
            {OFFICIAL_CONTACT_PHONE_DISPLAY}
          </Text>
        </Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Skeleton (B28) ──────────────────────────────────────────────────────────

export function Skeleton({
  width,
  height,
  radius = RADII.sm,
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number;
  style?: object;
}) {
  const reduceMotion = useReduceMotion();
  const pulse = useRef(new Animated.Value(0.55)).current;

  useEffect(() => {
    if (reduceMotion) {
      pulse.setValue(0.75);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 750,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 750,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);

  return (
    <Animated.View
      style={[
        {
          width: width as never,
          height: height as never,
          borderRadius: radius,
          backgroundColor: '#E5ECE8',
          opacity: pulse,
        },
        style as object,
      ]}
    />
  );
}

// ─── Loading Spinner ───────────────────────────────────────────────────────────

export function LoadingSpinner({ size = 'large' }: { size?: 'small' | 'large' }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40 }}>
      <ActivityIndicator size={size} color={PALETTE.brand} />
    </View>
  );
}

// ─── Job Status Badge ──────────────────────────────────────────────────────────

export { JOB_STATUS_CONFIG, jobStatusBadgeLabel } from '@/utils/job-status-badge';

export function JobStatusBadge({
  status,
  role = 'customer',
  lang,
}: {
  status: string;
  role?: 'customer' | 'helper';
  lang?: 'vi' | 'en';
}) {
  const { lang: storeLang } = useTranslation();
  const activeLang = lang ?? storeLang ?? 'vi';
  const normalized = (status ?? '').toLowerCase().trim();

  const config = JOB_STATUS_CONFIG[normalized] ?? {
    label: status,
    color: PALETTE.surfaceMuted,
    textColor: PALETTE.inkSecondary,
    borderColor: PALETTE.border,
  };

  const label = jobStatusBadgeLabel(status, role, activeLang);
  return (
    <Badge
      label={label}
      color={config.color}
      textColor={config.textColor}
      borderColor={config.borderColor}
    />
  );
}

// ─── Star Rating ───────────────────────────────────────────────────────────────

export function StarRating({ rating, size = 13 }: { rating: number; size?: number }) {
  const { fs } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Star size={size} color="#D97706" fill="#F59E0B" strokeWidth={1.8} />
      <Text
        style={{
          fontSize: fs(size + 1),
          fontWeight: '700',
          color: PALETTE.ink,
          ...TABULAR_NUMS,
        }}
      >
        {rating > 0 ? rating.toFixed(1) : '5.0'}
      </Text>
    </View>
  );
}

// ─── Price Display ─────────────────────────────────────────────────────────────

export function PriceText({
  amount,
  size = 16,
  color = PALETTE.brandDeep,
  bold = true,
}: {
  amount: number;
  size?: number;
  color?: string;
  bold?: boolean;
}) {
  const { fs, lang } = useTranslation();
  return (
    <Text
      style={{
        fontSize: fs(size),
        color,
        fontWeight: bold ? '800' : '500',
        ...TABULAR_NUMS,
      }}
    >
      {formatCurrency(amount, lang)}₫
    </Text>
  );
}
