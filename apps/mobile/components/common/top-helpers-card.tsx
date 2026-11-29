// components/common/top-helpers-card.tsx — R25: Top 3 thợ đã "Nhận đơn" cho khách chọn.
// Mỗi hạng (Premium / Plus / Thường) tối đa 1 người điểm cao nhất; hạng trống thì
// để trống (không bịa thợ). Mỗi thẻ có đơn giá tính sẵn + breakdown (giá gốc × hệ
// số hạng + phụ thu km). Chỉ dùng màu light.
import React from 'react';
import { View, Text, Image, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Award, Crown, MapPin, Star, User as UserIcon, RotateCcw } from 'lucide-react-native';
import { Button, COLORS, PriceText, useThemeColors } from '@/components/ui';
import { useTranslation } from '@/hooks/use-i18n';
import { formatCurrency } from '@/services/i18n';
import type { HelperTier, JobPriceBreakdown, TopHelperCandidate } from '@/hooks/use-api';
import { useTopHelpers } from '@/hooks/use-api';

const TIER_STYLE: Record<HelperTier, { bg: string; border: string; text: string }> = {
  premium: { bg: '#FEF3C7', border: '#F59E0B', text: '#92400E' },
  plus: { bg: '#DBEAFE', border: '#3B82F6', text: '#1E40AF' },
  standard: { bg: '#F3F4F6', border: '#9CA3AF', text: '#374151' },
};

export function tierLabel(tier: HelperTier, lang: string): string {
  if (tier === 'premium') return 'Premium';
  if (tier === 'plus') return 'Plus';
  return lang === 'en' ? 'Standard' : 'Thường';
}

const UNIT_VI: Record<string, string> = {
  hour: 'giờ',
  shift: 'ca',
  package: 'gói',
  device: 'máy',
  camera: 'mắt',
  job: 'việc',
};
const UNIT_EN: Record<string, string> = {
  hour: 'hour',
  shift: 'visit',
  package: 'package',
  device: 'unit',
  camera: 'camera',
  job: 'job',
};

/** Dòng breakdown: giá gốc × hệ số hạng (× giờ/máy) + phụ thu km = tổng */
export function PriceBreakdownLines({
  price,
  compact = false,
}: {
  price: JobPriceBreakdown;
  compact?: boolean;
}) {
  const { fs, lang } = useTranslation();
  const tc = useThemeColors();
  const money = (n: number) => `${formatCurrency(n, lang)}₫`;
  const unit =
    price.pricing_unit === 'custom'
      ? ''
      : `/${(lang === 'en' ? UNIT_EN : UNIT_VI)[price.pricing_unit] ?? ''}`;
  const qtyPart =
    price.pricing_unit === 'hour' && price.hours
      ? ` × ${price.hours} ${lang === 'en' ? 'h' : 'giờ'}`
      : (price.pricing_unit === 'device' || price.pricing_unit === 'camera') && price.quantity > 1
        ? ` × ${price.quantity}`
        : '';
  const row = (label: string, value: string, strong = false) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
      <Text style={{ flex: 1, fontSize: fs(compact ? 12 : 13), color: tc.textSecondary }}>
        {label}
      </Text>
      <Text
        style={{
          fontSize: fs(compact ? 12 : 13),
          color: strong ? tc.text : tc.textSecondary,
          fontWeight: strong ? '800' : '600',
        }}
      >
        {value}
      </Text>
    </View>
  );
  return (
    <View style={{ gap: 4 }}>
      {row(
        lang === 'en'
          ? `Labor: ${money(price.base_price)}${unit} × ${price.tier_multiplier} (${tierLabel(price.tier, lang)})${qtyPart}`
          : `Tiền công: ${money(price.base_price)}${unit} × ${price.tier_multiplier} (hạng ${tierLabel(price.tier, lang)})${qtyPart}`,
        money(price.labor_cost),
      )}
      {row(
        lang === 'en'
          ? `Distance ${price.distance_km} km${price.distance_estimated ? ' (estimated)' : ''} — first 2 km free`
          : `Quãng đường ${price.distance_km} km${price.distance_estimated ? ' (ước tính)' : ''} — miễn phí 2 km đầu`,
        price.km_surcharge > 0 ? `+${money(price.km_surcharge)}` : money(0),
      )}
      {price.min_applied
        ? row(lang === 'en' ? 'Minimum order 50,000₫ applied' : 'Áp mức tối thiểu 50.000₫/đơn', '')
        : null}
      {row(
        lang === 'en' ? 'Total (excl. materials)' : 'Tổng (chưa gồm vật tư)',
        money(price.total_price),
        true,
      )}
      {!compact
        ? row(
            lang === 'en'
              ? `Platform fee ${price.platform_fee_percent}% (included)`
              : `Phí nền tảng ${price.platform_fee_percent}% (đã gồm)`,
            money(price.platform_fee),
          )
        : null}
    </View>
  );
}

function CandidateCard({
  c,
  jobId,
  canSelect,
  selecting,
  onSelect,
}: {
  c: TopHelperCandidate;
  jobId: string;
  canSelect: boolean;
  selecting: boolean;
  onSelect: (c: TopHelperCandidate) => void;
}) {
  const { fs, lang } = useTranslation();
  const tc = useThemeColors();
  const router = useRouter();
  const st = TIER_STYLE[c.tier];
  return (
    <View
      style={{
        borderWidth: 1.5,
        borderColor: st.border,
        borderRadius: 14,
        padding: 14,
        gap: 10,
        backgroundColor: tc.surface,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() =>
            router.push({ pathname: '/helper-profile/[id]', params: { id: c.helper_id, jobId } })
          }
        >
          {c.avatar ? (
            <Image
              source={{ uri: c.avatar }}
              style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: tc.subtle }}
            />
          ) : (
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: 24,
                backgroundColor: tc.subtle,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <UserIcon size={22} color={tc.textMuted} />
            </View>
          )}
        </TouchableOpacity>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: fs(15), fontWeight: '800', color: tc.text }} numberOfLines={1}>
              {c.full_name}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 3,
                backgroundColor: st.bg,
                borderRadius: 999,
                paddingHorizontal: 8,
                paddingVertical: 2,
              }}
            >
              {c.tier === 'premium' ? (
                <Crown size={11} color={st.text} />
              ) : (
                <Award size={11} color={st.text} />
              )}
              <Text style={{ fontSize: fs(11), fontWeight: '800', color: st.text }}>
                {tierLabel(c.tier, lang)}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <Star size={12} color="#F59E0B" fill="#F59E0B" />
              <Text style={{ fontSize: fs(12), color: tc.textSecondary, fontWeight: '600' }}>
                {Number(c.rating || 0).toFixed(1)}
              </Text>
            </View>
            <Text style={{ fontSize: fs(12), color: tc.textSecondary }}>
              {lang === 'en' ? `Score ${c.score}` : `Điểm ${c.score}`}
            </Text>
            <Text style={{ fontSize: fs(12), color: tc.textSecondary }}>
              {lang === 'en' ? `${c.completed_jobs} jobs` : `${c.completed_jobs} đơn`}
            </Text>
            <Text style={{ fontSize: fs(12), color: tc.textSecondary }}>
              {lang === 'en' ? `${c.years_experience} yrs exp.` : `${c.years_experience} năm KN`}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <MapPin size={12} color={tc.textMuted} />
              <Text style={{ fontSize: fs(12), color: tc.textSecondary }}>
                {c.distance_km} km
                {c.distance_estimated ? (lang === 'en' ? ' (est.)' : ' (ước tính)') : ''}
              </Text>
            </View>
          </View>
        </View>
        <PriceText amount={c.price.total_price} size={16} />
      </View>
      <View style={{ backgroundColor: tc.subtle, borderRadius: 10, padding: 10 }}>
        <PriceBreakdownLines price={c.price} compact />
      </View>
      <Button
        title={lang === 'en' ? 'Choose this helper' : 'Chọn thợ này'}
        size="sm"
        disabled={!canSelect}
        loading={selecting}
        onPress={() => onSelect(c)}
      />
    </View>
  );
}

export function TopHelpersCard({
  jobId,
  helpersNeeded,
  selectedCount,
  selectingHelperId,
  onSelect,
}: {
  jobId: string;
  helpersNeeded: number;
  selectedCount: number;
  selectingHelperId?: string | null;
  onSelect: (c: TopHelperCandidate) => void;
}) {
  const { fs, lang } = useTranslation();
  const tc = useThemeColors();
  const { data, isLoading, isError, refetch } = useTopHelpers(jobId);
  const candidates = data?.candidates ?? [];
  const remaining = Math.max(0, helpersNeeded - selectedCount);

  return (
    <View style={{ gap: 12 }}>
      <View>
        <Text style={{ fontWeight: '800', fontSize: fs(16), color: tc.text }}>
          {lang === 'en' ? 'Top 3 helpers who accepted' : 'Top 3 thợ đã nhận đơn'}
        </Text>
        <Text style={{ fontSize: fs(12.5), color: tc.textMuted, marginTop: 2, lineHeight: 18 }}>
          {lang === 'en'
            ? 'Best helper of each tier (Premium / Plus / Standard). Price = service rate × tier multiplier + distance surcharge. Materials are billed separately.'
            : 'Mỗi hạng (Premium / Plus / Thường) 1 thợ điểm cao nhất. Giá = giá dịch vụ × hệ số hạng + phụ thu km. Vật tư tính riêng theo thực tế.'}
        </Text>
      </View>

      {helpersNeeded > 1 && remaining > 0 ? (
        <View
          style={{
            backgroundColor: '#EFF6FF',
            borderColor: '#93C5FD',
            borderWidth: 1,
            borderRadius: 10,
            paddingHorizontal: 12,
            paddingVertical: 9,
          }}
        >
          <Text style={{ fontSize: fs(13), fontWeight: '700', color: '#1D4ED8' }}>
            {lang === 'en'
              ? `Selected ${selectedCount}/${helpersNeeded} helpers — choose ${remaining} more`
              : `Đã chọn ${selectedCount}/${helpersNeeded} thợ — chọn thêm ${remaining} thợ nữa`}
          </Text>
        </View>
      ) : null}

      {isLoading ? (
        <View
          style={{ flexDirection: 'row', gap: 8, justifyContent: 'center', paddingVertical: 14 }}
        >
          <ActivityIndicator size="small" color={COLORS.primary} />
          <Text style={{ fontSize: fs(13), color: tc.textMuted }}>
            {lang === 'en' ? 'Loading helpers...' : 'Đang tải danh sách thợ...'}
          </Text>
        </View>
      ) : isError ? (
        <View style={{ alignItems: 'center', gap: 8, paddingVertical: 10 }}>
          <Text style={{ fontSize: fs(13), color: tc.textMuted, textAlign: 'center' }}>
            {lang === 'en' ? "Couldn't load helpers." : 'Không tải được danh sách thợ.'}
          </Text>
          <Button
            title={lang === 'en' ? 'Retry' : 'Thử lại'}
            size="sm"
            fullWidth={false}
            icon={<RotateCcw size={16} color="#FFF" />}
            onPress={() => void refetch()}
          />
        </View>
      ) : candidates.length === 0 ? (
        <Text
          style={{
            fontSize: fs(13),
            color: tc.textMuted,
            textAlign: 'center',
            paddingVertical: 12,
          }}
        >
          {lang === 'en'
            ? 'No helper has accepted yet — nearby helpers have been notified. Helpers appear here as soon as they tap "Accept job".'
            : 'Chưa có thợ nào nhận đơn — đơn đã được gửi tới thợ quanh khu vực. Thợ sẽ hiện ở đây ngay khi bấm "Nhận đơn".'}
        </Text>
      ) : (
        candidates.map(c => (
          <CandidateCard
            key={c.helper_id}
            c={c}
            jobId={jobId}
            canSelect={Boolean(data?.can_select)}
            selecting={selectingHelperId === c.helper_id}
            onSelect={onSelect}
          />
        ))
      )}
    </View>
  );
}
