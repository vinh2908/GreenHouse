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

function formatVnTimestamp(dateValue: unknown): string {
  if (!dateValue) return '';
  const d = new Date(dateValue as string | number | Date);
  if (Number.isNaN(d.getTime())) return '';
  const vnMs = d.getTime() + 7 * 60 * 60 * 1000;
  const vn = new Date(vnMs);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const min = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export interface SheetColumnSpec {
  header: string;
  key: string;
  width?: number;
  isCurrency?: boolean;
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
}

export const EXCEL_SHEET_NAMES = [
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

  async exportAllToExcelBuffer(): Promise<Buffer> {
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
        created_at: formatVnTimestamp(j.created_at),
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
        created_at: formatVnTimestamp(tx.created_at),
      };
    });

    const formattedHelpers = helperProfiles.map((hp: any) => {
      const usr = userMap.get(String(hp.user_id));
      const wal = walletByUserMap.get(String(hp.user_id));
      return {
        id: String(hp.user_id),
        full_name: usr?.full_name || '',
        phone: usr?.phone || '',
        status: hp.status || '',
        verification_status: hp.verification_status || '',
        rating: Number(hp.rating ?? 0),
        score: Number(hp.helper_score_snapshot ?? hp.score ?? 0),
        completed_jobs: Number(hp.completed_jobs ?? 0),
        balance: Number(wal?.balance ?? 0),
        created_at: formatVnTimestamp(hp.created_at || usr?.created_at),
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
        created_at: formatVnTimestamp(u.created_at),
      };
    });

    // Disputes: merge DisputeCase docs with legacy disputed jobs lacking a DisputeCase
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
          created_at: formatVnTimestamp(d.created_at),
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
          created_at: formatVnTimestamp(j.dispute_opened_at || j.created_at),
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
        start_date: formatVnTimestamp(mc.start_date),
        created_at: formatVnTimestamp(mc.created_at),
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
      valid_from: formatVnTimestamp(v.valid_from),
      valid_to: formatVnTimestamp(v.valid_to),
      is_active: v.is_active ? 'Đang kích hoạt' : 'Tạm tắt',
      created_at: formatVnTimestamp(v.created_at),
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
        created_at: formatVnTimestamp(c.created_at),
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
        created_at: formatVnTimestamp(s.created_at),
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
        created_at: formatVnTimestamp(r.created_at),
      };
    });

    return this.buildWorkbookBuffer({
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
    });
  }

  async buildWorkbookBuffer(datasets: AdminExportDatasets): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'GreenHouse Admin';
    workbook.created = new Date();

    const addSheet = (name: string, columns: SheetColumnSpec[], rows: Record<string, any>[]) => {
      const sheet = workbook.addWorksheet(name, {
        views: [{ state: 'frozen', ySplit: 1 }],
      });
      sheet.columns = columns.map(c => ({
        header: c.header,
        key: c.key,
        width: c.width ?? Math.max(16, c.header.length + 6),
      }));

      const headerRow = sheet.getRow(1);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF10B981' },
      };
      headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
      headerRow.height = 24;

      for (const rowData of rows) {
        const addedRow = sheet.addRow(rowData);
        columns.forEach((col, idx) => {
          if (col.isCurrency && typeof rowData[col.key] === 'number') {
            addedRow.getCell(idx + 1).numFmt = '#,##0';
          }
        });
      }
      return sheet;
    };

    addSheet(
      'Đơn hàng',
      [
        { header: 'Mã đơn', key: 'id', width: 26 },
        { header: 'Tiêu đề', key: 'title', width: 34 },
        { header: 'Khách hàng', key: 'customer_name', width: 24 },
        { header: 'Thợ phụ trách', key: 'helper_name', width: 24 },
        { header: 'Dịch vụ', key: 'service_name', width: 24 },
        { header: 'Địa chỉ', key: 'address', width: 38 },
        { header: 'Giá trị đơn (VNĐ)', key: 'total_price', width: 20, isCurrency: true },
        { header: 'Phí sàn (VNĐ)', key: 'platform_fee', width: 18, isCurrency: true },
        { header: 'Trạng thái', key: 'status', width: 18 },
        { header: 'Thanh toán', key: 'payment_status', width: 16 },
        { header: 'Ngày tạo', key: 'created_at', width: 18 },
      ],
      datasets.jobs,
    );

    addSheet(
      'Doanh thu',
      [
        { header: 'Mã giao dịch', key: 'id', width: 26 },
        { header: 'Người dùng', key: 'user_name', width: 24 },
        { header: 'Loại giao dịch', key: 'type', width: 22 },
        { header: 'Mô tả', key: 'description', width: 34 },
        { header: 'Số tiền (VNĐ)', key: 'amount', width: 20, isCurrency: true },
        { header: 'Phí sàn (VNĐ)', key: 'platform_fee', width: 18, isCurrency: true },
        { header: 'Trạng thái', key: 'status', width: 16 },
        { header: 'Thời gian', key: 'created_at', width: 18 },
      ],
      datasets.revenueTransactions,
    );

    addSheet(
      'Thợ',
      [
        { header: 'Mã thợ', key: 'id', width: 26 },
        { header: 'Họ tên', key: 'full_name', width: 24 },
        { header: 'Số điện thoại', key: 'phone', width: 16 },
        { header: 'Trạng thái', key: 'status', width: 16 },
        { header: 'Xác minh e-KYC', key: 'verification_status', width: 18 },
        { header: 'Điểm đánh giá', key: 'rating', width: 15 },
        { header: 'Điểm thợ', key: 'score', width: 14 },
        { header: 'Số đơn hoàn thành', key: 'completed_jobs', width: 18 },
        { header: 'Số dư ví (VNĐ)', key: 'balance', width: 20, isCurrency: true },
        { header: 'Ngày tạo', key: 'created_at', width: 18 },
      ],
      datasets.helpers,
    );

    addSheet(
      'Khách hàng',
      [
        { header: 'Mã khách', key: 'id', width: 26 },
        { header: 'Họ tên', key: 'full_name', width: 24 },
        { header: 'Số điện thoại', key: 'phone', width: 16 },
        { header: 'Email', key: 'email', width: 28 },
        { header: 'Trạng thái', key: 'status', width: 16 },
        { header: 'Xác minh', key: 'is_verified', width: 16 },
        { header: 'Tổng đơn đã đặt', key: 'total_jobs', width: 16 },
        { header: 'Tổng chi tiêu (VNĐ)', key: 'total_spent', width: 20, isCurrency: true },
        { header: 'Ngày tạo', key: 'created_at', width: 18 },
      ],
      datasets.customers,
    );

    addSheet(
      'Khiếu nại',
      [
        { header: 'Mã khiếu nại', key: 'id', width: 26 },
        { header: 'Mã đơn', key: 'job_id', width: 26 },
        { header: 'Tiêu đề đơn', key: 'job_title', width: 32 },
        { header: 'Khách hàng', key: 'customer_name', width: 24 },
        { header: 'Thợ', key: 'helper_name', width: 24 },
        { header: 'Lý do', key: 'reason', width: 32 },
        { header: 'Số tiền (VNĐ)', key: 'amount', width: 18, isCurrency: true },
        { header: 'Trạng thái', key: 'status', width: 16 },
        { header: 'Phán quyết', key: 'resolution_action', width: 20 },
        { header: 'Ngày tạo', key: 'created_at', width: 18 },
      ],
      datasets.disputes,
    );

    addSheet(
      'Hợp đồng tháng',
      [
        { header: 'Mã hợp đồng', key: 'id', width: 26 },
        { header: 'Tiêu đề', key: 'title', width: 30 },
        { header: 'Khách hàng', key: 'customer_name', width: 24 },
        { header: 'Thợ phụ trách', key: 'helper_name', width: 24 },
        { header: 'Lương tháng (VNĐ)', key: 'monthly_salary', width: 20, isCurrency: true },
        { header: 'Phí sàn (%)', key: 'platform_fee_percent', width: 14 },
        { header: 'Khung giờ', key: 'schedule', width: 18 },
        { header: 'Trạng thái', key: 'status', width: 16 },
        { header: 'Ngày bắt đầu', key: 'start_date', width: 18 },
        { header: 'Ngày tạo', key: 'created_at', width: 18 },
      ],
      datasets.monthlyContracts,
    );

    addSheet(
      'Voucher',
      [
        { header: 'Mã voucher', key: 'code', width: 18 },
        { header: 'Mô tả', key: 'description', width: 30 },
        { header: 'Loại ưu đãi', key: 'discount_type', width: 22 },
        { header: 'Giá trị giảm', key: 'discount_value', width: 16, isCurrency: true },
        { header: 'Đơn tối thiểu (VNĐ)', key: 'min_order_amount', width: 20, isCurrency: true },
        { header: 'Đã dùng', key: 'used_count', width: 12 },
        { header: 'Giới hạn lượt', key: 'total_usage_limit', width: 16 },
        { header: 'Hiệu lực từ', key: 'valid_from', width: 18 },
        { header: 'Hết hạn', key: 'valid_to', width: 18 },
        { header: 'Trạng thái', key: 'is_active', width: 18 },
        { header: 'Ngày tạo', key: 'created_at', width: 18 },
      ],
      datasets.vouchers,
    );

    addSheet(
      'Yêu cầu bồi thường',
      [
        { header: 'Mã yêu cầu', key: 'id', width: 26 },
        { header: 'Mã đơn gốc', key: 'job_id', width: 26 },
        { header: 'Tiêu đề đơn', key: 'job_title', width: 30 },
        { header: 'Khách hàng', key: 'customer_name', width: 24 },
        { header: 'Mô tả', key: 'description', width: 34 },
        { header: 'Số tiền yêu cầu (VNĐ)', key: 'requested_amount', width: 22, isCurrency: true },
        { header: 'Số tiền duyệt (VNĐ)', key: 'approved_amount', width: 22, isCurrency: true },
        { header: 'Trạng thái', key: 'status', width: 16 },
        { header: 'Ngày gửi', key: 'created_at', width: 18 },
      ],
      datasets.claims,
    );

    addSheet(
      'SOS Backup',
      [
        { header: 'Mã SOS', key: 'id', width: 26 },
        { header: 'Mã đơn', key: 'job_id', width: 26 },
        { header: 'Tiêu đề đơn', key: 'job_title', width: 30 },
        { header: 'Khách hàng', key: 'customer_name', width: 24 },
        { header: 'Thợ gốc', key: 'original_helper', width: 24 },
        { header: 'Thợ thay thế', key: 'replacement_helper', width: 24 },
        { header: 'Lý do SOS', key: 'reason', width: 24 },
        { header: 'Trạng thái', key: 'status', width: 18 },
        { header: 'Cần chú ý', key: 'admin_attention', width: 14 },
        { header: 'Thời gian tạo', key: 'created_at', width: 18 },
      ],
      datasets.sosRequests,
    );

    addSheet(
      'Đánh giá',
      [
        { header: 'Mã đánh giá', key: 'id', width: 26 },
        { header: 'Mã đơn', key: 'job_id', width: 26 },
        { header: 'Khách hàng', key: 'customer_name', width: 24 },
        { header: 'Thợ', key: 'helper_name', width: 24 },
        { header: 'Số sao', key: 'rating', width: 12 },
        { header: 'Nhận xét', key: 'comment', width: 36 },
        { header: 'Phản hồi thợ', key: 'helper_reply', width: 32 },
        { header: 'Kháng nghị', key: 'appeal_status', width: 16 },
        { header: 'Hiển thị', key: 'is_hidden', width: 14 },
        { header: 'Ngày đánh giá', key: 'created_at', width: 18 },
      ],
      datasets.reviews,
    );

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }
}
