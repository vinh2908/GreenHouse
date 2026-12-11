import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  InsuranceClaim,
  InsuranceClaimDocument,
  InsuranceClaimStatus,
} from './schemas/insurance-claim.schema';
import { CreateClaimDto, ReviewClaimDto } from './dto/claim.dto';
import { Job, JobDocument, Contract, ContractDocument } from '../jobs/schemas/job.schema';
import { JobStatus, UserRole } from '@homemate/types';
import { NotificationsService } from '../notifications/notifications.service';
import { NOTIFICATION_TYPES } from '@homemate/constants';
import { PaymentsService } from '../payments/payments.service';
import { computeNetPaidAmount } from '../jobs/jobs.service';
import { escapeRegexSafe, parseVnDateRange } from '../admin/admin-audit.service';

const OPEN_STATUSES: InsuranceClaimStatus[] = ['submitted', 'under_review'];

/**
 * Yêu cầu bồi thường bảo hiểm (Feature 10).
 *
 * Cửa sổ bảo hiểm tính như đơn bảo hành (Feature 9): từ lúc đơn hoàn thành
 * (contract.completed_at, fallback job.updated_at) cộng
 * contract.warranty_days (nếu > 0) hoặc mặc định 30 ngày.
 * Mỗi đơn chỉ được có 1 yêu cầu đang mở (submitted/under_review).
 * Admin duyệt → chi trả ngay vào ví khách qua refundCustomer → 'paid'.
 */
@Injectable()
export class ClaimsService {
  private readonly logger = new Logger(ClaimsService.name);

  constructor(
    @InjectModel(InsuranceClaim.name)
    private claimModel: Model<InsuranceClaimDocument>,
    @InjectModel(Job.name)
    private jobModel: Model<JobDocument>,
    @InjectModel(Contract.name)
    private contractModel: Model<ContractDocument>,
    private readonly notificationsService: NotificationsService,
    private readonly paymentsService: PaymentsService,
  ) {}

  // ─── Customer ─────────────────────────────────────────────────────────────

  async createClaim(customerId: string, dto: CreateClaimDto) {
    if (!Types.ObjectId.isValid(dto.job_id)) {
      throw new BadRequestException('job_id không hợp lệ');
    }
    const job = await this.jobModel.findById(dto.job_id).exec();
    if (!job) throw new NotFoundException('Không tìm thấy đơn');
    if (job.customer_id.toString() !== customerId) {
      throw new ForbiddenException('Bạn chỉ có thể yêu cầu bồi thường cho đơn của mình');
    }
    if (job.status !== JobStatus.COMPLETED) {
      throw new BadRequestException('Chỉ đơn đã hoàn thành mới được yêu cầu bồi thường bảo hiểm');
    }

    // ── Cửa sổ bảo hiểm ──
    const contract = await this.contractModel
      .findOne({ job_id: new Types.ObjectId(dto.job_id) })
      .exec();

    // P1-21: Chặn số tiền yêu cầu bồi thường vượt quá số tiền thực trả của đơn hàng
    const netPaid = computeNetPaidAmount(job, contract?.total_price);
    const reqAmount = Number(dto.requested_amount ?? 0);
    if (reqAmount > netPaid) {
      throw new BadRequestException(
        `Số tiền yêu cầu bồi thường (${reqAmount.toLocaleString('vi-VN')}₫) không được vượt quá số tiền thực trả của đơn hàng (${netPaid.toLocaleString('vi-VN')}₫)`,
      );
    }

    const windowDays = contract && contract.warranty_days > 0 ? contract.warranty_days : 30;
    const completedAt = contract?.completed_at ?? job.updated_at;
    const deadline = new Date(completedAt).getTime() + windowDays * 24 * 3600 * 1000;
    if (Date.now() > deadline) {
      throw new BadRequestException('Đã quá thời hạn yêu cầu bồi thường (30 ngày sau hoàn thành)');
    }

    const open = await this.claimModel
      .findOne({
        job_id: new Types.ObjectId(dto.job_id),
        status: { $in: OPEN_STATUSES },
      })
      .exec();
    if (open) {
      throw new ConflictException(
        'Đơn này đã có yêu cầu bồi thường đang được xử lý, vui lòng chờ kết quả',
      );
    }

    const claim = await this.claimModel.create({
      job_id: new Types.ObjectId(dto.job_id),
      customer_id: new Types.ObjectId(customerId),
      helper_id: job.helper_id ? new Types.ObjectId(String(job.helper_id)) : undefined,
      description: dto.description,
      photos: dto.photos ?? [],
      requested_amount: dto.requested_amount,
      approved_amount: 0,
      status: 'submitted',
      timeline: [
        {
          status: 'submitted',
          note: 'Khách hàng đã gửi yêu cầu bồi thường',
          actor_id: new Types.ObjectId(customerId),
          actor_role: 'customer',
          at: new Date(),
        },
      ],
    });

    // A77: Báo cho Admin khi có yêu cầu bồi thường mới
    void this.notificationsService
      .notifyAdmins({
        type: NOTIFICATION_TYPES.CLAIM_SUBMITTED,
        title: 'Có yêu cầu bồi thường mới',
        body: `Khách hàng gửi yêu cầu bồi thường ${(dto.requested_amount ?? 0).toLocaleString('vi-VN')}₫ cho đơn #${dto.job_id.slice(-6)}`,
        payload: { job_id: dto.job_id, claim_id: String(claim._id) },
      })
      .catch(() => undefined);

    return claim;
  }

  async getMyClaims(customerId: string) {
    return this.claimModel
      .find({ customer_id: new Types.ObjectId(customerId) })
      .sort({ created_at: -1 })
      .populate('job_id', 'title status')
      .exec();
  }

  /** Yêu cầu bồi thường mới nhất của 1 đơn (hoặc null nếu chưa có). */
  async getClaimForJob(customerId: string, jobId: string) {
    if (!Types.ObjectId.isValid(jobId)) return null;
    const claim = await this.claimModel
      .findOne({
        job_id: new Types.ObjectId(jobId),
        customer_id: new Types.ObjectId(customerId),
      })
      .sort({ created_at: -1 })
      .exec();
    return claim ?? null;
  }

  async getClaim(id: string, user: { sub: string; roles?: string[] }) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu');
    const claim = await this.claimModel
      .findById(id)
      .populate('job_id')
      .populate('customer_id', 'full_name avatar phone')
      .populate('helper_id', 'full_name avatar phone')
      .exec();
    if (!claim) throw new NotFoundException('Không tìm thấy yêu cầu');
    const isAdmin = (user.roles ?? []).includes(UserRole.ADMIN);
    const isCustomer = this.idOf(claim.customer_id as unknown as Types.ObjectId) === user.sub;
    const isHelper = claim.helper_id
      ? this.idOf(claim.helper_id as unknown as Types.ObjectId) === user.sub
      : false;
    if (!isAdmin && !isCustomer && !isHelper) {
      throw new ForbiddenException('Bạn không có quyền xem yêu cầu bồi thường này');
    }
    return claim;
  }

  // ─── Admin ────────────────────────────────────────────────────────────────

  async adminList(
    status?: string,
    page = 1,
    limit = 20,
    search?: string,
    from?: string,
    to?: string,
  ) {
    const filter: Record<string, unknown> = {};
    if (status) filter.status = status;
    const { fromDate, toDate } = parseVnDateRange(from, to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      filter['created_at'] = createdAt;
    }
    if (search?.trim()) {
      const q = search.trim();
      const safe = escapeRegexSafe(q);
      const orClauses: Record<string, unknown>[] = [
        { description: { $regex: safe, $options: 'i' } },
      ];
      if (Types.ObjectId.isValid(q)) {
        const oid = new Types.ObjectId(q);
        orClauses.push({ _id: oid }, { job_id: oid }, { customer_id: oid }, { helper_id: oid });
      }
      const UserModel = this.claimModel.db?.models?.User;
      if (UserModel) {
        const matchedUsers = await UserModel.find({
          $or: [
            { full_name: { $regex: safe, $options: 'i' } },
            { phone: { $regex: safe, $options: 'i' } },
          ],
        })
          .select('_id')
          .lean()
          .exec()
          .catch(() => []);
        const uids = matchedUsers.map((u: any) => u._id);
        if (uids.length > 0) {
          orClauses.push({ customer_id: { $in: uids } }, { helper_id: { $in: uids } });
        }
      }
      filter['$or'] = orClauses;
    }
    const skip = (page - 1) * limit;
    const [claims, total] = await Promise.all([
      this.claimModel
        .find(filter)
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .populate('job_id', 'title status')
        .populate('customer_id', 'full_name avatar phone')
        .exec(),
      this.claimModel.countDocuments(filter).exec(),
    ]);
    return { claims, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  async adminGet(id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Không tìm thấy yêu cầu');
    const claim = await this.claimModel
      .findById(id)
      .populate('job_id')
      .populate('customer_id', 'full_name avatar phone')
      .populate('helper_id', 'full_name avatar phone')
      .exec();
    if (!claim) throw new NotFoundException('Không tìm thấy yêu cầu');
    return claim;
  }

  async adminReview(adminId: string, id: string, dto: ReviewClaimDto) {
    const claim = await this.adminGet(id);

    const pushTimeline = (status: InsuranceClaimStatus, note?: string) => {
      claim.timeline.push({
        status,
        note,
        actor_id: new Types.ObjectId(adminId),
        actor_role: 'admin',
        at: new Date(),
      } as InsuranceClaimDocument['timeline'][number]);
    };

    if (dto.action === 'start_review') {
      if (claim.status !== 'submitted') {
        throw new ConflictException('Chỉ yêu cầu mới gửi mới bắt đầu xem xét được');
      }
      claim.status = 'under_review';
      pushTimeline('under_review', dto.note || 'Admin bắt đầu xem xét hồ sơ');
      await claim.save();
      await this.notifyCustomer(
        claim,
        '🛡 Yêu cầu bồi thường đang được xem xét',
        'Đội ngũ Green House đang xem xét hồ sơ bồi thường của bạn.',
      );
      return claim;
    }

    if (dto.action === 'reject') {
      if (!dto.note?.trim()) {
        throw new BadRequestException('Vui lòng nhập lý do từ chối bồi thường');
      }
      if (claim.status === 'paid' || claim.status === 'rejected') {
        throw new ConflictException('Yêu cầu này đã có kết quả cuối cùng');
      }
      claim.status = 'rejected';
      claim.reject_reason = dto.note.trim();
      pushTimeline('rejected', dto.note.trim());
      await claim.save();
      await this.notifyCustomer(
        claim,
        '❌ Yêu cầu bồi thường bị từ chối',
        `Lý do: ${dto.note.trim()}`,
      );
      return claim;
    }

    // approve → duyệt + chi trả ngay vào ví khách
    // F14: chiếm quyền duyệt bằng cập nhật nguyên tử có điều kiện trên
    // status + payout_transaction_id — 2 request song song chỉ 1 lọt qua,
    // request còn lại nhận 409 và không tạo giao dịch bồi thường thứ hai.
    if (!dto.approved_amount || dto.approved_amount <= 0) {
      throw new BadRequestException('Số tiền duyệt bồi thường phải lớn hơn 0');
    }
    if (claim.requested_amount && dto.approved_amount > claim.requested_amount) {
      throw new BadRequestException(
        `Số tiền duyệt bồi thường không được vượt quá số tiền yêu cầu (${claim.requested_amount.toLocaleString('vi-VN')}₫)`,
      );
    }
    const approvedNote =
      dto.note || `Duyệt bồi thường ${dto.approved_amount.toLocaleString('vi-VN')}₫`;
    const claimed = await this.claimModel
      .findOneAndUpdate(
        {
          _id: claim._id,
          status: { $in: OPEN_STATUSES },
          $or: [
            { payout_transaction_id: { $exists: false } },
            { payout_transaction_id: null },
            { payout_transaction_id: '' },
          ],
        },
        {
          $set: { status: 'approved', approved_amount: dto.approved_amount },
          $push: {
            timeline: {
              status: 'approved',
              note: approvedNote,
              actor_id: new Types.ObjectId(adminId),
              actor_role: 'admin',
              at: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) {
      this.logger.warn(
        `claim_payout_idempotent: Claim ${id} already processed or paid (status: ${claim.status}, payout tx: ${claim.payout_transaction_id})`,
      );
      throw new ConflictException('Yêu cầu bồi thường này đã được duyệt hoặc đã chi trả');
    }

    const jobIdStr = this.idOf(claim.job_id as unknown as Types.ObjectId);
    let tx: { _id: unknown };
    try {
      tx = await this.paymentsService.refundCustomer(
        this.idOf(claim.customer_id as unknown as Types.ObjectId),
        jobIdStr,
        dto.approved_amount,
        `Bồi thường bảo hiểm đơn #${jobIdStr.slice(-6)}`,
      );
    } catch (refundErr) {
      // Chi trả lỗi: hoàn tác trạng thái duyệt về under_review để admin duyệt
      // lại được, không kẹt ở 'approved' khi chưa có tiền chi trả.
      await this.claimModel
        .updateOne(
          { _id: claim._id, status: 'approved' },
          { $set: { status: 'under_review' }, $unset: { approved_amount: '' } },
        )
        .exec()
        .catch(() => undefined);
      this.logger.error(
        `Claim ${id} payout failed, approval rolled back to under_review: ${(refundErr as Error)?.message ?? refundErr}`,
      );
      throw refundErr;
    }
    const destName = 'ví';

    // Ghi 'paid' + payout_transaction_id có điều kiện — chỉ request đang giữ
    // trạng thái 'approved' mới ghi được, chống ghi đè trùng.
    const paid = await this.claimModel
      .findOneAndUpdate(
        {
          _id: claim._id,
          status: 'approved',
          $or: [
            { payout_transaction_id: { $exists: false } },
            { payout_transaction_id: null },
            { payout_transaction_id: '' },
          ],
        },
        {
          $set: { status: 'paid', payout_transaction_id: String(tx._id) },
          $push: {
            timeline: {
              status: 'paid',
              note: `Đã cộng ${dto.approved_amount.toLocaleString('vi-VN')}₫ vào ${destName} khách hàng`,
              actor_id: new Types.ObjectId(adminId),
              actor_role: 'admin',
              at: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!paid) {
      // Không thể xảy ra trong luồng bình thường (chỉ request này giữ
      // 'approved'); nếu xảy ra thì tiền đã cộng nhưng claim chưa ghi 'paid'
      // — log lỗi nghiêm trọng để xử lý thủ công thay vì lặng im.
      this.logger.error(
        `Claim ${id} payout tx ${String(tx._id)} succeeded but claim could not transition to paid — manual reconciliation required`,
      );
      return this.adminGet(id);
    }

    await this.notifyCustomer(
      claim,
      '💰 Bồi thường bảo hiểm đã được chi trả',
      `Yêu cầu bồi thường cho đơn #${jobIdStr.slice(-6)} đã được duyệt: ${dto.approved_amount.toLocaleString('vi-VN')}₫ đã cộng vào ${destName} của bạn.`,
    );
    return this.adminGet(id);
  }

  /** Lấy id dạng string từ field ObjectId — kể cả khi field đã được populate. */
  private idOf(field: Types.ObjectId | { _id: Types.ObjectId } | string): string {
    if (!field) return '';
    if (typeof field === 'string') return field;
    const asObj = field as { _id?: Types.ObjectId };
    return String(asObj._id ?? field);
  }

  private async notifyCustomer(claim: InsuranceClaimDocument, title: string, body: string) {
    const customerId = this.idOf(claim.customer_id as unknown as Types.ObjectId);
    await this.notificationsService.create({
      userId: customerId,
      type: NOTIFICATION_TYPES.INSURANCE_CLAIM_UPDATE,
      title,
      body,
      // job_id bắt buộc phải có: màn hình claim mở theo job (/claim/[jobId]),
      // thiếu job_id thì chạm vào thông báo/push không điều hướng được.
      payload: {
        claim_id: String(claim._id),
        job_id: this.idOf(claim.job_id as unknown as Types.ObjectId),
        kind: 'insurance_claim',
      },
    });
  }
}
