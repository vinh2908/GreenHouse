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
import { UserRole } from '@homemate/types';
import {
  computeHelperScore,
  countCancellationsInWindow,
  helperScoreConfigFromEnv,
  helperScoreInputFromProfile,
} from '../helpers/utils/helper-score';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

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
  | 'dispute'
  | 'sos'
  | 'kyc'
  | 'helper_status'
  | 'user_status'
  | 'monthly_contract'
  | 'claim'
  | 'appeal'
  | 'tx_type';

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
    pending: 'Chờ thanh toán',
    completed: 'Hoàn thành',
    failed: 'Thất bại',
    success: 'Thành công',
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
  kyc: {
    approved: 'Đã duyệt',
    pending: 'Chờ duyệt',
    rejected: 'Từ chối',
    unverified: 'Chưa xác minh',
  },
  helper_status: {
    online: 'Đang trực tuyến',
    offline: 'Ngoại tuyến',
    busy: 'Đang bận',
  },
  user_status: {
    active: 'Hoạt động',
    inactive: 'Ngừng hoạt động',
    suspended: 'Tạm khóa',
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
  appeal: {
    none: 'Không có',
    pending: 'Chờ xử lý',
    approved: 'Chấp nhận',
    rejected: 'Từ chối',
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
};

export function mapStatusToVi(kind: StatusKind, raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const str = String(raw).trim();
  if (!str) return '';
  return STATUS_MAPS[kind]?.[str] ?? str;
}

export interface SheetColumnSpec {
  header: string;
  key: string;
  width?: number;
  isCurrency?: boolean;
  isDate?: boolean;
  wrapText?: boolean;
  statusKind?: StatusKind;
}

export interface AdminExportSummary {
  totalJobs: number;
  completedJobs: number;
  openJobs: number;
  disputedJobs: number;
  cancelledJobs: number;
  totalRevenue: number;
  totalPlatformFee: number;
  totalHelperReceives: number;
  totalCustomers: number;
  totalHelpers: number;
  approvedHelpers: number;
  pendingKycHelpers: number;
  avgRating: number;
  sosOpenCount: number;
  sosResolvedCount: number;
  openDisputesCount: number;
  activeVouchersCount: number;
  activeMonthlyContractsCount: number;
  top5Helpers: Array<{ rank: number; name: string; completed_jobs: number; score: number }>;
  revenueLast6Months: Array<{ month: string; total: number }>;
  exportedAt: Date;
}

export interface AdminExportDatasets {
  jobs: any[];
  revenueTransactions: any[];
  helpers: any[];
  customers: any[];
  disputes: any[];
  monthlyContracts: any[];
  vouchers: any[];
  claims: any[];
  sosRequests: any[];
  reviews: any[];
  summary?: AdminExportSummary;
}

export interface SheetSpec {
  name: string;
  rowsKey: keyof Omit<AdminExportDatasets, 'summary'>;
  totalColKeys?: string[];
  columns: SheetColumnSpec[];
}

export interface SummaryChartRange {
  startRow: number;
  endRow: number;
}

export interface SummarySheetMeta {
  statusRange: SummaryChartRange;
  top5HelpersRange: SummaryChartRange | null;
  revenue6MonthsRange: SummaryChartRange | null;
  sectionRows: number[];
  currencyRows: number[];
  revenueLast6Months?: Array<{ month: string; total: number }>;
}

export interface SheetValuesMatrix {
  sheetName: string;
  headers: string[];
  rows: (string | number)[][];
  columns?: SheetColumnSpec[];
  hasTotalRow?: boolean;
  summaryMeta?: SummarySheetMeta;
}

export const EXCEL_SHEET_NAMES = [
  'Tổng kết',
  'Đơn hàng',
  'Doanh thu',
  'Thợ',
  'Khách hàng',
  'Khiếu nại',
  'Hợp đồng tháng',
  'Voucher',
  'Yêu cầu bồi thường',
  'SOS Backup',
  'Đánh giá',
] as const;

export const DATA_SHEET_SPECS: SheetSpec[] = [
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
      { header: 'Giá trị đơn (VNĐ)', key: 'total_price', width: 20, isCurrency: true },
      { header: 'Phí sàn (VNĐ)', key: 'platform_fee', width: 18, isCurrency: true },
      { header: 'Trạng thái', key: 'status', width: 20, statusKind: 'job' },
      { header: 'Thanh toán', key: 'payment_status', width: 20, statusKind: 'payment' },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Doanh thu',
    rowsKey: 'revenueTransactions',
    totalColKeys: ['amount', 'platform_fee'],
    columns: [
      { header: 'Mã giao dịch', key: 'id', width: 26 },
      { header: 'Người dùng', key: 'user_name', width: 24 },
      { header: 'Loại giao dịch', key: 'type', width: 20, statusKind: 'tx_type' },
      { header: 'Mô tả', key: 'description', width: 34, wrapText: true },
      { header: 'Số tiền (VNĐ)', key: 'amount', width: 20, isCurrency: true },
      { header: 'Phí sàn (VNĐ)', key: 'platform_fee', width: 18, isCurrency: true },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'payment' },
      { header: 'Thời gian', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Thợ',
    rowsKey: 'helpers',
    totalColKeys: ['balance'],
    columns: [
      { header: 'Mã thợ', key: 'id', width: 26 },
      { header: 'Họ tên', key: 'full_name', width: 24 },
      { header: 'Số điện thoại', key: 'phone', width: 16 },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'helper_status' },
      { header: 'Xác minh e-KYC', key: 'verification_status', width: 18, statusKind: 'kyc' },
      { header: 'Điểm đánh giá', key: 'rating', width: 15 },
      { header: 'Điểm thợ', key: 'score', width: 14 },
      { header: 'Số đơn hoàn thành', key: 'completed_jobs', width: 18 },
      { header: 'Số dư ví (VNĐ)', key: 'balance', width: 20, isCurrency: true },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Khách hàng',
    rowsKey: 'customers',
    totalColKeys: ['total_spent'],
    columns: [
      { header: 'Mã khách', key: 'id', width: 26 },
      { header: 'Họ tên', key: 'full_name', width: 24 },
      { header: 'Số điện thoại', key: 'phone', width: 16 },
      { header: 'Email', key: 'email', width: 28 },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'user_status' },
      { header: 'Xác minh', key: 'is_verified', width: 16 },
      { header: 'Tổng đơn đã đặt', key: 'total_jobs', width: 16 },
      { header: 'Tổng chi tiêu (VNĐ)', key: 'total_spent', width: 20, isCurrency: true },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Khiếu nại',
    rowsKey: 'disputes',
    totalColKeys: ['amount'],
    columns: [
      { header: 'Mã khiếu nại', key: 'id', width: 26 },
      { header: 'Mã đơn', key: 'job_id', width: 26 },
      { header: 'Tiêu đề đơn', key: 'job_title', width: 32, wrapText: true },
      { header: 'Khách hàng', key: 'customer_name', width: 24 },
      { header: 'Thợ', key: 'helper_name', width: 24 },
      { header: 'Lý do', key: 'reason', width: 32, wrapText: true },
      { header: 'Số tiền (VNĐ)', key: 'amount', width: 18, isCurrency: true },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'dispute' },
      { header: 'Phán quyết', key: 'resolution_action', width: 20 },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Hợp đồng tháng',
    rowsKey: 'monthlyContracts',
    totalColKeys: ['monthly_salary'],
    columns: [
      { header: 'Mã hợp đồng', key: 'id', width: 26 },
      { header: 'Tiêu đề', key: 'title', width: 30, wrapText: true },
      { header: 'Khách hàng', key: 'customer_name', width: 24 },
      { header: 'Thợ phụ trách', key: 'helper_name', width: 24 },
      { header: 'Lương tháng (VNĐ)', key: 'monthly_salary', width: 20, isCurrency: true },
      { header: 'Phí sàn (%)', key: 'platform_fee_percent', width: 14 },
      { header: 'Khung giờ', key: 'schedule', width: 18 },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'monthly_contract' },
      { header: 'Ngày bắt đầu', key: 'start_date', width: 20, isDate: true },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Voucher',
    rowsKey: 'vouchers',
    columns: [
      { header: 'Mã voucher', key: 'code', width: 18 },
      { header: 'Mô tả', key: 'description', width: 30, wrapText: true },
      { header: 'Loại ưu đãi', key: 'discount_type', width: 22 },
      { header: 'Giá trị giảm', key: 'discount_value', width: 16, isCurrency: true },
      { header: 'Đơn tối thiểu (VNĐ)', key: 'min_order_amount', width: 20, isCurrency: true },
      { header: 'Đã dùng', key: 'used_count', width: 12 },
      { header: 'Giới hạn lượt', key: 'total_usage_limit', width: 16 },
      { header: 'Hiệu lực từ', key: 'valid_from', width: 20, isDate: true },
      { header: 'Hết hạn', key: 'valid_to', width: 20, isDate: true },
      { header: 'Trạng thái', key: 'is_active', width: 18 },
      { header: 'Ngày tạo', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'Yêu cầu bồi thường',
    rowsKey: 'claims',
    totalColKeys: ['requested_amount', 'approved_amount'],
    columns: [
      { header: 'Mã yêu cầu', key: 'id', width: 26 },
      { header: 'Mã đơn gốc', key: 'job_id', width: 26 },
      { header: 'Tiêu đề đơn', key: 'job_title', width: 30, wrapText: true },
      { header: 'Khách hàng', key: 'customer_name', width: 24 },
      { header: 'Mô tả', key: 'description', width: 34, wrapText: true },
      { header: 'Số tiền yêu cầu (VNĐ)', key: 'requested_amount', width: 22, isCurrency: true },
      { header: 'Số tiền duyệt (VNĐ)', key: 'approved_amount', width: 22, isCurrency: true },
      { header: 'Trạng thái', key: 'status', width: 18, statusKind: 'claim' },
      { header: 'Ngày gửi', key: 'created_at', width: 20, isDate: true },
    ],
  },
  {
    name: 'SOS Backup',
    rowsKey: 'sosRequests',
    columns: [
      { header: 'Mã SOS', key: 'id', width: 26 },
      { header: 'Mã đơn', key: 'job_id', width: 26 },
      { header: 'Tiêu đề đơn', key: 'job_title', width: 30, wrapText: true },
      { header: 'Khách hàng', key: 'customer_name', width: 24 },
      { header: 'Thợ gốc', key: 'original_helper', width: 24 },
      { header: 'Thợ thay thế', key: 'replacement_helper', width: 24 },
      { header: 'Lý do SOS', key: 'reason', width: 24, wrapText: true },
      { header: 'Trạng thái', key: 'status', width: 22, statusKind: 'sos' },
      { header: 'Cần chú ý', key: 'admin_attention', width: 14 },
      { header: 'Thời gian tạo', key: 'created_at', width: 20, isDate: true },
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
      { header: 'Phản hồi thợ', key: 'helper_reply', width: 32, wrapText: true },
      { header: 'Kháng nghị', key: 'appeal_status', width: 16, statusKind: 'appeal' },
      { header: 'Hiển thị', key: 'is_hidden', width: 14 },
      { header: 'Ngày đánh giá', key: 'created_at', width: 20, isDate: true },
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
  // Cột A (1) là STT nên các cột dữ liệu bắt đầu từ B (2)
  return columnIndexToLetter(idx + 2);
}

function getLast6MonthsKeys(now = new Date()): string[] {
  const vnNow = new Date(now.getTime() + VN_OFFSET_MS);
  const res: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth() - i, 1));
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = d.getUTCFullYear();
    res.push(`${mm}/${yyyy}`);
  }
  return res;
}

function countAdminHelperCancellations(
  hp: any,
  windowDays: number,
): number {
  if (Array.isArray(hp?.cancellation_timestamps)) {
    return countCancellationsInWindow(
      hp.cancellation_timestamps,
      new Date(),
      windowDays,
    );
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

function getStatusFillArgb(viStatus: string): string | null {
  if (!viStatus) return null;
  if (
    viStatus === 'Hoàn thành' ||
    viStatus === 'Đã thanh toán' ||
    viStatus === 'Thành công' ||
    viStatus === 'Đã duyệt' ||
    viStatus === 'Đang kích hoạt' ||
    viStatus === 'Đang hoạt động' ||
    viStatus === 'Hoạt động'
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
    viStatus === 'Tạm khóa'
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

export function computeExportSummary(datasets: AdminExportDatasets): AdminExportSummary {
  if (datasets.summary) return datasets.summary;

  const jobs = datasets.jobs ?? [];
  const txs = datasets.revenueTransactions ?? [];
  const helpers = datasets.helpers ?? [];
  const customers = datasets.customers ?? [];
  const disputes = datasets.disputes ?? [];
  const monthlyContracts = datasets.monthlyContracts ?? [];
  const vouchers = datasets.vouchers ?? [];
  const sosRequests = datasets.sosRequests ?? [];
  const reviews = datasets.reviews ?? [];

  let completedJobs = 0;
  let openJobs = 0;
  let disputedJobs = 0;
  let cancelledJobs = 0;

  for (const j of jobs) {
    const st = String(j.status || '');
    if (st === 'completed' || st === 'Hoàn thành') completedJobs += 1;
    else if (st === 'open' || st === 'receiving_quotes' || st === 'Mở' || st === 'Đang nhận thợ') {
      openJobs += 1;
    } else if (st === 'disputed' || st === 'Tranh chấp') {
      disputedJobs += 1;
    } else if (st === 'cancelled' || st === 'Đã hủy') {
      cancelledJobs += 1;
    }
  }

  let totalRevenue = 0;
  let totalPlatformFee = 0;
  const monthRevMap = new Map<string, number>();
  for (const tx of txs) {
    const st = String(tx.status || '');
    const paySt = String(tx.payment_status || '');
    const isPaidOrDone =
      st === 'completed' ||
      st === 'paid' ||
      st === 'success' ||
      st === 'Hoàn thành' ||
      st === 'Đã thanh toán' ||
      st === 'Thành công' ||
      paySt === 'paid' ||
      paySt === 'success' ||
      paySt === 'Đã thanh toán' ||
      paySt === 'Thành công';
    if (!isPaidOrDone) continue;

    const amt = Number(tx.amount ?? 0);
    const fee = Number(tx.platform_fee ?? 0);
    totalRevenue += amt;
    totalPlatformFee += fee;

    const vnDate = toVnDate(tx.created_at);
    if (vnDate) {
      const key = `${String(vnDate.getUTCMonth() + 1).padStart(2, '0')}/${vnDate.getUTCFullYear()}`;
      monthRevMap.set(key, (monthRevMap.get(key) ?? 0) + amt);
    }
  }
  const totalHelperReceives = totalRevenue - totalPlatformFee;

  let approvedHelpers = 0;
  let pendingKycHelpers = 0;
  for (const h of helpers) {
    const kyc = String(h.verification_status || '');
    if (kyc === 'approved' || kyc === 'Đã duyệt') approvedHelpers += 1;
    else if (kyc === 'pending' || kyc === 'Chờ duyệt') pendingKycHelpers += 1;
  }

  const ratings = reviews.map(r => Number(r.rating ?? 0)).filter(r => r > 0);
  const avgRating =
    ratings.length > 0
      ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100
      : 0;

  let sosOpenCount = 0;
  let sosResolvedCount = 0;
  for (const s of sosRequests) {
    const st = String(s.status || '');
    if (
      st === 'awaiting_customer' ||
      st === 'pending' ||
      st === 'Chờ khách quyết định' ||
      st === 'Đang tìm thợ thay'
    ) {
      sosOpenCount += 1;
    } else {
      sosResolvedCount += 1;
    }
  }

  const openDisputesCount = disputes.filter(d => {
    const st = String(d.status || '');
    return st === 'open' || st === 'under_review' || st === 'Đang mở' || st === 'Đang xem xét';
  }).length;

  const activeVouchersCount = vouchers.filter(
    v => v.is_active === 'Đang kích hoạt' || v.is_active === true,
  ).length;

  const activeMonthlyContractsCount = monthlyContracts.filter(mc => {
    const st = String(mc.status || '');
    return st === 'active' || st === 'Đang hoạt động';
  }).length;

  const top5Helpers = [...helpers]
    .sort((a, b) => Number(b.completed_jobs ?? 0) - Number(a.completed_jobs ?? 0))
    .slice(0, 5)
    .map((h, idx) => {
      const rawName = String(h.full_name ?? '').trim();
      const rawPhone = String(h.phone ?? '').trim();
      const isRawObjectId = /^[a-f0-9]{24}$/i.test(rawName);
      return {
        rank: idx + 1,
        name: (!isRawObjectId && rawName) || rawPhone || 'Thợ chưa đặt tên',
        completed_jobs: Number(h.completed_jobs ?? 0),
        score: computeAdminHelperScore(h),
      };
    });

  const monthKeys = getLast6MonthsKeys();
  const revenueLast6Months = monthKeys.map(month => ({
    month,
    total: monthRevMap.get(month) ?? 0,
  }));

  return {
    totalJobs: jobs.length,
    completedJobs,
    openJobs,
    disputedJobs,
    cancelledJobs,
    totalRevenue,
    totalPlatformFee,
    totalHelperReceives,
    totalCustomers: customers.length,
    totalHelpers: helpers.length,
    approvedHelpers,
    pendingKycHelpers,
    avgRating,
    sosOpenCount,
    sosResolvedCount,
    openDisputesCount,
    activeVouchersCount,
    activeMonthlyContractsCount,
    top5Helpers,
    revenueLast6Months,
    exportedAt: new Date(),
  };
}

interface SummaryRowEntry {
  label: string;
  value: string | number;
  formula?: string;
  isSection?: boolean;
  isCurrency?: boolean;
}

function buildSummaryEntries(
  summary: AdminExportSummary,
  datasets?: AdminExportDatasets,
): {
  entries: SummaryRowEntry[];
  meta: SummarySheetMeta;
} {
  const endRow = (arr?: any[]) => Math.max(4, 3 + (arr?.length ?? 0));
  const endJobs = endRow(datasets?.jobs);
  const endRev = endRow(datasets?.revenueTransactions);
  const endHelpers = endRow(datasets?.helpers);
  const endCustomers = endRow(datasets?.customers);
  const endDisputes = endRow(datasets?.disputes);
  const endMonthly = endRow(datasets?.monthlyContracts);
  const endVouchers = endRow(datasets?.vouchers);
  const endSos = endRow(datasets?.sosRequests);
  const endReviews = endRow(datasets?.reviews);

  const jobStatusCol = getSheetColLetter('Đơn hàng', 'status');
  const revAmtCol = getSheetColLetter('Doanh thu', 'amount');
  const revFeeCol = getSheetColLetter('Doanh thu', 'platform_fee');
  const revDateCol = getSheetColLetter('Doanh thu', 'created_at');
  const helperKycCol = getSheetColLetter('Thợ', 'verification_status');
  const helperJobsCol = getSheetColLetter('Thợ', 'completed_jobs');
  const reviewRatingCol = getSheetColLetter('Đánh giá', 'rating');
  const sosStatusCol = getSheetColLetter('SOS Backup', 'status');
  const disputeStatusCol = getSheetColLetter('Khiếu nại', 'status');
  const voucherActiveCol = getSheetColLetter('Voucher', 'is_active');
  const mcStatusCol = getSheetColLetter('Hợp đồng tháng', 'status');

  // Tính tổng thô trên sheet Doanh thu (cùng định nghĩa với =SUM ở Doanh thu TỔNG CỘNG)
  const rawTxs = datasets?.revenueTransactions ?? [];
  let rawRevTotal = 0;
  let rawFeeTotal = 0;
  const rawMonthRevMap = new Map<string, number>();
  for (const tx of rawTxs) {
    const amt = Number(tx.amount ?? 0);
    const fee = Number(tx.platform_fee ?? 0);
    rawRevTotal += amt;
    rawFeeTotal += fee;
    const vnDate = toVnDate(tx.created_at);
    if (vnDate) {
      const key = `${String(vnDate.getUTCMonth() + 1).padStart(2, '0')}/${vnDate.getUTCFullYear()}`;
      rawMonthRevMap.set(key, (rawMonthRevMap.get(key) ?? 0) + amt);
    }
  }
  const hasDatasets = Boolean(datasets);
  const cachedRevTotal = hasDatasets && !datasets?.summary ? rawRevTotal : summary.totalRevenue;
  const cachedFeeTotal = hasDatasets && !datasets?.summary ? rawFeeTotal : summary.totalPlatformFee;
  const cachedHelperReceives =
    hasDatasets && !datasets?.summary ? rawRevTotal - rawFeeTotal : summary.totalHelperReceives;

  const entries: SummaryRowEntry[] = [
    { label: 'THỐNG KÊ ĐƠN HÀNG', value: '', isSection: true },
    {
      label: 'Tổng số đơn',
      value: summary.totalJobs,
      formula: `COUNT('Đơn hàng'!A4:A${endJobs})`,
    },
    {
      label: 'Đơn hoàn thành',
      value: summary.completedJobs,
      formula: `COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Hoàn thành")`,
    },
    {
      label: 'Đơn đang mở',
      value: summary.openJobs,
      formula: `COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Mở")+COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Đang nhận thợ")`,
    },
    {
      label: 'Đơn tranh chấp',
      value: summary.disputedJobs,
      formula: `COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Tranh chấp")`,
    },
    {
      label: 'Đơn đã hủy',
      value: summary.cancelledJobs,
      formula: `COUNTIF('Đơn hàng'!${jobStatusCol}4:${jobStatusCol}${endJobs},"Đã hủy")`,
    },
    { label: 'DOANH THU & TÀI CHÍNH', value: '', isSection: true },
    {
      label: 'Tổng doanh thu (VNĐ)',
      value: cachedRevTotal,
      formula: `SUM('Doanh thu'!${revAmtCol}4:${revAmtCol}${endRev})`,
      isCurrency: true,
    },
    {
      label: 'Tổng phí sàn (VNĐ)',
      value: cachedFeeTotal,
      formula: `SUM('Doanh thu'!${revFeeCol}4:${revFeeCol}${endRev})`,
      isCurrency: true,
    },
    {
      label: 'Tổng tiền thợ nhận (VNĐ)',
      value: cachedHelperReceives,
      formula: `SUM('Doanh thu'!${revAmtCol}4:${revAmtCol}${endRev})-SUM('Doanh thu'!${revFeeCol}4:${revFeeCol}${endRev})`,
      isCurrency: true,
    },
    { label: 'NGƯỜI DÙNG & VẬN HÀNH', value: '', isSection: true },
    {
      label: 'Tổng khách hàng',
      value: summary.totalCustomers,
      formula: `COUNT('Khách hàng'!A4:A${endCustomers})`,
    },
    {
      label: 'Tổng thợ',
      value: summary.totalHelpers,
      formula: `COUNT('Thợ'!A4:A${endHelpers})`,
    },
    {
      label: 'Thợ đã duyệt',
      value: summary.approvedHelpers,
      formula: `COUNTIF('Thợ'!${helperKycCol}4:${helperKycCol}${endHelpers},"Đã duyệt")`,
    },
    {
      label: 'Thợ chờ e-KYC',
      value: summary.pendingKycHelpers,
      formula: `COUNTIF('Thợ'!${helperKycCol}4:${helperKycCol}${endHelpers},"Chờ duyệt")`,
    },
    {
      label: 'Điểm đánh giá trung bình',
      value: summary.avgRating,
      formula: `IFERROR(ROUND(AVERAGEIF('Đánh giá'!${reviewRatingCol}4:${reviewRatingCol}${endReviews},">0"),2),0)`,
    },
    {
      label: 'Số SOS (đang mở / đã xử lý)',
      value: `${summary.sosOpenCount} / ${summary.sosResolvedCount}`,
      formula: `(COUNTIF('SOS Backup'!${sosStatusCol}4:${sosStatusCol}${endSos},"Chờ khách quyết định")+COUNTIF('SOS Backup'!${sosStatusCol}4:${sosStatusCol}${endSos},"Đang tìm thợ thay"))&" / "&(COUNT('SOS Backup'!A4:A${endSos})-COUNTIF('SOS Backup'!${sosStatusCol}4:${sosStatusCol}${endSos},"Chờ khách quyết định")-COUNTIF('SOS Backup'!${sosStatusCol}4:${sosStatusCol}${endSos},"Đang tìm thợ thay"))`,
    },
    {
      label: 'Số khiếu nại đang mở',
      value: summary.openDisputesCount,
      formula: `COUNTIF('Khiếu nại'!${disputeStatusCol}4:${disputeStatusCol}${endDisputes},"Đang mở")+COUNTIF('Khiếu nại'!${disputeStatusCol}4:${disputeStatusCol}${endDisputes},"Đang xem xét")`,
    },
    {
      label: 'Số voucher đang kích hoạt',
      value: summary.activeVouchersCount,
      formula: `COUNTIF('Voucher'!${voucherActiveCol}4:${voucherActiveCol}${endVouchers},"Đang kích hoạt")`,
    },
    {
      label: 'Số hợp đồng tháng đang hoạt động',
      value: summary.activeMonthlyContractsCount,
      formula: `COUNTIF('Hợp đồng tháng'!${mcStatusCol}4:${mcStatusCol}${endMonthly},"Đang hoạt động")`,
    },
    { label: 'TOP 5 THỢ THEO SỐ ĐƠN HOÀN THÀNH', value: '', isSection: true },
  ];

  // Banner sits in rows 0-1, header sits at row index 2, so entries[idx] sits at row index (idx + 3).
  const statusRange: SummaryChartRange = { startRow: 5, endRow: 9 };

  let top5HelpersRange: SummaryChartRange | null = null;
  if (summary.top5Helpers.length === 0) {
    entries.push({
      label: 'Chưa có dữ liệu thợ',
      value: 0,
      formula: "COUNT('Thợ'!A4:A4)",
    });
  } else {
    const rankedHelperRows = (datasets?.helpers ?? [])
      .map((h, idx) => ({ h, idx }))
      .sort((a, b) => Number(b.h.completed_jobs ?? 0) - Number(a.h.completed_jobs ?? 0))
      .slice(0, 5);
    const startRow = entries.length + 3;
    summary.top5Helpers.forEach((h, i) => {
      const matched = rankedHelperRows[i];
      const formula = matched
        ? `'Thợ'!${helperJobsCol}${4 + matched.idx}`
        : `LARGE('Thợ'!${helperJobsCol}4:${helperJobsCol}${endHelpers},${h.rank})`;
      entries.push({
        label: `Hạng ${h.rank} — ${h.name} (${h.score} điểm, ${h.completed_jobs} đơn)`,
        value: h.completed_jobs,
        formula,
      });
    });
    top5HelpersRange = { startRow, endRow: entries.length + 3 };
  }

  entries.push({ label: 'DOANH THU 6 THÁNG GẦN NHẤT', value: '', isSection: true });
  const revStart = entries.length + 3;
  for (const m of summary.revenueLast6Months) {
    const [mmStr, yyyyStr] = String(m.month).split('/');
    const mm = Number(mmStr);
    const yyyy = Number(yyyyStr);
    const nextMm = mm === 12 ? 1 : mm + 1;
    const nextYyyy = mm === 12 ? yyyy + 1 : yyyy;
    const monthFormula =
      Number.isFinite(mm) && Number.isFinite(yyyy) && mm >= 1 && mm <= 12
        ? `SUMIFS('Doanh thu'!${revAmtCol}4:${revAmtCol}${endRev},'Doanh thu'!${revDateCol}4:${revDateCol}${endRev},">="&DATE(${yyyy},${mm},1),'Doanh thu'!${revDateCol}4:${revDateCol}${endRev},"<"&DATE(${nextYyyy},${nextMm},1))`
        : `SUM('Doanh thu'!${revAmtCol}4:${revAmtCol}${endRev})`;
    const monthVal =
      hasDatasets && !datasets?.summary ? (rawMonthRevMap.get(m.month) ?? 0) : m.total;
    entries.push({
      label: m.month,
      value: monthVal,
      formula: monthFormula,
      isCurrency: true,
    });
  }
  const revenue6MonthsRange: SummaryChartRange | null =
    summary.revenueLast6Months.length > 0 ? { startRow: revStart, endRow: entries.length + 3 } : null;

  const sectionRows: number[] = [];
  const currencyRows: number[] = [];
  entries.forEach((e, idx) => {
    const rowIdx = idx + 3;
    if (e.isSection) sectionRows.push(rowIdx);
    if (e.isCurrency) currencyRows.push(rowIdx);
  });

  return {
    entries,
    meta: {
      statusRange,
      top5HelpersRange,
      revenue6MonthsRange,
      sectionRows,
      currencyRows,
      revenueLast6Months: summary.revenueLast6Months,
    },
  };
}

export function buildSheetValuesMatrix(datasets: AdminExportDatasets): SheetValuesMatrix[] {
  const summary = computeExportSummary(datasets);
  const { entries: summaryEntries, meta: summaryMeta } = buildSummaryEntries(summary, datasets);
  const matrices: SheetValuesMatrix[] = [
    {
      sheetName: 'Tổng kết',
      headers: ['Chỉ số', 'Giá trị'],
      rows: summaryEntries.map(e => [e.label, e.formula ? `=${e.formula}` : e.value]),
      columns: [
        { header: 'Chỉ số', key: 'label', width: 52, wrapText: true },
        { header: 'Giá trị', key: 'value', width: 24 },
      ],
      summaryMeta,
    },
  ];

  for (const spec of DATA_SHEET_SPECS) {
    const rawRows = datasets[spec.rowsKey] ?? [];
    const fullColumns: SheetColumnSpec[] = [
      { header: 'STT', key: '__stt', width: 8 },
      ...spec.columns,
    ];
    const headers = fullColumns.map(c => c.header);
    const totalSet = new Set(spec.totalColKeys ?? []);

    const rows: (string | number)[][] = rawRows.map(
      (rowData: Record<string, any>, rowIdx: number) =>
        fullColumns.map(col => {
          if (col.key === '__stt') return rowIdx + 1;
          const val = rowData[col.key];
          if (col.isDate) return formatVnIsoForSheets(val);
          if (col.statusKind) return mapStatusToVi(col.statusKind, val);
          return val ?? '';
        }),
    );

    const hasTotalRow = totalSet.size > 0;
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
      rows.push(totalRow);
    }

    matrices.push({
      sheetName: spec.name,
      headers,
      rows,
      columns: fullColumns,
      hasTotalRow,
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
  left: { style: 'thin', color: { argb: 'FFD9DEE3' } },
  bottom: { style: 'thin', color: { argb: 'FFD9DEE3' } },
  right: { style: 'thin', color: { argb: 'FFD9DEE3' } },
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

  private getCollection(name: string) {
    return this.jobModel.db?.collection ? this.jobModel.db.collection(name) : null;
  }

  private async safeFindCollection(name: string): Promise<any[]> {
    const col = this.getCollection(name);
    if (!col) return [];
    return col.find({}).sort({ created_at: -1 }).toArray();
  }

  async buildExportDatasets(): Promise<AdminExportDatasets> {
    const [
      jobs,
      contracts,
      transactions,
      wallets,
      helperProfiles,
      users,
      services,
      sosRequests,
      reviews,
      disputes,
      monthlyContracts,
      vouchers,
      claims,
      customerProfiles,
    ] = await Promise.all([
      this.jobModel.find({}).sort({ created_at: -1 }).lean().exec(),
      this.contractModel.find({}).lean().exec(),
      this.transactionModel.find({}).sort({ created_at: -1 }).lean().exec(),
      this.walletModel.find({}).lean().exec(),
      this.helperModel.find({}).sort({ created_at: -1 }).lean().exec(),
      this.userModel.find({}).sort({ created_at: -1 }).lean().exec(),
      this.serviceModel.find({}).lean().exec(),
      this.sosModel.find({}).sort({ created_at: -1 }).lean().exec(),
      this.reviewModel.find({}).sort({ created_at: -1 }).lean().exec(),
      this.safeFindCollection('disputecases'),
      this.safeFindCollection('monthlycontracts'),
      this.safeFindCollection('vouchers'),
      this.safeFindCollection('insuranceclaims'),
      this.safeFindCollection('customerprofiles'),
    ]);

    const userMap = new Map<string, any>();
    for (const u of users) userMap.set(String((u as any)._id), u);
    const serviceMap = new Map<string, any>();
    for (const s of services) serviceMap.set(String((s as any)._id), s);
    const contractByJobMap = new Map<string, any>();
    for (const c of contracts) contractByJobMap.set(String((c as any).job_id), c);
    const jobMap = new Map<string, any>();
    for (const j of jobs) jobMap.set(String((j as any)._id), j);
    const walletByUserMap = new Map<string, any>();
    for (const w of wallets) walletByUserMap.set(String((w as any).user_id), w);
    const customerProfileMap = new Map<string, any>();
    for (const cp of customerProfiles) customerProfileMap.set(String(cp.user_id), cp);

    const customerSpendMap = new Map<string, { count: number; total: number }>();
    for (const j of jobs) {
      const cId = String((j as any).customer_id || '');
      if (!cId) continue;
      const cur = customerSpendMap.get(cId) ?? { count: 0, total: 0 };
      cur.count += 1;
      const c = contractByJobMap.get(String((j as any)._id));
      const amt = Number(c?.total_price ?? (j as any).total_price ?? 0);
      if ((j as any).status === 'completed' || (j as any).payment_status === 'paid') {
        cur.total += amt;
      }
      customerSpendMap.set(cId, cur);
    }

    const formattedJobs = jobs.map((j: any) => {
      const c = contractByJobMap.get(String(j._id));
      const cust = userMap.get(String(j.customer_id));
      const helper = j.helper_id ? userMap.get(String(j.helper_id)) : null;
      const svc = j.service_id ? serviceMap.get(String(j.service_id)) : null;
      return {
        id: String(j._id),
        title: j.title || '',
        customer_name: cust?.full_name || String(j.customer_id || ''),
        helper_name: helper?.full_name || (j.helper_id ? String(j.helper_id) : 'Chưa gán'),
        service_name: svc?.name || j.custom_service_name || '',
        address: j.address?.full_address || '',
        total_price: Number(c?.total_price ?? j.total_price ?? j.fixed_price ?? 0),
        platform_fee: Number(c?.platform_fee ?? j.platform_fee ?? 0),
        status: j.status || '',
        payment_status: j.payment_status || 'unpaid',
        created_at: j.created_at ?? null,
      };
    });

    const formattedRevenue = transactions.map((tx: any) => {
      const usr = tx.user_id ? userMap.get(String(tx.user_id)) : null;
      const job = tx.job_id ? jobMap.get(String(tx.job_id)) : null;
      const contract = tx.job_id ? contractByJobMap.get(String(tx.job_id)) : null;
      return {
        id: String(tx._id),
        user_name: usr?.full_name || String(tx.user_id || ''),
        type: tx.type || '',
        description: tx.description || job?.title || '',
        amount: Number(tx.amount ?? 0),
        platform_fee: Number(contract?.platform_fee ?? 0),
        status: tx.status || '',
        payment_status: job?.payment_status ?? tx.status ?? '',
        created_at: tx.created_at ?? null,
      };
    });

    const helperCancelCountMap = new Map<string, number>();
    for (const j of jobs as any[]) {
      if (j.status === 'cancelled' && j.cancelled_by_role === 'helper' && j.helper_id) {
        const hId = String(j.helper_id);
        helperCancelCountMap.set(hId, (helperCancelCountMap.get(hId) ?? 0) + 1);
      }
    }

    const scoreCfg = helperScoreConfigFromEnv(key => process.env[key]);
    const formattedHelpers = helperProfiles.map((hp: any) => {
      const usr = userMap.get(String(hp.user_id));
      const wal = walletByUserMap.get(String(hp.user_id));
      const cancels = countAdminHelperCancellations(hp, scoreCfg.windowDays);
      const helperCancels = helperCancelCountMap.get(String(hp.user_id)) ?? 0;
      return {
        id: String(hp.user_id),
        full_name: usr?.full_name || '',
        phone: usr?.phone || '',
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
        balance: Number(wal?.balance ?? 0),
        created_at: hp.created_at || usr?.created_at || null,
      };
    });

    const customerUsers = users.filter(
      (u: any) => Array.isArray(u.roles) && u.roles.includes(UserRole.CUSTOMER),
    );
    const formattedCustomers = customerUsers.map((u: any) => {
      const stats = customerSpendMap.get(String(u._id)) ?? { count: 0, total: 0 };
      const cp = customerProfileMap.get(String(u._id));
      return {
        id: String(u._id),
        full_name: u.full_name || '',
        phone: u.phone || '',
        email: u.email || '',
        status: u.status || '',
        is_verified: u.is_verified ? 'Đã xác minh' : 'Chưa xác minh',
        total_jobs: Number(cp?.total_jobs ?? stats.count),
        total_spent: Number(stats.total),
        created_at: u.created_at ?? null,
      };
    });

    const disputeJobIds = new Set(disputes.map((d: any) => String(d.job_id)));
    const legacyDisputedJobs = jobs.filter(
      (j: any) =>
        (j.status === 'disputed' || j.dispute_opened_at || j.dispute_resolution) &&
        !disputeJobIds.has(String(j._id)),
    );
    const formattedDisputes = [
      ...disputes.map((d: any) => {
        const job = jobMap.get(String(d.job_id));
        const contract = contractByJobMap.get(String(d.job_id));
        const cust = userMap.get(String(d.customer_id));
        const helper = d.helper_id ? userMap.get(String(d.helper_id)) : null;
        return {
          id: String(d._id),
          job_id: String(d.job_id || ''),
          job_title: job?.title || '',
          customer_name: cust?.full_name || String(d.customer_id || ''),
          helper_name: helper?.full_name || (d.helper_id ? String(d.helper_id) : ''),
          reason: d.reason || '',
          amount: Number(contract?.total_price ?? job?.total_price ?? 0),
          status: d.status || 'open',
          resolution_action: d.resolution?.action || '',
          created_at: d.created_at ?? null,
        };
      }),
      ...legacyDisputedJobs.map((j: any) => {
        const contract = contractByJobMap.get(String(j._id));
        const cust = userMap.get(String(j.customer_id));
        const helper = j.helper_id ? userMap.get(String(j.helper_id)) : null;
        return {
          id: String(j._id),
          job_id: String(j._id),
          job_title: j.title || '',
          customer_name: cust?.full_name || '',
          helper_name: helper?.full_name || '',
          reason: j.dispute_reason || '',
          amount: Number(contract?.total_price ?? j.total_price ?? 0),
          status: j.dispute_resolution ? 'resolved' : 'open',
          resolution_action: j.dispute_resolution?.action || '',
          created_at: j.dispute_opened_at || j.created_at || null,
        };
      }),
    ];

    const formattedMonthly = monthlyContracts.map((mc: any) => {
      const cust = userMap.get(String(mc.customer_id));
      const helper = userMap.get(String(mc.helper_id));
      const schedule = mc.schedule
        ? `${mc.schedule.time_start || ''}–${mc.schedule.time_end || ''}`
        : '';
      return {
        id: String(mc._id),
        title: mc.title || '',
        customer_name: cust?.full_name || String(mc.customer_id || ''),
        helper_name: helper?.full_name || String(mc.helper_id || ''),
        monthly_salary: Number(mc.monthly_salary ?? 0),
        platform_fee_percent: Number(mc.platform_fee_percent ?? 15),
        schedule,
        status: mc.status || '',
        start_date: mc.start_date ?? null,
        created_at: mc.created_at ?? null,
      };
    });

    const formattedVouchers = vouchers.map((v: any) => ({
      code: v.code || '',
      description: v.description || '',
      discount_type: v.discount_type === 'percent' ? 'Phần trăm (%)' : 'Số tiền cố định (VNĐ)',
      discount_value: Number(v.discount_value ?? 0),
      min_order_amount: Number(v.min_order_amount ?? 0),
      used_count: Number(v.used_count ?? 0),
      total_usage_limit:
        v.total_usage_limit != null ? Number(v.total_usage_limit) : 'Không giới hạn',
      valid_from: v.valid_from ?? null,
      valid_to: v.valid_to ?? null,
      is_active: v.is_active ? 'Đang kích hoạt' : 'Tạm tắt',
      created_at: v.created_at ?? null,
    }));

    const formattedClaims = claims.map((c: any) => {
      const job = jobMap.get(String(c.job_id));
      const cust = userMap.get(String(c.customer_id));
      return {
        id: String(c._id),
        job_id: String(c.job_id || ''),
        job_title: job?.title || '',
        customer_name: cust?.full_name || String(c.customer_id || ''),
        description: c.description || '',
        requested_amount: Number(c.requested_amount ?? 0),
        approved_amount: Number(c.approved_amount ?? 0),
        status: c.status || '',
        created_at: c.created_at ?? null,
      };
    });

    const formattedSos = sosRequests.map((s: any) => {
      const job = jobMap.get(String(s.job_id));
      const cust = userMap.get(String(s.customer_id));
      const origHelper = userMap.get(String(s.original_helper_id));
      const replHelper = s.replacement_helper_id
        ? userMap.get(String(s.replacement_helper_id))
        : null;
      return {
        id: String(s._id),
        job_id: String(s.job_id || ''),
        job_title: job?.title || '',
        customer_name: cust?.full_name || String(s.customer_id || ''),
        original_helper: origHelper?.full_name || String(s.original_helper_id || ''),
        replacement_helper:
          replHelper?.full_name || (s.replacement_helper_id ? String(s.replacement_helper_id) : ''),
        reason: s.reason || '',
        status: s.status || '',
        admin_attention: s.admin_attention ? 'Có' : 'Không',
        created_at: s.created_at ?? null,
      };
    });

    const formattedReviews = reviews.map((r: any) => {
      const cust = userMap.get(String(r.customer_id));
      const helper = userMap.get(String(r.helper_id));
      return {
        id: String(r._id),
        job_id: String(r.job_id || ''),
        customer_name: cust?.full_name || String(r.customer_id || ''),
        helper_name: helper?.full_name || String(r.helper_id || ''),
        rating: Number(r.rating ?? 0),
        comment: r.comment || '',
        helper_reply: r.helper_reply || '',
        appeal_status: r.appeal_status || 'none',
        is_hidden: r.is_hidden ? 'Đã ẩn' : 'Hiển thị',
        created_at: r.created_at ?? null,
      };
    });

    const datasets: AdminExportDatasets = {
      jobs: formattedJobs,
      revenueTransactions: formattedRevenue,
      helpers: formattedHelpers,
      customers: formattedCustomers,
      disputes: formattedDisputes,
      monthlyContracts: formattedMonthly,
      vouchers: formattedVouchers,
      claims: formattedClaims,
      sosRequests: formattedSos,
      reviews: formattedReviews,
    };
    datasets.summary = computeExportSummary(datasets);
    return datasets;
  }

  async exportAllToExcelBuffer(): Promise<Buffer> {
    const datasets = await this.buildExportDatasets();
    return this.buildWorkbookBuffer(datasets);
  }

  async buildWorkbookBuffer(datasets: AdminExportDatasets): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GreenHouse Admin';
    workbook.created = new Date();

    const summary = computeExportSummary(datasets);
    const { entries: summaryEntries } = buildSummaryEntries(summary, datasets);
    const syncedLine = `Đồng bộ lần cuối: ${formatVnTimestamp(summary.exportedAt)}`;

    // Sheet 1 (index 0): Tổng kết
    const summarySheet = workbook.addWorksheet('Tổng kết', {
      views: [{ state: 'frozen', ySplit: 3 }],
      pageSetup: {
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: '1:3',
      },
    });
    summarySheet.columns = [
      { key: 'label', width: 52 },
      { key: 'value', width: 24 },
    ];
    const sumTitleRow = summarySheet.addRow(['Báo cáo tổng hợp GreenHouse']);
    sumTitleRow.font = { bold: true, size: 14, color: { argb: 'FF065F46' } };
    sumTitleRow.height = 26;
    const sumSyncRow = summarySheet.addRow([syncedLine]);
    sumSyncRow.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
    sumSyncRow.height = 18;

    const sumHeader = summarySheet.addRow(['Chỉ số', 'Giá trị']);
    sumHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sumHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF10B981' } };
    sumHeader.alignment = { vertical: 'middle', horizontal: 'center' };
    sumHeader.height = 24;
    sumHeader.eachCell(cell => {
      cell.border = THIN_BORDER;
    });
    summarySheet.autoFilter = {
      from: { row: 3, column: 1 },
      to: { row: 3, column: 2 },
    };

    summaryEntries.forEach((entry, idx) => {
      const row = summarySheet.addRow({
        label: entry.label,
        value: entry.formula ? { formula: entry.formula, result: entry.value } : entry.value,
      });
      if (entry.isSection) {
        row.font = { bold: true, color: { argb: 'FF065F46' } };
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
      } else if (idx % 2 === 1) {
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      if (entry.isCurrency && typeof entry.value === 'number') {
        row.getCell(2).numFmt = '#,##0';
      }
      row.eachCell({ includeEmpty: true }, cell => {
        cell.border = THIN_BORDER;
      });
    });

    const addSheet = (spec: SheetSpec) => {
      const rows: Record<string, any>[] = datasets[spec.rowsKey] ?? [];
      const fullColumns: SheetColumnSpec[] = [
        { header: 'STT', key: '__stt', width: 8 },
        ...spec.columns,
      ];
      const totalSet = new Set(spec.totalColKeys ?? []);

      const sheet = workbook.addWorksheet(spec.name, {
        views: [{ state: 'frozen', ySplit: 3 }],
        pageSetup: {
          orientation: 'landscape',
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
          printTitlesRow: '1:3',
        },
      });

      sheet.columns = fullColumns.map(c => ({
        key: c.key,
        width: c.width ?? Math.max(16, c.header.length + 6),
      }));

      const titleRow = sheet.addRow([spec.name]);
      titleRow.font = { bold: true, size: 14, color: { argb: 'FF065F46' } };
      titleRow.height = 26;
      const syncRow = sheet.addRow([syncedLine]);
      syncRow.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
      syncRow.height = 18;

      const headerRow = sheet.addRow(fullColumns.map(c => c.header));
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF10B981' },
      };
      headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
      headerRow.height = 24;
      headerRow.eachCell(cell => {
        cell.border = THIN_BORDER;
      });

      sheet.autoFilter = {
        from: { row: 3, column: 1 },
        to: { row: 3, column: fullColumns.length },
      };

      rows.forEach((rawRow, rowIdx) => {
        const mappedRow: Record<string, any> = {};
        for (const col of fullColumns) {
          if (col.key === '__stt') {
            mappedRow[col.key] = rowIdx + 1;
          } else if (col.isDate) {
            mappedRow[col.key] = toVnDate(rawRow[col.key]) ?? '';
          } else if (col.statusKind) {
            mappedRow[col.key] = mapStatusToVi(col.statusKind, rawRow[col.key]);
          } else {
            mappedRow[col.key] = rawRow[col.key] ?? '';
          }
        }

        const addedRow = sheet.addRow(mappedRow);
        const isZebra = rowIdx % 2 === 1;
        fullColumns.forEach((col, colIdx) => {
          const cell = addedRow.getCell(colIdx + 1);
          cell.border = THIN_BORDER;
          const statusArgb =
            col.statusKind && col.statusKind !== 'tx_type'
              ? getStatusFillArgb(String(mappedRow[col.key] ?? ''))
              : null;
          if (statusArgb) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: statusArgb } };
          } else if (isZebra) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
          }
          if (col.wrapText) {
            cell.alignment = { wrapText: true, vertical: 'middle' };
          } else if (col.key === '__stt') {
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
          } else {
            cell.alignment = { vertical: 'middle' };
          }
          if (col.isCurrency && typeof mappedRow[col.key] === 'number') {
            cell.numFmt = '#,##0';
          } else if (col.isDate && mappedRow[col.key] instanceof Date) {
            cell.numFmt = 'dd/mm/yyyy hh:mm';
          }
        });
      });

      if (totalSet.size > 0) {
        const endRowNum = 3 + rows.length;
        const totalRowObj: Record<string, any> = {};
        fullColumns.forEach((col, colIdx) => {
          if (colIdx === 0) {
            totalRowObj[col.key] = 'TỔNG CỘNG';
          } else if (totalSet.has(col.key)) {
            if (rows.length === 0) {
              totalRowObj[col.key] = 0;
            } else {
              const letter = columnIndexToLetter(colIdx + 1);
              const colSum = rows.reduce((acc, r) => acc + Number(r[col.key] ?? 0), 0);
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
        totalRow.font = { bold: true };
        fullColumns.forEach((col, colIdx) => {
          const cell = totalRow.getCell(colIdx + 1);
          cell.border = TOTAL_TOP_BORDER;
          if (totalSet.has(col.key)) {
            cell.numFmt = '#,##0';
          }
        });
      }

      return sheet;
    };

    for (const spec of DATA_SHEET_SPECS) {
      addSheet(spec);
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }
}
