import mongoose, { Types } from 'mongoose';
import { JobStatus, VerificationStatus } from '@homemate/types';
import { maskMongoUri, PROTECTED_REAL_PHONES, resolveMongoUri, SEED_TAG } from './demo-seed-shared';

const IS_DRY_RUN = process.argv.includes('--dry-run');
const EMPTY_VALUE_FILTER = { $in: [null, ''] };

function hasPhotoValue(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

interface CandidateRecord {
  profileId: Types.ObjectId;
  userId: Types.ObjectId;
  fullName: string;
  phone: string;
  currentStatus: VerificationStatus;
  hasFront: boolean;
  hasBack: boolean;
  hasSelfie: boolean;
  completedJobsField: number;
  completedJobsDb: number;
  hasExistingVerifiedAt: boolean;
  createdAt: Date | null;
  targetStatus: VerificationStatus.APPROVED | VerificationStatus.UNSUBMITTED;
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

    const helperProfilesCol = db.collection('helperprofiles');
    const usersCol = db.collection('users');
    const jobsCol = db.collection('jobs');

    const emptySeedKycQuery = {
      seed_tag: SEED_TAG,
      verification_status: VerificationStatus.PENDING,
      $and: [
        { $or: [{ id_card_front: { $exists: false } }, { id_card_front: EMPTY_VALUE_FILTER }] },
        { $or: [{ id_card_back: { $exists: false } }, { id_card_back: EMPTY_VALUE_FILTER }] },
        { $or: [{ selfie_photo: { $exists: false } }, { selfie_photo: EMPTY_VALUE_FILTER }] },
      ],
    };

    const [overallPending, nonSeedPending, seedPendingTotal, rawCandidates] = await Promise.all([
      helperProfilesCol.countDocuments({ verification_status: VerificationStatus.PENDING }),
      helperProfilesCol.countDocuments({
        seed_tag: { $ne: SEED_TAG },
        verification_status: VerificationStatus.PENDING,
      }),
      helperProfilesCol.countDocuments({
        seed_tag: SEED_TAG,
        verification_status: VerificationStatus.PENDING,
      }),
      helperProfilesCol
        .find(emptySeedKycQuery, {
          projection: {
            _id: 1,
            user_id: 1,
            seed_tag: 1,
            verification_status: 1,
            id_card_front: 1,
            id_card_back: 1,
            selfie_photo: 1,
            completed_jobs: 1,
            verified_at: 1,
            created_at: 1,
          },
        })
        .sort({ created_at: -1, _id: 1 })
        .toArray(),
    ]);

    const userIds = rawCandidates
      .map(doc => doc.user_id)
      .filter((id): id is Types.ObjectId => id instanceof Types.ObjectId);

    const [users, completedJobsDocs] = await Promise.all([
      userIds.length > 0
        ? usersCol
            .find(
              { _id: { $in: userIds } },
              { projection: { _id: 1, full_name: 1, phone: 1, seed_tag: 1 } },
            )
            .toArray()
        : Promise.resolve([]),
      userIds.length > 0
        ? jobsCol
            .find(
              {
                status: JobStatus.COMPLETED,
                $or: [{ helper_id: { $in: userIds } }, { team: { $in: userIds } }],
              },
              { projection: { _id: 1, helper_id: 1, team: 1 } },
            )
            .toArray()
        : Promise.resolve([]),
    ]);

    const userMap = new Map(users.map(u => [String(u._id), u]));
    const completedJobIdsByUser = new Map<string, Set<string>>();

    for (const job of completedJobsDocs) {
      const jobId = String(job._id);
      if (job.helper_id instanceof Types.ObjectId) {
        const uid = String(job.helper_id);
        const set = completedJobIdsByUser.get(uid) ?? new Set<string>();
        set.add(jobId);
        completedJobIdsByUser.set(uid, set);
      }
      if (Array.isArray(job.team)) {
        for (const memberId of job.team) {
          if (memberId instanceof Types.ObjectId) {
            const uid = String(memberId);
            const set = completedJobIdsByUser.get(uid) ?? new Set<string>();
            set.add(jobId);
            completedJobIdsByUser.set(uid, set);
          }
        }
      }
    }

    const candidates: CandidateRecord[] = [];
    for (const doc of rawCandidates) {
      if (doc.seed_tag !== SEED_TAG || doc.verification_status !== VerificationStatus.PENDING) {
        continue;
      }

      const hasFront = hasPhotoValue(doc.id_card_front);
      const hasBack = hasPhotoValue(doc.id_card_back);
      const hasSelfie = hasPhotoValue(doc.selfie_photo);
      if (hasFront || hasBack || hasSelfie) {
        continue;
      }

      const userId = doc.user_id as Types.ObjectId;
      const user = userMap.get(String(userId));
      const phone = String(user?.phone ?? '');
      const fullName = String(user?.full_name ?? '(unknown)');

      if ((PROTECTED_REAL_PHONES as readonly string[]).includes(phone)) {
        throw new Error(`Refusing to modify protected real account phone: ${phone}`);
      }

      const completedJobsField = Number(doc.completed_jobs ?? 0);
      const completedJobsDb = completedJobIdsByUser.get(String(userId))?.size ?? 0;
      const hasCompletedJobs = completedJobsField > 0 || completedJobsDb > 0;

      candidates.push({
        profileId: doc._id as Types.ObjectId,
        userId,
        fullName,
        phone,
        currentStatus: doc.verification_status,
        hasFront,
        hasBack,
        hasSelfie,
        completedJobsField,
        completedJobsDb,
        hasExistingVerifiedAt: doc.verified_at != null,
        createdAt: doc.created_at instanceof Date ? doc.created_at : null,
        targetStatus: hasCompletedJobs
          ? VerificationStatus.APPROVED
          : VerificationStatus.UNSUBMITTED,
      });
    }

    const approvedBranch = candidates.filter(c => c.targetStatus === VerificationStatus.APPROVED);
    const unsubmittedBranch = candidates.filter(
      c => c.targetStatus === VerificationStatus.UNSUBMITTED,
    );

    console.log('\n=== eKYC PENDING OVERVIEW BEFORE ACTION ===');
    console.log(`Total pending (all helperprofiles)      : ${overallPending}`);
    console.log(`Non-seed pending (kept untouched)       : ${nonSeedPending}`);
    console.log(`Seed pending total                      : ${seedPendingTotal}`);
    console.log(
      `Seed pending WITH photos (kept untouched): ${seedPendingTotal - candidates.length}`,
    );
    console.log(`Seed pending WITHOUT all 3 photos       : ${candidates.length}`);

    console.log('\n=== MATCHED EMPTY-PHOTO SEED eKYC PROFILES ===');
    if (candidates.length === 0) {
      console.log('(none)');
    } else {
      candidates.forEach((c, idx) => {
        const hasAnyPhoto = c.hasFront || c.hasBack || c.hasSelfie;
        console.log(
          `${String(idx + 1).padStart(2, ' ')}. ${c.fullName} | ${c.phone} | current=${c.currentStatus} | has_docs=${hasAnyPhoto} (front=${c.hasFront}, back=${c.hasBack}, selfie=${c.hasSelfie}) | completed_jobs=${c.completedJobsField} (db=${c.completedJobsDb}) -> target=${c.targetStatus}`,
        );
      });
    }

    console.log('\n=== SUMMARY BY TARGET STATUS ===');
    console.log(`Total selected                   : ${candidates.length}`);
    console.log(`-> ${VerificationStatus.APPROVED} (has completed jobs): ${approvedBranch.length}`);
    console.log(
      `-> ${VerificationStatus.UNSUBMITTED} (0 completed jobs) : ${unsubmittedBranch.length}`,
    );

    if (IS_DRY_RUN) {
      console.log('\n[DRY-RUN] No database changes made.');
      return;
    }

    if (candidates.length === 0) {
      console.log('\n[APPLY] 0 matching documents. 0 modified (idempotent no-op).');
      return;
    }

    const now = new Date();
    let approvedModified = 0;
    let unsubmittedModified = 0;

    for (const c of candidates) {
      const updateDoc =
        c.targetStatus === VerificationStatus.APPROVED
          ? {
              $set: {
                verification_status: VerificationStatus.APPROVED,
                ...(c.hasExistingVerifiedAt ? {} : { verified_at: c.createdAt ?? now }),
                updated_at: now,
              },
            }
          : {
              $set: {
                verification_status: VerificationStatus.UNSUBMITTED,
                updated_at: now,
              },
            };

      const res = await helperProfilesCol.updateOne(
        {
          _id: c.profileId,
          seed_tag: SEED_TAG,
          verification_status: VerificationStatus.PENDING,
          $and: [
            { $or: [{ id_card_front: { $exists: false } }, { id_card_front: EMPTY_VALUE_FILTER }] },
            { $or: [{ id_card_back: { $exists: false } }, { id_card_back: EMPTY_VALUE_FILTER }] },
            { $or: [{ selfie_photo: { $exists: false } }, { selfie_photo: EMPTY_VALUE_FILTER }] },
          ],
        },
        updateDoc,
      );

      if (res.modifiedCount > 0) {
        if (c.targetStatus === VerificationStatus.APPROVED) {
          approvedModified += res.modifiedCount;
        } else {
          unsubmittedModified += res.modifiedCount;
        }
      }
    }

    const [overallPendingAfter, emptySeedPendingAfter] = await Promise.all([
      helperProfilesCol.countDocuments({ verification_status: VerificationStatus.PENDING }),
      helperProfilesCol.countDocuments(emptySeedKycQuery),
    ]);

    console.log('\n=== APPLY RESULT ===');
    console.log(`Total modified             : ${approvedModified + unsubmittedModified}`);
    console.log(`Modified -> approved       : ${approvedModified}`);
    console.log(`Modified -> unsubmitted    : ${unsubmittedModified}`);
    console.log(`Overall pending after      : ${overallPendingAfter}`);
    console.log(`Empty seed pending after   : ${emptySeedPendingAfter}`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(err => {
  console.error('fix-seed-empty-kyc failed:', err);
  process.exit(1);
});
