import { useRef, useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
} from 'react-native';
import Toast from 'react-native-toast-message';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  User,
  MapPin,
  LogOut,
  ChevronRight,
  Star,
  Shield,
  HelpCircle,
  Bell,
  Wrench,
  CreditCard,
  Heart,
  CalendarClock,
  Ticket,
  Wallet as WalletIcon,
  PlusCircle,
} from 'lucide-react-native';
import { Alert } from '@/components/common/app-alert';
import { useAuthStore } from '@/stores/auth.store';
import { useMyProfile, useSwitchRole, useLoyaltyAccount, useWallet } from '@/hooks/use-api';
import {
  Avatar,
  Button,
  Card,
  MenuRow,
  COLORS,
  PALETTE,
  RADII,
  SHADOWS,
  ICON_STROKE,
  TABULAR_NUMS,
  LoadingSpinner,
  useThemeColors,
} from '@/components/ui';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import { useTranslation, fs } from '@/hooks/use-i18n';
import { roleSwitchFailureToast } from '@/utils/role-switch-toast';
import { WalletBalanceDisplay } from '@/components/common/wallet-balance-display';
import { DisplaySettingsSection } from '@/components/common/display-settings';
import { VerificationBanner } from '@/components/common/verification-banner';

const MENU_SECTIONS = [
  {
    titleKey: 'profile_section_account',
    items: [
      { icon: User, labelKey: 'profile_personal_info', route: '/edit-profile' },
      { icon: MapPin, labelKey: 'profile_saved_addresses', route: '/edit-profile' },
      { icon: CreditCard, labelKey: 'profile_payment_wallet', route: '/bank-account' },
      { icon: Bell, labelKey: 'profile_notification_settings', route: '/notification-settings' },
      { icon: Heart, labelKey: 'profile_favorite_helpers', route: '/favorites' },
      { icon: Ticket, labelKey: 'profile_my_vouchers', route: '/vouchers' },
      { icon: CalendarClock, labelKey: 'profile_recurring_plans', route: '/recurring-plans' },
    ],
  },
  {
    titleKey: 'profile_section_support',
    items: [
      { icon: HelpCircle, labelKey: 'profile_support_online', route: '/support-chat' },
      { icon: HelpCircle, labelKey: 'profile_help_center', route: '/help-center' },
      { icon: Shield, labelKey: 'profile_privacy_insurance', route: '/policy-insurance' },
    ],
  },
];

export default function CustomerProfileScreen() {
  const router = useRouter();
  const { t, fs, lang, tLoyaltyTier } = useTranslation();
  const tc = useThemeColors();
  const queryClient = useQueryClient();
  const logout = useAuthStore(s => s.logout);
  const user = useAuthStore(s => s.user);
  const isAuthLoading = useAuthStore(s => s.isLoading);
  const isSwitchingRole = useAuthStore(s => s.isSwitchingRole);

  const { data: profile, isLoading: isProfileLoading, refetch: refetchProfile } = useMyProfile();
  const {
    data: wallet,
    isLoading: isWalletLoading,
    isError: isWalletError,
    refetch: refetchWallet,
  } = useWallet();
  const {
    data: loyalty,
    isLoading: isLoyaltyLoading,
    refetch: refetchLoyalty,
  } = useLoyaltyAccount();
  const switchRole = useSwitchRole();

  const displayUser = profile ?? user;
  const effectiveRole = user?.active_role ?? displayUser?.active_role;

  useFocusEffect(
    useCallback(() => {
      if (useAuthStore.getState().isAuthenticated) {
        refetchWallet();
        refetchProfile();
        refetchLoyalty();
      }
    }, [refetchWallet, refetchProfile, refetchLoyalty]),
  );

  useEffect(() => {
    if (useAuthStore.getState().isAuthenticated) {
      refetchWallet();
      refetchLoyalty();
    }
  }, [refetchWallet, refetchLoyalty]);

  // Khi đang ở chế độ thợ và không trong quá trình đổi vai trò, chuyển ngay sang dashboard thợ
  useEffect(() => {
    if (!isAuthLoading && !isSwitchingRole && effectiveRole === 'helper') {
      router.replace('/(helper)/dashboard');
    }
  }, [isAuthLoading, isSwitchingRole, effectiveRole]);

  // B24 lớp 1: xác nhận xoá tài khoản → màn nhập mật khẩu (lớp 2)
  const handleDeleteAccount = () => {
    Alert.alert(t('delete_account_confirm_title'), t('delete_account_confirm_desc'), [
      { text: t('profile_logout_stay'), style: 'cancel' },
      {
        text: t('delete_account'),
        style: 'destructive',
        onPress: () => router.push('/delete-account' as never),
      },
    ]);
  };

  const handleLogout = () => {
    const doLogout = async () => {
      try {
        await logout();
        queryClient.clear();
        router.replace('/(auth)/login');
      } catch {
        router.replace('/(auth)/login');
      }
    };

    Alert.alert(t('profile_logout_confirm_title'), t('profile_logout_confirm_desc'), [
      { text: t('profile_logout_stay'), style: 'cancel' },
      {
        text: t('profile_logout_now'),
        style: 'destructive',
        onPress: doLogout,
      },
    ]);
  };

  const [isSwitching, setIsSwitching] = useState(false);

  const handleSwitchToHelper = async () => {
    if (isSwitching || useAuthStore.getState().isSwitchingRole) return;
    setIsSwitching(true);
    useAuthStore.getState().setSwitchingRole(true);

    try {
      // 1. Đồng bộ lên backend API trước
      await switchRole.mutateAsync('helper');

      // 2. Cập nhật auth store và cache
      useAuthStore.getState().switchRole('helper');
      queryClient.setQueryData(['profile', 'me'], (old: any) =>
        old ? { ...old, active_role: 'helper' } : old,
      );

      // 3. Chuyển hướng sang dashboard thợ
      router.replace('/(helper)/dashboard');
    } catch (err: any) {
      useAuthStore.getState().setSwitchingRole(false);
      // R11 (M3): toast lỗi đổi vai trò theo ngôn ngữ giao diện.
      Toast.show({ type: 'error', ...roleSwitchFailureToast(lang, err?.response?.data?.message) });
    } finally {
      setIsSwitching(false);
    }
  };

  const insets = useSafeAreaInsets();

  if (isAuthLoading || (!isSwitchingRole && effectiveRole === 'helper')) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: tc.background,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <LoadingSpinner />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 110 }}
      >
        {/* P0-7: banner xác minh email khi tài khoản chưa xác minh */}
        <VerificationBanner />

        {/* ── Profile header (Soft Mint Brand Surface) ────────────────── */}
        <View
          style={{
            backgroundColor: PALETTE.surface,
            paddingHorizontal: 20,
            paddingTop: Math.max(insets.top + 12, 24),
            paddingBottom: 22,
            alignItems: 'center',
            position: 'relative',
            overflow: 'hidden',
            ...SHADOWS.card,
          }}
        >
          <Svg
            height="100%"
            width="100%"
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
            pointerEvents="none"
          >
            <Defs>
              <SvgLinearGradient id="custProfGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor="#DCFCE7" />
                <Stop offset="55%" stopColor="#F0FDF4" />
                <Stop offset="100%" stopColor="#FFFFFF" />
              </SvgLinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#custProfGrad)" />
          </Svg>
          {displayUser ? (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => router.push('/edit-profile')}
              style={{ alignItems: 'center' }}
            >
              <Avatar name={displayUser?.full_name} uri={displayUser?.avatar} size={78} />
              <Text
                style={{
                  fontSize: fs(20),
                  fontWeight: '800',
                  color: PALETTE.ink,
                  marginTop: 12,
                  letterSpacing: -0.3,
                }}
              >
                {displayUser?.full_name}
              </Text>
              <Text
                style={{
                  fontSize: fs(14),
                  color: PALETTE.inkSecondary,
                  marginTop: 3,
                  fontWeight: '600',
                  ...TABULAR_NUMS,
                }}
              >
                {displayUser?.phone}
              </Text>
              <View
                style={{
                  backgroundColor: PALETTE.brandTint,
                  borderWidth: 1,
                  borderColor: PALETTE.brandBorder,
                  paddingHorizontal: 12,
                  paddingVertical: 5,
                  borderRadius: RADII.pill,
                  marginTop: 8,
                }}
              >
                <Text style={{ fontSize: fs(12), fontWeight: '700', color: PALETTE.brandDeep }}>
                  {t('profile_edit')}
                </Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View style={{ alignItems: 'center' }}>
              <Avatar name={lang === 'en' ? 'Guest' : 'Khách'} size={78} />
              <Text
                style={{
                  fontSize: fs(20),
                  fontWeight: '800',
                  color: PALETTE.ink,
                  marginTop: 12,
                }}
              >
                {t('profile_guest_name')}
              </Text>
              <Text
                style={{
                  fontSize: fs(13),
                  color: PALETTE.inkMuted,
                  marginTop: 4,
                  fontWeight: '500',
                }}
              >
                {t('profile_not_logged_in')}
              </Text>
              <Button
                size="sm"
                fullWidth={false}
                onPress={() => router.push('/(auth)/login')}
                title={t('profile_login')}
                style={{ marginTop: 12 }}
              />
            </View>
          )}

          {/* Switch to helper role button - Chỉ hiển thị khi tài khoản có vai trò helper (M-04) */}
          {Array.isArray(displayUser?.roles) && displayUser.roles.includes('helper') && (
            <TouchableOpacity
              onPress={handleSwitchToHelper}
              activeOpacity={0.85}
              disabled={isSwitching}
              style={{
                marginTop: 16,
                backgroundColor: PALETTE.brandTint,
                borderRadius: RADII.md,
                paddingHorizontal: 18,
                paddingVertical: 11,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                borderWidth: 1,
                borderColor: PALETTE.brandBorder,
                alignSelf: 'stretch',
                justifyContent: 'center',
              }}
            >
              <Wrench size={17} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
              <Text style={{ color: PALETTE.brandDeep, fontWeight: '800', fontSize: fs(13.5) }}>
                {isSwitching ? t('profile_switching') : t('profile_switch_helper')}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* ── Customer Digital Wallet Card (F6) ───────────────────────── */}
        <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
          <TouchableOpacity activeOpacity={0.9} onPress={() => router.push('/bank-account')}>
            <View
              style={{
                borderRadius: 24,
                padding: 20,
                gap: 10,
                position: 'relative',
                overflow: 'hidden',
                backgroundColor: '#15803D',
                ...SHADOWS.floating,
              }}
            >
              <Svg
                height="100%"
                width="100%"
                style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                pointerEvents="none"
              >
                <Defs>
                  <SvgLinearGradient id="custWalletGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <Stop offset="0%" stopColor="#064E3B" />
                    <Stop offset="52%" stopColor="#15803D" />
                    <Stop offset="100%" stopColor="#22C55E" />
                  </SvgLinearGradient>
                </Defs>
                <Rect width="100%" height="100%" rx={24} fill="url(#custWalletGrad)" />
              </Svg>
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: -36,
                  right: -28,
                  width: 128,
                  height: 128,
                  borderRadius: 64,
                  backgroundColor: 'rgba(255,255,255,0.08)',
                }}
              />
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  bottom: -32,
                  right: 26,
                  width: 96,
                  height: 96,
                  borderRadius: 48,
                  backgroundColor: 'rgba(134,239,172,0.12)',
                }}
              />

              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 10,
                      backgroundColor: 'rgba(255,255,255,0.18)',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <WalletIcon size={17} color="#FFFFFF" strokeWidth={2} />
                  </View>
                  <Text
                    style={{
                      fontWeight: '800',
                      fontSize: fs(13.5),
                      color: '#DCFCE7',
                      letterSpacing: 0.4,
                      textTransform: 'uppercase',
                    }}
                  >
                    {lang === 'en' ? 'GreenHouse Wallet' : 'Ví GreenHouse'}
                  </Text>
                </View>
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => router.push('/bank-account')}
                  style={{
                    backgroundColor: '#FFFFFF',
                    paddingHorizontal: 14,
                    paddingVertical: 7,
                    borderRadius: RADII.pill,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <PlusCircle size={14} color="#15803D" strokeWidth={2.3} />
                  <Text style={{ color: '#15803D', fontWeight: '800', fontSize: fs(12.5) }}>
                    {lang === 'en' ? 'Top up' : 'Nạp tiền'}
                  </Text>
                </TouchableOpacity>
              </View>

              <WalletBalanceDisplay
                balance={
                  wallet ? (wallet.balance ?? 0) + (wallet.simulated_balance ?? 0) : undefined
                }
                isLoading={isWalletLoading}
                isError={isWalletError}
                onRetry={refetchWallet}
                tone="onDarkBg"
                textStyle={{ fontSize: fs(28), fontWeight: '900', color: '#FFFFFF' }}
              />

              <Text
                style={{
                  fontSize: fs(12.5),
                  color: 'rgba(236, 253, 245, 0.88)',
                  fontWeight: '500',
                  lineHeight: 18,
                }}
              >
                {lang === 'en'
                  ? 'Tap to manage payment methods and top up'
                  : 'Bấm để quản lý phương thức thanh toán và nạp tiền'}
              </Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* ── Loyalty points summary (Feature 12) ─────────────────────── */}
        <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
          <TouchableOpacity activeOpacity={0.85} onPress={() => router.push('/loyalty' as never)}>
            <Card
              style={{
                gap: 6,
                backgroundColor: PALETTE.warningBg,
                borderColor: PALETTE.warningBorder,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Star size={18} color="#D97706" fill="#F59E0B" strokeWidth={1.8} />
                <Text
                  style={{
                    flex: 1,
                    fontWeight: '800',
                    fontSize: fs(14.5),
                    color: PALETTE.warningText,
                  }}
                >
                  {t('profile_loyalty_title', { tier: tLoyaltyTier(loyalty?.tier_label) })}
                </Text>
                <ChevronRight size={16} color={PALETTE.warningText} />
              </View>
              <Text
                style={{ fontSize: fs(21), fontWeight: '800', color: PALETTE.ink, ...TABULAR_NUMS }}
              >
                {isLoyaltyLoading && !loyalty ? (
                  <ActivityIndicator size="small" color="#D97706" />
                ) : (
                  t('profile_loyalty_points', {
                    points: new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'vi-VN').format(
                      loyalty?.points_balance ?? 0,
                    ),
                  })
                )}
              </Text>
              <Text
                style={{
                  fontSize: fs(13),
                  color: PALETTE.inkSecondary,
                  fontWeight: '500',
                  lineHeight: 19,
                }}
              >
                {t('profile_loyalty_redeem_desc', { cap: loyalty?.redemption_cap_percent ?? 20 })}
              </Text>
            </Card>
          </TouchableOpacity>
        </View>

        {/* ── Menu Sections ──────────────────────────────────────────── */}
        <View style={{ padding: 16, gap: 16 }}>
          {MENU_SECTIONS.map(section => (
            <View key={section.titleKey}>
              <Text
                style={{
                  fontSize: fs(11.5),
                  fontWeight: '700',
                  color: PALETTE.inkMuted,
                  marginBottom: 8,
                  paddingHorizontal: 4,
                  textTransform: 'uppercase',
                  letterSpacing: 0.6,
                }}
              >
                {t(section.titleKey)}
              </Text>
              <Card padding="none">
                {section.items.map((item, i) => (
                  <MenuRow
                    key={item.labelKey}
                    icon={
                      <item.icon size={18} color={PALETTE.inkSecondary} strokeWidth={ICON_STROKE} />
                    }
                    label={t(item.labelKey)}
                    divider={i < section.items.length - 1}
                    onPress={() => {
                      if (item.route) {
                        router.push(item.route as never);
                      }
                    }}
                  />
                ))}
              </Card>
            </View>
          ))}

          {/* ── Display settings (Feature 20) ─────────────────────────── */}
          <DisplaySettingsSection />

          {displayUser && (
            <Button
              variant="softDanger"
              onPress={handleLogout}
              icon={<LogOut size={17} color={PALETTE.errorText} strokeWidth={ICON_STROKE} />}
              title={t('profile_logout')}
            />
          )}

          {displayUser && (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={handleDeleteAccount}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                padding: 12,
              }}
            >
              <Text style={{ fontSize: fs(13.5), fontWeight: '700', color: PALETTE.error }}>
                {t('delete_account')}
              </Text>
            </TouchableOpacity>
          )}

          <Text
            style={{
              textAlign: 'center',
              fontSize: fs(12),
              color: PALETTE.inkMuted,
              fontWeight: '500',
            }}
          >
            {t('profile_app_version_customer')}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
