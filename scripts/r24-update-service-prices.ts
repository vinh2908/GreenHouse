import * as path from 'path';
import * as fs from 'fs';
import mongoose from 'mongoose';

// Load apps/api/.env without adding a hard dependency on dotenv in root scripts
function loadEnvFile(envPath: string) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

const SERVICE_PRICE_UPDATES: Record<
  string,
  { base_price: number; pricing_unit: string; base_price_min: number }
> = {
  housekeeping_hourly: { base_price: 75000, pricing_unit: 'hour', base_price_min: 75000 },
  cooking: { base_price: 80000, pricing_unit: 'hour', base_price_min: 80000 },
  deep_cleaning: { base_price: 1000000, pricing_unit: 'job', base_price_min: 1000000 },
  electrician: { base_price: 250000, pricing_unit: 'job', base_price_min: 250000 },
  plumber: { base_price: 300000, pricing_unit: 'job', base_price_min: 300000 },
  plumbing: { base_price: 300000, pricing_unit: 'job', base_price_min: 300000 },
  ac_repair: { base_price: 250000, pricing_unit: 'device', base_price_min: 250000 },
  appliance: { base_price: 300000, pricing_unit: 'job', base_price_min: 300000 },
  locksmith: { base_price: 250000, pricing_unit: 'job', base_price_min: 250000 },
  camera: { base_price: 200000, pricing_unit: 'eye', base_price_min: 200000 },
  // Existing DB services outside the 8-item prompt table: set conservative market base prices
  laundry: { base_price: 80000, pricing_unit: 'job', base_price_min: 80000 },
  caregiving: { base_price: 150000, pricing_unit: 'job', base_price_min: 150000 },
  pet_care: { base_price: 100000, pricing_unit: 'job', base_price_min: 100000 },
};

async function main() {
  loadEnvFile(path.resolve(__dirname, '../apps/api/.env'));
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('Missing MONGODB_URI in apps/api/.env');
  }

  await mongoose.connect(mongoUri);
  const col = mongoose.connection.db!.collection('services');
  const existing = await col.find({}).toArray();
  console.log(`Found ${existing.length} services in DB:`);

  for (const doc of existing) {
    const slug = String(doc.slug || '').trim();
    const spec = SERVICE_PRICE_UPDATES[slug];
    if (!spec) {
      console.warn(`  [SKIP] Unknown slug=${slug} (${doc.name})`);
      continue;
    }
    const maxPrice = Math.max(Number(doc.base_price_max || 0), spec.base_price);
    await col.updateOne(
      { _id: doc._id },
      {
        $set: {
          base_price: spec.base_price,
          pricing_unit: spec.pricing_unit,
          base_price_min: spec.base_price_min,
          base_price_max: maxPrice,
          updated_at: new Date(),
        },
      },
    );
    console.log(
      `  [UPDATED] ${slug} (${doc.name}) -> base_price=${spec.base_price}, pricing_unit=${spec.pricing_unit}`,
    );
  }

  const after = await col
    .find({}, { projection: { slug: 1, name: 1, base_price: 1, pricing_unit: 1, status: 1 } })
    .toArray();
  console.log('Verification after update:');
  for (const s of after) {
    console.log(
      `  - ${s.slug}: ${s.base_price}đ / ${s.pricing_unit} (status=${s.status}, name=${s.name})`,
    );
  }

  await mongoose.disconnect();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
