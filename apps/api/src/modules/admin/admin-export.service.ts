import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import ExcelJS from 'exceljs';
import { Job, JobDocument, Contract, ContractDocument } from '../jobs/schemas/job.schema';
import { HelperProfile, HelperProfileDocument } from '../helpers/schemas/helper-profile.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Service, ServiceDocument } from '../services/schemas/service.schema';
import {
  Transaction,
  TransactionDocument,
  Wallet,
  WalletDocument,
} from '../payments/schemas/payment.schema';
import {
  SosBackupRequest,
  SosBackupRequestDocument,
} from '../sos-backup/schemas/sos-backup.schema';
import { Review, ReviewDocument } from '../reviews/schemas/review.schema';
import {
  computeHelperScore,
  countCancellationsInWindow,
  helperScoreConfigFromEnv,
  helperScoreInputFromProfile,
} from '../helpers/utils/helper-score';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
export const MAX_EXPORT_ROWS_PER_TAB = 50_000;
export const CURRENCY_FORMAT = '#,##0" ₫"';
export const PERCENT_FORMAT = '0.0%';
export const DATE_FORMAT = 'dd/mm/yyyy hh:mm';

export function toVnDate(dateValue: unknown): Date | null {
  if (!dateValue) return null;
  const d = new Date(dateValue as string | number | Date);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + VN_OFFSET_MS);
}

export function formatVnTimestamp(dateValue: unknown): string {
  const vn = toVnDate(dateValue);
  if (!vn) return '';
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const min = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function formatVnIsoForSheets(dateValue: unknown): string {
  const vn = toVnDate(dateValue);
  if (!vn) return '';
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const min = String(vn.getUTCMinutes()).padStart(2, '0');
  const sec = String(vn.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${sec}`;
}

export type StatusKind =
  | 'job'
  | 'payment'
  | 'kyc'
  | 'helper_status'
  | 'user_status'
  | 'appeal'
  | 'tx_type'
  | 'tier'
  | 'dispute'
  | 'sos'
  | 'monthly_contract'
  | 'claim';

const STATUS_MAPS: Record<StatusKind, Record<string, string>> = {
  job: {
    draft: 'Nháp',
    open: 'Mở',
    receiving_quotes: 'Đang nhận thợ',
    quote_selected: 'Đã chọn thợ',
    confirmed: 'Đã xác nhận',
    helper_on_the_way: 'Thợ đang di chuyển',
    helper_arrived: 'Thợ đã đến nơi',
    in_progress: 'Đang làm việc',
    pending_review: 'Chờ nghiệm thu',
    completed: 'Hoàn thành',
    cancelled: 'Đã hủy',
    disputed: 'Tranh chấp',
    expired: 'Đã hết hạn',
    refunded: 'Đã hoàn tiền',
  },
  payment: {
    paid: 'Đã thanh toán',
    unpaid: 'Chưa thanh toán',
    partial: 'Thanh toán một phần',
    refunded: 'Đã hoàn tiền',
    pending: 'Chờ xử lý',
    completed: 'Thành công',
    failed: 'Thất bại',
    cancelled: 'Đã hủy',
    success: 'Thành công',
  },
  kyc: {
    approved: 'Đã duyệt',
    pending: 'Chờ duyệt',
    rejected: 'Từ chối',
    unsubmitted: 'Chưa nộp',
    not_submitted: 'Chưa nộp',
    unverified: 'Chưa xác minh',
  },
  helper_status: {
    online: 'Đang trực tuyến',
    offline: 'Ngoại tuyến',
    busy: 'Đang bận',
  },
  user_status: {
    active: 'Hoạt động',
    inactive: 'Chưa kích hoạt',
    suspended: 'Tạm khóa',
    pending_verification: 'Chờ xác minh',
    deleted: 'Đã xóa',
  },
  appeal: {
    none: 'Không có',
    pending: 'Chờ xử lý',
    upheld: 'Đã chấp nhận',
    approved: 'Chấp nhận',
    rejected: 'Đã bác',
  },
  tx_type: {
    payment: 'Thanh toán',
    commission: 'Phí nền tảng',
    earning: 'Thu nhập thợ',
    refund: 'Hoàn tiền',
    withdrawal: 'Rút tiền',
    topup: 'Nạp ví',
    deposit: 'Đặt cọc',
    adjustment: 'Điều chỉnh',
  },
  tier: {
    standard: 'Thường',
    plus: 'Plus',
    premium: 'Premium',
  },
  dispute: {
    open: 'Đang mở',
    under_review: 'Đang xem xét',
    resolved: 'Đã xử lý',
    rejected: 'Đã từ chối',
    appealed: 'Đang kháng cáo',
  },
  sos: {
    awaiting_customer: 'Chờ khách quyết định',
    pending: 'Đang tìm thợ thay',
    accepted: 'Đã nhận thay',
    customer_cancelled: 'Khách hủy đơn',
    decision_timeout: 'Quá hạn phản hồi',
    expired: 'Hết hạn',
    cancelled: 'Đã hủy',
  },
  monthly_contract: {
    active: 'Đang hoạt động',
    paused: 'Tạm dừng',
    cancelled: 'Đã hủy',
    completed: 'Hoàn thành',
    pending: 'Chờ xác nhận',
  },
  claim: {
    pending: 'Chờ xử lý',
    approved: 'Đã duyệt',
    rejected: 'Từ chối',
    paid: 'Đã chi trả',
  },
};

const ROLE_VI_MAP: Record<string, string> = {
  customer: 'Khách hàng',
  helper: 'Thợ',
  admin: 'Quản trị viên',
};

const REVIEW_TAG_VI_MAP: Record<string, string> = {
  professional: 'Chuyên nghiệp',
  careful: 'Cẩn thận',
  fast: 'Nhanh chóng',
  friendly: 'Thân thiện',
  punctual: 'Đúng giờ',
  clean: 'Sạch sẽ',
  polite: 'Lịch sự',
  thorough: 'Kỹ lưỡng',
  experienced: 'Kinh nghiệm',
  enthusiastic: 'Nhiệt tình',
  dedicated: 'Tận tâm',
  honest: 'Trung thực',
  on_time: 'Đúng giờ',
  well_equipped: 'Đủ dụng cụ',
  good_attitude: 'Thái độ tốt',
};

export function mapStatusToVi(kind: StatusKind, raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';
  return STATUS_MAPS[kind]?.[str] ?? str;
}

export function translateRolesToVi(roles: unknown): string {
  if (!Array.isArray(roles) || roles.length === 0) return '';
  return roles.map(r => ROLE_VI_MAP[String(r).trim()] ?? String(r)).join(', ');
}

export function translateReviewTagsToVi(tags: unknown): string {
  if (!Array.isArray(tags) || tags.length === 0) return '';
  return tags.map(t => REVIEW_TAG_VI_MAP[String(t).trim().toLowerCase()] ?? String(t)).join(', ');
}

export interface SheetColumnSpec {
  header: string;
  key: string;
  width?: number;
  isCurrency?: boolean;
  isPercent?: boolean;
  isDate?: boolean;
  isPhone?: boolean;
  wrapText?: boolean;
  statusKind?: StatusKind;
}

export interface MonthlyRevenueSummaryRow {
  month: string; // MM/YYYY
  sortKey: string; // YYYY-MM
  gross: number;
  refunds: number;
  fees: number;
  net: number;
  count: number;
  growth_ratio: number;
}

export interface ServiceJobSummaryRow {
  service_name: string;
  total_jobs: number;
  completed_jobs: number;
  cancelled_jobs: number;
  completed_value: number;
}

export interface TopCustomerSummaryRow {
  rank: number;
  name: string;
  phone: string;
  total_jobs: number;
  completed_jobs: number;
  total_spent: number;
}

export interface TopHelperSummaryRow {
  rank: number;
  name: string;
  phone: string;
  rating: number;
  score: number;
  completed_jobs: number;
}

export interface StatusBreakdownRow {
  statusKey: string;
  label: string;
  count: number;
  ratio: number;
}

export interface TruncatedTabInfo {
  tab: string;
  total: number;
  exported: number;
}

export interface AdminExportSummary {
  totalJobs: number;
  completedJobs: number;
  cancelledJobs: number;
  openJobs: number;
  disputedJobs: number;
  totalRevenue: number; // All-time net = payment - refund - commission (success)
  revenueThisMonth: number;
  revenueLastMonth: number;
  revenueGrowthRatio: number;
  thisMonthLabel: string;
  lastMonthLabel: string;
  totalUsers: number;
  totalCustomers: number;
  totalHelpers: number;
  approvedHelpers: number;
  onlineHelpers: number;
  pendingKycHelpers: number;
  avgRating: number;
  statusBreakdown: StatusBreakdownRow[];
  jobsByService: ServiceJobSummaryRow[];
  top10Helpers: TopHelperSummaryRow[];
  top10Customers: TopCustomerSummaryRow[];
  revenueLast7Months: MonthlyRevenueSummaryRow[];
  truncatedTabs: TruncatedTabInfo[];
  exportedAt: Date;
}

export interface AdminExportDatasets {
  monthlyRevenue?: MonthlyRevenueSummaryRow[];
  jobs: any[];
  revenueTransactions: any[];
  users?: any[];
  customers?: any[];
  helpers: any[];
  reviews: any[];
  services?: any[];
  // Kept optional so legacy unit tests passing older fields still compile cleanly
  disputes?: any[];
  monthlyContracts?: any[];
  vouchers?: any[];
  claims?: any[];
  sosRequests?: any[];
  truncatedTabs?: TruncatedTabInfo[];
  summary?: AdminExportSummary;
}

export interface SheetSpec {
  name: string;
  rowsKey: keyof Omit<AdminExportDatasets, 'summary' | 'truncatedTabs'>;
  totalColKeys?: string[];
  columns: SheetColumnSpec[];
}

export interface SummaryChartRange {
  startRow: number; // 0-based inclusive
  endRow: number; // 0-based exclusive
}

export type OverviewRowKind = 'section' | 'subheader' | 'data' | 'total';

export interface OverviewRowFormatMeta {
  rowIndex: number; // 0-based sheet row index
  kind: OverviewRowKind;
  currencyCols?: number[]; // 0-based col indices
  percentCols?: number[]; // 0-based col indices
  phoneCols?: number[]; // 0-based col indices
  cachedResults?: (string | number | undefined)[];
}

export interface SummarySheetMeta {
  statusRange: SummaryChartRange | null;
  revenue7MonthsRange: SummaryChartRange | null;
  sectionRows: number[];
  currencyRows: number[];
  rowFormats: OverviewRowFormatMeta[];
  revenueLast7Months: MonthlyRevenueSummaryRow[];
}

export interface SheetValuesMatrix {
  sheetName: string;
  headers: string[];
  rows: (string | number)[][];
  columns?: SheetColumnSpec[];
  hasTotalRow?: boolean;
  freezeCols?: number;
  summaryMeta?: SummarySheetMeta;
}

export const EXCEL_SHEET_NAMES = [
  'Tổng quan',
  'Doanh thu theo tháng',
  'Đơn hàng',
  'Giao dịch',
  'Người dùng',
  'Thợ',
  'Đánh giá',
  'Dịch vụ',
] as const;

export const DATA_SHEET_SPECS: SheetSpec[] = [
  {
    name: 'Doanh thu theo tháng',
    rowsKey: 'monthlyRevenue',
    totalColKeys: ['gross', 'refunds', 'fees', 'net', 'count'],
    columns: [
      { header: 'Tháng', key: 'month', width: 14 },
      { header: 'Tổng thu thanh toán (₫)', key: 'gross', width: 22, isCurrency: true },
      { header: 'Hoàn tiền khách (₫)', key: 'refunds', width: 20, isCurrency: true },
      { header: 'Phí nền tảng / Hoa hồng (₫)', key: 'fees', width: 24, isCurrency: true },
      { header: 'Doanh thu ròng (₫)', key: 'net', width: 22, isCurrency: true },
      { header: 'Số giao dịch', key: 'count', width: 16 },
      { header: 'Tăng trưởng so tháng trước', key: 'growth_ratio', width: 22, isPercent: true },
    ],
  },
  {
    name: 'Đơn hàng',
    rowsKey: 'jobs',
    totalColKeys: ['total_price', 'platform_fee'],
    columns: [
      { header: 'Mã đơn', key: 'id', width: 26 },
      { header: 'Tiêu đề', key: 'title', width: 34, wrapText: true },
      { header: 'Khách hàng', key: 'customer_name', width: 24 },
      { header: 'Thợ phụ trách', key: 'helper_name', width: 24 },
      { header: 'Dịch vụ', key: 'service_name', width: 24 },
      { header: 'Địa chỉ', key: 'address', width: 38, wrapText: true },
      { header: 'Giá trị đơn (₫)', key: 'total_price', width: 20, isCurrency: true },
      { header: 'Phí sàn (₫)', key: 'platform_fee', width: 18, isCurrency: true },
      { header: 'Trạng thái', key: 'status', width: 20, statusKind: 'job' },
      { header: 'Thanh toán', key: 'payment_status', width: 20, statusKind: 'payment' },
      { header: 'SĐT khách', key: 'customer_phone', width: 16, isPhone: true },
      { header: 'Hạng yêu cầu', key: 'requested_tier', width: 15, statusKind: 'tier' },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Giao dịch',
    rowsKey: 'revenueTransactions',
    totalColKeys: ['amount', 'platform_fee'],
    columns: [
      { header: 'Mã giao dịch', key: 'id', width: 26 },
      { header: 'Mã đơn', key: 'job_id', width: 26 },
      { header: 'Người dùng', key: 'user_name', width: 24 },
      { header: 'SĐT', key: 'user_phone', width: 16, isPhone: true },
      { header: 'Loại giao dịch', key: 'type', width: 20, statusKind: 'tx_type' },
      { header: 'Mô tả', key: 'description', width: 34, wrapText: true },
      { header: 'Số tiền (₫)', key: 'amount', width: 20, isCurrency: true },
      { header: 'Phí sàn (₫)', key: 'platform_fee', width: 18, isCurrency: true },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'payment' },
      { header: 'Thời gian', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Người dùng',
    rowsKey: 'users',
    totalColKeys: ['total_jobs', 'total_spent'],
    columns: [
      { header: 'Mã người dùng', key: 'id', width: 26 },
      { header: 'Họ tên', key: 'full_name', width: 24 },
      { header: 'Số điện thoại', key: 'phone', width: 16, isPhone: true },
      { header: 'Email', key: 'email', width: 28 },
      { header: 'Vai trò', key: 'roles_label', width: 22 },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'user_status' },
      { header: 'Xác minh SĐT', key: 'is_verified', width: 16 },
      { header: 'Tổng đơn đã đặt', key: 'total_jobs', width: 16 },
      { header: 'Tổng chi tiêu (₫)', key: 'total_spent', width: 20, isCurrency: true },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Thợ',
    rowsKey: 'helpers',
    totalColKeys: ['completed_jobs', 'balance'],
    columns: [
      { header: 'Mã thợ', key: 'id', width: 26 },
      { header: 'Họ tên', key: 'full_name', width: 24 },
      { header: 'Số điện thoại', key: 'phone', width: 16, isPhone: true },
      { header: 'Trạng thái trực tuyến', key: 'status', width: 20, statusKind: 'helper_status' },
      { header: 'Xác minh e-KYC', key: 'verification_status', width: 18, statusKind: 'kyc' },
      { header: 'Điểm đánh giá', key: 'rating', width: 15 },
      { header: 'Điểm thợ', key: 'score', width: 14 },
      { header: 'Số đơn hoàn thành', key: 'completed_jobs', width: 18 },
      { header: 'Tỷ lệ hoàn thành', key: 'completion_ratio', width: 18, isPercent: true },
      { header: 'Số dư ví (₫)', key: 'balance', width: 20, isCurrency: true },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Đánh giá',
    rowsKey: 'reviews',
    columns: [
      { header: 'Mã đánh giá', key: 'id', width: 26 },
      { header: 'Mã đơn', key: 'job_id', width: 26 },
      { header: 'Khách hàng', key: 'customer_name', width: 24 },
      { header: 'Thợ', key: 'helper_name', width: 24 },
      { header: 'Số sao', key: 'rating', width: 12 },
      { header: 'Nhận xét', key: 'comment', width: 36, wrapText: true },
      { header: 'Thẻ đánh giá', key: 'tags_label', width: 26, wrapText: true },
      { header: 'Phản hồi thợ', key: 'helper_reply', width: 30, wrapText: true },
      { header: 'Kháng nghị', key: 'appeal_status', width: 18, statusKind: 'appeal' },
      { header: 'Hiển thị', key: 'is_hidden', width: 14 },
      { header: 'Ngày đánh giá', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Dịch vụ',
    rowsKey: 'services',
    totalColKeys: ['total_jobs', 'completed_jobs', 'completed_value'],
    columns: [
      { header: 'Mã dịch vụ', key: 'id', width: 26 },
      { header: 'Tên dịch vụ', key: 'name', width: 28 },
      { header: 'Danh mục', key: 'category_name', width: 22 },
      { header: 'Mô hình giá', key: 'pricing_model_label', width: 18 },
      { header: 'Đơn giá (₫)', key: 'base_price', width: 18, isCurrency: true },
      { header: 'Phí sàn', key: 'platform_fee_ratio', width: 14, isPercent: true },
      { header: 'Trạng thái', key: 'status_label', width: 18 },
      { header: 'Tổng số đơn', key: 'total_jobs', width: 16 },
      { header: 'Đơn hoàn thành', key: 'completed_jobs', width: 16 },
      { header: 'Doanh thu hoàn thành (₫)', key: 'completed_value', width: 24, isCurrency: true },
    ],
  },
];

function columnIndexToLetter(colIndex1Based: number): string {
  let n = colIndex1Based;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function getSheetColLetter(sheetName: string, key: string): string {
  const spec = DATA_SHEET_SPECS.find(s => s.name === sheetName);
  if (!spec) throw new Error(`Unknown sheet spec: ${sheetName}`);
  const idx = spec.columns.findIndex(c => c.key === key);
  if (idx === -1) throw new Error(`Unknown column key ${key} in sheet ${sheetName}`);
  // Col A (1) is STT, so data columns start at B (2).
  return columnIndexToLetter(idx + 2);
}

function getLastNMonthsKeys(
  n: number,
  now = new Date(),
): Array<{ month: string; sortKey: string }> {
  const vnNow = new Date(now.getTime() + VN_OFFSET_MS);
  const res: Array<{ month: string; sortKey: string }> = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth() - i, 1));
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = d.getUTCFullYear();
    res.push({ month: `${mm}/${yyyy}`, sortKey: `${yyyy}-${mm}` });
  }
  return res;
}

function computeAdaptiveColumnWidths(
  headers: string[],
  rows: (string | number)[][],
  columns?: SheetColumnSpec[],
): number[] {
  return headers.map((h, idx) => {
    const specWidth = columns?.[idx]?.width ?? Math.max(14, h.length + 6);
    let maxLen = h.length;
    const sampleLimit = Math.min(rows.length, 250);
    for (let r = 0; r < sampleLimit; r++) {
      const val = rows[r]?.[idx];
      if (val === null || val === undefined) continue;
      const str = String(val);
      if (str.startsWith('=')) continue;
      maxLen = Math.max(maxLen, str.length);
    }
    const desired = columns?.[idx]?.wrapText
      ? Math.min(specWidth + 6, Math.max(specWidth, maxLen + 2))
      : Math.min(46, Math.max(specWidth, maxLen + 4));
    return Math.max(10, desired);
  });
}

function countAdminHelperCancellations(hp: any, windowDays: number): number {
  if (Array.isArray(hp?.cancellation_timestamps)) {
    return countCancellationsInWindow(hp.cancellation_timestamps, new Date(), windowDays);
  }
  return Number(hp?.cancellations_last_7_days ?? 0);
}

function computeAdminHelperScore(hp: any): number {
  const hasPrecomputedOnly =
    typeof hp?.score === 'number' &&
    Number.isFinite(hp.score) &&
    hp?.completed_jobs === undefined &&
    hp?.rating === undefined;
  if (hasPrecomputedOnly) {
    return hp.score;
  }
  const cfg = helperScoreConfigFromEnv(key => process.env[key]);
  const cancels = countAdminHelperCancellations(hp, cfg.windowDays);
  const helperCancels = Number(hp?.helperCancels ?? hp?.helper_cancels ?? 0) || 0;
  const input = helperScoreInputFromProfile(hp, cancels, helperCancels);
  return computeHelperScore(input, cfg).total;
}

export function getStatusFillArgb(viStatus: string): string | null {
  if (!viStatus) return null;
  if (
    viStatus === 'Hoàn thành' ||
    viStatus === 'Đã thanh toán' ||
    viStatus === 'Thành công' ||
    viStatus === 'Đã duyệt' ||
    viStatus === 'Đang kích hoạt' ||
    viStatus === 'Đang hoạt động' ||
    viStatus === 'Hoạt động' ||
    viStatus === 'Đang trực tuyến'
  ) {
    return 'FFDCFCE7';
  }
  if (
    viStatus === 'Đã hủy' ||
    viStatus === 'Tranh chấp' ||
    viStatus === 'Từ chối' ||
    viStatus === 'Đã từ chối' ||
    viStatus === 'Thất bại' ||
    viStatus === 'Tạm tắt' ||
    viStatus === 'Ngừng hoạt động' ||
    viStatus === 'Tạm khóa' ||
    viStatus === 'Đã xóa'
  ) {
    return 'FFFEE2E2';
  }
  if (
    viStatus.startsWith('Chờ') ||
    viStatus.startsWith('Đang') ||
    viStatus === 'Nháp' ||
    viStatus === 'Mở'
  ) {
    return 'FFFEF9C3';
  }
  return null;
}

function getDisplayPersonName(name: unknown, phone: unknown, fallback: string): string {
  const rawName = String(name ?? '').trim();
  const rawPhone = String(phone ?? '').trim();
  const isRawObjectId = /^[a-f0-9]{24}$/i.test(rawName);
  return (!isRawObjectId && rawName) || rawPhone || fallback;
}

export function computeMonthlyRevenueRows(
  transactions: any[],
  now = new Date(),
): {
  allMonthsDesc: MonthlyRevenueSummaryRow[];
  last7MonthsAsc: MonthlyRevenueSummaryRow[];
  thisMonthLabel: string;
  lastMonthLabel: string;
  revenueThisMonth: number;
  revenueLastMonth: number;
  revenueGrowthRatio: number;
  allTimeNetRevenue: number;
} {
  const monthAgg = new Map<
    string,
    { month: string; sortKey: string; gross: number; refunds: number; fees: number; count: number }
  >();

  let allTimeGross = 0;
  let allTimeRefunds = 0;
  let allTimeFees = 0;

  for (const tx of transactions) {
    const st = String(tx.status || '');
    const isSuccess = st === 'success' || st === 'completed' || st === 'Thành công';
    if (!isSuccess) continue;

    const txType = String(tx.type || '');
    if (txType !== 'payment' && txType !== 'refund' && txType !== 'commission') {
      continue;
    }

    const amt = Number(tx.amount ?? 0);
    if (txType === 'payment') allTimeGross += amt;
    else if (txType === 'refund') allTimeRefunds += amt;
    else if (txType === 'commission') allTimeFees += amt;

    const vnDate = toVnDate(tx.created_at);
    if (!vnDate) continue;
    const yyyy = vnDate.getUTCFullYear();
    const mm = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
    const sortKey = `${yyyy}-${mm}`;
    const month = `${mm}/${yyyy}`;

    const cur = monthAgg.get(sortKey) ?? {
      month,
      sortKey,
      gross: 0,
      refunds: 0,
      fees: 0,
      count: 0,
    };
    if (txType === 'payment') {
      cur.gross += amt;
      cur.count += 1;
    } else if (txType === 'refund') {
      cur.refunds += amt;
    } else if (txType === 'commission') {
      cur.fees += amt;
    }
    monthAgg.set(sortKey, cur);
  }

  // Ensure last 7 months exist in map for continuous 7-month reporting
  const last7Keys = getLastNMonthsKeys(7, now);
  for (const k of last7Keys) {
    if (!monthAgg.has(k.sortKey)) {
      monthAgg.set(k.sortKey, {
        month: k.month,
        sortKey: k.sortKey,
        gross: 0,
        refunds: 0,
        fees: 0,
        count: 0,
      });
    }
  }

  const asc = [...monthAgg.values()]
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    .map((m, idx, arr) => {
      const net = m.gross - m.refunds - m.fees;
      const prev = idx > 0 ? arr[idx - 1].gross - arr[idx - 1].refunds - arr[idx - 1].fees : 0;
      const growth_ratio = prev > 0 ? (net - prev) / prev : 0;
      return {
        month: m.month,
        sortKey: m.sortKey,
        gross: m.gross,
        refunds: m.refunds,
        fees: m.fees,
        net,
        count: m.count,
        growth_ratio,
      };
    });

  const bySortKey = new Map(asc.map(r => [r.sortKey, r]));
  const last7MonthsAsc = last7Keys.map(k => bySortKey.get(k.sortKey)!);
  const currentMonthEntry = last7MonthsAsc[last7MonthsAsc.length - 1];
  const prevMonthEntry = last7MonthsAsc[last7MonthsAsc.length - 2];

  const allMonthsDesc = [...asc].reverse();
  return {
    allMonthsDesc,
    last7MonthsAsc,
    thisMonthLabel: currentMonthEntry.month,
    lastMonthLabel: prevMonthEntry.month,
    revenueThisMonth: currentMonthEntry.net,
    revenueLastMonth: prevMonthEntry.net,
    revenueGrowthRatio: currentMonthEntry.growth_ratio,
    allTimeNetRevenue: allTimeGross - allTimeRefunds - allTimeFees,
  };
}

export function computeExportSummary(datasets: AdminExportDatasets): AdminExportSummary {
  if (datasets.summary) return datasets.summary;

  const jobs = datasets.jobs ?? [];
  const txs = datasets.revenueTransactions ?? [];
  const helpers = datasets.helpers ?? [];
  const users = datasets.users ?? datasets.customers ?? [];
  const reviews = datasets.reviews ?? [];
  const services = datasets.services ?? [];
  const now = new Date();

  let completedJobs = 0;
  let openJobs = 0;
  let disputedJobs = 0;
  let cancelledJobs = 0;
  const statusCountMap = new Map<string, number>();

  for (const j of jobs) {
    const rawSt = String(j.status || 'unknown');
    const stVi = mapStatusToVi('job', rawSt) || 'Khác';
    statusCountMap.set(stVi, (statusCountMap.get(stVi) ?? 0) + 1);

    if (rawSt === 'completed' || stVi === 'Hoàn thành') completedJobs += 1;
    else if (
      rawSt === 'open' ||
      rawSt === 'receiving_quotes' ||
      stVi === 'Mở' ||
      stVi === 'Đang nhận thợ'
    ) {
      openJobs += 1;
    } else if (rawSt === 'disputed' || stVi === 'Tranh chấp') {
      disputedJobs += 1;
    } else if (rawSt === 'cancelled' || stVi === 'Đã hủy') {
      cancelledJobs += 1;
    }
  }

  const totalJobs = jobs.length;
  const statusBreakdown: StatusBreakdownRow[] = [...statusCountMap.entries()]
    .map(([label, count]) => ({
      statusKey: label,
      label,
      count,
      ratio: totalJobs > 0 ? count / totalJobs : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const monthly = computeMonthlyRevenueRows(txs, now);

  let approvedHelpers = 0;
  let onlineHelpers = 0;
  let pendingKycHelpers = 0;
  for (const h of helpers) {
    const kyc = String(h.verification_status || '');
    if (kyc === 'approved' || kyc === 'Đã duyệt') approvedHelpers += 1;
    else if (kyc === 'pending' || kyc === 'Chờ duyệt') pendingKycHelpers += 1;

    const onlineSt = String(h.status || '');
    if (onlineSt === 'online' || onlineSt === 'Đang trực tuyến') onlineHelpers += 1;
  }

  const ratings = reviews.map(r => Number(r.rating ?? 0)).filter(r => r > 0);
  const avgRating =
    ratings.length > 0
      ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100
      : 0;

  // Jobs by service
  const serviceStatsMap = new Map<string, ServiceJobSummaryRow>();
  for (const svc of services) {
    const name = String(svc.name || '').trim();
    if (name && !serviceStatsMap.has(name)) {
      serviceStatsMap.set(name, {
        service_name: name,
        total_jobs: 0,
        completed_jobs: 0,
        cancelled_jobs: 0,
        completed_value: 0,
      });
    }
  }
  for (const j of jobs) {
    const svcName = String(j.service_name || '').trim() || 'Dịch vụ khác';
    const cur = serviceStatsMap.get(svcName) ?? {
      service_name: svcName,
      total_jobs: 0,
      completed_jobs: 0,
      cancelled_jobs: 0,
      completed_value: 0,
    };
    cur.total_jobs += 1;
    const st = String(j.status || '');
    if (st === 'completed' || st === 'Hoàn thành') {
      cur.completed_jobs += 1;
      cur.completed_value += Number(j.total_price ?? 0);
    } else if (st === 'cancelled' || st === 'Đã hủy') {
      cur.cancelled_jobs += 1;
    }
    serviceStatsMap.set(svcName, cur);
  }
  const jobsByService = [...serviceStatsMap.values()].sort((a, b) => b.total_jobs - a.total_jobs);

  const top10Helpers: TopHelperSummaryRow[] = [...helpers]
    .sort((a, b) => Number(b.completed_jobs ?? 0) - Number(a.completed_jobs ?? 0))
    .slice(0, 10)
    .map((h, idx) => ({
      rank: idx + 1,
      name: getDisplayPersonName(h.full_name, h.phone, 'Thợ chưa đặt tên'),
      phone: String(h.phone ?? '').trim(),
      rating: Number(h.rating ?? 0),
      score: computeAdminHelperScore(h),
      completed_jobs: Number(h.completed_jobs ?? 0),
    }));

  // Top 10 customers from customer role users or customers dataset fallback
  const customerSource =
    datasets.customers && datasets.customers.length > 0
      ? datasets.customers
      : users.filter(
          u =>
            !Array.isArray(u.roles) ||
            u.roles.includes('customer') ||
            String(u.roles_label || '').includes('Khách'),
        );

  const top10Customers: TopCustomerSummaryRow[] = [...customerSource]
    .map(c => ({
      name: getDisplayPersonName(c.full_name, c.phone, 'Khách hàng'),
      phone: String(c.phone ?? '').trim(),
      total_jobs: Number(c.total_jobs ?? 0),
      completed_jobs: Number(c.completed_jobs ?? c.total_jobs ?? 0),
      total_spent: Number(c.total_spent ?? 0),
    }))
    .filter(c => c.total_jobs > 0 || c.total_spent > 0)
    .sort((a, b) => b.total_jobs - a.total_jobs || b.total_spent - a.total_spent)
    .slice(0, 10)
    .map((c, idx) => ({ rank: idx + 1, ...c }));

  return {
    totalJobs,
    completedJobs,
    cancelledJobs,
    openJobs,
    disputedJobs,
    totalRevenue: monthly.allTimeNetRevenue,
    revenueThisMonth: monthly.revenueThisMonth,
    revenueLastMonth: monthly.revenueLastMonth,
    revenueGrowthRatio: monthly.revenueGrowthRatio,
    thisMonthLabel: monthly.thisMonthLabel,
    lastMonthLabel: monthly.lastMonthLabel,
    totalUsers: users.length,
    totalCustomers: customerSource.length,
    totalHelpers: helpers.length,
    approvedHelpers,
    onlineHelpers,
    pendingKycHelpers,
    avgRating,
    statusBreakdown,
    jobsByService,
    top10Helpers,
    top10Customers,
    revenueLast7Months: monthly.last7MonthsAsc,
    truncatedTabs: datasets.truncatedTabs ?? [],
    exportedAt: now,
  };
}

const FILL_HEADER: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF10B981' },
};
const FILL_SECTION: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFECFDF5' },
};
const FILL_SUBHEADER: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE2E8F0' },
};
const FILL_TOTAL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};
const FILL_ZEBRA: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
};
const FILL_STATUS_CACHE = new Map<string, ExcelJS.Fill>();

function getStatusFill(argb: string): ExcelJS.Fill {
  let fill = FILL_STATUS_CACHE.get(argb);
  if (!fill) {
    fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
    FILL_STATUS_CACHE.set(argb, fill);
  }
  return fill;
}

const FONT_TITLE: Partial<ExcelJS.Font> = { bold: true, size: 14, color: { argb: 'FF065F46' } };
const FONT_SYNC: Partial<ExcelJS.Font> = { italic: true, size: 10, color: { argb: 'FF475569' } };
const FONT_HEADER: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FFFFFFFF' } };
const FONT_SECTION: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FF065F46' } };
const FONT_SUBHEADER: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FF1E293B' } };
const FONT_TOTAL: Partial<ExcelJS.Font> = { bold: true, color: { argb: 'FF0F172A' } };
const ALIGN_HEADER: Partial<ExcelJS.Alignment> = { vertical: 'middle', horizontal: 'center' };
const ALIGN_WRAP: Partial<ExcelJS.Alignment> = { vertical: 'middle', wrapText: true };
const ALIGN_CENTER: Partial<ExcelJS.Alignment> = { horizontal: 'center', vertical: 'middle' };
const ALIGN_MIDDLE: Partial<ExcelJS.Alignment> = { vertical: 'middle' };

function computeAdaptiveColumnWidthsForRawData(
  columns: SheetColumnSpec[],
  rawRows: Record<string, any>[],
  sheetName: string,
): number[] {
  const sampleLimit = Math.min(rawRows.length, 250);
  return columns.map(col => {
    const specWidth = col.width ?? Math.max(14, col.header.length + 6);
    let maxLen = col.header.length;
    for (let r = 0; r < sampleLimit; r++) {
      const raw = rawRows[r];
      let text = '';
      if (col.key === '__stt') text = String(r + 1);
      else if (sheetName === 'Doanh thu theo tháng' && col.key === 'net') continue;
      else if (col.isDate) text = formatVnIsoForSheets(raw?.[col.key]);
      else if (col.statusKind) text = mapStatusToVi(col.statusKind, raw?.[col.key]);
      else text = String(raw?.[col.key] ?? '');
      if (text.length > maxLen) maxLen = text.length;
    }
    const desired = col.wrapText
      ? Math.min(specWidth + 6, Math.max(specWidth, maxLen + 2))
      : Math.min(46, Math.max(specWidth, maxLen + 4));
    return Math.max(10, desired);
  });
}

export function buildSheetValuesMatrix(
  datasets: AdminExportDatasets,
  options?: { overviewOnly?: boolean },
): SheetValuesMatrix[] {
  const normalizedUsers = datasets.users ?? datasets.customers ?? [];
  const monthly = computeMonthlyRevenueRows(datasets.revenueTransactions ?? []);
  const effectiveMonthlyRows =
    datasets.monthlyRevenue && datasets.monthlyRevenue.length > 0
      ? datasets.monthlyRevenue
      : monthly.allMonthsDesc;
  const effectiveDatasets: AdminExportDatasets = {
    ...datasets,
    users: normalizedUsers,
    monthlyRevenue: effectiveMonthlyRows,
    services: datasets.services ?? [],
  };

  const summary = computeExportSummary(effectiveDatasets);

  // References to data tabs (rows start at 4 because rows 1-2 = title/sync, row 3 = header)
  const endJobs = Math.max(4, 3 + (effectiveDatasets.jobs?.length ?? 0));
  const endTx = Math.max(4, 3 + (effectiveDatasets.revenueTransactions?.length ?? 0));
  const endUsers = Math.max(4, 3 + normalizedUsers.length);
  const endHelpers = Math.max(4, 3 + (effectiveDatasets.helpers?.length ?? 0));
  const endReviews = Math.max(4, 3 + (effectiveDatasets.reviews?.length ?? 0));

  const jobStatusCol = getSheetColLetter('Đơn hàng', 'status');
  const jobSvcCol = getSheetColLetter('Đơn hàng', 'service_name');
  const jobPriceCol = getSheetColLetter('Đơn hàng', 'total_price');
  const txTypeCol = getSheetColLetter('Giao dịch', 'type');
  const txStatusCol = getSheetColLetter('Giao dịch', 'status');
  const txAmtCol = getSheetColLetter('Giao dịch', 'amount');
  const txDateCol = getSheetColLetter('Giao dịch', 'created_at');
  const helperOnlineCol = getSheetColLetter('Thợ', 'status');
  const helperKycCol = getSheetColLetter('Thợ', 'verification_status');
  const reviewRatingCol = getSheetColLetter('Đánh giá', 'rating');

  const monthFormulaSumifs = (monthLabel: string, txTypeVi: string) => {
    const [mmStr, yyyyStr] = String(monthLabel).split('/');
    const mm = Number(mmStr);
    const yyyy = Number(yyyyStr);
    if (!Number.isFinite(mm) || !Number.isFinite(yyyy) || mm < 1 || mm > 12) {
      return '0';
    }
    const nextMm = mm === 12 ? 1 : mm + 1;
    const nextYyyy = mm === 12 ? yyyy + 1 : yyyy;
    return `SUMIFS('Giao dịch'!${txAmtCol}4:${txAmtCol}${endTx},'Giao dịch'!${txTypeCol}4:${txTypeCol}${endTx},"${txTypeVi}",'Giao dịch'!${txStatusCol}4:${txStatusCol}${endTx},"Thành công",'Giao dịch'!${txDateCol}4:${txDateCol}${endTx},">="&DATE(${yyyy},${mm},1),'Giao dịch'!${txDateCol}4:${txDateCol}${endTx},"<"&DATE(${nextYyyy},${nextMm},1))`;
  };

  const monthNetFormula = (monthLabel: string) =>
    `${monthFormulaSumifs(monthLabel, 'Thanh toán')}-${monthFormulaSumifs(monthLabel, 'Hoàn tiền')}-${monthFormulaSumifs(monthLabel, 'Phí nền tảng')}`;

  // Build Overview ('Tổng quan') 6-column matrix (rows 1..3 header, data rows start at index 3 = Excel row 4)
  const overviewRows: (string | number)[][] = [];
  const rowFormats: OverviewRowFormatMeta[] = [];
  const sectionRows: number[] = [];
  const currencyRows: number[] = [];

  const pushOverviewRow = (
    cells: (string | number)[],
    kind: OverviewRowKind,
    opts?: {
      currencyCols?: number[];
      percentCols?: number[];
      phoneCols?: number[];
      cachedResults?: (string | number | undefined)[];
    },
  ) => {
    const padded = [0, 1, 2, 3, 4, 5].map(i => (cells[i] !== undefined ? cells[i] : ''));
    const sheetRowIdx = overviewRows.length + 3; // 0-based (0..2 = title/sync/header)
    overviewRows.push(padded);
    if (kind === 'section') sectionRows.push(sheetRowIdx);
    if (opts?.currencyCols?.includes(1)) currencyRows.push(sheetRowIdx);
    rowFormats.push({
      rowIndex: sheetRowIdx,
      kind,
      currencyCols: opts?.currencyCols,
      percentCols: opts?.percentCols,
      phoneCols: opts?.phoneCols,
      cachedResults: opts?.cachedResults,
    });
    return sheetRowIdx + 1; // 1-based Excel row number
  };

  if (summary.truncatedTabs.length > 0) {
    const msg = summary.truncatedTabs
      .map(t => `${t.tab} (${t.exported}/${t.total} dòng)`)
      .join(', ');
    pushOverviewRow([`LƯU Ý GIỚI HẠN DỮ LIỆU: Đã cắt bớt ở ${msg}`], 'section');
  }

  // Section 1: KPI Cards matching Dashboard 1-to-1
  pushOverviewRow(['CHỈ SỐ VẬN HÀNH CHÍNH'], 'section');
  pushOverviewRow(['Chỉ số', 'Giá trị', 'Ghi chú đối soát', '', '', ''], 'subheader');
  pushOverviewRow(
    [
      'Tổng người dùng (đang hoạt động)',
      `=COUNT('Người dùng'!A4:A${endUsers})`,
      'Khớp trang Quản lý Người dùng',
    ],
    'data',
    { cachedResults: [undefined, summary.totalUsers] },
  );
  pushOverviewRow(
    ['Tổng thợ (đang hoạt động)', `=COUNT('Thợ'!A4:A${endHelpers})`, 'Khớp Dashboard & trang Thợ'],
    'data',
    { cachedResults: [undefined, summary.totalHelpers] },
  );
  pushOverviewRow(
    [
      'Thợ đã duyệt e-KYC',
      `=COUNTIF('Thợ'!${helperKycCol}4:${helperKycCol}${endHelpers},"Đã duyệt")`,
      'Hồ sơ e-KYC đạt điều kiện nhận việc',
    ],
    'data',
    { cachedResults: [undefined, summary.approvedHelpers] },
  );
  pushOverviewRow(
    [
      'Thợ đang trực tuyến',
      `=COUNTIF('Thợ'!${helperOnlineCol}4:${helperOnlineCol}${endHelpers},"Đang trực tuyến")`,
      'Chỉ đếm thợ đang bật trạng thái trực tuyến',
    ],
    'data',
    { cachedResults: [undefined, summary.onlineHelpers] },
  );
  pushOverviewRow(['Tổng số đơn hàng', `=COUNT('Đơn hàng'!A4:A${endJobs})`, ''], 'data', {
    cachedResults: [undefined, summary.totalJobs],
  });
  pushOverviewRow(
    [
      'Đơn hoàn thành',
      `=COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Hoàn thành")`,
      '',
    ],
    'data',
    { cachedResults: [undefined, summary.completedJobs] },
  );
  pushOverviewRow(
    ['Đơn đã hủy', `=COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Đã hủy")`, ''],
    'data',
    { cachedResults: [undefined, summary.cancelledJobs] },
  );
  const thisMonthRevRow = pushOverviewRow(
    [
      `Doanh thu ròng tháng hiện tại (${summary.thisMonthLabel})`,
      `=${monthNetFormula(summary.thisMonthLabel)}`,
      'Thanh toán − Hoàn tiền − Hoa hồng',
    ],
    'data',
    { currencyCols: [1], cachedResults: [undefined, summary.revenueThisMonth] },
  );
  const lastMonthRevRow = pushOverviewRow(
    [
      `Doanh thu ròng tháng trước (${summary.lastMonthLabel})`,
      `=${monthNetFormula(summary.lastMonthLabel)}`,
      'Thanh toán − Hoàn tiền − Hoa hồng',
    ],
    'data',
    { currencyCols: [1], cachedResults: [undefined, summary.revenueLastMonth] },
  );
  pushOverviewRow(
    [
      'Tăng trưởng doanh thu tháng so tháng trước',
      `=IF(B${lastMonthRevRow}>0,(B${thisMonthRevRow}-B${lastMonthRevRow})/B${lastMonthRevRow},0)`,
      'Công thức tự động theo tháng',
    ],
    'data',
    { percentCols: [1], cachedResults: [undefined, summary.revenueGrowthRatio] },
  );
  pushOverviewRow(
    [
      'Điểm đánh giá trung bình',
      `=IFERROR(ROUND(AVERAGEIF('Đánh giá'!${reviewRatingCol}4:${reviewRatingCol}${endReviews},">0"),2),0)`,
      'Thang điểm 5,0 sao',
    ],
    'data',
    { cachedResults: [undefined, summary.avgRating] },
  );

  // Section 2: 7-month revenue table (chart source!)
  pushOverviewRow(['DOANH THU 7 THÁNG GẦN NHẤT'], 'section');
  pushOverviewRow(
    [
      'Tháng',
      'Doanh thu ròng (₫)',
      'Tổng thu (₫)',
      'Hoàn tiền (₫)',
      'Phí sàn (₫)',
      'Tăng trưởng (%)',
    ],
    'subheader',
  );
  const revStartRowIdx = overviewRows.length + 3;
  const revExcelRows: number[] = [];
  for (let i = 0; i < summary.revenueLast7Months.length; i++) {
    const m = summary.revenueLast7Months[i];
    const rowNum = overviewRows.length + 4;
    const prevRowNum = revExcelRows[i - 1];
    const growthFormula =
      i === 0 ? 0 : `=IF(B${prevRowNum}>0,(B${rowNum}-B${prevRowNum})/B${prevRowNum},0)`;
    const rNum = pushOverviewRow(
      [
        m.month,
        `=C${rowNum}-D${rowNum}-E${rowNum}`,
        `=${monthFormulaSumifs(m.month, 'Thanh toán')}`,
        `=${monthFormulaSumifs(m.month, 'Hoàn tiền')}`,
        `=${monthFormulaSumifs(m.month, 'Phí nền tảng')}`,
        growthFormula,
      ],
      'data',
      {
        currencyCols: [1, 2, 3, 4],
        percentCols: [5],
        cachedResults: [undefined, m.net, m.gross, m.refunds, m.fees, m.growth_ratio],
      },
    );
    revExcelRows.push(rNum);
  }
  const revEndRowIdx = overviewRows.length + 3;
  const revenue7MonthsRange: SummaryChartRange | null =
    revEndRowIdx > revStartRowIdx ? { startRow: revStartRowIdx, endRow: revEndRowIdx } : null;
  if (revExcelRows.length > 0) {
    const firstR = revExcelRows[0];
    const lastR = revExcelRows[revExcelRows.length - 1];
    const sum7Net = summary.revenueLast7Months.reduce((a, b) => a + b.net, 0);
    const sum7Gross = summary.revenueLast7Months.reduce((a, b) => a + b.gross, 0);
    const sum7Ref = summary.revenueLast7Months.reduce((a, b) => a + b.refunds, 0);
    const sum7Fee = summary.revenueLast7Months.reduce((a, b) => a + b.fees, 0);
    pushOverviewRow(
      [
        'TỔNG CỘNG 7 THÁNG',
        `=SUM(B${firstR}:B${lastR})`,
        `=SUM(C${firstR}:C${lastR})`,
        `=SUM(D${firstR}:D${lastR})`,
        `=SUM(E${firstR}:E${lastR})`,
        '',
      ],
      'total',
      {
        currencyCols: [1, 2, 3, 4],
        cachedResults: [undefined, sum7Net, sum7Gross, sum7Ref, sum7Fee],
      },
    );
  }

  // Section 3: Jobs by status (Pie chart source!)
  pushOverviewRow(['ĐƠN HÀNG THEO TRẠNG THÁI'], 'section');
  pushOverviewRow(['Trạng thái', 'Số đơn', 'Tỷ lệ (%)'], 'subheader');
  const statusList =
    summary.statusBreakdown.length > 0
      ? summary.statusBreakdown
      : [
          { statusKey: 'Hoàn thành', label: 'Hoàn thành', count: 0, ratio: 0 },
          { statusKey: 'Đang làm việc', label: 'Đang làm việc', count: 0, ratio: 0 },
          { statusKey: 'Đã hủy', label: 'Đã hủy', count: 0, ratio: 0 },
        ];
  const stStartRowIdx = overviewRows.length + 3;
  const totalStatusExcelRow = stStartRowIdx + statusList.length + 1; // Row below last status
  for (let i = 0; i < statusList.length; i++) {
    const st = statusList[i];
    const curExcelRow = overviewRows.length + 4;
    pushOverviewRow(
      [
        st.label,
        `=COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"${st.label}")`,
        `=IF(B$${totalStatusExcelRow}>0,B${curExcelRow}/B$${totalStatusExcelRow},0)`,
      ],
      'data',
      { percentCols: [2], cachedResults: [undefined, st.count, st.ratio] },
    );
  }
  const stEndRowIdx = overviewRows.length + 3;
  const statusRange: SummaryChartRange | null =
    stEndRowIdx > stStartRowIdx ? { startRow: stStartRowIdx, endRow: stEndRowIdx } : null;
  const stFirstExcelRow = stStartRowIdx + 1;
  const stLastExcelRow = stEndRowIdx;
  const statusTotalCount = statusList.reduce((a, b) => a + b.count, 0);
  pushOverviewRow(
    [
      'TỔNG CỘNG',
      `=SUM(B${stFirstExcelRow}:B${stLastExcelRow})`,
      '=IF(B' + totalStatusExcelRow + '>0,1,0)',
    ],
    'total',
    {
      percentCols: [2],
      cachedResults: [undefined, statusTotalCount, statusTotalCount > 0 ? 1 : 0],
    },
  );

  // Section 4: Jobs by service
  pushOverviewRow(['ĐƠN HÀNG THEO DỊCH VỤ'], 'section');
  pushOverviewRow(
    ['Dịch vụ', 'Tổng đơn', 'Hoàn thành', 'Đã hủy', 'Giá trị hoàn thành (₫)'],
    'subheader',
  );
  if (summary.jobsByService.length === 0) {
    pushOverviewRow(['Chưa có dữ liệu dịch vụ', 0, 0, 0, 0], 'data', { currencyCols: [4] });
  } else {
    const svcFirstRow = overviewRows.length + 4;
    for (const s of summary.jobsByService) {
      const rNum = overviewRows.length + 4;
      pushOverviewRow(
        [
          s.service_name,
          `=COUNTIF('Đơn hàng'!${jobSvcCol}4:${jobSvcCol}${endJobs},A${rNum})`,
          `=COUNTIFS('Đơn hàng'!${jobSvcCol}4:${jobSvcCol}${endJobs},A${rNum},'Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Hoàn thành")`,
          `=COUNTIFS('Đơn hàng'!${jobSvcCol}4:${jobSvcCol}${endJobs},A${rNum},'Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Đã hủy")`,
          `=SUMIFS('Đơn hàng'!${jobPriceCol}4:${jobPriceCol}${endJobs},'Đơn hàng'!${jobSvcCol}4:${jobSvcCol}${endJobs},A${rNum},'Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Hoàn thành")`,
        ],
        'data',
        {
          currencyCols: [4],
          cachedResults: [
            undefined,
            s.total_jobs,
            s.completed_jobs,
            s.cancelled_jobs,
            s.completed_value,
          ],
        },
      );
    }
    const svcLastRow = overviewRows.length + 3;
    const svcTotalJobs = summary.jobsByService.reduce((a, b) => a + b.total_jobs, 0);
    const svcCompleted = summary.jobsByService.reduce((a, b) => a + b.completed_jobs, 0);
    const svcCancelled = summary.jobsByService.reduce((a, b) => a + b.cancelled_jobs, 0);
    const svcValue = summary.jobsByService.reduce((a, b) => a + b.completed_value, 0);
    pushOverviewRow(
      [
        'TỔNG CỘNG',
        `=SUM(B${svcFirstRow}:B${svcLastRow})`,
        `=SUM(C${svcFirstRow}:C${svcLastRow})`,
        `=SUM(D${svcFirstRow}:D${svcLastRow})`,
        `=SUM(E${svcFirstRow}:E${svcLastRow})`,
      ],
      'total',
      {
        currencyCols: [4],
        cachedResults: [undefined, svcTotalJobs, svcCompleted, svcCancelled, svcValue],
      },
    );
  }

  // Section 5: Top 10 Helpers
  pushOverviewRow(['TOP 10 THỢ NHIỀU ĐƠN HOÀN THÀNH NHẤT'], 'section');
  pushOverviewRow(
    ['Hạng', 'Họ tên thợ', 'Số điện thoại', 'Điểm đánh giá', 'Điểm thợ', 'Đơn hoàn thành'],
    'subheader',
  );
  if (summary.top10Helpers.length === 0) {
    pushOverviewRow([1, 'Chưa có dữ liệu thợ', '', 0, 0, 0], 'data', { phoneCols: [2] });
  } else {
    const firstHelperR = overviewRows.length + 4;
    for (const h of summary.top10Helpers) {
      pushOverviewRow([h.rank, h.name, h.phone, h.rating, h.score, h.completed_jobs], 'data', {
        phoneCols: [2],
      });
    }
    const lastHelperR = overviewRows.length + 3;
    const top10HelperJobs = summary.top10Helpers.reduce((a, b) => a + b.completed_jobs, 0);
    pushOverviewRow(
      ['TỔNG CỘNG TOP 10', '', '', '', '', `=SUM(F${firstHelperR}:F${lastHelperR})`],
      'total',
      { cachedResults: [undefined, undefined, undefined, undefined, undefined, top10HelperJobs] },
    );
  }

  // Section 6: Top 10 Customers
  pushOverviewRow(['TOP 10 KHÁCH HÀNG ĐẶT NHIỀU NHẤT'], 'section');
  pushOverviewRow(
    [
      'Hạng',
      'Họ tên khách hàng',
      'Số điện thoại',
      'Tổng đơn',
      'Đơn hoàn thành',
      'Tổng chi tiêu (₫)',
    ],
    'subheader',
  );
  if (summary.top10Customers.length === 0) {
    pushOverviewRow([1, 'Chưa có dữ liệu khách hàng', '', 0, 0, 0], 'data', {
      phoneCols: [2],
      currencyCols: [5],
    });
  } else {
    const firstCustR = overviewRows.length + 4;
    for (const c of summary.top10Customers) {
      pushOverviewRow(
        [c.rank, c.name, c.phone, c.total_jobs, c.completed_jobs, c.total_spent],
        'data',
        { phoneCols: [2], currencyCols: [5] },
      );
    }
    const lastCustR = overviewRows.length + 3;
    const top10CustTotal = summary.top10Customers.reduce((a, b) => a + b.total_jobs, 0);
    const top10CustDone = summary.top10Customers.reduce((a, b) => a + b.completed_jobs, 0);
    const top10CustSpent = summary.top10Customers.reduce((a, b) => a + b.total_spent, 0);
    pushOverviewRow(
      [
        'TỔNG CỘNG TOP 10',
        '',
        '',
        `=SUM(D${firstCustR}:D${lastCustR})`,
        `=SUM(E${firstCustR}:E${lastCustR})`,
        `=SUM(F${firstCustR}:F${lastCustR})`,
      ],
      'total',
      {
        currencyCols: [5],
        cachedResults: [
          undefined,
          undefined,
          undefined,
          top10CustTotal,
          top10CustDone,
          top10CustSpent,
        ],
      },
    );
  }

  const overviewColumns: SheetColumnSpec[] = [
    { header: 'Chỉ tiêu / Nhóm báo cáo', key: 'c1', width: 42, wrapText: true },
    { header: 'Giá trị / Cột 1', key: 'c2', width: 24 },
    { header: 'Cột 2', key: 'c3', width: 22 },
    { header: 'Cột 3', key: 'c4', width: 18 },
    { header: 'Cột 4', key: 'c5', width: 20 },
    { header: 'Cột 5', key: 'c6', width: 22 },
  ];

  const matrices: SheetValuesMatrix[] = [
    {
      sheetName: 'Tổng quan',
      headers: overviewColumns.map(c => c.header),
      rows: overviewRows,
      columns: overviewColumns,
      freezeCols: 0,
      summaryMeta: {
        statusRange,
        revenue7MonthsRange,
        sectionRows,
        currencyRows,
        rowFormats,
        revenueLast7Months: summary.revenueLast7Months,
      },
    },
  ];

  // Build 7 Data Tabs unless overviewOnly is requested (saves memory on large exports)
  if (options?.overviewOnly) {
    return matrices;
  }

  for (const spec of DATA_SHEET_SPECS) {
    const rawRows: Record<string, any>[] = (effectiveDatasets[spec.rowsKey] as any[]) ?? [];
    const fullColumns: SheetColumnSpec[] = [
      { header: 'STT', key: '__stt', width: 8 },
      ...spec.columns,
    ];
    const totalSet = new Set(spec.totalColKeys ?? []);
    const hasTotalRow = totalSet.size > 0;

    const matrixRows: (string | number)[][] = rawRows.map((rawRow, rowIdx) => {
      const sheetRowNum = rowIdx + 4;
      return fullColumns.map(col => {
        if (col.key === '__stt') return rowIdx + 1;
        if (spec.name === 'Doanh thu theo tháng' && col.key === 'net') {
          return `=C${sheetRowNum}-D${sheetRowNum}-E${sheetRowNum}`;
        }
        if (col.isDate) return formatVnIsoForSheets(rawRow[col.key]);
        if (col.statusKind) return mapStatusToVi(col.statusKind, rawRow[col.key]);
        if (col.isPhone) return String(rawRow[col.key] ?? '').trim();
        return rawRow[col.key] ?? '';
      });
    });

    if (hasTotalRow) {
      const endRowNum = 3 + rawRows.length;
      const totalRow = fullColumns.map((col, colIdx) => {
        if (colIdx === 0) return 'TỔNG CỘNG';
        if (totalSet.has(col.key)) {
          if (rawRows.length === 0) return 0;
          const letter = columnIndexToLetter(colIdx + 1);
          return `=SUM(${letter}4:${letter}${endRowNum})`;
        }
        return '';
      });
      matrixRows.push(totalRow);
    }

    matrices.push({
      sheetName: spec.name,
      headers: fullColumns.map(c => c.header),
      rows: matrixRows,
      columns: fullColumns,
      hasTotalRow,
      freezeCols: 2,
    });
  }

  return matrices;
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF94A3B8' } },
  left: { style: 'thin', color: { argb: 'FF94A3B8' } },
  bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
  right: { style: 'thin', color: { argb: 'FF94A3B8' } },
};

const TOTAL_TOP_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF94A3B8' } },
  bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
  right: { style: 'thin', color: { argb: 'FF94A3B8' } },
};

@Injectable()
export class AdminExportService {
  constructor(
    @InjectModel(Job.name) private readonly jobModel: Model<JobDocument>,
    @InjectModel(Contract.name) private readonly contractModel: Model<ContractDocument>,
    @InjectModel(Transaction.name) private readonly transactionModel: Model<TransactionDocument>,
    @InjectModel(Wallet.name) private readonly walletModel: Model<WalletDocument>,
    @InjectModel(HelperProfile.name) private readonly helperModel: Model<HelperProfileDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Service.name) private readonly serviceModel: Model<ServiceDocument>,
    @InjectModel(SosBackupRequest.name) private readonly sosModel: Model<SosBackupRequestDocument>,
    @InjectModel(Review.name) private readonly reviewModel: Model<ReviewDocument>,
  ) {}

  private capRows<T>(tab: string, items: T[], truncatedTabs: TruncatedTabInfo[]): T[] {
    if (items.length <= MAX_EXPORT_ROWS_PER_TAB) return items;
    truncatedTabs.push({
      tab,
      total: items.length,
      exported: MAX_EXPORT_ROWS_PER_TAB,
    });
    return items.slice(0, MAX_EXPORT_ROWS_PER_TAB);
  }

  async buildExportDatasets(): Promise<AdminExportDatasets> {
    const [
      jobs,
      contracts,
      transactions,
      wallets,
      helperProfiles,
      activeUsers,
      services,
      reviews,
      customerProfiles,
    ] = await Promise.all([
      this.jobModel
        .find(
          {},
          {
            title: 1,
            customer_id: 1,
            helper_id: 1,
            service_id: 1,
            custom_service_name: 1,
            'address.full_address': 1,
            total_price: 1,
            fixed_price: 1,
            platform_fee: 1,
            status: 1,
            payment_status: 1,
            requested_tier: 1,
            cancelled_by_role: 1,
            created_at: 1,
          },
        )
        .sort({ created_at: -1 })
        .lean()
        .exec(),
      this.contractModel.find({}, { job_id: 1, total_price: 1, platform_fee: 1 }).lean().exec(),
      this.transactionModel
        .find(
          {},
          {
            job_id: 1,
            user_id: 1,
            type: 1,
            description: 1,
            amount: 1,
            status: 1,
            created_at: 1,
          },
        )
        .sort({ created_at: -1 })
        .lean()
        .exec(),
      this.walletModel.find({}, { user_id: 1, balance: 1 }).lean().exec(),
      this.helperModel
        .find(
          {},
          {
            user_id: 1,
            status: 1,
            verification_status: 1,
            rating: 1,
            service_ids: 1,
            cancellation_timestamps: 1,
            cancellations_last_7_days: 1,
            completed_jobs: 1,
            completion_rate: 1,
            score: 1,
            created_at: 1,
          },
        )
        .sort({ created_at: -1 })
        .lean()
        .exec(),
      this.userModel
        .find(
          { is_deleted: { $ne: true } },
          { full_name: 1, phone: 1, email: 1, roles: 1, status: 1, is_verified: 1, created_at: 1 },
        )
        .sort({ created_at: -1 })
        .lean()
        .exec(),
      this.serviceModel
        .find(
          {},
          {
            name: 1,
            category_id: 1,
            category_name: 1,
            pricing_model: 1,
            fixed_price: 1,
            base_price: 1,
            price_range_min: 1,
            platform_fee_percent: 1,
            status: 1,
          },
        )
        .lean()
        .exec(),
      this.reviewModel
        .find(
          {},
          {
            job_id: 1,
            customer_id: 1,
            helper_id: 1,
            rating: 1,
            comment: 1,
            tags: 1,
            helper_reply: 1,
            appeal_status: 1,
            is_hidden: 1,
            created_at: 1,
          },
        )
        .sort({ created_at: -1 })
        .lean()
        .exec(),
      this.jobModel.db?.collection
        ? this.jobModel.db
            .collection('customerprofiles')
            .find({}, { projection: { user_id: 1, total_jobs: 1 } })
            .toArray()
        : Promise.resolve([]),
    ]);

    const userMap = new Map<string, any>();
    for (const u of activeUsers) userMap.set(String((u as any)._id), u);
    const serviceMap = new Map<string, any>();
    for (const s of services) serviceMap.set(String((s as any)._id), s);
    const contractByJobMap = new Map<string, any>();
    for (const c of contracts) contractByJobMap.set(String((c as any).job_id), c);
    const jobMap = new Map<string, any>();
    for (const j of jobs) jobMap.set(String((j as any)._id), j);
    const walletByUserMap = new Map<string, any>();
    for (const w of wallets) walletByUserMap.set(String((w as any).user_id), w);
    const customerProfileMap = new Map<string, any>();
    for (const cp of customerProfiles as any[]) customerProfileMap.set(String(cp.user_id), cp);

    const customerStatsMap = new Map<
      string,
      { total_jobs: number; completed_jobs: number; total_spent: number }
    >();
    const serviceAggMap = new Map<
      string,
      { total_jobs: number; completed_jobs: number; completed_value: number }
    >();

    for (const j of jobs as any[]) {
      const cId = String(j.customer_id || '');
      const c = contractByJobMap.get(String(j._id));
      const amt = Number(c?.total_price ?? j.total_price ?? j.fixed_price ?? 0);
      const isCompleted = j.status === 'completed';
      const isPaid = j.payment_status === 'paid';

      if (cId) {
        const cur = customerStatsMap.get(cId) ?? {
          total_jobs: 0,
          completed_jobs: 0,
          total_spent: 0,
        };
        cur.total_jobs += 1;
        if (isCompleted) cur.completed_jobs += 1;
        if (isCompleted || isPaid) cur.total_spent += amt;
        customerStatsMap.set(cId, cur);
      }

      const sId = String(j.service_id || '');
      if (sId) {
        const sCur = serviceAggMap.get(sId) ?? {
          total_jobs: 0,
          completed_jobs: 0,
          completed_value: 0,
        };
        sCur.total_jobs += 1;
        if (isCompleted) {
          sCur.completed_jobs += 1;
          sCur.completed_value += amt;
        }
        serviceAggMap.set(sId, sCur);
      }
    }

    const helperCancelCountMap = new Map<string, number>();
    for (const j of jobs as any[]) {
      if (j.status === 'cancelled' && j.cancelled_by_role === 'helper' && j.helper_id) {
        const hId = String(j.helper_id);
        helperCancelCountMap.set(hId, (helperCancelCountMap.get(hId) ?? 0) + 1);
      }
    }

    const formattedJobsAll = (jobs as any[]).map(j => {
      const c = contractByJobMap.get(String(j._id));
      const cust = userMap.get(String(j.customer_id));
      const helper = j.helper_id ? userMap.get(String(j.helper_id)) : null;
      const svc = j.service_id ? serviceMap.get(String(j.service_id)) : null;
      return {
        id: String(j._id),
        title: j.title || '',
        customer_name: getDisplayPersonName(cust?.full_name, cust?.phone, 'Khách hàng'),
        customer_phone: String(cust?.phone || ''),
        helper_name: helper
          ? getDisplayPersonName(helper.full_name, helper.phone, 'Thợ')
          : 'Chưa gán',
        service_name: svc?.name || j.custom_service_name || 'Dịch vụ khác',
        address: j.address?.full_address || '',
        total_price: Number(c?.total_price ?? j.total_price ?? j.fixed_price ?? 0),
        platform_fee: Number(c?.platform_fee ?? j.platform_fee ?? 0),
        status: j.status || '',
        payment_status: j.payment_status || 'unpaid',
        requested_tier: j.requested_tier || 'standard',
        created_at: j.created_at ?? null,
      };
    });

    const formattedTxAll = (transactions as any[]).map(tx => {
      const usr = tx.user_id ? userMap.get(String(tx.user_id)) : null;
      const job = tx.job_id ? jobMap.get(String(tx.job_id)) : null;
      const contract = tx.job_id ? contractByJobMap.get(String(tx.job_id)) : null;
      return {
        id: String(tx._id),
        job_id: tx.job_id ? String(tx.job_id) : '',
        user_name: usr ? getDisplayPersonName(usr.full_name, usr.phone, 'Người dùng') : 'Hệ thống',
        user_phone: String(usr?.phone || ''),
        type: tx.type || '',
        description: tx.description || job?.title || '',
        amount: Number(tx.amount ?? 0),
        platform_fee: Number(contract?.platform_fee ?? 0),
        status: tx.status || '',
        created_at: tx.created_at ?? null,
      };
    });

    const scoreCfg = helperScoreConfigFromEnv(key => process.env[key]);
    // Unify active helpers with Dashboard & /helpers (exclude orphaned or deleted users)
    const activeHelpers = (helperProfiles as any[]).filter(hp => userMap.has(String(hp.user_id)));
    const formattedHelpersAll = activeHelpers.map(hp => {
      const usr = userMap.get(String(hp.user_id));
      const wal = walletByUserMap.get(String(hp.user_id));
      const cancels = countAdminHelperCancellations(hp, scoreCfg.windowDays);
      const helperCancels = helperCancelCountMap.get(String(hp.user_id)) ?? 0;
      const completionPct =
        typeof hp.completion_rate === 'number'
          ? hp.completion_rate
          : Number(hp.completed_jobs ?? 0) + helperCancels < 3
            ? 50
            : Math.round(
                (Number(hp.completed_jobs ?? 0) /
                  (Number(hp.completed_jobs ?? 0) + helperCancels)) *
                  100,
              );
      return {
        id: String(hp.user_id),
        full_name: usr?.full_name || '',
        phone: String(usr?.phone || ''),
        status: hp.status || '',
        verification_status: hp.verification_status || '',
        rating: Number(hp.rating ?? 0),
        service_ids: Array.isArray(hp.service_ids) ? hp.service_ids : [],
        cancellations_last_7_days: cancels,
        score: computeAdminHelperScore({
          ...hp,
          helperCancels,
          cancellations_last_7_days: cancels,
        }),
        completed_jobs: Number(hp.completed_jobs ?? 0),
        completion_ratio: completionPct / 100,
        balance: Number(wal?.balance ?? 0),
        created_at: hp.created_at || usr?.created_at || null,
      };
    });

    const formattedUsersAll = (activeUsers as any[]).map(u => {
      const stats = customerStatsMap.get(String(u._id)) ?? {
        total_jobs: 0,
        completed_jobs: 0,
        total_spent: 0,
      };
      const cp = customerProfileMap.get(String(u._id));
      return {
        id: String(u._id),
        full_name: u.full_name || '',
        phone: String(u.phone || ''),
        email: u.email || '',
        roles: u.roles || [],
        roles_label: translateRolesToVi(u.roles),
        status: u.status || '',
        is_verified: u.is_verified ? 'Đã xác minh' : 'Chưa xác minh',
        total_jobs: Number(cp?.total_jobs ?? stats.total_jobs),
        completed_jobs: stats.completed_jobs,
        total_spent: Number(stats.total_spent),
        created_at: u.created_at ?? null,
      };
    });

    const formattedReviewsAll = (reviews as any[]).map(r => {
      const cust = userMap.get(String(r.customer_id));
      const helper = userMap.get(String(r.helper_id));
      return {
        id: String(r._id),
        job_id: String(r.job_id || ''),
        customer_name: cust ? getDisplayPersonName(cust.full_name, cust.phone, 'Khách hàng') : '—',
        helper_name: helper ? getDisplayPersonName(helper.full_name, helper.phone, 'Thợ') : '—',
        rating: Number(r.rating ?? 0),
        comment: r.comment || '',
        tags_label: translateReviewTagsToVi(r.tags),
        helper_reply: r.helper_reply || '',
        appeal_status: r.appeal_status || 'none',
        is_hidden: r.is_hidden ? 'Đã ẩn' : 'Hiển thị',
        created_at: r.created_at ?? null,
      };
    });

    const categoriesCol = this.jobModel.db?.collection
      ? await this.jobModel.db.collection('servicecategories').find({}).toArray()
      : [];
    const categoryMap = new Map<string, string>();
    for (const cat of categoriesCol as any[]) {
      categoryMap.set(String(cat._id), String(cat.name || ''));
    }

    const formattedServicesAll = (services as any[])
      .map(s => {
        const agg = serviceAggMap.get(String(s._id)) ?? {
          total_jobs: 0,
          completed_jobs: 0,
          completed_value: 0,
        };
        const catName =
          categoryMap.get(String(s.category_id || '')) || s.category_name || 'Chưa phân loại';
        const priceVal = Number(
          s.pricing_model === 'fixed'
            ? (s.fixed_price ?? 0)
            : (s.base_price ?? s.price_range_min ?? 0),
        );
        return {
          id: String(s._id),
          name: s.name || '',
          category_name: catName,
          pricing_model_label: s.pricing_model === 'fixed' ? 'Giá cố định' : 'Theo giờ / Báo giá',
          base_price: priceVal,
          platform_fee_ratio: Number(s.platform_fee_percent ?? 15) / 100,
          status_label: s.status === 'active' ? 'Đang hoạt động' : 'Tạm tắt',
          total_jobs: agg.total_jobs,
          completed_jobs: agg.completed_jobs,
          completed_value: agg.completed_value,
        };
      })
      .sort((a, b) => b.completed_jobs - a.completed_jobs);

    // Compute exact full-dataset summary BEFORE applying per-tab row limits
    const monthly = computeMonthlyRevenueRows(formattedTxAll);
    const fullDatasets: AdminExportDatasets = {
      monthlyRevenue: monthly.allMonthsDesc,
      jobs: formattedJobsAll,
      revenueTransactions: formattedTxAll,
      users: formattedUsersAll,
      customers: formattedUsersAll.filter(
        u => Array.isArray(u.roles) && u.roles.includes('customer'),
      ),
      helpers: formattedHelpersAll,
      reviews: formattedReviewsAll,
      services: formattedServicesAll,
    };

    const truncatedTabs: TruncatedTabInfo[] = [];
    const cappedDatasets: AdminExportDatasets = {
      monthlyRevenue: this.capRows('Doanh thu theo tháng', monthly.allMonthsDesc, truncatedTabs),
      jobs: this.capRows('Đơn hàng', formattedJobsAll, truncatedTabs),
      revenueTransactions: this.capRows('Giao dịch', formattedTxAll, truncatedTabs),
      users: this.capRows('Người dùng', formattedUsersAll, truncatedTabs),
      customers: fullDatasets.customers,
      helpers: this.capRows('Thợ', formattedHelpersAll, truncatedTabs),
      reviews: this.capRows('Đánh giá', formattedReviewsAll, truncatedTabs),
      services: this.capRows('Dịch vụ', formattedServicesAll, truncatedTabs),
      truncatedTabs,
    };

    fullDatasets.truncatedTabs = truncatedTabs;
    cappedDatasets.summary = computeExportSummary(fullDatasets);
    return cappedDatasets;
  }

  async exportAllToExcelBuffer(): Promise<Buffer> {
    const datasets = await this.buildExportDatasets();
    return this.buildWorkbookBuffer(datasets);
  }

  async buildWorkbookBuffer(datasets: AdminExportDatasets): Promise<Buffer> {
    const { PassThrough } = await import('stream');
    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    stream.on('data', chunk => chunks.push(chunk as Buffer));
    const bufferPromise = new Promise<Buffer>((resolve, reject) => {
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });

    // Use streaming WorkbookWriter to keep RSS low (<150MB) on Render 512MB instances
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream,
      useStyles: true,
      useSharedStrings: false,
    });
    workbook.creator = 'GreenHouse Admin';
    workbook.created = new Date();
    workbook.calcProperties = { fullCalcOnLoad: true };

    const [overviewMatrix] = buildSheetValuesMatrix(datasets, { overviewOnly: true });
    const summary = computeExportSummary(datasets);
    const exportTimeStr = formatVnTimestamp(summary.exportedAt);
    const syncedLine = `Xuất/Đồng bộ lúc: ${exportTimeStr} (Giờ Việt Nam) · Đơn vị tiền: VNĐ (₫)`;

    const buildSummarySheet = () => {
      const sheet = workbook.addWorksheet('Tổng quan', {
        views: [{ state: 'frozen', ySplit: 3 }],
        pageSetup: {
          paperSize: 9, // A4
          orientation: 'landscape',
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
          printTitlesRow: '1:3',
        },
        headerFooter: {
          oddFooter: `&LGreenHouse · Xuất lúc ${exportTimeStr}&RTrang &P / &N`,
        },
      });

      const widths = computeAdaptiveColumnWidths(
        overviewMatrix.headers,
        overviewMatrix.rows,
        overviewMatrix.columns,
      );
      sheet.columns = widths.map((w, i) => ({
        key: overviewMatrix.columns?.[i]?.key ?? `c${i + 1}`,
        width: w,
      }));

      const titleRow = sheet.addRow(['BÁO CÁO TỔNG QUAN HỆ THỐNG GREENHOUSE']);
      titleRow.font = FONT_TITLE;
      titleRow.height = 28;
      sheet.mergeCells(1, 1, 1, overviewMatrix.headers.length);
      titleRow.commit();

      const syncRow = sheet.addRow([syncedLine]);
      syncRow.font = FONT_SYNC;
      syncRow.height = 20;
      sheet.mergeCells(2, 1, 2, overviewMatrix.headers.length);
      syncRow.commit();

      const headerRow = sheet.addRow(overviewMatrix.headers);
      headerRow.height = 26;
      for (let c = 1; c <= overviewMatrix.headers.length; c++) {
        const cell = headerRow.getCell(c);
        cell.font = FONT_HEADER;
        cell.fill = FILL_HEADER;
        cell.alignment = ALIGN_HEADER;
        cell.border = THIN_BORDER;
      }
      headerRow.commit();

      const rowFormatsMap = new Map(
        (overviewMatrix.summaryMeta?.rowFormats ?? []).map(f => [f.rowIndex, f]),
      );

      const colCount = overviewMatrix.headers.length;
      overviewMatrix.rows.forEach((rawRow, idx) => {
        const sheetRowIdx = idx + 3;
        const fmtMeta = rowFormatsMap.get(sheetRowIdx);
        const cellValues = rawRow.map((val, colIdx0) => {
          if (typeof val === 'string' && val.startsWith('=')) {
            const cached = fmtMeta?.cachedResults?.[colIdx0];
            return cached !== undefined
              ? { formula: val.slice(1), result: cached }
              : { formula: val.slice(1) };
          }
          return val;
        });
        const row = sheet.addRow(cellValues);
        row.height = 22;

        const isSection = fmtMeta?.kind === 'section';
        const isSubheader = fmtMeta?.kind === 'subheader';
        const isTotal = fmtMeta?.kind === 'total';
        const isZebra = !isSection && !isSubheader && !isTotal && idx % 2 === 1;

        for (let colIdx0 = 0; colIdx0 < colCount; colIdx0++) {
          const cell = row.getCell(colIdx0 + 1);
          if (isSection) {
            cell.font = FONT_SECTION;
            cell.fill = FILL_SECTION;
          } else if (isSubheader) {
            cell.font = FONT_SUBHEADER;
            cell.fill = FILL_SUBHEADER;
          } else if (isTotal) {
            cell.font = FONT_TOTAL;
            cell.fill = FILL_TOTAL;
          } else if (isZebra) {
            cell.fill = FILL_ZEBRA;
          }
          cell.border = isTotal ? TOTAL_TOP_BORDER : THIN_BORDER;
          if (fmtMeta?.currencyCols?.includes(colIdx0)) {
            cell.numFmt = CURRENCY_FORMAT;
          } else if (fmtMeta?.percentCols?.includes(colIdx0)) {
            cell.numFmt = PERCENT_FORMAT;
          } else if (fmtMeta?.phoneCols?.includes(colIdx0)) {
            cell.numFmt = '@';
          }
          cell.alignment = colIdx0 === 0 ? ALIGN_WRAP : ALIGN_MIDDLE;
        }
        row.commit();
      });

      sheet.commit();
      return sheet;
    };

    buildSummarySheet();

    const normalizedUsers = datasets.users ?? datasets.customers ?? [];
    const monthly = computeMonthlyRevenueRows(datasets.revenueTransactions ?? []);
    const effectiveSource: Record<string, any[]> = {
      monthlyRevenue:
        datasets.monthlyRevenue && datasets.monthlyRevenue.length > 0
          ? datasets.monthlyRevenue
          : monthly.allMonthsDesc,
      jobs: datasets.jobs ?? [],
      revenueTransactions: datasets.revenueTransactions ?? [],
      users: normalizedUsers,
      helpers: datasets.helpers ?? [],
      reviews: datasets.reviews ?? [],
      services: datasets.services ?? [],
    };

    const addDataSheet = (spec: SheetSpec) => {
      const rawRows = effectiveSource[spec.rowsKey] ?? [];
      const fullColumns: SheetColumnSpec[] = [
        { header: 'STT', key: '__stt', width: 8 },
        ...spec.columns,
      ];
      const totalSet = new Set(spec.totalColKeys ?? []);

      const sheet = workbook.addWorksheet(spec.name, {
        views: [{ state: 'frozen', ySplit: 3, xSplit: 2 }],
        pageSetup: {
          paperSize: 9, // A4
          orientation: 'landscape',
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
          printTitlesRow: '1:3',
        },
        headerFooter: {
          oddFooter: `&LGreenHouse · Xuất lúc ${exportTimeStr}&RTrang &P / &N`,
        },
      });

      const widths = computeAdaptiveColumnWidthsForRawData(fullColumns, rawRows, spec.name);
      sheet.columns = fullColumns.map((c, idx) => ({
        key: c.key,
        width: widths[idx] ?? c.width ?? 16,
      }));

      sheet.autoFilter = {
        from: { row: 3, column: 1 },
        to: { row: 3, column: fullColumns.length },
      };

      const titleRow = sheet.addRow([spec.name]);
      titleRow.font = FONT_TITLE;
      titleRow.height = 28;
      sheet.mergeCells(1, 1, 1, fullColumns.length);
      titleRow.commit();

      const syncRow = sheet.addRow([syncedLine]);
      syncRow.font = FONT_SYNC;
      syncRow.height = 20;
      sheet.mergeCells(2, 1, 2, fullColumns.length);
      syncRow.commit();

      const headerRow = sheet.addRow(fullColumns.map(c => c.header));
      headerRow.height = 26;
      for (let c = 1; c <= fullColumns.length; c++) {
        const cell = headerRow.getCell(c);
        cell.font = FONT_HEADER;
        cell.fill = FILL_HEADER;
        cell.alignment = ALIGN_HEADER;
        cell.border = THIN_BORDER;
      }
      headerRow.commit();

      for (let rowIdx = 0; rowIdx < rawRows.length; rowIdx++) {
        const rawRow = rawRows[rowIdx];
        const sheetRowNum = rowIdx + 4;
        const mappedRow: Record<string, any> = {};
        for (const col of fullColumns) {
          if (col.key === '__stt') {
            mappedRow[col.key] = rowIdx + 1;
          } else if (spec.name === 'Doanh thu theo tháng' && col.key === 'net') {
            mappedRow[col.key] = {
              formula: `C${sheetRowNum}-D${sheetRowNum}-E${sheetRowNum}`,
              result: Number(rawRow.net ?? 0),
            };
          } else if (col.isDate) {
            mappedRow[col.key] = toVnDate(rawRow[col.key]) ?? '';
          } else if (col.statusKind) {
            mappedRow[col.key] = mapStatusToVi(col.statusKind, rawRow[col.key]);
          } else if (col.isPhone) {
            mappedRow[col.key] = String(rawRow[col.key] ?? '').trim();
          } else {
            mappedRow[col.key] = rawRow[col.key] ?? '';
          }
        }

        const addedRow = sheet.addRow(mappedRow);
        addedRow.height = 22;
        const isZebra = rowIdx % 2 === 1;
        for (let colIdx = 0; colIdx < fullColumns.length; colIdx++) {
          const col = fullColumns[colIdx];
          const cell = addedRow.getCell(colIdx + 1);
          cell.border = THIN_BORDER;
          const statusArgb =
            col.statusKind && col.statusKind !== 'tx_type' && col.statusKind !== 'tier'
              ? getStatusFillArgb(String(mappedRow[col.key] ?? ''))
              : null;
          if (statusArgb) {
            cell.fill = getStatusFill(statusArgb);
          } else if (isZebra) {
            cell.fill = FILL_ZEBRA;
          }
          cell.alignment = col.wrapText
            ? ALIGN_WRAP
            : col.key === '__stt'
              ? ALIGN_CENTER
              : ALIGN_MIDDLE;

          if (col.isCurrency) {
            cell.numFmt = CURRENCY_FORMAT;
          } else if (col.isPercent) {
            cell.numFmt = PERCENT_FORMAT;
          } else if (col.isPhone) {
            cell.numFmt = '@';
          } else if (col.isDate && mappedRow[col.key] instanceof Date) {
            cell.numFmt = DATE_FORMAT;
          }
        }
        addedRow.commit();
      }

      if (totalSet.size > 0) {
        const endRowNum = 3 + rawRows.length;
        const totalRowObj: Record<string, any> = {};
        fullColumns.forEach((col, colIdx) => {
          if (colIdx === 0) {
            totalRowObj[col.key] = 'TỔNG CỘNG';
          } else if (totalSet.has(col.key)) {
            if (rawRows.length === 0) {
              totalRowObj[col.key] = 0;
            } else {
              const letter = columnIndexToLetter(colIdx + 1);
              const colSum = rawRows.reduce((acc, r) => acc + Number(r[col.key] ?? 0), 0);
              totalRowObj[col.key] = {
                formula: `SUM(${letter}4:${letter}${endRowNum})`,
                result: colSum,
              };
            }
          } else {
            totalRowObj[col.key] = '';
          }
        });
        const totalRow = sheet.addRow(totalRowObj);
        totalRow.height = 24;
        for (let colIdx = 0; colIdx < fullColumns.length; colIdx++) {
          const col = fullColumns[colIdx];
          const cell = totalRow.getCell(colIdx + 1);
          cell.font = FONT_TOTAL;
          cell.fill = FILL_TOTAL;
          cell.border = TOTAL_TOP_BORDER;
          if (totalSet.has(col.key) && col.isCurrency) {
            cell.numFmt = CURRENCY_FORMAT;
          } else if (totalSet.has(col.key)) {
            cell.numFmt = '#,##0';
          }
        }
        totalRow.commit();
      }

      sheet.commit();
      return sheet;
    };

    DATA_SHEET_SPECS.forEach(spec => {
      addDataSheet(spec);
    });

    await workbook.commit();
    return bufferPromise;
  }
}
