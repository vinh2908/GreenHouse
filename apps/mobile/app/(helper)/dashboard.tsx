import { useState, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Switch,
  RefreshControl,
  Modal,
  ActivityIndicator,
  AppState,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  Bell,
  Briefcase,
  TrendingUp,
  Star,
  MapPin,
  Clock,
  ShieldCheck,
  Flame,
  X,
  Check,
  PowerOff,
  Search,
  AlertCircle,
} from 'lucide-react-native';
import { WalletBalanceDisplay } from '@/components/common/wallet-balance-display';
import { MascotAiCompanion } from '@/components/common/mascot-ai-assistant';
import { formatRelativeTime } from '@/utils/date-format';
import { formatCurrency } from '@/services/i18n';
import { Alert } from '@/components/common/app-alert';
import { useAuthStore } from '@/stores/auth.store';
import { useOfflineStore } from '@/stores/offline.store';
import {
  useHelperProfile,
  useMyProfile,
  useSetHelperStatus,
  useAvailableJobs,
  useHelperJobs,
  useWallet,
  useUnreadCount,
  useAcceptSosJob,
  useUpdateHelperLocation,
} from '@/hooks/use-api';
import { useTranslation } from '@/hooks/use-i18n';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { lightImpact } from '@/services/haptics';
import { locationService, type GpsPermissionState } from '@/services/location.service';
import { socketService, SOCKET_EVENTS } from '@/services/socket.service';
import {
  Card,
  JobStatusBadge,
  Avatar,
  EmptyState,
  ErrorState,
  COLORS,
  PALETTE,
  RADII,
  SHADOWS,
  TABULAR_NUMS,
  ICON_STROKE,
  TOUCH_MIN,
  SectionHeader,
  PriceText,
  Badge,
  Button,
  Separator,
  useThemeColors,
} from '@/components/ui';
import Toast from 'react-native-toast-message';

export default function HelperDashboardScreen() {
  const router = useRouter();
  const { t, tService, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const storedUser = useAuthStore(s => s.user);
  const isAuth = useAuthStore(s => s.isAuthenticated);
  // Stored login payload has no avatar — prefer the full profile from the API
  const { data: myProfile, refetch: refetchMyProfile } = useMyProfile();
  const user = myProfile ?? storedUser;
  const {
    data: profile,
    isLoading: pLoading,
    isError: pError,
    error: pErrorObj,
    refetch: refetchProfile,
  } = useHelperProfile();
  const [dashPage, setDashPage] = useState(1);
  const [deviceCoords, setDeviceCoords] = useState<{ lat?: number; lng?: number } | null>(() => {
    const c = locationService.getCachedCoordinates();
    return c ? { lat: c.latitude, lng: c.longitude } : null;
  });
  const [gpsPermission, setGpsPermission] = useState<GpsPermissionState>(() =>
    locationService.getPermissionState(),
  );
  const rateLimited = useOfflineStore(s => s.rateLimited);
  const fromCache = useOfflineStore(s => s.fromCache);

  useEffect(() => {
    let mounted = true;
    const unsubPerm = locationService.subscribePermissionState(st => {
      if (mounted) setGpsPermission(st);
    });
    const subApp = AppState.addEventListener('change', state => {
      if (state === 'active') {
        void locationService.refreshPermissionStatus().then(perm => {
          if (mounted && perm === 'granted') {
            void locationService.getCurrentCoordinates().then(c => {
              if (mounted && c) setDeviceCoords({ lat: c.latitude, lng: c.longitude });
            });
          }
        });
      }
    });
    locationService
      .getCurrentCoordinates()
      .then(c => {
        if (mounted && c) {
          setDeviceCoords({ lat: c.latitude, lng: c.longitude });
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
      unsubPerm();
      subApp.remove();
    };
  }, []);

  const {
    data: availableJobs,
    isLoading: aLoading,
    isError: aError,
    error: aErrorObj,
    refetch: refetchJobs,
  } = useAvailableJobs(
    undefined,
    dashPage,
    profile?.verification_status === 'approved',
    deviceCoords,
  );
  const {
    data: myJobs,
    isLoading: mLoading,
    isError: mError,
    error: mErrorObj,
    refetch: refetchMyJobs,
  } = useHelperJobs('confirmed,helper_on_the_way,helper_arrived,in_progress');
  const {
    data: wallet,
    isLoading: wLoading,
    isError: wError,
    refetch: refetchWallet,
  } = useWallet();
  // Lần mount đầu (chưa có cache): isLoading=true → gate các khu hiển thị số
  // liệu/banner/công tắc bằng skeleton thay vì fallback 0 giả. Khi đã có cache
  // (quay lại tab), isLoading=false nên không nhấp nháy skeleton.
  const statsLoading = pLoading || wLoading;
  const { data: unread, refetch: refetchUnread } = useUnreadCount();
  const setStatus = useSetHelperStatus();
  const acceptSos = useAcceptSosJob();
  const updateLocation = useUpdateHelperLocation();

  const getJobServiceLabel = (job: any) => {
    if (job?.custom_service_name && String(job.custom_service_name).trim()) {
      return `${t('common_service')}: ${String(job.custom_service_name).trim()}`;
    }
    const svcName = tService(job?.service_id);
    if (svcName) return svcName;
    return t('common_service');
  };

  const myJobsList: any[] = Array.isArray(myJobs)
    ? myJobs
    : Array.isArray((myJobs as any)?.items)
      ? (myJobs as any).items
      : [];

  const isWorking =
    profile?.status === 'busy' ||
    myJobsList.some((j: any) =>
      ['confirmed', 'helper_on_the_way', 'helper_arrived', 'in_progress'].includes(j.status),
    );
  const isOnline = profile?.status === 'online' || isWorking;

  // State cục bộ để nút Switch và thẻ nhận việc nhảy tức thì 0ms trên app native
  const [localOnline, setLocalOnline] = useState<boolean | null>(null);

  useEffect(() => {
    if (profile?.status) {
      setLocalOnline(profile.status === 'online');
    }
  }, [profile?.status]);

  const effectiveOnline = isWorking ? true : (localOnline ?? isOnline);

  const [sosBroadcast, setSosBroadcast] = useState<any>(null);
  const [isScrolledDown, setIsScrolledDown] = useState(false);

  // ── Lắng nghe tín hiệu cứu hộ SOS khẩn cấp qua WebSocket ─────────────────
  useEffect(() => {
    const unsubBroadcast = socketService.on(SOCKET_EVENTS.SOS_BROADCAST, (data: any) => {
      setSosBroadcast(data);
      Toast.show({
        type: 'error',
        text1: t('helper_dash_sos_title'),
        text2: t('helper_dash_sos_body', {
          title: data.title ?? '',
          district: data.district ?? '',
          surcharge: formatCurrency(data.surcharge ?? 0, lang),
        }),
        visibilityTime: 10000,
      });
    });

    const unsubCancelled = socketService.on(SOCKET_EVENTS.SOS_CANCELLED, (data: any) => {
      setSosBroadcast((prev: any) => (prev?.job_id === data?.job_id ? null : prev));
    });

    const unsubAccepted = socketService.on(SOCKET_EVENTS.SOS_ACCEPTED, (data: any) => {
      setSosBroadcast((prev: any) => (prev?.job_id === data?.job_id ? null : prev));
    });

    return () => {
      unsubBroadcast();
      unsubCancelled();
      unsubAccepted();
    };
  }, []);

  const handleAcceptSos = async () => {
    if (!sosBroadcast?.job_id) return;
    // B20: rung nhẹ khi thợ nhận đơn SOS
    void lightImpact();
    try {
      await acceptSos.mutateAsync(sosBroadcast.job_id);
      const targetId = sosBroadcast.job_id;
      setSosBroadcast(null);
      refetchMyJobs();
      router.push({ pathname: '/helper-job-detail/[id]', params: { id: targetId } });
    } catch (err: any) {
      const msg = err?.response?.data?.message || t('helper_dash_sos_accept_failed');
      Toast.show({ type: 'error', text1: msg });
      setSosBroadcast(null);
    }
  };

  const handleToggleOnline = (value: boolean) => {
    if (isWorking) {
      Alert.alert(t('helper_dash_job_in_progress_title'), t('helper_dash_job_in_progress_msg'), [
        { text: t('helper_dash_understood'), style: 'default' },
      ]);
      return;
    }

    if (value && profile?.verification_status !== 'approved') {
      Alert.alert(t('helper_ekyc_required_title'), t('helper_ekyc_required_msg'), [
        { text: t('helper_ekyc_later'), style: 'cancel' },
        { text: t('helper_ekyc_now'), onPress: () => router.push('/kyc') },
      ]);
      return;
    }

    // 1. Nhảy giao diện ngay lập tức bằng state cục bộ native
    setLocalOnline(value);

    // 2. Lấy toạ độ GPS chạy nền (non-blocking), không await để phản hồi tức thì
    if (value) {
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
    setStatus.mutate(value ? 'online' : 'offline', {
      onSuccess: () => {
        Toast.show({
          type: 'success',
          text1: value ? t('helper_status_online_title') : t('helper_status_offline_title'),
          text2: value ? t('helper_status_online_msg') : t('helper_status_offline_msg'),
        });
      },
      onError: () => {
        setLocalOnline(!value);
      },
    });
  };

  const activeJob = myJobsList[0];
  const insets = useSafeAreaInsets();
  const completedFromJobs = myJobsList.filter((j: any) => j.status === 'completed').length;
  const totalCompleted = Math.max(
    profile?.total_completed ?? profile?.completed_jobs ?? 0,
    completedFromJobs,
  );
  const avgRating = Number(profile?.average_rating ?? profile?.rating ?? 5.0);

  const handleRefresh = async () => {
    await Promise.allSettled([
      refetchJobs(),
      refetchMyJobs(),
      refetchProfile(),
      refetchMyProfile(),
      refetchWallet(),
      refetchUnread(),
    ]);
  };

  useRefreshOnFocus(
    [refetchJobs, refetchMyJobs, refetchProfile, refetchMyProfile, refetchWallet, refetchUnread],
    { enabled: isAuth },
  );

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      {/* Compact Sticky Header on scroll */}
      {isScrolledDown && (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 30,
            backgroundColor: 'rgba(255,255,255,0.96)',
            paddingTop: Math.max(insets.top + 6, 10),
            paddingBottom: 10,
            paddingHorizontal: 16,
            borderBottomWidth: 0.5,
            borderBottomColor: 'rgba(15,23,42,0.06)',
            ...SHADOWS.card,
          }}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => router.push('/(helper)/profile')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}
            >
              <Avatar name={user?.full_name} uri={user?.avatar} size={32} />
              <Text
                style={{ fontSize: fs(14), fontWeight: '800', color: PALETTE.ink, flexShrink: 1 }}
                numberOfLines={1}
              >
                {user?.full_name}
              </Text>
            </TouchableOpacity>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => handleToggleOnline(!effectiveOnline)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 9999,
                  backgroundColor: effectiveOnline ? '#DCFCE7' : '#F1F5F9',
                }}
              >
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: effectiveOnline ? '#16A34A' : '#94A3B8',
                  }}
                />
                <Text
                  style={{
                    fontSize: fs(11.5),
                    fontWeight: '800',
                    color: effectiveOnline ? '#15803D' : '#475569',
                  }}
                >
                  {effectiveOnline
                    ? lang === 'en'
                      ? 'Online'
                      : 'Trực tuyến'
                    : lang === 'en'
                      ? 'Offline'
                      : 'Ngoại tuyến'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => router.push('/notifications')}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  backgroundColor: '#F5F7F6',
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                }}
              >
                <Bell size={16} color="#334155" />
                {!!unread && unread > 0 && (
                  <View
                    style={{
                      position: 'absolute',
                      top: 6,
                      right: 6,
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor: '#EF4444',
                    }}
                  />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={e => {
          const y = e.nativeEvent.contentOffset.y;
          if (y > 120 && !isScrolledDown) setIsScrolledDown(true);
          else if (y <= 120 && isScrolledDown) setIsScrolledDown(false);
        }}
        refreshControl={
          <RefreshControl
            refreshing={pLoading}
            onRefresh={handleRefresh}
            colors={[PALETTE.brand]}
          />
        }
        contentContainerStyle={{ paddingBottom: 130 }}
      >
        {/* ── 1. Top Header Thợ (Safe Insets) ──────────────────────────── */}
        <View
          style={{
            backgroundColor: PALETTE.surface,
            paddingHorizontal: 16,
            paddingTop: Math.max(insets.top + 8, 20),
            paddingBottom: 14,
            borderBottomWidth: 1,
            borderBottomColor: PALETTE.border,
          }}
        >
          <View
            style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => router.push('/(helper)/profile')}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                flex: 1,
                marginRight: 10,
              }}
            >
              <Avatar name={user?.full_name} uri={user?.avatar} size={44} />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Text
                    style={{
                      fontSize: fs(16),
                      fontWeight: '800',
                      color: PALETTE.ink,
                      flexShrink: 1,
                    }}
                    numberOfLines={1}
                  >
                    {user?.full_name}
                  </Text>
                  {profile?.verification_status === 'approved' && (
                    <ShieldCheck size={16} color={PALETTE.brand} strokeWidth={2.2} />
                  )}
                </View>
                <Text
                  style={{ fontSize: fs(12.5), color: PALETTE.inkMuted, marginTop: 1 }}
                  numberOfLines={1}
                >
                  {t('dash_helper_role_label')}
                </Text>
              </View>
            </TouchableOpacity>

            {/* Bell */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TouchableOpacity
                onPress={() => router.push('/notifications')}
                activeOpacity={0.75}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={{
                  width: TOUCH_MIN,
                  height: TOUCH_MIN,
                  borderRadius: RADII.pill,
                  backgroundColor: PALETTE.surfaceMuted,
                  borderWidth: 1,
                  borderColor: PALETTE.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Bell size={19} color={PALETTE.ink} strokeWidth={ICON_STROKE} />
                {!!unread && unread > 0 && (
                  <View
                    style={{
                      position: 'absolute',
                      top: 9,
                      right: 10,
                      width: 8,
                      height: 8,
                      borderRadius: 8,
                      backgroundColor: COLORS.error,
                      borderWidth: 1.5,
                      borderColor: '#fff',
                    }}
                  />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ── Banner Nhắc nhở e-KYC nếu chưa được duyệt ──────────────── */}
        {profile && profile.verification_status !== 'approved' && (
          <View style={{ paddingHorizontal: 16, marginTop: 14 }}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => router.push('/kyc')}
              style={{
                backgroundColor: profile?.verification_status === 'pending' ? '#FFFBEB' : '#FEF2F2',
                borderRadius: 14,
                padding: 14,
                borderWidth: 1.5,
                borderColor: profile?.verification_status === 'pending' ? '#FDE68A' : '#FECACA',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 14,
                  backgroundColor:
                    profile?.verification_status === 'pending' ? '#FEF3C7' : '#FEE2E2',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {profile?.verification_status === 'pending' ? (
                  <Clock size={20} color="#D97706" />
                ) : (
                  <ShieldCheck size={20} color="#DC2626" />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: fs(14),
                    fontWeight: '800',
                    color: profile?.verification_status === 'pending' ? '#92400E' : '#991B1B',
                  }}
                >
                  {profile?.verification_status === 'pending'
                    ? t('dash_kyc_pending')
                    : t('dash_kyc_required')}
                </Text>
                <Text
                  style={{
                    fontSize: fs(12),
                    color: profile?.verification_status === 'pending' ? '#B45309' : '#B91C1C',
                    marginTop: 2,
                    lineHeight: Math.round(fs(16)),
                  }}
                >
                  {profile?.verification_status === 'pending'
                    ? t('dash_kyc_pending_desc')
                    : t('dash_kyc_required_desc')}
                </Text>
              </View>
              <Text
                style={{
                  fontSize: fs(13),
                  fontWeight: '800',
                  color: profile?.verification_status === 'pending' ? '#D97706' : '#DC2626',
                }}
              >
                {profile?.verification_status === 'pending'
                  ? t('dash_kyc_view')
                  : t('dash_kyc_verify')}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ── Banner Nhắc quyền GPS khi bị từ chối ───────────────────────── */}
        {gpsPermission === 'denied' && (
          <View style={{ paddingHorizontal: 16, marginTop: 14 }}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => {
                void locationService.requestPermissionExplicitly().then(res => {
                  if (res === 'granted') {
                    void locationService.getCurrentCoordinates().then(c => {
                      if (c) setDeviceCoords({ lat: c.latitude, lng: c.longitude });
                    });
                  }
                });
              }}
              style={{
                backgroundColor: '#FFFBEB',
                borderRadius: 14,
                padding: 14,
                borderWidth: 1.5,
                borderColor: '#FDE68A',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
              }}
            >
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 14,
                  backgroundColor: '#FEF3C7',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <MapPin size={20} color="#D97706" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: fs(14), fontWeight: '800', color: '#92400E' }}>
                  {lang === 'en' ? 'GPS location permission is off' : 'Quyền vị trí GPS đang tắt'}
                </Text>
                <Text
                  style={{
                    fontSize: fs(12),
                    color: '#B45309',
                    marginTop: 2,
                    lineHeight: Math.round(fs(16)),
                  }}
                >
                  {lang === 'en'
                    ? 'Please choose "Only while using the app" or "Always allow" in Settings to receive nearby jobs and share live travel location.'
                    : 'Vui lòng cấp quyền vị trí: chọn "Chỉ cho phép khi dùng ứng dụng" hoặc "Luôn cho phép" để nhận đơn gần đây và chia sẻ vị trí di chuyển.'}
                </Text>
              </View>
              <Text style={{ fontSize: fs(13), fontWeight: '800', color: '#D97706' }}>
                {lang === 'en' ? 'Settings' : 'Cài đặt'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ── 2. Trạng thái Nhận việc Online Toggle ─────────────────────── */}
        {pError && (
          <View style={{ paddingHorizontal: 16, marginTop: 14 }}>
            <Card style={{ alignItems: 'center', paddingVertical: 18 }}>
              {(() => {
                const is401 =
                  (pErrorObj as any)?.response?.status === 401 ||
                  (pErrorObj as any)?.status === 401 ||
                  (pErrorObj as any)?.name === 'SessionExpiredError' ||
                  (pErrorObj as any)?.isSessionExpired;
                if (is401) {
                  return (
                    <EmptyState
                      icon={<AlertCircle size={36} color={COLORS.gray[400]} />}
                      title={lang === 'en' ? 'Session expired' : 'Phiên đăng nhập đã hết hạn'}
                      subtitle={
                        lang === 'en'
                          ? 'Your session has expired. Please log in again.'
                          : 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
                      }
                      action={lang === 'en' ? 'Log in again' : 'Đăng nhập lại'}
                      onAction={() => router.push('/(auth)/login')}
                    />
                  );
                }
                return (
                  <ErrorState
                    title={
                      lang === 'en' ? 'Unable to load helper profile' : 'Không thể tải hồ sơ thợ'
                    }
                    subtitle={
                      lang === 'en'
                        ? 'Could not connect to profile service. Please retry.'
                        : 'Không thể tải dữ liệu hồ sơ thợ. Vui lòng bấm thử lại.'
                    }
                    onRetry={() => refetchProfile()}
                  />
                );
              })()}
            </Card>
          </View>
        )}
        <View style={{ paddingHorizontal: 16, marginTop: 14 }}>
          <View
            style={{
              backgroundColor: pLoading
                ? PALETTE.surface
                : isWorking
                  ? PALETTE.warningBg
                  : effectiveOnline
                    ? PALETTE.brandTint
                    : PALETTE.surface,
              borderRadius: RADII.lg,
              padding: 16,
              borderWidth: effectiveOnline && !isWorking && !pLoading ? 1.5 : 1,
              borderColor: pLoading
                ? PALETTE.border
                : isWorking
                  ? PALETTE.warningBorder
                  : effectiveOnline
                    ? PALETTE.brandVivid
                    : PALETTE.border,
              ...SHADOWS.card,
            }}
          >
            {pLoading ? (
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <View style={{ flex: 1, marginRight: 12 }}>
                  <View
                    style={{
                      width: 140,
                      height: 18,
                      borderRadius: 8,
                      backgroundColor: PALETTE.surfaceMuted,
                    }}
                  />
                  <View
                    style={{
                      width: 200,
                      height: 13,
                      borderRadius: 8,
                      backgroundColor: PALETTE.surfaceMuted,
                      marginTop: 8,
                    }}
                  />
                </View>
                <View
                  style={{
                    width: 48,
                    height: 28,
                    borderRadius: 14,
                    backgroundColor: PALETTE.surfaceMuted,
                  }}
                />
              </View>
            ) : (
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <View style={{ flex: 1, marginRight: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 9,
                        backgroundColor: isWorking
                          ? PALETTE.warning
                          : effectiveOnline
                            ? PALETTE.brand
                            : PALETTE.inkSubtle,
                      }}
                    />
                    <Text
                      style={{
                        fontSize: fs(16),
                        fontWeight: '800',
                        color: isWorking
                          ? PALETTE.warningText
                          : effectiveOnline
                            ? PALETTE.brandDeep
                            : PALETTE.ink,
                      }}
                    >
                      {isWorking
                        ? t('dash_busy')
                        : effectiveOnline
                          ? t('dash_accepting')
                          : t('dash_paused')}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: fs(13.5),
                      color: isWorking
                        ? PALETTE.warningText
                        : effectiveOnline
                          ? PALETTE.inkSecondary
                          : PALETTE.inkMuted,
                      fontWeight: '500',
                      marginTop: 5,
                      lineHeight: 19,
                    }}
                  >
                    {isWorking
                      ? t('dash_working_hint')
                      : effectiveOnline
                        ? t('dash_online_hint')
                        : t('dash_offline_hint')}
                  </Text>
                </View>

                <Switch
                  value={effectiveOnline}
                  onValueChange={handleToggleOnline}
                  trackColor={{
                    false: PALETTE.borderStrong,
                    true: isWorking ? PALETTE.warning : PALETTE.brandVivid,
                  }}
                  thumbColor="#FFFFFF"
                  disabled={isWorking || pLoading}
                />
              </View>
            )}
          </View>
        </View>

        {/* ── 3. Thống kê Ví doanh thu & Hiệu suất ─────────────────────── */}
        <View style={{ paddingHorizontal: 16, marginTop: 12 }}>
          {statsLoading ? (
            <View style={{ gap: 10 }}>
              <View
                style={{
                  height: 76,
                  borderRadius: RADII.lg,
                  backgroundColor: PALETTE.surfaceMuted,
                }}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {[0, 1].map(i => (
                  <View
                    key={i}
                    style={{
                      flex: 1,
                      height: 82,
                      borderRadius: RADII.lg,
                      backgroundColor: PALETTE.surfaceMuted,
                    }}
                  />
                ))}
              </View>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {/* Ví thu nhập — full width strip so balance never wraps "đ" */}
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => router.push('/(helper)/earnings')}
              >
                <Card
                  style={{
                    padding: 15,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
                    <View
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: RADII.md,
                        backgroundColor: PALETTE.brandTint,
                        borderWidth: 1,
                        borderColor: PALETTE.brandBorder,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <TrendingUp size={20} color={PALETTE.brandDeep} strokeWidth={ICON_STROKE} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          fontSize: fs(13),
                          color: PALETTE.inkSecondary,
                          fontWeight: '800',
                          letterSpacing: 0.4,
                          textTransform: 'uppercase',
                        }}
                      >
                        {t('dash_wallet')}
                      </Text>
                      <WalletBalanceDisplay
                        balance={
                          wallet
                            ? (wallet.balance ?? 0) + (wallet.simulated_balance ?? 0)
                            : undefined
                        }
                        isLoading={wLoading}
                        isError={wError}
                        onRetry={refetchWallet}
                        tone="light"
                        textStyle={{
                          fontSize: fs(21),
                          fontWeight: '800',
                          color: PALETTE.ink,
                          marginTop: 2,
                        }}
                      />
                    </View>
                  </View>
                  <View
                    style={{
                      backgroundColor: PALETTE.brand,
                      borderRadius: RADII.pill,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: fs(13),
                        color: '#FFFFFF',
                        fontWeight: '800',
                      }}
                    >
                      {t('dash_withdraw')}
                    </Text>
                  </View>
                </Card>
              </TouchableOpacity>

              {/* Row 2: Đơn hoàn thành + Điểm uy tín */}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Card style={{ flex: 1, padding: 14, gap: 4 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: fs(12.5),
                        color: PALETTE.inkSecondary,
                        fontWeight: '800',
                        letterSpacing: 0.3,
                      }}
                    >
                      {t('dash_done')}
                    </Text>
                    <Briefcase size={16} color={PALETTE.info} strokeWidth={ICON_STROKE} />
                  </View>
                  <Text
                    style={{
                      fontSize: fs(19),
                      fontWeight: '800',
                      color: PALETTE.ink,
                      ...TABULAR_NUMS,
                    }}
                  >
                    {t('dash_jobs_unit', { count: totalCompleted })}
                  </Text>
                  <Text
                    style={{ fontSize: fs(13), color: PALETTE.inkSecondary, fontWeight: '600' }}
                  >
                    {t('dash_acceptance_rate')}
                  </Text>
                </Card>

                <Card style={{ flex: 1, padding: 14, gap: 4 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <Text
                      style={{
                        fontSize: fs(12.5),
                        color: PALETTE.inkSecondary,
                        fontWeight: '800',
                        letterSpacing: 0.3,
                      }}
                    >
                      {t('dash_reputation')}
                    </Text>
                    <Star size={16} color="#D97706" fill="#F59E0B" strokeWidth={1.8} />
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    <Text
                      style={{
                        fontSize: fs(19),
                        fontWeight: '800',
                        color: '#B45309',
                        ...TABULAR_NUMS,
                      }}
                    >
                      {avgRating.toFixed(1)}
                    </Text>
                    <Text
                      style={{ fontSize: fs(13), fontWeight: '700', color: PALETTE.inkSecondary }}
                    >
                      / 5.0
                    </Text>
                  </View>
                  <Text
                    style={{ fontSize: fs(13), color: PALETTE.inkSecondary, fontWeight: '600' }}
                  >
                    {t('dash_top_helper')}
                  </Text>
                </Card>
              </View>
            </View>
          )}
        </View>

        {/* ── 4. Đơn hàng đang nhận làm (Active Job) ─────────────────── */}
        {mError && !activeJob && (
          <View style={{ paddingHorizontal: 16, marginTop: 16 }}>
            <Card style={{ alignItems: 'center', paddingVertical: 18 }}>
              {(() => {
                const is401 =
                  (mErrorObj as any)?.response?.status === 401 ||
                  (mErrorObj as any)?.status === 401 ||
                  (mErrorObj as any)?.name === 'SessionExpiredError' ||
                  (mErrorObj as any)?.isSessionExpired;
                if (is401) {
                  return (
                    <EmptyState
                      icon={<AlertCircle size={36} color={COLORS.gray[400]} />}
                      title={lang === 'en' ? 'Session expired' : 'Phiên đăng nhập đã hết hạn'}
                      subtitle={
                        lang === 'en'
                          ? 'Your session has expired. Please log in again.'
                          : 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
                      }
                      action={lang === 'en' ? 'Log in again' : 'Đăng nhập lại'}
                      onAction={() => router.push('/(auth)/login')}
                    />
                  );
                }
                return (
                  <ErrorState
                    title={
                      lang === 'en' ? 'Unable to load active jobs' : 'Không thể tải đơn đang làm'
                    }
                    subtitle={
                      lang === 'en'
                        ? 'Could not connect to active jobs service. Please retry.'
                        : 'Không thể kết nối đến máy chủ quản lý đơn. Vui lòng bấm thử lại.'
                    }
                    onRetry={() => refetchMyJobs()}
                  />
                );
              })()}
            </Card>
          </View>
        )}
        {activeJob && (
          <View style={{ paddingHorizontal: 16, marginTop: 20 }}>
            <SectionHeader title={t('dash_active_job')} subtitle={t('dash_active_job_sub')} />
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() =>
                router.push({ pathname: '/helper-job-detail/[id]', params: { id: activeJob._id } })
              }
            >
              <Card style={{ borderWidth: 2, borderColor: COLORS.primary, gap: 10 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Text
                    style={{
                      fontWeight: '800',
                      fontSize: fs(15),
                      color: tc.text,
                      flex: 1,
                      marginRight: 8,
                    }}
                    numberOfLines={1}
                  >
                    {activeJob.title}
                  </Text>
                  <JobStatusBadge status={activeJob.status} role="helper" lang={lang} />
                </View>

                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <MapPin size={14} color={COLORS.gray[500]} />
                    <Text style={{ fontSize: fs(13), color: tc.textSecondary }}>
                      {activeJob.address?.district}
                    </Text>
                  </View>
                  {activeJob.preferred_time_start && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Clock size={14} color={COLORS.gray[500]} />
                      <Text style={{ fontSize: fs(13), color: tc.textSecondary }}>
                        {activeJob.preferred_time_start}
                      </Text>
                    </View>
                  )}
                </View>

                <Button
                  title={t('dash_update_progress_btn')}
                  size="sm"
                  onPress={() =>
                    router.push({
                      pathname: '/helper-job-detail/[id]',
                      params: { id: activeJob._id },
                    })
                  }
                />
              </Card>
            </TouchableOpacity>
          </View>
        )}

        {/* ── 5. Đơn hàng mới có thể nhận ─────────────────────────────── */}
        <View style={{ paddingHorizontal: 16, marginTop: 20 }}>
          <SectionHeader
            title={t('dash_nearby_jobs_title')}
            subtitle={
              pLoading
                ? t('dash_loading_status')
                : effectiveOnline
                  ? t('dash_auto_update_30s')
                  : t('dash_offline_sub')
            }
            action={effectiveOnline ? t('home_view_all') : undefined}
            onAction={() => router.push('/(helper)/jobs')}
          />

          {(rateLimited || fromCache || (aError && !!availableJobs?.jobs?.length)) && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                backgroundColor: '#EFF6FF',
                borderColor: '#BFDBFE',
                borderWidth: 1,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 8,
                marginBottom: 10,
              }}
            >
              <ActivityIndicator size="small" color="#1D4ED8" />
              <Text style={{ fontSize: fs(12.5), fontWeight: '600', color: '#1D4ED8' }}>
                {lang === 'en' ? 'Updating latest nearby jobs...' : 'Đang cập nhật dữ liệu...'}
              </Text>
            </View>
          )}

          {aError && !availableJobs?.jobs?.length ? (
            <Card style={{ alignItems: 'center', paddingVertical: 20 }}>
              {(() => {
                const is401 =
                  (aErrorObj as any)?.response?.status === 401 ||
                  (aErrorObj as any)?.status === 401 ||
                  (aErrorObj as any)?.name === 'SessionExpiredError' ||
                  (aErrorObj as any)?.isSessionExpired;
                if (is401) {
                  return (
                    <EmptyState
                      icon={<AlertCircle size={36} color={COLORS.gray[400]} />}
                      title={lang === 'en' ? 'Session expired' : 'Phiên đăng nhập đã hết hạn'}
                      subtitle={
                        lang === 'en'
                          ? 'Your session has expired. Please log in again to view nearby jobs.'
                          : 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để xem đơn mới.'
                      }
                      action={lang === 'en' ? 'Log in again' : 'Đăng nhập lại'}
                      onAction={() => router.push('/(auth)/login')}
                    />
                  );
                }
                return (
                  <ErrorState
                    title={
                      lang === 'en' ? 'Unable to load nearby jobs' : 'Không thể tải đơn hàng mới'
                    }
                    subtitle={
                      lang === 'en'
                        ? 'Could not connect to job service. Please retry.'
                        : 'Không thể kết nối đến máy chủ nhận việc. Vui lòng thử lại.'
                    }
                    onRetry={() => refetchJobs()}
                  />
                );
              })()}
            </Card>
          ) : pLoading ? (
            <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 10 }}>
              <ActivityIndicator size="small" color={COLORS.primary} />
              <Text style={{ fontSize: fs(13), color: tc.textMuted }}>
                {t('dash_loading_status')}
              </Text>
            </Card>
          ) : !effectiveOnline ? (
            <Card style={{ alignItems: 'center', paddingVertical: 8, paddingHorizontal: 14 }}>
              <EmptyState
                icon={<PowerOff size={32} color={PALETTE.inkSecondary} strokeWidth={ICON_STROKE} />}
                title={t('dash_offline_empty_title')}
                subtitle={t('dash_offline_empty_sub')}
              />
            </Card>
          ) : profile?.verification_status !== 'approved' ? (
            <Card style={{ alignItems: 'center', paddingVertical: 8, paddingHorizontal: 14 }}>
              <EmptyState
                icon={<ShieldCheck size={32} color={PALETTE.brandDeep} strokeWidth={ICON_STROKE} />}
                title={t('dash_kyc_needed_title')}
                subtitle={
                  profile?.verification_status === 'pending'
                    ? t('dash_kyc_pending_sub')
                    : t('dash_kyc_not_done_sub')
                }
              />
            </Card>
          ) : !availableJobs?.jobs?.length ? (
            <Card style={{ alignItems: 'center', paddingVertical: 8, paddingHorizontal: 14 }}>
              <EmptyState
                icon={
                  availableJobs?.empty_reason === 'outside_working_hours' ? (
                    <Clock size={32} color={PALETTE.inkSecondary} strokeWidth={ICON_STROKE} />
                  ) : (
                    <Search size={32} color={PALETTE.inkSecondary} strokeWidth={ICON_STROKE} />
                  )
                }
                title={
                  availableJobs?.empty_reason === 'outside_working_hours'
                    ? t('jobs_outside_hours_title')
                    : t('dash_no_jobs_nearby')
                }
                subtitle={
                  availableJobs?.empty_reason === 'outside_working_hours'
                    ? t('jobs_outside_hours_sub')
                    : t('dash_no_jobs_nearby_sub')
                }
              />
            </Card>
          ) : (
            <View style={{ gap: 10 }}>
              {availableJobs.jobs.map(
                (job: {
                  _id: string;
                  title: string;
                  status: string;
                  service_id: { name: string } | null;
                  address: { district: string; city: string; full_address?: string };
                  total_quotes_count: number;
                  created_at: string;
                  preferred_time_start?: string;
                }) => (
                  <TouchableOpacity
                    key={job._id}
                    activeOpacity={0.85}
                    onPress={() =>
                      router.push({ pathname: '/helper-job-detail/[id]', params: { id: job._id } })
                    }
                  >
                    <Card style={{ gap: 10 }}>
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'flex-start',
                        }}
                      >
                        <Text
                          style={{
                            fontWeight: '800',
                            fontSize: fs(15),
                            color: tc.text,
                            flex: 1,
                            marginRight: 8,
                          }}
                          numberOfLines={1}
                        >
                          {job.title}
                        </Text>
                        <Text
                          style={{ fontSize: fs(12), color: COLORS.primary, fontWeight: '700' }}
                        >
                          {formatRelativeTime(job.created_at, lang)}
                        </Text>
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          gap: 8,
                          alignItems: 'center',
                          flexWrap: 'wrap',
                        }}
                      >
                        <Badge label={getJobServiceLabel(job)} size="sm" />
                        {!(job as any).is_fixed_price &&
                          !(job as any).is_warranty &&
                          (() => {
                            const tierKey =
                              (job as any).requested_tier === 'premium' ||
                              (job as any).requested_tier === 'plus'
                                ? ((job as any).requested_tier as 'plus' | 'premium')
                                : ('standard' as const);
                            const tierLbl =
                              (job as any).requested_tier_label ||
                              (tierKey === 'premium'
                                ? 'Premium'
                                : tierKey === 'plus'
                                  ? 'Plus'
                                  : lang === 'en'
                                    ? 'Standard'
                                    : 'Thường');
                            return (
                              <Badge
                                label={lang === 'en' ? `Tier ${tierLbl}` : `Hạng ${tierLbl}`}
                                size="sm"
                                color={
                                  tierKey === 'premium'
                                    ? '#FEF3C7'
                                    : tierKey === 'plus'
                                      ? '#EFF6FF'
                                      : '#F1F5F9'
                                }
                                textColor={
                                  tierKey === 'premium'
                                    ? '#B45309'
                                    : tierKey === 'plus'
                                      ? '#1D4ED8'
                                      : '#334155'
                                }
                              />
                            );
                          })()}
                        {!(job as any).is_fixed_price &&
                          !(job as any).is_warranty &&
                          (job as any).helper_price_preview?.total_price > 0 && (
                            <Badge
                              label={`${formatCurrency((job as any).helper_price_preview.total_price, lang)}₫`}
                              size="sm"
                              color="#ECFDF5"
                              textColor="#065F46"
                            />
                          )}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <MapPin size={12} color={COLORS.gray[500]} />
                          <Text style={{ fontSize: fs(13), color: tc.textSecondary }}>
                            {job.address?.district || job.address?.city || t('jobs_unspecified')}
                          </Text>
                          {(job as any).distance_km != null ? (
                            <Text
                              style={{ fontSize: fs(12), color: COLORS.primary, fontWeight: '700' }}
                            >
                              ·{' '}
                              {(job as any).distance_km === 0
                                ? '< 100m'
                                : `${(job as any).distance_km} km`}
                            </Text>
                          ) : null}
                        </View>
                        {job.preferred_time_start && (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Clock size={12} color={COLORS.gray[500]} />
                            <Text style={{ fontSize: fs(13), color: tc.textSecondary }}>
                              {job.preferred_time_start}
                            </Text>
                          </View>
                        )}
                      </View>

                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          paddingTop: 8,
                          borderTopWidth: 1,
                          borderTopColor: tc.border,
                        }}
                      >
                        <Text style={{ fontSize: fs(12), color: tc.textMuted }}>
                          {job.total_quotes_count > 0
                            ? t('dash_quotes_count', { count: job.total_quotes_count })
                            : t('dash_no_quotes')}
                        </Text>
                        <Text
                          style={{ fontSize: fs(13), fontWeight: '800', color: COLORS.primary }}
                        >
                          {t('dash_send_quote_now')}
                        </Text>
                      </View>
                    </Card>
                  </TouchableOpacity>
                ),
              )}
              {availableJobs && availableJobs.total_pages > 1 && (
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingVertical: 10,
                  }}
                >
                  <TouchableOpacity
                    disabled={dashPage <= 1}
                    onPress={() => setDashPage(p => Math.max(1, p - 1))}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: 10,
                      backgroundColor: dashPage <= 1 ? COLORS.gray[100] : COLORS.primaryLight,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: fs(13),
                        fontWeight: '700',
                        color: dashPage <= 1 ? COLORS.gray[400] : COLORS.primary,
                      }}
                    >
                      {lang === 'en' ? 'Previous' : 'Trang trước'}
                    </Text>
                  </TouchableOpacity>

                  <Text style={{ fontSize: fs(13), fontWeight: '600', color: tc.textMuted }}>
                    {lang === 'en'
                      ? `Page ${availableJobs.page} / ${availableJobs.total_pages}`
                      : `Trang ${availableJobs.page} / ${availableJobs.total_pages}`}
                  </Text>

                  <TouchableOpacity
                    disabled={dashPage >= availableJobs.total_pages}
                    onPress={() => setDashPage(p => p + 1)}
                    style={{
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      borderRadius: 10,
                      backgroundColor:
                        dashPage >= availableJobs.total_pages
                          ? COLORS.gray[100]
                          : COLORS.primaryLight,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: fs(13),
                        fontWeight: '700',
                        color:
                          dashPage >= availableJobs.total_pages ? COLORS.gray[400] : COLORS.primary,
                      }}
                    >
                      {lang === 'en' ? 'Next' : 'Trang sau'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}
        </View>
      </ScrollView>

      {/* ── MODAL BÁO ĐỘNG CỨU HỘ SOS KHẨN CẤP CHO THỢ ─────────────── */}
      <Modal visible={!!sosBroadcast} animationType="slide" transparent>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' }}>
          <View
            style={{
              backgroundColor: tc.surface,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              padding: 24,
              gap: 16,
              borderTopWidth: 4,
              borderTopColor: '#DC2626',
            }}
          >
            {/* Header Modal */}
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
                    width: 40,
                    height: 40,
                    borderRadius: 14,
                    backgroundColor: '#FEF2F2',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Flame size={24} color="#DC2626" />
                </View>
                <View>
                  <Text style={{ fontSize: fs(18), fontWeight: '900', color: '#DC2626' }}>
                    {t('dash_sos_modal_title')}
                  </Text>
                  <Text style={{ fontSize: fs(12), color: tc.textMuted, fontWeight: '600' }}>
                    {t('dash_sos_modal_sub')}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                onPress={() => setSosBroadcast(null)}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 14,
                  backgroundColor: tc.subtle,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={18} color={COLORS.gray[700]} />
              </TouchableOpacity>
            </View>

            {/* Chi tiết sự cố */}
            <Card
              style={{
                backgroundColor: '#FEF2F2',
                borderColor: '#FECACA',
                borderWidth: 1.5,
                padding: 14,
                gap: 8,
              }}
            >
              <Text style={{ fontSize: fs(16), fontWeight: '800', color: '#991B1B' }}>
                {sosBroadcast?.title}
              </Text>
              <Text style={{ fontSize: fs(13), color: '#B91C1C', lineHeight: Math.round(fs(18)) }}>
                {sosBroadcast?.description}
              </Text>
              <Separator my={2} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <MapPin size={16} color="#DC2626" />
                <Text
                  style={{ fontSize: fs(13), fontWeight: '700', color: tc.text, flex: 1 }}
                  numberOfLines={1}
                >
                  {sosBroadcast?.address}
                </Text>
              </View>
            </Card>

            {/* Quyền lợi thu nhập khẩn cấp */}
            <View
              style={{
                backgroundColor: '#ECFDF5',
                padding: 14,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: '#A7F3D0',
                gap: 4,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <Text style={{ fontSize: fs(13.5), color: '#065F46', fontWeight: '700' }}>
                  {t('dash_sos_modal_min_payout')}
                </Text>
                <Text style={{ fontSize: fs(18), fontWeight: '900', color: COLORS.success }}>
                  {formatCurrency(255000, lang)}₫
                </Text>
              </View>
              <Text style={{ fontSize: fs(11.5), color: '#047857' }}>
                {t('dash_sos_modal_breakdown')}
              </Text>
            </View>

            {/* Nút Nhận cứu hộ ngay */}
            <TouchableOpacity
              activeOpacity={0.88}
              disabled={acceptSos.isPending}
              onPress={handleAcceptSos}
              style={{
                backgroundColor: '#DC2626',
                borderRadius: 14,
                paddingVertical: 16,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'row',
                gap: 10,
                shadowColor: '#DC2626',
                shadowOffset: { width: 0, height: 6 },
                shadowOpacity: 0.45,
                shadowRadius: 12,
                elevation: 8,
              }}
            >
              <Check size={22} color="#FFFFFF" strokeWidth={3} />
              <Text
                style={{
                  color: '#FFFFFF',
                  fontSize: fs(17),
                  fontWeight: '900',
                  letterSpacing: 0.5,
                }}
              >
                {acceptSos.isPending ? t('dash_sos_modal_matching') : t('dash_sos_modal_accept')}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Linh vật Trợ lý Nhà Xanh AI cho Thợ ── */}
      <MascotAiCompanion role="helper" />
    </View>
  );
}
