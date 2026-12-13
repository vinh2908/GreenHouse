import { useState, useEffect } from 'react';
import { formatDate, formatTime, formatRelativeTime } from '@/utils/date-format';
import Toast from 'react-native-toast-message';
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
import { ChevronRight, Plus, Clock, MapPin, ClipboardList } from 'lucide-react-native';
import dayjs from 'dayjs';
import { useAuthStore } from '@/stores/auth.store';
import { useOfflineStore } from '@/stores/offline.store';
import { useMyJobs, useMyProfile, useRebroadcastJob } from '@/hooks/use-api';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';
import { useTranslation } from '@/hooks/use-i18n';
import { OverdueJobBanner } from '@/components/common/overdue-job-banner';
import { FadeInView, JobStatusTimeline } from '@/components/common/motion';
import { isOverdueUnassigned } from '@/utils/job-overdue';
import {
  Card,
  JobStatusBadge,
  EmptyState,
  ErrorState,
  FilterChip,
  LoadingSpinner,
  Button,
  COLORS,
  PALETTE,
  RADII,
  ICON_STROKE,
  TABULAR_NUMS,
  Badge,
  useThemeColors,
} from '@/components/ui';

const TABS = [
  { key: undefined, labelKey: 'jobs_tab_all' },
  { key: 'open,receiving_quotes,quote_selected', labelKey: 'jobs_tab_waiting' },
  { key: 'confirmed,helper_on_the_way,helper_arrived,in_progress', labelKey: 'jobs_tab_working' },
  { key: 'pending_review,disputed', labelKey: 'jobs_tab_review' },
  { key: 'completed,refunded', labelKey: 'jobs_tab_done' },
  { key: 'expired', labelKey: 'jobs_tab_expired' },
  { key: 'cancelled', labelKey: 'jobs_tab_cancelled' },
];

export default function CustomerJobsScreen() {
  const router = useRouter();
  const { t, tService, fs, lang } = useTranslation();
  const tc = useThemeColors();
  const [activeTab, setActiveTab] = useState(0);
  const user = useAuthStore(s => s.user);
  const isAuth = useAuthStore(s => s.isAuthenticated);
  const isAuthLoading = useAuthStore(s => s.isLoading);
  const isSwitchingRole = useAuthStore(s => s.isSwitchingRole);
  const isHelper = user?.active_role === 'helper';
  const [page, setPage] = useState(1);
  const [accumulatedJobs, setAccumulatedJobs] = useState<any[]>([]);
  // R7 item 3: nút gửi lại trên banner quá giờ (theo dõi đúng đơn đang gửi).
  const rebroadcastJob = useRebroadcastJob();
  const [rebroadcastingId, setRebroadcastingId] = useState<string | null>(null);

  const handleRebroadcast = async (jobId: string) => {
    if (rebroadcastJob.isPending) return;
    setRebroadcastingId(jobId);
    try {
      await rebroadcastJob.mutateAsync(jobId);
      Toast.show({ type: 'success', text1: t('overdue_rebroadcast_sent') });
    } catch (err: any) {
      const msg = err?.response?.data?.message;
      Toast.show({
        type: 'error',
        text1: typeof msg === 'string' && msg ? msg : t('overdue_rebroadcast_cooldown'),
      });
    } finally {
      setRebroadcastingId(null);
    }
  };

  const {
    data: jobs,
    isLoading,
    isError,
    isRefetching,
    refetch,
    dataUpdatedAt,
  } = useMyJobs(TABS[activeTab].key, page, 10);

  useRefreshOnFocus([refetch], { enabled: isAuth });
  const totalPages = jobs?.total_pages ?? 1;

  useEffect(() => {
    if (jobs) {
      const items = Array.isArray(jobs) ? jobs : (jobs?.items ?? []);
      if (page === 1) {
        setAccumulatedJobs(items);
      } else {
        setAccumulatedJobs(prev => {
          const ids = new Set(prev.map(j => j._id));
          return [...prev, ...items.filter((j: any) => !ids.has(j._id))];
        });
      }
    }
  }, [jobs, page]);

  const jobList: any[] =
    page === 1 && (isLoading || accumulatedJobs.length === 0)
      ? Array.isArray(jobs)
        ? jobs
        : (jobs?.items ?? [])
      : accumulatedJobs;
  const rateLimited = useOfflineStore(s => s.rateLimited);
  const fromCache = useOfflineStore(s => s.fromCache);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!isAuthLoading && !isSwitchingRole && isHelper) {
      router.replace('/(helper)/jobs');
    }
  }, [isAuthLoading, isSwitchingRole, isHelper, router]);

  if (isAuthLoading || (!isSwitchingRole && isHelper)) {
    return (
      <View style={{ flex: 1, backgroundColor: tc.background }}>
        {/* Header skeleton */}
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

        {/* Tab bar skeleton */}
        <View
          style={{
            flexDirection: 'row',
            paddingHorizontal: 16,
            paddingVertical: 12,
            gap: 10,
            backgroundColor: tc.surface,
            borderBottomWidth: 1,
            borderBottomColor: tc.border,
          }}
        >
          {[80, 100, 90, 80].map((w, i) => (
            <View
              key={i}
              style={{
                width: w,
                height: 32,
                borderRadius: 14,
                backgroundColor: tc.subtle,
              }}
            />
          ))}
        </View>

        {/* Content skeleton cards */}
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

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      {/* Header */}
      <View
        style={{
          paddingHorizontal: 16,
          paddingTop: Math.max(insets.top + 8, 20),
          paddingBottom: 12,
          backgroundColor: PALETTE.surface,
          borderBottomWidth: 1,
          borderBottomColor: PALETTE.border,
          gap: 4,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <Text style={{ fontSize: fs(20), fontWeight: '800', color: PALETTE.ink, flex: 1 }}>
            {t('jobs_title')}
          </Text>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => router.push('/(customer)/booking')}
            style={{
              backgroundColor: PALETTE.brand,
              minHeight: 36,
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: RADII.pill,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <Plus size={16} color="#fff" strokeWidth={2.5} />
            <Text style={{ color: '#fff', fontSize: fs(12.5), fontWeight: '700' }}>
              {t('tab_booking')}
            </Text>
          </TouchableOpacity>
        </View>
        <Text style={{ fontSize: fs(12.5), color: PALETTE.inkMuted }} numberOfLines={2}>
          {t('jobs_subtitle')}{' '}
          {dataUpdatedAt
            ? `• ${lang === 'en' ? 'Updated at ' : 'Cập nhật lúc '}${formatTime(dayjs(dataUpdatedAt))}`
            : ''}
        </Text>
      </View>

      {/* Tabs Pill Bar */}
      <View
        style={{
          backgroundColor: PALETTE.surface,
          borderBottomWidth: 1,
          borderBottomColor: PALETTE.border,
        }}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 10, gap: 8 }}
        >
          {TABS.map((tab, i) => (
            <FilterChip
              key={i}
              label={t(tab.labelKey)}
              active={activeTab === i}
              onPress={() => {
                setActiveTab(i);
                setPage(1);
                setAccumulatedJobs([]);
              }}
            />
          ))}
        </ScrollView>
      </View>

      {/* Job Cards List */}
      <ScrollView
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
          const isCloseToBottom =
            nativeEvent.layoutMeasurement.height + nativeEvent.contentOffset.y >=
            nativeEvent.contentSize.height - 80;
          if (isCloseToBottom && !isLoading && !isRefetching && page < totalPages) {
            setPage(p => p + 1);
          }
        }}
        contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 110 }}
        refreshControl={
          <RefreshControl
            refreshing={isLoading || isRefetching}
            onRefresh={() => {
              setPage(1);
              refetch();
            }}
            colors={[PALETTE.brand]}
            tintColor={PALETTE.brand}
          />
        }
      >
        {(rateLimited || fromCache || (isError && jobList && jobList.length > 0)) && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: PALETTE.infoBg,
              borderColor: PALETTE.infoBorder,
              borderWidth: 1,
              borderRadius: RADII.sm,
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <ActivityIndicator size="small" color={PALETTE.info} />
            <Text style={{ fontSize: fs(12.5), fontWeight: '600', color: PALETTE.infoText }}>
              {lang === 'en' ? 'Updating latest orders...' : 'Đang cập nhật dữ liệu mới nhất...'}
            </Text>
          </View>
        )}
        {isError && isAuth && (!jobList || jobList.length === 0) ? (
          <Card style={{ alignItems: 'center', paddingVertical: 20 }}>
            <ErrorState
              title={lang === 'en' ? 'Unable to load orders' : 'Không thể tải danh sách đơn'}
              subtitle={
                lang === 'en'
                  ? 'Failed to fetch your orders. Please check your network and retry.'
                  : 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng và thử lại.'
              }
              onRetry={() => refetch()}
            />
          </Card>
        ) : isLoading && (!jobList || jobList.length === 0) ? (
          <LoadingSpinner />
        ) : !isLoading && (!jobList || jobList.length === 0) ? (
          <Card style={{ alignItems: 'center', paddingVertical: 28 }}>
            <EmptyState
              icon={<ClipboardList size={30} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />}
              title={t('jobs_empty_title')}
              subtitle={
                activeTab === 0
                  ? t('jobs_empty_sub_all')
                  : `${t('jobs_empty_title')} — "${t(TABS[activeTab].labelKey)}".`
              }
              action={t('jobs_empty_action')}
              onAction={() => router.push('/(customer)/booking')}
            />
          </Card>
        ) : (
          jobList.map(
            (
              job: {
                _id: string;
                title: string;
                status: string;
                service_id: { name: string } | null;
                address: { district: string; city: string };
                total_quotes_count: number;
                created_at: string;
                helper_id?: { full_name: string } | null;
                recurring_plan_id?: string;
                private_offer_helper_id?: string;
                is_warranty?: boolean;
                is_sos?: boolean;
                preferred_date?: string;
                preferred_time_start?: string;
              },
              idx: number,
            ) => (
              <FadeInView
                key={job._id}
                delay={Math.min(idx, 6) * 40}
                distance={8}
                style={{ gap: 10 }}
              >
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() =>
                    router.push({ pathname: '/job-detail/[id]', params: { id: job._id } })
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
                          fontSize: fs(15.5),
                          color: PALETTE.ink,
                          flex: 1,
                          lineHeight: Math.round(fs(21)),
                        }}
                        numberOfLines={2}
                      >
                        {job.title}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        {/* B109: badge SOS đỏ cho đơn SOS */}
                        {job.is_sos ? <Badge tone="error" size="sm" label="SOS" /> : null}
                        <JobStatusBadge status={job.status} />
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
                      <Badge
                        tone="neutral"
                        label={tService(job.service_id) || t('jobs_service_fallback')}
                        size="sm"
                      />
                      {job.recurring_plan_id ? (
                        <Badge label={t('jobs_badge_recurring')} size="sm" tone="info" />
                      ) : null}
                      {job.private_offer_helper_id ? (
                        <Badge
                          label={t('jobs_badge_private')}
                          size="sm"
                          color="#FDF2F8"
                          textColor="#9D174D"
                          borderColor="#FBCFE8"
                        />
                      ) : null}
                      {job.is_warranty ? (
                        <Badge label={t('jobs_badge_warranty')} size="sm" tone="warning" />
                      ) : null}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <MapPin size={13} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
                        <Text
                          style={{
                            fontSize: fs(12.5),
                            color: PALETTE.inkSecondary,
                            fontWeight: '500',
                          }}
                        >
                          {job.address?.district || job.address?.city || t('jobs_unspecified')}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Clock size={13} color={PALETTE.inkSubtle} strokeWidth={ICON_STROKE} />
                        <Text style={{ fontSize: fs(12), color: PALETTE.inkMuted }}>
                          {formatRelativeTime(job.created_at, lang)}
                        </Text>
                      </View>
                    </View>

                    <JobStatusTimeline status={job.status} lang={lang} />

                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        paddingTop: 10,
                        borderTopWidth: 1,
                        borderTopColor: PALETTE.border,
                      }}
                    >
                      {(() => {
                        if (job.status === 'cancelled') {
                          return (
                            <Text
                              style={{
                                fontSize: fs(12.5),
                                color: PALETTE.errorText,
                                fontWeight: '700',
                              }}
                            >
                              {t('jobs_customer_cancelled')}
                            </Text>
                          );
                        }
                        if (job.status === 'refunded') {
                          return (
                            <Text
                              style={{
                                fontSize: fs(12.5),
                                color: PALETTE.inkSecondary,
                                fontWeight: '700',
                              }}
                            >
                              {t('status_refunded')}
                            </Text>
                          );
                        }
                        if (job.status === 'disputed') {
                          return (
                            <Text
                              style={{
                                fontSize: fs(12.5),
                                color: PALETTE.errorText,
                                fontWeight: '700',
                              }}
                            >
                              {t('status_disputed')}
                            </Text>
                          );
                        }
                        if (job.status === 'completed') {
                          return (
                            <Text
                              style={{
                                fontSize: fs(12.5),
                                color: PALETTE.successText,
                                fontWeight: '700',
                              }}
                            >
                              {job.helper_id
                                ? `${t('jobs_helper_label')} ${(job.helper_id as any).full_name}`
                                : t('status_completed')}
                            </Text>
                          );
                        }
                        if (job.helper_id) {
                          return (
                            <Text
                              style={{
                                fontSize: fs(13),
                                color: PALETTE.inkSecondary,
                                fontWeight: '600',
                              }}
                            >
                              {t('jobs_helper_label')}{' '}
                              <Text style={{ color: PALETTE.ink, fontWeight: '700' }}>
                                {(job.helper_id as any).full_name}
                              </Text>
                            </Text>
                          );
                        }
                        return (
                          <Text
                            style={{
                              fontSize: fs(12.5),
                              color: job.total_quotes_count > 0 ? PALETTE.brand : PALETTE.inkMuted,
                              fontWeight: '700',
                              ...TABULAR_NUMS,
                            }}
                          >
                            {job.total_quotes_count > 0
                              ? t('jobs_quotes_count', { count: job.total_quotes_count })
                              : t('jobs_waiting_quotes')}
                          </Text>
                        );
                      })()}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                        <Text
                          style={{ fontSize: fs(12.5), color: PALETTE.brand, fontWeight: '700' }}
                        >
                          {t('jobs_details')}
                        </Text>
                        <ChevronRight size={14} color={PALETTE.brand} strokeWidth={2.2} />
                      </View>
                    </View>
                  </Card>
                </TouchableOpacity>

                {/* R7 item 3: banner đơn quá giờ hẹn chưa có thợ — đặt NGOÀI
                    TouchableOpacity của thẻ để 3 nút bấm không kích hoạt điều
                    hướng sang chi tiết. Dời giờ mở thẳng modal sửa ở màn chi
                    tiết (focus=edit); hủy mở màn chi tiết (cần nhập lý do). */}
                {isOverdueUnassigned(job as any) && (
                  <OverdueJobBanner
                    timeLabel={`${job.preferred_time_start ?? ''} · ${job.preferred_date ? formatDate(job.preferred_date, lang) : ''}`}
                    onReschedule={() =>
                      router.push({
                        pathname: '/job-detail/[id]',
                        params: { id: job._id, focus: 'edit' },
                      })
                    }
                    onRebroadcast={() => handleRebroadcast(job._id)}
                    onCancel={() =>
                      router.push({ pathname: '/job-detail/[id]', params: { id: job._id } })
                    }
                    rebroadcasting={rebroadcastingId === job._id}
                  />
                )}
              </FadeInView>
            ),
          )
        )}

        {page < totalPages && (
          <View
            style={{
              alignItems: 'center',
              marginTop: 12,
              marginBottom: 20,
            }}
          >
            {isRefetching ? (
              <ActivityIndicator size="small" color={PALETTE.brand} />
            ) : (
              <Button
                variant="outline"
                size="sm"
                fullWidth={false}
                onPress={() => setPage(p => p + 1)}
                title={lang === 'en' ? 'Load more...' : 'Tải thêm đơn...'}
              />
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
