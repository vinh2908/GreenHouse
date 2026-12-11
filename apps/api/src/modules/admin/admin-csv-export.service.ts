import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../users/schemas/user.schema';
import { HelperProfile, HelperProfileDocument } from '../helpers/schemas/helper-profile.schema';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import { Transaction, TransactionDocument } from '../payments/schemas/payment.schema';
import { Review, ReviewDocument } from '../reviews/schemas/review.schema';
import {
  AdminAuditService,
  buildUtf8BomCsv,
  DEFAULT_CSV_EXPORT_LIMIT,
  escapeRegexSafe,
  formatVnCsvDateTime,
  parseVnDateRange,
} from './admin-audit.service';

const JOB_STATUS_VI: Record<string, string> = {
  draft: 'Nháp',
  open: 'Đang mở',
  receiving_quotes: 'Đang nhận báo giá',
  quote_selected: 'Đã chọn thợ (chờ trả)',
  confirmed: 'Đã xác nhận',
  helper_on_the_way: 'Thợ đang đến',
  helper_arrived: 'Thợ đã tới',
  in_progress: 'Đang làm',
  pending_review: 'Chờ nghiệm thu',
  completed: 'Hoàn thành',
  disputed: 'Tranh chấp',
  cancelled: 'Đã hủy',
  refunded: 'Đã hoàn tiền',
  expired: 'Hết hạn',
};

const PAY_STATUS_VI: Record<string, string> = {
  unpaid: 'Chưa thanh toán',
  pending: 'Đang xử lý',
  paid: 'Đã thanh toán',
  refunded: 'Đã hoàn tiền',
  failed: 'Thất bại',
};

const ROLE_VI: Record<string, string> = {
  customer: 'Khách hàng',
  helper: 'Thợ',
  admin: 'Quản trị',
};

const USER_STATUS_VI: Record<string, string> = {
  active: 'Hoạt động',
  suspended: 'Bị đình chỉ',
  inactive: 'Ngừng hoạt động',
  pending_verification: 'Chờ xác minh',
};

const KYC_VI: Record<string, string> = {
  unsubmitted: 'Chưa nộp',
  pending: 'Chờ duyệt',
  approved: 'Đã duyệt',
  rejected: 'Từ chối',
  resubmit: 'Nộp lại',
};

const HELPER_STATUS_VI: Record<string, string> = {
  online: 'Trực tuyến',
  busy: 'Đang bận',
  offline: 'Ngoại tuyến',
};

const TX_TYPE_VI: Record<string, string> = {
  topup: 'Nạp tiền',
  payment: 'Thanh toán',
  earning: 'Thu nhập thợ',
  withdrawal: 'Rút tiền',
  refund: 'Hoàn tiền',
  commission: 'Phí nền tảng',
  escrow_hold: 'Giữ ký quỹ',
  escrow_release: 'Giải ngân ký quỹ',
};

const TX_STATUS_VI: Record<string, string> = {
  pending: 'Đang xử lý',
  success: 'Thành công',
  failed: 'Thất bại',
  cancelled: 'Đã hủy',
};

export interface CsvExportResult {
  buffer: Buffer;
  filename: string;
  total: number;
  exported: number;
  limit: number;
  truncated: boolean;
}

@Injectable()
export class AdminCsvExportService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(HelperProfile.name) private readonly helperModel: Model<HelperProfileDocument>,
    @InjectModel(Job.name) private readonly jobModel: Model<JobDocument>,
    @InjectModel(Transaction.name) private readonly txModel: Model<TransactionDocument>,
    @InjectModel(Review.name) private readonly reviewModel: Model<ReviewDocument>,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  async exportJobsCsv(filters: {
    status?: string;
    search?: string;
    at_risk?: string;
    from?: string;
    to?: string;
  }): Promise<CsvExportResult> {
    const query: Record<string, unknown> = {};
    if (filters.status) query['status'] = filters.status;
    if (filters.at_risk === 'true') query['at_risk_flags'] = { $exists: true, $ne: [] };

    const { fromDate, toDate } = parseVnDateRange(filters.from, filters.to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }

    if (filters.search?.trim()) {
      const q = filters.search.trim();
      const safe = escapeRegexSafe(q);
      const matchingUsers = await this.userModel
        .find({
          $or: [
            { full_name: { $regex: safe, $options: 'i' } },
            { phone: { $regex: safe, $options: 'i' } },
          ],
        })
        .select('_id')
        .lean()
        .exec();
      const uids = matchingUsers.map(u => u._id);
      const orClauses: Record<string, unknown>[] = [
        { title: { $regex: safe, $options: 'i' } },
        { 'address.city': { $regex: safe, $options: 'i' } },
        { 'address.district': { $regex: safe, $options: 'i' } },
      ];
      if (Types.ObjectId.isValid(q)) {
        orClauses.push({ _id: new Types.ObjectId(q) });
      }
      if (uids.length > 0) {
        orClauses.push({ customer_id: { $in: uids } }, { helper_id: { $in: uids } });
      }
      query['$or'] = orClauses;
    }

    const maxRows =
      (await this.adminAuditService?.getMaxCsvExportRows()) ?? DEFAULT_CSV_EXPORT_LIMIT;
    const [total, rows] = await Promise.all([
      this.jobModel.countDocuments(query).exec(),
      this.jobModel
        .find(query)
        .populate('customer_id', 'full_name phone')
        .populate('helper_id', 'full_name phone')
        .populate('service_id', 'name')
        .sort({ created_at: -1 })
        .limit(maxRows)
        .lean()
        .exec(),
    ]);

    const headers = [
      'Mã đơn',
      'Tiêu đề',
      'Dịch vụ',
      'Khách hàng',
      'SĐT khách',
      'Thợ phụ trách',
      'SĐT thợ',
      'Địa chỉ',
      'Trạng thái đơn',
      'Thanh toán',
      'Tổng tiền (VNĐ)',
      'Ngày tạo (VN)',
      'Hoàn thành (VN)',
    ];

    const dataRows = rows.map((j: any) => [
      String(j._id),
      j.title ?? '',
      j.service_id?.name ?? '',
      j.customer_id?.full_name ?? '',
      j.customer_id?.phone ?? '',
      j.helper_id?.full_name ?? '',
      j.helper_id?.phone ?? '',
      j.address?.full_address || [j.address?.district, j.address?.city].filter(Boolean).join(', '),
      JOB_STATUS_VI[String(j.status)] ?? j.status ?? '',
      PAY_STATUS_VI[String(j.payment_status)] ?? j.payment_status ?? '',
      j.total_price ?? 0,
      formatVnCsvDateTime(j.created_at),
      formatVnCsvDateTime(j.completed_at),
    ]);

    return this.wrapCsv('don-hang', headers, dataRows, total, maxRows);
  }

  async exportTransactionsCsv(filters: {
    type?: string;
    status?: string;
    search?: string;
    from?: string;
    to?: string;
  }): Promise<CsvExportResult> {
    const query: Record<string, unknown> = {};
    if (filters.type) query['type'] = filters.type;
    if (filters.status) query['status'] = filters.status;

    const { fromDate, toDate } = parseVnDateRange(filters.from, filters.to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }

    if (filters.search?.trim()) {
      const q = filters.search.trim();
      const safe = escapeRegexSafe(q);
      const matchingUsers = await this.userModel
        .find({
          $or: [
            { full_name: { $regex: safe, $options: 'i' } },
            { phone: { $regex: safe, $options: 'i' } },
          ],
        })
        .select('_id')
        .lean()
        .exec();
      const uids = matchingUsers.map(u => u._id);
      const orClauses: Record<string, unknown>[] = [
        { description: { $regex: safe, $options: 'i' } },
        { reference: { $regex: safe, $options: 'i' } },
      ];
      if (Types.ObjectId.isValid(q)) {
        const oid = new Types.ObjectId(q);
        orClauses.push({ _id: oid }, { job_id: oid }, { user_id: oid });
      }
      if (uids.length > 0) {
        orClauses.push({ user_id: { $in: uids } });
      }
      query['$or'] = orClauses;
    }

    const maxRows =
      (await this.adminAuditService?.getMaxCsvExportRows()) ?? DEFAULT_CSV_EXPORT_LIMIT;
    const [total, rows] = await Promise.all([
      this.txModel.countDocuments(query).exec(),
      this.txModel
        .find(query)
        .populate('user_id', 'full_name phone')
        .sort({ created_at: -1 })
        .limit(maxRows)
        .lean()
        .exec(),
    ]);

    const headers = [
      'Mã giao dịch',
      'Người dùng',
      'SĐT',
      'Loại giao dịch',
      'Số tiền (VNĐ)',
      'Trạng thái',
      'Mã đơn',
      'Mã tham chiếu',
      'Mô tả',
      'Thời gian (VN)',
    ];

    const dataRows = rows.map((t: any) => [
      String(t._id),
      t.user_id?.full_name ?? '',
      t.user_id?.phone ?? '',
      TX_TYPE_VI[String(t.type)] ?? t.type ?? '',
      t.amount ?? 0,
      TX_STATUS_VI[String(t.status)] ?? t.status ?? '',
      t.job_id ? String(t.job_id) : '',
      t.reference ?? '',
      t.description ?? '',
      formatVnCsvDateTime(t.created_at),
    ]);

    return this.wrapCsv('giao-dich-thanh-toan', headers, dataRows, total, maxRows);
  }

  async exportUsersCsv(filters: {
    search?: string;
    status?: string;
    role?: string;
    from?: string;
    to?: string;
  }): Promise<CsvExportResult> {
    const query: Record<string, unknown> = {};
    if (filters.status === 'deleted') {
      query['is_deleted'] = true;
    } else {
      query['is_deleted'] = false;
      if (filters.status) query['status'] = filters.status;
    }
    if (filters.role) query['roles'] = filters.role;

    const { fromDate, toDate } = parseVnDateRange(filters.from, filters.to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }

    if (filters.search?.trim()) {
      const safe = escapeRegexSafe(filters.search.trim());
      query['$or'] = [
        { full_name: { $regex: safe, $options: 'i' } },
        { phone: { $regex: safe, $options: 'i' } },
        { email: { $regex: safe, $options: 'i' } },
      ];
    }

    const maxRows =
      (await this.adminAuditService?.getMaxCsvExportRows()) ?? DEFAULT_CSV_EXPORT_LIMIT;
    const [total, rows] = await Promise.all([
      this.userModel.countDocuments(query).exec(),
      this.userModel.find(query).sort({ created_at: -1 }).limit(maxRows).lean().exec(),
    ]);

    const headers = [
      'Mã người dùng',
      'Họ và tên',
      'Số điện thoại',
      'Email',
      'Vai trò',
      'Trạng thái',
      'Đã xác minh',
      'Ngày tạo (VN)',
    ];

    const dataRows = rows.map((u: any) => [
      String(u._id),
      u.full_name ?? '',
      u.phone ?? '',
      u.email ?? '',
      (u.roles ?? []).map((r: string) => ROLE_VI[r] ?? r).join(', '),
      u.is_deleted ? 'Đã xóa mềm' : (USER_STATUS_VI[String(u.status)] ?? u.status ?? ''),
      u.is_verified ? 'Đã xác minh' : 'Chưa xác minh',
      formatVnCsvDateTime(u.created_at),
    ]);

    return this.wrapCsv('nguoi-dung', headers, dataRows, total, maxRows);
  }

  async exportHelpersCsv(filters: {
    search?: string;
    status?: string;
    online_status?: string;
    from?: string;
    to?: string;
  }): Promise<CsvExportResult> {
    const activeUsersQuery: Record<string, unknown> = { is_deleted: false };
    if (filters.search?.trim()) {
      const safe = escapeRegexSafe(filters.search.trim());
      activeUsersQuery['$or'] = [
        { full_name: { $regex: safe, $options: 'i' } },
        { phone: { $regex: safe, $options: 'i' } },
      ];
    }
    const activeUsers = await this.userModel.find(activeUsersQuery).select('_id').lean().exec();
    const activeIds = activeUsers.map(u => u._id);

    const query: Record<string, unknown> = {
      deleted_at: null,
      user_id: { $in: activeIds },
    };
    if (filters.status) query['verification_status'] = filters.status;
    if (filters.online_status) query['status'] = filters.online_status;

    const { fromDate, toDate } = parseVnDateRange(filters.from, filters.to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }

    const maxRows =
      (await this.adminAuditService?.getMaxCsvExportRows()) ?? DEFAULT_CSV_EXPORT_LIMIT;
    const [total, rows] = await Promise.all([
      this.helperModel.countDocuments(query).exec(),
      this.helperModel
        .find(query)
        .populate('user_id', 'full_name phone email status')
        .sort({ created_at: -1 })
        .limit(maxRows)
        .lean()
        .exec(),
    ]);

    const headers = [
      'Mã hồ sơ',
      'Họ và tên',
      'Số điện thoại',
      'Trạng thái hoạt động',
      'Duyệt e-KYC',
      'Điểm đánh giá',
      'Số đánh giá',
      'Đơn hoàn thành',
      'Tỷ lệ hoàn thành (%)',
      'Điểm hiệu suất',
      'Ngày tạo (VN)',
    ];

    const dataRows = rows.map((h: any) => [
      String(h._id),
      h.user_id?.full_name ?? '',
      h.user_id?.phone ?? '',
      HELPER_STATUS_VI[String(h.status)] ?? h.status ?? '',
      KYC_VI[String(h.verification_status)] ?? h.verification_status ?? '',
      h.rating ?? 0,
      h.total_reviews ?? 0,
      h.completed_jobs ?? 0,
      h.completion_rate ?? 0,
      h.performance_score ?? 0,
      formatVnCsvDateTime(h.created_at),
    ]);

    return this.wrapCsv('tho-giup-viec', headers, dataRows, total, maxRows);
  }

  async exportReviewsCsv(filters: {
    search?: string;
    min_rating?: string;
    max_rating?: string;
    appeal_status?: string;
    is_hidden?: string;
    from?: string;
    to?: string;
  }): Promise<CsvExportResult> {
    const query: Record<string, unknown> = {};
    if (
      filters.appeal_status === 'pending' ||
      filters.appeal_status === 'upheld' ||
      filters.appeal_status === 'rejected'
    ) {
      query['appeal_status'] = filters.appeal_status;
    }
    if (filters.is_hidden === 'true') query['is_hidden'] = true;
    else if (filters.is_hidden === 'false') query['is_hidden'] = false;

    const minR = filters.min_rating ? Number(filters.min_rating) : undefined;
    const maxR = filters.max_rating ? Number(filters.max_rating) : undefined;
    if (minR || maxR) {
      const rFilter: Record<string, number> = {};
      if (minR) rFilter['$gte'] = minR;
      if (maxR) rFilter['$lte'] = maxR;
      query['rating'] = rFilter;
    }

    const { fromDate, toDate } = parseVnDateRange(filters.from, filters.to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }

    if (filters.search?.trim()) {
      const safe = escapeRegexSafe(filters.search.trim());
      const matchedUsers = await this.userModel
        .find({
          $or: [
            { full_name: { $regex: safe, $options: 'i' } },
            { phone: { $regex: safe, $options: 'i' } },
          ],
        })
        .select('_id')
        .lean()
        .exec();
      const uids = matchedUsers.map(u => u._id);
      const orClauses: Record<string, unknown>[] = [
        { comment: { $regex: safe, $options: 'i' } },
        { admin_reply: { $regex: safe, $options: 'i' } },
        { helper_reply: { $regex: safe, $options: 'i' } },
      ];
      if (uids.length > 0) {
        orClauses.push({ customer_id: { $in: uids } }, { helper_id: { $in: uids } });
      }
      query['$or'] = orClauses;
    }

    const maxRows =
      (await this.adminAuditService?.getMaxCsvExportRows()) ?? DEFAULT_CSV_EXPORT_LIMIT;
    const [total, rows] = await Promise.all([
      this.reviewModel.countDocuments(query).exec(),
      this.reviewModel
        .find(query)
        .populate('customer_id', 'full_name phone')
        .populate('helper_id', 'full_name phone')
        .sort({ created_at: -1 })
        .limit(maxRows)
        .lean()
        .exec(),
    ]);

    const headers = [
      'Mã đánh giá',
      'Khách hàng',
      'SĐT khách',
      'Thợ',
      'SĐT thợ',
      'Số sao',
      'Nhận xét',
      'Phản hồi thợ',
      'Phản hồi quản trị',
      'Hiển thị',
      'Kháng nghị',
      'Ngày đánh giá (VN)',
    ];

    const APPEAL_VI: Record<string, string> = {
      none: 'Không',
      pending: 'Chờ duyệt',
      upheld: 'Chấp nhận (ẩn)',
      rejected: 'Từ chối',
    };

    const dataRows = rows.map((r: any) => [
      String(r._id),
      r.customer_id?.full_name ?? '',
      r.customer_id?.phone ?? '',
      r.helper_id?.full_name ?? '',
      r.helper_id?.phone ?? '',
      r.rating ?? 0,
      r.comment ?? '',
      r.helper_reply ?? '',
      r.admin_reply ?? '',
      r.is_hidden ? 'Đang ẩn' : 'Hiển thị',
      APPEAL_VI[String(r.appeal_status || 'none')] ?? r.appeal_status ?? 'Không',
      formatVnCsvDateTime(r.created_at),
    ]);

    return this.wrapCsv('danh-gia', headers, dataRows, total, maxRows);
  }

  private wrapCsv(
    prefix: string,
    headers: string[],
    rows: unknown[][],
    total: number,
    limit: number,
  ): CsvExportResult {
    const stamp = new Date().toISOString().slice(0, 10);
    return {
      buffer: buildUtf8BomCsv(headers, rows),
      filename: `${prefix}-${stamp}.csv`,
      total,
      exported: rows.length,
      limit,
      truncated: total > limit,
    };
  }
}
