import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  forwardRef,
  Inject,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../users/schemas/user.schema';
import { HelperProfile, HelperProfileDocument } from '../helpers/schemas/helper-profile.schema';
import { Job, JobDocument, Contract, ContractDocument } from '../jobs/schemas/job.schema';
import { Quote, QuoteDocument } from '../jobs/schemas/job.schema';
import { Service, ServiceDocument } from '../services/schemas/service.schema';
import { Notification, NotificationDocument } from '../notifications/schemas/notification.schema';
import {
  Wallet,
  WalletDocument,
  Transaction,
  TransactionDocument,
  Withdrawal,
  WithdrawalDocument,
} from '../payments/schemas/payment.schema';
import { Review, ReviewDocument } from '../reviews/schemas/review.schema';
import {
  CustomerProfile,
  CustomerProfileDocument,
} from '../customers/schemas/customer-profile.schema';
import {
  SosBackupRequest,
  SosBackupRequestDocument,
} from '../sos-backup/schemas/sos-backup.schema';
import {
  HelperPenaltyEvent,
  HelperPenaltyEventDocument,
} from '../helpers/schemas/helper-penalty-event.schema';
import {
  computeHelperScore,
  countCancellationsInWindow,
  countHelperSelfCancellations,
  helperScoreConfigFromEnv,
  helperScoreInputFromProfile,
  HelperScoreResult,
} from '../helpers/utils/helper-score';
import { removeCancellationTimestamp } from '../helpers/utils/remove-cancellation';
import { refreshHelperScoreSnapshot } from '../helpers/utils/refresh-score-snapshot';
import { maskHelperBankAccount } from '../helpers/utils/mask-bank-account';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
import {
  ContractStatus,
  HelperStatus,
  JobStatus,
  PaymentStatus,
  UserRole,
  UserStatus,
  VerificationStatus,
} from '@homemate/types';
import { NOTIFICATION_TYPES, PLATFORM_FEE_BY_SERVICE } from '@homemate/constants';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import {
  JobsService,
  ACTIVE_HELPER_JOB_STATUSES,
  computeNetPaidAmount,
  toVnDateString,
} from '../jobs/jobs.service';
import { AdminActor, AdminAuditService, parseVnDateRange } from './admin-audit.service';

const ADMIN_JOB_STATUS_TRANSITIONS: Record<string, string[]> = {
  [JobStatus.DRAFT]: [JobStatus.OPEN, JobStatus.CANCELLED],
  [JobStatus.OPEN]: [
    JobStatus.RECEIVING_QUOTES,
    JobStatus.QUOTE_SELECTED,
    JobStatus.CONFIRMED,
    JobStatus.CANCELLED,
  ],
  [JobStatus.RECEIVING_QUOTES]: [
    JobStatus.QUOTE_SELECTED,
    JobStatus.CONFIRMED,
    JobStatus.CANCELLED,
  ],
  [JobStatus.QUOTE_SELECTED]: [
    JobStatus.CONFIRMED,
    JobStatus.RECEIVING_QUOTES,
    JobStatus.CANCELLED,
  ],
  [JobStatus.CONFIRMED]: [JobStatus.HELPER_ON_THE_WAY, JobStatus.IN_PROGRESS, JobStatus.CANCELLED],
  [JobStatus.HELPER_ON_THE_WAY]: [
    JobStatus.HELPER_ARRIVED,
    JobStatus.IN_PROGRESS,
    JobStatus.CANCELLED,
  ],
  [JobStatus.HELPER_ARRIVED]: [JobStatus.IN_PROGRESS, JobStatus.CANCELLED],
  [JobStatus.IN_PROGRESS]: [
    JobStatus.PENDING_REVIEW,
    JobStatus.COMPLETED,
    JobStatus.DISPUTED,
    JobStatus.CANCELLED,
  ],
  [JobStatus.PENDING_REVIEW]: [
    JobStatus.COMPLETED,
    JobStatus.DISPUTED,
    JobStatus.IN_PROGRESS,
    JobStatus.CANCELLED,
  ],
  [JobStatus.DISPUTED]: [
    // P2-26: Cấm chuyển trực tiếp DISPUTED -> IN_PROGRESS, phải phân xử khiếu nại (completed/refunded/cancelled)
    JobStatus.COMPLETED,
    JobStatus.REFUNDED,
    JobStatus.CANCELLED,
  ],
  [JobStatus.COMPLETED]: [],
  [JobStatus.CANCELLED]: [JobStatus.REFUNDED],
  [JobStatus.REFUNDED]: [],
};

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(HelperProfile.name) private helperModel: Model<HelperProfileDocument>,
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @InjectModel(Contract.name) private contractModel: Model<ContractDocument>,
    @InjectModel(Notification.name) private notificationModel: Model<NotificationDocument>,
    @InjectModel(Wallet.name) private walletModel: Model<WalletDocument>,
    @InjectModel(Transaction.name) private transactionModel: Model<TransactionDocument>,
    @InjectModel(Withdrawal.name) private withdrawalModel: Model<WithdrawalDocument>,
    @InjectModel(Review.name) private reviewModel: Model<ReviewDocument>,
    @InjectModel(CustomerProfile.name) private customerModel: Model<CustomerProfileDocument>,
    @InjectModel(SosBackupRequest.name)
    private sosModel: Model<SosBackupRequestDocument>,
    @InjectModel(HelperPenaltyEvent.name)
    private penaltyEventModel: Model<HelperPenaltyEventDocument>,
    private readonly notificationsService: NotificationsService,
    private readonly paymentsService: PaymentsService,
    @Inject(forwardRef(() => JobsService))
    private readonly jobsService: JobsService,
    @Optional()
    @InjectModel(Quote.name)
    private quoteModel?: Model<QuoteDocument>,
    @Optional()
    @InjectModel(Service.name)
    private serviceModel?: Model<ServiceDocument>,
    @Optional()
    private readonly adminAuditService?: AdminAuditService,
  ) {}

  // ─── Users ────────────────────────────────────────────────────────────────

  // B108 & A08: lịch sử thông báo đã gửi (mới nhất trước) — nội dung, người nhận,
  // thời gian, đã đọc/chưa đọc. Hỗ trợ grouped=true để nhóm theo đợt broadcast.
  async getSentNotifications(
    page = 1,
    limit = 20,
    type?: string,
    userId?: string,
    grouped = false,
    source?: string,
    search?: string,
  ) {
    const buildSourceOrSearchFilter = (stage: Record<string, unknown>) => {
      const andClauses: Record<string, unknown>[] = [];
      if (source === 'admin') {
        andClauses.push({
          $or: [
            { 'data.source': 'admin' },
            { 'data.broadcast_batch_id': { $exists: true, $ne: null } },
          ],
        });
      } else if (source === 'auto') {
        andClauses.push({ 'data.source': { $ne: 'admin' } });
        andClauses.push({
          $or: [
            { 'data.broadcast_batch_id': { $exists: false } },
            { 'data.broadcast_batch_id': null },
          ],
        });
      }
      if (search?.trim()) {
        const safe = escapeRegex(search.trim());
        andClauses.push({
          $or: [
            { title: { $regex: safe, $options: 'i' } },
            { body: { $regex: safe, $options: 'i' } },
          ],
        });
      }
      if (andClauses.length > 0) {
        stage['$and'] = andClauses;
      }
    };

    if (grouped) {
      const matchStage: Record<string, unknown> = {};
      if (type && type !== 'all') matchStage['type'] = type;
      else if (!type) matchStage['type'] = NOTIFICATION_TYPES.SYSTEM;
      if (userId) matchStage['user_id'] = new Types.ObjectId(userId);
      buildSourceOrSearchFilter(matchStage);

      const pipeline: any[] = [
        { $match: matchStage },
        {
          $group: {
            _id: {
              $ifNull: [
                '$data.broadcast_batch_id',
                {
                  $concat: [
                    '$title',
                    '::',
                    { $dateToString: { format: '%Y-%m-%d %H:%M', date: '$created_at' } },
                  ],
                },
              ],
            },
            title: { $first: '$title' },
            body: { $first: '$body' },
            type: { $first: '$type' },
            created_at: { $first: '$created_at' },
            recipient_count: { $sum: 1 },
            broadcast_batch_id: { $first: '$data.broadcast_batch_id' },
            data_source: { $first: '$data.source' },
            audience: { $first: '$data.audience' },
            target_user_id: { $first: '$data.target_user_id' },
            target_user_name: { $first: '$data.target_user_name' },
            target_user_phone: { $first: '$data.target_user_phone' },
            first_user_id: { $first: '$user_id' },
          },
        },
        { $sort: { created_at: -1 } },
        {
          $facet: {
            metadata: [{ $count: 'total' }],
            data: [{ $skip: (page - 1) * limit }, { $limit: limit }],
          },
        },
      ];

      const aggResult = await this.notificationModel.aggregate(pipeline).exec();
      const total = aggResult[0]?.metadata[0]?.total || 0;
      const data = aggResult[0]?.data || [];

      const singleIds = data
        .filter((d: any) => d.recipient_count === 1 && !d.target_user_name && d.first_user_id)
        .map((d: any) => d.first_user_id);
      const singleUsersMap = new Map<string, { full_name: string; phone: string }>();
      if (singleIds.length > 0 && this.userModel?.find) {
        const users = await this.userModel
          .find({ _id: { $in: singleIds } })
          .select('full_name phone')
          .lean()
          .exec()
          .catch(() => []);
        for (const u of users as any[]) {
          singleUsersMap.set(String(u._id), { full_name: u.full_name, phone: u.phone });
        }
      }

      return {
        notifications: data.map((d: any) => {
          const isAdminSent = d.data_source === 'admin' || Boolean(d.broadcast_batch_id);
          const resolvedSingle =
            d.recipient_count === 1 ? (singleUsersMap.get(String(d.first_user_id)) ?? null) : null;
          const targetName = d.target_user_name || resolvedSingle?.full_name;
          const targetPhone = d.target_user_phone || resolvedSingle?.phone;
          const audience =
            d.audience || (d.recipient_count === 1 ? 'user' : isAdminSent ? 'all' : 'auto');
          return {
            _id: String(d._id),
            title: d.title,
            body: d.body,
            type: d.type,
            source: isAdminSent ? 'admin' : 'auto',
            audience,
            target_user: targetName
              ? {
                  _id: String(d.target_user_id || d.first_user_id || ''),
                  full_name: targetName,
                  phone: targetPhone || '',
                }
              : null,
            recipient_count: d.recipient_count,
            created_at: d.created_at,
          };
        }),
        total,
        page,
        limit,
        total_pages: Math.ceil(total / limit),
      };
    }

    const query: Record<string, unknown> = {};
    if (type && type !== 'all') query['type'] = type;
    if (userId) query['user_id'] = new Types.ObjectId(userId);
    buildSourceOrSearchFilter(query);
    const [rows, total] = await Promise.all([
      this.notificationModel
        .find(query)
        .populate('user_id', 'full_name phone email')
        .sort({ created_at: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
        .exec(),
      this.notificationModel.countDocuments(query).exec(),
    ]);
    return { notifications: rows, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  async getUsers(
    search?: string,
    status?: string,
    page = 1,
    limit = 20,
    role?: string,
    from?: string,
    to?: string,
  ) {
    const query: Record<string, unknown> = {};
    if (status === 'deleted') {
      query['is_deleted'] = true;
    } else {
      query['is_deleted'] = false;
      if (status) query['status'] = status;
    }
    if (role) query['roles'] = role;
    const { fromDate, toDate } = parseVnDateRange(from, to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }
    if (search?.trim()) {
      const safeSearch = escapeRegex(search.trim());
      query['$or'] = [
        { full_name: { $regex: safeSearch, $options: 'i' } },
        { phone: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
      ];
    }
    const skip = (page - 1) * limit;
    const [users, total] = await Promise.all([
      this.userModel
        .find(query)
        .select('-password_hash')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.userModel.countDocuments(query).exec(),
    ]);
    return { users, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  async getUserById(id: string): Promise<UserDocument> {
    const user = await this.userModel.findById(id).select('-password_hash').exec();
    if (!user) throw new NotFoundException('Người dùng không tồn tại');
    return user;
  }

  // Everything an admin needs to look into one account, whichever roles it has.
  async getUserDetail(id: string) {
    const user = await this.getUserById(id);
    const uid = user._id as Types.ObjectId;
    // R13-N2-I2: làm mới lười snapshot điểm trước khi đọc hồ sơ — điểm có
    // thể cũ sau duyệt KYC / đổi dịch vụ / mốc hủy hết hạn 7 ngày. Lỗi làm
    // mới không chặn việc đọc (trả snapshot cũ như trước).
    try {
      await refreshHelperScoreSnapshot({
        helperModel: this.helperModel,
        jobModel: this.jobModel,
        helperId: String(uid),
      });
    } catch (err) {
      this.logger.warn(
        `getUserDetail: refreshHelperScoreSnapshot failed for ${uid}: ${(err as Error)?.message ?? err}`,
      );
    }
    const jobFields = 'title status created_at address.district address.city is_sos';
    const [
      helperProfile,
      customerProfile,
      wallet,
      jobsAsCustomer,
      jobsAsHelper,
      jobCountsAsCustomer,
      jobCountsAsHelper,
      transactions,
      withdrawals,
      reviewsReceived,
      reviewsWritten,
      ratingAgg,
    ] = await Promise.all([
      this.helperModel.findOne({ user_id: uid }).populate('service_ids', 'name').exec(),
      this.customerModel.findOne({ user_id: uid }).exec(),
      this.walletModel.findOne({ user_id: uid }).exec(),
      this.jobModel
        .find({ customer_id: uid })
        .select(jobFields)
        .populate('helper_id', 'full_name phone')
        .populate('service_id', 'name')
        .sort({ created_at: -1 })
        .limit(20)
        .exec(),
      this.jobModel
        .find({ helper_id: uid })
        .select(jobFields)
        .populate('customer_id', 'full_name phone')
        .populate('service_id', 'name')
        .sort({ created_at: -1 })
        .limit(20)
        .exec(),
      this.jobModel.aggregate([
        { $match: { customer_id: uid } },
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
      this.jobModel.aggregate([
        { $match: { helper_id: uid } },
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
      this.transactionModel.find({ user_id: uid }).sort({ created_at: -1 }).limit(20).exec(),
      this.withdrawalModel.find({ user_id: uid }).sort({ created_at: -1 }).limit(10).exec(),
      this.reviewModel
        .find({ helper_id: uid })
        .populate('customer_id', 'full_name')
        .populate('job_id', 'title')
        .sort({ created_at: -1 })
        .limit(10)
        .exec(),
      this.reviewModel
        .find({ customer_id: uid })
        .populate('helper_id', 'full_name')
        .populate('job_id', 'title')
        .sort({ created_at: -1 })
        .limit(10)
        .exec(),
      // Computed live: the denormalised counters on older helper profiles were never maintained.
      this.reviewModel.aggregate([
        { $match: { helper_id: uid } },
        { $group: { _id: null, avg: { $avg: '$rating' }, n: { $sum: 1 } } },
      ]),
    ]);

    const toCounts = (rows: { _id: string; n: number }[]) =>
      Object.fromEntries(rows.map(r => [r._id, r.n])) as Record<string, number>;

    return {
      user,
      helper_profile: helperProfile,
      customer_profile: customerProfile,
      wallet,
      job_counts: {
        as_customer: toCounts(jobCountsAsCustomer),
        as_helper: toCounts(jobCountsAsHelper),
      },
      jobs_as_customer: jobsAsCustomer,
      jobs_as_helper: jobsAsHelper,
      transactions,
      withdrawals,
      reviews_received: reviewsReceived,
      reviews_written: reviewsWritten,
      rating_stats: {
        average: ratingAgg[0] ? Math.round(ratingAgg[0].avg * 10) / 10 : 0,
        total: ratingAgg[0]?.n ?? 0,
      },
    };
  }

  async suspendUser(id: string, reason?: string, actor?: AdminActor): Promise<UserDocument> {
    const target = await this.userModel.findById(id).select('roles full_name phone status').exec();
    if (!target) throw new NotFoundException('Người dùng không tồn tại');
    if (target.roles?.includes(UserRole.ADMIN)) {
      throw new BadRequestException('Không thể khóa tài khoản quản trị viên');
    }
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { status: UserStatus.SUSPENDED, suspension_reason: reason, suspended_at: new Date() },
        { new: true },
      )
      .exec();
    if (!user) throw new NotFoundException('Người dùng không tồn tại');
    // Every helper search (SOS broadcast, nearby, matching) only picks ONLINE helpers,
    // so taking the profile offline removes a suspended helper from all of them.
    await this.helperModel
      .updateOne({ user_id: user._id }, { status: HelperStatus.OFFLINE })
      .exec();
    await this.adminAuditService?.record({
      actor,
      action: 'user.suspend',
      targetType: 'user',
      targetId: String(user._id),
      targetLabel: `${user.full_name} (${user.phone})`,
      beforeSummary: { status: target.status },
      afterSummary: { status: UserStatus.SUSPENDED, suspension_reason: reason ?? '' },
      note: reason,
    });
    return user;
  }

  async bulkSuspendUsers(userIds: string[], reason?: string, actor?: AdminActor) {
    const uniqueIds = [...new Set((userIds ?? []).filter(id => Types.ObjectId.isValid(id)))];
    if (uniqueIds.length === 0) {
      throw new BadRequestException('Vui lòng chọn ít nhất một tài khoản hợp lệ');
    }
    if (uniqueIds.length > 50) {
      throw new BadRequestException('Chỉ được phép đình chỉ tối đa 50 tài khoản mỗi lần');
    }

    const targets = await this.userModel
      .find({ _id: { $in: uniqueIds.map(id => new Types.ObjectId(id)) } })
      .select('_id full_name phone roles status is_deleted')
      .lean()
      .exec();

    const eligible = targets.filter(
      u => !u.roles?.includes(UserRole.ADMIN) && !u.is_deleted && u.status !== UserStatus.SUSPENDED,
    );
    const skipped = targets.length - eligible.length;
    const eligibleIds = eligible.map(u => u._id);

    if (eligibleIds.length > 0) {
      await this.userModel
        .updateMany(
          { _id: { $in: eligibleIds } },
          {
            $set: {
              status: UserStatus.SUSPENDED,
              suspension_reason: reason?.trim() || 'Đình chỉ hàng loạt bởi quản trị viên',
              suspended_at: new Date(),
            },
          },
        )
        .exec();
      await this.helperModel
        .updateMany({ user_id: { $in: eligibleIds } }, { $set: { status: HelperStatus.OFFLINE } })
        .exec();
    }

    await this.adminAuditService?.record({
      actor,
      action: 'users.bulk_suspend',
      targetType: 'user',
      targetId: eligibleIds.map(String).join(','),
      targetLabel: `Đình chỉ hàng loạt ${eligibleIds.length} tài khoản`,
      beforeSummary: { selected: uniqueIds.length },
      afterSummary: {
        suspended_count: eligibleIds.length,
        skipped_count: skipped,
        users: eligible.map(u => `${u.full_name} (${u.phone})`),
      },
      note: reason,
    });

    return {
      suspended_count: eligibleIds.length,
      skipped_count: skipped,
    };
  }

  async setAdminAccessLevel(
    id: string,
    level: 'full' | 'read_only',
    actor?: AdminActor,
  ): Promise<UserDocument> {
    if (level !== 'full' && level !== 'read_only') {
      throw new BadRequestException('Quyền quản trị phải là "full" hoặc "read_only"');
    }
    const actorId = actor?.sub ?? actor?.userId;
    if (actorId && String(actorId) === String(id) && level === 'read_only') {
      throw new BadRequestException('Không thể tự hạ quyền tài khoản đang đăng nhập xuống chỉ đọc');
    }

    const target = await this.userModel.findById(id).exec();
    if (!target) throw new NotFoundException('Người dùng không tồn tại');
    if (!target.roles?.includes(UserRole.ADMIN)) {
      throw new BadRequestException('Tài khoản này không có vai trò quản trị viên');
    }

    const beforeLevel = (target as any).admin_access_level === 'read_only' ? 'read_only' : 'full';
    if (beforeLevel === 'full' && level === 'read_only') {
      const otherFullCount = await this.userModel
        .countDocuments({
          _id: { $ne: target._id },
          roles: UserRole.ADMIN,
          is_deleted: false,
          status: { $ne: UserStatus.SUSPENDED },
          admin_access_level: { $ne: 'read_only' },
        })
        .exec();
      if (otherFullCount < 1) {
        throw new BadRequestException(
          'Hệ thống phải còn ít nhất một tài khoản quản trị toàn quyền',
        );
      }
    }

    (target as any).admin_access_level = level;
    const saved = await target.save();

    await this.adminAuditService?.record({
      actor,
      action: 'user.admin_level',
      targetType: 'user',
      targetId: String(target._id),
      targetLabel: `${target.full_name} (${target.phone})`,
      beforeSummary: { admin_access_level: beforeLevel },
      afterSummary: { admin_access_level: level },
    });

    return saved;
  }

  async activateUser(id: string, actor?: AdminActor): Promise<UserDocument> {
    const beforeUser = await this.userModel
      .findById(id)
      .select('status full_name phone')
      .lean()
      .exec();
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { status: UserStatus.ACTIVE, $unset: { suspension_reason: 1, suspended_at: 1 } },
        { new: true },
      )
      .exec();
    if (!user) throw new NotFoundException('Người dùng không tồn tại');

    // A13 & R5: Mở khóa tài khoản -> nếu là thợ và e-KYC đã duyệt thì đưa thợ về ONLINE
    if (user.roles?.includes(UserRole.HELPER)) {
      try {
        await this.helperModel
          .updateOne(
            { user_id: user._id, verification_status: VerificationStatus.APPROVED },
            { status: HelperStatus.ONLINE },
          )
          .exec();
      } catch (err) {
        this.logger.error(
          `activateUser: Failed to update helper status to ONLINE for user ${id}: ${(err as Error).message}`,
        );
        throw new InternalServerErrorException(
          `Mở khóa tài khoản người dùng thành công nhưng cập nhật trạng thái thợ thất bại: ${(err as Error).message}`,
        );
      }
    }

    await this.adminAuditService?.record({
      actor,
      action: 'user.activate',
      targetType: 'user',
      targetId: String(user._id),
      targetLabel: `${user.full_name} (${user.phone})`,
      beforeSummary: { status: beforeUser?.status ?? null },
      afterSummary: { status: UserStatus.ACTIVE },
    });

    return user;
  }

  // B107: xoá mềm — không xoá cứng, không xoá admin khác. Người đã xoá không
  // đăng nhập được (findByPhone/findByEmail lọc is_deleted: false). Hồ sơ thợ
  // (nếu có) cũng được đánh dấu deleted_at để không còn được đếm (B83).
  async deleteUser(id: string, actor?: AdminActor): Promise<UserDocument> {
    const target = await this.userModel
      .findById(id)
      .select('roles is_deleted full_name phone status')
      .exec();
    if (!target) throw new NotFoundException('Người dùng không tồn tại');
    if (target.roles?.includes(UserRole.ADMIN)) {
      throw new BadRequestException('Không thể xóa tài khoản quản trị viên');
    }
    if (target.is_deleted) throw new BadRequestException('Tài khoản đã bị xóa trước đó');
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { is_deleted: true, deleted_at: new Date(), status: UserStatus.SUSPENDED },
        { new: true },
      )
      .exec();
    if (!user) throw new NotFoundException('Người dùng không tồn tại');
    await this.helperModel
      .updateOne({ user_id: user._id }, { status: HelperStatus.OFFLINE, deleted_at: new Date() })
      .exec();
    await this.adminAuditService?.record({
      actor,
      action: 'user.delete',
      targetType: 'user',
      targetId: String(user._id),
      targetLabel: `${user.full_name} (${user.phone})`,
      beforeSummary: { is_deleted: false, status: target.status },
      afterSummary: { is_deleted: true, status: UserStatus.SUSPENDED },
    });
    return user;
  }

  // B107: khôi phục tài khoản đã xoá mềm.
  async restoreUser(id: string, actor?: AdminActor): Promise<UserDocument> {
    const beforeUser = await this.userModel
      .findById(id)
      .select('is_deleted status full_name phone')
      .lean()
      .exec();
    const user = await this.userModel
      .findByIdAndUpdate(
        id,
        { is_deleted: false, status: UserStatus.ACTIVE, $unset: { deleted_at: 1 } },
        { new: true },
      )
      .exec();
    if (!user) throw new NotFoundException('Người dùng không tồn tại');
    await this.helperModel.updateOne({ user_id: user._id }, { $unset: { deleted_at: 1 } }).exec();
    await this.adminAuditService?.record({
      actor,
      action: 'user.restore',
      targetType: 'user',
      targetId: String(user._id),
      targetLabel: `${user.full_name} (${user.phone})`,
      beforeSummary: {
        is_deleted: beforeUser?.is_deleted ?? true,
        status: beforeUser?.status ?? null,
      },
      afterSummary: { is_deleted: false, status: UserStatus.ACTIVE },
    });
    return user;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private async getActiveNonDeletedUserIds(search?: string): Promise<Types.ObjectId[] | null> {
    if (!this.userModel?.find) return null;
    try {
      const userQuery: Record<string, unknown> = { is_deleted: false };
      if (search?.trim()) {
        const safeSearch = escapeRegex(search.trim());
        userQuery['$or'] = [
          { full_name: { $regex: safeSearch, $options: 'i' } },
          { phone: { $regex: safeSearch, $options: 'i' } },
        ];
      }
      const queryObj = this.userModel.find(userQuery);
      if (typeof queryObj?.select !== 'function') return null;
      const rows = await queryObj.select('_id').lean().exec();
      return (rows || []).map((u: any) => u._id);
    } catch {
      return null;
    }
  }

  async getHelpers(
    search?: string,
    verificationStatus?: string,
    page = 1,
    limit = 20,
    onlineStatus?: string,
    from?: string,
    to?: string,
  ) {
    const query: Record<string, unknown> = { deleted_at: null };
    if (verificationStatus) query['verification_status'] = verificationStatus;
    if (onlineStatus) query['status'] = onlineStatus;

    const { fromDate, toDate } = parseVnDateRange(from, to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }

    // Thống nhất nguồn đếm thợ với Dashboard (countActiveHelpers): chỉ đếm hồ sơ chưa xoá mềm
    // và gắn với user chưa xoá (is_deleted: false), tránh lệch 361 vs 362.
    const activeUserIds = await this.getActiveNonDeletedUserIds(search);
    if (activeUserIds !== null) {
      query['user_id'] = { $in: activeUserIds };
    } else if (search?.trim() && this.userModel?.find) {
      const safeSearch = escapeRegex(search.trim());
      const matchingUsers = await this.userModel
        .find({
          $or: [
            { full_name: { $regex: safeSearch, $options: 'i' } },
            { phone: { $regex: safeSearch, $options: 'i' } },
          ],
        })
        .select('_id')
        .lean()
        .exec();
      const userIds = (matchingUsers || []).map(u => u._id);
      query['user_id'] = { $in: userIds };
    }

    const skip = (page - 1) * limit;
    const [helpers, total] = await Promise.all([
      this.helperModel
        .find(query)
        .populate({
          path: 'user_id',
          select: 'full_name phone email avatar status is_deleted',
        })
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.helperModel.countDocuments(query).exec(),
    ]);

    const filtered = helpers.filter(h => h.user_id !== null);
    return {
      helpers: filtered.map(h => maskHelperBankAccount(h)),
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    };
  }

  async getPendingKyc(page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [helpers, total] = await Promise.all([
      this.helperModel
        .find({ verification_status: VerificationStatus.PENDING })
        .populate('user_id', 'full_name phone email avatar')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.helperModel.countDocuments({ verification_status: VerificationStatus.PENDING }).exec(),
    ]);
    // F3: che số TK ở danh sách chờ duyệt KYC (như getHelpers) — trang này
    // không dùng bank_account; chỉ che bank_account, giữ nguyên CCCD/ảnh.
    return {
      helpers: helpers.map(h => maskHelperBankAccount(h)),
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    };
  }

  async approveKyc(userId: string, actor?: AdminActor): Promise<any> {
    const query = Types.ObjectId.isValid(userId)
      ? { $or: [{ user_id: new Types.ObjectId(userId) }, { _id: new Types.ObjectId(userId) }] }
      : { user_id: userId };
    const profile = await this.helperModel.findOne(query).exec();
    if (!profile) throw new NotFoundException('Helper profile not found');

    // A72: Kiểm tra trạng thái pending/rejected và đầy đủ giấy tờ e-KYC
    if (
      profile.verification_status !== VerificationStatus.PENDING &&
      profile.verification_status !== VerificationStatus.REJECTED
    ) {
      throw new BadRequestException('Hồ sơ không ở trạng thái chờ duyệt (PENDING)');
    }
    if (!profile.id_card_front || !profile.id_card_back || !profile.selfie_photo) {
      throw new BadRequestException(
        'Hồ sơ thiếu giấy tờ xác minh (CCCD mặt trước, mặt sau hoặc ảnh chân dung)',
      );
    }

    const prevStatus = profile.verification_status;
    profile.verification_status = VerificationStatus.APPROVED;
    profile.verified_at = new Date();
    const saved = await profile.save();
    await this.notificationsService.create({
      userId: String(profile.user_id),
      type: NOTIFICATION_TYPES.KYC_APPROVED,
      title: 'Hồ sơ e-KYC đã được duyệt',
      body: 'Bạn đã có thể bật trạng thái sẵn sàng và gửi báo giá cho khách hàng.',
    });
    const targetUser = this.userModel?.findById
      ? await this.userModel
          .findById(profile.user_id)
          .select('full_name phone')
          .lean()
          .exec()
          .catch(() => null)
      : null;
    await this.adminAuditService?.record({
      actor,
      action: 'kyc.approve',
      targetType: 'helper',
      targetId: String(profile.user_id),
      targetLabel: targetUser
        ? `${targetUser.full_name} (${targetUser.phone})`
        : String(profile.user_id),
      beforeSummary: { verification_status: prevStatus },
      afterSummary: { verification_status: VerificationStatus.APPROVED },
    });
    // G4 (F8): che số tài khoản như HelpersService — không trả số đầy đủ.
    return maskHelperBankAccount(saved);
  }

  async rejectKyc(userId: string, reason: string, actor?: AdminActor): Promise<any> {
    const query = Types.ObjectId.isValid(userId)
      ? { $or: [{ user_id: new Types.ObjectId(userId) }, { _id: new Types.ObjectId(userId) }] }
      : { user_id: userId };
    const profile = await this.helperModel.findOne(query).exec();
    if (!profile) throw new NotFoundException('Helper profile not found');
    // B82: chỉ từ chối được e-KYC đang chờ duyệt; đã duyệt/từ chối rồi → 400
    if (profile.verification_status !== VerificationStatus.PENDING) {
      throw new BadRequestException(
        'Hồ sơ không ở trạng thái chờ duyệt (PENDING), không thể từ chối',
      );
    }
    const prevStatus = profile.verification_status;
    profile.verification_status = VerificationStatus.REJECTED;
    profile.rejection_reason = reason;
    // A helper who loses verification must stop receiving jobs and SOS broadcasts.
    if (profile.status === HelperStatus.ONLINE) profile.status = HelperStatus.OFFLINE;
    const saved = await profile.save();
    await this.notificationsService.create({
      userId: String(profile.user_id),
      type: NOTIFICATION_TYPES.KYC_REJECTED,
      title: 'Hồ sơ e-KYC bị từ chối',
      body: `Lý do: ${reason}. Vui lòng cập nhật và nộp lại hồ sơ.`,
      // B104: bấm thông báo mở đúng màn nộp lại e-KYC
      payload: { screen: 'kyc', route: '/kyc', reason },
    });
    const targetUser = this.userModel?.findById
      ? await this.userModel
          .findById(profile.user_id)
          .select('full_name phone')
          .lean()
          .exec()
          .catch(() => null)
      : null;
    await this.adminAuditService?.record({
      actor,
      action: 'kyc.reject',
      targetType: 'helper',
      targetId: String(profile.user_id),
      targetLabel: targetUser
        ? `${targetUser.full_name} (${targetUser.phone})`
        : String(profile.user_id),
      beforeSummary: { verification_status: prevStatus },
      afterSummary: { verification_status: VerificationStatus.REJECTED, rejection_reason: reason },
      note: reason,
    });
    // G4 (F8): che số tài khoản như HelpersService — không trả số đầy đủ.
    return maskHelperBankAccount(saved);
  }

  // ─── Jobs ─────────────────────────────────────────────────────────────────

  async getJobs(
    status?: string,
    search?: string,
    page = 1,
    limit = 20,
    atRisk?: boolean,
    from?: string,
    to?: string,
  ) {
    const query: Record<string, unknown> = {};
    if (status) query['status'] = status;
    // R7 watchdog: at_risk=true chỉ lấy đơn đang mang cờ nguy cơ kẹt.
    if (atRisk) query['at_risk_flags'] = { $exists: true, $ne: [] };
    const { fromDate, toDate } = parseVnDateRange(from, to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }
    if (search?.trim()) {
      const q = search.trim();
      const safeSearch = escapeRegex(q);
      const orClauses: Record<string, unknown>[] = [
        { title: { $regex: safeSearch, $options: 'i' } },
        { 'address.city': { $regex: safeSearch, $options: 'i' } },
        { 'address.district': { $regex: safeSearch, $options: 'i' } },
      ];
      if (Types.ObjectId.isValid(q)) {
        orClauses.push({ _id: new Types.ObjectId(q) });
      }
      if (this.userModel?.find) {
        try {
          const usersQ = this.userModel.find({
            $or: [
              { full_name: { $regex: safeSearch, $options: 'i' } },
              { phone: { $regex: safeSearch, $options: 'i' } },
            ],
          });
          if (typeof usersQ?.select === 'function') {
            const matched = await usersQ.select('_id').lean().exec();
            const uids = (matched || []).map((u: any) => u._id);
            if (uids.length > 0) {
              orClauses.push({ customer_id: { $in: uids } }, { helper_id: { $in: uids } });
            }
          }
        } catch {
          // Keep basic search if userModel mock lacks chaining
        }
      }
      query['$or'] = orClauses;
    }
    const skip = (page - 1) * limit;
    const [jobs, total] = await Promise.all([
      this.jobModel
        .find(query)
        .populate('customer_id', 'full_name phone')
        .populate('helper_id', 'full_name phone')
        .populate('service_id', 'name')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.jobModel.countDocuments(query).exec(),
    ]);

    // ADM-M1: Gắn thông tin contract (giá hợp đồng) cho từng job
    let jobsWithContract = jobs;
    if (this.contractModel && typeof this.contractModel.find === 'function') {
      const jobIds = jobs.map(j => j._id);
      const contracts = await this.contractModel
        .find({ job_id: { $in: jobIds } })
        .select('job_id total_price helper_receives platform_fee status')
        .lean()
        .exec();
      const contractByJob = new Map((contracts || []).map(c => [String(c.job_id), c]));
      jobsWithContract = jobs.map(j => {
        const jobObj = typeof (j as any).toObject === 'function' ? (j as any).toObject() : { ...j };
        jobObj.contract = contractByJob.get(String(j._id)) ?? null;
        return jobObj;
      });
    }

    return { jobs: jobsWithContract, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  async getJobById(jobId: string): Promise<any> {
    const job = await this.jobModel
      .findById(jobId)
      .populate('customer_id', 'full_name phone')
      .populate('helper_id', 'full_name phone')
      .populate('service_id', 'name')
      .populate('private_offer_helper_id', 'full_name phone')
      .populate('rejected_helper_ids', 'full_name phone')
      .populate('selected_quote_id')
      .lean()
      .exec();
    if (!job) throw new NotFoundException('Job không tồn tại');

    // A02: Populate thêm danh sách báo giá và hợp đồng cho Admin xem thanh toán
    const [quotes, contract] = await Promise.all([
      this.quoteModel
        ? this.quoteModel
            .find({ job_id: new Types.ObjectId(jobId) })
            .populate('helper_id', 'full_name phone')
            .sort({ created_at: -1 })
            .lean()
            .exec()
        : Promise.resolve([]),
      this.contractModel
        .findOne({ job_id: new Types.ObjectId(jobId) })
        .lean()
        .exec(),
    ]);

    // R13-B3: net_paid phải là tiền THỰC THU, không phải giá hợp đồng.
    // Trước đây computeNetPaidAmount (giá − giảm giá) được hiển thị như
    // "Khách đã trả" nên đơn UNPAID vẫn hiện 50.000₫. Lấy theo mẫu R12
    // ở jobs.service: min của giá hợp đồng và tổng đã thu thực tế.
    // Tiền mặt đi ngoài nền tảng nên getTotalPaidForJob trả 0 — chỉ tin
    // tiền mặt khi thợ đã xác nhận (helper_cash_confirmed); bảo hành 0₫.
    const contractNetPaid = computeNetPaidAmount(job as any, contract?.total_price);
    const isCashConfirmed =
      (job as any).payment_method === 'cash' && (job as any).helper_cash_confirmed === true;
    const actuallyPaidRaw = isCashConfirmed
      ? contractNetPaid
      : typeof this.paymentsService?.getTotalPaidForJob === 'function'
        ? await this.paymentsService.getTotalPaidForJob(jobId)
        : contractNetPaid;
    const actuallyPaid = Number.isFinite(actuallyPaidRaw) ? actuallyPaidRaw : contractNetPaid;
    const netPaid =
      (job as any).is_warranty === true ? 0 : Math.max(0, Math.min(contractNetPaid, actuallyPaid));
    // R13-B3 (review fix): getTotalPaidForJob đã TRỪ hoàn tiền (net) nên
    // max_refundable của đơn không-phải-tiền-mặt = netPaid luôn — trừ thêm
    // refunded_amount nữa là trừ 2 lần (50k đã trả, hoàn 20k → net 30k
    // nhưng max_refundable chỉ còn 10k). Tiền mặt thì khác: actuallyPaid
    // là giá hợp đồng GỘP (tiền mặt đi ngoài nền tảng, getTotalPaidForJob
    // trả 0) nên vẫn trừ refunded_amount 1 lần.
    const maxRefundable = isCashConfirmed
      ? Math.max(0, netPaid - ((job as any).refunded_amount || 0))
      : netPaid;

    return {
      ...job,
      quotes: quotes || [],
      contract: contract || null,
      net_paid: netPaid,
      max_refundable: maxRefundable,
    };
  }

  async updateJobStatus(
    jobId: string,
    status: string,
    note?: string,
    adminId?: string,
    actor?: AdminActor,
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');

    const contract = await this.contractModel.findOne({ job_id: new Types.ObjectId(jobId) }).exec();

    // F3: Kiểm tra đơn đã hoàn thành và đã giải ngân chưa
    const isDisbursed = async (jobDoc: JobDocument): Promise<boolean> => {
      if (!jobDoc.helper_id || !contract) return true;
      if (jobDoc.payment_method === 'cash') {
        const commTx = await this.transactionModel
          .findOne({
            job_id: jobDoc._id,
            user_id: jobDoc.helper_id,
            type: 'commission',
            status: 'success',
          })
          .exec();
        return Boolean(commTx);
      } else {
        const earningTx = await this.transactionModel
          .findOne({
            job_id: jobDoc._id,
            user_id: jobDoc.helper_id,
            type: 'earning',
            status: 'success',
          })
          .exec();
        return Boolean(earningTx);
      }
    };

    if (job.status === status) {
      if (status === JobStatus.COMPLETED) {
        const disbursed = await isDisbursed(job);
        if (disbursed) {
          return job;
        }
        // Chưa giải ngân -> Tiếp tục xuống khối COMPLETED để retry giải ngân
      } else {
        return job;
      }
    }

    const currentStatus = String(job.status || '');
    if (job.status !== status) {
      const allowed = ADMIN_JOB_STATUS_TRANSITIONS[currentStatus] || [];
      if (!allowed.includes(status)) {
        throw new BadRequestException(
          `Không thể chuyển trạng thái từ "${currentStatus}" sang "${status}". Chuyển đổi trạng thái không hợp lệ.`,
        );
      }
    }

    // F2 & F3 & I4: Nhánh COMPLETED
    if (status === JobStatus.COMPLETED) {
      const isCash = job.payment_method === 'cash';
      const isWarranty = !!job.is_warranty;
      const origContractStatus = contract?.status;
      const origContractCompletedAt = contract?.completed_at;

      // F2 & I4: Kiểm tra tiền mặt & UNPAID TRƯỚC LẦN LƯU ĐẦU TIÊN
      // B10 (R10): giống gate P0-4 ở approveCompletion — CHỈ
      // helper_cash_confirmed mới mở gate; giao dịch tiền mặt do khách
      // bấm trả không thay thế được xác nhận của thợ.
      if (job.helper_id) {
        if (isCash && !isWarranty) {
          if (job.helper_cash_confirmed !== true) {
            throw new BadRequestException(
              'Thợ chưa xác nhận đã nhận tiền mặt từ khách. Không thể hoàn thành đơn tiền mặt.',
            );
          }
        } else if (!isWarranty && job.payment_status !== PaymentStatus.PAID) {
          throw new BadRequestException(
            'Đơn hàng chưa được thanh toán thành công, không thể chuyển sang hoàn thành',
          );
        }
        if (!contract) {
          throw new BadRequestException(
            'Đơn hàng có thợ phụ trách nhưng không có hợp đồng, không thể hoàn thành',
          );
        }
      }

      // F3: Atomic claim để chống 2 admin hoàn thành trùng
      let claimedJob: JobDocument | null = null;
      if (job.status !== JobStatus.COMPLETED) {
        const updateSet: any = {
          status: JobStatus.COMPLETED,
          completed_at: new Date(),
        };
        // F2: Đơn cash admin hoàn thành khi đã xác nhận nhận tiền thì set payment_status=PAID như luồng khách
        if (isCash && !isWarranty) {
          updateSet.payment_status = PaymentStatus.PAID;
        }

        claimedJob = await this.jobModel
          .findOneAndUpdate(
            { _id: job._id, status: job.status },
            {
              $set: updateSet,
              $push: {
                events: {
                  status: JobStatus.COMPLETED,
                  note: note || `Admin can thiệp thủ công: chuyển trạng thái sang ${status}`,
                  actor_id:
                    adminId && Types.ObjectId.isValid(adminId)
                      ? new Types.ObjectId(adminId)
                      : (job.customer_id as any) || new Types.ObjectId(),
                  actor_role: 'admin',
                  timestamp: new Date(),
                },
              },
            },
            { new: true },
          )
          .exec();

        if (!claimedJob) {
          throw new ConflictException('Công việc đã được cập nhật trạng thái bởi thao tác khác');
        }

        if (contract) {
          contract.status = ContractStatus.COMPLETED;
          contract.completed_at = new Date();
          await contract.save();
        }
      } else {
        claimedJob = job;
      }

      // F3: Giải ngân với rollback nếu giải ngân lỗi
      try {
        if (contract && claimedJob.helper_id) {
          if (isCash && !isWarranty) {
            await this.paymentsService?.deductCommissionForCashJob?.(
              String(claimedJob.helper_id),
              jobId,
              contract.platform_fee,
              contract.helper_receives,
            );
          } else if (isWarranty) {
            if (contract.helper_receives > 0) {
              await this.paymentsService?.creditHelper?.(
                String(claimedJob.helper_id),
                jobId,
                contract.helper_receives,
              );
            }
          } else if (claimedJob.payment_status === PaymentStatus.PAID) {
            const payout = contract.helper_receives;
            if (payout > 0) {
              await this.paymentsService?.creditHelper?.(
                String(claimedJob.helper_id),
                jobId,
                payout,
              );
            }
          }
        }
      } catch (disburseErr: any) {
        this.logger.error(
          `F3: Giải ngân lỗi khi admin hoàn thành đơn ${jobId}: ${disburseErr?.message ?? disburseErr}`,
        );
        // Rollback nếu đơn vừa được claim sang COMPLETED (L1 & L2: dùng $unset nếu completed_at gốc là null/undefined)
        if (job.status !== JobStatus.COMPLETED) {
          const jobUpdate: Record<string, any> = {
            $set: {
              status: job.status,
              payment_status: job.payment_status,
            },
            $pull: {
              events: {
                note: note || `Admin can thiệp thủ công: chuyển trạng thái sang ${status}`,
              },
            },
          };
          if (job.completed_at != null) {
            jobUpdate.$set.completed_at = job.completed_at;
          } else {
            jobUpdate.$unset = { completed_at: '' };
          }

          await this.jobModel
            .updateOne({ _id: job._id }, jobUpdate)
            .exec()
            .catch(rErr => {
              this.logger.error(
                `Rollback trạng thái đơn ${jobId} thất bại: ${rErr?.message ?? rErr}`,
              );
            });
          if (contract && origContractStatus !== undefined) {
            const contractUpdate: Record<string, any> = {
              $set: { status: origContractStatus },
            };
            if (origContractCompletedAt != null) {
              contractUpdate.$set.completed_at = origContractCompletedAt;
            } else {
              contractUpdate.$unset = { completed_at: '' };
            }

            await this.contractModel
              .updateOne({ _id: contract._id }, contractUpdate)
              .exec()
              .catch(() => undefined);
            contract.status = origContractStatus;
            contract.completed_at = origContractCompletedAt;
          }
        }
        throw disburseErr;
      }

      if (claimedJob.helper_id) {
        await this.jobsService.setHelperBusy(claimedJob.helper_id, false);
      }
      this.jobsService.emitJobStatusChange(claimedJob);
      this.jobsService.emitJobCompleted(claimedJob);
      if (!claimedJob.review_reminder_sent) {
        const hasReviewed = await this.reviewModel.exists({ job_id: claimedJob._id });
        if (!hasReviewed) {
          await this.notificationsService
            .create({
              userId: String(claimedJob.customer_id),
              type: NOTIFICATION_TYPES.JOB_COMPLETED,
              title: '⭐ Đánh giá dịch vụ',
              body: `Công việc "${claimedJob.title}" đã hoàn thành. Hãy để lại đánh giá cho thợ nhé!`,
              payload: { job_id: String(claimedJob._id) },
            })
            .catch(() => undefined);
          await this.jobModel.updateOne({ _id: claimedJob._id }, { review_reminder_sent: true });
        }
      }
      await this.adminAuditService?.record({
        actor: actor ?? (adminId ? { sub: adminId } : undefined),
        action: 'job.update_status',
        targetType: 'job',
        targetId: String(claimedJob._id),
        targetLabel: claimedJob.title,
        beforeSummary: { status: currentStatus },
        afterSummary: { status: claimedJob.status },
        note,
      });
      return claimedJob;
    }

    // Các trạng thái khác (CANCELLED, REFUNDED, v.v.)
    job.status = status as any;
    if (status === JobStatus.CANCELLED) {
      if (adminId && Types.ObjectId.isValid(adminId)) {
        job.cancelled_by = new Types.ObjectId(adminId);
      }
      job.cancelled_by_role = 'admin';
    }
    job.events.push({
      status: status as any,
      note: note || `Admin can thiệp thủ công: chuyển trạng thái sang ${status}`,
      actor_id:
        adminId && Types.ObjectId.isValid(adminId)
          ? new Types.ObjectId(adminId)
          : (job.customer_id as any) || new Types.ObjectId(),
      actor_role: 'admin',
      timestamp: new Date(),
    });
    await job.save();

    if (contract) {
      if (status === JobStatus.CANCELLED || status === JobStatus.REFUNDED) {
        contract.status = ContractStatus.CANCELLED;
        await contract.save();
      }
    }

    if (status === JobStatus.CANCELLED || status === JobStatus.REFUNDED) {
      let refundDone = false;
      if (job.payment_status === PaymentStatus.PAID && job.payment_method !== 'cash') {
        const netPaid = computeNetPaidAmount(job, contract?.total_price);
        if (netPaid > 0) {
          let refundedSoFar = 0;
          if (typeof this.paymentsService?.getTotalRefundedForJob === 'function') {
            refundedSoFar = await this.paymentsService.getTotalRefundedForJob(jobId);
          } else if (typeof this.paymentsService?.hasSuccessfulRefund === 'function') {
            refundedSoFar = (await this.paymentsService.hasSuccessfulRefund(jobId)) ? netPaid : 0;
          }
          const remainingRefund = Math.max(0, netPaid - refundedSoFar);
          if (remainingRefund > 0) {
            await this.paymentsService?.refundCustomer?.(
              String(job.customer_id),
              jobId,
              remainingRefund,
              note || `Admin can thiệp chuyển trạng thái sang ${status}`,
            );
            refundedSoFar += remainingRefund;
          }
          if (refundedSoFar >= netPaid) {
            refundDone = true;
          }
        }
      }
      // R2 & N4: Chỉ đánh dấu REFUNDED nếu tiền thực tế đã được hoàn trả đủ, đơn UNPAID hoặc cash giữ nguyên
      if (refundDone) {
        job.payment_status = PaymentStatus.REFUNDED;
        await job.save();
      }
    }

    // Đồng bộ trạng thái bận của thợ khi chuyển sang trạng thái kết thúc (completed, refunded, cancelled)
    if (
      job.helper_id &&
      [JobStatus.COMPLETED, JobStatus.REFUNDED, JobStatus.CANCELLED].includes(status as JobStatus)
    ) {
      await this.jobsService.setHelperBusy(job.helper_id, false);
    }

    // Gửi tín hiệu realtime
    this.jobsService.emitJobStatusChange(job);
    if (status === JobStatus.COMPLETED) {
      this.jobsService.emitJobCompleted(job);
      // A81: Đơn do admin hoàn thành -> gửi nhắc đánh giá cho khách nếu chưa gửi và chưa đánh giá
      if (!job.review_reminder_sent) {
        const hasReviewed = await this.reviewModel.exists({ job_id: job._id });
        if (!hasReviewed) {
          job.review_reminder_sent = true;
          await job.save();
          await this.notificationsService
            .create({
              userId: String(job.customer_id),
              type: NOTIFICATION_TYPES.JOB_COMPLETED,
              title: 'Đánh giá dịch vụ',
              body: `Công việc "${job.title}" đã hoàn thành. Hãy chia sẻ đánh giá của bạn về chất lượng dịch vụ!`,
              payload: { job_id: String(job._id) },
            })
            .catch(() => undefined);
        }
      }
    } else if (status === JobStatus.CANCELLED) {
      // G5: Admin hủy đơn thì khôi phục voucher + điểm giống hệt cancelJob
      if (this.jobsService && typeof this.jobsService.restoreJobBenefitsOnCancel === 'function') {
        await this.jobsService.restoreJobBenefitsOnCancel(job).catch(err => {
          this.logger.error(
            `G5: Lỗi khôi phục voucher/điểm khi admin hủy đơn ${jobId}: ${err?.message ?? err}`,
          );
        });
      }
      this.jobsService.emitJobCancelled(job, note);
    }

    await this.adminAuditService?.record({
      actor: actor ?? (adminId ? { sub: adminId } : undefined),
      action: 'job.update_status',
      targetType: 'job',
      targetId: String(job._id),
      targetLabel: job.title,
      beforeSummary: { status: currentStatus },
      afterSummary: { status: job.status, payment_status: job.payment_status },
      note,
    });

    return job;
  }

  /**
   * Đồng bộ lại trạng thái bận cho toàn bộ thợ đang có status = BUSY:
   * Đếm số đơn đang hoạt động (confirmed, helper_on_the_way, helper_arrived, in_progress, pending_review).
   * Nếu không còn đơn nào (count === 0) -> chuyển về ONLINE.
   * Nếu còn đơn -> giữ nguyên BUSY.
   */
  async syncAllHelpersBusyStatus(): Promise<{
    total_checked: number;
    released_to_online: number;
    remained_busy: number;
    details: Array<{
      helper_id: string;
      user_id: string;
      full_name?: string;
      phone?: string;
      active_jobs_count: number;
      old_status: string;
      new_status: string;
    }>;
  }> {
    const busyHelpers = await this.helperModel
      .find({ status: HelperStatus.BUSY })
      .populate('user_id', 'full_name phone')
      .exec();

    let releasedCount = 0;
    let remainedCount = 0;
    const details: Array<{
      helper_id: string;
      user_id: string;
      full_name?: string;
      phone?: string;
      active_jobs_count: number;
      old_status: string;
      new_status: string;
    }> = [];

    for (const helper of busyHelpers) {
      const helperUserId = (helper.user_id as any)?._id || helper.user_id;
      const activeCount = await this.jobModel.countDocuments({
        helper_id: helperUserId,
        status: { $in: ACTIVE_HELPER_JOB_STATUSES },
      });

      if (activeCount === 0) {
        helper.status = HelperStatus.ONLINE;
        await helper.save();
        await this.jobsService.setHelperBusy(helperUserId, false);
        releasedCount++;
        details.push({
          helper_id: String(helper._id),
          user_id: String(helperUserId),
          full_name: (helper.user_id as any)?.full_name,
          phone: (helper.user_id as any)?.phone,
          active_jobs_count: 0,
          old_status: HelperStatus.BUSY,
          new_status: HelperStatus.ONLINE,
        });
      } else {
        remainedCount++;
        details.push({
          helper_id: String(helper._id),
          user_id: String(helperUserId),
          full_name: (helper.user_id as any)?.full_name,
          phone: (helper.user_id as any)?.phone,
          active_jobs_count: activeCount,
          old_status: HelperStatus.BUSY,
          new_status: HelperStatus.BUSY,
        });
      }
    }

    return {
      total_checked: busyHelpers.length,
      released_to_online: releasedCount,
      remained_busy: remainedCount,
      details,
    };
  }

  /**
   * Đồng bộ trạng thái bận cho 1 thợ cụ thể theo user_id:
   */
  async syncSingleHelperBusyStatus(userId: string) {
    const helper = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(userId) })
      .populate('user_id', 'full_name phone')
      .exec();
    if (!helper) throw new NotFoundException('Hồ sơ thợ không tồn tại');

    const activeCount = await this.jobModel.countDocuments({
      helper_id: new Types.ObjectId(userId),
      status: { $in: ACTIVE_HELPER_JOB_STATUSES },
    });

    const oldStatus = helper.status;
    let newStatus = oldStatus;

    if (activeCount === 0 && helper.status === HelperStatus.BUSY) {
      helper.status = HelperStatus.ONLINE;
      await helper.save();
      await this.jobsService.setHelperBusy(userId, false);
      newStatus = HelperStatus.ONLINE;
    }

    return {
      helper_id: String(helper._id),
      user_id: userId,
      full_name: (helper.user_id as any)?.full_name,
      phone: (helper.user_id as any)?.phone,
      active_jobs_count: activeCount,
      old_status: oldStatus,
      new_status: newStatus,
    };
  }

  async directRefund(
    jobId: string,
    amount: number,
    reason: string,
    adminId?: string,
    actor?: AdminActor,
  ) {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (!amount || amount <= 0) throw new BadRequestException('Số tiền hoàn phải lớn hơn 0');

    // A73: Chỉ hoàn tiền cho đơn đã thanh toán
    if (job.payment_status !== PaymentStatus.PAID) {
      throw new BadRequestException('Chỉ có thể hoàn tiền cho đơn đã thu tiền (PAID)');
    }

    // R15 (API-M4): Chặn hoàn đơn thanh toán tiền mặt (như resolveDispute và cancelJob đã làm)
    if (job.payment_method === 'cash') {
      throw new BadRequestException(
        'Đơn hàng thanh toán tiền mặt không thể hoàn tiền điện tử vào ví',
      );
    }

    const contract = await this.contractModel.findOne({ job_id: job._id }).exec();
    const contractNetPaid = computeNetPaidAmount(job, contract?.total_price);
    const actuallyPaidRaw =
      typeof this.paymentsService?.getTotalPaidForJob === 'function'
        ? await this.paymentsService.getTotalPaidForJob(String(job._id))
        : contractNetPaid;
    const actuallyPaid = Number.isFinite(actuallyPaidRaw) ? actuallyPaidRaw : contractNetPaid;
    const netPaid = Math.max(0, Math.min(contractNetPaid, actuallyPaid));

    // Tính tổng số tiền đã hoàn trước đó cho đơn này
    const previousRefunds = await this.transactionModel
      .find({
        job_id: job._id,
        type: 'refund',
        status: 'success',
      })
      .exec();
    const totalRefundedTxs = previousRefunds.reduce((sum, tx) => sum + (tx.amount || 0), 0);
    const currentRefunded = Math.max(job.refunded_amount || 0, totalRefundedTxs);
    const maxRefundable = Math.max(0, netPaid - currentRefunded);

    if (amount > maxRefundable) {
      throw new BadRequestException(
        `Số tiền hoàn (${amount.toLocaleString('vi-VN')}₫) vượt quá số tiền khách thực trả còn lại (tối đa có thể hoàn: ${maxRefundable.toLocaleString('vi-VN')}₫)`,
      );
    }

    // P0-2: Claim nguyên tử phần tiền hoàn trên job để chống 2 lần hoàn song song vượt netPaid
    if ((job.refunded_amount || 0) < totalRefundedTxs) {
      await this.jobModel
        .updateOne({ _id: job._id }, { $set: { refunded_amount: totalRefundedTxs } })
        .exec();
    }

    const updatedJob = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          $expr: {
            $lte: [{ $add: [{ $ifNull: ['$refunded_amount', 0] }, amount] }, netPaid],
          },
        },
        {
          $inc: { refunded_amount: amount },
        },
        { new: true },
      )
      .exec();

    if (!updatedJob) {
      throw new BadRequestException(
        `Không thể hoàn tiền: xung đột hoàn tiền song song hoặc số tiền hoàn vượt quá số tiền khách thực trả còn lại`,
      );
    }

    // P0-2: Gọi paymentsService.refundCustomer để xử lý hoàn tiền đúng bản chất nguồn tiền (simulated -> simulated_balance, real -> balance)
    let refundTx: any;
    try {
      refundTx = await this.paymentsService.refundCustomer(
        String(job.customer_id),
        jobId,
        amount,
        `Admin hoàn tiền trực tiếp cho đơn #${jobId.slice(-6)}: ${reason}`,
      );
    } catch (refundErr) {
      // Rollback claimed amount on failure
      await this.jobModel
        .updateOne({ _id: job._id }, { $inc: { refunded_amount: -amount } })
        .exec();
      throw refundErr;
    }

    // Ghi event vào đơn và cập nhật payment_status sang REFUNDED nếu đã hoàn 100%
    const isFullyRefunded = (updatedJob.refunded_amount || 0) >= netPaid;
    await this.jobModel
      .updateOne(
        { _id: job._id },
        {
          ...(isFullyRefunded ? { payment_status: PaymentStatus.REFUNDED } : {}),
          $push: {
            events: {
              status: job.status,
              note: `Admin hoàn tiền trực tiếp ${amount.toLocaleString('vi-VN')}₫ vào ví khách hàng. Lý do: ${reason}`,
              actor_id:
                adminId && Types.ObjectId.isValid(adminId)
                  ? new Types.ObjectId(adminId)
                  : (job.customer_id as any) || new Types.ObjectId(),
              actor_role: 'admin',
              timestamp: new Date(),
            },
          },
        },
      )
      .exec();

    await this.notificationsService
      .create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.REFUND_RECEIVED,
        title: 'Hoàn tiền vào ví Green House',
        body: `Bạn đã nhận được khoản hoàn tiền ${amount.toLocaleString('vi-VN')}₫ cho đơn hàng #${jobId.slice(-6)}.`,
        payload: { job_id: jobId },
      })
      .catch(() => undefined);

    await this.adminAuditService?.record({
      actor: actor ?? (adminId ? { sub: adminId } : undefined),
      action: 'job.refund',
      targetType: 'job',
      targetId: jobId,
      targetLabel: job.title,
      beforeSummary: { refunded_amount: currentRefunded, payment_status: job.payment_status },
      afterSummary: {
        refunded_amount: updatedJob.refunded_amount,
        refund_delta: amount,
        payment_status: isFullyRefunded ? PaymentStatus.REFUNDED : job.payment_status,
      },
      note: reason,
    });

    return {
      success: true,
      amount,
      job_id: jobId,
      balance_after: refundTx.balance_after,
      simulated: !!refundTx.metadata?.simulated,
    };
  }

  // ─── Targeted / Broadcast Notification ────────────────────────────────────

  async broadcastNotification(
    title: string,
    body: string,
    actor?: AdminActor,
  ): Promise<{ sent: number; batch_id?: string }> {
    return this.sendAdminNotification({ title, body, audience: 'all' }, actor);
  }

  async sendAdminNotification(
    dto: {
      title: string;
      body: string;
      audience?: 'all' | 'customers' | 'helpers' | 'user';
      target_user_id?: string;
    },
    actor?: AdminActor,
  ): Promise<{
    sent: number;
    batch_id?: string;
    audience: 'all' | 'customers' | 'helpers' | 'user';
    target_user?: { _id: string; full_name: string; phone: string } | null;
  }> {
    const audience = dto.audience || 'all';
    let userIds: Types.ObjectId[] = [];
    let targetUserSummary: { _id: string; full_name: string; phone: string } | null = null;

    if (audience === 'user') {
      if (!dto.target_user_id || !Types.ObjectId.isValid(dto.target_user_id)) {
        throw new BadRequestException('Vui lòng chọn người nhận hợp lệ khi gửi cá nhân');
      }
      const user = await this.userModel
        .findOne({ _id: new Types.ObjectId(dto.target_user_id), is_deleted: false })
        .select('_id full_name phone status')
        .lean()
        .exec();
      if (!user) throw new NotFoundException('Người nhận không tồn tại');
      if (user.status === UserStatus.SUSPENDED) {
        throw new BadRequestException('Không thể gửi thông báo tới tài khoản đang bị khóa');
      }
      userIds = [user._id as Types.ObjectId];
      targetUserSummary = {
        _id: String(user._id),
        full_name: user.full_name,
        phone: user.phone,
      };
    } else if (audience === 'helpers') {
      const helperUsers = await this.userModel
        .find({
          is_deleted: false,
          status: { $ne: UserStatus.SUSPENDED },
          roles: UserRole.HELPER,
        })
        .select('_id')
        .lean()
        .exec();
      userIds = helperUsers.map(u => u._id as Types.ObjectId);
    } else if (audience === 'customers') {
      const customerUsers = await this.userModel
        .find({
          is_deleted: false,
          status: { $ne: UserStatus.SUSPENDED },
          roles: UserRole.CUSTOMER,
        })
        .select('_id')
        .lean()
        .exec();
      userIds = customerUsers.map(u => u._id as Types.ObjectId);
    } else {
      const users = await this.userModel
        .find({ is_deleted: false, status: { $ne: UserStatus.SUSPENDED } })
        .select('_id')
        .exec();
      userIds = users.map(u => u._id as Types.ObjectId);
    }

    const batchId = new Types.ObjectId().toString();
    const res = await this.notificationsService.broadcastAll(
      userIds,
      dto.title,
      dto.body,
      batchId,
      {
        source: 'admin',
        audience,
        ...(targetUserSummary
          ? {
              target_user_id: targetUserSummary._id,
              target_user_name: targetUserSummary.full_name,
              target_user_phone: targetUserSummary.phone,
            }
          : {}),
      },
    );

    await this.adminAuditService?.record({
      actor,
      action: 'notification.send',
      targetType: 'notification',
      targetId: res.batch_id ?? batchId,
      targetLabel:
        audience === 'user' && targetUserSummary
          ? `${targetUserSummary.full_name} (${targetUserSummary.phone})`
          : audience,
      beforeSummary: null,
      afterSummary: {
        title: dto.title,
        audience,
        sent: res.sent,
        target_user: targetUserSummary,
      },
    });

    return {
      sent: res.sent,
      batch_id: res.batch_id,
      audience,
      target_user: targetUserSummary,
    };
  }

  // B83: đếm thợ đang hoạt động — dùng chung điều kiện với getHelpers():
  // loại trừ hồ sơ đã xoá mềm (deleted_at != null) và thợ không còn tài khoản hoạt động (is_deleted: false).
  private async getActiveHelperBaseFilter(): Promise<Record<string, unknown>> {
    const activeIds = await this.getActiveNonDeletedUserIds();
    if (activeIds !== null) {
      return { deleted_at: null, user_id: { $in: activeIds } };
    }
    const deletedUsers = await this.userModel
      .find({ is_deleted: true })
      .select('_id')
      .lean()
      .exec();
    const deletedIds = (deletedUsers || []).map(u => u._id);
    return {
      deleted_at: null,
      ...(deletedIds.length ? { user_id: { $nin: deletedIds } } : {}),
    };
  }

  private async countActiveHelpers(): Promise<number> {
    const baseFilter = await this.getActiveHelperBaseFilter();
    return this.helperModel.countDocuments(baseFilter).exec();
  }

  // ─── Dashboard stats ──────────────────────────────────────────────────────

  async getDashboardStats(from?: string, to?: string) {
    // T1: Tính startOfDay và startOfMonth theo múi giờ Việt Nam Asia/Ho_Chi_Minh (UTC+7)
    const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const vnDateStr = `${vnNow.getUTCFullYear()}-${String(vnNow.getUTCMonth() + 1).padStart(2, '0')}-${String(vnNow.getUTCDate()).padStart(2, '0')}`;
    const vnMonthStr = `${vnNow.getUTCFullYear()}-${String(vnNow.getUTCMonth() + 1).padStart(2, '0')}-01`;
    const startOfDay = new Date(`${vnDateStr}T00:00:00+07:00`);
    const startOfMonth = new Date(`${vnMonthStr}T00:00:00+07:00`);

    const { fromDate, toDate } = parseVnDateRange(from, to);
    const createdRange: Record<string, Date> = {};
    if (fromDate) createdRange['$gte'] = fromDate;
    if (toDate) createdRange['$lte'] = toDate;
    const hasRange = Boolean(fromDate || toDate);

    const activeHelperBase = await this.getActiveHelperBaseFilter();

    const [
      totalUsers,
      totalHelpers,
      approvedHelpers,
      onlineHelpers,
      totalJobs,
      todayJobs,
      monthJobs,
      activeJobs,
      completedJobs,
      pendingJobs,
      disputedJobs,
      pendingKyc,
      pendingWithdrawals,
    ] = await Promise.all([
      this.userModel
        .countDocuments({
          is_deleted: false,
          ...(hasRange ? { created_at: createdRange } : {}),
        })
        .exec(),
      this.helperModel.countDocuments(activeHelperBase).exec(),
      this.helperModel
        .countDocuments({
          ...activeHelperBase,
          verification_status: VerificationStatus.APPROVED,
        })
        .exec(),
      this.helperModel
        .countDocuments({
          ...activeHelperBase,
          status: HelperStatus.ONLINE,
        })
        .exec(),
      this.jobModel.countDocuments(hasRange ? { created_at: createdRange } : {}).exec(),
      this.jobModel.countDocuments({ created_at: { $gte: startOfDay } }).exec(),
      this.jobModel.countDocuments({ created_at: { $gte: startOfMonth } }).exec(),
      // B84: đơn đang hoạt động = chưa xong và chưa huỷ (loại trừ completed,
      // cancelled, expired, refunded — kể cả pending_review/disputed còn dở)
      this.jobModel
        .countDocuments({
          status: { $nin: ['completed', 'cancelled', 'expired', 'refunded'] },
          ...(hasRange ? { created_at: createdRange } : {}),
        })
        .exec(),
      this.jobModel
        .countDocuments({
          status: 'completed',
          ...(hasRange ? { created_at: createdRange } : {}),
        })
        .exec(),
      this.jobModel.countDocuments({ status: 'receiving_quotes' }).exec(),
      this.jobModel.countDocuments({ status: 'disputed' }).exec(),
      this.helperModel
        .countDocuments({
          ...activeHelperBase,
          verification_status: VerificationStatus.PENDING,
        })
        .exec(),
      this.withdrawalModel.countDocuments({ status: 'pending' }).exec(),
    ]);

    const pendingActionsCount = pendingJobs + disputedJobs + pendingKyc + pendingWithdrawals;

    return {
      users: { total: totalUsers },
      helpers: {
        total: totalHelpers,
        approved: approvedHelpers,
        online: onlineHelpers,
        pending_kyc: pendingKyc,
      },
      jobs: {
        total: totalJobs,
        today: todayJobs,
        this_month: monthJobs,
        active: activeJobs,
        completed: completedJobs,
        pending: pendingJobs,
        disputed: disputedJobs,
      },
      pending_actions_count: pendingActionsCount,
      pending_withdrawals: pendingWithdrawals,
    };
  }

  // ─── SOS Backup: giám sát & sổ phạt ───────────────────────────────────────

  /** Các yêu cầu SOS đã bị gắn cờ cần admin chú ý (admin_attention = true), mới nhất trước */
  async getFlaggedSosRequests(page = 1, limit = 20) {
    const query = { admin_attention: true };
    const skip = (page - 1) * limit;
    const [requests, total] = await Promise.all([
      this.sosModel
        .find(query)
        .populate('job_id', 'title status payment_status payment_method')
        .populate('customer_id', 'full_name phone')
        .populate('original_helper_id', 'full_name phone')
        .populate('replacement_helper_id', 'full_name phone')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.sosModel.countDocuments(query).exec(),
    ]);
    return { requests, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  /**
   * R12 (mục 6): Nhật ký SOS đầy đủ — MỌI yêu cầu SOS Backup, mới nhất
   * trước, lọc theo trạng thái / thợ gốc nếu có. Danh sách /sos trước đây
   * chỉ có hàng đợi "cần chú ý" (admin_attention = true) nên các yêu cầu
   * S2/S3 (đã xử lý, đã thay thợ, đã hủy...) biến mất khỏi tầm mắt admin
   * ngay khi gỡ cờ — nhật ký này là nơi duy nhất xem lại lịch sử SOS.
   * Chỉ đọc, không đổi trạng thái hay business logic SOS nào.
   */
  async getSosBackupHistory(status?: string, helperId?: string, page = 1, limit = 20) {
    const query: Record<string, unknown> = {};
    if (status) query['status'] = status;
    if (helperId) {
      if (!Types.ObjectId.isValid(helperId)) {
        throw new BadRequestException('helper_id không hợp lệ');
      }
      query['original_helper_id'] = new Types.ObjectId(helperId);
    }
    const skip = (page - 1) * limit;
    const [requests, total] = await Promise.all([
      this.sosModel
        .find(query)
        .populate('job_id', 'title status payment_status payment_method')
        .populate('customer_id', 'full_name phone')
        .populate('original_helper_id', 'full_name phone')
        .populate('replacement_helper_id', 'full_name phone')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.sosModel.countDocuments(query).exec(),
    ]);
    return { requests, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  /** Sổ sự kiện phạt hủy đơn của thợ (lọc theo helper_id / trạng thái nếu có), mới nhất trước */
  async getHelperPenaltyEvents(helperId?: string, status?: string, page = 1, limit = 20) {
    const query: Record<string, unknown> = {};
    if (helperId) {
      if (!Types.ObjectId.isValid(helperId)) {
        throw new BadRequestException('helper_id không hợp lệ');
      }
      query['helper_id'] = new Types.ObjectId(helperId);
    }
    if (status) query['status'] = status;
    const skip = (page - 1) * limit;
    const [events, total] = await Promise.all([
      this.penaltyEventModel
        .find(query)
        .populate('helper_id', 'full_name phone')
        .populate('job_id', 'title status')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.penaltyEventModel.countDocuments(query).exec(),
    ]);
    // R12 (mục 25): performance_score_after trên sự kiện là ẢNH CHỤP lúc ghi
    // (điểm ngay sau lần hủy đó) — sẽ lệch với điểm thợ thấy HIỆN TẠI khi thợ
    // hủy thêm / được đánh giá sau đó. Kèm điểm hiện tại (cùng snapshot
    // HelperProfile.performance_score mà thợ thấy ở màn SOS) để admin đối
    // soát đúng 1 số, thay vì đọc ảnh chụp cũ như điểm hiện tại.
    // helper_id đã populate thành User doc → lấy _id; chưa populate thì
    // chính nó là ObjectId (String(doc) trực tiếp ra '[object Object]').
    const helperKeyOf = (raw: unknown): string => {
      const obj = raw as { _id?: unknown } | null;
      const id = obj && typeof obj === 'object' && '_id' in obj && obj._id != null ? obj._id : raw;
      return String(id ?? '');
    };
    const helperObjectIds = [...new Set(events.map(ev => helperKeyOf(ev.helper_id)))].filter(
      id => id && Types.ObjectId.isValid(id),
    );
    const profiles = helperObjectIds.length
      ? await this.helperModel
          .find({ user_id: { $in: helperObjectIds.map(id => new Types.ObjectId(id)) } })
          .exec()
      : [];
    const scoreByHelperId = new Map(profiles.map(p => [String(p.user_id), p] as const));
    const eventsWithCurrentScore: Record<string, unknown>[] = events.map(ev => {
      const profile = scoreByHelperId.get(helperKeyOf(ev.helper_id));
      const plain: Record<string, unknown> =
        typeof (ev as unknown as { toObject?: () => unknown }).toObject === 'function'
          ? (ev as unknown as { toObject: () => Record<string, unknown> }).toObject()
          : { ...(ev as unknown as Record<string, unknown>) };
      return {
        ...plain,
        helper_current_score: profile?.performance_score ?? null,
        helper_current_penalty_points: profile?.penalty_points ?? null,
        helper_score_updated_at: profile?.score_updated_at ?? null,
      };
    });
    return {
      events: eventsWithCurrentScore,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    };
  }

  /**
   * Miễn 1 sự kiện phạt: sự kiện chuyển status 'waived' (kèm người duyệt, thời
   * điểm, lý do) và điểm thợ được tính lại KHÔNG còn sự kiện này.
   *
   * Cách điểm được tính (helper-score.ts): điểm phạt suy ra từ SỐ MỐC HỦY
   * trong HelperProfile.cancellation_timestamps ở cửa sổ trượt 7 ngày — mọi
   * nơi đọc điểm (snapshot trên hồ sơ, chi phí Hungarian của SOS Backup tính
   * trực tiếp từ cùng danh sách mốc này) đều suy ra từ đó. Vì vậy miễn phạt =
   * gỡ đúng 1 mốc hủy tương ứng khỏi danh sách (mốc gần nhất với thời điểm
   * ghi sự kiện — chính là lần hủy đã sinh ra sự kiện này) rồi tính lại
   * snapshot. Sự kiện đã waived thì không còn mốc nào bị gỡ thêm và không còn
   * được tính ở bất kỳ đường đọc nào — nhất quán theo cấu trúc dữ liệu.
   *
   * Idempotent: claim nguyên tử `status != 'waived'` — chỉ lần miễn đầu tiên
   * mới gỡ mốc + tính lại điểm; gọi lại trả về nguyên trạng (already_waived).
   * Số liệu lịch sử trên sự kiện (points_deducted…) KHÔNG bị sửa.
   */
  async waivePenaltyEvent(adminId: string, eventId: string, reason: string, actor?: AdminActor) {
    if (!Types.ObjectId.isValid(eventId)) {
      throw new BadRequestException('event_id không hợp lệ');
    }
    const now = new Date();
    const claimed = await this.penaltyEventModel
      .findOneAndUpdate(
        { _id: new Types.ObjectId(eventId), status: { $ne: 'waived' } },
        {
          $set: {
            status: 'waived',
            waived_by: new Types.ObjectId(adminId),
            waived_at: now,
            waive_reason: reason,
          },
        },
        { new: true },
      )
      .exec();

    if (!claimed) {
      const existing = await this.penaltyEventModel.findById(eventId).exec();
      if (!existing) throw new NotFoundException('Sự kiện phạt không tồn tại');
      return {
        event: existing,
        helper_score: await this.currentScoreSummary(String(existing.helper_id)),
        already_waived: true,
      };
    }

    const helperScore = await this.recomputeScoreAfterWaive(claimed, now);
    await this.adminAuditService?.record({
      actor: actor ?? { sub: adminId },
      action: 'penalty.waive',
      targetType: 'helper',
      targetId: String(claimed.helper_id),
      targetLabel: `Miễn phạt #${String(claimed._id).slice(-6)}`,
      beforeSummary: { status: 'active' },
      afterSummary: { status: 'waived', new_score: helperScore?.total ?? null },
      note: reason,
    });
    return { event: claimed, helper_score: helperScore, already_waived: false };
  }

  /** Tính lại điểm từ hồ sơ hiện tại (dùng cho đường đã-miễn: chỉ đọc, không sửa) */
  private async currentScoreSummary(helperId: string): Promise<HelperScoreResult | null> {
    const profile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .exec();
    if (!profile) return null;
    const config = helperScoreConfigFromEnv(key => process.env[key]);
    const now = new Date();
    const helperCancels = await countHelperSelfCancellations(this.jobModel, helperId);
    return computeHelperScore(
      helperScoreInputFromProfile(
        profile,
        countCancellationsInWindow(profile.cancellation_timestamps ?? [], now, config.windowDays),
        helperCancels,
      ),
      config,
    );
  }

  /** Gỡ mốc hủy của sự kiện vừa miễn khỏi hồ sơ + tính lại snapshot điểm (giống record-cancellation.ts) */
  private async recomputeScoreAfterWaive(
    event: HelperPenaltyEventDocument,
    now: Date,
  ): Promise<HelperScoreResult | null> {
    // R13-N4: dùng chung util gỡ mốc hủy với đường thu hồi SOS (cancelSos)
    // để hai đường phủ định không bao giờ lệch nhau. Sự kiện đã được đánh
    // 'waived' ở waivePenaltyEvent nên bước miễn event trong util là no-op.
    return removeCancellationTimestamp({
      helperModel: this.helperModel,
      jobModel: this.jobModel,
      helperId: String(event.helper_id),
      near: event.created_at ? new Date(event.created_at) : null,
      now,
    });
  }

  /** A09: Admin xử lý và gỡ cờ yêu cầu SOS cần chú ý */
  async resolveFlaggedSos(sosId: string, adminNote?: string, adminId?: string, actor?: AdminActor) {
    const sos = await this.sosModel.findById(sosId).exec();
    if (!sos) throw new NotFoundException('Yêu cầu SOS không tồn tại');
    sos.admin_attention = false;
    sos.admin_note = adminNote
      ? `${sos.admin_note ? sos.admin_note + ' | ' : ''}Đã xử lý bởi admin ${adminId ?? ''}: ${adminNote}`
      : `${sos.admin_note ? sos.admin_note + ' | ' : ''}Đã đánh dấu xử lý bởi admin ${adminId ?? ''}`;
    await sos.save();
    await this.adminAuditService?.record({
      actor: actor ?? (adminId ? { sub: adminId } : undefined),
      action: 'sos.resolve',
      targetType: 'job',
      targetId: String(sos.job_id),
      targetLabel: `SOS #${sosId.slice(-6)}`,
      beforeSummary: { admin_attention: true },
      afterSummary: { admin_attention: false },
      note: adminNote,
    });
    return { success: true, message: 'Đã đánh dấu xử lý thành công', sos };
  }

  /** B11: Admin gán thợ thủ công qua Hungarian matching */
  async adminAssignHelper(
    jobId: string,
    helperId: string,
    adminId?: string,
    actor?: AdminActor,
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Đơn hàng không tồn tại');
    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException(
        'Chỉ có thể gán thợ cho đơn hàng đang chờ thợ (OPEN hoặc RECEIVING_QUOTES)',
      );
    }
    if (job.expires_at && new Date() > new Date(job.expires_at)) {
      throw new BadRequestException('Đơn hàng đã hết hạn nhận việc');
    }

    const helperProfile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .populate('user_id', 'full_name phone status is_verified')
      .exec();
    if (!helperProfile || helperProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new BadRequestException('Thợ chưa hoàn tất xác thực e-KYC');
    }
    const helperUser = helperProfile.user_id as any;
    if (helperUser?.is_verified === false) {
      throw new BadRequestException('Tài khoản thợ chưa được xác minh qua email');
    }
    if (helperUser?.status === UserStatus.SUSPENDED || helperUser?.status === UserStatus.INACTIVE) {
      throw new BadRequestException('Tài khoản thợ đang bị tạm khóa hoặc ngừng hoạt động');
    }
    if (helperProfile.status === HelperStatus.OFFLINE) {
      throw new BadRequestException('Thợ đang ngoại tuyến, không thể gán đơn');
    }
    if (helperProfile.status === HelperStatus.BUSY) {
      throw new BadRequestException('Thợ đang bận làm việc cho đơn khác');
    }

    // Kiểm tra trùng lịch hẹn của thợ
    await this.jobsService.checkHelperScheduleConflict(
      helperId,
      job.preferred_date,
      job.preferred_time_start,
      jobId,
      job.preferred_time_end,
      job.estimated_duration,
    );

    // R24+R25: Đơn phải có nguồn tính giá hợp lệ (dịch vụ chuẩn, giá cam kết, target_price > 0 hoặc bảo hành).
    const hasPricingSource =
      Boolean(job.is_warranty) ||
      (Boolean(job.is_fixed_price) && Number(job.fixed_price) > 0) ||
      Boolean(job.service_id) ||
      Number(job.total_price) > 0 ||
      Number(job.target_price) > 0;
    if (!hasPricingSource) {
      throw new BadRequestException('Đơn chưa có giá chốt hoặc dịch vụ hợp lệ, không thể gán thợ');
    }

    // Tính giá chính xác theo công thức (bảng giá dịch vụ × hệ số hạng thợ + phụ thu km),
    // trừ đơn giá cam kết (fixed_price) hoặc dịch vụ tùy chỉnh (target_price đã làm base_price trong formula).
    const formulaCalc = await this.jobsService.calculateFormulaPriceForHelper(job, helperId);
    const agreedPrice = job.is_fixed_price
      ? job.fixed_price
      : job.is_warranty
        ? 0
        : formulaCalc.breakdown.total_price;
    if (agreedPrice < 0 || (!job.is_warranty && agreedPrice <= 0)) {
      throw new BadRequestException(
        'Đơn chưa có giá chốt hoặc giá công thức hợp lệ, không thể gán thợ',
      );
    }

    // F4: Đơn sau khi gán ở trạng thái chờ thanh toán (QUOTE_SELECTED) nếu chưa trả, chỉ CONFIRMED khi đã PAID
    const isPaid = job.payment_status === PaymentStatus.PAID;
    const targetStatus = isPaid ? JobStatus.CONFIRMED : JobStatus.QUOTE_SELECTED;

    // Claim nguyên tử
    const totalPrice = agreedPrice;
    const laborCost =
      job.is_fixed_price || job.is_warranty ? totalPrice : formulaCalc.breakdown.labor_cost;
    const kmSurcharge =
      job.is_fixed_price || job.is_warranty ? 0 : formulaCalc.breakdown.km_surcharge;
    const platformFee = job.is_warranty
      ? 0
      : job.is_fixed_price
        ? Math.round(totalPrice * PLATFORM_FEE_BY_SERVICE.default)
        : formulaCalc.breakdown.platform_fee;
    const helperReceives = totalPrice - platformFee;

    const claimed = await this.jobModel
      .findOneAndUpdate(
        { _id: job._id, status: job.status, helper_id: null },
        {
          $set: {
            helper_id: new Types.ObjectId(helperId),
            status: targetStatus,
            labor_cost: laborCost,
            km_surcharge: kmSurcharge,
            distance_km: formulaCalc.distance_km ?? undefined,
            distance_estimated: formulaCalc.distance_estimated,
            total_price: totalPrice,
            platform_fee: platformFee,
            helper_receives: helperReceives,
            pricing_tier: formulaCalc.tierInfo.tier,
            tier_multiplier: formulaCalc.tierInfo.multiplier,
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) {
      throw new ConflictException('Đơn hàng đã được nhận hoặc gán bởi thao tác khác');
    }

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    // R-B11 & P2-4: Dựng scheduled_at từ preferred_date + preferred_time_start theo múi giờ VN (+07:00)
    let scheduledAt: Date;
    if (job.preferred_date) {
      const datePart = toVnDateString(job.preferred_date);
      const timePart = job.preferred_time_start ? `${job.preferred_time_start}:00` : '08:00:00';
      scheduledAt = new Date(`${datePart}T${timePart}+07:00`);
    } else {
      scheduledAt = tomorrow;
    }

    let contract: ContractDocument;
    try {
      contract = await this.contractModel.create({
        job_id: new Types.ObjectId(jobId),
        customer_id: job.customer_id,
        helper_id: new Types.ObjectId(helperId),
        labor_cost: laborCost,
        materials_cost: 0,
        total_price: totalPrice,
        platform_fee: platformFee,
        helper_receives: helperReceives,
        warranty_days: 30,
        scheduled_at: scheduledAt,
      });
    } catch (contractErr) {
      await this.jobModel
        .updateOne({ _id: job._id }, { $set: { helper_id: null, status: job.status } })
        .exec()
        .catch(() => undefined);
      throw contractErr;
    }

    claimed.events.push({
      status: targetStatus,
      note: `Admin gán thợ thủ công ${helperUser?.full_name ?? helperId} qua kết quả ghép Hungarian (Admin ID: ${adminId ?? 'hệ thống'})`,
      actor_id:
        adminId && Types.ObjectId.isValid(adminId)
          ? new Types.ObjectId(adminId)
          : (job.customer_id as any),
      actor_role: 'admin',
      timestamp: new Date(),
    });
    await claimed.save();

    await this.jobsService.setHelperBusy(helperId, true);

    await this.notificationsService
      .create({
        userId: helperId,
        type: NOTIFICATION_TYPES.QUOTE_ACCEPTED,
        title: 'Bạn được gán công việc mới',
        body: `Quản trị viên đã chỉ định bạn thực hiện công việc "${job.title}". Vui lòng kiểm tra lịch làm việc!`,
        payload: { job_id: jobId, contract_id: String(contract._id) },
      })
      .catch(() => undefined);

    await this.notificationsService
      .create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.JOB_CONFIRMED,
        title: 'Đơn hàng đã có thợ phụ trách',
        body:
          targetStatus === JobStatus.QUOTE_SELECTED
            ? `Thợ ${helperUser?.full_name ?? ''} đã được chỉ định phụ trách công việc "${job.title}". Vui lòng thanh toán để xác nhận đơn hàng.`
            : `Thợ ${helperUser?.full_name ?? ''} đã được chỉ định phụ trách công việc "${job.title}".`,
        payload: { job_id: jobId, helper_id: helperId },
      })
      .catch(() => undefined);

    this.jobsService.emitJobStatusChange(claimed);
    await this.adminAuditService?.record({
      actor: actor ?? (adminId ? { sub: adminId } : undefined),
      action: 'job.assign_helper',
      targetType: 'job',
      targetId: jobId,
      targetLabel: claimed.title,
      beforeSummary: { status: job.status, helper_id: null },
      afterSummary: {
        status: targetStatus,
        helper_id: helperId,
        helper_name: helperUser?.full_name ?? '',
        total_price: totalPrice,
      },
    });
    return claimed;
  }

  /**
   * I3: Sửa đơn kẹt đã có helper_id nhưng không có hợp đồng (CONFIRMED/QUOTE_SELECTED).
   * - mode = 'unassign' (mặc định): Hủy gán về OPEN (helper_id = null), trả trạng thái thợ về rảnh để gán lại được.
   * - mode = 'backfill': Tạo hợp đồng bù cho đơn dựa trên giá chốt/giá dự kiến.
   */
  async repairStuckAssignedJob(
    jobId: string,
    mode: 'unassign' | 'backfill' = 'unassign',
    adminId?: string,
    actor?: AdminActor,
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Đơn hàng không tồn tại');

    // L3(b): Kiểm tra mode hợp lệ, từ chối mode không hợp lệ thay vì lặng lẽ fallback
    if (mode !== 'unassign' && mode !== 'backfill') {
      throw new BadRequestException(
        `Chế độ sửa "${mode}" không hợp lệ. Chỉ chấp nhận "unassign" hoặc "backfill".`,
      );
    }

    // L3(a): Chỉ cho sửa đơn ở CONFIRMED hoặc QUOTE_SELECTED (chặn unassign đơn đang làm dở)
    const allowedStatuses = [JobStatus.CONFIRMED, JobStatus.QUOTE_SELECTED];
    if (!allowedStatuses.includes(job.status as JobStatus)) {
      throw new BadRequestException(
        `Không thể sửa đơn ở trạng thái "${job.status}". Chỉ cho phép sửa đơn kẹt ở trạng thái CONFIRMED hoặc QUOTE_SELECTED.`,
      );
    }

    const existingContract = await this.contractModel.findOne({ job_id: job._id }).exec();
    if (existingContract) {
      throw new BadRequestException(
        'Đơn hàng đã có hợp đồng, không thuộc diện đơn kẹt thiếu hợp đồng',
      );
    }

    if (!job.helper_id) {
      throw new BadRequestException('Đơn hàng chưa có thợ gán, không thuộc diện đơn kẹt');
    }

    if (mode === 'backfill') {
      const formulaCalc = await this.jobsService.calculateFormulaPriceForHelper(
        job,
        String(job.helper_id),
      );
      const agreedPrice = job.is_fixed_price
        ? job.fixed_price
        : job.is_warranty
          ? 0
          : (job.total_price ?? formulaCalc.breakdown.total_price);
      if (agreedPrice < 0 || (!job.is_warranty && agreedPrice <= 0)) {
        throw new BadRequestException(
          'Đơn chưa có giá chốt hoặc giá công thức hợp lệ để tạo hợp đồng bù',
        );
      }
      const platformFee = job.is_warranty
        ? 0
        : (job.platform_fee ??
          (job.is_fixed_price
            ? Math.round(agreedPrice * PLATFORM_FEE_BY_SERVICE.default)
            : formulaCalc.breakdown.platform_fee));
      const helperReceives = job.helper_receives ?? agreedPrice - platformFee;
      const laborCost = job.labor_cost ?? formulaCalc.breakdown.labor_cost;

      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      let scheduledAt: Date = tomorrow;
      if (job.preferred_date) {
        const datePart = toVnDateString(job.preferred_date);
        const timePart = job.preferred_time_start ? `${job.preferred_time_start}:00` : '08:00:00';
        scheduledAt = new Date(`${datePart}T${timePart}+07:00`);
      }

      await this.contractModel.create({
        job_id: job._id,
        customer_id: job.customer_id,
        helper_id: job.helper_id,
        labor_cost: laborCost,
        materials_cost: 0,
        total_price: agreedPrice,
        platform_fee: platformFee,
        helper_receives: helperReceives,
        warranty_days: 30,
        scheduled_at: scheduledAt,
      });

      job.events.push({
        status: job.status,
        note: `Admin bù hợp đồng cho đơn kẹt (Admin ID: ${adminId ?? 'hệ thống'})`,
        actor_id:
          adminId && Types.ObjectId.isValid(adminId)
            ? new Types.ObjectId(adminId)
            : (job.customer_id as any),
        actor_role: 'admin',
        timestamp: new Date(),
      });
      await job.save();
      await this.adminAuditService?.record({
        actor: actor ?? (adminId ? { sub: adminId } : undefined),
        action: 'job.repair_stuck',
        targetType: 'job',
        targetId: jobId,
        targetLabel: job.title,
        beforeSummary: { status: job.status, had_contract: false },
        afterSummary: { mode: 'backfill', status: job.status, contract_created: true },
      });
      return job;
    }

    // Default mode: unassign -> OPEN, helper_id = null
    const prevHelperId = String(job.helper_id);
    job.helper_id = null as any;
    job.status = JobStatus.OPEN;
    job.events.push({
      status: JobStatus.OPEN,
      note: `Admin hủy gán thợ do đơn kẹt không có hợp đồng (Admin ID: ${adminId ?? 'hệ thống'})`,
      actor_id:
        adminId && Types.ObjectId.isValid(adminId)
          ? new Types.ObjectId(adminId)
          : (job.customer_id as any),
      actor_role: 'admin',
      timestamp: new Date(),
    });
    await job.save();

    await this.jobsService.setHelperBusy(prevHelperId, false);
    this.jobsService.emitJobStatusChange(job);
    await this.adminAuditService?.record({
      actor: actor ?? (adminId ? { sub: adminId } : undefined),
      action: 'job.repair_stuck',
      targetType: 'job',
      targetId: jobId,
      targetLabel: job.title,
      beforeSummary: {
        status: allowedStatuses.find(s => s === JobStatus.CONFIRMED) || 'stuck',
        helper_id: prevHelperId,
      },
      afterSummary: { mode: 'unassign', status: JobStatus.OPEN, helper_id: null },
    });
    return job;
  }
}
