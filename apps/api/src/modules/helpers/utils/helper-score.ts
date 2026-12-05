import { JobStatus } from '@homemate/types';
import { Types } from 'mongoose';

/**
 * Điểm thợ — MỘT công thức duy nhất (R41, thang 100):
 *
 *   Khoảng cách (Distance)    tối đa 40đ  = (1 − km/20) × 40
 *                                           (0km → 40đ, ≥20km → 0đ; thiếu tọa độ tham chiếu → 0đ)
 *   Số việc đã làm (Jobs)     tối đa 25đ  = min(completed_jobs, 50) × 0.5
 *                                           (≥50 việc → 25đ)
 *   Đánh giá (Rating)         tối đa 20đ  = rating/5 × 20 (chưa có rating → 0đ)
 *   Tỷ lệ hoàn thành          tối đa 15đ  = (completed + helperCancels) < 3
 *                                           ? 7.5 (mặc định 50%)
 *                                           : completed ÷ (completed + helperCancels) × 15 (kẹp 0–15)
 *   Trừ phạt hủy đơn (SOS Backup): trong cửa sổ trượt 7 NGÀY, thợ tự hủy
 *   quá 3 lần thì mỗi lần vượt −5đ vào TỔNG (sàn 0).
 *
 * Cả gợi ý thợ (matching / Top 3) và xếp hạng admin / hồ sơ (không có đơn
 * tham chiếu — distanceKm = −1 → 0đ khoảng cách) đều gọi cùng hàm
 * computeHelperScore với cùng 1 input shape; cùng input → cùng 1 số.
 * Ví dụ: 2km / 5 sao / 50 việc / 100% hoàn thành (0 tự hủy) = 36 + 20 + 25 + 15 = 96;
 * Đường admin (distance = −1), 5 sao, 50 việc + 0 tự hủy = 0 + 20 + 25 + 15 = 60.
 *
 * QUY TẮC PHẠT HỦY ĐƠN: trong cửa sổ trượt 7 NGÀY, thợ tự hủy quá 3 lần bị
 * trừ điểm từ lần vượt ngưỡng trở đi (−5đ/lần vượt).
 *   HELPER_SCORE_CANCEL_WINDOW_DAYS   (mặc định 7)
 *   HELPER_SCORE_CANCEL_THRESHOLD     (mặc định 3 — hủy ≤ 3 lần/7 ngày: không phạt)
 *   HELPER_SCORE_PENALTY_PER_EXCESS   (mặc định 5 điểm/lần vượt)
 */

export interface HelperScoreConfig {
  windowDays: number;
  threshold: number;
  pointsPerExcess: number;
}

export const DEFAULT_HELPER_SCORE_CONFIG: HelperScoreConfig = {
  windowDays: 7,
  threshold: 3,
  pointsPerExcess: 5,
};

/** Trọng số duy nhất của điểm thợ (R41): Distance 40 / Rating 20 / Jobs 25 / Completion 15 */
export const HELPER_SCORE_WEIGHTS = {
  distance: 40,
  rating: 20,
  jobs: 25,
  completion: 15,
} as const;

/** Đọc cấu hình từ env (getter để hàm vẫn thuần & test được) */
export function helperScoreConfigFromEnv(
  get: (key: string) => string | undefined,
): HelperScoreConfig {
  const num = (key: string, def: number) => {
    const n = Number(get(key));
    return Number.isFinite(n) && n > 0 ? n : def;
  };
  return {
    ...DEFAULT_HELPER_SCORE_CONFIG,
    windowDays: num('HELPER_SCORE_CANCEL_WINDOW_DAYS', DEFAULT_HELPER_SCORE_CONFIG.windowDays),
    threshold: Math.floor(
      num('HELPER_SCORE_CANCEL_THRESHOLD', DEFAULT_HELPER_SCORE_CONFIG.threshold),
    ),
    pointsPerExcess: num(
      'HELPER_SCORE_PENALTY_PER_EXCESS',
      DEFAULT_HELPER_SCORE_CONFIG.pointsPerExcess,
    ),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Đếm số lần hủy trong cửa sổ trượt [now − windowDays, now] */
export function countCancellationsInWindow(
  timestamps: readonly (Date | string | number)[],
  now: Date,
  windowDays: number,
): number {
  const from = now.getTime() - windowDays * DAY_MS;
  let count = 0;
  for (const t of timestamps) {
    const ms = new Date(t).getTime();
    if (Number.isFinite(ms) && ms >= from && ms <= now.getTime()) count++;
  }
  return count;
}

/** Cắt bỏ các mốc hủy đã ra khỏi cửa sổ (giữ danh sách trên hồ sơ luôn gọn) */
export function pruneCancellationTimestamps<T extends Date | string | number>(
  timestamps: readonly T[],
  now: Date,
  windowDays: number,
): T[] {
  const from = now.getTime() - windowDays * DAY_MS;
  return timestamps.filter(t => {
    const ms = new Date(t).getTime();
    return Number.isFinite(ms) && ms >= from;
  });
}

/** Số lần hủy VƯỢT ngưỡng trong cửa sổ (≤ ngưỡng → 0) */
export function excessCancellations(
  countInWindow: number,
  config: HelperScoreConfig = DEFAULT_HELPER_SCORE_CONFIG,
): number {
  return Math.max(0, countInWindow - config.threshold);
}

/** Tổng điểm phạt trừ vào TỔNG điểm thợ */
export function cancellationPenaltyPoints(
  countInWindow: number,
  config: HelperScoreConfig = DEFAULT_HELPER_SCORE_CONFIG,
): number {
  return excessCancellations(countInWindow, config) * config.pointsPerExcess;
}

export type ScoreWarningLevel = 'none' | 'approaching' | 'penalized';

/**
 * Mức cảnh báo cho thợ:
 *  - penalized: đã vượt ngưỡng, đang bị trừ điểm
 *  - approaching: còn cách ngưỡng ≤ 1 lần hủy (count ≥ threshold − 1)
 */
export function scoreWarningLevel(
  countInWindow: number,
  config: HelperScoreConfig = DEFAULT_HELPER_SCORE_CONFIG,
): ScoreWarningLevel {
  if (countInWindow > config.threshold) return 'penalized';
  if (countInWindow >= config.threshold - 1) return 'approaching';
  return 'none';
}

/** Chuẩn hoá rating 0–5 về 0–1 — dùng chung cho mọi đường tính điểm. */
export function normalizeRating(rating?: number | null): number {
  return clamp(rating ?? 0, 0, 5) / 5;
}

/** Input duy nhất của công thức điểm thợ — cả gợi ý (matching) và xếp hạng admin đều dựng input này. */
export interface HelperScoreInput {
  distanceKm: number; // -1 = thiếu tọa độ tham chiếu (không cộng điểm khoảng cách)
  completedJobs: number; // số việc đã hoàn thành (tối đa 50 việc = 25đ)
  helperCancels: number; // tổng số đơn thợ tự hủy (cancelled_by_role = 'helper')
  rating?: number | null;
  cancellationsInWindow: number;
}

export interface HelperScoreBreakdown {
  distance: number;
  jobs: number;
  rating: number;
  completion: number;
}

export interface HelperScoreResult {
  total: number;
  breakdown: HelperScoreBreakdown;
  penaltyPoints: number;
  cancellationsInWindow: number;
  warningLevel: ScoreWarningLevel;
  reasons: string[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * Tỷ lệ hoàn thành (%) để lưu trên field `completion_rate` của HelperProfile:
 * chưa đủ 3 đơn quyết định (completed + thợ_tự_hủy < 3) → mặc định 50%.
 */
export function computeCompletionRatePercent(completedJobs: number, helperCancels: number): number {
  const safeCompleted = Math.max(0, Number.isFinite(completedJobs) ? completedJobs : 0);
  const safeCancels = Math.max(0, Number.isFinite(helperCancels) ? helperCancels : 0);
  const total = safeCompleted + safeCancels;
  if (total < 3) return 50;
  return round1(clamp((safeCompleted / total) * 100, 0, 100));
}

/**
 * CÔNG THỨC ĐIỂM THỢ DUY NHẤT (R41, thang 100):
 * tổng = Distance 40 + Jobs 25 + Rating 20 + Completion 15 − phạt hủy đơn (sàn 0).
 */
export function computeHelperScore(
  input: HelperScoreInput,
  config: HelperScoreConfig = DEFAULT_HELPER_SCORE_CONFIG,
): HelperScoreResult {
  const penaltyPoints = cancellationPenaltyPoints(input.cancellationsInWindow, config);
  const reasons: string[] = [];

  const hasCoords = input.distanceKm >= 0;
  // Chuẩn hoá khoảng cách về 0–1 (0km → 1.0, 20km → 0.0)
  const normDistance = hasCoords ? Math.max(0, 1 - input.distanceKm / 20) : 0;
  if (!hasCoords) reasons.push('Chưa có vị trí');
  else if (input.distanceKm <= 3) reasons.push(`Khoảng cách rất gần (${input.distanceKm}km)`);
  else reasons.push(`Cách ${input.distanceKm}km`);

  const safeCompleted = Math.max(0, Number.isFinite(input.completedJobs) ? input.completedJobs : 0);
  const safeCancels = Math.max(0, Number.isFinite(input.helperCancels) ? input.helperCancels : 0);
  const jobsScore = round1(clamp(Math.min(safeCompleted, 50) * 0.5, 0, HELPER_SCORE_WEIGHTS.jobs));
  if (safeCompleted > 0) reasons.push(`Đã hoàn thành ${safeCompleted} việc`);

  const normRating = normalizeRating(input.rating);
  if ((input.rating ?? 0) >= 4.8) reasons.push(`Uy tín cao: ★ ${(input.rating ?? 0).toFixed(1)}`);

  const totalDecisions = safeCompleted + safeCancels;
  const completionRaw =
    totalDecisions < 3
      ? HELPER_SCORE_WEIGHTS.completion * 0.5
      : clamp(
          (safeCompleted / totalDecisions) * HELPER_SCORE_WEIGHTS.completion,
          0,
          HELPER_SCORE_WEIGHTS.completion,
        );
  const completionScore = round1(completionRaw);

  const breakdown: HelperScoreBreakdown = {
    distance: round1(normDistance * HELPER_SCORE_WEIGHTS.distance),
    jobs: jobsScore,
    rating: round1(normRating * HELPER_SCORE_WEIGHTS.rating),
    completion: completionScore,
  };
  const base = breakdown.distance + breakdown.jobs + breakdown.rating + breakdown.completion;
  const total = round1(clamp(base - penaltyPoints, 0, 100));

  return {
    total,
    breakdown,
    penaltyPoints,
    cancellationsInWindow: input.cancellationsInWindow,
    warningLevel: scoreWarningLevel(input.cancellationsInWindow, config),
    reasons,
  };
}

export interface HelperProfileScoreSource {
  rating?: number | null;
  completed_jobs?: number | null;
  helperCancels?: number | null;
}

/** Đếm số đơn thợ tự hủy (`status = cancelled`, `cancelled_by_role = 'helper'`) cho 1 thợ. */
export async function countHelperSelfCancellations(
  jobModel: { countDocuments?: (filter: any) => any } | null | undefined,
  helperId: string | Types.ObjectId,
): Promise<number> {
  if (!jobModel || typeof jobModel.countDocuments !== 'function') return 0;
  const oid =
    helperId instanceof Types.ObjectId
      ? helperId
      : Types.ObjectId.isValid(helperId)
        ? new Types.ObjectId(helperId)
        : helperId;
  try {
    const q = jobModel.countDocuments({
      helper_id: oid,
      status: JobStatus.CANCELLED,
      cancelled_by_role: 'helper',
    });
    const res = typeof q?.exec === 'function' ? await q.exec() : await q;
    return Number.isFinite(Number(res)) ? Math.max(0, Number(res)) : 0;
  } catch {
    return 0;
  }
}

/** Đếm hàng loạt số đơn thợ tự hủy cho danh sách helper user_ids (dùng trong Top 3 / Export). */
export async function countHelperSelfCancellationsBatch(
  jobModel: { aggregate?: (pipeline: any[]) => any } | null | undefined,
  helperIds: readonly (string | Types.ObjectId)[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (!jobModel || typeof jobModel.aggregate !== 'function' || helperIds.length === 0) {
    return result;
  }
  const validOids: Types.ObjectId[] = [];
  for (const id of helperIds) {
    if (id instanceof Types.ObjectId) validOids.push(id);
    else if (typeof id === 'string' && Types.ObjectId.isValid(id)) {
      validOids.push(new Types.ObjectId(id));
    }
  }
  if (validOids.length === 0) return result;
  try {
    const agg = jobModel.aggregate([
      {
        $match: {
          helper_id: { $in: validOids },
          status: JobStatus.CANCELLED,
          cancelled_by_role: 'helper',
        },
      },
      { $group: { _id: '$helper_id', count: { $sum: 1 } } },
    ]);
    const rows = typeof agg?.exec === 'function' ? await agg.exec() : await agg;
    if (Array.isArray(rows)) {
      for (const r of rows) {
        if (r?._id) result.set(String(r._id), Number(r.count ?? 0));
      }
    }
  } catch {
    // fallback: 0
  }
  return result;
}

/**
 * Dựng input cho hàm chung từ hồ sơ thợ (đường admin / xếp hạng — KHÔNG có
 * đơn tham chiếu nên khoảng cách KHÔNG ĐO ĐƯỢC → distanceKm = −1 → 0đ khoảng
 * cách THEO THIẾT KẾ). Truyền `completed_jobs` từ hồ sơ và `helperCancels`
 * (đếm từ jobs: status = 'cancelled', cancelled_by_role = 'helper').
 */
export function helperScoreInputFromProfile(
  profile: HelperProfileScoreSource,
  cancellationsInWindow: number,
  helperCancels = profile.helperCancels ?? 0,
): HelperScoreInput {
  return {
    distanceKm: -1,
    completedJobs: Math.max(0, Number(profile.completed_jobs ?? 0) || 0),
    helperCancels: Math.max(0, Number(helperCancels ?? 0) || 0),
    rating: profile.rating ?? null,
    cancellationsInWindow,
  };
}
