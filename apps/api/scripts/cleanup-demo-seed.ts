import mongoose, { Types } from 'mongoose';
import {
  collectCollectionCounts,
  DemoSeedSnapshotDoc,
  HelperSnapshotData,
  maskMongoUri,
  resolveMongoUri,
  SEED_TAG,
  SEEDED_COLLECTIONS,
} from './demo-seed-shared';

const IS_DRY_RUN = process.argv.includes('--dry-run');

async function restoreTargetHelper(
  db: mongoose.mongo.Db,
  snap: HelperSnapshotData,
): Promise<void> {
  await db.collection('helperprofiles').updateOne(
    {
      _id: new Types.ObjectId(snap.helper_profile_id),
      user_id: new Types.ObjectId(snap.user_id),
    },
    {
      $set: {
        completed_jobs: snap.helper_profile.completed_jobs,
        rating: snap.helper_profile.rating,
        total_reviews: snap.helper_profile.total_reviews,
        ...(snap.helper_profile.completion_rate === null
          ? {}
          : { completion_rate: snap.helper_profile.completion_rate }),
        performance_score: snap.helper_profile.performance_score,
        score_breakdown: snap.helper_profile.score_breakdown,
        score_updated_at: snap.helper_profile.score_updated_at
          ? new Date(snap.helper_profile.score_updated_at)
          : null,
        cancellations_last_7_days: snap.helper_profile.cancellations_last_7_days,
        penalty_points: snap.helper_profile.penalty_points,
      },
      ...(snap.helper_profile.completion_rate === null
        ? { $unset: { completion_rate: '' } }
        : {}),
    },
  );

  if (snap.wallet_id && snap.wallet) {
    await db.collection('wallets').updateOne(
      {
        _id: new Types.ObjectId(snap.wallet_id),
        user_id: new Types.ObjectId(snap.user_id),
      },
      {
        $set: {
          balance: snap.wallet.balance,
          simulated_balance: snap.wallet.simulated_balance,
          total_earned: snap.wallet.total_earned,
          commission_debt: snap.wallet.commission_debt,
          total_withdrawn: snap.wallet.total_withdrawn,
        },
      },
    );
  }

  if (snap.loyalty_account_id && snap.loyalty) {
    await db.collection('loyaltyaccounts').updateOne(
      {
        _id: new Types.ObjectId(snap.loyalty_account_id),
        user_id: new Types.ObjectId(snap.user_id),
      },
      {
        $set: {
          points_balance: snap.loyalty.points_balance,
          lifetime_points: snap.loyalty.lifetime_points,
        },
      },
    );
  }
}

async function main() {
  const uri = resolveMongoUri();
  console.log(
    `[${IS_DRY_RUN ? 'DRY-RUN' : 'CLEANUP'}] Connecting to MongoDB: ${maskMongoUri(uri)}`,
  );
  await mongoose.connect(uri);

  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection db handle is unavailable');

  const taggedBefore = await collectCollectionCounts(db, SEEDED_COLLECTIONS, {
    seed_tag: SEED_TAG,
  });
  const totalTagged = Object.values(taggedBefore).reduce((a, b) => a + b, 0);

  console.log(`\n=== DOCUMENTS TAGGED WITH seed_tag="${SEED_TAG}" BEFORE CLEANUP ===`);
  for (const col of SEEDED_COLLECTIONS) {
    console.log(`  ${col.padEnd(22)} ${taggedBefore[col] ?? 0}`);
  }
  console.log(`Total tagged documents: ${totalTagged}`);

  const snapshot = (await db
    .collection('seed_snapshots')
    .findOne({ seed_tag: SEED_TAG })) as unknown as DemoSeedSnapshotDoc | null;

  if (snapshot?.helpers) {
    console.log('\nFound snapshot for real helpers:');
    for (const [phone, snap] of Object.entries(snapshot.helpers)) {
      console.log(
        `  - ${phone} (${snap.full_name}): completed_jobs=${snap.helper_profile.completed_jobs}, rating=${snap.helper_profile.rating}, performance_score=${snap.helper_profile.performance_score}, wallet.balance=${snap.wallet?.balance ?? 'n/a'}`,
      );
    }
  } else {
    console.log('\nNo seed_snapshots doc found for this seed_tag.');
  }

  if (IS_DRY_RUN) {
    console.log('\n[DRY-RUN] Cleanup preview only. Zero documents modified or deleted.');
    await mongoose.disconnect();
    return;
  }

  // 1. Restore real helpers from snapshot before deleting snapshot
  if (snapshot?.helpers) {
    for (const snap of Object.values(snapshot.helpers)) {
      await restoreTargetHelper(db, snap);
    }
    console.log('\nRestored original profile, wallet & loyalty snapshots for target real helpers.');
  }

  // 2. Delete ONLY records carrying seed_tag === SEED_TAG across all seeded collections
  const deletedCounts: Record<string, number> = {};
  for (const col of SEEDED_COLLECTIONS) {
    const res = await db.collection(col).deleteMany({ seed_tag: SEED_TAG });
    deletedCounts[col] = res.deletedCount ?? 0;
  }

  console.log('\n=== DELETED DOCUMENTS PER COLLECTION ===');
  for (const col of SEEDED_COLLECTIONS) {
    console.log(`  ${col.padEnd(22)} ${deletedCounts[col] ?? 0}`);
  }

  // 3. Verify 0 tagged docs remain and show final counts
  const taggedAfter = await collectCollectionCounts(db, SEEDED_COLLECTIONS, {
    seed_tag: SEED_TAG,
  });
  const remainingTagged = Object.values(taggedAfter).reduce((a, b) => a + b, 0);
  if (remainingTagged > 0) {
    throw new Error(`Cleanup incomplete: ${remainingTagged} documents with seed_tag remain!`);
  }

  const countsAfter = await collectCollectionCounts(db, SEEDED_COLLECTIONS);
  console.log('\n=== COLLECTION COUNTS AFTER CLEANUP ===');
  for (const col of SEEDED_COLLECTIONS) {
    console.log(`  ${col.padEnd(22)} ${countsAfter[col] ?? 0}`);
  }

  await mongoose.disconnect();
  console.log('\n[CLEANUP COMPLETE] Removed all seeded records cleanly.');
}

main().catch(async err => {
  console.error('Cleanup failed:', err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
