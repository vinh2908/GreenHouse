import { PLATFORM_FEE_BY_SERVICE } from '@homemate/constants';

export type HelperTierKey = 'premium' | 'plus' | 'standard';

export interface HelperTierInfo {
  tier: HelperTierKey;
  label: string;
  multiplier: number;
}

export const TIER_CONFIG: Record<HelperTierKey, HelperTierInfo> = {
  premium: { tier: 'premium', label: 'Premium', multiplier: 1.3 },
  plus: { tier: 'plus', label: 'Plus', multiplier: 1.15 },
  standard: { tier: 'standard', label: 'Thường', multiplier: 1.0 },
};

export const TIER_RANK: Record<HelperTierKey, number> = {
  standard: 0,
  plus: 1,
  premium: 2,
};

export function normalizeRequestedTier(tier?: string | null): HelperTierKey {
  if (tier === 'premium' || tier === 'plus' || tier === 'standard') return tier;
  return 'standard';
}

export function doesHelperMeetTier(
  helperScore: number,
  requestedTier?: string | null,
): boolean {
  const required = normalizeRequestedTier(requestedTier);
  const helperTier = resolveHelperTier(helperScore).tier;
  return TIER_RANK[helperTier] >= TIER_RANK[required];
}

export const FREE_DISTANCE_KM = 2;
export const KM_SURCHARGE_RATE_VND = 2000;
export const MIN_TOTAL_PRICE_VND = 50000;

/** Quy đổi điểm thợ (0–100 từ computeHelperScore) sang hạng & hệ số giá. */
export function resolveHelperTier(score: number): HelperTierInfo {
  const safeScore = Number.isFinite(score) ? score : 0;
  if (safeScore >= 80) return TIER_CONFIG.premium;
  if (safeScore >= 60) return TIER_CONFIG.plus;
  return TIER_CONFIG.standard;
}

export function roundDistanceKm(distanceKm?: number | null): number | null {
  if (
    distanceKm === null ||
    distanceKm === undefined ||
    !Number.isFinite(distanceKm) ||
    distanceKm < 0
  ) {
    return null;
  }
  return Math.round(distanceKm * 10) / 10;
}

/** Tính phụ thu khoảng cách: miễn phí 2km đầu; từ km thứ 3 trở đi = (km - 2) * 2.000₫ (làm tròn 0,1km). */
export function calculateKmSurcharge(distanceKm?: number | null): number {
  const rounded = roundDistanceKm(distanceKm);
  if (rounded === null || rounded <= FREE_DISTANCE_KM) return 0;
  const billableTenths = Math.max(0, Math.round((rounded - FREE_DISTANCE_KM) * 10));
  return Math.round((billableTenths / 10) * KM_SURCHARGE_RATE_VND);
}

/** Tính số giờ làm việc của đơn từ cặp giờ bắt đầu/kết thúc hoặc estimated_duration. */
export function resolveJobHours(
  job: {
    preferred_time_start?: string | null;
    preferred_time_end?: string | null;
    estimated_duration?: number | null;
  },
  service?: { estimated_duration_min?: number | null } | null,
): number {
  const start = (job?.preferred_time_start ?? '').trim();
  const end = (job?.preferred_time_end ?? '').trim();
  if (/^\d{1,2}:\d{2}$/.test(start) && /^\d{1,2}:\d{2}$/.test(end)) {
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    const diffMin = eh * 60 + em - (sh * 60 + sm);
    if (diffMin > 0) {
      return Math.round((diffMin / 60) * 100) / 100;
    }
  }
  if (
    typeof job?.estimated_duration === 'number' &&
    Number.isFinite(job.estimated_duration) &&
    job.estimated_duration > 0
  ) {
    return job.estimated_duration;
  }
  if (
    typeof service?.estimated_duration_min === 'number' &&
    Number.isFinite(service.estimated_duration_min) &&
    service.estimated_duration_min > 0
  ) {
    // service.estimated_duration_min được lưu theo giờ (0.5–24), fallback /60 nếu >24
    return service.estimated_duration_min > 24
      ? Math.round((service.estimated_duration_min / 60) * 100) / 100
      : service.estimated_duration_min;
  }
  return 2;
}

export interface PriceBreakdownResult {
  tier: HelperTierKey;
  tier_label: string;
  tier_multiplier: number;
  base_price: number;
  pricing_unit: string;
  hours: number | null;
  unit_quantity: number;
  labor_cost: number;
  distance_km: number | null;
  distance_estimated: boolean;
  free_km: number;
  km_surcharge: number;
  total_price: number;
  platform_fee_percent: number;
  platform_fee: number;
  helper_receives: number;
}

export function calculatePriceBreakdown(params: {
  service?: {
    base_price?: number | null;
    base_price_min?: number | null;
    price_range_min?: number | null;
    pricing_unit?: string | null;
    estimated_duration_min?: number | null;
    platform_fee_percent?: number | null;
  } | null;
  job: {
    service_id?: unknown;
    custom_service_name?: string | null;
    target_price?: number | null;
    preferred_time_start?: string | null;
    preferred_time_end?: string | null;
    estimated_duration?: number | null;
    unit_quantity?: number | null;
    is_warranty?: boolean | null;
  };
  tier: HelperTierKey;
  distanceKm?: number | null;
  distanceEstimated?: boolean;
}): PriceBreakdownResult {
  const { service, job, tier, distanceKm, distanceEstimated } = params;
  const tierInfo = TIER_CONFIG[tier] ?? TIER_CONFIG.standard;
  const roundedKm = roundDistanceKm(distanceKm);

  const feePercent =
    typeof service?.platform_fee_percent === 'number' &&
    Number.isFinite(service.platform_fee_percent)
      ? service.platform_fee_percent
      : Math.round(PLATFORM_FEE_BY_SERVICE.default * 100);

  if (job?.is_warranty) {
    return {
      tier: tierInfo.tier,
      tier_label: tierInfo.label,
      tier_multiplier: tierInfo.multiplier,
      base_price: 0,
      pricing_unit: 'job',
      hours: null,
      unit_quantity: 1,
      labor_cost: 0,
      distance_km: roundedKm,
      distance_estimated: Boolean(distanceEstimated || roundedKm === null),
      free_km: FREE_DISTANCE_KM,
      km_surcharge: 0,
      total_price: 0,
      platform_fee_percent: 0,
      platform_fee: 0,
      helper_receives: 0,
    };
  }

  const isCustomService = !job?.service_id || !service;
  const pricingUnit = isCustomService ? 'job' : String(service?.pricing_unit || 'job');
  const rawServiceBase = Number(
    service?.base_price || service?.base_price_min || service?.price_range_min || 0,
  );
  const basePrice = isCustomService
    ? Math.max(MIN_TOTAL_PRICE_VND, Math.round(Number(job?.target_price || MIN_TOTAL_PRICE_VND)))
    : Math.max(0, Math.round(rawServiceBase));

  const hours = pricingUnit === 'hour' ? resolveJobHours(job, service) : null;
  const unitQuantity = Math.max(1, Math.round(Number(job?.unit_quantity || 1)));
  const scaleFactor =
    pricingUnit === 'hour'
      ? (hours ?? 2)
      : pricingUnit === 'kg' || pricingUnit === 'eye' || pricingUnit === 'device'
        ? unitQuantity
        : 1;

  const laborCost = Math.round(basePrice * tierInfo.multiplier * scaleFactor);
  const kmSurcharge = calculateKmSurcharge(roundedKm);
  const totalPrice = Math.max(MIN_TOTAL_PRICE_VND, Math.round(laborCost + kmSurcharge));
  const platformFee = Math.round((totalPrice * feePercent) / 100);
  const helperReceives = totalPrice - platformFee;

  return {
    tier: tierInfo.tier,
    tier_label: tierInfo.label,
    tier_multiplier: tierInfo.multiplier,
    base_price: basePrice,
    pricing_unit: pricingUnit,
    hours,
    unit_quantity: unitQuantity,
    labor_cost: laborCost,
    distance_km: roundedKm,
    distance_estimated: Boolean(distanceEstimated || roundedKm === null),
    free_km: FREE_DISTANCE_KM,
    km_surcharge: kmSurcharge,
    total_price: totalPrice,
    platform_fee_percent: feePercent,
    platform_fee: platformFee,
    helper_receives: helperReceives,
  };
}

export interface TierRankedCandidate {
  helper_id: string;
  tier: HelperTierKey;
  score: number;
  distance_km: number | null;
  rating: number;
  completed_jobs: number;
  accepted_at?: Date | string | null;
}

const RELATIVE_TIER_ORDER: HelperTierKey[] = ['standard', 'plus', 'premium'];

/**
 * Chọn tối đa 3 thợ điểm cao nhất (giữ nguyên thứ tự tie-break), gán hạng tương đối
 * từ dưới lên (Thường → Plus → Premium) và trả về theo thứ tự rẻ-nhất-trước.
 */
export function pickTop3ByTier<T extends TierRankedCandidate>(candidates: T[]): T[] {
  if (candidates.length === 0) return [];

  const sortedDesc = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const da =
      a.distance_km !== null && Number.isFinite(a.distance_km)
        ? a.distance_km
        : Number.POSITIVE_INFINITY;
    const db =
      b.distance_km !== null && Number.isFinite(b.distance_km)
        ? b.distance_km
        : Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    if (b.rating !== a.rating) return b.rating - a.rating;
    if (b.completed_jobs !== a.completed_jobs) return b.completed_jobs - a.completed_jobs;
    const ta = a.accepted_at ? new Date(a.accepted_at).getTime() : 0;
    const tb = b.accepted_at ? new Date(b.accepted_at).getTime() : 0;
    return ta - tb;
  });

  const topAsc = sortedDesc.slice(0, 3).reverse();
  return topAsc.map((candidate, idx) => ({
    ...candidate,
    tier: RELATIVE_TIER_ORDER[idx] ?? 'premium',
  }));
}
