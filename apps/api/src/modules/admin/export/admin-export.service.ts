/**
 * R25 Phần 5 — Admin "Xuất Excel": 1 file .xlsx, mỗi bảng 1 sheet.
 *
 * Dùng lại đúng các hàm list mà trang admin đang gọi (không viết query mới):
 *   Đơn hàng          ← AdminService.getJobs                 (/admin/jobs)
 *   Doanh thu         ← AnalyticsService.getRevenuePerMonth  (/analytics/revenue-per-month)
 *                       + PaymentsService.getAllTransactions (/payments/admin/transactions)
 *   Thợ               ← AdminService.getHelpers              (/admin/helpers)
 *   Khách hàng        ← AdminService.getUsers                (/admin/users, lọc role customer)
 *   Khiếu nại         ← AdminService.getJobs('disputed')     (trang Khiếu nại)
 *   Hợp đồng tháng    ← MonthlyContractsService.adminListContracts (/monthly-contracts/admin/all)
 *   Voucher           ← VouchersService.adminList            (/admin/vouchers)
 *   Yêu cầu bồi thường← ClaimsService.adminList              (/admin/claims)
 *   SOS Backup        ← AdminService.getSosBackupHistory     (/admin/sos-backup)
 *   Đánh giá          ← ReviewsService.getAllReviews         (/reviews/admin/all)
 * Mỗi sheet gồm các cột đang hiện trên trang admin tương ứng + cột thời gian.
 * Chỉ ĐỌC — không ghi dữ liệu production.
 */
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AdminService } from '../admin.service';
import { AnalyticsService } from '../../analytics/analytics.service';
import { PaymentsService } from '../../payments/payments.service';
import { MonthlyContractsService } from '../../monthly-contracts/monthly-contracts.service';
import { VouchersService } from '../../vouchers/vouchers.service';
import { ClaimsService } from '../../claims/claims.service';
import { ReviewsService } from '../../reviews/reviews.service';
import { buildXlsx, XlsxCell, XlsxSheet } from './xlsx-writer';

const PAGE = 200;
const MAX_ROWS = 20_000;

const JOB_STATUS_VI: Record<string, string> = {
  draft: 'Nháp',
  open: 'Mở',
  receiving_quotes: 'Có thợ nhận đơn',
  quote_selected: 'Chờ thanh toán',
  confirmed: 'Đã xác nhận',
  helper_on_the_way: 'Thợ trên đường',
  helper_arrived: 'Thợ đã đến',
  in_progress: 'Đang làm',
  pending_review: 'Chờ nghiệm thu',
  completed: 'Hoàn thành',
  cancelled: 'Đã hủy',
  disputed: 'Tranh chấp',
  expired: 'Đã hết hạn',
  refunded: 'Đã hoàn tiền',
};

const name = (v: any): string => (v && typeof v === 'object' ? (v.full_name ?? v.name ?? '') : '');
const phone = (v: any): string => (v && typeof v === 'object' ? (v.phone ?? '') : '');
const num = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const date = (v: any): Date | null => (v ? new Date(v) : null);

/** Lấy mảng từ response phân trang của các hàm list có sẵn */
function itemsOf(res: any, key: string): any[] {
  if (!res) return [];
  if (Array.isArray(res)) return res;
  return res[key] ?? res.items ?? res.data ?? [];
}

@Injectable()
export class AdminExportService {
  private readonly logger = new Logger(AdminExportService.name);

  constructor(
    private readonly adminService: AdminService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Lấy service có sẵn của module khác (đã đăng ký trong app) mà không tạo phụ thuộc vòng DI. */
  private resolve<T>(cls: new (...args: any[]) => T): T | null {
    try {
      return this.moduleRef.get(cls, { strict: false });
    } catch (err) {
      this.logger.warn(`Export: không lấy được ${cls.name}: ${(err as Error).message}`);
      return null;
    }
  }

  /** Gọi hàm list có phân trang tới khi hết (giới hạn MAX_ROWS để không treo server). */
  private async collect(
    fetchPage: (page: number, limit: number) => Promise<any>,
    key: string,
  ): Promise<any[]> {
    const out: any[] = [];
    for (let page = 1; out.length < MAX_ROWS; page++) {
      const res = await fetchPage(page, PAGE);
      const items = itemsOf(res, key);
      out.push(...items);
      const totalPages = Number(res?.total_pages ?? 0);
      if (items.length < PAGE || (totalPages && page >= totalPages)) break;
    }
    return out;
  }

  async buildWorkbook(): Promise<Buffer> {
    const analytics: any = this.resolve(AnalyticsService);
    const payments: any = this.resolve(PaymentsService);
    const monthly: any = this.resolve(MonthlyContractsService);
    const vouchers: any = this.resolve(VouchersService);
    const claims: any = this.resolve(ClaimsService);
    const reviews: any = this.resolve(ReviewsService);
    const a = this.adminService;

    const safe = async <T>(label: string, fn: () => Promise<T[]>): Promise<T[]> => {
      try {
        return await fn();
      } catch (err) {
        this.logger.error(`Export sheet "${label}" lỗi: ${(err as Error).message}`);
        return [];
      }
    };

    const [jobs, disputes, helpers, users, sos] = await Promise.all([
      safe('jobs', () => this.collect((p, l) => a.getJobs(undefined, undefined, p, l), 'jobs')),
      safe('disputes', () =>
        this.collect((p, l) => a.getJobs('disputed', undefined, p, l), 'jobs'),
      ),
      safe('helpers', () =>
        this.collect((p, l) => a.getHelpers(undefined, undefined, p, l), 'helpers'),
      ),
      safe('users', () => this.collect((p, l) => a.getUsers(undefined, undefined, p, l), 'users')),
      safe('sos', () =>
        this.collect((p, l) => a.getSosBackupHistory(undefined, undefined, p, l), 'requests'),
      ),
    ]);
    const [revenue, transactions, contracts, voucherRows, claimRows, reviewRows] =
      await Promise.all([
        safe('revenue', async () => (analytics ? await analytics.getRevenuePerMonth(12) : [])),
        safe('transactions', () =>
          payments
            ? this.collect((p, l) => payments.getAllTransactions(undefined, p, l), 'transactions')
            : Promise.resolve([]),
        ),
        safe('monthly', () =>
          monthly
            ? this.collect((p, l) => monthly.adminListContracts(undefined, p, l), 'contracts')
            : Promise.resolve([]),
        ),
        safe('vouchers', () =>
          vouchers
            ? this.collect((p, l) => vouchers.adminList(undefined, undefined, p, l), 'vouchers')
            : Promise.resolve([]),
        ),
        safe('claims', () =>
          claims
            ? this.collect((p, l) => claims.adminList(undefined, p, l), 'claims')
            : Promise.resolve([]),
        ),
        safe('reviews', () =>
          reviews
            ? this.collect((p, l) => reviews.getAllReviews(undefined, undefined, p, l), 'reviews')
            : Promise.resolve([]),
        ),
      ]);

    const jobTotal = (j: any): number | null =>
      num(j.contract?.total_price) ??
      num(j.total_price) ??
      num(j.fixed_price) ??
      num(j.target_price);

    const sheets: XlsxSheet[] = [
      {
        name: 'Đơn hàng',
        headers: [
          'Mã đơn',
          'Tiêu đề',
          'Khách hàng',
          'SĐT khách',
          'Helper',
          'Dịch vụ',
          'Trạng thái',
          'Tổng tiền (₫)',
          'Phí nền tảng (₫)',
          'Thanh toán',
          'Ngày tạo',
        ],
        rows: jobs.map(j => [
          String(j._id),
          j.title,
          name(j.customer_id),
          phone(j.customer_id),
          name(j.helper_id),
          name(j.service_id) || j.custom_service_name || '',
          JOB_STATUS_VI[j.status] ?? j.status,
          jobTotal(j),
          num(j.contract?.platform_fee) ?? num(j.platform_fee),
          j.payment_status ?? '',
          date(j.created_at),
        ]),
      },
      {
        name: 'Doanh thu',
        headers: ['Tháng', 'Doanh thu ròng (₫)', 'Tổng thu (₫)', 'Hoàn tiền (₫)', 'Phí (₫)'],
        rows: (revenue as any[]).map(r => [
          r.month,
          num(r.total),
          num(r.gross),
          num(r.refunds),
          num(r.fees),
        ]),
      },
      {
        name: 'Giao dịch',
        headers: ['Người dùng', 'SĐT', 'Loại', 'Mô tả', 'Số tiền (₫)', 'Trạng thái', 'Thời gian'],
        rows: (transactions as any[]).map(t => [
          name(t.user_id),
          phone(t.user_id),
          t.type,
          t.description ?? '',
          num(t.amount),
          t.status,
          date(t.created_at),
        ]),
      },
      {
        name: 'Thợ',
        headers: [
          'Helper',
          'SĐT',
          'Email',
          'Trạng thái',
          'KYC',
          'Rating',
          'Đã hoàn thành',
          'Điểm thợ',
          'Ngày tạo',
        ],
        rows: helpers.map(h => [
          name(h.user_id),
          phone(h.user_id),
          h.user_id?.email ?? '',
          h.status ?? h.user_id?.status ?? '',
          h.verification_status ?? '',
          num(h.rating),
          num(h.completed_jobs),
          num(h.score_snapshot?.total ?? h.helper_score),
          date(h.created_at),
        ]),
      },
      {
        name: 'Khách hàng',
        headers: ['Người dùng', 'SĐT', 'Email', 'Roles', 'Trạng thái', 'Ngày tạo'],
        rows: users
          .filter(u => (u.roles ?? []).includes('customer'))
          .map(u => [
            u.full_name,
            u.phone ?? '',
            u.email ?? '',
            (u.roles ?? []).join(', '),
            u.status ?? '',
            date(u.created_at),
          ]),
      },
      {
        name: 'Khiếu nại',
        headers: [
          'Đơn hàng',
          'Khách hàng',
          'Thợ',
          'Số tiền (₫)',
          'Lý do',
          'Trạng thái',
          'Ngày tạo',
          'Ngày khiếu nại',
        ],
        rows: disputes.map(j => [
          j.title,
          name(j.customer_id),
          name(j.helper_id),
          jobTotal(j),
          j.dispute_reason ?? '',
          JOB_STATUS_VI[j.status] ?? j.status,
          date(j.created_at),
          date(j.dispute_opened_at),
        ]),
      },
      {
        name: 'Hợp đồng tháng',
        headers: [
          'Hợp đồng',
          'Khách hàng',
          'Thợ phụ trách',
          'Lương tháng (₫)',
          'Khung giờ',
          'Trạng thái',
          'Ngày tạo',
        ],
        rows: (contracts as any[]).map(c => [
          c.title ?? String(c._id),
          name(c.customer_id),
          name(c.helper_id),
          num(c.monthly_salary),
          [c.schedule?.time_start, c.schedule?.time_end].filter(Boolean).join(' – '),
          c.status,
          date(c.created_at),
        ]),
      },
      {
        name: 'Voucher',
        headers: [
          'Mã',
          'Mô tả',
          'Loại ưu đãi',
          'Giá trị ưu đãi',
          'Giảm tối đa (₫)',
          'Đơn tối thiểu (₫)',
          'Đã dùng',
          'Giới hạn lượt',
          'Hiệu lực từ',
          'Hiệu lực đến',
          'Trạng thái',
          'Ngày tạo',
        ],
        rows: (voucherRows as any[]).map(v => [
          v.code,
          v.description ?? '',
          v.discount_type ?? '',
          num(v.discount_value),
          num(v.max_discount_amount),
          num(v.min_order_amount),
          num(v.used_count),
          num(v.total_usage_limit),
          date(v.valid_from),
          date(v.valid_to),
          v.is_active ? 'Đang hoạt động' : 'Tắt',
          date(v.created_at),
        ]),
      },
      {
        name: 'Yêu cầu bồi thường',
        headers: [
          'Mã đơn',
          'Khách',
          'Đơn gốc',
          'Số tiền yêu cầu (₫)',
          'Số tiền duyệt (₫)',
          'Trạng thái',
          'Ngày gửi',
        ],
        rows: (claimRows as any[]).map(c => [
          String(c._id),
          name(c.customer_id),
          c.job_id?.title ?? String(c.job_id ?? ''),
          num(c.requested_amount),
          num(c.approved_amount),
          c.status,
          date(c.created_at),
        ]),
      },
      {
        name: 'SOS Backup',
        headers: [
          'Thời gian',
          'Đơn',
          'Khách hàng',
          'Thợ gốc',
          'Thợ thay thế',
          'Lý do SOS',
          'Trạng thái',
          'Cần chú ý',
        ],
        rows: sos.map(s => [
          date(s.created_at),
          s.job_id?.title ?? s.job_title ?? '',
          name(s.customer_id),
          name(s.original_helper_id),
          name(s.replacement_helper_id),
          s.reason ?? '',
          s.status,
          s.admin_attention ? 'Có' : '',
        ]),
      },
      {
        name: 'Đánh giá',
        headers: [
          'Khách hàng',
          'Helper',
          'Đánh giá (sao)',
          'Nhận xét',
          'Phản hồi helper',
          'Kháng nghị',
          'Ngày đánh giá',
        ],
        rows: (reviewRows as any[]).map(r => [
          name(r.customer_id),
          name(r.helper_id),
          num(r.rating),
          r.comment ?? '',
          r.helper_reply ?? '',
          r.appeal_status ?? '',
          date(r.created_at),
        ]),
      },
    ];
    return buildXlsx(sheets.map(s => ({ ...s, rows: s.rows as XlsxCell[][] })));
  }

  /** Tên file: greenhouse-admin-YYYYMMDD-HHmm.xlsx (giờ VN) */
  fileName(now = new Date()): string {
    const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `greenhouse-admin-${vn.getUTCFullYear()}${p(vn.getUTCMonth() + 1)}${p(vn.getUTCDate())}-${p(vn.getUTCHours())}${p(vn.getUTCMinutes())}.xlsx`;
  }
}
