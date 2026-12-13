// app/demand-map.tsx — Bản đồ nhu cầu cho thợ (Roadmap Phase 2 — Feature 15)
// Xem khu vực nào đang có nhiều đơn chờ báo giá nhất để chủ động di chuyển tới.
import { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { MapPin, Moon, Flame } from 'lucide-react-native';
import Toast from 'react-native-toast-message';
import { useDemandMap, useHelperProfile, type DemandArea } from '@/hooks/use-api';
import {
  Card,
  EmptyState,
  PALETTE,
  RADII,
  ScreenHeader,
  TABULAR_NUMS,
  ICON_STROKE,
  useThemeColors,
} from '@/components/ui';
import { DemandMapView } from '@/components/common/demand-map-view';
import { useTranslation } from '@/hooks/use-i18n';
import { useRefreshOnFocus } from '@/hooks/use-refresh-on-focus';

export default function DemandMapScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t, fs, lang } = useTranslation();
  const tc = useThemeColors();
  void tc;
  void insets;
  const { data: helperProfile } = useHelperProfile();
  const { data: areas, isLoading, isRefetching, refetch } = useDemandMap();
  useRefreshOnFocus([refetch]);
  const [focus, setFocus] = useState<DemandArea | null>(null);

  const helperCoords = useMemo(() => {
    const coords = helperProfile?.location?.coordinates;
    if (coords && Array.isArray(coords) && coords.length >= 2 && coords[0] && coords[1]) {
      return { latitude: coords[1], longitude: coords[0] };
    }
    return null;
  }, [helperProfile]);

  const sorted = useMemo(
    () => [...(areas ?? [])].sort((a, b) => b.open_jobs - a.open_jobs),
    [areas],
  );
  const totalJobs = sorted.reduce((sum, a) => sum + a.open_jobs, 0);
  const activeFocus = focus ?? sorted[0] ?? null;

  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScreenHeader
        title={t('demand_map.title')}
        subtitle={
          totalJobs > 0
            ? t('demand_map.total_summary', { count: totalJobs, areas: sorted.length })
            : t('demand_map.subtitle_empty')
        }
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={refetch}
            colors={[PALETTE.brand]}
            tintColor={PALETTE.brand}
          />
        }
      >
        {/* Bản đồ Goong nhu cầu (dùng chung Web + App) */}
        <DemandMapView
          areas={sorted}
          focus={activeFocus}
          userCoords={helperCoords}
          onFocusArea={setFocus}
        />

        {isLoading ? (
          <Card style={{ alignItems: 'center', paddingVertical: 24, gap: 10 }}>
            <ActivityIndicator size="small" color={PALETTE.brand} />
            <Text style={{ fontSize: fs(13), color: PALETTE.inkMuted }}>
              {t('demand_map.loading')}
            </Text>
          </Card>
        ) : sorted.length === 0 ? (
          <Card style={{ alignItems: 'center', paddingVertical: 28 }}>
            <EmptyState
              icon={<Moon size={32} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />}
              title={t('demand_map.no_jobs_title')}
              subtitle={t('demand_map.no_jobs_desc')}
            />
          </Card>
        ) : (
          sorted.map((area, idx) => {
            const isFocused =
              activeFocus?.district === area.district && activeFocus?.city === area.city;
            return (
              <TouchableOpacity
                key={`${area.district}-${area.city}`}
                activeOpacity={0.85}
                onPress={() => {
                  // Khu vực không có tọa độ thì bản đồ không thể focus —
                  // báo rõ thay vì lặng lẽ giữ nguyên khu vực cũ.
                  if (area.lat == null || area.lng == null) {
                    Toast.show({
                      type: 'info',
                      text1:
                        lang === 'en'
                          ? `${area.district} has no map location yet`
                          : `${area.district} chưa có vị trí trên bản đồ`,
                      text2:
                        lang === 'en'
                          ? 'Jobs here have no coordinates.'
                          : 'Các đơn ở đây chưa có tọa độ.',
                    });
                    return;
                  }
                  setFocus(area);
                }}
              >
                <Card
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    padding: 15,
                    borderWidth: isFocused ? 1.5 : 1,
                    borderColor: isFocused ? PALETTE.brand : PALETTE.border,
                    backgroundColor: isFocused ? PALETTE.brandTint : PALETTE.surface,
                  }}
                >
                  <View
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: RADII.md,
                      backgroundColor: idx === 0 ? PALETTE.brandSoft : PALETTE.surfaceMuted,
                      borderWidth: 1,
                      borderColor: idx === 0 ? PALETTE.brandBorder : PALETTE.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {idx === 0 ? (
                      <Flame size={20} color={PALETTE.brand} strokeWidth={ICON_STROKE} />
                    ) : (
                      <MapPin size={20} color={PALETTE.inkMuted} strokeWidth={ICON_STROKE} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '800', fontSize: fs(15), color: PALETTE.ink }}>
                      {area.district}
                      {area.city ? `, ${area.city}` : ''}
                    </Text>
                    <Text
                      style={{
                        fontSize: fs(12.5),
                        color: PALETTE.inkMuted,
                        marginTop: 2,
                        ...TABULAR_NUMS,
                      }}
                    >
                      {area.open_jobs} {t('demand_map.jobs_waiting_quotes')}
                      {area.fixed_price_jobs
                        ? ` · ${t('demand_map.fixed_price_count', { count: area.fixed_price_jobs })}`
                        : ''}
                    </Text>
                  </View>
                  <MapPin
                    size={18}
                    color={isFocused ? PALETTE.brand : PALETTE.borderStrong}
                    strokeWidth={ICON_STROKE}
                  />
                </Card>
              </TouchableOpacity>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}
