/**
 * R26 — Chuẩn hóa giá gốc & đơn vị tính cho dịch vụ trong DB production.
 *
 *   DRY RUN (mặc định, không ghi DB):
 *     npx ts-node -r tsconfig-paths/register src/scripts/r26-fix-service-pricing.ts
 *   APPLY (chỉ chạy sau khi code R26 đã merge & deploy):
 *     npx ts-node -r tsconfig-paths/register src/scripts/r26-fix-service-pricing.ts --apply
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as dotenv from 'dotenv';
import mongoose from 'mongoose';

interface PricingRule {
  slug: string;
  base_price: number;
  pricing_unit: string;
  checkOnly?: boolean;
}

const TARGET_RULES: PricingRule[] = [
  { slug: 'caregiving', base_price: 150000, pricing_unit: 'hour' },
  { slug: 'pet_care', base_price: 100000, pricing_unit: 'hour' },
  { slug: 'laundry', base_price: 20000, pricing_unit: 'kg' },
  { slug: 'plumber', base_price: 300000, pricing_unit: 'job', checkOnly: true },
  { slug: 'moving_help', base_price: 300000, pricing_unit: 'job' },
  { slug: 'handyman', base_price: 200000, pricing_unit: 'job' },
  { slug: 'ac_repair', base_price: 250000, pricing_unit: 'device' },
];

function resolveMongoUri(): string {
  const args = process.argv.slice(2);
  const uriFlag = args.indexOf('--uri');
  const cliUri = uriFlag >= 0 ? args[uriFlag + 1] : undefined;
  if (cliUri) return cliUri;
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;

  for (const candidate of [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../../.env'),
  ]) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
    }
  }
  return '';
}

async function main(): Promise<void> {
  const apply = process.argv.slice(2).includes('--apply');
  const uri = resolveMongoUri();
  if (!uri) {
    throw new Error(
      'Missing MongoDB URI: pass --uri <uri> or set MONGODB_URI. Refusing to run without one.',
    );
  }

  console.log(`[r26-fix-service-pricing] mode: ${apply ? 'APPLY' : 'DRY-RUN (no writes)'}`);
  await mongoose.connect(uri);
  try {
    const db = mongoose.connection.db;
    if (!db) throw new Error('No DB connection');
    const col = db.collection('services');

    const summary: Array<{ slug: string; before: string; after: string; status: string }> = [];

    for (const rule of TARGET_RULES) {
      const doc = await col.findOne({ slug: rule.slug });
      if (!doc) {
        console.log(`${rule.slug}: KHÔNG TÌM THẤY TRONG DB — bỏ qua`);
        summary.push({
          slug: rule.slug,
          before: 'KHÔNG TÌM THẤY TRONG DB',
          after: `${rule.base_price}/${rule.pricing_unit}`,
          status: 'not-found',
        });
        continue;
      }

      const beforeStr = `${doc.base_price ?? 'null'}/${doc.pricing_unit ?? 'null'}`;
      const afterStr = `${rule.base_price}/${rule.pricing_unit}`;
      const alreadyMatches =
        Number(doc.base_price) === rule.base_price && doc.pricing_unit === rule.pricing_unit;

      if (rule.checkOnly) {
        console.log(
          `${rule.slug}: check-only — hiện tại ${beforeStr} (kỳ vọng ${afterStr}), không ghi`,
        );
        summary.push({
          slug: rule.slug,
          before: beforeStr,
          after: afterStr,
          status: 'unchanged',
        });
        continue;
      }

      if (alreadyMatches) {
        summary.push({
          slug: rule.slug,
          before: beforeStr,
          after: afterStr,
          status: 'unchanged',
        });
        continue;
      }

      if (apply) {
        await col.updateOne(
          { _id: doc._id },
          { $set: { base_price: rule.base_price, pricing_unit: rule.pricing_unit } },
        );
      }
      summary.push({
        slug: rule.slug,
        before: beforeStr,
        after: afterStr,
        status: apply ? 'updated' : 'updated (dry-run)',
      });
    }

    console.log('\n=== BẢNG TỔNG KẾT ===');
    console.log('slug | trước (base_price/unit) | sau | trạng thái');
    for (const row of summary) {
      console.log(`${row.slug} | ${row.before} | ${row.after} | ${row.status}`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(err => {
  console.error('[r26-fix-service-pricing] FAILED:', err);
  process.exit(1);
});
