import React, { useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity, Switch, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  ShieldCheck,
  LogOut,
  ChevronRight,
  Star,
  CreditCard,
  CalendarDays,
  Briefcase,
  Home,
  HelpCircle,
  Shield,
  Bell,
  Award,
} from 'lucide-react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import Toast from 'react-native-toast-message';
import { Alert } from '@/components/common/app-alert';
import { useAuthStore } from '@/stores/auth.store';
import {
  useHelperProfile,
  useHelperJobs,
  useMyProfile,
  useMyAvailability,
  useSetHelperStatus,
  useSwitchRole,
  useUpdateHelperLocation,
} from '@/hooks/use-api';
import { locationService } from '@/services/location.service';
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
  useThemeColors,
} from '@/components/ui';
import { useTranslation } from '@/hooks/use-i18n';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { roleSwitchFailureToast } from '@/utils/role-switch-toast';
import { DisplaySettingsSection } from '@/components/common/display-settings';
import { VerificationBanner } from '@/components/common/verification-banner';
import { useState, useEffect, useRef } from 'react';

export default function HelperProfileScreen() {
  const router = useRouter();
  const storedUser = useAuthStore(s => s.user);
  const isAuthLoading = useAuthStore(s => s.isLoading);
  const isSwitchingRole = useAuthStore(s => s.isSwitchingRole);

  // Chuyển hướng an toàn nếu đang ở vai trò khách và không trong quá trình chuyển vai trò
  useEffect(() => {
    if (!isAuthLoading && !isSwitchingRole && storedUser?.active_role === 'customer') {
      router.replace('/(customer)/home');
    }
  }, [isAuthLoading, isSwitchingRole, storedUser?.active_role]);

  const { t, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const queryClient = useQueryClient();
  const logout = useAuthStore(s => s.logout);
  const { data: myProfile, refetch: refetchMyProfile } = useMyProfile();
  const user = myProfile ?? storedUser;
  const { data: profile, isLoading: pLoading, refetch: refetchHelperProfile } = useHelperProfile();
  const { data: myAvailability, refetch: refetchAvailability } = useMyAvailability();

  // Lệnh 5: Hiển thị đúng tóm tắt giờ làm việc từ bản ghi availability thật
  const scheduleSummary = useMemo(() => {
    const avail = myAvailability ?? (profile?.availability as any);
    if (!avail || !avail.enabled) {
      return lang === 'en' ? 'Flexible (Schedule OFF)' : 'Linh hoạt (Đang tắt lịch)';
    }
    const start = avail.start_time || '07:00';
    const end = avail.end_time || '19:00';
    const days = avail.days_of_week ?? [];
    const daysText =
      days.length === 7
        ? lang === 'en'
          ? 'Every day'
          : 'Tất cả các ngày'
        : days.length > 0
          ? `${days.length} ${lang === 'en' ? 'days/week' : 'ngày/tuần'}`
          : '';
    return `${start} – ${end}${daysText ? ` · ${daysText}` : ''}`;
  }, [myAvailability, profile?.availability, lang]);
  const { data: activeJobs, refetch: refetchActiveJobs } = useHelperJobs(
    'confirmed,helper_on_the_way,helper_arrived,in_progress',
  );
  useRefreshOnFocus([
    refetchMyProfile,
    refetchHelperProfile,
    refetchAvailability,
    refetchActiveJobs,
  ]);
  const setStatus = useSetHelperStatus();
  const updateLocation = useUpdateHelperLocation();
  const switchRole = useSwitchRole();

  const isWorking =
    profile?.status === 'busy' ||
    Boolean(activeJobs && Array.isArray(activeJobs) && activeJobs.length > 0);
  const isOnline = profile?.status === 'online' || isWorking;

  // State cục bộ để nút Switch và nhãn trạng thái nhảy tức thì 0ms trên app native
  const [localOnline, setLocalOnline] = useState<boolean | null>(null);

  useEffect(() => {
    if (profile?.status) {
      setLocalOnline(profile.status === 'online');
    }
  }, [profile?.status]);

  const effectiveOnline = isWorking ? true : (localOnline ?? isOnline);

  const [isSwitching, setIsSwitching] = useState(false);

  const handleSwitchToCustomer = async () => {
    if (isSwitching || useAuthStore.getState().isSwitchingRole) return;
    setIsSwitching(true);
    useAuthStore.getState().setSwitchingRole(true);

    try {
      // 1. Đồng bộ lên backend API trước
      await switchRole.mutateAsync('customer');

      // 2. Cập nhật auth store và cache
      useAuthStore.getState().switchRole('customer');
      queryClient.setQueryData(['profile', 'me'], (old: any) =>
        old ? { ...old, active_role: 'customer' } : old,
      );

      // 3. Chuyển hướng sang trang chủ khách
      router.replace('/(customer)/home');
    } catch (err: any) {
      useAuthStore.getState().setSwitchingRole(false);
      // R11 (M3): toast lỗi đổi vai trò theo ngôn ngữ giao diện.
      Toast.show({ type: 'error', ...roleSwitchFailureToast(lang, err?.response?.data?.message) });
    } finally {
      setIsSwitching(false);
    }
  };

  // B24 lớp 1: xác nhận xoá tài khoản → màn nhập mật khẩu (lớp 2)
  const handleDeleteAccount = () => {
    Alert.alert(t('delete_account_confirm_title'), t('delete_account_confirm_desc'), [
      { text: t('helper_profile.stay'), style: 'cancel' },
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

    Alert.alert(t('helper_profile.logout_title'), t('helper_profile.logout_msg'), [
      { text: t('helper_profile.stay'), style: 'cancel' },
      {
        text: t('helper_profile.logout_now'),
        style: 'destructive',
        onPress: doLogout,
      },
    ]);
  };

  const KYC_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
    loading: { label: t('kyc_status_loading'), color: tc.textMuted, bg: COLORS.gray[100] },
    unsubmitted: { label: t('kyc_status_unsubmitted'), color: COLORS.error, bg: '#FEF2F2' },
    pending: { label: t('kyc_status_pending'), color: '#D97706', bg: '#FFFBEB' },
    approved: { label: t('kyc_status_approved'), color: PALETTE.brandDeep, bg: '#F0FDF4' },
    rejected: { label: t('kyc_status_rejected'), color: COLORS.error, bg: '#FEF2F2' },
  };

  const statusKey = pLoading ? 'loading' : profile?.verification_status || 'unsubmitted';
  const KYC_STATUS = KYC_CONFIG[statusKey] || KYC_CONFIG['unsubmitted'];
  const insets = useSafeAreaInsets();

  const completedCount = profile?.completed_jobs ?? profile?.total_completed ?? 0;
  const ratingScore = profile?.rating ?? profile?.average_rating ?? 0;

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 110 }}
      >
        {/* P0-7: banner xác minh email khi tài khoản chưa xác minh */}
        <VerificationBanner />

        {/* Header (Soft Mint Brand Surface + R41 Score Bar) */}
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
              <SvgLinearGradient id="helperProfGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor="#DCFCE7" />
                <Stop offset="55%" stopColor="#F0FDF4" />
                <Stop offset="100%" stopColor="#FFFFFF" />
              </SvgLinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#helperProfGrad)" />
          </Svg>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.push('/edit-profile?role=helper' as any)}
            style={{ alignItems: 'center' }}
          >
            <Avatar name={user?.full_name} uri={user?.avatar} size={78} />
            <Text
              style={{
                fontSize: fs(20),
                fontWeight: '800',
                color: PALETTE.ink,
                marginTop: 12,
                letterSpacing: -0.3,
              }}
            >
              {user?.full_name}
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
              {user?.phone}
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
                {t('profile_edit_helper')}
              </Text>
            </View>
          </TouchableOpacity>

          {/* Stats */}
          {profile && (
            <View
              style={{
                flexDirection: 'row',
                marginTop: 18,
                paddingTop: 16,
                borderTopWidth: 1,
                borderTopColor: PALETTE.border,
                width: '100%',
                justifyContent: 'space-around',
              }}
            >
              <View style={{ alignItems: 'center', flex: 1 }}>
                <Text
                  style={{
                    fontSize: fs(19),
                    fontWeight: '800',
                    color: PALETTE.ink,
                    ...TABULAR_NUMS,
                  }}
                >
                  {completedCount}
                </Text>
                <Text
                  style={{
                    fontSize: fs(12),
                    color: PALETTE.inkMuted,
                    fontWeight: '600',
                    marginTop: 2,
                  }}
                >
                  {t('helper_profile.completed_jobs')}
                </Text>
              </View>
              <View style={{ width: 1, backgroundColor: PALETTE.border }} />
              <View style={{ alignItems: 'center', flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Star size={16} color="#D97706" fill="#F59E0B" strokeWidth={1.8} />
                  <Text
                    style={{
                      fontSize: fs(19),
                      fontWeight: '800',
                      color: '#B45309',
                      ...TABULAR_NUMS,
                    }}
                  >
                    {ratingScore > 0 ? ratingScore.toFixed(1) : '5.0'}
                  </Text>
                </View>
                <Text
                  style={{
                    fontSize: fs(12),
                    color: PALETTE.inkMuted,
                    fontWeight: '600',
                    marginTop: 2,
                  }}
                >
                  {t('helper_profile.reputation_points')}
                </Text>
              </View>
              <View style={{ width: 1, backgroundColor: PALETTE.border }} />
              <View style={{ alignItems: 'center', flex: 1 }}>
                <Text
                  style={{
                    fontSize: fs(19),
                    fontWeight: '800',
                    color: PALETTE.brandDeep,
                    ...TABULAR_NUMS,
                  }}
                >
                  {profile.completion_rate ?? 100}%
                </Text>
                <Text
                  style={{
                    fontSize: fs(12),
                    color: PALETTE.inkMuted,
                    fontWeight: '600',
                    marginTop: 2,
                  }}
                >
                  {t('helper_profile.acceptance_rate')}
                </Text>
              </View>
            </View>
          )}

          {/* R41 Tier & Performance Score (/100) Progress Card */}
          {profile &&
            (() => {
              const rawScore = Number(
                (profile as any).performance_score ?? (profile as any).score ?? 0,
              );
              const clampedScore = Math.max(0, Math.min(100, Math.round(rawScore)));
              const tier =
                clampedScore >= 80
                  ? {
                      label: 'Premium ×1,30',
                      bg: '#FEF3C7',
                      text: '#B45309',
                      bar: '#F59E0B',
                      hint:
                        lang === 'en'
                          ? 'Eligible for all Standard, Plus & Premium jobs'
                          : 'Nhận được toàn bộ đơn Thường, Plus & Premium',
                    }
                  : clampedScore >= 60
                    ? {
                        label: 'Plus ×1,15',
                        bg: '#DCFCE7',
                        text: '#15803D',
                        bar: '#22C55E',
                        hint:
                          lang === 'en'
                            ? `${80 - clampedScore} pts left to unlock Premium tier`
                            : `Còn ${80 - clampedScore} điểm để mở khóa hạng Premium`,
                      }
                    : {
                        label: lang === 'en' ? 'Standard ×1.00' : 'Thường ×1,00',
                        bg: '#F1F5F9',
                        text: '#334155',
                        bar: '#16A34A',
                        hint:
                          lang === 'en'
                            ? `${60 - clampedScore} pts left to unlock Plus tier`
                            : `Còn ${60 - clampedScore} điểm để lên hạng Plus`,
                      };
              return (
                <View
                  style={{
                    width: '100%',
                    marginTop: 14,
                    backgroundColor: '#F8FAFC',
                    borderRadius: 16,
                    padding: 14,
                    borderWidth: 1,
                    borderColor: '#E2E8F0',
                    gap: 8,
                  }}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Award size={16} color={tier.text} />
                      <View
                        style={{
                          backgroundColor: tier.bg,
                          paddingHorizontal: 9,
                          paddingVertical: 3,
                          borderRadius: 999,
                        }}
                      >
                        <Text style={{ fontSize: fs(11.5), fontWeight: '800', color: tier.text }}>
                          {lang === 'en' ? `Tier: ${tier.label}` : `Hạng ${tier.label}`}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={{
                        fontSize: fs(13.5),
                        fontWeight: '900',
                        color: PALETTE.ink,
                        ...TABULAR_NUMS,
                      }}
                    >
                      {clampedScore}/100 {lang === 'en' ? 'pts' : 'điểm'}
                    </Text>
                  </View>
                  <View
                    style={{
                      height: 8,
                      borderRadius: 999,
                      backgroundColor: '#E2E8F0',
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        width: `${Math.max(6, clampedScore)}%`,
                        height: '100%',
                        borderRadius: 999,
                        backgroundColor: tier.bar,
                      }}
                    />
                  </View>
                  <Text style={{ fontSize: fs(11.5), color: PALETTE.inkSecondary }}>
                    {tier.hint}
                  </Text>
                </View>
              );
            })()}
        </View>

        <View style={{ padding: 16, gap: 14 }}>
          {/* Switch to customer button - Chỉ hiển thị khi tài khoản có vai trò customer (M-04) */}
          {Array.isArray(user?.roles) && user.roles.includes('customer') && (
            <TouchableOpacity
              activeOpacity={0.85}
              disabled={isSwitching}
              onPress={handleSwitchToCustomer}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                paddingHorizontal: 16,
                paddingVertical: 13,
                borderWidth: 1,
                borderColor: PALETTE.brandBorder,
                borderRadius: RADII.md,
                backgroundColor: PALETTE.brandTint,
              }}
            >
              <Home
                size={17}
                color={PALETTE.brand}
                strokeWidth={ICON_STROKE}
                style={{ flexShrink: 0 }}
              />
              <Text
                style={{
                  fontSize: fs(14),
                  fontWeight: '800',
                  color: PALETTE.brandDeep,
                  flexShrink: 1,
                  textAlign: 'center',
                }}
              >
                {isSwitching ? t('profile_switching') : t('profile_switch_customer')}
              </Text>
            </TouchableOpacity>
          )}

          {/* Online toggle */}
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '800', fontSize: fs(15), color: PALETTE.ink }}>
                {t('helper_profile.receiving_status')}
              </Text>
              <Text
                style={{
                  fontSize: fs(13),
                  color: isWorking
                    ? PALETTE.warningText
                    : effectiveOnline
                      ? PALETTE.brandDeep
                      : PALETTE.inkMuted,
                  fontWeight: effectiveOnline ? '700' : '500',
                  marginTop: 2,
                }}
              >
                {pLoading
                  ? t('helper_profile.loading_status')
                  : isWorking
                    ? t('helper_profile.status_busy_working')
                    : effectiveOnline
                      ? t('helper_profile.status_online')
                      : t('helper_profile.status_offline')}
              </Text>
            </View>
            <Switch
              value={effectiveOnline}
              disabled={isWorking || pLoading}
              onValueChange={v => {
                if (isWorking) {
                  Alert.alert(
                    t('helper_profile.job_in_progress_title'),
                    t('helper_profile.job_in_progress_msg'),
                    [{ text: t('helper_profile.i_understand'), style: 'default' }],
                  );
                  return;
                }
                if (v && profile?.verification_status !== 'approved') {
                  Alert.alert(
                    t('helper_profile.kyc_required_title'),
                    t('helper_profile.kyc_required_msg'),
                    [
                      { text: t('helper_profile.later'), style: 'cancel' },
                      { text: t('helper_profile.verify_now'), onPress: () => router.push('/kyc') },
                    ],
                  );
                  return;
                }

                // 1. Nhảy giao diện ngay lập tức bằng state cục bộ native
                setLocalOnline(v);

                // 2. Lấy toạ độ GPS chạy nền (non-blocking), không await để phản hồi tức thì
                if (v) {
                  locationService
                    .getCurrentCoordinates()
                    .then(coords => {
                      if (coords) {
                        updateLocation.mutate([coords.longitude, coords.latitude]);
                      }
                    })
                    .catch(() => {});
                }

                // 3. Gửi mutation lên server, rollback nếu lỗi
                setStatus.mutate(v ? 'online' : 'offline', {
                  onSuccess: () => {
                    Toast.show({
                      type: 'success',
                      text1: v
                        ? t('helper_profile.toast_online_title')
                        : t('helper_profile.toast_offline_title'),
                      text2: v
                        ? t('helper_profile.toast_online_sub')
                        : t('helper_profile.toast_offline_sub'),
                    });
                  },
                  onError: () => {
                    setLocalOnline(!v);
                  },
                });
              }}
              trackColor={{
                false: PALETTE.borderStrong,
                true: isWorking ? PALETTE.warning : PALETTE.brandVivid,
              }}
              thumbColor="#fff"
            />
          </Card>

          {/* KYC Status Card */}
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => router.push({ pathname: '/kyc' } as any)}
          >
            <Card
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                backgroundColor: KYC_STATUS.bg,
                borderColor:
                  statusKey === 'approved'
                    ? PALETTE.brandBorder
                    : statusKey === 'pending'
                      ? PALETTE.warningBorder
                      : PALETTE.border,
              }}
            >
              <View
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: RADII.sm,
                  backgroundColor: PALETTE.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ShieldCheck size={20} color={KYC_STATUS.color} strokeWidth={ICON_STROKE} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontWeight: '800', fontSize: fs(14), color: KYC_STATUS.color }}>
                  {t('helper_profile.kyc_title')}
                </Text>
                <Text
                  style={{
                    fontSize: fs(13),
                    color: KYC_STATUS.color,
                    marginTop: 2,
                    fontWeight: '600',
                  }}
                >
                  {KYC_STATUS.label}
                </Text>
              </View>
              <ChevronRight size={18} color={KYC_STATUS.color} strokeWidth={2} />
            </Card>
          </TouchableOpacity>

          {/* Menu Items */}
          <Card padding="none">
            {[
              {
                icon: CreditCard,
                label: t('profile_bank_account'),
                onPress: () => router.push('/bank-account?role=helper' as any),
              },
              {
                icon: Bell,
                label: t('profile_notification_settings'),
                onPress: () => router.push('/notification-settings' as any),
              },
              {
                icon: CalendarDays,
                label: t('profile_work_schedule'),
                subtitle: scheduleSummary,
                onPress: () => router.push('/helper-availability' as any),
              },
              {
                icon: Briefcase,
                label: t('profile_career'),
                onPress: () => router.push('/edit-profile?role=helper&tab=career' as any),
              },
              {
                icon: HelpCircle,
                label: t('profile_support_online'),
                onPress: () => router.push('/support-chat' as any),
              },
              {
                icon: HelpCircle,
                label: t('profile_help_center'),
                onPress: () => router.push('/help-center' as any),
              },
              {
                icon: Shield,
                label: t('profile_privacy_insurance'),
                onPress: () => router.push('/policy-insurance' as any),
              },
              {
                icon: Star,
                label: t('profile_reviews'),
                onPress: () => {
                  const targetId =
                    user?._id ||
                    user?.id ||
                    (profile?.user_id as any)?._id ||
                    (typeof profile?.user_id === 'string' ? profile?.user_id : null) ||
                    profile?._id;
                  if (targetId) {
                    router.push({
                      pathname: '/helper-profile/[id]',
                      params: { id: String(targetId) },
                    });
                  } else {
                    Toast.show({
                      type: 'info',
                      text1: t('profile_reviews'),
                      text2: t('helper_profile.no_reviews_yet'),
                    });
                  }
                },
              },
            ].map((item, i, arr) => (
              <MenuRow
                key={item.label}
                icon={
                  <item.icon size={18} color={PALETTE.inkSecondary} strokeWidth={ICON_STROKE} />
                }
                label={item.label}
                subtitle={item.subtitle}
                divider={i < arr.length - 1}
                onPress={item.onPress}
              />
            ))}
          </Card>

          {/* ── Display settings (Feature 20) ─────────────────────────── */}
          <DisplaySettingsSection />

          {/* Logout */}
          <Button
            variant="softDanger"
            onPress={handleLogout}
            icon={<LogOut size={17} color={PALETTE.errorText} strokeWidth={ICON_STROKE} />}
            title={t('profile_logout')}
          />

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

          <Text
            style={{
              textAlign: 'center',
              fontSize: fs(13),
              color: PALETTE.inkSecondary,
              fontWeight: '600',
            }}
          >
            {t('helper_profile.footer_version')}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
