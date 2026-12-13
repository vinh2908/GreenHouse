import { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  ChevronRight,
  MapPin,
  Clock,
  Navigation,
  Map,
  Users,
  Check,
  Search,
  ClipboardList,
  BookOpen,
  ShieldCheck,
  EyeOff,
  RotateCcw,
  AlertCircle,
} from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { formatTime, formatRelativeTime } from '@/utils/date-format';
import { formatCurrency } from '@/services/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useOfflineStore } from '@/stores/offline.store';
import { locationService } from '@/services/location.service';
import { FadeInView, JobStatusTimeline } from '@/components/common/motion';
import {
  useAvailableJobs,
  useHelperJobs,
  useHelperProfile,
  useTeamInvitations,
  useRespondTeamInvitation,
  useAcceptFixedPrice,
  useAcceptJob,
  useRegisterInterest,
  useUnregisterInterest,
  useSkippedJobs,
  useUnrejectJob,
} from '@/hooks/use-api';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from '@/hooks/use-i18n';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import {
  Button,
  Card,
  FilterChip,
  JobStatusBadge,
  Badge,
  COLORS,
  PALETTE,
  RADII,
  ICON_STROKE,
  TABULAR_NUMS,
  EmptyState,
  ErrorState,
  LoadingSpinner,
  useThemeColors,
} from '@/components/ui';
import { OfflineBanner } from '@/components/common/offline-banner';

export default function HelperJobsScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { t, tService, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const [tab, setTab] = useState(0);
  const tabBarScrollRef = useRef<ScrollView>(null);
  const tabLayouts = useRef<{ [key: number]: { x: number; width: number } }>({});
  const containerWidthRef = useRef<number>(360);

  const tabs = [
    { key: 'available', label: t('helper_jobs_tab_available') },
    { key: 'active', label: t('helper_jobs_tab_active') },
    { key: 'history', label: t('helper_jobs_tab_history') },
  ];

  const [availablePage, setAvailablePage] = useState(1);
  const [activePage, setActivePage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [accumulatedAvailable, setAccumulatedAvailable] = useState<any[]>([]);
  const [accumulatedActive, setAccumulatedActive] = useState<any[]>([]);
  const [accumulatedHistory, setAccumulatedHistory] = useState<any[]>([]);

  const handleSelectTab = (index: number) => {
    setTab(index);
    setAvailablePage(1);
    setActivePage(1);
    setHistoryPage(1);
    setAccumulatedAvailable([]);
    setAccumulatedActive([]);
    setAccumulatedHistory([]);
    const layout = tabLayouts.current[index];
    if (layout && containerWidthRef.current > 0) {
      const targetX = Math.max(0, layout.x - (containerWidthRef.current - layout.width) / 2);
      tabBarScrollRef.current?.scrollTo({ x: targetX, animated: true });
    } else {
      if (index === 0) {
        tabBarScrollRef.current?.scrollTo({ x: 0, animated: true });
      } else if (index === tabs.length - 1) {
        tabBarScrollRef.current?.scrollToEnd({ animated: true });
      }
    }
  };

  // ── Đơn nhóm: lời mời vào nhóm đang chờ (Roadmap Phase 1) ────────────────
  const { data: teamInvitations } = useTeamInvitations();
  const respondInvitation = useRespondTeamInvitation();
  // Feature 7/9: nhận việc trực tiếp (giá cam kết / đơn bảo hành)
  const acceptFixed = useAcceptFixedPrice();
  const acceptJob = useAcceptJob();
  const registerInterest = useRegisterInterest();
  const unregisterInterest = useUnregisterInterest();
  const isAuth = useAuthStore(s => s.isAuthenticated);
  const { data: helperProfile, isLoading: pLoading } = useHelperProfile();
  const kycStatus = helperProfile?.verification_status as string | undefined;
  const isVerified = kycStatus === 'approved';

  const [deviceCoords, setDeviceCoords] = useState<{ lat?: number; lng?: number } | null>(() => {
    const c = locationService.getCachedCoordinates();
    return c ? { lat: c.latitude, lng: c.longitude } : null;
  });

  useEffect(() => {
    let mounted = true;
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
    };
  }, []);

  // Lệnh 7: Xem và hoàn tác đơn đã bỏ qua
  const [showSkipped, setShowSkipped] = useState(false);
  const {
    data: skippedData,
    isLoading: skippedLoading,
    refetch: refetchSkipped,
  } = useSkippedJobs(1, Boolean(isAuth && isVerified !== false), deviceCoords);
  const unrejectJob = useUnrejectJob();

  const getJobServiceLabel = (job: any) => {
    if (job?.custom_service_name && String(job.custom_service_name).trim()) {
      return `${t('common_service')}: ${String(job.custom_service_name).trim()}`;
    }
    const svcName = tService(job?.service_id);
    if (svcName) return svcName;
    return t('common_service');
  };

  const {
    data: available,
    isLoading: aLoading,
    isError: aError,
    error: aErrorObj,
    isRefetching: aRefetching,
    refetch: ra,
    dataUpdatedAt: aUpdatedAt,
  } = useAvailableJobs(
    undefined,
    availablePage,
    Boolean(isAuth && isVerified !== false),
    deviceCoords,
  );
  const {
    data: active,
    isLoading: acLoading,
    isError: acError,
    error: acErrorObj,
    isRefetching: acRefetching,
    refetch: rac,
    dataUpdatedAt: acUpdatedAt,
  } = useHelperJobs(
    'confirmed,helper_on_the_way,helper_arrived,in_progress,pending_review,disputed',
    activePage,
    10,
  );
  const {
    data: history,
    isLoading: hLoading,
    isError: hError,
    error: hErrorObj,
    isRefetching: hRefetching,
    refetch: rh,
    dataUpdatedAt: hUpdatedAt,
  } = useHelperJobs('completed,cancelled,refunded', historyPage, 10);

  useRefreshOnFocus([ra, rac, rh, refetchSkipped], { enabled: isAuth });

  useEffect(() => {
    if (available?.jobs) {
      if (availablePage === 1) {
        setAccumulatedAvailable(available.jobs);
      } else {
        setAccumulatedAvailable(prev => {
          const ids = new Set(prev.map(j => j._id));
          return [...prev, ...available.jobs.filter((j: any) => !ids.has(j._id))];
        });
      }
    }
  }, [available, availablePage]);

  useEffect(() => {
    const items = Array.isArray(active) ? active : (active?.items ?? []);
    if (items.length > 0 || active) {
      if (activePage === 1) {
        setAccumulatedActive(items);
      } else {
        setAccumulatedActive(prev => {
          const ids = new Set(prev.map(j => j._id));
          return [...prev, ...items.filter((j: any) => !ids.has(j._id))];
        });
      }
    }
  }, [active, activePage]);

  useEffect(() => {
    const items = Array.isArray(history) ? history : (history?.items ?? []);
    if (items.length > 0 || history) {
      if (historyPage === 1) {
        setAccumulatedHistory(items);
      } else {
        setAccumulatedHistory(prev => {
          const ids = new Set(prev.map(j => j._id));
          return [...prev, ...items.filter((j: any) => !ids.has(j._id))];
        });
      }
    }
  }, [history, historyPage]);

  const datasets = [
    {
      data:
        availablePage === 1 && (aLoading || accumulatedAvailable.length === 0)
          ? available?.jobs
          : accumulatedAvailable,
      loading: aLoading,
      isError: aError,
      error: aErrorObj,
      refetching: aRefetching,
      refetch: () => {
        setAvailablePage(1);
        ra();
      },
    },
    {
      data:
        activePage === 1 && (acLoading || accumulatedActive.length === 0)
          ? Array.isArray(active)
            ? active
            : (active?.items ?? [])
          : accumulatedActive,
      loading: acLoading,
      isError: acError,
      error: acErrorObj,
      refetching: acRefetching,
      refetch: () => {
        setActivePage(1);
        rac();
      },
    },
    {
      data:
        historyPage === 1 && (hLoading || accumulatedHistory.length === 0)
          ? Array.isArray(history)
            ? history
            : (history?.items ?? [])
          : accumulatedHistory,
      loading: hLoading,
      isError: hError,
      error: hErrorObj,
      refetching: hRefetching,
      refetch: () => {
        setHistoryPage(1);
        rh();
      },
    },
  ];

  const insets = useSafeAreaInsets();
  const user = useAuthStore(s => s.user);
  const isAuthLoading = useAuthStore(s => s.isLoading);
  const isSwitchingRole = useAuthStore(s => s.isSwitchingRole);
  const rateLimited = useOfflineStore(s => s.rateLimited);
  const fromCache = useOfflineStore(s => s.fromCache);

  useEffect(() => {
    if (!isAuthLoading && !isSwitchingRole && user && user.active_role === 'customer') {
      router.replace('/(customer)/jobs');
    }
  }, [isAuthLoading, isSwitchingRole, user?.active_role, router]);

  if (isAuthLoading || (!isSwitchingRole && user && user.active_role === 'customer')) {
    return (
      <View style={{ flex: 1, backgroundColor: tc.background }}>
        <View
          style={{
            paddingHorizontal: 20,
            paddingTop: Math.max(insets.top + 8, 20),
            paddingBottom: 14,
            backgroundColor: tc.surface,
            borderBottomWidth: 1,
            borderBottomColor: tc.border,
          }}
        >
          <View
            style={{
              width: 140,
              height: 24,
              borderRadius: 8,
              backgroundColor: tc.border,
            }}
          />
          <View
            style={{
              width: 200,
              height: 14,
              borderRadius: 8,
              backgroundColor: tc.subtle,
              marginTop: 6,
            }}
          />
        </View>
        <View style={{ padding: 16, gap: 12 }}>
          {[1, 2, 3].map(i => (
            <View
              key={i}
              style={{
                height: 110,
                borderRadius: 14,
                backgroundColor: tc.border,
              }}
            />
          ))}
        </View>
      </View>
    );
  }

  const renderTabContent = (tabIndex: number) => {
    const ds = datasets[tabIndex];
    return (
      <ScrollView
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled={true}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
          const isCloseToBottom =
            nativeEvent.layoutMeasurement.height + nativeEvent.contentOffset.y >=
            nativeEvent.contentSize.height - 80;
          if (!isCloseToBottom) return;

          if (
            tabIndex === 0 &&
            !aLoading &&
            !aRefetching &&
            available &&
            availablePage < available.total_pages
          ) {
            setAvailablePage(p => p + 1);
          } else if (
            tabIndex === 1 &&
            !acLoading &&
            !acRefetching &&
            active &&
            activePage < active.total_pages
          ) {
            setActivePage(p => p + 1);
          } else if (
            tabIndex === 2 &&
            !hLoading &&
            !hRefetching &&
            history &&
            historyPage < history.total_pages
          ) {
            setHistoryPage(p => p + 1);
          }
        }}
        contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 110 }}
        refreshControl={
          <RefreshControl
            refreshing={ds.loading || ds.refetching}
            onRefresh={() => {
              ds.refetch();
              if (tabIndex === 0) refetchSkipped();
            }}
            colors={[COLORS.primary]}
            tintColor={COLORS.primary}
          />
        }
      >
        {tabIndex === 0 && isVerified && (
          <View style={{ marginBottom: 4 }}>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setShowSkipped(prev => !prev)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 14,
                paddingVertical: 11,
                backgroundColor: showSkipped ? PALETTE.errorBg : PALETTE.surface,
                borderRadius: RADII.md,
                borderWidth: 1,
                borderColor: showSkipped ? PALETTE.errorBorder : PALETTE.border,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <EyeOff size={16} color={showSkipped ? '#DC2626' : tc.textSecondary} />
                <Text
                  style={{
                    fontSize: fs(13),
                    fontWeight: '700',
                    color: showSkipped ? '#DC2626' : tc.text,
                  }}
                >
                  {lang === 'en' ? 'Skipped Jobs' : 'Đơn đã bỏ qua'} ({skippedData?.total ?? 0})
                </Text>
              </View>
              <Text style={{ fontSize: fs(12), color: COLORS.primary, fontWeight: '600' }}>
                {showSkipped
                  ? lang === 'en'
                    ? 'Hide'
                    : 'Thu gọn'
                  : lang === 'en'
                    ? 'Review & Restore'
                    : 'Xem lại'}
              </Text>
            </TouchableOpacity>

            {showSkipped && (
              <View style={{ marginTop: 8, gap: 8 }}>
                {skippedLoading ? (
                  <Card style={{ alignItems: 'center', paddingVertical: 16 }}>
                    <ActivityIndicator size="small" color={COLORS.primary} />
                  </Card>
                ) : !skippedData?.jobs || skippedData.jobs.length === 0 ? (
                  <Card style={{ alignItems: 'center', paddingVertical: 16 }}>
                    <Text style={{ fontSize: fs(13), color: tc.textMuted }}>
                      {lang === 'en'
                        ? 'No skipped jobs to restore.'
                        : 'Bạn chưa bỏ qua đơn hàng nào.'}
                    </Text>
                  </Card>
                ) : (
                  skippedData.jobs.map((job: any) => (
                    <Card
                      key={job._id}
                      style={{
                        padding: 12,
                        gap: 8,
                        borderLeftWidth: 3,
                        borderLeftColor: '#F87171',
                        backgroundColor: tc.surface,
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <Badge label={getJobServiceLabel(job)} size="sm" />
                        <JobStatusBadge status={job.status} role="helper" lang={lang} />
                      </View>
                      <Text
                        style={{ fontSize: fs(14), fontWeight: '700', color: tc.text }}
                        numberOfLines={2}
                      >
                        {job.title}
                      </Text>
                      <View
                        style={{
                          flexDirection: 'row',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginTop: 2,
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <MapPin size={12} color={COLORS.gray[500]} />
                          <Text style={{ fontSize: fs(12), color: tc.textSecondary }}>
                            {job.address?.district || job.address?.city || t('jobs_unspecified')}
                          </Text>
                          {job.distance_km != null ? (
                            <Text
                              style={{
                                fontSize: fs(12),
                                color: COLORS.primary,
                                fontWeight: '600',
                              }}
                            >
                              · {job.distance_km === 0 ? '< 100m' : `${job.distance_km} km`}
                            </Text>
                          ) : (
                            <Text
                              style={{
                                fontSize: fs(12),
                                color: tc.textMuted,
                                fontWeight: '500',
                              }}
                            >
                              · {lang === 'en' ? 'Location not specified' : 'Chưa xác định vị trí'}
                            </Text>
                          )}
                        </View>
                        <TouchableOpacity
                          activeOpacity={0.8}
                          disabled={unrejectJob.isPending}
                          onPress={() => unrejectJob.mutate(job._id)}
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 8,
                            backgroundColor: '#EFF6FF',
                            borderWidth: 1,
                            borderColor: '#BFDBFE',
                          }}
                        >
                          <RotateCcw size={12} color="#1D4ED8" />
                          <Text
                            style={{
                              fontSize: fs(11.5),
                              fontWeight: '700',
                              color: '#1D4ED8',
                            }}
                          >
                            {lang === 'en' ? 'Restore Job' : 'Hiện lại đơn này'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </Card>
                  ))
                )}
              </View>
            )}
          </View>
        )}
        {(rateLimited || fromCache || (ds.isError && ds.data && ds.data.length > 0)) && (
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
            }}
          >
            <ActivityIndicator size="small" color="#1D4ED8" />
            <Text style={{ fontSize: fs(12.5), fontWeight: '600', color: '#1D4ED8' }}>
              {lang === 'en' ? 'Updating latest jobs...' : 'Đang cập nhật dữ liệu mới nhất...'}
            </Text>
          </View>
        )}
        {tabIndex === 0 && (pLoading || (aLoading && !available)) ? (
          <Card style={{ alignItems: 'center', paddingVertical: 40, gap: 12 }}>
            <ActivityIndicator size="small" color={COLORS.primary} />
            <Text style={{ fontSize: fs(13), color: tc.textMuted }}>
              {lang === 'en'
                ? 'Checking status and loading new jobs...'
                : 'Đang kiểm tra trạng thái và tải đơn mới...'}
            </Text>
          </Card>
        ) : tabIndex === 0 && !pLoading && helperProfile && !isVerified ? (
          <Card style={{ alignItems: 'center', paddingVertical: 32, gap: 12 }}>
            <EmptyState
              icon={
                kycStatus === 'pending' ? (
                  <Clock size={36} color={COLORS.gray[400]} />
                ) : (
                  <ShieldCheck size={36} color={COLORS.gray[400]} />
                )
              }
              title={
                kycStatus === 'pending'
                  ? lang === 'en'
                    ? 'e-KYC profile pending approval'
                    : 'Hồ sơ e-KYC đang chờ duyệt'
                  : lang === 'en'
                    ? 'e-KYC verification required'
                    : 'Cần xác thực e-KYC để nhận việc'
              }
              subtitle={
                kycStatus === 'pending'
                  ? lang === 'en'
                    ? 'You will see new jobs once your profile is approved (usually within 24h).'
                    : 'Bạn sẽ thấy đơn mới ngay khi hồ sơ được duyệt (thường trong 24h).'
                  : kycStatus === 'rejected'
                    ? lang === 'en'
                      ? `Profile rejected${helperProfile?.rejection_reason ? ': ' + helperProfile.rejection_reason : ''}. Please resubmit.`
                      : `Hồ sơ bị từ chối${helperProfile?.rejection_reason ? ': ' + helperProfile.rejection_reason : ''}. Vui lòng nộp lại.`
                    : lang === 'en'
                      ? 'Only verified helpers can view and apply for jobs.'
                      : 'Chỉ thợ đã xác thực danh tính mới được xem đơn và đăng ký nhận việc.'
              }
            />
            {kycStatus !== 'pending' && (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => router.push('/kyc')}
                style={{
                  backgroundColor: COLORS.primary,
                  paddingHorizontal: 20,
                  paddingVertical: 10,
                  borderRadius: 14,
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>{t('jobs_verify_now')}</Text>
              </TouchableOpacity>
            )}
          </Card>
        ) : ds.isError && (!ds.data || ds.data.length === 0) ? (
          (() => {
            const errObj = (ds as any).error;
            const is401 =
              errObj?.response?.status === 401 ||
              errObj?.status === 401 ||
              errObj?.name === 'SessionExpiredError' ||
              errObj?.isSessionExpired;
            if (is401) {
              return (
                <Card style={{ alignItems: 'center', paddingVertical: 20 }}>
                  <EmptyState
                    icon={<AlertCircle size={36} color={COLORS.gray[400]} />}
                    title={lang === 'en' ? 'Session expired' : 'Phiên đăng nhập đã hết hạn'}
                    subtitle={
                      lang === 'en'
                        ? 'Your session has expired. Please log in again to view your jobs.'
                        : 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để xem danh sách công việc.'
                    }
                    action={lang === 'en' ? 'Log in again' : 'Đăng nhập lại'}
                    onAction={() => router.push('/(auth)/login')}
                  />
                </Card>
              );
            }
            return (
              <Card style={{ alignItems: 'center', paddingVertical: 20 }}>
                <ErrorState
                  title={
                    lang === 'en' ? 'Unable to load jobs' : 'Không thể tải danh sách công việc'
                  }
                  subtitle={
                    lang === 'en'
                      ? 'Connection to server failed. Please check your network and retry.'
                      : 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng và thử lại.'
                  }
                  onRetry={() => ds.refetch()}
                />
              </Card>
            );
          })()
        ) : ds.loading && (!ds.data || ds.data.length === 0) ? (
          <LoadingSpinner />
        ) : !ds.loading && (!ds.data || ds.data.length === 0) ? (
          <Card style={{ alignItems: 'center', paddingVertical: 40 }}>
            <EmptyState
              icon={
                tabIndex === 0 ? (
                  available?.empty_reason === 'outside_working_hours' ? (
                    <Clock size={36} color={COLORS.gray[400]} />
                  ) : (
                    <Search size={36} color={COLORS.gray[400]} />
                  )
                ) : tabIndex === 1 ? (
                  <ClipboardList size={36} color={COLORS.gray[400]} />
                ) : (
                  <BookOpen size={36} color={COLORS.gray[400]} />
                )
              }
              title={
                tabIndex === 0
                  ? available?.empty_reason === 'outside_working_hours'
                    ? t('jobs_outside_hours_title')
                    : t('helper_jobs_empty_available')
                  : tabIndex === 1
                    ? t('helper_jobs_empty_active')
                    : t('helper_jobs_empty_history')
              }
              subtitle={
                tabIndex === 0
                  ? available?.empty_reason === 'outside_working_hours'
                    ? t('jobs_outside_hours_sub')
                    : t('helper_jobs_empty_available_sub')
                  : tabIndex === 1
                    ? t('helper_jobs_empty_active_sub')
                    : t('helper_jobs_empty_history_sub')
              }
            />
          </Card>
        ) : (
          (ds.data ?? []).map(
            (
              job: {
                _id: string;
                title: string;
                status: string;
                service_id: { name: string } | null;
                address: { district: string; city: string };
                total_quotes_count: number;
                created_at: string;
                preferred_time_start?: string;
                distance_km?: number;
                estimated_minutes?: number;
                estimated_travel_minutes?: number;
                routing_error?: boolean;
                recurring_plan_id?: string;
                is_recurring?: boolean;
                is_private_offer?: boolean;
                is_fixed_price?: boolean;
                fixed_price?: number;
                is_warranty?: boolean;
                is_sos?: boolean;
              },
              idx: number,
            ) => (
              <FadeInView key={job._id} delay={Math.min(idx, 6) * 40} distance={8}>
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() =>
                    router.push({ pathname: '/helper-job-detail/[id]', params: { id: job._id } })
                  }
                >
                  <Card style={{ gap: 10, padding: 16 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          fontWeight: '800',
                          fontSize: fs(15),
                          color: PALETTE.ink,
                          flex: 1,
                          minWidth: 0,
                          lineHeight: Math.round(fs(21)),
                        }}
                        numberOfLines={2}
                      >
                        {job.title}
                      </Text>
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          flexShrink: 0,
                        }}
                      >
                        {/* B109: badge SOS đỏ cho đơn SOS */}
                        {job.is_sos ? <Badge tone="error" size="sm" label="SOS" /> : null}
                        <JobStatusBadge status={job.status} role="helper" lang={lang} />
                      </View>
                    </View>
                    <View
                      style={{
                        flexDirection: 'row',
                        gap: 8,
                        alignItems: 'center',
                        flexWrap: 'wrap',
                      }}
                    >
                      <Badge tone="neutral" label={getJobServiceLabel(job)} size="sm" />
                      {!job.is_fixed_price &&
                        !job.is_warranty &&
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
                      {!job.is_fixed_price &&
                        !job.is_warranty &&
                        (job as any).helper_price_preview?.total_price > 0 && (
                          <Badge
                            label={`${formatCurrency((job as any).helper_price_preview.total_price, lang)}₫`}
                            size="sm"
                            color="#ECFDF5"
                            textColor="#065F46"
                          />
                        )}
                      {job.is_private_offer ? (
                        <Badge
                          label={t('jobs_badge_private_for_you')}
                          size="sm"
                          color="#FDF2F8"
                          textColor="#9D174D"
                        />
                      ) : null}
                      {job.is_recurring || job.recurring_plan_id ? (
                        <Badge
                          label={t('jobs_badge_recurring')}
                          size="sm"
                          color="#EFF6FF"
                          textColor="#1D4ED8"
                        />
                      ) : null}
                      {job.is_fixed_price ? (
                        <Badge
                          label={t('jobs_badge_fixed_price', {
                            price: formatCurrency(job.fixed_price ?? 0, lang),
                          })}
                          size="sm"
                          color="#ECFDF5"
                          textColor="#065F46"
                        />
                      ) : null}
                      {job.is_warranty ? (
                        <Badge
                          label={t('jobs_badge_warranty')}
                          size="sm"
                          color="#FFFBEB"
                          textColor="#92400E"
                        />
                      ) : null}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                        <MapPin size={13} color={COLORS.gray[500]} />
                        <Text
                          style={{ fontSize: fs(12), color: tc.textSecondary, fontWeight: '500' }}
                        >
                          {job.address?.district || job.address?.city || t('jobs_unspecified')}
                        </Text>
                      </View>
                      {job.distance_km != null ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                          <Navigation size={13} color={PALETTE.brandDeep} />
                          <Text
                            style={{
                              fontSize: fs(12.5),
                              color: PALETTE.brandDeep,
                              fontWeight: '700',
                            }}
                          >
                            {`${job.distance_km === 0 ? '< 100m' : `${job.distance_km} km`}${
                              (job.estimated_minutes ?? (job as any).estimated_travel_minutes)
                                ? ` · ${job.estimated_minutes ?? (job as any).estimated_travel_minutes} ${t('jobs_minutes_unit')}`
                                : ''
                            }`}
                          </Text>
                        </View>
                      ) : (job as any).routing_error ? (
                        <TouchableOpacity
                          onPress={() => ra()}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}
                        >
                          <AlertCircle size={13} color={COLORS.error || '#ef4444'} />
                          <Text
                            style={{
                              fontSize: fs(12),
                              color: COLORS.error || '#ef4444',
                              fontWeight: '600',
                              textDecorationLine: 'underline',
                            }}
                          >
                            {lang === 'en'
                              ? 'Route error · Tap to retry'
                              : 'Lỗi tuyến đường · Thử lại'}
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                          <Navigation size={13} color={PALETTE.inkMuted} />
                          <Text style={{ fontSize: fs(12.5), color: PALETTE.inkSecondary }}>
                            {lang === 'en' ? 'Location not specified' : 'Chưa xác định vị trí'}
                          </Text>
                        </View>
                      )}
                      {job.preferred_time_start && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                          <Clock size={13} color={PALETTE.inkMuted} />
                          <Text
                            style={{
                              fontSize: fs(12.5),
                              color: PALETTE.inkSecondary,
                              ...TABULAR_NUMS,
                            }}
                          >
                            {job.preferred_time_start}
                          </Text>
                        </View>
                      )}
                    </View>
                    {tabIndex !== 0 && <JobStatusTimeline status={job.status} lang={lang} />}
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 8,
                        paddingTop: 10,
                        borderTopWidth: 1,
                        borderTopColor: tc.border,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: fs(12.5),
                          color: PALETTE.inkSecondary,
                          fontWeight: '500',
                          flexShrink: 1,
                          minWidth: 0,
                        }}
                      >
                        {formatRelativeTime(job.created_at, lang)}
                      </Text>
                      {tabIndex === 0 && (job.is_fixed_price || job.is_warranty) ? (
                        <TouchableOpacity
                          activeOpacity={0.85}
                          disabled={acceptFixed.isPending}
                          onPress={() =>
                            acceptFixed.mutate(job._id, {
                              onSuccess: () =>
                                router.push({
                                  pathname: '/helper-job-detail/[id]',
                                  params: { id: job._id },
                                }),
                              onError: (err: any) => {
                                const msg =
                                  err?.response?.data?.message ||
                                  (lang === 'en'
                                    ? 'Failed to accept job. Try again later.'
                                    : 'Nhận việc thất bại. Thử lại sau.');
                                Toast.show({ type: 'error', text1: msg });
                              },
                            })
                          }
                          style={{
                            backgroundColor: COLORS.primary,
                            paddingHorizontal: 14,
                            paddingVertical: 8,
                            borderRadius: 8,
                          }}
                        >
                          <Text style={{ fontSize: fs(13), fontWeight: '800', color: '#fff' }}>
                            {job.is_warranty
                              ? lang === 'en'
                                ? 'Accept warranty job'
                                : 'Nhận việc bảo hành'
                              : lang === 'en'
                                ? `Accept now • ${formatCurrency(job.fixed_price ?? 0, 'en')}₫`
                                : `Nhận việc ngay • ${formatCurrency(job.fixed_price ?? 0, 'vi')}₫`}
                          </Text>
                        </TouchableOpacity>
                      ) : tabIndex === 0 && (job as any).has_registered_interest ? (
                        <TouchableOpacity
                          activeOpacity={0.85}
                          disabled={unregisterInterest.isPending}
                          onPress={() =>
                            unregisterInterest.mutate(job._id, {
                              onSuccess: () => {
                                Toast.show({
                                  type: 'info',
                                  text1:
                                    lang === 'en'
                                      ? 'Registration cancelled'
                                      : 'Đã hủy đăng ký nhận việc',
                                });
                              },
                              onError: (err: any) => {
                                const msg =
                                  err?.response?.data?.message ||
                                  (lang === 'en'
                                    ? 'Could not cancel registration.'
                                    : 'Không thể hủy đăng ký lúc này.');
                                Toast.show({ type: 'error', text1: msg });
                              },
                            })
                          }
                          style={{
                            backgroundColor: '#ECFDF5',
                            borderColor: '#10B981',
                            borderWidth: 1,
                            paddingHorizontal: 12,
                            paddingVertical: 7,
                            borderRadius: 8,
                          }}
                        >
                          <Text style={{ fontSize: fs(12), fontWeight: '700', color: '#065F46' }}>
                            {lang === 'en'
                              ? 'Registered — matching soon...'
                              : 'Đã đăng ký — đang chờ ghép...'}
                          </Text>
                        </TouchableOpacity>
                      ) : tabIndex === 0 && (job as any).has_accepted ? (
                        <View
                          style={{
                            backgroundColor: '#ECFDF5',
                            borderColor: '#A7F3D0',
                            borderWidth: 1,
                            paddingHorizontal: 10,
                            paddingVertical: 5,
                            borderRadius: 8,
                          }}
                        >
                          <Text style={{ fontSize: fs(12), fontWeight: '700', color: '#065F46' }}>
                            {lang === 'en' ? 'Accepted · Waiting' : 'Đã nhận · Chờ khách chọn'}
                          </Text>
                        </View>
                      ) : tabIndex === 0 && (job as any).matching_mode !== 'legacy_top3' ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <TouchableOpacity
                            activeOpacity={0.85}
                            disabled={registerInterest.isPending}
                            onPress={() =>
                              registerInterest.mutate(job._id, {
                                onSuccess: () => {
                                  Toast.show({
                                    type: 'success',
                                    text1:
                                      lang === 'en'
                                        ? 'Registered — matching soon...'
                                        : 'Đã đăng ký — đang chờ ghép...',
                                  });
                                },
                                onError: (err: any) => {
                                  const msg =
                                    err?.response?.data?.message ||
                                    (lang === 'en'
                                      ? 'Could not register for this job.'
                                      : 'Không thể đăng ký nhận việc lúc này.');
                                  Toast.show({ type: 'error', text1: msg });
                                  if (err?.response?.status === 409) {
                                    qc.invalidateQueries({ queryKey: ['jobs', 'available'] });
                                    void ra();
                                  }
                                },
                              })
                            }
                            style={{
                              backgroundColor: COLORS.primary,
                              paddingHorizontal: 14,
                              paddingVertical: 8,
                              borderRadius: 8,
                            }}
                          >
                            <Text style={{ fontSize: fs(13), fontWeight: '800', color: '#fff' }}>
                              {lang === 'en' ? 'Accept job' : 'Nhận việc'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ) : tabIndex === 0 ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <TouchableOpacity
                            activeOpacity={0.85}
                            disabled={acceptJob.isPending}
                            onPress={() =>
                              acceptJob.mutate(job._id, {
                                onSuccess: () => {
                                  Toast.show({
                                    type: 'success',
                                    text1:
                                      lang === 'en'
                                        ? 'Accepted job — waiting for customer selection'
                                        : 'Đã nhận đơn — chờ khách chọn',
                                  });
                                },
                                onError: (err: any) => {
                                  const msg =
                                    err?.response?.data?.message ||
                                    (lang === 'en'
                                      ? 'Could not accept this job.'
                                      : 'Không thể nhận đơn lúc này.');
                                  Toast.show({ type: 'error', text1: msg });
                                },
                              })
                            }
                            style={{
                              backgroundColor: COLORS.primary,
                              paddingHorizontal: 14,
                              paddingVertical: 8,
                              borderRadius: 8,
                            }}
                          >
                            <Text style={{ fontSize: fs(13), fontWeight: '800', color: '#fff' }}>
                              {lang === 'en' ? 'Accept job' : 'Nhận đơn'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 2,
                            flexShrink: 0,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: fs(13),
                              fontWeight: '800',
                              color: PALETTE.brandDeep,
                            }}
                          >
                            {t('helper_jobs_view_detail')}
                          </Text>
                          <ChevronRight size={14} color={PALETTE.brandDeep} />
                        </View>
                      )}
                    </View>
                  </Card>
                </TouchableOpacity>
              </FadeInView>
            ),
          )
        )}

        {tabIndex === 0 && available && availablePage < available.total_pages && (
          <View style={{ alignItems: 'center', marginVertical: 14 }}>
            {aRefetching ? (
              <ActivityIndicator size="small" color={PALETTE.brand} />
            ) : (
              <Button
                variant="outline"
                size="sm"
                fullWidth={false}
                onPress={() => setAvailablePage(p => p + 1)}
                title={lang === 'en' ? 'Load more jobs...' : 'Tải thêm việc làm...'}
              />
            )}
          </View>
        )}

        {tabIndex === 1 && active && activePage < active.total_pages && (
          <View style={{ alignItems: 'center', marginVertical: 14 }}>
            {acRefetching ? (
              <ActivityIndicator size="small" color={PALETTE.brand} />
            ) : (
              <Button
                variant="outline"
                size="sm"
                fullWidth={false}
                onPress={() => setActivePage(p => p + 1)}
                title={lang === 'en' ? 'Load more...' : 'Tải thêm đơn...'}
              />
            )}
          </View>
        )}

        {tabIndex === 2 && history && historyPage < history.total_pages && (
          <View style={{ alignItems: 'center', marginVertical: 14 }}>
            {hRefetching ? (
              <ActivityIndicator size="small" color={PALETTE.brand} />
            ) : (
              <Button
                variant="outline"
                size="sm"
                fullWidth={false}
                onPress={() => setHistoryPage(p => p + 1)}
                title={lang === 'en' ? 'Load more...' : 'Tải thêm lịch sử...'}
              />
            )}
          </View>
        )}
      </ScrollView>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <OfflineBanner />
      {/* Header */}
      <View
        style={{
          backgroundColor: PALETTE.surface,
          borderBottomWidth: 1,
          borderBottomColor: PALETTE.border,
          paddingHorizontal: 16,
          paddingTop: Math.max(insets.top + 8, 20),
          paddingBottom: 14,
        }}
      >
        <Text style={{ fontSize: fs(20), fontWeight: '800', color: PALETTE.ink }}>
          {t('helper_jobs_title')}
        </Text>
        <Text
          style={{
            fontSize: fs(13),
            color: PALETTE.inkSecondary,
            fontWeight: '600',
            marginTop: 4,
            ...TABULAR_NUMS,
          }}
        >
          {`${t('helper_jobs_subtitle')} • ${lang === 'en' ? 'Updated at' : 'Cập nhật lúc'} ${formatTime(Math.max(aUpdatedAt || 0, acUpdatedAt || 0, hUpdatedAt || 0) || Date.now())}`}
        </Text>
        {/* Bản đồ nhu cầu (Feature 15) */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/demand-map')}
          style={{
            marginTop: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            backgroundColor: PALETTE.brandTint,
            borderWidth: 1,
            borderColor: PALETTE.brandBorder,
            borderRadius: RADII.lg,
            paddingHorizontal: 12,
            paddingVertical: 10,
          }}
        >
          <View
            style={{
              width: 38,
              height: 38,
              borderRadius: RADII.md,
              backgroundColor: PALETTE.surface,
              borderWidth: 1,
              borderColor: PALETTE.brandBorder,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Map size={18} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontWeight: '800', fontSize: fs(13.5), color: PALETTE.brandDeep }}>
              {t('helper_jobs_demand_map')}
            </Text>
            <Text style={{ fontSize: fs(12), color: PALETTE.inkSecondary, marginTop: 1 }}>
              {t('helper_jobs_demand_map_sub')}
            </Text>
          </View>
          <ChevronRight size={18} color={PALETTE.brand} strokeWidth={2} />
        </TouchableOpacity>
      </View>

      {/* ── Lời mời vào nhóm (Đơn nhóm) ─────────────────────────────────── */}
      {(teamInvitations ?? []).length > 0 && (
        <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Users size={16} color={PALETTE.ink} strokeWidth={ICON_STROKE} />
            <Text style={{ fontWeight: '800', fontSize: fs(14.5), color: PALETTE.ink }}>
              {lang === 'en' ? 'Team Invitations' : 'Lời mời vào nhóm'} ({teamInvitations!.length})
            </Text>
          </View>
          {teamInvitations!.map(inv => (
            <Card key={inv.job_id} style={{ gap: 8 }}>
              <Text style={{ fontWeight: '800', fontSize: fs(14), color: PALETTE.ink }}>
                {inv.title}
              </Text>
              <Text
                style={{
                  fontSize: fs(12.5),
                  color: PALETTE.inkSecondary,
                  lineHeight: Math.round(fs(18)),
                }}
              >
                {inv.address_text ? `${inv.address_text}\n` : ''}
                {lang === 'en'
                  ? `You will receive ${inv.split_percent}% of job pay (after platform fee) when completed with team of ${inv.helpers_needed} helpers.`
                  : `Bạn sẽ nhận ${inv.split_percent}% tiền công của đơn (sau phí sàn) khi hoàn thành cùng nhóm ${inv.helpers_needed} thợ.`}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button
                  title={lang === 'en' ? 'Accept' : 'Nhận lời'}
                  size="sm"
                  loading={respondInvitation.isPending}
                  onPress={() => respondInvitation.mutate({ jobId: inv.job_id, action: 'accept' })}
                  icon={<Check size={14} color="#fff" />}
                />
                <Button
                  title={lang === 'en' ? 'Decline' : 'Từ chối'}
                  size="sm"
                  variant="outline"
                  onPress={() => respondInvitation.mutate({ jobId: inv.job_id, action: 'decline' })}
                />
                <Button
                  title={lang === 'en' ? 'View Job' : 'Xem đơn'}
                  size="sm"
                  variant="ghost"
                  onPress={() =>
                    router.push({
                      pathname: '/helper-job-detail/[id]',
                      params: { id: inv.job_id },
                    })
                  }
                />
              </View>
            </Card>
          ))}
        </View>
      )}

      {/* Tabs */}
      <View
        style={{
          backgroundColor: PALETTE.surface,
          borderBottomWidth: 1,
          borderBottomColor: PALETTE.border,
        }}
      >
        <ScrollView
          ref={tabBarScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled={true}
          directionalLockEnabled={true}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          onLayout={e => {
            containerWidthRef.current = e.nativeEvent.layout.width;
          }}
          contentContainerStyle={{
            flexDirection: 'row',
            paddingHorizontal: 16,
            paddingVertical: 10,
            gap: 8,
          }}
        >
          {tabs.map((tItem, i) => (
            <View
              key={i}
              onLayout={e => {
                tabLayouts.current[i] = e.nativeEvent.layout;
              }}
            >
              <FilterChip
                label={tItem.label}
                active={tab === i}
                onPress={() => handleSelectTab(i)}
              />
            </View>
          ))}
        </ScrollView>
      </View>

      {/* Tab Content */}
      <View style={{ flex: 1 }}>{renderTabContent(tab)}</View>
    </View>
  );
}
