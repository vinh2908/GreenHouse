/**
 * R25 — set giá chuẩn (base_price + pricing_unit) cho TẤT CẢ service trong DB.
 *
 *   DRY RUN (mặc định, không ghi):
 *     npx ts-node -r tsconfig-paths/register src/scripts/r25-set-service-base-prices.ts
 *   APPLY:
 *     npx ts-node -r tsconfig-paths/register src/scripts/r25-set-service-base-prices.ts --apply
 *
 * URI lấy từ `--uri <uri>` hoặc biến môi trường MONGODB_URI (không tự dùng localhost).
 *
 * - Service có slug trong bảng giá chuẩn 2026 (SERVICE_BASE_PRICES) → set đúng bảng.
 * - Service CHƯA có trong bảng → theo cùng nguyên tắc giá thị trường: lấy giá sàn
 *   đã công bố của chính service (base_price_min / price_range_min), đơn vị 'job',
 *   và in ra mục "CẦN DUYỆT" trong báo cáo để chủ dự án xem lại.
 * - Không xoá field nào, không đụng đơn/hợp đồng cũ.
 */
import mongoose from 'mongoose';
import { SERVICE_BASE_PRICES } from '../modules/jobs/pricing/tier-pricing';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const uriFlag = args.indexOf('--uri');
  const uri = (uriFlag >= 0 ? args[uriFlag + 1] : undefined) ?? process.env.MONGODB_URI ?? '';
  if (!uri) {
    throw new Error('Missing MongoDB URI: pass --uri <uri> or set MONGODB_URI.');
  }
  console.log(`[r25-base-prices] mode: ${apply ? 'APPLY' : 'DRY-RUN (no writes)'}`);
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  if (!db) throw new Error('No DB connection');

  const services = await db
    .collection('services')
    .find({})
    .project({
      name: 1,
      slug: 1,
      base_price: 1,
      pricing_unit: 1,
      base_price_min: 1,
      price_range_min: 1,
    })
    .toArray();

  const report: string[] = [];
  const needsReview: string[] = [];
  for (const svc of services) {
    const slug = String(svc.slug ?? '');
    const rule = SERVICE_BASE_PRICES[slug];
    let basePrice: number;
    let unit: string;
    if (rule) {
      basePrice = rule.base_price;
      unit = rule.pricing_unit;
    } else {
      const floor = Number(svc.base_price_min) || Number(svc.price_range_min) || 0;
      basePrice = floor > 0 ? Math.round(floor / 1000) * 1000 : 200_000;
      unit = 'job';
      needsReview.push(
        `  - ${svc.name} (${slug}): ${basePrice.toLocaleString('vi-VN')}₫/${unit} ` +
          `(từ ${floor > 0 ? 'giá sàn đã công bố' : 'mặc định thị trường 200.000₫/việc'})`,
      );
    }
    report.push(
      `${svc.name} (${slug}): ${Number(svc.base_price ?? 0).toLocaleString('vi-VN')}₫/${svc.pricing_unit ?? '-'} → ${basePrice.toLocaleString('vi-VN')}₫/${unit}`,
    );
    if (apply) {
      await db
        .collection('services')
        .updateOne({ _id: svc._id }, { $set: { base_price: basePrice, pricing_unit: unit } });
    }
  }

  console.log(`\n[r25-base-prices] ${services.length} service(s):`);
  for (const line of report) console.log(`  ${line}`);
  if (needsReview.length) {
    console.log('\n[r25-base-prices] CẦN DUYỆT — service chưa có trong bảng giá chuẩn:');
    for (const line of needsReview) console.log(line);
  }
  await mongoose.disconnect();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
