/**
 * Dọn push token bị dùng chung giữa nhiều tài khoản (nguyên nhân thông báo nền
 * của người này hiện trên máy người kia).
 *
 * Token nào đang nằm trong push_tokens / voip_tokens của từ 2 tài khoản trở lên
 * sẽ bị gỡ khỏi TẤT CẢ các tài khoản đó. Mỗi máy tự đăng ký lại token đúng tài
 * khoản đang đăng nhập ngay lần mở app kế tiếp (PATCH /users/me/push-token),
 * và server giờ tự gỡ token khỏi tài khoản khác khi đăng ký.
 *
 * Chạy: npx ts-node scripts/dedupe-shared-push-tokens.ts [--dry-run]
 */
import * as fs from 'fs';
import * as path from 'path';
import mongoose from 'mongoose';

function loadUri(): string {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envPath = path.resolve(__dirname, '../.env');
  if (fs.existsSync(envPath)) {
    const m = fs.readFileSync(envPath, 'utf8').match(/^MONGODB_URI=(.+)$/m);
    if (m) return m[1].trim();
  }
  throw new Error('Thiếu MONGODB_URI');
}

const mask = (t: string) => `${t.slice(0, 22)}…${t.slice(-6)}`;

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  await mongoose.connect(loadUri());
  const users = mongoose.connection.db!.collection('users');

  const pushDocs = await users
    .find({ push_tokens: { $exists: true, $ne: [] } }, { projection: { phone: 1, push_tokens: 1 } })
    .toArray();
  const pushOwners = new Map<string, string[]>();
  for (const u of pushDocs) {
    for (const t of (u.push_tokens as string[]) ?? []) {
      pushOwners.set(t, [...(pushOwners.get(t) ?? []), String(u.phone ?? u._id)]);
    }
  }
  const sharedPush = [...pushOwners.entries()].filter(([, owners]) => owners.length > 1);

  const voipDocs = await users
    .find({ voip_tokens: { $exists: true, $ne: [] } }, { projection: { phone: 1, voip_tokens: 1 } })
    .toArray();
  const voipOwners = new Map<string, string[]>();
  for (const u of voipDocs) {
    for (const v of (u.voip_tokens as { token: string }[]) ?? []) {
      if (!v?.token) continue;
      voipOwners.set(v.token, [...(voipOwners.get(v.token) ?? []), String(u.phone ?? u._id)]);
    }
  }
  const sharedVoip = [...voipOwners.entries()].filter(([, owners]) => owners.length > 1);

  console.log(`Push token dùng chung: ${sharedPush.length}`);
  for (const [t, owners] of sharedPush) console.log(`  ${mask(t)} → ${owners.join(', ')}`);
  console.log(`VoIP token dùng chung: ${sharedVoip.length}`);
  for (const [t, owners] of sharedVoip) console.log(`  ${mask(t)} → ${owners.join(', ')}`);

  if (dryRun) {
    console.log('DRY-RUN: không ghi DB.');
  } else {
    if (sharedPush.length > 0) {
      const r = await users.updateMany({ push_tokens: { $in: sharedPush.map(([t]) => t) } }, {
        $pull: { push_tokens: { $in: sharedPush.map(([t]) => t) } },
      } as any);
      console.log(`Đã gỡ push token dùng chung khỏi ${r.modifiedCount} tài khoản.`);
    }
    if (sharedVoip.length > 0) {
      const r = await users.updateMany(
        { 'voip_tokens.token': { $in: sharedVoip.map(([t]) => t) } },
        { $pull: { voip_tokens: { token: { $in: sharedVoip.map(([t]) => t) } } } } as any,
      );
      console.log(`Đã gỡ VoIP token dùng chung khỏi ${r.modifiedCount} tài khoản.`);
    }
  }
  await mongoose.disconnect();
}

main().catch(async err => {
  console.error(err instanceof Error ? err.message : err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
