import mongoose, { Types } from 'mongoose';
import {
  ContractStatus,
  HelperStatus,
  JobStatus,
  PaymentStatus,
  TransactionStatus,
  VerificationStatus,
} from '@homemate/types';
import {
  computeCompletionRatePercent,
  computeHelperScore,
} from '../src/modules/helpers/utils/helper-score';
import {
  calculatePriceBreakdown,
  doesHelperMeetTier,
  HelperTierKey,
  normalizeRequestedTier,
  roundDistanceKm,
  TIER_CONFIG,
} from '../src/modules/jobs/utils/formula-pricing';
import { maskMongoUri, PROTECTED_REAL_PHONES, resolveMongoUri, SEED_TAG } from './demo-seed-shared';

const IS_DRY_RUN = process.argv.includes('--dry-run');
const EXPECTED_CURRENT_DEC_REV = 126_105_225;
const EXPECTED_TARGET_COUNT = 440;
const DEC_START_VN = new Date('2026-12-01T00:00:00+07:00');
const ACTIVE_SEED_STATUSES = [
  JobStatus.OPEN,
  JobStatus.CONFIRMED,
  JobStatus.HELPER_ON_THE_WAY,
  JobStatus.HELPER_ARRIVED,
  JobStatus.IN_PROGRESS,
] as const;

type PayMethod = 'wallet' | 'vietqr' | 'momo' | 'zalopay';

function formatMethodLabel(method: PayMethod): string {
  if (method === 'wallet') return '(WALLET)';
  if (method === 'vietqr') return 'qua VietQR';
  if (method === 'momo') return 'qua MoMo';
  return 'qua ZaloPay';
}

function normalizePayMethod(raw: unknown): PayMethod {
  if (raw === 'wallet' || raw === 'vietqr' || raw === 'momo' || raw === 'zalopay') {
    return raw;
  }
  return 'vietqr';
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeCompletedAtFromSchedule(job: any): Date {
  const prefDay =
    job.preferred_date instanceof Date
      ? job.preferred_date.toISOString().slice(0, 10)
      : '2026-12-11';
  const rawEnd = typeof job.preferred_time_end === 'string' ? job.preferred_time_end.trim() : '';
  const endHm = /^\d{2}:\d{2}$/.test(rawEnd) ? rawEnd : '17:00';
  const scheduledEnd = new Date(`${prefDay}T${endHm}:00+07:00`);
  const scheduledMs = Number.isFinite(scheduledEnd.getTime())
    ? scheduledEnd.getTime()
    : DEC_START_VN.getTime();
  const createdMs = job.created_at instanceof Date ? job.created_at.getTime() : scheduledMs;
  const updatedMs = job.updated_at instanceof Date ? job.updated_at.getTime() : createdMs;

  return new Date(
    Math.max(
      scheduledMs,
      createdMs + 20 * 60 * 1000,
      updatedMs + 10 * 60 * 1000,
      DEC_START_VN.getTime(),
    ),
  );
}

function computeScheduledStart(job: any, fallbackMs: number): Date {
  const prefDay =
    job.preferred_date instanceof Date ? job.preferred_date.toISOString().slice(0, 10) : null;
  const rawStart =
    typeof job.preferred_time_start === 'string' ? job.preferred_time_start.trim() : '';
  if (prefDay && /^\d{2}:\d{2}$/.test(rawStart)) {
    const d = new Date(`${prefDay}T${rawStart}:00+07:00`);
    if (Number.isFinite(d.getTime())) return d;
  }
  return new Date(fallbackMs);
}

async function computeDecemberRevenue(db: mongoose.mongo.Db) {
  const rows = await db
    .collection('transactions')
    .aggregate([
      {
        $match: {
          type: { $in: ['payment', 'refund', 'commission'] },
          status: TransactionStatus.SUCCESS,
          created_at: { $gte: DEC_START_VN },
        },
      },
      { $group: { _id: '$type', total: { $sum: '$amount' } } },
    ])
    .toArray();

  let payment = 0;
  let refund = 0;
  let commission = 0;
  for (const r of rows) {
    if (r._id === 'payment') payment = Number(r.total ?? 0);
    else if (r._id === 'refund') refund = Number(r.total ?? 0);
    else if (r._id === 'commission') commission = Number(r.total ?? 0);
  }
  return { payment, refund, commission, net: payment - refund - commission };
}

interface PreparedJobPlan {
  job: any;
  isOpenAssignment: boolean;
  assignedHelperUserId: Types.ObjectId;
  tier: HelperTierKey;
  distanceKm: number;
  laborCost: number;
  kmSurcharge: number;
  totalPrice: number;
  platformFee: number;
  helperReceives: number;
  completedAt: Date;
  confirmedAt: Date;
  chosenMethod: PayMethod;
  helperCoords: [number, number];
}

async function main(): Promise<void> {
  const uri = resolveMongoUri();
  console.log(`[${IS_DRY_RUN ? 'DRY-RUN' : 'APPLY'}] Connecting to MongoDB: ${maskMongoUri(uri)}`);
  await mongoose.connect(uri);

  try {
    const db = mongoose.connection.db;
    if (!db) throw new Error('MongoDB connection db handle is unavailable');

    const jobsCol = db.collection('jobs');
    const contractsCol = db.collection('contracts');
    const usersCol = db.collection('users');
    const helperProfilesCol = db.collection('helperprofiles');
    const customerProfilesCol = db.collection('customerprofiles');
    const walletsCol = db.collection('wallets');
    const transactionsCol = db.collection('transactions');
    const loyaltyAccountsCol = db.collection('loyaltyaccounts');
    const loyaltyTxCol = db.collection('loyaltytransactions');
    const servicesCol = db.collection('services');

    const [currentRev, decStatusRows, candidateJobs] = await Promise.all([
      computeDecemberRevenue(db),
      jobsCol
        .aggregate([
          { $match: { created_at: { $gte: DEC_START_VN } } },
          {
            $group: {
              _id: { status: '$status', is_seed: { $eq: ['$seed_tag', SEED_TAG] } },
              count: { $sum: 1 },
            },
          },
          { $sort: { '_id.status': 1 } },
        ])
        .toArray(),
      jobsCol
        .find({
          seed_tag: SEED_TAG,
          status: { $in: [...ACTIVE_SEED_STATUSES] },
          seed_rebalanced_at: { $exists: false },
        })
        .sort({ preferred_date: 1, created_at: 1, _id: 1 })
        .toArray(),
    ]);

    console.log('\n=== DECEMBER 2026 REVENUE BEFORE COMPLETE-REMAINING ===');
    console.log(
      `payment=${currentRev.payment.toLocaleString('en-US')}đ | refund=${currentRev.refund.toLocaleString('en-US')}đ | commission=${currentRev.commission.toLocaleString('en-US')}đ | net=${currentRev.net.toLocaleString('en-US')}đ`,
    );

    console.log('\n=== DECEMBER 2026 JOBS BY STATUS BEFORE ===');
    for (const row of decStatusRows) {
      console.log(
        `  - ${String(row._id.status).padEnd(18)} | seed=${row._id.is_seed} | count=${row.count}`,
      );
    }

    if (candidateJobs.length === 0) {
      console.log('\n=== REMAINING ACTIVE SEED JOBS ===');
      console.log('Matched: 0 (0 changes needed / already completed).');
      return;
    }

    if (Math.abs(currentRev.net - EXPECTED_CURRENT_DEC_REV) > 1_000_000) {
      throw new Error(
        `Current Dec net revenue ${currentRev.net} differs from expected ${EXPECTED_CURRENT_DEC_REV}; aborting.`,
      );
    }

    const rawCountsByStatus = new Map<string, number>();
    for (const j of candidateJobs) {
      rawCountsByStatus.set(j.status, (rawCountsByStatus.get(j.status) ?? 0) + 1);
    }
    console.log('\n=== CANDIDATE REMAINING ACTIVE SEED JOBS BY STATUS ===');
    for (const [st, cnt] of [...rawCountsByStatus.entries()].sort()) {
      console.log(`  - ${st.padEnd(18)}: ${cnt}`);
    }
    console.log(`Total raw candidates: ${candidateJobs.length}`);

    if (Math.abs(candidateJobs.length - EXPECTED_TARGET_COUNT) > 20) {
      throw new Error(
        `Expected around ${EXPECTED_TARGET_COUNT} remaining active seed jobs, found ${candidateJobs.length}. Aborting.`,
      );
    }

    const protectedUsers = await usersCol
      .find(
        { phone: { $in: [...PROTECTED_REAL_PHONES] } },
        { projection: { _id: 1, phone: 1, full_name: 1 } },
      )
      .toArray();
    const protectedUserIds = new Set(protectedUsers.map(u => String(u._id)));

    const [services, approvedSeedHelpers] = await Promise.all([
      servicesCol.find({}).toArray(),
      helperProfilesCol
        .find({
          seed_tag: SEED_TAG,
          status: HelperStatus.OFFLINE,
          verification_status: VerificationStatus.APPROVED,
        })
        .toArray(),
    ]);
    const serviceMap = new Map(services.map(s => [String(s._id), s]));

    const approvedSeedHelperUserIds = approvedSeedHelpers
      .map(h => h.user_id as Types.ObjectId)
      .filter(id => !protectedUserIds.has(String(id)));

    const jobCustomerIds = candidateJobs
      .map(j => j.customer_id)
      .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId);
    const jobExistingHelperIds = candidateJobs
      .map(j => j.helper_id)
      .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId);

    const allRelevantUserIds = [
      ...new Set(
        [...jobCustomerIds, ...jobExistingHelperIds, ...approvedSeedHelperUserIds].map(String),
      ),
    ].map(id => new Types.ObjectId(id));
    const allJobIds = candidateJobs.map(j => j._id as Types.ObjectId);

    const [
      users,
      helperProfiles,
      customerProfiles,
      wallets,
      loyaltyAccounts,
      existingContracts,
      existingPayTxs,
      selfCancelCounts,
    ] = await Promise.all([
      usersCol
        .find(
          { _id: { $in: allRelevantUserIds } },
          { projection: { _id: 1, phone: 1, full_name: 1, seed_tag: 1 } },
        )
        .toArray(),
      helperProfilesCol
        .find(
          {
            user_id: {
              $in: [
                ...new Set([...jobExistingHelperIds, ...approvedSeedHelperUserIds].map(String)),
              ].map(id => new Types.ObjectId(id)),
            },
          },
          {
            projection: {
              _id: 1,
              user_id: 1,
              status: 1,
              verification_status: 1,
              service_ids: 1,
              location: 1,
              rating: 1,
              completed_jobs: 1,
              cancellations_last_7_days: 1,
              performance_score: 1,
              seed_tag: 1,
            },
          },
        )
        .toArray(),
      customerProfilesCol
        .find(
          {
            user_id: {
              $in: [...new Set(jobCustomerIds.map(String))].map(id => new Types.ObjectId(id)),
            },
          },
          { projection: { _id: 1, user_id: 1, preferred_payment_method: 1, seed_tag: 1 } },
        )
        .toArray(),
      walletsCol
        .find(
          { user_id: { $in: allRelevantUserIds } },
          { projection: { _id: 1, user_id: 1, balance: 1, total_earned: 1, seed_tag: 1 } },
        )
        .toArray(),
      loyaltyAccountsCol
        .find(
          {
            user_id: {
              $in: [...new Set(jobCustomerIds.map(String))].map(id => new Types.ObjectId(id)),
            },
          },
          {
            projection: { _id: 1, user_id: 1, points_balance: 1, lifetime_points: 1, seed_tag: 1 },
          },
        )
        .toArray(),
      contractsCol
        .find({ job_id: { $in: allJobIds } }, { projection: { _id: 1, job_id: 1, seed_tag: 1 } })
        .toArray(),
      transactionsCol
        .find(
          { job_id: { $in: allJobIds }, type: { $in: ['payment', 'earning'] } },
          { projection: { job_id: 1, type: 1 } },
        )
        .toArray(),
      jobsCol
        .aggregate([
          {
            $match: {
              status: JobStatus.CANCELLED,
              cancelled_by_role: 'helper',
              helper_id: {
                $in: [
                  ...new Set([...jobExistingHelperIds, ...approvedSeedHelperUserIds].map(String)),
                ].map(id => new Types.ObjectId(id)),
              },
            },
          },
          { $group: { _id: '$helper_id', count: { $sum: 1 } } },
        ])
        .toArray(),
    ]);

    const userMap = new Map(users.map(u => [String(u._id), u]));
    const helperProfileMap = new Map(helperProfiles.map(hp => [String(hp.user_id), hp]));
    const customerProfileMap = new Map(customerProfiles.map(cp => [String(cp.user_id), cp]));
    const walletMap = new Map(wallets.map(w => [String(w.user_id), w]));
    const existingContractSet = new Set(existingContracts.map(c => String(c.job_id)));
    const existingTxSet = new Set(existingPayTxs.map(t => `${String(t.job_id)}:${t.type}`));
    const selfCancelMap = new Map(selfCancelCounts.map(r => [String(r._id), Number(r.count ?? 0)]));

    // Build pool of verified offline seeded helpers for assigning to `open` jobs
    const openHelperPool = approvedSeedHelpers
      .filter(hp => {
        const u = userMap.get(String(hp.user_id));
        const w = walletMap.get(String(hp.user_id));
        return (
          u?.seed_tag === SEED_TAG &&
          w?.seed_tag === SEED_TAG &&
          !(PROTECTED_REAL_PHONES as readonly string[]).includes(String(u?.phone ?? '')) &&
          Array.isArray(hp.location?.coordinates) &&
          hp.location.coordinates.length === 2
        );
      })
      .sort((a, b) => String(a._id).localeCompare(String(b._id)));

    const openLoadCount = new Map<string, number>();

    let protectedSkippedCount = 0;
    let unassignableOpenCount = 0;
    const customerWalletSimulated = new Map<string, number>();
    for (const w of wallets) {
      customerWalletSimulated.set(String(w.user_id), Number(w.balance ?? 0));
    }

    const plans: PreparedJobPlan[] = [];
    const selectedByStatus = new Map<string, { count: number; added: number }>();

    for (const job of candidateJobs) {
      const custIdStr = String(job.customer_id);
      const existingHelperIdStr = job.helper_id ? String(job.helper_id) : null;

      if (
        protectedUserIds.has(custIdStr) ||
        (existingHelperIdStr !== null && protectedUserIds.has(existingHelperIdStr))
      ) {
        protectedSkippedCount++;
        continue;
      }

      const custUser = userMap.get(custIdStr);
      const custProfile = customerProfileMap.get(custIdStr);
      const custWallet = walletMap.get(custIdStr);

      if (
        custUser?.seed_tag !== SEED_TAG ||
        custProfile?.seed_tag !== SEED_TAG ||
        custWallet?.seed_tag !== SEED_TAG
      ) {
        throw new Error(`Job ${String(job._id)} has non-seed customer profile/wallet.`);
      }

      if (
        existingTxSet.has(`${String(job._id)}:payment`) ||
        existingTxSet.has(`${String(job._id)}:earning`)
      ) {
        throw new Error(`Job ${String(job._id)} already has payment/earning transactions.`);
      }

      let isOpenAssignment = false;
      let assignedHelperProfile: any = null;
      let distanceKm = Number(job.distance_km ?? 2);
      let laborCost = Number(job.labor_cost ?? 0);
      let kmSurcharge = Number(job.km_surcharge ?? 0);
      let totalPrice = Number(job.total_price ?? 0);
      let platformFee = Number(job.platform_fee ?? 0);
      let helperReceives = Number(job.helper_receives ?? 0);
      let tier = normalizeRequestedTier(job.pricing_tier ?? job.requested_tier);

      if (job.status === JobStatus.OPEN) {
        isOpenAssignment = true;
        const coords = job.address?.location?.coordinates;
        if (!Array.isArray(coords) || coords.length !== 2) {
          unassignableOpenCount++;
          continue;
        }
        const jobLng = Number(coords[0]);
        const jobLat = Number(coords[1]);
        const reqTier = normalizeRequestedTier(job.requested_tier);
        const serviceIdStr = String(job.service_id);

        const ranked = openHelperPool
          .map(hp => {
            const hCoords = hp.location.coordinates as [number, number];
            const dist = haversineKm(jobLat, jobLng, Number(hCoords[1]), Number(hCoords[0]));
            const hCancels = selfCancelMap.get(String(hp.user_id)) ?? 0;
            const totalScoreAtDist = computeHelperScore({
              distanceKm: dist,
              completedJobs: Number(hp.completed_jobs ?? 0),
              helperCancels: hCancels,
              rating: Number(hp.rating ?? 0),
              cancellationsInWindow: Number(hp.cancellations_last_7_days ?? 0),
            }).total;
            const supportsService =
              Array.isArray(hp.service_ids) &&
              hp.service_ids.some((sid: any) => String(sid) === serviceIdStr);
            const meetsTier = doesHelperMeetTier(totalScoreAtDist, reqTier);
            return {
              hp,
              dist,
              supportsService,
              meetsTier,
              load: openLoadCount.get(String(hp.user_id)) ?? 0,
            };
          })
          .filter(c => c.supportsService && c.meetsTier && c.dist <= 20)
          .sort((a, b) => a.load - b.load || a.dist - b.dist);

        // Fallback if strict service match has 0 candidates within 20km: still require offline + KYC + tier
        const picked =
          ranked[0] ??
          openHelperPool
            .map(hp => {
              const hCoords = hp.location.coordinates as [number, number];
              const dist = haversineKm(jobLat, jobLng, Number(hCoords[1]), Number(hCoords[0]));
              const hCancels = selfCancelMap.get(String(hp.user_id)) ?? 0;
              const totalScoreAtDist = computeHelperScore({
                distanceKm: dist,
                completedJobs: Number(hp.completed_jobs ?? 0),
                helperCancels: hCancels,
                rating: Number(hp.rating ?? 0),
                cancellationsInWindow: Number(hp.cancellations_last_7_days ?? 0),
              }).total;
              return {
                hp,
                dist,
                meetsTier: doesHelperMeetTier(totalScoreAtDist, reqTier),
                load: openLoadCount.get(String(hp.user_id)) ?? 0,
              };
            })
            .filter(c => c.meetsTier && c.dist <= 20)
            .sort((a, b) => a.load - b.load || a.dist - b.dist)[0];

        if (!picked) {
          unassignableOpenCount++;
          continue;
        }

        assignedHelperProfile = picked.hp;
        const uidStr = String(assignedHelperProfile.user_id);
        openLoadCount.set(uidStr, (openLoadCount.get(uidStr) ?? 0) + 1);

        const service = serviceMap.get(serviceIdStr);
        if (!service) {
          throw new Error(`Service ${serviceIdStr} not found for open job ${String(job._id)}.`);
        }
        const safeDist = roundDistanceKm(picked.dist) ?? 2.0;
        const price = calculatePriceBreakdown({
          service: service as Record<string, any>,
          job: {
            service_id: job.service_id,
            preferred_time_start: job.preferred_time_start,
            preferred_time_end: job.preferred_time_end,
            estimated_duration: job.estimated_duration,
            unit_quantity: job.unit_quantity,
            is_warranty: Boolean(job.is_warranty),
          },
          tier: reqTier,
          distanceKm: safeDist,
          distanceEstimated: false,
        });
        tier = reqTier;
        distanceKm = price.distance_km ?? safeDist;
        laborCost = price.labor_cost;
        kmSurcharge = price.km_surcharge;
        totalPrice = price.total_price;
        platformFee = price.platform_fee;
        helperReceives = price.helper_receives;
      } else {
        if (!existingHelperIdStr) {
          throw new Error(`Non-open job ${String(job._id)} (${job.status}) has no helper_id.`);
        }
        assignedHelperProfile = helperProfileMap.get(existingHelperIdStr);
        const helperUser = userMap.get(existingHelperIdStr);
        const helperWallet = walletMap.get(existingHelperIdStr);
        if (
          assignedHelperProfile?.seed_tag !== SEED_TAG ||
          helperUser?.seed_tag !== SEED_TAG ||
          helperWallet?.seed_tag !== SEED_TAG
        ) {
          throw new Error(`Job ${String(job._id)} references non-seed helper/wallet.`);
        }
        if (assignedHelperProfile.verification_status !== VerificationStatus.APPROVED) {
          throw new Error(
            `Helper ${existingHelperIdStr} on job ${String(job._id)} is not KYC approved.`,
          );
        }
        if (totalPrice <= 0 || helperReceives <= 0) {
          throw new Error(`Job ${String(job._id)} missing total_price/helper_receives.`);
        }
      }

      const completedAt = computeCompletedAtFromSchedule(job);
      const createdMs =
        job.created_at instanceof Date
          ? job.created_at.getTime()
          : completedAt.getTime() - 2 * 3600000;
      const confirmedAt = new Date(
        Math.min(completedAt.getTime() - 60 * 1000, createdMs + 10 * 60 * 1000),
      );

      let chosenMethod = normalizePayMethod(custProfile.preferred_payment_method);
      const curCustBal = customerWalletSimulated.get(custIdStr) ?? 0;
      if (chosenMethod === 'wallet') {
        if (curCustBal < totalPrice) {
          chosenMethod = 'vietqr';
        } else {
          customerWalletSimulated.set(custIdStr, curCustBal - totalPrice);
        }
      }

      const hCoordsRaw = assignedHelperProfile.location?.coordinates;
      const helperCoords: [number, number] =
        Array.isArray(hCoordsRaw) && hCoordsRaw.length === 2
          ? [Number(hCoordsRaw[0]), Number(hCoordsRaw[1])]
          : [108.2022, 16.0544];

      plans.push({
        job,
        isOpenAssignment,
        assignedHelperUserId: assignedHelperProfile.user_id as Types.ObjectId,
        tier,
        distanceKm,
        laborCost,
        kmSurcharge,
        totalPrice,
        platformFee,
        helperReceives,
        completedAt,
        confirmedAt,
        chosenMethod,
        helperCoords,
      });

      const curSt = selectedByStatus.get(job.status) ?? { count: 0, added: 0 };
      curSt.count += 1;
      curSt.added += totalPrice;
      selectedByStatus.set(job.status, curSt);
    }

    const totalAdded = plans.reduce((sum, p) => sum + p.totalPrice, 0);
    const projectedRev = currentRev.net + totalAdded;

    console.log('\n=== COMPLETE-REMAINING PLAN SUMMARY ===');
    for (const [st, info] of [...selectedByStatus.entries()].sort()) {
      console.log(
        `  - ${st.padEnd(18)}: ${info.count} jobs (+${info.added.toLocaleString('en-US')}đ)`,
      );
    }
    console.log(`Total jobs to complete           : ${plans.length}`);
    console.log(`Protected real account skipped   : ${protectedSkippedCount}`);
    console.log(`Unassignable open jobs kept      : ${unassignableOpenCount}`);
    console.log(`Current Dec revenue              : ${currentRev.net.toLocaleString('en-US')}đ`);
    console.log(`Added Dec revenue                : ${totalAdded.toLocaleString('en-US')}đ`);
    console.log(`Projected Dec revenue            : ${projectedRev.toLocaleString('en-US')}đ`);

    if (IS_DRY_RUN) {
      console.log('\n[DRY-RUN] No database changes made.');
      return;
    }

    const now = new Date();
    const customerWalletRunning = new Map(
      wallets.map(w => [String(w.user_id), Number(w.balance ?? 0)]),
    );
    const helperWalletRunning = new Map(
      wallets.map(w => [String(w.user_id), Number(w.balance ?? 0)]),
    );
    const loyaltyRunning = new Map(
      loyaltyAccounts.map(la => [String(la.user_id), Number(la.points_balance ?? 0)]),
    );

    const newContracts: any[] = [];
    const newTransactions: any[] = [];
    const newLoyaltyTxs: any[] = [];
    const helperDelta = new Map<string, { jobs: number; earned: number }>();
    const customerDelta = new Map<
      string,
      { jobs: number; spent: number; walletDebit: number; loyaltyPts: number }
    >();

    let jobsUpdated = 0;
    let contractsUpdated = 0;

    for (const plan of plans) {
      const { job, assignedHelperUserId, completedAt, confirmedAt, chosenMethod } = plan;
      const jobId = job._id as Types.ObjectId;
      const custIdStr = String(job.customer_id);
      const helperIdStr = String(assignedHelperUserId);
      const tierInfo = TIER_CONFIG[plan.tier];

      // Build missing status trail chronologically ending at completedAt
      const existingEvents: any[] = Array.isArray(job.events) ? [...job.events] : [];
      const hasEventStatus = (st: string) => existingEvents.some(e => e?.status === st);
      const cMs = completedAt.getTime();
      const eventsToPush: any[] = [];

      if (!hasEventStatus(JobStatus.CONFIRMED)) {
        eventsToPush.push({
          status: JobStatus.CONFIRMED,
          note: 'Hệ thống ghép thợ tự động (Hungarian)',
          actor_id: assignedHelperUserId,
          actor_role: 'system',
          timestamp: confirmedAt,
        });
      }
      if (!hasEventStatus(JobStatus.HELPER_ON_THE_WAY)) {
        eventsToPush.push({
          status: JobStatus.HELPER_ON_THE_WAY,
          note: 'Thợ bắt đầu di chuyển',
          actor_id: assignedHelperUserId,
          actor_role: 'helper',
          timestamp: new Date(Math.max(confirmedAt.getTime() + 60000, cMs - 3 * 3600000)),
        });
      }
      if (!hasEventStatus(JobStatus.HELPER_ARRIVED)) {
        eventsToPush.push({
          status: JobStatus.HELPER_ARRIVED,
          note: 'Thợ đã đến điểm hẹn',
          actor_id: assignedHelperUserId,
          actor_role: 'helper',
          timestamp: new Date(Math.max(confirmedAt.getTime() + 120000, cMs - 2 * 3600000)),
        });
      }
      if (!hasEventStatus(JobStatus.IN_PROGRESS)) {
        eventsToPush.push({
          status: JobStatus.IN_PROGRESS,
          note: 'Thợ bắt đầu làm việc',
          actor_id: assignedHelperUserId,
          actor_role: 'helper',
          timestamp: new Date(Math.max(confirmedAt.getTime() + 180000, cMs - 110 * 60000)),
        });
      }
      if (!hasEventStatus(JobStatus.PENDING_REVIEW)) {
        eventsToPush.push({
          status: JobStatus.PENDING_REVIEW,
          note: 'Thợ hoàn thành và gửi nghiệm thu',
          actor_id: assignedHelperUserId,
          actor_role: 'helper',
          timestamp: new Date(Math.max(confirmedAt.getTime() + 240000, cMs - 15 * 60000)),
        });
      }
      eventsToPush.push({
        status: JobStatus.COMPLETED,
        note: 'Khách hàng xác nhận nghiệm thu',
        actor_id: job.customer_id,
        actor_role: 'customer',
        timestamp: completedAt,
      });

      const updateFields: Record<string, any> = {
        status: JobStatus.COMPLETED,
        payment_status: PaymentStatus.PAID,
        paid_amount: plan.totalPrice,
        payment_method: chosenMethod,
        completion_notes:
          job.completion_notes || 'Đã hoàn thành sạch sẽ theo đúng yêu cầu khách hàng.',
        review_reminder_sent: true,
        completed_at: completedAt,
        updated_at: completedAt,
        seed_rebalanced_at: now,
      };

      if (plan.isOpenAssignment) {
        updateFields.helper_id = assignedHelperUserId;
        updateFields.acceptances = [
          { helper_id: assignedHelperUserId, accepted_at: confirmedAt, status: 'selected' },
        ];
        updateFields.interested_helpers = [
          { helper_id: assignedHelperUserId, registered_at: confirmedAt },
        ];
        updateFields.labor_cost = plan.laborCost;
        updateFields.km_surcharge = plan.kmSurcharge;
        updateFields.distance_km = plan.distanceKm;
        updateFields.distance_estimated = false;
        updateFields.total_price = plan.totalPrice;
        updateFields.platform_fee = plan.platformFee;
        updateFields.helper_receives = plan.helperReceives;
        updateFields.pricing_tier = tierInfo.tier;
        updateFields.tier_multiplier = tierInfo.multiplier;
        updateFields.live_helper_location = {
          lat: plan.helperCoords[1],
          lng: plan.helperCoords[0],
          accuracy: 15,
          recorded_at: new Date(
            Math.max(confirmedAt.getTime() + 120000, cMs - 2 * 3600000),
          ).getTime(),
          helper_id: helperIdStr,
        };
      }

      const jobRes = await jobsCol.updateOne(
        {
          _id: jobId,
          seed_tag: SEED_TAG,
          status: job.status,
          seed_rebalanced_at: { $exists: false },
        },
        {
          $set: updateFields,
          $push: { events: { $each: eventsToPush } } as any,
        },
      );

      if (jobRes.modifiedCount !== 1) {
        throw new Error(`Atomic update failed for job ${String(jobId)} (${job.status}).`);
      }
      jobsUpdated++;

      if (existingContractSet.has(String(jobId))) {
        const cRes = await contractsCol.updateOne(
          { job_id: jobId, seed_tag: SEED_TAG },
          {
            $set: {
              status: ContractStatus.COMPLETED,
              completed_at: completedAt,
              updated_at: completedAt,
              seed_rebalanced_at: now,
            },
          },
        );
        contractsUpdated += cRes.modifiedCount;
      } else {
        newContracts.push({
          _id: new Types.ObjectId(),
          job_id: jobId,
          customer_id: job.customer_id,
          helper_id: assignedHelperUserId,
          status: ContractStatus.COMPLETED,
          labor_cost: plan.laborCost,
          materials_cost: 0,
          total_price: plan.totalPrice,
          platform_fee: plan.platformFee,
          helper_receives: plan.helperReceives,
          warranty_days: 7,
          scheduled_at: computeScheduledStart(job, confirmedAt.getTime()),
          before_photos: [],
          after_photos: [],
          amendments: [],
          signed_by_customer_at: confirmedAt,
          signed_by_helper_at: confirmedAt,
          completed_at: completedAt,
          created_at: confirmedAt,
          updated_at: completedAt,
          seed_tag: SEED_TAG,
          seed_rebalanced_at: now,
        });
      }

      const custBefore = customerWalletRunning.get(custIdStr) ?? 0;
      const custAfter = chosenMethod === 'wallet' ? custBefore - plan.totalPrice : custBefore;
      customerWalletRunning.set(custIdStr, custAfter);

      const custWalletDoc = walletMap.get(custIdStr)!;
      newTransactions.push({
        _id: new Types.ObjectId(),
        wallet_id: custWalletDoc._id,
        user_id: job.customer_id,
        job_id: jobId,
        type: 'payment',
        status: TransactionStatus.SUCCESS,
        amount: plan.totalPrice,
        balance_before: custBefore,
        balance_after: custAfter,
        description: `Thanh toán cho công việc #${String(jobId).slice(-6)} ${formatMethodLabel(chosenMethod)}`,
        reference: `PAY-SEED-${String(jobId).slice(-8)}`,
        metadata: {
          payment_method: chosenMethod,
          job_id: String(jobId),
          ...(chosenMethod !== 'wallet' ? { simulated: false } : {}),
        },
        created_at: completedAt,
        seed_tag: SEED_TAG,
        seed_rebalanced_at: now,
      });

      const helperBefore = helperWalletRunning.get(helperIdStr) ?? 0;
      const helperAfter = helperBefore + plan.helperReceives;
      helperWalletRunning.set(helperIdStr, helperAfter);

      const helperWalletDoc = walletMap.get(helperIdStr)!;
      newTransactions.push({
        _id: new Types.ObjectId(),
        wallet_id: helperWalletDoc._id,
        user_id: assignedHelperUserId,
        job_id: jobId,
        type: 'earning',
        status: TransactionStatus.SUCCESS,
        amount: plan.helperReceives,
        balance_before: helperBefore,
        balance_after: helperAfter,
        description: `Thu nhập từ công việc #${String(jobId).slice(-6)}`,
        reference: `EARN-SEED-${String(jobId).slice(-8)}`,
        metadata: { simulated: false },
        created_at: completedAt,
        seed_tag: SEED_TAG,
        seed_rebalanced_at: now,
      });

      const hD = helperDelta.get(helperIdStr) ?? { jobs: 0, earned: 0 };
      hD.jobs += 1;
      hD.earned += plan.helperReceives;
      helperDelta.set(helperIdStr, hD);

      const earnPts = Math.floor(plan.totalPrice / 10000);
      const cD = customerDelta.get(custIdStr) ?? {
        jobs: 0,
        spent: 0,
        walletDebit: 0,
        loyaltyPts: 0,
      };
      cD.jobs += 1;
      cD.spent += plan.totalPrice;
      if (chosenMethod === 'wallet') cD.walletDebit += plan.totalPrice;
      cD.loyaltyPts += earnPts;
      customerDelta.set(custIdStr, cD);

      if (earnPts > 0) {
        const nextPts = (loyaltyRunning.get(custIdStr) ?? 0) + earnPts;
        loyaltyRunning.set(custIdStr, nextPts);
        newLoyaltyTxs.push({
          _id: new Types.ObjectId(),
          user_id: job.customer_id,
          type: 'earn',
          points: earnPts,
          job_id: jobId,
          balance_after: nextPts,
          note: `Tích điểm từ đơn #${String(jobId).slice(-6)}`,
          created_at: completedAt,
          updated_at: completedAt,
          seed_tag: SEED_TAG,
          seed_rebalanced_at: now,
        });
      }
    }

    if (newContracts.length > 0) {
      await contractsCol.insertMany(newContracts, { ordered: false });
    }
    if (newTransactions.length > 0) {
      await transactionsCol.insertMany(newTransactions, { ordered: false });
    }
    if (newLoyaltyTxs.length > 0) {
      await loyaltyTxCol.insertMany(newLoyaltyTxs, { ordered: false });
    }

    for (const [helperIdStr, delta] of helperDelta.entries()) {
      const hObjId = new Types.ObjectId(helperIdStr);
      const hp = helperProfileMap.get(helperIdStr)!;
      const newCompleted = Number(hp.completed_jobs ?? 0) + delta.jobs;
      const helperCancels = selfCancelMap.get(helperIdStr) ?? 0;
      const newCompRate = computeCompletionRatePercent(newCompleted, helperCancels);

      await Promise.all([
        walletsCol.updateOne(
          { user_id: hObjId, seed_tag: SEED_TAG },
          {
            $inc: { balance: delta.earned, total_earned: delta.earned },
            $set: { updated_at: now },
          },
        ),
        helperProfilesCol.updateOne(
          { user_id: hObjId, seed_tag: SEED_TAG },
          {
            $inc: { completed_jobs: delta.jobs },
            $set: { completion_rate: newCompRate, updated_at: now },
          },
        ),
      ]);
    }

    for (const [custIdStr, delta] of customerDelta.entries()) {
      const cObjId = new Types.ObjectId(custIdStr);
      const ops: Promise<any>[] = [
        customerProfilesCol.updateOne(
          { user_id: cObjId, seed_tag: SEED_TAG },
          {
            $inc: { completed_jobs: delta.jobs, total_spent: delta.spent },
            $set: { updated_at: now },
          },
        ),
      ];
      if (delta.walletDebit > 0) {
        ops.push(
          walletsCol.updateOne(
            { user_id: cObjId, seed_tag: SEED_TAG },
            { $inc: { balance: -delta.walletDebit }, $set: { updated_at: now } },
          ),
        );
      }
      if (delta.loyaltyPts > 0) {
        ops.push(
          loyaltyAccountsCol.updateOne(
            { user_id: cObjId, seed_tag: SEED_TAG },
            {
              $inc: { points_balance: delta.loyaltyPts, lifetime_points: delta.loyaltyPts },
              $set: { updated_at: now },
            },
          ),
        );
      }
      await Promise.all(ops);
    }

    const afterRev = await computeDecemberRevenue(db);
    console.log('\n=== APPLY RESULT ===');
    console.log(`Jobs updated to completed+paid : ${jobsUpdated}`);
    console.log(`Contracts updated              : ${contractsUpdated}`);
    console.log(`Contracts created (open jobs)  : ${newContracts.length}`);
    console.log(`Transactions inserted          : ${newTransactions.length}`);
    console.log(`Loyalty tx inserted            : ${newLoyaltyTxs.length}`);
    console.log(`Helpers updated                : ${helperDelta.size}`);
    console.log(`Customers updated              : ${customerDelta.size}`);
    console.log(`Dec net revenue AFTER          : ${afterRev.net.toLocaleString('en-US')}đ`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(err => {
  console.error('complete-remaining-seed-jobs failed:', err);
  process.exit(1);
});
