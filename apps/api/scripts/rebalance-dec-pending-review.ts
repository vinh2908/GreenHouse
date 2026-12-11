import mongoose, { Types } from 'mongoose';
import { ContractStatus, JobStatus, PaymentStatus, TransactionStatus } from '@homemate/types';
import { maskMongoUri, PROTECTED_REAL_PHONES, resolveMongoUri, SEED_TAG } from './demo-seed-shared';

const IS_DRY_RUN = process.argv.includes('--dry-run');
const EXPECTED_CURRENT_DEC_REV = 73_297_550;
const DEC_START_VN = new Date('2026-12-01T00:00:00+07:00');
const EXPECTED_TARGET_COUNT = 120;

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

function computeSafeCompletedAt(job: any, now: Date): Date {
  const updatedMs = job.updated_at instanceof Date ? job.updated_at.getTime() : 0;
  const createdMs = job.created_at instanceof Date ? job.created_at.getTime() : 0;
  const baseMs = Math.max(updatedMs, createdMs, DEC_START_VN.getTime());
  const candidateMs = Math.min(now.getTime() - 60 * 1000, baseMs + 25 * 60 * 1000);
  return new Date(Math.max(baseMs, candidateMs));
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
      { $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } },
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
  return {
    payment,
    refund,
    commission,
    net: payment - refund - commission,
  };
}

async function main(): Promise<void> {
  const uri = resolveMongoUri();
  console.log(`[${IS_DRY_RUN ? 'DRY-RUN' : 'APPLY'}] Connecting to MongoDB: ${maskMongoUri(uri)}`);
  await mongoose.connect(uri);

  try {
    const db = mongoose.connection.db;
    if (!db) {
      throw new Error('MongoDB connection db handle is unavailable');
    }

    const jobsCol = db.collection('jobs');
    const contractsCol = db.collection('contracts');
    const usersCol = db.collection('users');
    const helperProfilesCol = db.collection('helperprofiles');
    const customerProfilesCol = db.collection('customerprofiles');
    const walletsCol = db.collection('wallets');
    const transactionsCol = db.collection('transactions');
    const loyaltyAccountsCol = db.collection('loyaltyaccounts');
    const loyaltyTxCol = db.collection('loyaltytransactions');

    const currentRev = await computeDecemberRevenue(db);
    const decStatusRows = await jobsCol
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
      .toArray();

    console.log('\n=== DECEMBER 2026 REVENUE BEFORE REBALANCE ===');
    console.log(
      `payment=${currentRev.payment.toLocaleString('en-US')}đ | refund=${currentRev.refund.toLocaleString('en-US')}đ | commission=${currentRev.commission.toLocaleString('en-US')}đ | net=${currentRev.net.toLocaleString('en-US')}đ`,
    );

    console.log('\n=== DECEMBER 2026 JOBS BY STATUS BEFORE REBALANCE ===');
    for (const row of decStatusRows) {
      console.log(
        `  - ${String(row._id.status).padEnd(18)} | seed=${row._id.is_seed} | count=${row.count}`,
      );
    }

    const candidateJobs = await jobsCol
      .find({
        seed_tag: SEED_TAG,
        status: JobStatus.PENDING_REVIEW,
        seed_rebalanced_at: { $exists: false },
      })
      .sort({ preferred_date: 1, created_at: 1, _id: 1 })
      .toArray();

    if (candidateJobs.length === 0) {
      console.log('\n=== ELIGIBLE PENDING_REVIEW SEED JOBS ===');
      console.log('Matched: 0 (0 changes needed / already rebalanced).');
      return;
    }

    if (IS_DRY_RUN && Math.abs(currentRev.net - EXPECTED_CURRENT_DEC_REV) > 1_000_000) {
      throw new Error(
        `Current Dec net revenue ${currentRev.net} differs noticeably from expected ${EXPECTED_CURRENT_DEC_REV}; aborting.`,
      );
    }

    const customerIds = [
      ...new Set(
        candidateJobs
          .map(j => j.customer_id)
          .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId)
          .map(id => String(id)),
      ),
    ].map(id => new Types.ObjectId(id));

    const helperIds = [
      ...new Set(
        candidateJobs
          .map(j => j.helper_id)
          .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId)
          .map(id => String(id)),
      ),
    ].map(id => new Types.ObjectId(id));

    const allUserIds = [...new Set([...customerIds, ...helperIds].map(String))].map(
      id => new Types.ObjectId(id),
    );
    const jobIds = candidateJobs.map(j => j._id as Types.ObjectId);

    const [
      users,
      helperProfiles,
      customerProfiles,
      wallets,
      loyaltyAccounts,
      existingPayTxs,
      existingContracts,
    ] = await Promise.all([
      usersCol
        .find(
          { _id: { $in: allUserIds } },
          { projection: { _id: 1, phone: 1, full_name: 1, seed_tag: 1 } },
        )
        .toArray(),
      helperProfilesCol
        .find(
          { user_id: { $in: helperIds } },
          {
            projection: {
              _id: 1,
              user_id: 1,
              verification_status: 1,
              completed_jobs: 1,
              seed_tag: 1,
            },
          },
        )
        .toArray(),
      customerProfilesCol
        .find(
          { user_id: { $in: customerIds } },
          { projection: { _id: 1, user_id: 1, preferred_payment_method: 1, seed_tag: 1 } },
        )
        .toArray(),
      walletsCol
        .find(
          { user_id: { $in: allUserIds } },
          { projection: { _id: 1, user_id: 1, balance: 1, total_earned: 1, seed_tag: 1 } },
        )
        .toArray(),
      loyaltyAccountsCol
        .find(
          { user_id: { $in: customerIds } },
          {
            projection: { _id: 1, user_id: 1, points_balance: 1, lifetime_points: 1, seed_tag: 1 },
          },
        )
        .toArray(),
      transactionsCol
        .find(
          { job_id: { $in: jobIds }, type: { $in: ['payment', 'earning'] } },
          { projection: { job_id: 1, type: 1 } },
        )
        .toArray(),
      contractsCol
        .find({ job_id: { $in: jobIds } }, { projection: { _id: 1, job_id: 1, seed_tag: 1 } })
        .toArray(),
    ]);

    const userMap = new Map(users.map(u => [String(u._id), u]));
    const helperProfileMap = new Map(helperProfiles.map(hp => [String(hp.user_id), hp]));
    const customerProfileMap = new Map(customerProfiles.map(cp => [String(cp.user_id), cp]));
    const walletMap = new Map(wallets.map(w => [String(w.user_id), w]));
    const loyaltyMap = new Map(loyaltyAccounts.map(la => [String(la.user_id), la]));
    const existingContractSet = new Set(existingContracts.map(c => String(c.job_id)));
    const existingTxSet = new Set(existingPayTxs.map(t => `${String(t.job_id)}:${t.type}`));

    let protectedHits = 0;
    const eligibleJobs: any[] = [];
    const byPrefDate = new Map<string, { count: number; added: number }>();

    for (const job of candidateJobs) {
      const custUser = userMap.get(String(job.customer_id));
      const helperUser = userMap.get(String(job.helper_id));
      const helperProfile = helperProfileMap.get(String(job.helper_id));
      const custProfile = customerProfileMap.get(String(job.customer_id));
      const custWallet = walletMap.get(String(job.customer_id));
      const helperWallet = walletMap.get(String(job.helper_id));

      const custPhone = String(custUser?.phone ?? '');
      const helperPhone = String(helperUser?.phone ?? '');
      if (
        (PROTECTED_REAL_PHONES as readonly string[]).includes(custPhone) ||
        (PROTECTED_REAL_PHONES as readonly string[]).includes(helperPhone)
      ) {
        protectedHits++;
        continue;
      }

      if (
        custUser?.seed_tag !== SEED_TAG ||
        helperUser?.seed_tag !== SEED_TAG ||
        helperProfile?.seed_tag !== SEED_TAG ||
        custProfile?.seed_tag !== SEED_TAG ||
        custWallet?.seed_tag !== SEED_TAG ||
        helperWallet?.seed_tag !== SEED_TAG
      ) {
        throw new Error(`Job ${String(job._id)} references non-seed profile/wallet; aborting.`);
      }

      if (helperProfile.verification_status !== 'approved') {
        throw new Error(
          `Seed helper ${helperPhone} on job ${String(job._id)} is not KYC approved.`,
        );
      }

      if (Number(job.total_price ?? 0) <= 0 || Number(job.helper_receives ?? 0) <= 0) {
        throw new Error(`Job ${String(job._id)} missing valid total_price/helper_receives.`);
      }

      if (
        existingTxSet.has(`${String(job._id)}:payment`) ||
        existingTxSet.has(`${String(job._id)}:earning`)
      ) {
        throw new Error(`Job ${String(job._id)} already has payment/earning transactions.`);
      }

      eligibleJobs.push(job);
      const dayKey =
        job.preferred_date instanceof Date
          ? job.preferred_date.toISOString().slice(0, 10)
          : 'unknown';
      const curDay = byPrefDate.get(dayKey) ?? { count: 0, added: 0 };
      curDay.count += 1;
      curDay.added += Number(job.total_price ?? 0);
      byPrefDate.set(dayKey, curDay);
    }

    const addedRevenue = eligibleJobs.reduce((sum, j) => sum + Number(j.total_price ?? 0), 0);
    const projectedRevenue = currentRev.net + addedRevenue;

    console.log('\n=== REBALANCE PLAN SUMMARY ===');
    console.log(`Eligible pending_review seed jobs : ${eligibleJobs.length}`);
    for (const [day, info] of [...byPrefDate.entries()].sort()) {
      console.log(`  - ${day}: ${info.count} jobs (+${info.added.toLocaleString('en-US')}đ)`);
    }
    console.log(`Protected real account jobs hit  : ${protectedHits}`);
    console.log(`Added Dec revenue                : ${addedRevenue.toLocaleString('en-US')}đ`);
    console.log(`Projected Dec revenue            : ${projectedRevenue.toLocaleString('en-US')}đ`);

    if (eligibleJobs.length !== EXPECTED_TARGET_COUNT) {
      throw new Error(
        `Expected ${EXPECTED_TARGET_COUNT} eligible pending_review seed jobs, found ${eligibleJobs.length}. Aborting.`,
      );
    }
    if (protectedHits > 0) {
      throw new Error(`Found ${protectedHits} jobs touching protected accounts; aborting.`);
    }

    if (IS_DRY_RUN) {
      console.log('\n[DRY-RUN] No database changes made.');
      return;
    }

    const now = new Date();
    const customerWalletRunning = new Map(
      customerIds.map(id => [String(id), Number(walletMap.get(String(id))?.balance ?? 0)]),
    );
    const helperWalletRunning = new Map(
      helperIds.map(id => [String(id), Number(walletMap.get(String(id))?.balance ?? 0)]),
    );
    const loyaltyRunningMap = new Map(
      customerIds.map(id => [String(id), Number(loyaltyMap.get(String(id))?.points_balance ?? 0)]),
    );

    const newTransactions: any[] = [];
    const newLoyaltyTxs: any[] = [];
    const helperDelta = new Map<string, { jobs: number; earned: number }>();
    const customerDelta = new Map<
      string,
      { jobs: number; spent: number; walletDebit: number; loyaltyPts: number }
    >();

    let jobsUpdated = 0;
    let contractsUpdated = 0;

    for (const job of eligibleJobs) {
      const jobId = job._id as Types.ObjectId;
      const custIdStr = String(job.customer_id);
      const helperIdStr = String(job.helper_id);
      const totalPrice = Number(job.total_price);
      const helperReceives = Number(job.helper_receives);
      const completedAt = computeSafeCompletedAt(job, now);

      const custProfile = customerProfileMap.get(custIdStr)!;
      let chosenMethod = normalizePayMethod(custProfile.preferred_payment_method);
      const custCurBal = customerWalletRunning.get(custIdStr) ?? 0;
      if (chosenMethod === 'wallet' && custCurBal < totalPrice) {
        // Fallback to simulated external method if wallet lacks balance so wallet never goes negative
        chosenMethod = 'vietqr';
      }

      const jobUpdateRes = await jobsCol.updateOne(
        {
          _id: jobId,
          seed_tag: SEED_TAG,
          status: JobStatus.PENDING_REVIEW,
          seed_rebalanced_at: { $exists: false },
        },
        {
          $set: {
            status: JobStatus.COMPLETED,
            payment_status: PaymentStatus.PAID,
            paid_amount: totalPrice,
            payment_method: chosenMethod,
            completion_notes:
              job.completion_notes || 'Đã hoàn thành sạch sẽ theo đúng yêu cầu khách hàng.',
            review_reminder_sent: true,
            completed_at: completedAt,
            updated_at: completedAt,
            seed_rebalanced_at: now,
          },
          $push: {
            events: {
              status: JobStatus.COMPLETED,
              note: 'Khách hàng xác nhận nghiệm thu',
              actor_id: job.customer_id,
              actor_role: 'customer',
              timestamp: completedAt,
            },
          } as any,
        },
      );

      if (jobUpdateRes.modifiedCount !== 1) {
        throw new Error(
          `Failed atomic update on job ${String(jobId)} (modified=${jobUpdateRes.modifiedCount}).`,
        );
      }
      jobsUpdated++;

      if (existingContractSet.has(String(jobId))) {
        const contractRes = await contractsCol.updateOne(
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
        contractsUpdated += contractRes.modifiedCount;
      }

      const custBefore = custCurBal;
      const custAfter = chosenMethod === 'wallet' ? custBefore - totalPrice : custBefore;
      customerWalletRunning.set(custIdStr, custAfter);

      const custWalletDoc = walletMap.get(custIdStr)!;
      newTransactions.push({
        _id: new Types.ObjectId(),
        wallet_id: custWalletDoc._id,
        user_id: job.customer_id,
        job_id: jobId,
        type: 'payment',
        status: TransactionStatus.SUCCESS,
        amount: totalPrice,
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
      const helperAfter = helperBefore + helperReceives;
      helperWalletRunning.set(helperIdStr, helperAfter);

      const helperWalletDoc = walletMap.get(helperIdStr)!;
      newTransactions.push({
        _id: new Types.ObjectId(),
        wallet_id: helperWalletDoc._id,
        user_id: job.helper_id,
        job_id: jobId,
        type: 'earning',
        status: TransactionStatus.SUCCESS,
        amount: helperReceives,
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
      hD.earned += helperReceives;
      helperDelta.set(helperIdStr, hD);

      const earnPts = Math.floor(totalPrice / 10000);
      const cD = customerDelta.get(custIdStr) ?? {
        jobs: 0,
        spent: 0,
        walletDebit: 0,
        loyaltyPts: 0,
      };
      cD.jobs += 1;
      cD.spent += totalPrice;
      if (chosenMethod === 'wallet') cD.walletDebit += totalPrice;
      cD.loyaltyPts += earnPts;
      customerDelta.set(custIdStr, cD);

      if (earnPts > 0) {
        const nextPts = (loyaltyRunningMap.get(custIdStr) ?? 0) + earnPts;
        loyaltyRunningMap.set(custIdStr, nextPts);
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

    if (newTransactions.length > 0) {
      await transactionsCol.insertMany(newTransactions, { ordered: false });
    }
    if (newLoyaltyTxs.length > 0) {
      await loyaltyTxCol.insertMany(newLoyaltyTxs, { ordered: false });
    }

    for (const [helperIdStr, delta] of helperDelta.entries()) {
      const hObjId = new Types.ObjectId(helperIdStr);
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
          { $inc: { completed_jobs: delta.jobs }, $set: { updated_at: now } },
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
    console.log(`Contracts updated to completed : ${contractsUpdated}`);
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
  console.error('rebalance-dec-pending-review failed:', err);
  process.exit(1);
});
