import { Model, Types } from 'mongoose';
import { HelperProfileDocument } from '../schemas/helper-profile.schema';
import {
  HelperScoreConfig,
  computeCompletionRatePercent,
  computeHelperScore,
  countCancellationsInWindow,
  countHelperSelfCancellations,
  helperScoreConfigFromEnv,
  helperScoreInputFromProfile,
  pruneCancellationTimestamps,
} from './helper-score';

/**
 * R13-N2-I2 / R41 — lazy-refresh the stored score snapshot on read.
 *
 * Recomputes from the live profile, completed_jobs, job self-cancellations
 * (`cancelled_by_role = 'helper'`), and 7-day cancellation window on every read
 * and persists ONLY when something actually changed. Also keeps `completion_rate`
 * in sync. Callers must wrap in try/catch.
 */
export async function refreshHelperScoreSnapshot(args: {
  helperModel: Model<HelperProfileDocument>;
  jobModel?: { countDocuments?: (filter: any) => any };
  helperCancels?: number;
  helperId: string;
  config?: HelperScoreConfig;
  envGet?: (key: string) => string | undefined;
  now?: Date;
}): Promise<HelperProfileDocument | null> {
  const now = args.now ?? new Date();
  const config = args.config ?? helperScoreConfigFromEnv(args.envGet ?? (key => process.env[key]));

  const profile = await args.helperModel
    .findOne({ user_id: new Types.ObjectId(args.helperId) })
    .exec();
  if (!profile) return null;

  const pruned = pruneCancellationTimestamps(
    profile.cancellation_timestamps ?? [],
    now,
    config.windowDays,
  );
  const count = countCancellationsInWindow(pruned, now, config.windowDays);
  const helperCancels =
    args.helperCancels ?? (await countHelperSelfCancellations(args.jobModel, args.helperId));
  const result = computeHelperScore(
    helperScoreInputFromProfile(profile, count, helperCancels),
    config,
  );
  const nextCompletionRate = computeCompletionRatePercent(
    profile.completed_jobs ?? 0,
    helperCancels,
  );

  const breakdown = profile.score_breakdown as
    { distance: number; jobs: number; rating: number; completion: number } | null | undefined;
  const breakdownChanged =
    !breakdown ||
    breakdown.distance !== result.breakdown.distance ||
    breakdown.jobs !== result.breakdown.jobs ||
    breakdown.rating !== result.breakdown.rating ||
    breakdown.completion !== result.breakdown.completion;

  if (
    profile.performance_score !== result.total ||
    profile.penalty_points !== result.penaltyPoints ||
    profile.cancellations_last_7_days !== count ||
    profile.completion_rate !== nextCompletionRate ||
    breakdownChanged ||
    (profile.cancellation_timestamps?.length ?? 0) !== pruned.length
  ) {
    profile.cancellation_timestamps = pruned;
    profile.cancellations_last_7_days = count;
    profile.penalty_points = result.penaltyPoints;
    profile.performance_score = result.total;
    profile.score_breakdown = result.breakdown;
    profile.completion_rate = nextCompletionRate;
    profile.score_updated_at = now;
    await profile.save();
  }

  return profile;
}
