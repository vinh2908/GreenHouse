import * as fs from 'fs';
import * as path from 'path';
import { Types } from 'mongoose';

export const SEED_TAG = 'demo-seed-2026-12';

export const REAL_TARGET_HELPER_PHONES = {
  VINH: '0365290805',
  MINH: '0334818713',
} as const;

export const PROTECTED_REAL_PHONES = [
  '0332209577',
  '0999999999',
  REAL_TARGET_HELPER_PHONES.VINH,
  REAL_TARGET_HELPER_PHONES.MINH,
] as const;

/** Collections populated or tagged by demo seed (in dependency/cleanup order). */
export const SEEDED_COLLECTIONS = [
  'reviews',
  'loyaltytransactions',
  'loyaltyaccounts',
  'transactions',
  'contracts',
  'jobs',
  'wallets',
  'helperprofiles',
  'customerprofiles',
  'users',
  'conversations',
  'notifications',
  'quotes',
  'invoices',
  'seed_snapshots',
] as const;

export interface HelperSnapshotData {
  user_id: string;
  phone: string;
  full_name: string;
  helper_profile_id: string;
  helper_profile: {
    completed_jobs: number;
    rating: number;
    total_reviews: number;
    completion_rate: number | null;
    performance_score: number;
    score_breakdown: {
      distance: number;
      jobs: number;
      rating: number;
      completion: number;
    };
    score_updated_at: Date | null;
    cancellations_last_7_days: number;
    penalty_points: number;
  };
  wallet_id: string | null;
  wallet: {
    balance: number;
    simulated_balance: number;
    total_earned: number;
    commission_debt: number;
    total_withdrawn: number;
  } | null;
  loyalty_account_id: string | null;
  loyalty: {
    points_balance: number;
    lifetime_points: number;
  } | null;
}

export interface DemoSeedSnapshotDoc {
  _id: string;
  seed_tag: string;
  created_at: Date;
  helpers: Record<string, HelperSnapshotData>;
}

/**
 * Resolve MONGODB_URI from process.env or local .env files without logging secrets.
 */
export function resolveMongoUri(): string {
  const fromEnv = process.env.MONGODB_URI?.trim();
  if (fromEnv) return stripQuotes(fromEnv);

  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), 'apps/api/.env'),
    path.resolve(__dirname, '../.env'),
    path.resolve(__dirname, '../../../.env'),
  ];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    const match = raw.match(/^\s*MONGODB_URI\s*=\s*(.+)\s*$/m);
    if (match?.[1]) {
      return stripQuotes(match[1].trim());
    }
  }

  throw new Error('MONGODB_URI not found in environment variables or local .env files');
}

function stripQuotes(value: string): string {
  return value.replace(/^["']|["']$/g, '');
}

export function maskMongoUri(uri: string): string {
  return uri.replace(/\/\/([^@]+)@/, '//****:****@');
}

export function toObjectId(value: string | Types.ObjectId): Types.ObjectId {
  return value instanceof Types.ObjectId ? value : new Types.ObjectId(value);
}

export async function collectCollectionCounts(
  db: { collection: (name: string) => { countDocuments: (filter?: any) => Promise<number> } },
  names: readonly string[],
  filter: Record<string, unknown> = {},
): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const name of names) {
    out[name] = await db.collection(name).countDocuments(filter);
  }
  return out;
}
