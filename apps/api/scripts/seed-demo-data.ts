import * as bcrypt from 'bcryptjs';
import mongoose, { Types } from 'mongoose';
import {
  ContractStatus,
  HelperStatus,
  JobStatus,
  PaymentStatus,
  TransactionStatus,
  UserRole,
  UserStatus,
  VerificationStatus,
} from '@homemate/types';
import {
  computeCompletionRatePercent,
  computeHelperScore,
  helperScoreInputFromProfile,
} from '../src/modules/helpers/utils/helper-score';
import {
  calculatePriceBreakdown,
  doesHelperMeetTier,
  HelperTierKey,
  TIER_CONFIG,
} from '../src/modules/jobs/utils/formula-pricing';
import {
  collectCollectionCounts,
  DemoSeedSnapshotDoc,
  HelperSnapshotData,
  maskMongoUri,
  PROTECTED_REAL_PHONES,
  REAL_TARGET_HELPER_PHONES,
  resolveMongoUri,
  SEED_TAG,
  SEEDED_COLLECTIONS,
} from './demo-seed-shared';

// ─── CLI Flags ───────────────────────────────────────────────────────────────

const IS_DRY_RUN = process.argv.includes('--dry-run');
const BATCH_SIZE = 1000;
const TARGET_CUSTOMERS = 1800;
const TARGET_HELPERS = 350;
const TARGET_JOBS = 4000;

const STATUS_TARGETS = {
  completed: 3120, // 78.0%
  cancelled: 320, // 8.0%
  confirmed: 200, // 5.0%
  in_progress: 140, // 3.5%
  pending_review: 120, // 3.0%
  helper_on_the_way: 35, // 0.875%
  helper_arrived: 25, // 0.625%
  open: 40, // 1.0%
} as const;

// ─── Seeded PRNG (deterministic dry-run + real run) ──────────────────────────

function createRng(seed = 20261211): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

function shuffle<T>(rng: () => number, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

// ─── Realistic Vietnamese & Da Nang Catalogs ─────────────────────────────────

const SURNAMES = [
  'Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng',
  'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý', 'Đinh', 'Lâm', 'Trương', 'Đoàn',
  'Mai', 'Trịnh', 'Tô', 'Hà', 'Lưu', 'Tạ', 'Chu', 'Thái', 'Châu', 'Kiều',
];

const MIDDLE_NAMES_MALE = [
  'Văn', 'Hữu', 'Minh', 'Đức', 'Quốc', 'Anh', 'Hoàng', 'Gia', 'Tuấn', 'Thanh',
  'Thành', 'Công', 'Quang', 'Trọng', 'Bảo', 'Xuân', 'Ngọc', 'Nhật', 'Đình', 'Phước',
];

const MIDDLE_NAMES_FEMALE = [
  'Thị', 'Ngọc', 'Thu', 'Thanh', 'Minh', 'Hoàng', 'Phương', 'Khánh', 'Bích', 'Kim',
  'Mỹ', 'Hồng', 'Thùy', 'Bảo', 'Lan', 'Tuyết', 'Diệu', 'Yến', 'Kiều', 'Quỳnh',
];

const GIVEN_NAMES_MALE = [
  'An', 'Bình', 'Cường', 'Dũng', 'Đạt', 'Hải', 'Hiếu', 'Hoà', 'Hùng', 'Huy',
  'Khang', 'Khánh', 'Khoa', 'Kiên', 'Lâm', 'Long', 'Mạnh', 'Minh', 'Nam', 'Nghĩa',
  'Nhân', 'Phong', 'Phúc', 'Quân', 'Quang', 'Sơn', 'Tài', 'Tâm', 'Thắng', 'Thịnh',
  'Tiến', 'Toàn', 'Trung', 'Trường', 'Tú', 'Tuấn', 'Tùng', 'Vinh', 'Vũ', 'Hưng',
];

const GIVEN_NAMES_FEMALE = [
  'An', 'Anh', 'Chi', 'Diễm', 'Dung', 'Duyên', 'Giang', 'Hà', 'Hạnh', 'Hằng',
  'Hiền', 'Hoa', 'Hương', 'Huyền', 'Khuyên', 'Lan', 'Linh', 'Loan', 'Mai', 'My',
  'Nga', 'Ngân', 'Ngọc', 'Nhi', 'Nhung', 'Oanh', 'Phương', 'Quyên', 'Quỳnh', 'Tâm',
  'Thảo', 'Thơ', 'Thu', 'Thúy', 'Thủy', 'Tiên', 'Trang', 'Trinh', 'Trúc', 'Vy',
];

const VN_PHONE_PREFIXES = [
  '032', '033', '034', '035', '036', '037', '038', '039', '086', '096', '097', '098',
  '070', '076', '077', '078', '079', '089', '090', '093',
  '081', '082', '083', '084', '085', '088', '091', '094',
  '056', '058', '092',
];

interface DistrictCatalog {
  district: string;
  center: [number, number]; // [lng, lat]
  wards: string[];
  streets: string[];
  weight: number;
}

const DANANG_DISTRICTS: DistrictCatalog[] = [
  {
    district: 'Hải Châu',
    center: [108.2172, 16.0608],
    wards: [
      'Thạch Thang', 'Hải Châu I', 'Hải Châu II', 'Phước Ninh', 'Nam Dương',
      'Bình Hiên', 'Hòa Thuận Đông', 'Hòa Cường Bắc', 'Hòa Cường Nam', 'Thuận Phước',
    ],
    streets: [
      'Lê Duẩn', 'Bạch Đằng', 'Trần Phú', 'Nguyễn Văn Linh', 'Phan Châu Trinh',
      'Hùng Vương', 'Lý Tự Trọng', 'Đống Đa', 'Ông Ích Khiêm', 'Núi Thành',
      '2 Tháng 9', 'Tiểu La', 'Xô Viết Nghệ Tĩnh', 'Quang Trung',
    ],
    weight: 26,
  },
  {
    district: 'Thanh Khê',
    center: [108.1912, 16.0642],
    wards: [
      'Tân Chính', 'Chính Gián', 'Thạc Gián', 'Vĩnh Trung', 'Hòa Khê',
      'An Khê', 'Xuân Hà', 'Tam Thuận', 'Thanh Khê Đông', 'Thanh Khê Tây',
    ],
    streets: [
      'Điện Biên Phủ', 'Nguyễn Tri Phương', 'Hàm Nghi', 'Lê Độ', 'Nguyễn Phước Nguyên',
      'Trần Cao Vân', 'Hà Huy Tập', 'Lê Đình Lý', 'Cù Chính Lan', 'Tôn Thất Đạm',
      'Hoàng Hoa Thám', 'Nguyễn Tất Thành',
    ],
    weight: 22,
  },
  {
    district: 'Sơn Trà',
    center: [108.2392, 16.0792],
    wards: [
      'An Hải Bắc', 'An Hải Đông', 'An Hải Tây', 'Phước Mỹ', 'Mân Thái',
      'Nại Hiên Đông', 'Thọ Quang',
    ],
    streets: [
      'Võ Nguyên Giáp', 'Phạm Văn Đồng', 'Ngô Quyền', 'Vương Thừa Vũ', 'Hồ Nghinh',
      'Dương Đình Nghệ', 'Trần Hưng Đạo', 'Nguyễn Công Trứ', 'Lê Tấn Toán', 'Khúc Hạo',
    ],
    weight: 16,
  },
  {
    district: 'Ngũ Hành Sơn',
    center: [108.2485, 16.0265],
    wards: ['Mỹ An', 'Khuê Mỹ', 'Hòa Hải', 'Hòa Quý'],
    streets: [
      'Ngũ Hành Sơn', 'Lê Văn Hiến', 'Phan Tứ', 'Châu Thị Vĩnh Tế', 'An Thượng 2',
      'Trần Bạch Đằng', 'Võ Chí Công', 'Mai Đăng Chơn', 'Hồ Xuân Hương',
    ],
    weight: 12,
  },
  {
    district: 'Liên Chiểu',
    center: [108.1554, 16.0771],
    wards: ['Hòa Minh', 'Hòa Khánh Bắc', 'Hòa Khánh Nam', 'Hòa Hiệp Nam', 'Hòa Hiệp Bắc'],
    streets: [
      'Tôn Đức Thắng', 'Nguyễn Lương Bằng', 'Kinh Dương Vương', 'Hoàng Thị Loan',
      'Nguyễn Sinh Sắc', 'Âu Cơ', 'Lạc Long Quân', 'Ngô Sĩ Liên', 'Phạm Như Xương',
    ],
    weight: 12,
  },
  {
    district: 'Cẩm Lệ',
    center: [108.2035, 16.0175],
    wards: ['Khuê Trung', 'Hòa Thọ Đông', 'Hòa Thọ Tây', 'Hòa An', 'Hòa Phát', 'Hòa Xuân'],
    streets: [
      'Cách Mạng Tháng Tám', 'Nguyễn Hữu Thọ', 'Ông Ích Đường', 'Phạm Hùng', 'Tôn Đản',
      'Trường Chinh', 'Võ An Ninh', '29 Tháng 3', 'Lê Đại Hành',
    ],
    weight: 9,
  },
  {
    district: 'Hòa Vang',
    center: [108.1455, 15.9955],
    wards: ['Hòa Phong', 'Hòa Châu', 'Hòa Tiến', 'Hòa Nhơn', 'Hòa Sơn'],
    streets: ['Quốc lộ 14B', 'Quảng Xương', 'ĐH409', 'Miếu Bông', 'DT602', 'Lê Văn Long'],
    weight: 3,
  },
];

const CANCELLATION_REASONS_CUSTOMER = [
  'Khách hàng thay đổi lịch hẹn sang ngày khác',
  'Tìm được thời gian khác phù hợp hơn với gia đình',
  'Khách có việc đột xuất phải đi công tác',
  'Đặt nhầm khung giờ hoặc địa chỉ làm việc',
  'Gia đình tự thu xếp được người hỗ trợ',
  'Thay đổi nhu cầu dịch vụ trước giờ làm',
];

const CANCELLATION_REASONS_HELPER = [
  'Thợ bận đột xuất việc gia đình trước giờ hẹn',
  'Thợ gặp sự cố phương tiện di chuyển không kịp giờ',
  'Thợ bị ốm đột xuất, không đảm bảo sức khỏe nhận ca',
  'Kẹt lịch công việc trước kéo dài hơn dự kiến',
];

const CANCELLATION_REASONS_SYSTEM = [
  'Quá giờ hẹn nhưng chưa có thợ phù hợp nhận đơn',
  'Hệ thống tự hủy do hết thời hạn ghép đợt',
];

const CANCELLATION_REASONS_ADMIN = [
  'Admin hỗ trợ hủy theo yêu cầu xác nhận từ khách hàng',
  'Admin hủy do trùng lịch yêu cầu',
];

const REVIEW_COMMENTS_5 = [
  'Làm việc rất sạch sẽ, tỉ mỉ từng góc nhỏ, đúng giờ hẹn.',
  'Thợ nhiệt tình, thân thiện, dọn xong gọn gàng ngăn nắp.',
  'Rất hài lòng! Đến sớm 5 phút, thao tác nhanh nhẹn và cẩn thận.',
  'Sẽ đặt lại lần sau, làm cẩn thận và kiểm tra kỹ trước khi bàn giao.',
  'Chú ý từng chi tiết, thái độ lịch sự, gia đình mình rất ưng ý.',
  'Hoàn thành đúng tiến độ, sạch bong từ phòng khách đến bếp.',
  'Tay nghề vững, mang đầy đủ dụng cụ, xử lý rất gọn gàng.',
  'Tuyệt vời, làm việc có tâm và rất tôn trọng đồ đạc trong nhà.',
  'Nhanh gọn, sạch sẽ, không phát sinh thêm chi phí.',
  'Hài lòng ngoài mong đợi, giao tiếp nhẹ nhàng, chuyên nghiệp.',
  'Đúng hẹn, làm chắc tay.',
  'Rất sạch sẽ và chu đáo.',
  'Làm nhanh mà vẫn kỹ.',
  'Ủng hộ thợ 5 sao luôn ạ!',
];

const REVIEW_COMMENTS_4 = [
  'Làm sạch sẽ, tuy nhiên đến muộn hơn giờ hẹn khoảng 10 phút do kẹt xe.',
  'Công việc ổn, gọn gàng, chỉ sót nhẹ phần ban công nhưng đã lau lại khi nhắc.',
  'Thái độ lịch sự, làm cẩn thận, giá cả hợp lý.',
  'Khá hài lòng, hoàn thành đúng yêu cầu cơ bản.',
  'Làm tốt, hơi mất thời gian chút ở khâu dọn bếp.',
];

const REVIEW_COMMENTS_3 = [
  'Hoàn thành cơ bản nhưng một số góc vẫn còn bụi, cần kỹ hơn chút.',
  'Đến trễ 20 phút, thái độ bình thường.',
  'Làm tạm ổn, cần chuẩn bị thêm dụng cụ để làm nhanh hơn.',
];

const HELPER_REPLIES = [
  'Cảm ơn anh/chị đã tin tưởng và đánh giá cho em ạ!',
  'Dạ cảm ơn gia đình rất nhiều, hẹn gặp lại anh/chị lần sau.',
  'Em cảm ơn anh/chị nhiều ạ, có dịp ủng hộ em tiếp nhé!',
  'Cảm ơn góp ý của anh/chị, em sẽ lưu ý hơn ở các đơn tới ạ.',
];

const SERVICE_DESCRIPTIONS_BY_SLUG: Record<string, string[]> = {
  housekeeping_hourly: [
    'Dọn dẹp phòng khách, phòng ngủ, lau sàn, rửa chén bát và thu gom rác sinh hoạt.',
    'Tổng vệ sinh định kỳ căn hộ 2 phòng ngủ, lau kính cửa sổ và dọn nhà bếp.',
    'Lau dọn sàn gỗ, hút bụi sofa và sắp xếp lại đồ dùng phòng khách.',
  ],
  deep_cleaning: [
    'Tổng vệ sinh toàn bộ nhà sau sửa chữa, chà sàn, lau kính và vệ sinh nhà tắm.',
    'Vệ sinh sâu căn hộ 3 tầng, khử mùi bếp và làm sạch trần tường.',
  ],
  cooking: [
    'Đi chợ và nấu bữa cơm gia đình 4 người (3 món mặn, 1 canh, 1 xào).',
    'Chuẩn bị thực đơn bữa tối ít dầu mỡ cho người lớn tuổi và trẻ nhỏ.',
  ],
  laundry: [
    'Giặt giũ quần áo gia đình, phân loại đồ trắng/màu, phơi và gấp gọn.',
    'Giặt chăn ga gối và ủi phẳng đồ công sở theo kg.',
  ],
  caregiving: [
    'Hỗ trợ chăm sóc người cao tuổi tại nhà, nhắc uống thuốc và chuẩn bị bữa nhẹ.',
    'Trông nom trẻ nhỏ buổi sáng/chiều, giữ vệ sinh và cho ăn đúng bữa.',
  ],
  pet_care: [
    'Cho thú cưng ăn, dắt đi dạo công viên gần nhà và vệ sinh khay cát.',
    'Tắm gội, sấy khô và vệ sinh chuồng trại cho cún cưng.',
  ],
  electrician: [
    'Kiểm tra aptomat hay bị nhảy, thay ổ cắm và lắp thêm bóng đèn LED phòng khách.',
    'Xử lý sự cố mất điện cục bộ tầng 2 và thay công tắc đèn hành lang.',
  ],
  plumber: [
    'Sửa vòi nước bồn rửa chén bị rỉ và thông nghẹt nhẹ đường ống thoát nước.',
    'Thay phao bồn cầu, kiểm tra đường ống cấp nước nhà vệ sinh.',
  ],
  moving_help: [
    'Đóng gói đồ đạc phòng trọ, khiêng tủ lạnh nhỏ và bàn học sang căn hộ mới.',
    'Hỗ trợ bốc xếp và vận chuyển đồ gia đình nội thành Đà Nẵng.',
  ],
  handyman: [
    'Bốc xếp hàng hóa gọn gàng lên xe tải nhỏ và sắp xếp vào kho tầng trệt.',
    'Hỗ trợ khuân vác đồ nội thất, bàn ghế và vật dụng gia đình.',
  ],
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function stripVietnameseTones(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function buildDaNangAddress(rng: () => number, districtOverride?: DistrictCatalog) {
  let chosen = districtOverride;
  if (!chosen) {
    const totalWeight = DANANG_DISTRICTS.reduce((sum, d) => sum + d.weight, 0);
    let r = rng() * totalWeight;
    for (const d of DANANG_DISTRICTS) {
      r -= d.weight;
      if (r <= 0) {
        chosen = d;
        break;
      }
    }
    chosen = chosen ?? DANANG_DISTRICTS[0]!;
  }
  const ward = pick(rng, chosen.wards);
  const street = pick(rng, chosen.streets);
  const houseNo = randInt(rng, 12, 468);
  const hasAlley = rng() < 0.25;
  const streetPart = hasAlley ? `${houseNo}/${randInt(rng, 2, 24)} ${street}` : `${houseNo} ${street}`;
  // Slight spatial spread (~±2.2km around district center)
  const lng = Number((chosen.center[0] + (rng() - 0.5) * 0.036).toFixed(6));
  const lat = Number((chosen.center[1] + (rng() - 0.5) * 0.032).toFixed(6));
  return {
    districtCatalog: chosen,
    streetPart,
    ward,
    district: chosen.district,
    city: 'Đà Nẵng',
    full_address: `${streetPart}, ${ward}, ${chosen.district}, Đà Nẵng`,
    coordinates: [lng, lat] as [number, number],
  };
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

/** Pick time of day in Vietnam (UTC+7): busy morning & afternoon, lighter evening. */
function pickTimeOfDayMinutes(rng: () => number): number {
  const r = rng();
  let hour: number;
  if (r < 0.43) {
    hour = randInt(rng, 7, 11); // morning peak
  } else if (r < 0.85) {
    hour = randInt(rng, 13, 17); // afternoon peak
  } else {
    hour = randInt(rng, 18, 20); // evening
  }
  const min = pick(rng, [0, 30]);
  return hour * 60 + min;
}

function formatHm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function vnDateParts(date: Date): { year: number; month: number; day: number; dow: number } {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return {
    year: vn.getUTCFullYear(),
    month: vn.getUTCMonth() + 1,
    day: vn.getUTCDate(),
    dow: vn.getUTCDay(),
  };
}

function toVnDateMidnightUtc(date: Date): Date {
  const { year, month, day } = vnDateParts(date);
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

function buildVnInstant(date: Date, totalMinutes: number): Date {
  const { year, month, day } = vnDateParts(date);
  const y = String(year);
  const mo = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  const hm = formatHm(totalMinutes);
  return new Date(`${y}-${mo}-${d}T${hm}:00+07:00`);
}

/** Pick a historical timestamp inside last 180 days, favoring weekends (~1.45x). */
function pickHistoricalJobWindow(rng: () => number, nowMs: number, durationHours: number) {
  const maxDaysAgo = 180;
  let dayOffset = randInt(rng, 2, maxDaysAgo);
  // Weekend boost via rejection / re-roll on ~32% of weekdays
  for (let tries = 0; tries < 2; tries++) {
    const candidate = new Date(nowMs - dayOffset * 24 * 60 * 60 * 1000);
    const { dow } = vnDateParts(candidate);
    if (dow === 0 || dow === 6 || rng() > 0.32) break;
    dayOffset = randInt(rng, 2, maxDaysAgo);
  }
  const dayDate = new Date(nowMs - dayOffset * 24 * 60 * 60 * 1000);
  const startMin = pickTimeOfDayMinutes(rng);
  const endMin = Math.min(22 * 60 + 30, startMin + Math.round(durationHours * 60));
  const preferredStart = buildVnInstant(dayDate, startMin);
  const createdOffsetMs = randInt(rng, 2 * 60, 36 * 60) * 60 * 1000;
  const createdAt = new Date(preferredStart.getTime() - createdOffsetMs);
  const confirmedAt = new Date(createdAt.getTime() + randInt(rng, 1, 18) * 60 * 1000);
  const onTheWayAt = new Date(preferredStart.getTime() - randInt(rng, 12, 28) * 60 * 1000);
  const arrivedAt = new Date(preferredStart.getTime() + randInt(rng, -4, 5) * 60 * 1000);
  const startedAt = new Date(arrivedAt.getTime() + randInt(rng, 1, 6) * 60 * 1000);
  const pendingReviewAt = new Date(
    startedAt.getTime() + Math.round(durationHours * 60) * 60 * 1000,
  );
  const completedAtRaw = pendingReviewAt.getTime() + randInt(rng, 5, 140) * 60 * 1000;
  const completedAt = new Date(Math.min(nowMs - 60 * 60 * 1000, completedAtRaw));
  return {
    preferredDate: toVnDateMidnightUtc(dayDate),
    preferredTimeStart: formatHm(startMin),
    preferredTimeEnd: formatHm(endMin),
    preferredStart,
    createdAt,
    confirmedAt,
    onTheWayAt,
    arrivedAt,
    startedAt,
    pendingReviewAt,
    completedAt,
  };
}

async function insertBatches(
  db: mongoose.mongo.Db,
  collectionName: string,
  docs: any[],
): Promise<void> {
  if (!docs.length) return;
  const col = db.collection(collectionName);
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const slice = docs.slice(i, i + BATCH_SIZE);
    await col.insertMany(slice, { ordered: false });
  }
}

// ─── Main Seed Routine ───────────────────────────────────────────────────────

async function main() {
  const rng = createRng(20261211);
  const uri = resolveMongoUri();
  console.log(`[${IS_DRY_RUN ? 'DRY-RUN' : 'REAL-SEED'}] Connecting to MongoDB: ${maskMongoUri(uri)}`);
  await mongoose.connect(uri);

  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB connection db handle is unavailable');

  // 1. Refuse to run if seed_tag already exists in ANY collection
  const existingTagged = await collectCollectionCounts(db, SEEDED_COLLECTIONS, {
    seed_tag: SEED_TAG,
  });
  const totalTaggedExisting = Object.values(existingTagged).reduce((a, b) => a + b, 0);
  if (totalTaggedExisting > 0) {
    console.error(
      `ABORT: Found ${totalTaggedExisting} existing documents with seed_tag="${SEED_TAG}". Refusing duplicate seed.`,
    );
    console.error(JSON.stringify(existingTagged, null, 2));
    await mongoose.disconnect();
    process.exit(1);
  }

  // 2. Capture baseline DB counts & existing user identifiers
  const countsBefore = await collectCollectionCounts(db, SEEDED_COLLECTIONS);
  const jobStatusBeforeRows = await db
    .collection('jobs')
    .aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
    .toArray();
  const jobStatusesBefore = Object.fromEntries(
    jobStatusBeforeRows.map((r: any) => [String(r._id), Number(r.count)]),
  );

  const existingUsers = await db
    .collection('users')
    .find({}, { projection: { phone: 1, email: 1, full_name: 1 } })
    .toArray();
  const usedPhones = new Set<string>(
    existingUsers.map((u: any) => String(u.phone || '')).filter(Boolean),
  );
  const usedEmails = new Set<string>(
    existingUsers.map((u: any) => String(u.email || '').toLowerCase()).filter(Boolean),
  );

  // Verify real protected accounts exist cleanly
  for (const p of PROTECTED_REAL_PHONES) {
    if (!usedPhones.has(p)) {
      throw new Error(`Expected real account ${p} was not found in database!`);
    }
  }

  // 3. Load real active services (never create services)
  interface RealServiceDoc {
    _id: Types.ObjectId;
    name: string;
    slug: string;
    description?: string;
    base_price?: number;
    base_price_min?: number;
    price_range_min?: number;
    pricing_unit?: string;
    estimated_duration_min?: number;
    platform_fee_percent?: number;
  }
  const realServices = (await db
    .collection('services')
    .find({ status: 'active' })
    .toArray()) as unknown as RealServiceDoc[];
  if (realServices.length < 5) {
    throw new Error(`Expected active real services in DB, found only ${realServices.length}`);
  }

  // 4. Snapshot Vinh (0365290805) and Minh (0334818713)
  const loadTargetHelperSnapshot = async (phone: string): Promise<HelperSnapshotData> => {
    const userDoc = await db.collection('users').findOne({ phone });
    if (!userDoc) throw new Error(`Missing target helper user ${phone}`);
    const hpDoc = await db.collection('helperprofiles').findOne({ user_id: userDoc._id });
    if (!hpDoc) throw new Error(`Missing helperprofile for ${phone}`);
    const walletDoc = await db.collection('wallets').findOne({ user_id: userDoc._id });
    const loyaltyDoc = await db.collection('loyaltyaccounts').findOne({ user_id: userDoc._id });
    return {
      user_id: String(userDoc._id),
      phone,
      full_name: String(userDoc.full_name || ''),
      helper_profile_id: String(hpDoc._id),
      helper_profile: {
        completed_jobs: Number(hpDoc.completed_jobs ?? 0),
        rating: Number(hpDoc.rating ?? 0),
        total_reviews: Number(hpDoc.total_reviews ?? 0),
        completion_rate:
          hpDoc.completion_rate === undefined || hpDoc.completion_rate === null
            ? null
            : Number(hpDoc.completion_rate),
        performance_score: Number(hpDoc.performance_score ?? 0),
        score_breakdown: {
          distance: Number(hpDoc.score_breakdown?.distance ?? 0),
          jobs: Number(hpDoc.score_breakdown?.jobs ?? 0),
          rating: Number(hpDoc.score_breakdown?.rating ?? 0),
          completion: Number(hpDoc.score_breakdown?.completion ?? 7.5),
        },
        score_updated_at: hpDoc.score_updated_at ? new Date(hpDoc.score_updated_at) : null,
        cancellations_last_7_days: Number(hpDoc.cancellations_last_7_days ?? 0),
        penalty_points: Number(hpDoc.penalty_points ?? 0),
      },
      wallet_id: walletDoc ? String(walletDoc._id) : null,
      wallet: walletDoc
        ? {
            balance: Number(walletDoc.balance ?? 0),
            simulated_balance: Number(walletDoc.simulated_balance ?? 0),
            total_earned: Number(walletDoc.total_earned ?? 0),
            commission_debt: Number(walletDoc.commission_debt ?? 0),
            total_withdrawn: Number(walletDoc.total_withdrawn ?? 0),
          }
        : null,
      loyalty_account_id: loyaltyDoc ? String(loyaltyDoc._id) : null,
      loyalty: loyaltyDoc
        ? {
            points_balance: Number(loyaltyDoc.points_balance ?? 0),
            lifetime_points: Number(loyaltyDoc.lifetime_points ?? 0),
          }
        : null,
    };
  };

  const vinhSnap = await loadTargetHelperSnapshot(REAL_TARGET_HELPER_PHONES.VINH);
  const minhSnap = await loadTargetHelperSnapshot(REAL_TARGET_HELPER_PHONES.MINH);

  // Also query exact current review sums and self-cancellations for Vinh & Minh
  const getExistingHelperAggregates = async (userId: Types.ObjectId) => {
    const revAgg = await db
      .collection('reviews')
      .aggregate([
        { $match: { helper_id: userId, is_hidden: { $ne: true } } },
        { $group: { _id: null, sum: { $sum: '$rating' }, cnt: { $sum: 1 } } },
      ])
      .toArray();
    const selfCancels = await db
      .collection('jobs')
      .countDocuments({ helper_id: userId, status: JobStatus.CANCELLED, cancelled_by_role: 'helper' });
    return {
      reviewSum: Number(revAgg[0]?.sum ?? 0),
      reviewCount: Number(revAgg[0]?.cnt ?? 0),
      selfCancels: Number(selfCancels ?? 0),
    };
  };

  const vinhExistingAgg = await getExistingHelperAggregates(new Types.ObjectId(vinhSnap.user_id));
  const minhExistingAgg = await getExistingHelperAggregates(new Types.ObjectId(minhSnap.user_id));

  console.log('\n=== BASELINE SNAPSHOT (BEFORE SEED) ===');
  console.log('Vinh (0365290805):', JSON.stringify(vinhSnap.helper_profile), 'wallet:', JSON.stringify(vinhSnap.wallet), 'loyalty:', JSON.stringify(vinhSnap.loyalty));
  console.log('Minh (0334818713):', JSON.stringify(minhSnap.helper_profile), 'wallet:', JSON.stringify(minhSnap.wallet), 'loyalty:', JSON.stringify(minhSnap.loyalty));

  // Shared pre-hashed password (never used for login in real demo)
  const sharedPasswordHash = bcrypt.hashSync('DemoSeed@2026', 6);
  const now = new Date();
  const nowMs = now.getTime();

  const nextPhone = (): string => {
    for (let attempt = 0; attempt < 500; attempt++) {
      const prefix = pick(rng, VN_PHONE_PREFIXES);
      const tail = String(randInt(rng, 1000000, 9999999));
      const phone = `${prefix}${tail}`;
      if (!usedPhones.has(phone)) {
        usedPhones.add(phone);
        return phone;
      }
    }
    throw new Error('Failed to generate unique Vietnamese phone number');
  };

  const nextPersonNameAndEmail = (gender: 'male' | 'female', indexTag: number) => {
    const sur = pick(rng, SURNAMES);
    const mid =
      gender === 'male' ? pick(rng, MIDDLE_NAMES_MALE) : pick(rng, MIDDLE_NAMES_FEMALE);
    const given =
      gender === 'male' ? pick(rng, GIVEN_NAMES_MALE) : pick(rng, GIVEN_NAMES_FEMALE);
    const fullName = `${sur} ${mid} ${given}`;
    const slug = stripVietnameseTones(`${given}.${sur}.${mid}`)
      .replace(/[^a-z0-9.]/g, '')
      .replace(/\.+/g, '.');
    let email = `${slug}.${indexTag}@demo.greenhouse.vn`;
    let suffix = 1;
    while (usedEmails.has(email)) {
      email = `${slug}.${indexTag}_${suffix++}@demo.greenhouse.vn`;
    }
    usedEmails.add(email);
    return { fullName, email };
  };

  // ─── 5. Build 350 Seeded Helpers (ALL offline!) ───────────────────────────

  interface SimHelper {
    isRealTarget: boolean;
    userId: Types.ObjectId;
    phone: string;
    fullName: string;
    email?: string;
    gender?: 'male' | 'female';
    verificationStatus: VerificationStatus;
    districtCatalog: DistrictCatalog;
    coordinates: [number, number];
    workingAreas: string[];
    serviceIds: Types.ObjectId[];
    createdAt: Date;
    // Planned workload & score stats:
    band: 'vinh' | 'minh' | 'A' | 'B' | 'C' | 'D' | 'zero' | 'unverified';
    plannedCompleted: number;
    plannedSelfCancels: number;
    targetMinRating: number;
    // Populated as jobs/reviews generate:
    actualCompleted: number;
    actualSelfCancels: number;
    reviewSum: number;
    reviewCount: number;
    computedRating: number;
    baseScore: number;
    completionRate: number;
    scoreBreakdown: { distance: number; jobs: number; rating: number; completion: number };
    walletId: Types.ObjectId;
    walletInitialBalance: number;
    walletInitialTotalEarned: number;
    earnedTxs: { jobId: Types.ObjectId; amount: number; at: Date; title: string }[];
  }

  const seededUsers: any[] = [];
  const seededHelperProfiles: any[] = [];
  const seededCustomerProfiles: any[] = [];
  const seededWallets: any[] = [];

  const simHelpers: SimHelper[] = [];

  // Target Vinh & Minh descriptors (never inserted into users/helperprofiles/wallets — only tracked for jobs & targeted delta updates)
  const vinhHelper: SimHelper = {
    isRealTarget: true,
    userId: new Types.ObjectId(vinhSnap.user_id),
    phone: vinhSnap.phone,
    fullName: vinhSnap.full_name,
    verificationStatus: VerificationStatus.APPROVED,
    districtCatalog: DANANG_DISTRICTS[1]!, // Thanh Khê
    coordinates: [108.1912, 16.0642],
    workingAreas: ['Thanh Khê', 'Hải Châu', 'Liên Chiểu', 'Cẩm Lệ'],
    serviceIds: realServices.map((s: any) => s._id as Types.ObjectId),
    createdAt: new Date(nowMs - 200 * 86400000),
    band: 'vinh',
    plannedCompleted: Math.max(0, 100 - vinhSnap.helper_profile.completed_jobs), // 27 + 73 = 100
    plannedSelfCancels: vinhExistingAgg.selfCancels, // stay 1
    targetMinRating: 5.0,
    actualCompleted: vinhSnap.helper_profile.completed_jobs,
    actualSelfCancels: vinhExistingAgg.selfCancels,
    reviewSum: vinhExistingAgg.reviewSum,
    reviewCount: vinhExistingAgg.reviewCount,
    computedRating: 5.0,
    baseScore: 59.9,
    completionRate: 99.0,
    scoreBreakdown: { distance: 0, jobs: 25, rating: 20, completion: 14.9 },
    walletId: new Types.ObjectId(vinhSnap.wallet_id!),
    walletInitialBalance: vinhSnap.wallet!.balance,
    walletInitialTotalEarned: vinhSnap.wallet!.total_earned,
    earnedTxs: [],
  };

  const minhHelper: SimHelper = {
    isRealTarget: true,
    userId: new Types.ObjectId(minhSnap.user_id),
    phone: minhSnap.phone,
    fullName: minhSnap.full_name,
    verificationStatus: VerificationStatus.APPROVED,
    districtCatalog: DANANG_DISTRICTS[0]!, // Hải Châu
    coordinates: [108.2172, 16.0608],
    workingAreas: ['Hải Châu', 'Thanh Khê', 'Sơn Trà'],
    serviceIds: realServices.slice(0, 5).map((s: any) => s._id as Types.ObjectId),
    createdAt: new Date(nowMs - 190 * 86400000),
    band: 'minh',
    plannedCompleted: Math.max(0, 10 - minhSnap.helper_profile.completed_jobs), // 3 + 7 = 10
    plannedSelfCancels: minhExistingAgg.selfCancels, // stay 0
    targetMinRating: 4.85,
    actualCompleted: minhSnap.helper_profile.completed_jobs,
    actualSelfCancels: minhExistingAgg.selfCancels,
    reviewSum: minhExistingAgg.reviewSum,
    reviewCount: minhExistingAgg.reviewCount,
    computedRating: 4.9,
    baseScore: 39.6,
    completionRate: 100,
    scoreBreakdown: { distance: 0, jobs: 5, rating: 19.6, completion: 15 },
    walletId: new Types.ObjectId(minhSnap.wallet_id!),
    walletInitialBalance: minhSnap.wallet!.balance,
    walletInitialTotalEarned: minhSnap.wallet!.total_earned,
    earnedTxs: [],
  };

  // Seeded helper completed-job distribution across 350 helpers summing to exact (3120 - vinhAdd - minhAdd)
  const seededCompletedTarget =
    STATUS_TARGETS.completed - vinhHelper.plannedCompleted - minhHelper.plannedCompleted;

  // Bands: 22 top (A), 48 experienced (B), 110 mid (C), 110 light (D), 30 approved zero-job, 20 pending, 10 unsubmitted/rejected
  const plannedCounts: { band: SimHelper['band']; verification: VerificationStatus; jobs: number; cancels: number }[] = [];
  for (let i = 0; i < 22; i++) plannedCounts.push({ band: 'A', verification: VerificationStatus.APPROVED, jobs: randInt(rng, 48, 66), cancels: rng() < 0.35 ? 1 : 0 });
  for (let i = 0; i < 48; i++) plannedCounts.push({ band: 'B', verification: VerificationStatus.APPROVED, jobs: randInt(rng, 16, 30), cancels: rng() < 0.35 ? 1 : 0 });
  for (let i = 0; i < 110; i++) plannedCounts.push({ band: 'C', verification: VerificationStatus.APPROVED, jobs: randInt(rng, 4, 9), cancels: rng() < 0.25 ? 1 : 0 });
  for (let i = 0; i < 110; i++) plannedCounts.push({ band: 'D', verification: VerificationStatus.APPROVED, jobs: randInt(rng, 1, 3), cancels: 0 });
  for (let i = 0; i < 30; i++) plannedCounts.push({ band: 'zero', verification: VerificationStatus.APPROVED, jobs: 0, cancels: 0 });
  for (let i = 0; i < 20; i++) plannedCounts.push({ band: 'unverified', verification: VerificationStatus.PENDING, jobs: 0, cancels: 0 });
  for (let i = 0; i < 10; i++) {
    plannedCounts.push({
      band: 'unverified',
      verification: i < 6 ? VerificationStatus.UNSUBMITTED : VerificationStatus.REJECTED,
      jobs: 0,
      cancels: 0,
    });
  }

  // Balance exact sum to seededCompletedTarget across bands A & B
  let currentSeededSum = plannedCounts.reduce((acc, p) => acc + p.jobs, 0);
  let cursor = 0;
  while (currentSeededSum !== seededCompletedTarget) {
    const item = plannedCounts[cursor % 70]!; // adjust within top 70 (bands A/B)
    if (currentSeededSum < seededCompletedTarget && item.jobs < 72) {
      item.jobs++;
      currentSeededSum++;
    } else if (currentSeededSum > seededCompletedTarget && item.jobs > 15) {
      item.jobs--;
      currentSeededSum--;
    }
    cursor++;
  }

  // Balance exact helper self-cancellations (~80 = 25% of 320 cancelled jobs)
  const targetSeededSelfCancels = 80;
  let currentSelfCancels = plannedCounts.reduce((acc, p) => acc + p.cancels, 0);
  let cancelCursor = 0;
  while (currentSelfCancels !== targetSeededSelfCancels) {
    const item = plannedCounts[cancelCursor % 180]!; // bands A/B/C only
    if (currentSelfCancels < targetSeededSelfCancels && item.cancels < 1 && item.jobs >= 4) {
      item.cancels++;
      currentSelfCancels++;
    } else if (currentSelfCancels > targetSeededSelfCancels && item.cancels > 0) {
      item.cancels--;
      currentSelfCancels--;
    }
    cancelCursor++;
  }

  const serviceList = [...realServices];
  for (let i = 0; i < TARGET_HELPERS; i++) {
    const spec = plannedCounts[i]!;
    const gender: 'male' | 'female' = rng() < 0.45 ? 'male' : 'female';
    const { fullName, email } = nextPersonNameAndEmail(gender, 1000 + i);
    const phone = nextPhone();
    const userId = new Types.ObjectId();
    const walletId = new Types.ObjectId();
    const addr = buildDaNangAddress(rng);
    const createdAt = new Date(nowMs - randInt(rng, 25, 220) * 86400000);

    // Choose 2..6 real service IDs; ensure top bands cover diverse services
    const svcCount = spec.band === 'A' ? randInt(rng, 4, 7) : randInt(rng, 2, 5);
    const shuffledSvcs = shuffle(rng, [...serviceList]);
    const serviceIds = shuffledSvcs.slice(0, svcCount).map((s: any) => s._id as Types.ObjectId);
    const workingAreas = Array.from(
      new Set([
        addr.district,
        pick(rng, DANANG_DISTRICTS).district,
        pick(rng, DANANG_DISTRICTS).district,
      ]),
    );

    seededUsers.push({
      _id: userId,
      phone,
      email,
      full_name: fullName,
      gender,
      password_hash: sharedPasswordHash,
      roles: [UserRole.HELPER],
      active_role: UserRole.HELPER,
      status: UserStatus.ACTIVE,
      is_verified: true,
      fcm_token: null,
      push_tokens: [],
      language: 'vi',
      voip_tokens: [],
      is_deleted: false,
      deleted_at: null,
      token_version: 0,
      tokens: [],
      invalid_tokens: [],
      notification_settings: {
        order_updates: true,
        chat_messages: true,
        promotions: true,
        vouchers: true,
        sound: true,
        vibration: true,
      },
      created_at: createdAt,
      updated_at: createdAt,
      seed_tag: SEED_TAG,
    });

    seededWallets.push({
      _id: walletId,
      user_id: userId,
      balance: 0, // populated from earning transactions below
      simulated_balance: 0,
      withdrawal_in_progress: false,
      total_earned: 0,
      commission_debt: 0,
      total_withdrawn: 0,
      currency: 'VND',
      created_at: createdAt,
      updated_at: createdAt,
      seed_tag: SEED_TAG,
    });

    simHelpers.push({
      isRealTarget: false,
      userId,
      phone,
      fullName,
      email,
      gender,
      verificationStatus: spec.verification,
      districtCatalog: addr.districtCatalog,
      coordinates: addr.coordinates,
      workingAreas,
      serviceIds,
      createdAt,
      band: spec.band,
      plannedCompleted: spec.jobs,
      plannedSelfCancels: spec.cancels,
      targetMinRating: spec.band === 'A' ? 4.8 : spec.band === 'B' ? 4.5 : 4.2,
      actualCompleted: 0,
      actualSelfCancels: 0,
      reviewSum: 0,
      reviewCount: 0,
      computedRating: 0,
      baseScore: 7.5,
      completionRate: 50,
      scoreBreakdown: { distance: 0, jobs: 0, rating: 0, completion: 7.5 },
      walletId,
      walletInitialBalance: 0,
      walletInitialTotalEarned: 0,
      earnedTxs: [],
    });
  }

  // ─── 6. Build 1,800 Seeded Customers ──────────────────────────────────────

  interface SimCustomer {
    userId: Types.ObjectId;
    phone: string;
    fullName: string;
    email: string;
    addr: ReturnType<typeof buildDaNangAddress>;
    createdAt: Date;
    plannedJobs: number;
    totalJobs: number;
    completedJobs: number;
    cancelledJobs: number;
    totalSpent: number;
    walletId: Types.ObjectId;
    preferredMethod: 'wallet' | 'vietqr' | 'momo' | 'zalopay';
    walletPayments: { jobId: Types.ObjectId; amount: number; method: string; at: Date; title: string }[];
    loyaltyEarns: { jobId: Types.ObjectId; points: number; at: Date }[];
  }

  // Allocate exact 4,000 jobs across 1,800 customers:
  // ~850 x 1 job = 850; ~650 x 2-3 jobs = ~1550; ~300 x 4-10 jobs = ~1600 -> adjusted exactly to 4,000
  const custPlannedJobs: number[] = [];
  for (let i = 0; i < 850; i++) custPlannedJobs.push(1);
  for (let i = 0; i < 650; i++) custPlannedJobs.push(randInt(rng, 2, 3));
  for (let i = 0; i < 300; i++) custPlannedJobs.push(randInt(rng, 4, 8));
  let totalCustJobs = custPlannedJobs.reduce((a, b) => a + b, 0);
  let cIdx = 1500; // adjust among heavy customers first
  while (totalCustJobs !== TARGET_JOBS) {
    const idx = cIdx % TARGET_CUSTOMERS;
    if (totalCustJobs < TARGET_JOBS && custPlannedJobs[idx]! < 12) {
      custPlannedJobs[idx]!++;
      totalCustJobs++;
    } else if (totalCustJobs > TARGET_JOBS && custPlannedJobs[idx]! > 1) {
      custPlannedJobs[idx]!--;
      totalCustJobs--;
    }
    cIdx++;
  }
  shuffle(rng, custPlannedJobs);

  const simCustomers: SimCustomer[] = [];
  for (let i = 0; i < TARGET_CUSTOMERS; i++) {
    const gender: 'male' | 'female' = rng() < 0.42 ? 'male' : 'female';
    const { fullName, email } = nextPersonNameAndEmail(gender, 5000 + i);
    const phone = nextPhone();
    const userId = new Types.ObjectId();
    const walletId = new Types.ObjectId();
    const addr = buildDaNangAddress(rng);
    const createdAt = new Date(nowMs - randInt(rng, 10, 220) * 86400000);
    const preferredMethod = pick(rng, ['wallet', 'wallet', 'wallet', 'vietqr', 'momo', 'zalopay'] as const);

    seededUsers.push({
      _id: userId,
      phone,
      email,
      full_name: fullName,
      gender,
      password_hash: sharedPasswordHash,
      roles: [UserRole.CUSTOMER],
      active_role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      is_verified: true,
      fcm_token: null,
      push_tokens: [],
      language: 'vi',
      voip_tokens: [],
      is_deleted: false,
      deleted_at: null,
      token_version: 0,
      tokens: [],
      invalid_tokens: [],
      notification_settings: {
        order_updates: true,
        chat_messages: true,
        promotions: true,
        vouchers: true,
        sound: true,
        vibration: true,
      },
      created_at: createdAt,
      updated_at: createdAt,
      seed_tag: SEED_TAG,
    });

    seededWallets.push({
      _id: walletId,
      user_id: userId,
      balance: 0,
      simulated_balance: 0,
      withdrawal_in_progress: false,
      total_earned: 0,
      commission_debt: 0,
      total_withdrawn: 0,
      currency: 'VND',
      created_at: createdAt,
      updated_at: createdAt,
      seed_tag: SEED_TAG,
    });

    simCustomers.push({
      userId,
      phone,
      fullName,
      email,
      addr,
      createdAt,
      plannedJobs: custPlannedJobs[i]!,
      totalJobs: 0,
      completedJobs: 0,
      cancelledJobs: 0,
      totalSpent: 0,
      walletId,
      preferredMethod,
      walletPayments: [],
      loyaltyEarns: [],
    });
  }

  // Build shuffled pool of 4,000 customer slots
  const customerSlots: SimCustomer[] = [];
  for (const c of simCustomers) {
    for (let k = 0; k < c.plannedJobs; k++) customerSlots.push(c);
  }
  shuffle(rng, customerSlots);

  // ─── 7. Pre-compute Helper Ratings & Base Scores (R41) ────────────────────
  // Every helper's final completed_jobs, selfCancels, and review ratings are
  // finalized up-front so requested_tier assignment per job matches R41 100%!

  const allHelpersIncludingTargets = [vinhHelper, minhHelper, ...simHelpers];

  // Plan reviews per completed job index on each helper
  // Vinh: 50 of 73 jobs reviewed (49 x 5★, 1 x 4★ -> 5.0 average)
  // Minh: 6 of 7 jobs reviewed (1 x 4★, 5 x 5★ -> 4.9 average)
  // Seeded helpers: ~64% of their completed jobs reviewed, skewed 4.5-5.0 with occasional 3-4★
  const plannedReviewRatingsByHelper = new Map<string, (number | null)[]>();

  for (const h of allHelpersIncludingTargets) {
    const slots: (number | null)[] = new Array(h.plannedCompleted).fill(null);
    if (h.plannedCompleted > 0) {
      if (h.band === 'vinh') {
        // 50 reviews out of 73 completed jobs: 49 x 5★ + 1 x 4★
        const idxs = shuffle(
          rng,
          Array.from({ length: h.plannedCompleted }, (_, idx) => idx),
        ).slice(0, 50);
        idxs.forEach((jobIdx, pos) => {
          slots[jobIdx] = pos === 0 ? 4 : 5;
        });
      } else if (h.band === 'minh') {
        // 6 reviews out of 7 completed jobs: 1 x 4★ + 5 x 5★
        const idxs = shuffle(
          rng,
          Array.from({ length: h.plannedCompleted }, (_, idx) => idx),
        ).slice(0, 6);
        idxs.forEach((jobIdx, pos) => {
          slots[jobIdx] = pos === 0 ? 4 : 5;
        });
      } else {
        // ~64% reviewed; ensure at least 1 review if plannedCompleted >= 2
        let reviewTarget = Math.round(h.plannedCompleted * (0.6 + rng() * 0.1));
        if (h.plannedCompleted >= 2 && reviewTarget < 1) reviewTarget = 1;
        reviewTarget = Math.min(h.plannedCompleted, reviewTarget);
        const idxs = shuffle(
          rng,
          Array.from({ length: h.plannedCompleted }, (_, idx) => idx),
        ).slice(0, reviewTarget);
        for (const jobIdx of idxs) {
          const r = rng();
          if (h.band === 'A') {
            slots[jobIdx] = r < 0.88 ? 5 : 4;
          } else if (h.band === 'B') {
            slots[jobIdx] = r < 0.78 ? 5 : r < 0.96 ? 4 : 3;
          } else {
            slots[jobIdx] = r < 0.68 ? 5 : r < 0.92 ? 4 : 3;
          }
        }
      }
    }

    let rSum = h.reviewSum;
    let rCnt = h.reviewCount;
    for (const r of slots) {
      if (r !== null) {
        rSum += r;
        rCnt++;
      }
    }
    const finalCompleted = h.isRealTarget
      ? h.actualCompleted + h.plannedCompleted
      : h.plannedCompleted;
    const avgRating = rCnt > 0 ? Math.round((rSum / rCnt) * 10) / 10 : 0;
    const scoreRes = computeHelperScore(
      helperScoreInputFromProfile(
        {
          rating: avgRating,
          completed_jobs: finalCompleted,
          helperCancels: h.plannedSelfCancels,
        },
        h.isRealTarget && h.band === 'vinh'
          ? vinhSnap.helper_profile.cancellations_last_7_days
          : h.isRealTarget && h.band === 'minh'
            ? minhSnap.helper_profile.cancellations_last_7_days
            : 0,
        h.plannedSelfCancels,
      ),
    );
    if (!h.isRealTarget) {
      h.reviewSum = rSum;
      h.reviewCount = rCnt;
    }
    h.computedRating = avgRating;
    h.baseScore = scoreRes.total;
    h.completionRate = computeCompletionRatePercent(finalCompleted, h.plannedSelfCancels);
    h.scoreBreakdown = scoreRes.breakdown;
    plannedReviewRatingsByHelper.set(String(h.userId), slots);
  }

  // Helper service lookup (ensure assigned helper supports the picked service)
  const approvedHelpers = allHelpersIncludingTargets.filter(
    h => h.verificationStatus === VerificationStatus.APPROVED,
  );
  const seededApprovedHelpers = approvedHelpers.filter(h => !h.isRealTarget);

  const pickServiceForHelper = (h: SimHelper) => {
    if (h.serviceIds.length > 0) {
      const sid = pick(rng, h.serviceIds);
      const found = realServices.find((s: any) => String(s._id) === String(sid));
      if (found) return found;
    }
    return pick(rng, realServices);
  };

  /**
   * Compute distance km and guarantee helper meets requested_tier at that job distance!
   */
  const pickTierAndCoordsForHelper = (
    h: SimHelper,
    requestedTierCandidate: HelperTierKey,
  ): {
    tier: HelperTierKey;
    address: ReturnType<typeof buildDaNangAddress>;
    distanceKm: number;
  } => {
    const finalCompleted = h.isRealTarget
      ? h.actualCompleted + h.plannedCompleted
      : h.plannedCompleted;
    const cancelsInWindow =
      h.band === 'vinh'
        ? vinhSnap.helper_profile.cancellations_last_7_days
        : h.band === 'minh'
          ? minhSnap.helper_profile.cancellations_last_7_days
          : 0;

    // Determine max allowed distance for requestedTierCandidate, otherwise downgrade tier
    let tier = requestedTierCandidate;
    const checkScoreAt = (dKm: number) =>
      computeHelperScore({
        distanceKm: dKm,
        completedJobs: finalCompleted,
        helperCancels: h.plannedSelfCancels,
        rating: h.computedRating,
        cancellationsInWindow: cancelsInWindow,
      }).total;

    if (tier === 'premium' && !doesHelperMeetTier(checkScoreAt(1.0), 'premium')) {
      tier = 'plus';
    }
    if (tier === 'plus' && !doesHelperMeetTier(checkScoreAt(1.0), 'plus')) {
      tier = 'standard';
    }

    // Generate job coordinates relative to helper's district so distanceKm satisfies tier threshold
    for (let attempt = 0; attempt < 15; attempt++) {
      const addr = buildDaNangAddress(rng, attempt < 10 ? h.districtCatalog : undefined);
      const dist = haversineKm(
        addr.coordinates[1],
        addr.coordinates[0],
        h.coordinates[1],
        h.coordinates[0],
      );
      if (dist <= 16 && doesHelperMeetTier(checkScoreAt(dist), tier)) {
        return { tier, address: addr, distanceKm: dist };
      }
    }

    // Fallback tightly within 1.5km of helper
    const addr = buildDaNangAddress(rng, h.districtCatalog);
    const lng = Number((h.coordinates[0] + (rng() - 0.5) * 0.014).toFixed(6));
    const lat = Number((h.coordinates[1] + (rng() - 0.5) * 0.014).toFixed(6));
    addr.coordinates = [lng, lat];
    const dist = haversineKm(lat, lng, h.coordinates[1], h.coordinates[0]);
    if (!doesHelperMeetTier(checkScoreAt(dist), tier)) {
      tier = doesHelperMeetTier(checkScoreAt(dist), 'plus') ? 'plus' : 'standard';
    }
    return { tier, address: addr, distanceKm: dist };
  };

  // ─── 8. Build All 4,000 Jobs, Contracts, Reviews, Transactions, Loyalty ──

  const seededJobs: any[] = [];
  const seededContracts: any[] = [];
  const seededReviews: any[] = [];
  const seededTransactions: any[] = [];
  const seededLoyaltyAccounts: any[] = [];
  const seededLoyaltyTransactions: any[] = [];

  let slotCursor = 0;

  // Build helper task queue for the 3,120 completed jobs
  const completedAssignments: { helper: SimHelper; reviewRating: number | null; preferredTier: HelperTierKey }[] = [];
  for (const h of allHelpersIncludingTargets) {
    const revSlots = plannedReviewRatingsByHelper.get(String(h.userId)) ?? [];
    for (let k = 0; k < h.plannedCompleted; k++) {
      let preferredTier: HelperTierKey = 'standard';
      if (h.band === 'vinh') {
        preferredTier = k < 42 ? 'plus' : 'premium';
      } else if (h.band === 'minh') {
        preferredTier = 'standard';
      } else if (h.band === 'A') {
        const r = rng();
        preferredTier = r < 0.42 ? 'premium' : r < 0.8 ? 'plus' : 'standard';
      } else if (h.band === 'B') {
        preferredTier = rng() < 0.52 ? 'plus' : 'standard';
      } else {
        preferredTier = 'standard';
      }
      completedAssignments.push({
        helper: h,
        reviewRating: revSlots[k] ?? null,
        preferredTier,
      });
    }
  }
  shuffle(rng, completedAssignments);

  if (completedAssignments.length !== STATUS_TARGETS.completed) {
    throw new Error(
      `Internal completed count mismatch: got ${completedAssignments.length}, expected ${STATUS_TARGETS.completed}`,
    );
  }

  const pickJobUnitAndDuration = (service: any) => {
    const pricingUnit = String(service.pricing_unit || 'job');
    let unitQuantity = 1;
    let durationHours = Number(service.estimated_duration_min || 2);
    if (pricingUnit === 'hour') {
      durationHours = pick(rng, [1.5, 2, 2.5, 3, 4]);
    } else if (pricingUnit === 'kg') {
      unitQuantity = randInt(rng, 3, 9);
      durationHours = 2;
    } else {
      durationHours = service.slug === 'deep_cleaning' ? 4 : 2;
    }
    return { unitQuantity, durationHours };
  };

  // (a) 3,120 COMPLETED jobs
  for (const assign of completedAssignments) {
    const customer = customerSlots[slotCursor++]!;
    const helper = assign.helper;
    const service = pickServiceForHelper(helper);
    const { unitQuantity, durationHours } = pickJobUnitAndDuration(service);
    const { tier, address, distanceKm } = pickTierAndCoordsForHelper(helper, assign.preferredTier);
    const timing = pickHistoricalJobWindow(rng, nowMs, durationHours);
    const jobId = new Types.ObjectId();

    const price = calculatePriceBreakdown({
      service,
      job: {
        service_id: service._id,
        preferred_time_start: timing.preferredTimeStart,
        preferred_time_end: timing.preferredTimeEnd,
        estimated_duration: durationHours,
        unit_quantity: unitQuantity,
        is_warranty: false,
      },
      tier,
      distanceKm,
      distanceEstimated: false,
    });

    const payMethod = customer.preferredMethod;
    const descList = SERVICE_DESCRIPTIONS_BY_SLUG[String(service.slug)] ?? [String(service.description || service.name)];
    const description = pick(rng, descList);
    const tierInfo = TIER_CONFIG[tier];

    let reviewRating = assign.reviewRating;
    let reviewComment: string | undefined;
    if (reviewRating !== null) {
      if (reviewRating === 5) reviewComment = pick(rng, REVIEW_COMMENTS_5);
      else if (reviewRating === 4) reviewComment = pick(rng, REVIEW_COMMENTS_4);
      else reviewComment = pick(rng, REVIEW_COMMENTS_3);
    }

    const jobDoc: any = {
      _id: jobId,
      customer_id: customer.userId,
      service_id: service._id,
      unit_quantity: unitQuantity,
      estimated_duration: durationHours,
      status: JobStatus.COMPLETED,
      title: String(service.name),
      description,
      photos: [],
      videos: [],
      address: {
        full_address: address.full_address,
        ward: address.ward,
        district: address.district,
        city: address.city,
        location: { type: 'Point', coordinates: address.coordinates },
      },
      preferred_date: timing.preferredDate,
      preferred_time_start: timing.preferredTimeStart,
      preferred_time_end: timing.preferredTimeEnd,
      is_flexible_time: false,
      is_sos: false,
      sos_surcharge: 0,
      sos_eta_minutes: 15,
      total_quotes_count: 0,
      is_fixed_price: false,
      fixed_price: 0,
      is_warranty: false,
      sos_backup_count: 0,
      discount_amount: 0,
      loyalty_points_requested: 0,
      loyalty_discount_amount: 0,
      helpers_needed: 1,
      requested_tier: tier,
      matching_mode: 'batch_hungarian',
      payment_status: PaymentStatus.PAID,
      paid_amount: price.total_price,
      payment_method: payMethod,
      cash_commission_deducted: false,
      completion_photos: [],
      completion_videos: [],
      completion_notes: 'Đã hoàn thành sạch sẽ theo đúng yêu cầu khách hàng.',
      reminders_sent: ['60m', '30m'],
      review_reminder_sent: true,
      dispute_photos: [],
      expires_at: new Date(timing.createdAt.getTime() + 72 * 60 * 60 * 1000),
      rejected_helper_ids: [],
      expiry_reminder_sent: true,
      at_risk_flags: [],
      private_offer_expiry_notified: false,
      refund_pending_retry: false,
      refund_retry_count: 0,
      refunded_amount: 0,
      helper_cash_confirmed: false,
      team: [],
      acceptances: [{ helper_id: helper.userId, accepted_at: timing.confirmedAt, status: 'selected' }],
      interested_helpers: [{ helper_id: helper.userId, registered_at: timing.confirmedAt }],
      helper_id: helper.userId,
      labor_cost: price.labor_cost,
      km_surcharge: price.km_surcharge,
      distance_km: price.distance_km,
      distance_estimated: false,
      total_price: price.total_price,
      platform_fee: price.platform_fee,
      helper_receives: price.helper_receives,
      pricing_tier: tierInfo.tier,
      tier_multiplier: tierInfo.multiplier,
      live_helper_location: {
        lat: helper.coordinates[1],
        lng: helper.coordinates[0],
        accuracy: 15,
        recorded_at: timing.arrivedAt.getTime(),
        helper_id: String(helper.userId),
      },
      events: [
        { status: JobStatus.OPEN, note: 'Khách hàng đăng yêu cầu', actor_id: customer.userId, actor_role: 'customer', timestamp: timing.createdAt },
        { status: JobStatus.CONFIRMED, note: 'Hệ thống ghép thợ tự động (Hungarian)', actor_id: helper.userId, actor_role: 'system', timestamp: timing.confirmedAt },
        { status: JobStatus.HELPER_ON_THE_WAY, note: 'Thợ bắt đầu di chuyển', actor_id: helper.userId, actor_role: 'helper', timestamp: timing.onTheWayAt },
        { status: JobStatus.HELPER_ARRIVED, note: 'Thợ đã đến điểm hẹn', actor_id: helper.userId, actor_role: 'helper', timestamp: timing.arrivedAt },
        { status: JobStatus.IN_PROGRESS, note: 'Thợ bắt đầu làm việc', actor_id: helper.userId, actor_role: 'helper', timestamp: timing.startedAt },
        { status: JobStatus.PENDING_REVIEW, note: 'Thợ hoàn thành và gửi nghiệm thu', actor_id: helper.userId, actor_role: 'helper', timestamp: timing.pendingReviewAt },
        { status: JobStatus.COMPLETED, note: 'Khách hàng xác nhận nghiệm thu', actor_id: customer.userId, actor_role: 'customer', timestamp: timing.completedAt },
      ],
      completed_at: timing.completedAt,
      ...(reviewRating !== null ? { customer_rating: reviewRating, customer_review: reviewComment } : {}),
      created_at: timing.createdAt,
      updated_at: timing.completedAt,
      seed_tag: SEED_TAG,
    };
    seededJobs.push(jobDoc);

    seededContracts.push({
      _id: new Types.ObjectId(),
      job_id: jobId,
      customer_id: customer.userId,
      helper_id: helper.userId,
      status: ContractStatus.COMPLETED,
      labor_cost: price.labor_cost,
      materials_cost: 0,
      total_price: price.total_price,
      platform_fee: price.platform_fee,
      helper_receives: price.helper_receives,
      warranty_days: 7,
      scheduled_at: timing.preferredStart,
      before_photos: [],
      after_photos: [],
      amendments: [],
      signed_by_customer_at: timing.confirmedAt,
      signed_by_helper_at: timing.confirmedAt,
      completed_at: timing.completedAt,
      created_at: timing.confirmedAt,
      updated_at: timing.completedAt,
      seed_tag: SEED_TAG,
    });

    if (reviewRating !== null) {
      const reviewAt = new Date(
        Math.min(nowMs - 30 * 60 * 1000, timing.completedAt.getTime() + randInt(rng, 10, 360) * 60 * 1000),
      );
      const hasHelperReply = reviewRating >= 4 && rng() < 0.35;
      seededReviews.push({
        _id: new Types.ObjectId(),
        job_id: jobId,
        customer_id: customer.userId,
        helper_id: helper.userId,
        rating: reviewRating,
        comment: reviewComment,
        rating_punctuality: reviewRating === 5 ? 5 : Math.max(3, reviewRating - (rng() < 0.3 ? 1 : 0)),
        rating_quality: reviewRating,
        rating_attitude: reviewRating === 3 ? 4 : reviewRating,
        tags: reviewRating === 5 ? ['professional', 'careful', 'friendly'] : ['careful'],
        ...(hasHelperReply
          ? {
              helper_reply: pick(rng, HELPER_REPLIES),
              helper_replied_at: new Date(reviewAt.getTime() + randInt(rng, 15, 240) * 60 * 1000),
            }
          : {}),
        is_hidden: false,
        appeal_status: 'none',
        reply_history: [],
        created_at: reviewAt,
        updated_at: reviewAt,
        seed_tag: SEED_TAG,
      });
    }

    customer.totalJobs++;
    customer.completedJobs++;
    customer.totalSpent += price.total_price;
    customer.walletPayments.push({
      jobId,
      amount: price.total_price,
      method: payMethod,
      at: timing.completedAt,
      title: String(service.name),
    });
    const earnPts = Math.floor(price.total_price / 10000);
    if (earnPts > 0) {
      customer.loyaltyEarns.push({ jobId, points: earnPts, at: timing.completedAt });
    }

    helper.actualCompleted++;
    helper.earnedTxs.push({
      jobId,
      amount: price.helper_receives,
      at: timing.completedAt,
      title: String(service.name),
    });
  }

  // (b) 320 CANCELLED jobs (~65% customer, ~25% helper from seeded self-cancel slots, ~10% admin/system)
  const selfCancelHelpersList: SimHelper[] = [];
  for (const h of simHelpers) {
    for (let c = 0; c < h.plannedSelfCancels; c++) selfCancelHelpersList.push(h);
  }
  shuffle(rng, selfCancelHelpersList);

  const cancelledRolesPlan: ('customer' | 'helper' | 'admin' | 'system')[] = [];
  for (let i = 0; i < selfCancelHelpersList.length; i++) cancelledRolesPlan.push('helper');
  for (let i = 0; i < 16; i++) cancelledRolesPlan.push('admin');
  for (let i = 0; i < 16; i++) cancelledRolesPlan.push('system');
  while (cancelledRolesPlan.length < STATUS_TARGETS.cancelled) cancelledRolesPlan.push('customer');
  shuffle(rng, cancelledRolesPlan);

  let selfCancelIdx = 0;
  for (let i = 0; i < STATUS_TARGETS.cancelled; i++) {
    const customer = customerSlots[slotCursor++]!;
    const role = cancelledRolesPlan[i]!;
    const jobId = new Types.ObjectId();

    let helper: SimHelper | null = null;
    if (role === 'helper') {
      helper = selfCancelHelpersList[selfCancelIdx++]!;
    } else if (role === 'customer' && rng() < 0.4) {
      helper = pick(rng, seededApprovedHelpers);
    }

    const service = helper ? pickServiceForHelper(helper) : pick(rng, realServices);
    const { unitQuantity, durationHours } = pickJobUnitAndDuration(service);
    // Use historical timing strictly > 10 days ago for helper self-cancels so cancellations_last_7_days stays 0
    const timing = pickHistoricalJobWindow(rng, nowMs - 10 * 86400000, durationHours);

    let address = customer.addr;
    let distanceKm = 2.0;
    let requestedTier: HelperTierKey = 'standard';
    if (helper) {
      const picked = pickTierAndCoordsForHelper(helper, helper.band === 'A' ? 'plus' : 'standard');
      address = picked.address;
      distanceKm = picked.distanceKm;
      requestedTier = picked.tier;
    }

    const price = calculatePriceBreakdown({
      service,
      job: {
        service_id: service._id,
        preferred_time_start: timing.preferredTimeStart,
        preferred_time_end: timing.preferredTimeEnd,
        estimated_duration: durationHours,
        unit_quantity: unitQuantity,
        is_warranty: false,
      },
      tier: requestedTier,
      distanceKm,
      distanceEstimated: false,
    });

    const reason =
      role === 'helper'
        ? pick(rng, CANCELLATION_REASONS_HELPER)
        : role === 'admin'
          ? pick(rng, CANCELLATION_REASONS_ADMIN)
          : role === 'system'
            ? pick(rng, CANCELLATION_REASONS_SYSTEM)
            : pick(rng, CANCELLATION_REASONS_CUSTOMER);

    const cancelledAt = new Date(
      Math.min(
        nowMs - 8 * 86400000,
        timing.confirmedAt.getTime() + randInt(rng, 10, 120) * 60 * 1000,
      ),
    );
    const events: any[] = [
      { status: JobStatus.OPEN, note: 'Khách hàng đăng yêu cầu', actor_id: customer.userId, actor_role: 'customer', timestamp: timing.createdAt },
    ];
    if (helper) {
      events.push({ status: JobStatus.CONFIRMED, note: 'Hệ thống ghép thợ', actor_id: helper.userId, actor_role: 'system', timestamp: timing.confirmedAt });
    }
    events.push({
      status: JobStatus.CANCELLED,
      note: reason,
      actor_id: role === 'helper' && helper ? helper.userId : customer.userId,
      actor_role: role,
      timestamp: cancelledAt,
    });

    seededJobs.push({
      _id: jobId,
      customer_id: customer.userId,
      service_id: service._id,
      unit_quantity: unitQuantity,
      estimated_duration: durationHours,
      status: JobStatus.CANCELLED,
      title: String(service.name),
      description: pick(
        rng,
        SERVICE_DESCRIPTIONS_BY_SLUG[String(service.slug)] ?? [String(service.description || service.name)],
      ),
      photos: [],
      videos: [],
      address: {
        full_address: address.full_address,
        ward: address.ward,
        district: address.district,
        city: address.city,
        location: { type: 'Point', coordinates: address.coordinates },
      },
      preferred_date: timing.preferredDate,
      preferred_time_start: timing.preferredTimeStart,
      preferred_time_end: timing.preferredTimeEnd,
      is_flexible_time: false,
      is_sos: false,
      sos_surcharge: 0,
      sos_eta_minutes: 15,
      total_quotes_count: 0,
      is_fixed_price: false,
      fixed_price: 0,
      is_warranty: false,
      sos_backup_count: 0,
      discount_amount: 0,
      loyalty_points_requested: 0,
      loyalty_discount_amount: 0,
      helpers_needed: 1,
      requested_tier: requestedTier,
      matching_mode: 'batch_hungarian',
      payment_status: PaymentStatus.UNPAID,
      paid_amount: 0,
      cash_commission_deducted: false,
      completion_photos: [],
      completion_videos: [],
      reminders_sent: [],
      review_reminder_sent: false,
      dispute_photos: [],
      expires_at: new Date(timing.createdAt.getTime() + 72 * 60 * 60 * 1000),
      rejected_helper_ids: [],
      expiry_reminder_sent: true,
      at_risk_flags: [],
      private_offer_expiry_notified: false,
      refund_pending_retry: false,
      refund_retry_count: 0,
      refunded_amount: 0,
      helper_cash_confirmed: false,
      team: [],
      acceptances: helper ? [{ helper_id: helper.userId, accepted_at: timing.confirmedAt, status: 'selected' }] : [],
      interested_helpers: helper ? [{ helper_id: helper.userId, registered_at: timing.confirmedAt }] : [],
      ...(helper ? { helper_id: helper.userId } : {}),
      labor_cost: price.labor_cost,
      km_surcharge: price.km_surcharge,
      distance_km: price.distance_km,
      distance_estimated: false,
      total_price: price.total_price,
      platform_fee: price.platform_fee,
      helper_receives: price.helper_receives,
      pricing_tier: TIER_CONFIG[requestedTier].tier,
      tier_multiplier: TIER_CONFIG[requestedTier].multiplier,
      cancellation_reason: reason,
      cancelled_by: role === 'helper' && helper ? helper.userId : customer.userId,
      cancelled_by_role: role,
      events,
      created_at: timing.createdAt,
      updated_at: cancelledAt,
      seed_tag: SEED_TAG,
    });

    if (helper) {
      seededContracts.push({
        _id: new Types.ObjectId(),
        job_id: jobId,
        customer_id: customer.userId,
        helper_id: helper.userId,
        status: ContractStatus.CANCELLED,
        labor_cost: price.labor_cost,
        materials_cost: 0,
        total_price: price.total_price,
        platform_fee: price.platform_fee,
        helper_receives: price.helper_receives,
        warranty_days: 7,
        scheduled_at: timing.preferredStart,
        before_photos: [],
        after_photos: [],
        amendments: [],
        signed_by_customer_at: timing.confirmedAt,
        signed_by_helper_at: timing.confirmedAt,
        created_at: timing.confirmedAt,
        updated_at: cancelledAt,
        seed_tag: SEED_TAG,
      });
      if (role === 'helper') helper.actualSelfCancels++;
    }

    customer.totalJobs++;
    customer.cancelledJobs++;
  }

  // (c) 560 Near-present ACTIVE jobs (safe from all crons!)
  const activeStatusPool: JobStatus[] = [
    ...new Array(STATUS_TARGETS.confirmed).fill(JobStatus.CONFIRMED),
    ...new Array(STATUS_TARGETS.in_progress).fill(JobStatus.IN_PROGRESS),
    ...new Array(STATUS_TARGETS.pending_review).fill(JobStatus.PENDING_REVIEW),
    ...new Array(STATUS_TARGETS.helper_on_the_way).fill(JobStatus.HELPER_ON_THE_WAY),
    ...new Array(STATUS_TARGETS.helper_arrived).fill(JobStatus.HELPER_ARRIVED),
    ...new Array(STATUS_TARGETS.open).fill(JobStatus.OPEN),
  ];
  shuffle(rng, activeStatusPool);

  for (const status of activeStatusPool) {
    const customer = customerSlots[slotCursor++]!;
    const jobId = new Types.ObjectId();
    const isOpen = status === JobStatus.OPEN;
    const helper = isOpen ? null : pick(rng, seededApprovedHelpers);
    const service = helper ? pickServiceForHelper(helper) : pick(rng, realServices);
    const { unitQuantity, durationHours } = pickJobUnitAndDuration(service);

    const desiredTier: HelperTierKey = helper
      ? helper.band === 'A'
        ? pick(rng, ['standard', 'plus', 'premium'])
        : helper.band === 'B'
          ? pick(rng, ['standard', 'plus'])
          : 'standard'
      : pick(rng, ['standard', 'plus']);

    let address = customer.addr;
    let distanceKm = 2.0;
    let tier: HelperTierKey = desiredTier;
    if (helper) {
      const picked = pickTierAndCoordsForHelper(helper, desiredTier);
      address = picked.address;
      distanceKm = picked.distanceKm;
      tier = picked.tier;
    }

    // Set timestamps so crons (sweepExpiredJobsAndQuotes, sweepUpcomingJobReminders,
    // sweepOverdueUnassignedJobs, sweepAtRiskJobs) do NOT trigger alerts/cancellations!
    let startAnchor: Date;
    let createdAt: Date;
    if (status === JobStatus.OPEN) {
      // Tomorrow afternoon VN time (~20-30h ahead, near-present & won't auto-cancel soon)
      startAnchor = new Date(nowMs + randInt(rng, 20 * 60, 30 * 60) * 60 * 1000);
      createdAt = new Date(nowMs - randInt(rng, 5, 90) * 60 * 1000);
    } else if (status === JobStatus.CONFIRMED) {
      startAnchor = new Date(nowMs + randInt(rng, 120, 18 * 60) * 60 * 1000);
      createdAt = new Date(nowMs - randInt(rng, 30, 600) * 60 * 1000);
    } else if (status === JobStatus.HELPER_ON_THE_WAY) {
      startAnchor = new Date(nowMs + randInt(rng, 8, 28) * 60 * 1000);
      createdAt = new Date(nowMs - randInt(rng, 45, 180) * 60 * 1000);
    } else if (status === JobStatus.HELPER_ARRIVED) {
      startAnchor = new Date(nowMs + randInt(rng, -5, 10) * 60 * 1000);
      createdAt = new Date(nowMs - randInt(rng, 60, 180) * 60 * 1000);
    } else if (status === JobStatus.IN_PROGRESS) {
      startAnchor = new Date(nowMs - randInt(rng, 15, 90) * 60 * 1000);
      createdAt = new Date(startAnchor.getTime() - randInt(rng, 60, 240) * 60 * 1000);
    } else {
      // PENDING_REVIEW: finished 1..28h ago (< 3 days so sweepAtRiskJobs stays quiet)
      startAnchor = new Date(nowMs - randInt(rng, 4 * 60, 28 * 60) * 60 * 1000);
      createdAt = new Date(startAnchor.getTime() - randInt(rng, 60, 300) * 60 * 1000);
    }

    const vnStart = vnDateParts(startAnchor);
    const vnStartMin = (() => {
      const vn = new Date(startAnchor.getTime() + 7 * 60 * 60 * 1000);
      return vn.getUTCHours() * 60 + vn.getUTCMinutes();
    })();
    const startMin =
      status === JobStatus.OPEN || status === JobStatus.CONFIRMED
        ? pick(rng, [8 * 60, 9 * 60, 10 * 60, 14 * 60, 15 * 60, 16 * 60])
        : vnStartMin;
    const endMin = Math.min(23 * 60 + 30, startMin + Math.round(durationHours * 60));
    const preferredDate = toVnDateMidnightUtc(startAnchor);
    const preferredTimeStart = formatHm(startMin);
    const preferredTimeEnd = formatHm(endMin);
    const scheduledAt = buildVnInstant(startAnchor, startMin);

    const price = calculatePriceBreakdown({
      service,
      job: {
        service_id: service._id,
        preferred_time_start: preferredTimeStart,
        preferred_time_end: preferredTimeEnd,
        estimated_duration: durationHours,
        unit_quantity: unitQuantity,
        is_warranty: false,
      },
      tier,
      distanceKm,
      distanceEstimated: false,
    });

    const events: any[] = [
      { status: JobStatus.OPEN, note: 'Khách hàng đăng yêu cầu', actor_id: customer.userId, actor_role: 'customer', timestamp: createdAt },
    ];
    const confirmedAt = new Date(createdAt.getTime() + 10 * 60 * 1000);
    if (helper) {
      events.push({ status: JobStatus.CONFIRMED, note: 'Hệ thống ghép thợ', actor_id: helper.userId, actor_role: 'system', timestamp: confirmedAt });
    }
    if (
      status === JobStatus.HELPER_ON_THE_WAY ||
      status === JobStatus.HELPER_ARRIVED ||
      status === JobStatus.IN_PROGRESS ||
      status === JobStatus.PENDING_REVIEW
    ) {
      events.push({
        status: JobStatus.HELPER_ON_THE_WAY,
        note: 'Thợ bắt đầu di chuyển',
        actor_id: helper!.userId,
        actor_role: 'helper',
        timestamp: new Date(nowMs - 20 * 60 * 1000),
      });
    }
    if (
      status === JobStatus.HELPER_ARRIVED ||
      status === JobStatus.IN_PROGRESS ||
      status === JobStatus.PENDING_REVIEW
    ) {
      events.push({
        status: JobStatus.HELPER_ARRIVED,
        note: 'Thợ đã đến nơi',
        actor_id: helper!.userId,
        actor_role: 'helper',
        timestamp: new Date(nowMs - 10 * 60 * 1000),
      });
    }
    if (status === JobStatus.IN_PROGRESS || status === JobStatus.PENDING_REVIEW) {
      events.push({
        status: JobStatus.IN_PROGRESS,
        note: 'Thợ đang thực hiện công việc',
        actor_id: helper!.userId,
        actor_role: 'helper',
        timestamp: new Date(nowMs - 5 * 60 * 1000),
      });
    }
    let updatedAt = createdAt;
    if (status === JobStatus.PENDING_REVIEW) {
      const reviewReqAt = new Date(nowMs - randInt(rng, 30, 1440) * 60 * 1000);
      events.push({
        status: JobStatus.PENDING_REVIEW,
        note: 'Thợ đã hoàn thành, chờ khách nghiệm thu',
        actor_id: helper!.userId,
        actor_role: 'helper',
        timestamp: reviewReqAt,
      });
      updatedAt = reviewReqAt;
    } else if (helper) {
      updatedAt = events[events.length - 1]!.timestamp;
    }

    seededJobs.push({
      _id: jobId,
      customer_id: customer.userId,
      service_id: service._id,
      unit_quantity: unitQuantity,
      estimated_duration: durationHours,
      status,
      title: String(service.name),
      description: pick(
        rng,
        SERVICE_DESCRIPTIONS_BY_SLUG[String(service.slug)] ?? [String(service.description || service.name)],
      ),
      photos: [],
      videos: [],
      address: {
        full_address: address.full_address,
        ward: address.ward,
        district: address.district,
        city: address.city,
        location: { type: 'Point', coordinates: address.coordinates },
      },
      preferred_date: preferredDate,
      preferred_time_start: preferredTimeStart,
      preferred_time_end: preferredTimeEnd,
      is_flexible_time: status === JobStatus.OPEN, // keeps open demo jobs untouched by overdue auto-cancel
      is_sos: false,
      sos_surcharge: 0,
      sos_eta_minutes: 15,
      total_quotes_count: 0,
      is_fixed_price: false,
      fixed_price: 0,
      is_warranty: false,
      sos_backup_count: 0,
      discount_amount: 0,
      loyalty_points_requested: 0,
      loyalty_discount_amount: 0,
      helpers_needed: 1,
      requested_tier: tier,
      matching_mode: 'batch_hungarian',
      payment_status: PaymentStatus.UNPAID,
      paid_amount: 0,
      cash_commission_deducted: false,
      completion_photos: [],
      completion_videos: [],
      reminders_sent: ['60m', '30m'],
      review_reminder_sent: false,
      dispute_photos: [],
      expires_at: new Date(nowMs + 72 * 60 * 60 * 1000),
      rejected_helper_ids: [],
      expiry_reminder_sent: true,
      at_risk_flags: [],
      private_offer_expiry_notified: false,
      refund_pending_retry: false,
      refund_retry_count: 0,
      refunded_amount: 0,
      helper_cash_confirmed: false,
      team: [],
      acceptances: helper ? [{ helper_id: helper.userId, accepted_at: confirmedAt, status: 'selected' }] : [],
      interested_helpers: [],
      ...(helper ? { helper_id: helper.userId } : {}),
      ...(helper
        ? {
            labor_cost: price.labor_cost,
            km_surcharge: price.km_surcharge,
            distance_km: price.distance_km,
            distance_estimated: false,
            total_price: price.total_price,
            platform_fee: price.platform_fee,
            helper_receives: price.helper_receives,
            pricing_tier: TIER_CONFIG[tier].tier,
            tier_multiplier: TIER_CONFIG[tier].multiplier,
          }
        : {}),
      events,
      created_at: createdAt,
      updated_at: updatedAt,
      seed_tag: SEED_TAG,
      _vnYear: vnStart.year,
    });

    // Clean auxiliary field not needed in Mongo
    delete seededJobs[seededJobs.length - 1]._vnYear;

    if (helper) {
      seededContracts.push({
        _id: new Types.ObjectId(),
        job_id: jobId,
        customer_id: customer.userId,
        helper_id: helper.userId,
        status: ContractStatus.ACTIVE,
        labor_cost: price.labor_cost,
        materials_cost: 0,
        total_price: price.total_price,
        platform_fee: price.platform_fee,
        helper_receives: price.helper_receives,
        warranty_days: 7,
        scheduled_at: scheduledAt,
        before_photos: [],
        after_photos: [],
        amendments: [],
        signed_by_customer_at: confirmedAt,
        signed_by_helper_at: confirmedAt,
        created_at: confirmedAt,
        updated_at: updatedAt,
        seed_tag: SEED_TAG,
      });
    }

    customer.totalJobs++;
  }

  // ─── 9. Reconcile Helper Profiles, Customer Profiles, Wallets & Loyalty ──

  const walletByUserId = new Map<string, any>(
    seededWallets.map((w: any) => [String(w.user_id), w]),
  );

  for (const h of simHelpers) {
    const scoreRes = computeHelperScore(
      helperScoreInputFromProfile(
        {
          rating: h.computedRating,
          completed_jobs: h.actualCompleted,
          helperCancels: h.actualSelfCancels,
        },
        0,
        h.actualSelfCancels,
      ),
    );
    const compRate = computeCompletionRatePercent(h.actualCompleted, h.actualSelfCancels);

    seededHelperProfiles.push({
      _id: new Types.ObjectId(),
      user_id: h.userId,
      bio: `Thợ tận tâm khu vực ${h.districtCatalog.district}, Đà Nẵng.`,
      years_experience: randInt(rng, 1, 7),
      skills: [],
      service_ids: h.serviceIds,
      working_areas: h.workingAreas,
      location: { type: 'Point', coordinates: h.coordinates },
      location_source: 'manual',
      last_location_update: h.createdAt,
      status: HelperStatus.OFFLINE, // SAFETY MANDATE: ALL seeded helpers OFFLINE!
      verification_status: h.verificationStatus,
      ...(h.verificationStatus === VerificationStatus.APPROVED ? { verified_at: h.createdAt } : {}),
      rating: h.computedRating,
      total_reviews: h.reviewCount,
      completed_jobs: h.actualCompleted,
      total_quotes_sent: h.actualCompleted,
      accepted_quotes: h.actualCompleted,
      acceptance_rate: 100,
      completion_rate: compRate,
      cancellation_rate:
        h.actualCompleted + h.actualSelfCancels > 0
          ? Math.round((h.actualSelfCancels / (h.actualCompleted + h.actualSelfCancels)) * 1000) / 10
          : 0,
      risk_score: 0,
      dispute_count: 0,
      late_cancellation_count: 0,
      typical_warranty_days: 7,
      availability: {
        enabled: false,
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        start_time: '07:00',
        end_time: '19:00',
        blocked_dates: [],
      },
      income_goal_monthly: 0,
      cancellation_timestamps: [],
      cancellations_last_7_days: 0,
      penalty_points: 0,
      performance_score: scoreRes.total,
      score_breakdown: scoreRes.breakdown,
      score_updated_at: now,
      deleted_at: null,
      created_at: h.createdAt,
      updated_at: now,
      seed_tag: SEED_TAG,
    });
  }

  // Reconcile Helper Earning Transactions + Wallet Balances (including Vinh & Minh!)
  for (const h of allHelpersIncludingTargets) {
    h.earnedTxs.sort((a, b) => a.at.getTime() - b.at.getTime());
    let runningBalance = h.walletInitialBalance;
    let deltaEarned = 0;

    for (const tx of h.earnedTxs) {
      const before = runningBalance;
      runningBalance += tx.amount;
      deltaEarned += tx.amount;
      seededTransactions.push({
        _id: new Types.ObjectId(),
        wallet_id: h.walletId,
        user_id: h.userId,
        job_id: tx.jobId,
        type: 'earning',
        status: TransactionStatus.SUCCESS,
        amount: tx.amount,
        balance_before: before,
        balance_after: runningBalance,
        description: `Thu nhập từ công việc #${String(tx.jobId).slice(-6)}`,
        reference: `EARN-SEED-${String(tx.jobId).slice(-8)}`,
        metadata: { simulated: false },
        created_at: tx.at,
        seed_tag: SEED_TAG,
      });
    }

    if (!h.isRealTarget) {
      const w = walletByUserId.get(String(h.userId))!;
      w.balance = runningBalance;
      w.total_earned = deltaEarned;
      w.updated_at = now;
    }
  }

  // Reconcile Seeded Customer Profiles, Wallets (Topups + Payments), and Loyalty
  for (const c of simCustomers) {
    seededCustomerProfiles.push({
      _id: new Types.ObjectId(),
      user_id: c.userId,
      addresses: [
        {
          label: 'Nhà riêng',
          full_address: c.addr.full_address,
          street: c.addr.streetPart,
          ward: c.addr.ward,
          district: c.addr.district,
          city: c.addr.city,
          location: { type: 'Point', coordinates: c.addr.coordinates },
          is_default: true,
        },
      ],
      preferred_payment_method: c.preferredMethod,
      total_jobs: c.totalJobs,
      completed_jobs: c.completedJobs,
      cancelled_jobs: c.cancelledJobs,
      total_spent: c.totalSpent,
      created_at: c.createdAt,
      updated_at: now,
      seed_tag: SEED_TAG,
    });

    c.walletPayments.sort((a, b) => a.at.getTime() - b.at.getTime());
    const walletDebitsTotal = c.walletPayments
      .filter(p => p.method === 'wallet')
      .reduce((sum, p) => sum + p.amount, 0);
    // Give every seeded customer at least 1 realistic VietQR/MoMo/ZaloPay topup covering all wallet payments + reserve
    const topupReserve = randInt(rng, 100, 600) * 1000;
    const topupAmount = walletDebitsTotal + topupReserve;
    const earliestAt =
      c.walletPayments.length > 0
        ? new Date(c.walletPayments[0]!.at.getTime() - 2 * 60 * 60 * 1000)
        : new Date(c.createdAt.getTime() + 60 * 60 * 1000);
    const topupMethod = pick(rng, ['vietqr', 'momo', 'zalopay'] as const);
    const topupDisplay =
      topupMethod === 'vietqr' ? 'VietQR' : topupMethod === 'momo' ? 'MoMo' : 'ZaloPay';

    let runningCustBal = topupAmount;
    seededTransactions.push({
      _id: new Types.ObjectId(),
      wallet_id: c.walletId,
      user_id: c.userId,
      type: 'topup',
      status: TransactionStatus.SUCCESS,
      amount: topupAmount,
      balance_before: 0,
      balance_after: runningCustBal,
      description: `Nạp tiền qua ${topupDisplay}`,
      reference: `TOPUP-SEED-${String(c.userId).slice(-8)}`,
      metadata: { payment_method: topupMethod, simulated: false },
      created_at: earliestAt,
      seed_tag: SEED_TAG,
    });

    for (const p of c.walletPayments) {
      const before = runningCustBal;
      if (p.method === 'wallet') {
        runningCustBal -= p.amount;
      }
      const methodLabel =
        p.method === 'wallet'
          ? '(WALLET)'
          : p.method === 'vietqr'
            ? 'qua VietQR'
            : p.method === 'momo'
              ? 'qua MoMo'
              : 'qua ZaloPay';
      seededTransactions.push({
        _id: new Types.ObjectId(),
        wallet_id: c.walletId,
        user_id: c.userId,
        job_id: p.jobId,
        type: 'payment',
        status: TransactionStatus.SUCCESS,
        amount: p.amount,
        balance_before: before,
        balance_after: runningCustBal,
        description: `Thanh toán cho công việc #${String(p.jobId).slice(-6)} ${methodLabel}`,
        reference: `PAY-SEED-${String(p.jobId).slice(-8)}`,
        metadata: {
          payment_method: p.method,
          job_id: String(p.jobId),
          ...(p.method !== 'wallet' ? { simulated: false } : {}),
        },
        created_at: p.at,
        seed_tag: SEED_TAG,
      });
    }

    const w = walletByUserId.get(String(c.userId))!;
    w.balance = runningCustBal;
    w.updated_at = now;

    // Customer loyalty reconciliation
    c.loyaltyEarns.sort((a, b) => a.at.getTime() - b.at.getTime());
    let loyaltyRunning = 0;
    for (const le of c.loyaltyEarns) {
      loyaltyRunning += le.points;
      seededLoyaltyTransactions.push({
        _id: new Types.ObjectId(),
        user_id: c.userId,
        type: 'earn',
        points: le.points,
        job_id: le.jobId,
        balance_after: loyaltyRunning,
        note: `Tích điểm từ đơn #${String(le.jobId).slice(-6)}`,
        created_at: le.at,
        updated_at: le.at,
        seed_tag: SEED_TAG,
      });
    }
    seededLoyaltyAccounts.push({
      _id: new Types.ObjectId(),
      user_id: c.userId,
      points_balance: loyaltyRunning,
      lifetime_points: loyaltyRunning,
      created_at: c.createdAt,
      updated_at: now,
      seed_tag: SEED_TAG,
    });
  }

  // ─── 10. Compute Final Targets for Vinh & Minh ────────────────────────────

  const computeUpdatedTargetHelperFields = (h: SimHelper, cancellationsInWindow: number) => {
    const avgRating = h.reviewCount > 0 ? Math.round((h.reviewSum / h.reviewCount) * 10) / 10 : 0;
    const scoreRes = computeHelperScore(
      helperScoreInputFromProfile(
        {
          rating: avgRating,
          completed_jobs: h.actualCompleted,
          helperCancels: h.actualSelfCancels,
        },
        cancellationsInWindow,
        h.actualSelfCancels,
      ),
    );
    const completionRate = computeCompletionRatePercent(h.actualCompleted, h.actualSelfCancels);
    const deltaEarned = h.earnedTxs.reduce((s, t) => s + t.amount, 0);
    return {
      completed_jobs: h.actualCompleted,
      rating: avgRating,
      total_reviews: h.reviewCount,
      completion_rate: completionRate,
      performance_score: scoreRes.total,
      score_breakdown: scoreRes.breakdown,
      score_updated_at: now,
      walletDeltaEarned: deltaEarned,
      walletNewBalance: h.walletInitialBalance + deltaEarned,
      walletNewTotalEarned: h.walletInitialTotalEarned + deltaEarned,
    };
  };

  // Update reviewSum / reviewCount cleanly from seededReviews for targets
  for (const r of seededReviews) {
    if (String(r.helper_id) === String(vinhHelper.userId)) {
      vinhHelper.reviewSum += r.rating;
      vinhHelper.reviewCount++;
    } else if (String(r.helper_id) === String(minhHelper.userId)) {
      minhHelper.reviewSum += r.rating;
      minhHelper.reviewCount++;
    }
  }

  const vinhAfter = computeUpdatedTargetHelperFields(
    vinhHelper,
    vinhSnap.helper_profile.cancellations_last_7_days,
  );
  const minhAfter = computeUpdatedTargetHelperFields(
    minhHelper,
    minhSnap.helper_profile.cancellations_last_7_days,
  );

  // ─── 11. In-memory Integrity Assertions Before Any DB Write ───────────────

  if (seededJobs.length !== TARGET_JOBS) {
    throw new Error(`Expected ${TARGET_JOBS} jobs, built ${seededJobs.length}`);
  }
  if (simHelpers.length !== TARGET_HELPERS) {
    throw new Error(`Expected ${TARGET_HELPERS} helpers, built ${simHelpers.length}`);
  }
  if (simCustomers.length !== TARGET_CUSTOMERS) {
    throw new Error(`Expected ${TARGET_CUSTOMERS} customers, built ${simCustomers.length}`);
  }
  if (seededHelperProfiles.some(hp => hp.status !== HelperStatus.OFFLINE)) {
    throw new Error('Safety invariant violated: a seeded helper is not OFFLINE');
  }
  // Verify wallet balance === signed tx sum for every seeded user
  const txSumByUser = new Map<string, number>();
  for (const tx of seededTransactions) {
    const uid = String(tx.user_id);
    const delta =
      tx.type === 'topup' || tx.type === 'earning'
        ? tx.amount
        : tx.type === 'payment' && tx.metadata?.payment_method === 'wallet'
          ? -tx.amount
          : 0;
    txSumByUser.set(uid, (txSumByUser.get(uid) ?? 0) + delta);
  }
  for (const w of seededWallets) {
    const uid = String(w.user_id);
    const expected = txSumByUser.get(uid) ?? 0;
    if (w.balance !== expected) {
      throw new Error(`Wallet balance mismatch for ${uid}: ${w.balance} vs tx sum ${expected}`);
    }
  }

  // Verify tier eligibility on every assigned job
  const helperByUid = new Map<string, SimHelper>(
    allHelpersIncludingTargets.map(h => [String(h.userId), h]),
  );
  for (const job of seededJobs) {
    if (!job.helper_id) continue;
    const h = helperByUid.get(String(job.helper_id))!;
    const completedTotal = h.isRealTarget
      ? vinhHelper === h
        ? vinhAfter.completed_jobs
        : minhAfter.completed_jobs
      : h.actualCompleted;
    const cancelsInWin =
      h.band === 'vinh'
        ? vinhSnap.helper_profile.cancellations_last_7_days
        : h.band === 'minh'
          ? minhSnap.helper_profile.cancellations_last_7_days
          : 0;
    const avgRat =
      h.band === 'vinh'
        ? vinhAfter.rating
        : h.band === 'minh'
          ? minhAfter.rating
          : h.computedRating;
    const scoreAtDist = computeHelperScore({
      distanceKm: job.distance_km,
      completedJobs: completedTotal,
      helperCancels: h.actualSelfCancels,
      rating: avgRat,
      cancellationsInWindow: cancelsInWin,
    }).total;
    if (!doesHelperMeetTier(scoreAtDist, job.requested_tier)) {
      throw new Error(
        `Tier mismatch on job ${job._id}: helper ${h.phone} score=${scoreAtDist} vs tier=${job.requested_tier}`,
      );
    }
  }

  // Print summary statistics
  const statusSummary: Record<string, number> = {};
  const tierSummary: Record<string, number> = {};
  const districtSummary: Record<string, number> = {};
  for (const j of seededJobs) {
    statusSummary[j.status] = (statusSummary[j.status] ?? 0) + 1;
    tierSummary[j.requested_tier] = (tierSummary[j.requested_tier] ?? 0) + 1;
    districtSummary[j.address.district] = (districtSummary[j.address.district] ?? 0) + 1;
  }

  console.log('\n=== PLANNED SEED VOLUME ===');
  console.log(
    JSON.stringify(
      {
        users: seededUsers.length,
        helpers: seededHelperProfiles.length,
        customers: seededCustomerProfiles.length,
        jobs: seededJobs.length,
        contracts: seededContracts.length,
        reviews: seededReviews.length,
        wallets: seededWallets.length,
        transactions: seededTransactions.length,
        loyaltyaccounts: seededLoyaltyAccounts.length,
        loyaltytransactions: seededLoyaltyTransactions.length,
      },
      null,
      2,
    ),
  );
  console.log('Seeded Jobs by status:', JSON.stringify(statusSummary));
  console.log('Seeded Jobs by requested_tier:', JSON.stringify(tierSummary));
  console.log('Seeded Jobs by district:', JSON.stringify(districtSummary));
  console.log('\n=== REAL TARGET HELPERS (PROJECTED AFTER) ===');
  console.log('Vinh (0365290805) AFTER:', JSON.stringify(vinhAfter));
  console.log('Minh (0334818713) AFTER:', JSON.stringify(minhAfter));

  if (IS_DRY_RUN) {
    console.log('\n[DRY-RUN] Verification passed with 0 writes to MongoDB.');
    await mongoose.disconnect();
    return;
  }

  // ─── 12. Real Write Phase ─────────────────────────────────────────────────

  const snapshotDoc: DemoSeedSnapshotDoc = {
    _id: SEED_TAG,
    seed_tag: SEED_TAG,
    created_at: now,
    helpers: {
      [REAL_TARGET_HELPER_PHONES.VINH]: vinhSnap,
      [REAL_TARGET_HELPER_PHONES.MINH]: minhSnap,
    },
  };

  console.log('\nWriting snapshot and inserting seeded collections in batches...');
  await db.collection('seed_snapshots').insertOne(snapshotDoc as any);
  await insertBatches(db, 'users', seededUsers);
  await insertBatches(db, 'helperprofiles', seededHelperProfiles);
  await insertBatches(db, 'customerprofiles', seededCustomerProfiles);
  await insertBatches(db, 'wallets', seededWallets);
  await insertBatches(db, 'jobs', seededJobs);
  await insertBatches(db, 'contracts', seededContracts);
  await insertBatches(db, 'reviews', seededReviews);
  await insertBatches(db, 'transactions', seededTransactions);
  await insertBatches(db, 'loyaltyaccounts', seededLoyaltyAccounts);
  await insertBatches(db, 'loyaltytransactions', seededLoyaltyTransactions);

  // Targeted updates ONLY for the 2 real helpers specified in section 9
  const applyTargetUpdate = async (snap: HelperSnapshotData, after: ReturnType<typeof computeUpdatedTargetHelperFields>) => {
    await db.collection('helperprofiles').updateOne(
      { _id: new Types.ObjectId(snap.helper_profile_id), user_id: new Types.ObjectId(snap.user_id) },
      {
        $set: {
          completed_jobs: after.completed_jobs,
          rating: after.rating,
          total_reviews: after.total_reviews,
          completion_rate: after.completion_rate,
          performance_score: after.performance_score,
          score_breakdown: after.score_breakdown,
          score_updated_at: after.score_updated_at,
        },
      },
    );
    if (snap.wallet_id) {
      await db.collection('wallets').updateOne(
        { _id: new Types.ObjectId(snap.wallet_id), user_id: new Types.ObjectId(snap.user_id) },
        {
          $set: {
            balance: after.walletNewBalance,
            total_earned: after.walletNewTotalEarned,
            updated_at: now,
          },
        },
      );
    }
  };

  await applyTargetUpdate(vinhSnap, vinhAfter);
  await applyTargetUpdate(minhSnap, minhAfter);

  const countsAfter = await collectCollectionCounts(db, SEEDED_COLLECTIONS);
  const jobStatusAfterRows = await db
    .collection('jobs')
    .aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
    .toArray();
  const jobStatusesAfter = Object.fromEntries(
    jobStatusAfterRows.map((r: any) => [String(r._id), Number(r.count)]),
  );

  console.log('\n=== COUNTS BEFORE VS AFTER ===');
  for (const col of SEEDED_COLLECTIONS) {
    console.log(`  ${col.padEnd(22)} ${String(countsBefore[col] ?? 0).padStart(6)} -> ${String(countsAfter[col] ?? 0).padStart(6)}`);
  }
  console.log('Jobs by status BEFORE:', JSON.stringify(jobStatusesBefore));
  console.log('Jobs by status AFTER :', JSON.stringify(jobStatusesAfter));

  await mongoose.disconnect();
  console.log('\n[SEED COMPLETE] All records written cleanly with seed_tag =', SEED_TAG);
}

main().catch(async err => {
  console.error('Seed failed:', err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
