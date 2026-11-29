/**
 * R25 — Công thức giá mới (thay luồng báo giá).
 *
 * Toàn bộ file là hàm THUẦN (không DB, không mạng) để test được từng con số.
 *
 *  1. Giá chuẩn (hạng Thường, tiền công, chưa gồm vật tư) theo từng dịch vụ.
 *  2. Hệ số hạng thợ: Thường ×1.0, Plus ×1.15, Premium ×1.3.
 *     Hạng xếp theo điểm thợ computeHelperScore (0–100):
 *     Premium ≥ 80, Plus 60–79, Thường < 60. Chỉ ĐỌC điểm, không sửa công thức điểm.
 *  3. Tiền công:
 *     - Dịch vụ theo giờ: giá_giờ × hệ_số × số_giờ.
 *     - Theo ca/việc/máy/mắt/gói: giá_chuẩn × hệ_số × số_lượng (camera: × số mắt, máy lạnh: × số máy).
 *  4. Phụ thu km theo ĐƯỜNG ĐI THẬT (Goong Directions, vehicle=bike):
 *     miễn phí 2km đầu, từ km thứ 3: (km − 2) × 2.000₫, km làm tròn 0,1.
 *     Goong lỗi → caller truyền km Haversine + estimated=true.
 *  5. Tổng = tiền công + phụ thu km, tối thiểu 50.000₫.
 *     platformFee = round(tổng × rate) (mặc định 15%), thợ nhận = tổng − platformFee.
 *  Vật tư tính riêng (phụ lục hợp đồng), KHÔNG cộng vào đây.
 */

export type HelperTier = 'premium' | 'plus' | 'standard';

export const HELPER_TIERS: readonly HelperTier[] = ['premium', 'plus', 'standard'] as const;

export const TIER_MULTIPLIER: Record<HelperTier, number> = {
  standard: 1.0,
  plus: 1.15,
  premium: 1.3,
};

export const TIER_LABEL_VI: Record<HelperTier, string> = {
  premium: 'Premium',
  plus: 'Plus',
  standard: 'Thường',
};

export const PREMIUM_MIN_SCORE = 80;
export const PLUS_MIN_SCORE = 60;

export function tierForScore(score: number): HelperTier {
  const s = Number.isFinite(score) ? score : 0;
  if (s >= PREMIUM_MIN_SCORE) return 'premium';
  if (s >= PLUS_MIN_SCORE) return 'plus';
  return 'standard';
}

export type PricingUnit = 'hour' | 'shift' | 'package' | 'device' | 'camera' | 'job';

export const PRICING_UNIT_LABEL_VI: Record<PricingUnit, string> = {
  hour: 'giờ',
  shift: 'ca',
  package: 'gói',
  device: 'máy',
  camera: 'mắt',
  job: 'việc',
};

export interface ServicePriceRule {
  base_price: number;
  pricing_unit: PricingUnit;
}

/**
 * Bảng giá chuẩn 2026 (hạng Thường) theo slug dịch vụ — nguồn duy nhất cho seed,
 * script cập nhật DB production và fallback khi service chưa có base_price.
 */
export const SERVICE_BASE_PRICES: Record<string, ServicePriceRule> = {
  housekeeping_hourly: { base_price: 75_000, pricing_unit: 'hour' }, // Giúp việc theo giờ
  cooking: { base_price: 80_000, pricing_unit: 'hour' }, // Nấu ăn gia đình
  deep_cleaning: { base_price: 1_000_000, pricing_unit: 'package' }, // Tổng vệ sinh (căn 2PN chuẩn)
  electrician: { base_price: 250_000, pricing_unit: 'shift' }, // Sửa điện gia dụng
  plumbing: { base_price: 300_000, pricing_unit: 'shift' }, // Sửa ống nước & thông cống
  ac_repair: { base_price: 250_000, pricing_unit: 'device' }, // Vệ sinh & bơm gas máy lạnh
  appliance: { base_price: 300_000, pricing_unit: 'shift' }, // Sửa máy giặt & tủ lạnh
  locksmith: { base_price: 250_000, pricing_unit: 'shift' }, // Sửa khóa
  // Slug của bộ dịch vụ mặc định (ServicesService.seedDefaultServices) — cùng nguyên tắc giá thị trường
  'giup-viec-theo-gio': { base_price: 75_000, pricing_unit: 'hour' },
  'giup-viec-dinh-ky': { base_price: 75_000, pricing_unit: 'hour' },
  'nau-an-gia-dinh': { base_price: 80_000, pricing_unit: 'hour' },
  'tong-ve-sinh-nha': { base_price: 1_000_000, pricing_unit: 'package' },
  // Giúp việc trọn ngày 8 tiếng = 8 × 75.000₫ (giá giờ thị trường)
  'giup-viec-theo-ngay': { base_price: 600_000, pricing_unit: 'package' },
};

/** Lắp camera (cùng dịch vụ "Sửa khóa & Lắp Camera" — biến thể camera) */
export const CAMERA_PRICE_RULE: ServicePriceRule = { base_price: 200_000, pricing_unit: 'camera' };

export const KM_FREE = 2;
export const KM_SURCHARGE_PER_KM = 2_000;
export const MIN_ORDER_TOTAL = 50_000;
export const DEFAULT_PLATFORM_FEE_PERCENT = 15;

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Phụ thu km: miễn phí 2km đầu, từ km thứ 3: (km − 2) × 2.000₫, km làm tròn 0,1. */
export function computeKmSurcharge(distanceKm: number | null | undefined): {
  distance_km: number;
  chargeable_km: number;
  km_surcharge: number;
} {
  const d =
    typeof distanceKm === 'number' && Number.isFinite(distanceKm)
      ? round1(Math.max(0, distanceKm))
      : 0;
  const chargeable = round1(Math.max(0, d - KM_FREE));
  return {
    distance_km: d,
    chargeable_km: chargeable,
    km_surcharge: Math.round(chargeable * KM_SURCHARGE_PER_KM),
  };
}

/** "HH:mm" → phút trong ngày, null nếu sai định dạng */
export function parseHm(v?: string | null): number | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return h * 60 + mm;
}

/**
 * Số giờ cho dịch vụ theo giờ: giờ kết thúc − giờ bắt đầu lúc đặt đơn; thiếu giờ
 * kết thúc thì lấy estimated_duration_min (giờ) của service. Làm tròn 0,25 giờ, tối thiểu 1 giờ
 * khi không xác định được.
 */
export function resolveBillableHours(
  timeStart?: string | null,
  timeEnd?: string | null,
  serviceEstimatedDurationMin?: number | null,
): { hours: number; source: 'booking' | 'service_estimate' } {
  const s = parseHm(timeStart);
  const e = parseHm(timeEnd);
  if (s !== null && e !== null && e > s) {
    return { hours: Math.round(((e - s) / 60) * 4) / 4, source: 'booking' };
  }
  const est = Number(serviceEstimatedDurationMin);
  return { hours: Number.isFinite(est) && est > 0 ? est : 1, source: 'service_estimate' };
}

export interface JobPriceInput {
  /** Dịch vụ khác (custom_service_name): giá gốc = target_price của khách */
  isCustomService: boolean;
  targetPrice?: number | null;
  rule?: ServicePriceRule | null;
  tier: HelperTier;
  timeStart?: string | null;
  timeEnd?: string | null;
  serviceEstimatedDurationMin?: number | null;
  /** Số máy / số mắt camera (mặc định 1) */
  quantity?: number | null;
  distanceKm?: number | null;
  distanceEstimated?: boolean;
  platformFeePercent?: number | null;
}

export interface JobPriceBreakdown {
  tier: HelperTier;
  tier_multiplier: number;
  base_price: number;
  pricing_unit: PricingUnit | 'custom';
  hours: number | null;
  hours_source: 'booking' | 'service_estimate' | null;
  quantity: number;
  labor_cost: number;
  distance_km: number;
  chargeable_km: number;
  km_surcharge: number;
  distance_estimated: boolean;
  /** Tổng trước khi áp mức tối thiểu */
  subtotal: number;
  min_applied: boolean;
  total_price: number;
  platform_fee_percent: number;
  platform_fee: number;
  helper_receives: number;
}

export function computeJobPrice(input: JobPriceInput): JobPriceBreakdown {
  const multiplier = TIER_MULTIPLIER[input.tier] ?? 1;
  const qtyRaw = Math.floor(Number(input.quantity ?? 1));
  const quantity = Number.isFinite(qtyRaw) && qtyRaw >= 1 ? Math.min(qtyRaw, 50) : 1;

  let basePrice: number;
  let unit: PricingUnit | 'custom';
  let hours: number | null = null;
  let hoursSource: JobPriceBreakdown['hours_source'] = null;
  let labor: number;

  if (input.isCustomService || !input.rule) {
    basePrice = Math.max(MIN_ORDER_TOTAL, Math.round(Number(input.targetPrice) || 0));
    unit = 'custom';
    labor = Math.round(basePrice * multiplier);
  } else {
    basePrice = input.rule.base_price;
    unit = input.rule.pricing_unit;
    if (unit === 'hour') {
      const r = resolveBillableHours(
        input.timeStart,
        input.timeEnd,
        input.serviceEstimatedDurationMin,
      );
      hours = r.hours;
      hoursSource = r.source;
      labor = Math.round(basePrice * multiplier * hours);
    } else if (unit === 'device' || unit === 'camera') {
      labor = Math.round(basePrice * multiplier * quantity);
    } else {
      labor = Math.round(basePrice * multiplier);
    }
  }

  const km = computeKmSurcharge(input.distanceKm);
  const subtotal = labor + km.km_surcharge;
  const total = Math.max(MIN_ORDER_TOTAL, subtotal);
  const feePercent =
    typeof input.platformFeePercent === 'number' && Number.isFinite(input.platformFeePercent)
      ? input.platformFeePercent
      : DEFAULT_PLATFORM_FEE_PERCENT;
  const platformFee = Math.round(total * (feePercent / 100));

  return {
    tier: input.tier,
    tier_multiplier: multiplier,
    base_price: basePrice,
    pricing_unit: unit,
    hours,
    hours_source: hoursSource,
    quantity: unit === 'device' || unit === 'camera' ? quantity : 1,
    labor_cost: labor,
    distance_km: km.distance_km,
    chargeable_km: km.chargeable_km,
    km_surcharge: km.km_surcharge,
    distance_estimated: !!input.distanceEstimated,
    subtotal,
    min_applied: total !== subtotal,
    total_price: total,
    platform_fee_percent: feePercent,
    platform_fee: platformFee,
    helper_receives: total - platformFee,
  };
}

/**
 * Lấy luật giá của 1 service: ưu tiên base_price/pricing_unit đã lưu trong DB,
 * thiếu thì tra bảng chuẩn theo slug. Biến thể camera của dịch vụ khóa: khi đơn
 * đánh dấu pricing_variant = 'camera'.
 */
export function resolveServicePriceRule(
  service:
    | {
        slug?: string | null;
        base_price?: number | null;
        pricing_unit?: string | null;
        base_price_min?: number | null;
        price_range_min?: number | null;
      }
    | null
    | undefined,
  variant?: string | null,
): ServicePriceRule | null {
  if (!service) return null;
  if (variant === 'camera') return CAMERA_PRICE_RULE;
  const validUnits: PricingUnit[] = ['hour', 'shift', 'package', 'device', 'camera', 'job'];
  if (
    typeof service.base_price === 'number' &&
    service.base_price > 0 &&
    validUnits.includes(service.pricing_unit as PricingUnit)
  ) {
    return { base_price: service.base_price, pricing_unit: service.pricing_unit as PricingUnit };
  }
  const bySlug = service.slug ? SERVICE_BASE_PRICES[service.slug] : undefined;
  if (bySlug) return bySlug;
  // Service mới chưa có trong bảng và chưa được set base_price: lấy giá sàn công bố
  // của chính service (base_price_min / price_range_min) theo việc. Script
  // scripts/r25-set-service-base-prices.ts ghi rõ các service này vào báo cáo.
  const floor = Number(service.base_price_min) || Number(service.price_range_min) || 0;
  return floor > 0 ? { base_price: Math.round(floor), pricing_unit: 'job' } : null;
}

// ─── Top 3 ──────────────────────────────────────────────────────────────────

export interface Top3Candidate {
  helper_id: string;
  score: number;
  accepted_at: Date | string | number;
}

/**
 * Trong số thợ ĐÃ bấm "Nhận đơn", mỗi hạng lấy đúng 1 người điểm cao nhất (tối đa 3).
 * Điểm bằng nhau → ai nhận đơn trước được ưu tiên. Hạng trống thì bỏ trống.
 * Kết quả xếp Premium → Plus → Thường.
 */
export function pickTop3<T extends Top3Candidate>(
  candidates: readonly T[],
  excludeHelperIds: readonly string[] = [],
): Array<T & { tier: HelperTier }> {
  const excluded = new Set(excludeHelperIds.map(String));
  const best = new Map<HelperTier, T>();
  for (const c of candidates) {
    if (excluded.has(String(c.helper_id))) continue;
    const tier = tierForScore(c.score);
    const cur = best.get(tier);
    if (!cur) {
      best.set(tier, c);
      continue;
    }
    const better =
      c.score > cur.score ||
      (c.score === cur.score &&
        new Date(c.accepted_at).getTime() < new Date(cur.accepted_at).getTime());
    if (better) best.set(tier, c);
  }
  return HELPER_TIERS.filter(t => best.has(t)).map(t => ({ ...(best.get(t) as T), tier: t }));
}
