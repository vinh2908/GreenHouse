// utils/ai-issue-photo.spec.ts — Unit tests for AI Vision photo helper & Home→Booking flow.
import {
  formatAiPhotoUnavailableReason,
  matchSuggestedServiceFromPhoto,
  MAX_ISSUE_PHOTO_BASE64_LEN,
  prepareIssuePhotoPayload,
} from './ai-issue-photo';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`ai-issue-photo.spec failed: ${msg}`);
}

async function run() {
  const catalog = [
    { _id: 'svc-1', slug: 'housekeeping_hourly', name: 'Giúp việc theo giờ' },
    { _id: 'svc-2', slug: 'plumber', name: 'Sửa ống nước' },
    { _id: 'svc-3', slug: 'deep_cleaning', name: 'Tổng vệ sinh' },
    { _id: 'svc-4', slug: 'electrician', name: 'Sửa điện' },
  ];

  // 1. Alias mapping: plumbing -> plumber, house_cleaning -> deep_cleaning, appliance -> electrician
  assert(
    matchSuggestedServiceFromPhoto('plumbing', catalog)?._id === 'svc-2',
    'plumbing alias should resolve to plumber',
  );
  assert(
    matchSuggestedServiceFromPhoto('house_cleaning', catalog)?._id === 'svc-3',
    'house_cleaning alias should resolve to deep_cleaning',
  );
  assert(
    matchSuggestedServiceFromPhoto('appliance', catalog)?._id === 'svc-4',
    'appliance alias should resolve to electrician',
  );
  assert(
    matchSuggestedServiceFromPhoto('unknown_slug', catalog) === undefined,
    'unknown slug should return undefined',
  );

  // 2. Data URL normalization
  const dataUrlRes = await prepareIssuePhotoPayload('data:image/png;base64,iVBORw0KGgo=');
  assert(
    dataUrlRes.ok && dataUrlRes.mimeType === 'image/png' && dataUrlRes.base64 === 'iVBORw0KGgo=',
    'data URL payload should extract base64 and png mimeType',
  );

  // 3. Unsupported mime normalized to image/jpeg
  const weirdMimeRes = await prepareIssuePhotoPayload('data:application/octet-stream;base64,AAAA');
  assert(
    weirdMimeRes.ok && weirdMimeRes.mimeType === 'image/jpeg',
    'unsupported mime should normalize to image/jpeg',
  );

  // 4. Oversize guard (> 7.5M)
  const huge = 'A'.repeat(MAX_ISSUE_PHOTO_BASE64_LEN + 10);
  const oversizeRes = await prepareIssuePhotoPayload('file:///tmp/huge.jpg', huge, 'image/jpeg');
  assert(
    !oversizeRes.ok && oversizeRes.error === 'too_large',
    'oversize base64 must reject with too_large',
  );

  // 5. Missing URI fails cleanly
  const emptyRes = await prepareIssuePhotoPayload('   ');
  assert(!emptyRes.ok && emptyRes.error === 'read_failed', 'empty uri must return read_failed');

  // 6. Bilingual reason formatter
  assert(
    Boolean(formatAiPhotoUnavailableReason('no_api_key', 'vi')?.includes('chưa cấu hình AI')),
    'vi no_api_key reason missing',
  );
  assert(
    Boolean(formatAiPhotoUnavailableReason('invalid_image', 'en')?.includes('invalid')),
    'en invalid_image reason missing',
  );

  console.log('ai-issue-photo.spec: ALL PASS');
}

void run().catch(err => {
  console.error(err);
  process.exit(1);
});
