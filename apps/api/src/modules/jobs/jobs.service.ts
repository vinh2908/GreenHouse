import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  GoneException,
  ConflictException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Cron } from '@nestjs/schedule';
import {
  Job,
  JobDocument,
  Quote,
  QuoteDocument,
  Contract,
  ContractDocument,
} from './schemas/job.schema';
import {
  CreateJobDto,
  CreateSosJobDto,
  SelectHelperDto,
  CompleteJobDto,
  ReviewJobDto,
  CancelJobDto,
  UpdateJobDto,
  OpenDisputeDto,
  ResolveDisputeDto,
  ProposeAmendmentDto,
  RespondAmendmentDto,
  CreateWarrantyDto,
} from './dto/job.dto';
import {
  JobStatus,
  PaymentStatus,
  QuoteStatus,
  ContractStatus,
  isValidJobTransition,
  HelperStatus,
  VerificationStatus,
  UserStatus,
} from '@homemate/types';
import {
  JOB_OPEN_EXPIRY_HOURS,
  JOB_QUOTE_EXPIRY_HOURS,
  PLATFORM_FEE_BY_SERVICE,
  SOS_SURCHARGE_VND,
  SOS_BASE_COST_VND,
  PRIVATE_OFFER_DEFAULT_HOURS,
  SOCKET_EVENTS,
  NOTIFICATION_TYPES,
} from '@homemate/constants';
import { AppGateway } from '../chat/app.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { PaymentsService } from '../payments/payments.service';
import { FavoritesService } from '../favorites/favorites.service';
import { VouchersService } from '../vouchers/vouchers.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { DisputesService } from './disputes.service';
import { MatchingService } from '../matching/matching.service';
import { MailService } from '../auth/mail.service';
import { HH_MM_RE, jobScheduledStart, toVnDateString } from './job-schedule';
import {
  AT_RISK_HELPER_NO_START,
  AT_RISK_REVIEW_WAITING_3D,
  AT_RISK_REVIEW_WAITING_7D,
  detectAtRiskFlags,
} from './at-risk';
import {
  HelperPenaltyEvent,
  HelperPenaltyEventDocument,
} from '../helpers/schemas/helper-penalty-event.schema';
import { RebookJobDto } from './dto/job.dto';
import { Service, ServiceDocument } from '../services/schemas/service.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  HelperProfile,
  HelperProfileDocument,
  HelperAvailability,
} from '../helpers/schemas/helper-profile.schema';
import { GoongRouteError, RoutingService } from './routing.service';
import {
  cancellationPenaltyPoints,
  computeCompletionRatePercent,
  computeHelperScore,
  countCancellationsInWindow,
  countHelperSelfCancellations,
  countHelperSelfCancellationsBatch,
  helperScoreConfigFromEnv,
} from '../helpers/utils/helper-score';
import { refreshHelperScoreSnapshot } from '../helpers/utils/refresh-score-snapshot';
import {
  calculatePriceBreakdown,
  doesHelperMeetTier,
  normalizeRequestedTier,
  pickTop3ByTier,
  resolveHelperTier,
  TIER_CONFIG,
  HelperTierKey,
  PriceBreakdownResult,
} from './utils/formula-pricing';
import { hungarianMinimize } from '../sos-backup/utils/hungarian';

/** B2: tuỳ chọn tính lại tuyến cho chi tiết đơn — GPS thật + buộc tính lại (bỏ cache). */
export interface JobRouteOptions {
  /** GPS thật của thiết bị thợ (ưu tiên hơn vị trí đã lưu). */
  lat?: number;
  lng?: number;
  /** Bỏ qua cache tuyến 30 phút, tính lại từ Goong. */
  refreshRoute?: boolean;
}

// Beyond this straight-line distance a helper is treated as out of the job's area.
const QUOTE_SERVICE_RADIUS_KM = 30;

// R7 auto-cancel (Vinh quyết 2026-11-14): đơn chưa có thợ sẽ tự hủy khi quá
// giờ làm đúng khoảng này (5 phút) — không phải 30 phút / 2 giờ (đã bỏ).
const AUTO_CANCEL_OVERDUE_MS = 5 * 60 * 1000;

/** M1: Giới hạn an toàn tối đa số đơn ứng viên nạp vào RAM khi sort khoảng cách hoặc lọc availability */
export const MAX_FEED_SORT_CANDIDATES = 200;

/**
 * A25/A28: Tính số tiền thực trả của khách cho đơn hàng
 * = total_price (hoặc fixed_price) - discount_amount - loyalty_discount_amount
 */
export function computeNetPaidAmount(
  job: {
    total_price?: number;
    fixed_price?: number;
    discount_amount?: number;
    loyalty_discount_amount?: number;
  },
  contractTotalPrice?: number,
): number {
  const basePrice = contractTotalPrice ?? job.total_price ?? job.fixed_price ?? 0;
  const discount = job.discount_amount ?? 0;
  const loyaltyDiscount = job.loyalty_discount_amount ?? 0;
  return Math.max(0, basePrice - discount - loyaltyDiscount);
}

/**
 * Danh sách trạng thái đơn mà thợ đang bận làm việc (không thể nhận việc mới).
 * Bao gồm cả PENDING_REVIEW (chờ khách nghiệm thu).
 */
export const ACTIVE_HELPER_JOB_STATUSES: JobStatus[] = [
  JobStatus.CONFIRMED,
  JobStatus.HELPER_ON_THE_WAY,
  JobStatus.HELPER_ARRIVED,
  JobStatus.IN_PROGRESS,
  JobStatus.PENDING_REVIEW,
];

/** Chuỗi ngày địa phương 'YYYY-MM-DD' — KHÔNG dùng toISOString() (lệch UTC). */
export function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// R7: toVnDateString / jobScheduledStart đã chuyển sang job-schedule.ts
// (dùng chung với at-risk.ts); re-export để các nơi import từ đây không
// phải sửa (admin.service, các spec H2/H3/H1).
export { toVnDateString, jobScheduledStart } from './job-schedule';

/**
 * R7 item 2: true when the job's start has passed AND no helper is assigned
 * yet (helper_id null/missing). Assigned jobs (accepted quote + contract)
 * are never hidden from their own helper and never blocked by this rule —
 * an in-progress job is not hidden from its helper.
 * Strict `start < now` (no buffer): the accept gate's 2-minute buffer stays
 * for quotes already sent, but NO NEW quote may be created once the start
 * has passed.
 *
 * R8 item 1: same status gate as the client's `isOverdueUnassigned`. When
 * the job carries a status it must be OPEN / RECEIVING_QUOTES, otherwise
 * false — a cancelled job must not be treated as past-start-unassigned (in
 * `acceptFixedPrice` the status guard sits AFTER this check, so an ungated
 * predicate made a cancelled job fail with the wrong "Đã quá giờ hẹn"
 * error instead of the status error). When no status is present (e.g. the
 * demand-map projection, which selects no status field) the old behaviour
 * is preserved — those paths already filter status OPEN / RECEIVING_QUOTES
 * in the DB query, so a cancelled job never reaches them.
 */
export function isPastStartUnassigned(
  job: {
    preferred_date?: unknown;
    preferred_time_start?: string | null;
    helper_id?: unknown;
    status?: unknown;
  },
  now = new Date(),
): boolean {
  if (
    job.status !== undefined &&
    job.status !== null &&
    job.status !== JobStatus.OPEN &&
    job.status !== JobStatus.RECEIVING_QUOTES
  )
    return false;
  if (job.helper_id !== null && job.helper_id !== undefined) return false;
  const start = jobScheduledStart(job);
  if (!start) return false;
  return start.getTime() < now.getTime();
}

/**
 * R7 item 2, DB layer: the cheap range half of the rule — excludes jobs whose
 * scheduled DATE is before today (VN) from a helper-facing query. It works in
 * every feed path including the $geoNear query (plain field predicate, no
 * $expr). Jobs with no date, a null date, or a string date are left in and
 * decided by the exact in-memory `isPastStartUnassigned` post-filter
 * (today's passed times can only be decided in memory: date + time combine
 * into one instant). Merge as `{ $and: [pastStartDateFilter(now)] }` — the
 * feed's $geoNear handling already merges an existing $and correctly.
 * The stored preferred_date is a Date (UTC midnight of the VN date), so
 * `>= today 00:00+07:00` is exactly "VN date is today or later".
 */
export function pastStartDateFilter(now = new Date()): Record<string, unknown> {
  const todayVnStart = new Date(`${toVnDateString(now)}T00:00:00+07:00`);
  return {
    $or: [
      { preferred_date: { $gte: todayVnStart } },
      { preferred_date: { $exists: false } },
      { preferred_date: null },
      { preferred_date: { $type: 'string' } },
    ],
  };
}

/**
 * Thợ có sẵn sàng cho 1 ngày/giờ hay không (Feature 13 — Lịch làm việc).
 * - Chưa bật lịch (enabled=false / chưa có) → luôn sẵn sàng (hành vi cũ).
 * - Không có ngày → sẵn sàng. Ngày dạng 'YYYY-MM-DD' được parse theo giờ địa phương.
 * - timeStart chỉ so sánh khi parse được dạng HH:mm (bỏ qua các chuỗi tự do
 *   như 'Khẩn cấp (Có mặt sau 15p)' của đơn SOS).
 * Dùng chung: JobsService (feed + notify) và RecurringService (đơn định kỳ).
 */
export function isAvailableForDate(
  availability: HelperAvailability | null | undefined,
  date?: Date | string | null,
  timeStart?: string | null,
): boolean {
  if (!availability?.enabled) return true;
  if (!date) return true;

  let d: Date;
  if (typeof date === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
    d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(date);
  } else {
    d = date;
  }
  if (Number.isNaN(d.getTime())) return true;

  if (!(availability.days_of_week ?? []).includes(d.getDay())) return false;
  if ((availability.blocked_dates ?? []).includes(localDateKey(d))) return false;

  if (timeStart && availability.start_time && availability.end_time) {
    const tm = HH_MM_RE.exec(timeStart.trim());
    if (tm) {
      const normalized = `${String(Number(tm[1])).padStart(2, '0')}:${tm[2]}`;
      if (normalized < availability.start_time || normalized >= availability.end_time) {
        return false;
      }
    }
  }
  return true;
}

export async function setHelperBusyWithModels(
  helperModel: any,
  jobModel: any,
  helperId: string | Types.ObjectId,
  busy: boolean,
  gateway?: any,
) {
  const helperObjId = new Types.ObjectId(String(helperId));
  if (busy) {
    const res = await helperModel.updateOne(
      {
        user_id: helperObjId,
        status: { $ne: HelperStatus.BUSY },
      },
      { $set: { status: HelperStatus.BUSY } },
    );
    if (typeof res?.exec === 'function') await res.exec();
  } else {
    // Chỉ đặt thợ về ONLINE khi không còn đơn đang hoạt động nào khác
    const countQuery = jobModel.countDocuments({
      helper_id: helperObjId,
      status: {
        $in: JobsService.ACTIVE_HELPER_JOB_STATUSES,
      },
    });
    const otherActiveJobsCount =
      typeof countQuery?.exec === 'function' ? await countQuery.exec() : await countQuery;

    if (otherActiveJobsCount === 0) {
      const res = await helperModel.updateOne(
        {
          user_id: helperObjId,
          status: HelperStatus.BUSY,
        },
        { $set: { status: HelperStatus.ONLINE } },
      );
      if (typeof res?.exec === 'function') await res.exec();
      if (gateway && typeof gateway.broadcastHelperStatus === 'function') {
        // Q5: broadcast là best-effort. Khi chạy qua script (process riêng, không
        // có socket server), AppGateway.server là undefined nên emit sẽ reject;
        // DB đã cập nhật xong trước đó nên không được để rejection chưa bắt làm
        // crash tiến trình. Client live chỉ nhận được broadcast từ API server
        // đang chạy; sau khi script sửa, DB (ONLINE) là nguồn thật duy nhất.
        void Promise.resolve(
          gateway.broadcastHelperStatus(String(helperObjId), HelperStatus.ONLINE),
        ).catch(() => undefined);
      }
    }
  }
}

@Injectable()
export class JobsService implements OnModuleInit {
  private readonly logger = new Logger(JobsService.name);

  constructor(
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @InjectModel(Quote.name) private quoteModel: Model<QuoteDocument>,
    @InjectModel(Contract.name) private contractModel: Model<ContractDocument>,
    @InjectModel(Service.name) private serviceModel: Model<ServiceDocument>,
    @InjectModel(HelperProfile.name) private helperModel: Model<HelperProfileDocument>,
    @InjectModel(HelperPenaltyEvent.name)
    private penaltyEventModel: Model<HelperPenaltyEventDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private readonly gateway: AppGateway,
    private readonly notificationsService: NotificationsService,
    private readonly chatService: ChatService,
    private readonly paymentsService: PaymentsService,
    private readonly routingService: RoutingService,
    private readonly favoritesService: FavoritesService,
    private readonly vouchersService: VouchersService,
    private readonly loyaltyService: LoyaltyService,
    private readonly disputesService: DisputesService,
    // B67: @Optional để các test cũ khởi tạo trực tiếp JobsService (không
    // truyền MatchingService) vẫn chạy; module thật luôn có MatchingModule.
    @Optional() private readonly matchingService?: MatchingService,
    // R7 item 1: @Optional để các test cũ khởi tạo trực tiếp JobsService
    // (không truyền MailService) vẫn chạy; module thật có AuthModule.
    @Optional() private readonly mailService?: MailService,
  ) {}

  /** B67: Xoá cache gợi ý thợ của đơn khi đơn thay đổi (báo giá mới / chọn báo giá / huỷ đơn) */
  private async invalidateMatchingCache(jobId: string): Promise<void> {
    await this.matchingService?.invalidateOptimalHelpersCache(jobId).catch(() => undefined);
  }

  onModuleInit() {
    this.sweepExpiredJobsAndQuotes().catch(err =>
      this.logger.error(`Initial expired sweep failed: ${err?.message ?? err}`),
    );
    this.sweepUpcomingJobReminders().catch(err =>
      this.logger.error(`Initial reminder sweep failed: ${err?.message ?? err}`),
    );
    // R7 item 1 + auto-cancel: quét ngay khi khởi động để bắt đơn đã quá
    // giờ trong lúc API ngủ (Render free tier).
    this.sweepOverdueUnassignedJobs().catch(err =>
      this.logger.error(`Initial overdue sweep failed: ${err?.message ?? err}`),
    );
    // R7 watchdog (iii)/(iv): quét đơn có nguy cơ kẹt ngay khi khởi động.
    this.sweepAtRiskJobs().catch(err =>
      this.logger.error(`Initial at-risk sweep failed: ${err?.message ?? err}`),
    );
  }

  /**
   * B3: hết hạn 1 đơn + toàn bộ báo giá PENDING của nó (tách riêng khỏi
   * sweep để 1 đơn lỗi không kẹt cả vòng quét — xem try/catch ở bước 1).
   */
  private async expireJobAndQuotes(job: JobDocument): Promise<void> {
    job.status = JobStatus.EXPIRED;
    // Mọi báo giá / lượt nhận đơn PENDING đều bị chuyển EXPIRED — reset số lượng
    job.total_quotes_count = 0;
    if (Array.isArray(job.acceptances)) {
      for (const acc of job.acceptances) {
        if (acc.status === 'active') acc.status = 'expired';
      }
    }
    job.cancellation_reason = 'Đơn đã hết hạn nhận thợ (quá 72 giờ)';
    this.addEvent(
      job,
      JobStatus.EXPIRED,
      'system',
      'system',
      'Đơn đã hết hạn nhận thợ (quá 72 giờ)',
    );
    await job.save();

    // Cập nhật các báo giá cũ của job sang EXPIRED (nếu có)
    await this.quoteModel
      .updateMany(
        { job_id: job._id, status: QuoteStatus.PENDING },
        { $set: { status: QuoteStatus.EXPIRED } },
      )
      .exec();

    // Gửi notification kèm cờ đăng lại
    await this.notificationsService.create({
      userId: String(job.customer_id),
      type: NOTIFICATION_TYPES.JOB_EXPIRED,
      title: 'Đơn yêu cầu dịch vụ đã hết hạn',
      body: `Đơn "${job.title}" đã hết hạn nhận thợ sau 72 giờ. Bạn có thể bấm để đăng lại yêu cầu bất kỳ lúc nào.`,
      payload: { job_id: String(job._id), action: 'repost' },
    });

    this.emitJobStatusChange(job);
  }

  /**
   * F12 (A45): Quét đơn quá hạn nhận báo giá (72h) chuyển sang EXPIRED và nhắc 24h
   */
  @Cron('*/5 * * * *')
  async sweepExpiredJobsAndQuotes(): Promise<void> {
    const now = new Date();

    // 1. Quét đơn quá hạn (expires_at <= now) ở trạng thái OPEN hoặc RECEIVING_QUOTES
    const expiredJobs = await this.jobModel
      .find({
        status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
        expires_at: { $lte: now },
      })
      .exec();

    for (const job of expiredJobs) {
      // B3: một đơn lỗi không được kẹt cả sweep — trước đây lỗi ở đơn đầu
      // (vd: addEvent ném BSONError) làm bước 2–4 không bao giờ chạy.
      try {
        await this.expireJobAndQuotes(job);
      } catch (err) {
        this.logger.error(`B3: expire job ${String(job._id)} failed: ${(err as Error).message}`);
      }
    }

    // 2. Nhắc trước 24 giờ cho các đơn sắp hết hạn
    const in24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const expiringSoonJobs = await this.jobModel
      .find({
        status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
        expires_at: { $gt: now, $lte: in24h },
        expiry_reminder_sent: { $ne: true },
      })
      .exec();

    for (const job of expiringSoonJobs) {
      await this.notificationsService.create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.JOB_EXPIRING_SOON,
        title: 'Đơn yêu cầu sắp hết hạn nhận báo giá',
        body: `Đơn "${job.title}" sẽ hết hạn sau 24 giờ nữa. Vui lòng kiểm tra các báo giá hiện có hoặc gia hạn thời gian.`,
        payload: { job_id: String(job._id) },
      });
      job.expiry_reminder_sent = true;
      await job.save();
    }

    // (R24+R25: Đã bỏ vòng hết hạn báo giá 24h vì cơ chế báo giá tự do đã được gỡ bỏ)

    // 4. B101: ưu đãi riêng (private offer) hết hạn → báo cho thợ được mời, 1 lần
    const expiredOffers = await this.jobModel
      .find({
        status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
        private_offer_helper_id: { $exists: true, $ne: null },
        private_offer_expires_at: { $lte: now },
        private_offer_expiry_notified: { $ne: true },
      })
      .exec();
    for (const job of expiredOffers) {
      await this.notificationsService
        .create({
          userId: String(job.private_offer_helper_id),
          type: NOTIFICATION_TYPES.JOB_PRIVATE_OFFER_EXPIRED,
          title: 'Ưu đãi riêng đã hết hạn',
          body: `Ưu đãi riêng cho đơn "${job.title}" đã hết hạn.`,
          payload: { job_id: String(job._id), is_private_offer: true },
        })
        .catch(() => undefined);
      job.private_offer_expiry_notified = true;
      await job.save();
    }
  }

  /** Wrapper riêng của JobsService quanh helper dùng chung isAvailableForDate */
  private isAvailableForDate(
    availability: HelperAvailability | null | undefined,
    date?: Date | string | null,
    timeStart?: string | null,
  ): boolean {
    return isAvailableForDate(availability, date, timeStart);
  }

  /**
   * A80: Quét các đơn sắp đến giờ làm (CONFIRMED) để gửi nhắc hẹn trước 60 phút và 30 phút.
   */
  @Cron('*/5 * * * *')
  async sweepUpcomingJobReminders(): Promise<void> {
    try {
      const now = new Date();
      const jobs = await this.jobModel
        .find({
          status: JobStatus.CONFIRMED,
          helper_id: { $ne: null },
          preferred_date: { $exists: true, $ne: '' },
          preferred_time_start: { $exists: true, $ne: '' },
        })
        .populate('customer_id', 'full_name')
        .populate('helper_id', 'full_name')
        .exec();

      for (const job of jobs) {
        if (!job.preferred_date || !job.preferred_time_start) continue;

        const parts = job.preferred_time_start.split(':').map(Number);
        const hours = parts[0] ?? 0;
        const minutes = parts[1] ?? 0;
        // P1-15 & H27(a): Dựng startTime theo múi giờ Việt Nam (+07:00) thay vì local UTC của server
        const dateStr = toVnDateString(job.preferred_date);
        const hh = String(hours).padStart(2, '0');
        const mm = String(minutes).padStart(2, '0');
        const startTime = new Date(`${dateStr}T${hh}:${mm}:00+07:00`);

        const diffMinutes = Math.round((startTime.getTime() - now.getTime()) / 60000);
        const reminders = [...(job.reminders_sent || [])];

        const customerName = (job.customer_id as any)?.full_name || 'Khách hàng';
        const helperName = (job.helper_id as any)?.full_name || 'Thợ';
        const address = job.address?.full_address || 'Địa chỉ công việc';

        // Mốc 60 phút: trong khoảng 45 - 75 phút
        if (diffMinutes >= 45 && diffMinutes <= 75 && !reminders.includes('60m')) {
          reminders.push('60m');
          await this.jobModel.updateOne({ _id: job._id }, { $set: { reminders_sent: reminders } });

          await Promise.allSettled([
            this.notificationsService.create({
              userId: String((job.customer_id as any)?._id || job.customer_id),
              type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
              title: '⏰ Nhắc hẹn: Đơn sắp bắt đầu sau 60 phút',
              body: `Công việc "${job.title}" tại ${address} sẽ bắt đầu lúc ${job.preferred_time_start}. Thợ phụ trách: ${helperName}.`,
              payload: { job_id: String(job._id) },
            }),
            this.notificationsService.create({
              userId: String((job.helper_id as any)?._id || job.helper_id),
              type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
              title: '⏰ Nhắc hẹn: Đơn sắp bắt đầu sau 60 phút',
              body: `Công việc "${job.title}" tại ${address} sẽ bắt đầu lúc ${job.preferred_time_start}. Khách hàng: ${customerName}.`,
              payload: { job_id: String(job._id) },
            }),
          ]);
        }

        // Mốc 30 phút: trong khoảng 15 - 35 phút
        if (diffMinutes >= 15 && diffMinutes <= 35 && !reminders.includes('30m')) {
          reminders.push('30m');
          await this.jobModel.updateOne({ _id: job._id }, { $set: { reminders_sent: reminders } });

          await Promise.allSettled([
            this.notificationsService.create({
              userId: String((job.customer_id as any)?._id || job.customer_id),
              type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
              title: '⏰ Nhắc hẹn: Đơn sắp bắt đầu sau 30 phút',
              body: `Công việc "${job.title}" tại ${address} sẽ bắt đầu lúc ${job.preferred_time_start}. Thợ phụ trách: ${helperName}.`,
              payload: { job_id: String(job._id) },
            }),
            this.notificationsService.create({
              userId: String((job.helper_id as any)?._id || job.helper_id),
              type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
              title: '⏰ Nhắc hẹn: Đơn sắp bắt đầu sau 30 phút',
              body: `Công việc "${job.title}" tại ${address} sẽ bắt đầu lúc ${job.preferred_time_start}. Khách hàng: ${customerName}.`,
              payload: { job_id: String(job._id) },
            }),
          ]);
        }
      }
    } catch (err) {
      this.logger.warn(`sweepUpcomingJobReminders failed: ${(err as Error).message}`);
    }
  }

  /**
   * R7 item 1 + auto-cancel (Vinh quyết 2026-11-14): một sweep, hai mốc thời
   * gian cho đơn đang mở chưa có thợ phụ trách.
   * - Tới giờ làm (start <= now): báo khách "Chưa có thợ nhận đơn" (in-app +
   *   email SendGrid), 1 lần cho mỗi cặp đơn+giờ làm (khóa overdue_notified_for
   *   = "YYYY-MM-DDTHH:MM"; dời giờ đổi khóa → đồng hồ chạy lại theo giờ mới).
   * - Start + 5 phút vẫn chưa có thợ: TỰ ĐỘNG HỦY đơn (status CANCELLED, lý do
   *   + actor 'system' trong event để xem trong admin/audit), báo khách
   *   in-app + email, từ chối mọi báo giá PENDING (báo thợ như khi hủy đơn),
   *   hoàn voucher/điểm đã dùng. KHÔNG chạm tiền: lúc này chưa có hợp đồng
   *   và chưa có escrow — KHÔNG gọi paymentsService (spec kiểm chứng).
   * - Đơn đã có thợ (helper_id) hoặc đã có hợp đồng: KHÔNG BAO GIỜ tự hủy
   *   theo rule này.
   * - Nếu đơn đã quá start+5' ngay trong lần quét đầu tiên (VD API vừa ngủ
   *   dậy), chỉ gửi thông báo hủy — thông báo "chưa có thợ" bị bỏ qua vì
   *   thông báo hủy đã nói rõ lý do.
   * Nhịp 5 phút/lần nên thông báo tới giờ rơi vào 0–5' sau giờ làm và hủy rơi
   * vào 5–10' sau giờ làm. Mỗi đơn lỗi không kẹt cả vòng (try/catch theo
   * đơn, mẫu B3). Mail là best-effort: thiếu cấu hình / gửi lỗi → log,
   * không sập sweep.
   */
  @Cron('*/5 * * * *')
  async sweepOverdueUnassignedJobs(): Promise<void> {
    const nowMs = Date.now();
    const candidates = await this.jobModel
      .find({
        status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
        helper_id: null,
        preferred_date: { $exists: true, $ne: null },
        preferred_time_start: { $regex: /^\d{1,2}:\d{2}$/ },
      })
      .exec();

    for (const job of candidates) {
      try {
        const startMs = jobScheduledStart(job as any)?.getTime() ?? null;
        if (startMs == null) continue;
        if (nowMs < startMs) continue; // chưa tới giờ làm

        // Lấy lại trạng thái mới nhất: có thể đã có thợ/hợp đồng kể từ lúc
        // query (VD khách vừa chấp nhận báo giá trong lúc sweep chạy).
        const fresh = await this.jobModel.findById(job._id).exec();
        if (!fresh || fresh.helper_id) continue;
        if (fresh.status !== JobStatus.OPEN && fresh.status !== JobStatus.RECEIVING_QUOTES) {
          continue;
        }

        const startKey = `${toVnDateString(fresh.preferred_date)}T${fresh.preferred_time_start}`;

        // Mốc 2: start + 5' vẫn chưa có thợ → tự động hủy (kiểm tra hợp đồng
        // để chắc chắn: có hợp đồng nghĩa là đã có thợ phụ trách).
        if (nowMs >= startMs + AUTO_CANCEL_OVERDUE_MS) {
          const contract = this.contractModel?.findOne
            ? await this.contractModel.findOne({ job_id: fresh._id }).exec()
            : null;
          if (contract) {
            this.logger.warn(
              `sweepOverdueUnassignedJobs: job ${fresh._id} has a contract — skip auto-cancel`,
            );
            continue;
          }
          await this.autoCancelOverdueJob(fresh);
          continue;
        }

        // Mốc 1: tới giờ làm, chưa báo cho giờ này → báo khách (in-app + mail).
        if (fresh.overdue_notified_for === startKey) continue;
        await this.notifyNoHelperAtStart(fresh, startKey);
      } catch (err) {
        this.logger.warn(
          `sweepOverdueUnassignedJobs job ${job._id} failed: ${(err as Error).message}`,
        );
      }
    }
  }

  /** R7 item 1: báo khách "Chưa có thợ nhận đơn" (đã duyệt wording). */
  private async notifyNoHelperAtStart(job: JobDocument, startKey: string): Promise<void> {
    const customerId = String(job.customer_id);
    const body = `Đơn "${job.title}" đến giờ làm (${job.preferred_time_start} hôm nay) nhưng chưa có thợ nào nhận. Bạn có thể dời giờ, gửi lại cho thợ gần đây, hoặc hủy đơn.`;
    await this.notificationsService.create({
      userId: customerId,
      type: NOTIFICATION_TYPES.JOB_NO_HELPER_AT_START,
      title: 'Chưa có thợ nhận đơn',
      body,
      payload: { job_id: String(job._id) },
    });
    // Ghi khóa SAU khi tạo thông báo in-app: nếu tạo thông báo lỗi thì vòng
    // sau thử lại; mail là best-effort nên không được làm thông báo gửi lại
    // (dedupe ở tầng tạo thông báo cho event này).
    await this.jobModel
      .updateOne({ _id: job._id }, { $set: { overdue_notified_for: startKey } })
      .exec();
    await this.sendJobEmailToCustomer(
      job,
      '[GreenHouse] Chưa có thợ nhận đơn',
      body,
      `Job "${job.title}" is due at ${job.preferred_time_start} today but no helper has taken it yet. You can reschedule, re-broadcast to nearby helpers, or cancel the job in the GreenHouse app.`,
    );
  }

  /**
   * R7 auto-cancel: hủy đơn quá giờ +5' chưa có thợ. Dùng logic hủy tối
   * thiểu (không dùng cancelJob — actor 'system' bị chặn ở đó): ghi lý do +
   * actor system, từ chối báo giá PENDING (báo thợ như B60), hoàn
   * voucher/điểm. KHÔNG gọi paymentsService — không có hợp đồng/escrow
   * nên không có tiền để hoàn (spec kiểm chứng).
   */
  private async autoCancelOverdueJob(job: JobDocument): Promise<void> {
    const jobId = String(job._id);
    const customerId = String(job.customer_id);
    const reason = 'Tự động hủy: quá giờ hẹn 5 phút mà chưa có thợ nhận';
    job.cancellation_reason = reason;
    job.cancelled_by_role = 'system';
    this.addEvent(job, JobStatus.CANCELLED, 'system', 'system', reason);
    // B46: gỡ liên kết voucher trước khi lưu (lượt dùng được trả lại trong
    // restoreJobBenefitsOnCancel, như cancelJob).
    if (job.voucher_code) job.voucher_code = undefined;
    const activeAcceptedHelperIds = (job.acceptances ?? [])
      .filter(a => a.status === 'active')
      .map(a => String(a.helper_id));
    if (Array.isArray(job.acceptances)) {
      for (const acc of job.acceptances) {
        if (acc.status === 'active') acc.status = 'expired';
      }
    }
    job.total_quotes_count = 0;
    await job.save();

    // Từ chối mọi báo giá PENDING cũ + báo thợ (nếu còn sót).
    const pendingQuotes = await this.quoteModel
      .find({ job_id: job._id, status: QuoteStatus.PENDING })
      .select('helper_id')
      .lean()
      .exec();
    await this.quoteModel
      .updateMany(
        { job_id: job._id, status: QuoteStatus.PENDING },
        {
          $set: {
            status: QuoteStatus.REJECTED,
            rejection_reason: 'Đơn đã tự động hủy (quá giờ hẹn 5 phút mà chưa có thợ nhận)',
          },
        },
      )
      .exec();
    const notifyHelperIds = [
      ...new Set([
        ...activeAcceptedHelperIds,
        ...(pendingQuotes ?? []).map(q => String((q as any).helper_id)),
      ]),
    ];
    for (const hId of notifyHelperIds) {
      await this.notificationsService
        .create({
          userId: hId,
          type: NOTIFICATION_TYPES.SYSTEM,
          title: 'Đơn hàng đã bị hủy',
          body: `Công việc "${job.title}" đã tự động hủy vì quá giờ hẹn mà chưa có thợ được chọn.`,
          payload: { job_id: jobId },
        })
        .catch(() => undefined);
    }

    // Hoàn voucher/điểm đã dùng cho đơn (idempotent qua benefits_restored_at).
    await this.restoreJobBenefitsOnCancel(job);

    this.emitJobStatusChange(job);

    const body = `Đơn "${job.title}" đã tự động hủy vì quá giờ hẹn mà chưa có thợ nhận.`;
    await this.notificationsService.create({
      userId: customerId,
      type: NOTIFICATION_TYPES.JOB_AUTO_CANCELLED,
      title: 'Đơn đã tự động hủy',
      body,
      payload: { job_id: jobId },
    });
    await this.sendJobEmailToCustomer(
      job,
      '[GreenHouse] Đơn đã tự động hủy vì quá giờ hẹn',
      body,
      `Job "${job.title}" was automatically cancelled because no helper had taken it 5 minutes past the scheduled time. You can post a new job in the GreenHouse app anytime.`,
    );
    this.logger.log(
      `sweepOverdueUnassignedJobs: auto-cancelled job ${jobId} (no helper by start+5m)`,
    );
  }

  /** R7 item 1: gửi mail sự kiện đơn cho khách (best-effort, không ném lỗi). */
  private async sendJobEmailToCustomer(
    job: JobDocument,
    subject: string,
    bodyVi: string,
    bodyEn: string,
  ): Promise<void> {
    try {
      const customer = await this.userModel
        .findById(job.customer_id)
        .select('email full_name')
        .lean()
        .exec();
      const email = (customer as any)?.email as string | undefined;
      if (!email || !this.mailService?.sendJobEmail) return;
      const name = (customer as any)?.full_name || 'bạn';
      const text = `Xin chào ${name},\n\n${bodyVi}\n\n${bodyEn}\n\nTrân trọng,\nĐội ngũ GreenHouse`;
      const html = `<div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; padding: 24px;"><h2 style="color: #10B981; margin: 0 0 16px;">GREENHOUSE</h2><p>Xin chào ${name},</p><p>${bodyVi}</p><p style="color: #6B7280;">${bodyEn}</p><p style="font-size: 12px; color: #9CA3AF;">&copy; ${new Date().getFullYear()} GreenHouse.</p></div>`;
      await this.mailService.sendJobEmail(email, subject, text, html);
    } catch (err) {
      this.logger.warn(`sendJobEmailToCustomer job ${job._id} failed: ${(err as Error).message}`);
    }
  }

  /**
   * R7 watchdog (iii)/(iv): phát hiện đơn có nguy cơ kẹt — DETECT + NOTIFY
   * + lưu cờ để admin lọc, KHÔNG tự sửa. Chỉ thông báo khi cờ MỚI xuất
   * hiện (so với at_risk_flags đã lưu) để không spam mỗi vòng quét.
   * - helper_no_start (thợ chưa bắt đầu 1h sau giờ hẹn): nhắc khách (gợi ý
   *   liên hệ thợ / SOS tìm thợ khác) + nhắc thợ.
   * - review_waiting_3d: nhắc khách nghiệm thu.
   * - review_waiting_7d: nhắc lại khách + leo thang tới admin (notifyAdmins).
   * Ngưỡng 1h/3d/7d là ĐỀ XUẤT, chưa được Vinh quyết — nếu Vinh đổi ngưỡng,
   * chỉ cần đổi hằng trong at-risk.ts. Không hủy/hoàn/gán lại ở đây.
   * Nhịp 15 phút (các cửa sổ tính bằng giờ/ngày nên không cần quét dày).
   */
  @Cron('*/15 * * * *')
  async sweepAtRiskJobs(): Promise<void> {
    const nowMs = Date.now();
    const candidates = await this.jobModel
      .find({
        $or: [
          {
            status: {
              $in: [
                JobStatus.CONFIRMED,
                JobStatus.HELPER_ON_THE_WAY,
                JobStatus.HELPER_ARRIVED,
                JobStatus.PENDING_REVIEW,
              ],
            },
          },
          // Đơn đã mang cờ phải được quét lại để xóa cờ khi hết kẹt
          // (VD thợ đã bắt đầu → IN_PROGRESS không nằm trong danh sách trên).
          { at_risk_flags: { $exists: true, $ne: [] } },
        ],
      })
      .exec();

    for (const job of candidates) {
      try {
        const flags = detectAtRiskFlags(job as any, nowMs);
        const stored: string[] = (job as any).at_risk_flags ?? [];
        const newFlags = flags.filter(f => !stored.includes(f));

        if (newFlags.includes(AT_RISK_HELPER_NO_START)) {
          const jobId = String(job._id);
          await Promise.allSettled([
            this.notificationsService.create({
              userId: String(job.customer_id),
              type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
              title: 'Thợ chưa bắt đầu công việc',
              body: `Thợ phụ trách đơn "${job.title}" chưa bắt đầu sau 1 giờ kể từ giờ hẹn (${job.preferred_time_start}). Bạn có thể liên hệ thợ hoặc yêu cầu thợ khác (SOS).`,
              payload: { job_id: jobId },
            }),
            job.helper_id
              ? this.notificationsService.create({
                  userId: String(job.helper_id),
                  type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
                  title: 'Bạn chưa bắt đầu công việc',
                  body: `Đơn "${job.title}" đã đến giờ làm (${job.preferred_time_start}) mà bạn chưa bắt đầu. Vui lòng bắt đầu hoặc liên hệ khách hàng.`,
                  payload: { job_id: jobId },
                })
              : Promise.resolve(),
          ]);
        }
        if (newFlags.includes(AT_RISK_REVIEW_WAITING_3D)) {
          await this.notificationsService.create({
            userId: String(job.customer_id),
            type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
            title: 'Đơn đang chờ bạn nghiệm thu',
            body: `Đơn "${job.title}" đã hoàn thành và đang chờ bạn nghiệm thu. Vui lòng xác nhận để thợ nhận thu nhập.`,
            payload: { job_id: String(job._id) },
          });
        }
        if (newFlags.includes(AT_RISK_REVIEW_WAITING_7D)) {
          await Promise.allSettled([
            this.notificationsService.create({
              userId: String(job.customer_id),
              type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
              title: 'Đơn đang chờ bạn nghiệm thu',
              body: `Đơn "${job.title}" đã hoàn thành 7 ngày mà chưa được nghiệm thu. Vui lòng xác nhận hoặc liên hệ hỗ trợ.`,
              payload: { job_id: String(job._id) },
            }),
            this.notificationsService.notifyAdmins({
              type: NOTIFICATION_TYPES.SYSTEM,
              title: 'Đơn chờ nghiệm thu quá 7 ngày',
              body: `Đơn "${job.title}" (${job._id}) đã PENDING_REVIEW 7 ngày mà khách chưa nghiệm thu. Cần admin kiểm tra.`,
              payload: { job_id: String(job._id) },
            }),
          ]);
        }

        // Lưu cờ mới (và mốc phát hiện lần đầu) / xóa cờ khi đơn hết kẹt.
        if (flags.length === 0) {
          if (stored.length > 0) {
            await this.jobModel
              .updateOne(
                { _id: job._id },
                { $set: { at_risk_flags: [] }, $unset: { at_risk_detected_at: '' } },
              )
              .exec();
          }
        } else if (stored.length === 0) {
          await this.jobModel
            .updateOne(
              { _id: job._id },
              { $set: { at_risk_flags: flags, at_risk_detected_at: new Date(nowMs) } },
            )
            .exec();
        } else if (flags.join(',') !== stored.join(',')) {
          await this.jobModel
            .updateOne({ _id: job._id }, { $set: { at_risk_flags: flags } })
            .exec();
        }
      } catch (err) {
        this.logger.warn(`sweepAtRiskJobs job ${job._id} failed: ${(err as Error).message}`);
      }
    }
  }

  /**
   * F7 (A25): Quét và thử lại hoàn tiền cho các đơn hủy bị lỗi thanh toán
   */
  @Cron('*/5 * * * *')
  async sweepPendingRefundRetries(): Promise<number> {
    try {
      const pendingJobs = await this.jobModel
        .find({
          status: { $in: [JobStatus.CANCELLED, JobStatus.REFUNDED, JobStatus.COMPLETED] },
          refund_pending_retry: true,
          refund_pending_amount: { $gt: 0 },
          refund_retry_count: { $lt: 5 },
        })
        .exec();

      let recovered = 0;
      for (const job of pendingJobs) {
        // G1 (F7): lưu số tiền hoàn vào biến local TRƯỚC khi gán undefined —
        // dùng job.refund_pending_amount sau save() sẽ là undefined và ném
        // TypeError, làm mất notification + tăng sai refund_retry_count.
        const refundAmount = job.refund_pending_amount!;

        // G1 (H8): guard idempotency — tiền có thể đã hoàn xong ở lần quét
        // trước nhưng job.save() ở dưới lỗi nên cờ retry còn sót. Chỉ hoàn
        // lại khi chưa có giao dịch hoàn tiền thành công cho đơn này (kiểm
        // tra sổ giao dịch) và đơn chưa ở trạng thái đã-hoàn; nếu đã hoàn
        // rồi thì chỉ đồng bộ lại trạng thái + thông báo, KHÔNG hoàn nữa.
        // Guard đọc lỗi → bỏ qua đơn này trong lần quét này (fail-closed:
        // không hoàn khi chưa chứng minh được là chưa hoàn).
        try {
          let refundedSoFar = 0;
          if (typeof this.paymentsService?.getTotalRefundedForJob === 'function') {
            refundedSoFar = await this.paymentsService.getTotalRefundedForJob(String(job._id));
          } else if (typeof this.paymentsService?.hasSuccessfulRefund === 'function') {
            refundedSoFar = (await this.paymentsService.hasSuccessfulRefund(String(job._id)))
              ? refundAmount
              : 0;
          }
          const remainingRefund = Math.max(0, refundAmount - refundedSoFar);

          if (job.payment_status === PaymentStatus.REFUNDED || remainingRefund <= 0) {
            job.payment_status = PaymentStatus.REFUNDED;
            job.refund_pending_retry = false;
            job.refund_pending_amount = undefined;
            job.refund_pending_reason = undefined;
            await job.save();

            await this.notificationsService
              .create({
                userId: String(job.customer_id),
                type: NOTIFICATION_TYPES.REFUND_RECEIVED,
                title: 'Hoàn tiền đơn hàng đã hủy',
                body: `Đã hoàn ${refundAmount.toLocaleString('vi-VN')}₫ vào ví của bạn cho công việc "${job.title}"`,
                payload: { job_id: String(job._id), amount: refundAmount },
              })
              .catch(() => undefined);

            recovered++;
            continue;
          }
        } catch (guardErr) {
          this.logger.error(
            `Refund guard for job ${job._id} failed: ${(guardErr as Error).message} — bỏ qua lần quét này`,
          );
          continue;
        }

        try {
          let refundedSoFar = 0;
          if (typeof this.paymentsService?.getTotalRefundedForJob === 'function') {
            refundedSoFar = await this.paymentsService.getTotalRefundedForJob(String(job._id));
          }
          const toRefund = Math.max(0, refundAmount - refundedSoFar);
          if (toRefund <= 0) continue;

          await this.paymentsService.refundCustomer(
            String(job.customer_id),
            String(job._id),
            toRefund,
            job.refund_pending_reason || 'Thử lại hoàn tiền đơn hủy',
          );
          job.payment_status = PaymentStatus.REFUNDED;
          job.refund_pending_retry = false;
          job.refund_pending_amount = undefined;
          job.refund_pending_reason = undefined;
          await job.save();

          await this.notificationsService
            .create({
              userId: String(job.customer_id),
              type: NOTIFICATION_TYPES.REFUND_RECEIVED,
              title: 'Hoàn tiền đơn hàng đã hủy',
              body: `Đã hoàn ${refundAmount.toLocaleString('vi-VN')}₫ vào ví của bạn cho công việc "${job.title}"`,
              payload: { job_id: String(job._id), amount: refundAmount },
            })
            .catch(() => undefined);

          recovered++;
        } catch (err) {
          // G1: refund_retry_count chỉ tăng khi lần thử lại thật sự thất bại.
          // Trước đây TypeError ở notification (đọc refund_pending_amount
          // sau khi đã gán undefined) cũng rơi vào đây dù tiền đã hoàn xong.
          job.refund_retry_count = (job.refund_retry_count || 0) + 1;
          // P1-3: Khi đạt 5 lần thất bại, đơn rơi khỏi sweep. Báo admin đối soát, báo khách chờ xử lý thủ công!
          if (job.refund_retry_count >= 5) {
            (job as any).admin_attention = true;
            (job as any).admin_note =
              `Hoàn tiền tự động thất bại 5 lần (${(err as Error).message}). Cần đối soát ví thủ công.`;
            await this.notificationsService
              .notifyAdmins({
                type: NOTIFICATION_TYPES.SYSTEM,
                title: 'Cần đối soát hoàn tiền đơn hàng',
                body: `Đơn "${job.title}" (${job._id}) hoàn ${refundAmount.toLocaleString('vi-VN')}₫ thất bại 5 lần. Cần admin xử lý thủ công.`,
                payload: {
                  job_id: String(job._id),
                  amount: refundAmount,
                  customer_id: String(job.customer_id),
                },
              })
              .catch(() => undefined);

            await this.notificationsService
              .create({
                userId: String(job.customer_id),
                type: NOTIFICATION_TYPES.SYSTEM,
                title: 'Hoàn tiền đơn hàng đang được xử lý thủ công',
                body: `Hệ thống gặp sự cố khi tự động hoàn tiền cho đơn "${job.title}". Nhân viên hỗ trợ đang đối soát và sẽ hoàn tiền vào ví cho bạn trong thời gian sớm nhất.`,
                payload: { job_id: String(job._id), amount: refundAmount },
              })
              .catch(() => undefined);
          }
          await job.save().catch(() => undefined);
          this.logger.error(`Retry refund for job ${job._id} failed: ${(err as Error).message}`);
        }
      }
      return recovered;
    } catch (err) {
      this.logger.error(`sweepPendingRefundRetries failed: ${(err as Error).message}`);
      return 0;
    }
  }

  // ─── Private offer (gửi riêng cho thợ yêu thích) ──────────────────────────

  /** Job đang trong thời gian ưu tiên riêng cho 1 thợ hay không */
  isPrivateOfferActive(job: {
    private_offer_helper_id?: Types.ObjectId | string | null;
    private_offer_expires_at?: Date | null;
  }): boolean {
    return Boolean(
      job.private_offer_helper_id &&
      job.private_offer_expires_at &&
      new Date(job.private_offer_expires_at).getTime() > Date.now(),
    );
  }

  private async applyPrivateOffer(
    customerId: string,
    helperId: string,
    hours: number | undefined,
    skipFavoriteCheck: boolean,
  ): Promise<{ helper_id: Types.ObjectId; expires_at: Date }> {
    if (!skipFavoriteCheck) {
      const isFav = await this.favoritesService.isFavorite(customerId, helperId);
      if (!isFav) {
        throw new BadRequestException(
          'Thợ này chưa có trong danh sách yêu thích của bạn. Hãy thêm thợ vào mục Yêu thích trước khi gửi riêng.',
        );
      }
    }
    if (!(await this.isVerifiedHelper(helperId))) {
      throw new BadRequestException('Thợ được chọn chưa hoàn tất xác thực e-KYC');
    }
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + (hours ?? PRIVATE_OFFER_DEFAULT_HOURS));
    return { helper_id: new Types.ObjectId(helperId), expires_at: expiresAt };
  }

  private async notifyPrivateOfferHelper(job: JobDocument, helperId: string): Promise<void> {
    this.gateway.emitToUser(helperId, SOCKET_EVENTS.JOB_PRIVATE_OFFER, {
      job_id: String(job._id),
      status: job.status,
      private_offer_expires_at: job.private_offer_expires_at,
    });
    await this.notificationsService
      .create({
        userId: helperId,
        type: NOTIFICATION_TYPES.NEW_JOB_NEARBY,
        title: '⭐ Bạn được khách quen gửi việc riêng!',
        body: `Đơn "${job.title}" đang ưu tiên dành cho bạn. Hãy gửi báo giá trước khi đơn mở công khai.`,
        payload: { job_id: String(job._id), is_private_offer: true },
      })
      .catch(() => undefined);
  }

  // ─── Helper: add event to job ────────────────────────────────────────────

  private addEvent(
    job: JobDocument,
    status: JobStatus,
    actorId: string,
    actorRole: string,
    note?: string,
  ) {
    // B3: actor 'system' (sweep hết hạn) không phải ObjectId hợp lệ —
    // `new Types.ObjectId('system')` ném BSONError, làm sweep bước 1 chết
    // ngay trước job.save() và kẹt toàn bộ sweep 5 phút (bước 2–4 không
    // bao giờ chạy) từ lúc có đơn đầu tiên hết hạn. Dùng sentinel
    // ObjectId toàn 0 cho actor hệ thống để giữ đúng kiểu schema.
    const actorObjectId = Types.ObjectId.isValid(actorId)
      ? new Types.ObjectId(actorId)
      : new Types.ObjectId('000000000000000000000000');
    job.events.push({
      status,
      note,
      actor_id: actorObjectId,
      actor_role: actorRole,
      timestamp: new Date(),
    });
    job.status = status;
  }

  /**
   * Danh sách trạng thái đơn mà thợ đang bận làm việc (không thể nhận việc mới).
   * Bao gồm cả PENDING_REVIEW (chờ khách nghiệm thu).
   */
  static readonly ACTIVE_HELPER_JOB_STATUSES: JobStatus[] = [
    JobStatus.CONFIRMED,
    JobStatus.HELPER_ON_THE_WAY,
    JobStatus.HELPER_ARRIVED,
    JobStatus.IN_PROGRESS,
    JobStatus.PENDING_REVIEW,
  ];

  async setHelperBusy(helperId: string | Types.ObjectId, busy: boolean) {
    return setHelperBusyWithModels(this.helperModel, this.jobModel, helperId, busy, this.gateway);
  }

  async isVerifiedHelper(userId: string | Types.ObjectId): Promise<boolean> {
    const found = await this.helperModel
      .exists({
        user_id: new Types.ObjectId(String(userId)),
        verification_status: VerificationStatus.APPROVED,
      })
      .exec();
    return !!found;
  }

  async requireVerifiedHelper(userId: string): Promise<void> {
    const user = await this.userModel.findById(userId).select('is_verified').lean();
    if (user && user.is_verified === false) {
      throw new BadRequestException(
        'Tài khoản thợ chưa được xác minh qua email. Vui lòng xác minh email trước khi nhận việc hoặc gửi báo giá.',
      );
    }
    if (!(await this.isVerifiedHelper(userId))) {
      throw new ForbiddenException(
        'Bạn cần hoàn tất xác thực danh tính (e-KYC) để xem và nhận việc.',
      );
    }
  }

  private validateTransition(from: JobStatus, to: JobStatus) {
    if (!isValidJobTransition(from, to)) {
      throw new BadRequestException(`Không thể chuyển trạng thái từ "${from}" sang "${to}"`);
    }
  }

  // ─── Check Helper Schedule Conflict (Chống trùng lịch hẹn - A51) ────────────────

  async checkHelperScheduleConflict(
    helperId: string | Types.ObjectId,
    preferredDate?: Date,
    preferredTimeStart?: string,
    excludeJobId?: string,
    preferredTimeEnd?: string,
    durationHours?: number,
  ): Promise<void> {
    if (!preferredDate || !preferredTimeStart || preferredTimeStart.includes('Khẩn cấp')) {
      return;
    }

    const startOfDay = new Date(preferredDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(preferredDate);
    endOfDay.setHours(23, 59, 59, 999);

    const helperOid = new Types.ObjectId(String(helperId));
    const query: Record<string, unknown> = {
      $or: [
        { helper_id: helperOid },
        { team: { $elemMatch: { helper_id: helperOid, status: 'accepted' } } },
      ],
      status: {
        $in: [
          JobStatus.CONFIRMED,
          JobStatus.HELPER_ON_THE_WAY,
          JobStatus.HELPER_ARRIVED,
          JobStatus.IN_PROGRESS,
          JobStatus.PENDING_REVIEW,
          JobStatus.DISPUTED,
        ],
      },
      preferred_date: { $gte: startOfDay, $lte: endOfDay },
    };
    if (excludeJobId && Types.ObjectId.isValid(excludeJobId)) {
      query['_id'] = { $ne: new Types.ObjectId(excludeJobId) };
    }

    const existingJobs = await this.jobModel
      .find(query)
      .select('title preferred_time_start preferred_time_end estimated_duration')
      .exec();

    const parseTimeRange = (
      timeStart?: string,
      timeEnd?: string,
      durHours?: number,
    ): [number, number] | null => {
      if (!timeStart || !/^\d{1,2}:\d{2}$/.test(timeStart.trim())) return null;
      const [sh, sm] = timeStart.trim().split(':').map(Number);
      const startMin = sh * 60 + sm;
      let endMin: number;
      if (timeEnd && /^\d{1,2}:\d{2}$/.test(timeEnd.trim())) {
        const [eh, em] = timeEnd.trim().split(':').map(Number);
        endMin = eh * 60 + em;
      } else {
        const h = durHours && durHours > 0 ? durHours : 2;
        endMin = startMin + Math.round(h * 60);
      }
      return [startMin, endMin];
    };

    const targetRange = parseTimeRange(preferredTimeStart, preferredTimeEnd, durationHours);
    if (!targetRange) return;

    for (const exJob of existingJobs) {
      const exRange = parseTimeRange(
        exJob.preferred_time_start,
        exJob.preferred_time_end,
        exJob.estimated_duration,
      );
      if (!exRange) continue;

      // Check overlap: max(startA, startB) < min(endA, endB)
      if (Math.max(targetRange[0], exRange[0]) < Math.min(targetRange[1], exRange[1])) {
        const exStart = exJob.preferred_time_start ?? '??:??';
        const exEnd = exJob.preferred_time_end ?? '';
        const exTimeStr = exEnd ? `${exStart}–${exEnd}` : exStart;
        throw new ConflictException(
          `Thợ đã có công việc "${exJob.title}" (${exTimeStr}) trùng khung giờ làm việc ngày này.`,
        );
      }
    }
  }

  // ─── Realtime: emit job status change to all participants ─────────────────

  emitJobStatusChange(job: JobDocument) {
    const payload = {
      job_id: String(job._id),
      status: job.status,
      updated_at: new Date().toISOString(),
    };
    this.gateway.emitToJob(String(job._id), SOCKET_EVENTS.JOB_STATUS_CHANGED, payload);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.JOB_STATUS_CHANGED, payload);
    if (job.helper_id) {
      this.gateway.emitToUser(String(job.helper_id), SOCKET_EVENTS.JOB_STATUS_CHANGED, payload);
    }
  }

  emitJobCompleted(job: JobDocument) {
    const jobId = String(job._id);
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_COMPLETED, {
      job_id: jobId,
      completed_at: new Date().toISOString(),
    });
    if (job.helper_id) {
      this.gateway.emitToUser(String(job.helper_id), SOCKET_EVENTS.JOB_COMPLETED, {
        job_id: jobId,
      });
    }
  }

  emitJobCancelled(job: JobDocument, reason?: string, cancelledBy = 'admin') {
    const jobId = String(job._id);
    const cancelPayload = {
      job_id: jobId,
      cancelled_by: cancelledBy,
      reason: reason || 'Đã hủy',
    };
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_CANCELLED, cancelPayload);
    if (job.is_sos) {
      this.gateway.emitToJob(jobId, SOCKET_EVENTS.SOS_CANCELLED, cancelPayload);
    }
  }

  // ─── Customer: Create Job ─────────────────────────────────────────────────

  async createJob(
    customerId: string,
    dto: CreateJobDto,
    opts?: {
      privateOfferHelperId?: string;
      privateOfferHours?: number;
      skipFavoriteCheck?: boolean;
      recurringPlanId?: string;
      occurrenceDate?: string;
      isWarranty?: boolean;
      warrantySourceJobId?: string;
    },
  ): Promise<JobDocument> {
    // A103: Chặn đặt đơn khi tài khoản chưa xác minh email
    const customerUser = await this.userModel.findById(customerId).select('is_verified').lean();
    if (customerUser && customerUser.is_verified === false) {
      // R11 (L10): mang mã ổn định EMAIL_NOT_VERIFIED để client match theo
      // mã thay vì theo nội dung message tiếng Việt (xem HttpExceptionFilter).
      throw new BadRequestException({
        message:
          'Tài khoản chưa được xác minh qua email. Vui lòng xác minh email trước khi tạo đơn.',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    // A10: Đơn yêu cầu bắt buộc phải có ít nhất dịch vụ trong danh mục hoặc tên dịch vụ tùy chỉnh
    if (!dto.service_id && !dto.custom_service_name?.trim()) {
      throw new BadRequestException(
        'Đơn yêu cầu phải có ít nhất dịch vụ trong danh mục hoặc tên dịch vụ tùy chỉnh',
      );
    }

    // B62: Địa chỉ làm việc không được trống — thợ cần biết đi đâu
    if (!dto.address?.full_address?.trim()) {
      throw new BadRequestException('Vui lòng nhập địa chỉ làm việc');
    }

    // B4: Chặn giá mong muốn < 50.000₫
    if (dto.target_price !== undefined && dto.target_price < 50000) {
      throw new BadRequestException('Giá mong muốn tối thiểu là 50.000₫');
    }

    // A1: Chặn thời điểm bắt đầu trong quá khứ (giờ Asia/Ho_Chi_Minh)
    if (
      dto.preferred_date &&
      dto.preferred_time_start &&
      /^\d{1,2}:\d{2}$/.test(dto.preferred_time_start.trim())
    ) {
      const dateStr = toVnDateString(dto.preferred_date);
      const [h, m] = dto.preferred_time_start.trim().split(':').map(Number);
      const startUtc = new Date(
        `${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+07:00`,
      );
      const nowUtcWithBuffer = new Date(Date.now() - 2 * 60 * 1000);
      if (startUtc < nowUtcWithBuffer) {
        throw new BadRequestException('Thời gian bắt đầu dịch vụ không được ở trong quá khứ');
      }
    }

    // G3 (R1): Giờ bắt đầu phải trong giờ làm việc 07:00–22:00 — cùng khung
    // với gate ở selectQuote. Không chặn ở đây thì đơn tạo hợp lệ lúc
    // 23:00/06:00 vẫn nhận báo giá bình thường, tới lúc chọn mới bị 400
    // và kẹt vĩnh viễn.
    if (dto.preferred_time_start && /^\d{1,2}:\d{2}$/.test(dto.preferred_time_start.trim())) {
      const [sh, sm] = dto.preferred_time_start.trim().split(':').map(Number);
      const startMin = sh * 60 + sm;
      if (startMin < 7 * 60 || startMin > 22 * 60) {
        throw new BadRequestException(
          'Giờ làm việc phải trong khung 07:00–22:00. Vui lòng chọn giờ bắt đầu trong khung giờ này.',
        );
      }
    }

    // A9: Kiểm tra thời lượng tối thiểu 15 phút, tối đa 12 giờ, và giờ kết thúc sau giờ bắt đầu
    if (
      dto.preferred_time_start &&
      dto.preferred_time_end &&
      /^\d{1,2}:\d{2}$/.test(dto.preferred_time_start.trim()) &&
      /^\d{1,2}:\d{2}$/.test(dto.preferred_time_end.trim())
    ) {
      const [sh, sm] = dto.preferred_time_start.trim().split(':').map(Number);
      const [eh, em] = dto.preferred_time_end.trim().split(':').map(Number);
      const startMin = sh * 60 + sm;
      const endMin = eh * 60 + em;
      if (endMin <= startMin) {
        throw new BadRequestException('Giờ kết thúc phải sau giờ bắt đầu');
      }
      const durMin = endMin - startMin;
      if (durMin < 15) {
        throw new BadRequestException('Thời lượng công việc tối thiểu là 15 phút');
      }
      if (durMin > 12 * 60) {
        throw new BadRequestException('Thời lượng công việc tối đa là 12 giờ');
      }
    }

    // G12 (B62): createJob phải kiểm tra duration — cùng thang với phía báo
    // giá (CreateQuoteDto.estimated_duration: 0,5–12 giờ). Đơn phải có ít
    // nhất 1 tín hiệu thời lượng: estimated_duration, hoặc cặp giờ bắt đầu +
    // giờ kết thúc (đã kiểm tra 15 phút–12 giờ ở A9 trên đây).
    const startStr = dto.preferred_time_start?.trim();
    const endStr = dto.preferred_time_end?.trim();
    const hasTimeRange =
      startStr !== undefined &&
      endStr !== undefined &&
      /^\d{1,2}:\d{2}$/.test(startStr) &&
      /^\d{1,2}:\d{2}$/.test(endStr);
    if (dto.estimated_duration !== undefined && dto.estimated_duration !== null) {
      if (
        typeof dto.estimated_duration !== 'number' ||
        !Number.isFinite(dto.estimated_duration) ||
        dto.estimated_duration < 0.5 ||
        dto.estimated_duration > 12
      ) {
        throw new BadRequestException('Thời lượng công việc phải từ 0,5 đến 12 giờ');
      }
    } else if (!hasTimeRange) {
      throw new BadRequestException(
        'Vui lòng nhập thời lượng công việc (giờ bắt đầu + giờ kết thúc hoặc thời lượng ước tính)',
      );
    }

    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + JOB_OPEN_EXPIRY_HOURS);

    // Voucher: kiểm tra mã hợp lệ ngay khi đăng job (ghi nhận lượt dùng ở bước thanh toán)
    let voucherCode: string | undefined;
    if (dto.voucher_code) {
      const voucher = await this.vouchersService.assertCodeAttachable(dto.voucher_code, customerId);
      voucherCode = voucher.code;
    }

    // Ưu tiên gửi riêng: lấy từ opts (nội bộ / đặt lại / định kỳ) hoặc từ DTO của khách
    const offerHelperId = opts?.privateOfferHelperId ?? dto.private_offer_helper_id;
    const offer = offerHelperId
      ? await this.applyPrivateOffer(
          customerId,
          offerHelperId,
          opts?.privateOfferHours ?? dto.private_offer_hours,
          opts?.skipFavoriteCheck ?? false,
        )
      : null;

    // Giá cam kết (Feature 7): snapshot mô hình giá của dịch vụ vào đơn.
    // Dịch vụ 'fixed' + fixed_price > 0 → đơn giá cam kết, thợ nhận trực tiếp.
    const serviceForPricing = dto.service_id
      ? await this.serviceModel
          .findById(dto.service_id)
          .select('pricing_model fixed_price')
          .lean()
          .exec()
      : null;
    // Đơn bảo hành (Feature 9) luôn miễn phí → không snapshot giá cam kết dù
    // dịch vụ gốc là fixed (tránh accept-fixed tính tiền cho đơn bảo hành).
    const isFixedPrice =
      !opts?.isWarranty &&
      serviceForPricing?.pricing_model === 'fixed' &&
      (serviceForPricing?.fixed_price ?? 0) > 0;

    const job = await this.jobModel.create({
      customer_id: new Types.ObjectId(customerId),
      service_id: dto.service_id ? new Types.ObjectId(dto.service_id) : undefined,
      custom_service_name: dto.custom_service_name,
      target_price: dto.target_price,
      status: JobStatus.OPEN,
      is_fixed_price: isFixedPrice,
      fixed_price: isFixedPrice ? (serviceForPricing?.fixed_price ?? 0) : 0,
      is_warranty: opts?.isWarranty ?? false,
      warranty_source_job_id: opts?.warrantySourceJobId
        ? new Types.ObjectId(opts.warrantySourceJobId)
        : undefined,
      title: dto.title,
      description: dto.description,
      photos: dto.photos ?? [],
      videos: dto.videos ?? [],
      address: {
        full_address: dto.address.full_address,
        ward: dto.address.ward,
        district: dto.address.district,
        city: dto.address.city,
        location: { type: 'Point', coordinates: dto.address.location.coordinates },
        notes: dto.address.notes,
      },
      preferred_date: dto.preferred_date ? new Date(dto.preferred_date) : undefined,
      preferred_time_start: dto.preferred_time_start,
      preferred_time_end: dto.preferred_time_end,
      estimated_duration: dto.estimated_duration,
      unit_quantity: dto.unit_quantity ?? 1,
      helpers_needed: dto.helpers_needed ?? 1,
      requested_tier: normalizeRequestedTier(dto.requested_tier),
      matching_mode: (dto.helpers_needed ?? 1) > 1 ? 'legacy_top3' : 'batch_hungarian',
      is_flexible_time: dto.is_flexible_time ?? false,
      private_offer_helper_id: offer?.helper_id,
      private_offer_expires_at: offer?.expires_at,
      voucher_code: voucherCode,
      recurring_plan_id: opts?.recurringPlanId
        ? new Types.ObjectId(opts.recurringPlanId)
        : undefined,
      occurrence_date: opts?.occurrenceDate,
      expires_at: expiresAt,
      events: [
        {
          status: JobStatus.OPEN,
          actor_id: new Types.ObjectId(customerId),
          actor_role: 'customer',
          timestamp: new Date(),
          note: offer
            ? 'Đăng yêu cầu (ưu tiên gửi riêng cho thợ yêu thích)'
            : opts?.recurringPlanId
              ? 'Đăng yêu cầu (từ gói định kỳ)'
              : 'Đăng yêu cầu',
        },
      ],
    });

    if (offer) {
      await this.notifyPrivateOfferHelper(job, String(offer.helper_id));
    } else {
      await this.notifyNearbyHelpers(job);
    }

    this.gateway.emitToUser(customerId, SOCKET_EVENTS.JOB_CREATED, {
      job_id: String(job._id),
      status: job.status,
    });

    // A77: Thông báo cho Admin khi có đơn mới được tạo
    void this.notificationsService
      .notifyAdmins({
        type: NOTIFICATION_TYPES.JOB_CREATED,
        title: 'Có công việc mới',
        body: `Khách hàng vừa tạo công việc "${job.title}".`,
        payload: { job_id: String(job._id) },
      })
      .catch(() => undefined);

    return job;
  }

  // ─── Customer: Mở công khai đơn đang gửi riêng ─────────────────────────────

  async releasePrivateOffer(customerId: string, jobId: string): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.customer_id.toString() !== customerId) throw new ForbiddenException();
    if (!this.isPrivateOfferActive(job)) {
      throw new BadRequestException('Đơn này không còn trong thời gian gửi riêng');
    }

    job.private_offer_helper_id = undefined;
    job.private_offer_expires_at = undefined;
    this.addEvent(job, job.status, customerId, 'customer', 'Mở công khai cho tất cả thợ');
    await job.save();

    await this.notifyNearbyHelpers(job);
    this.emitJobStatusChange(job);
    return job;
  }

  /**
   * H2/H3 (R2/R3): Giờ bắt đầu mặc định lấy từ đơn gốc phải qua gate
   * 07:00–22:00. createJob cũng chặn, nhưng chặn ở đây cho lỗi nêu rõ giờ
   * gốc + hướng xử lý thay vì 400 chung chung.
   */
  private assertWorkingHoursStart(time: string | undefined, context: string): void {
    if (!time || !/^\d{1,2}:\d{2}$/.test(time.trim())) return;
    const [h, m] = time.trim().split(':').map(Number);
    const startMin = h * 60 + m;
    if (startMin < 7 * 60 || startMin > 22 * 60) {
      throw new BadRequestException(
        `${context} bắt đầu lúc ${time.trim()} nằm ngoài giờ làm việc 07:00–22:00. Vui lòng chọn giờ khác trong khung 07:00–22:00.`,
      );
    }
  }

  /**
   * H2/H3 (R2/R3): Thời lượng hiệu lực cho đơn đặt lại / bảo hành.
   * - Khách nhập estimated_duration trong DTO → ưu tiên, cặp giờ cũ bỏ qua.
   * - Không nhập → đơn gốc chỉ có duration (thiếu giờ kết thúc) thì copy nó;
   *   đơn gốc đã có cặp giờ thì cặp giờ là đủ, không copy duration.
   * - Đơn gốc không có tín hiệu thời lượng nào → lỗi rõ ràng, hướng khách
   *   nhập duration (0,5–12 giờ).
   * - Đơn gốc có duration > 12 giờ (tạo dưới trần cũ 720 giờ): KHÔNG cắt
   *   ngầm (cắt sẽ đổi lén thời lượng công việc) mà báo lỗi rõ ràng để
   *   khách nhập lại duration ≤ 12 giờ qua DTO.
   */
  private resolveInheritedDuration(
    source: JobDocument,
    dtoDuration: number | undefined,
    context: string,
  ): number | undefined {
    const hasTimeRange = Boolean(source.preferred_time_start && source.preferred_time_end);
    if (hasTimeRange && dtoDuration === undefined) return undefined;
    const duration = dtoDuration ?? source.estimated_duration;
    if (duration === undefined || duration === null) {
      throw new BadRequestException(
        `Đơn gốc không có thông tin thời lượng (thiếu cả giờ kết thúc lẫn thời lượng ước tính). Vui lòng nhập thời lượng ${context.toLowerCase()} từ 0,5 đến 12 giờ.`,
      );
    }
    if (
      typeof duration !== 'number' ||
      !Number.isFinite(duration) ||
      duration < 0.5 ||
      duration > 12
    ) {
      if (dtoDuration === undefined) {
        throw new BadRequestException(
          `Đơn gốc có thời lượng ${duration} giờ, vượt trần hiện tại 12 giờ. Vui lòng nhập thời lượng ${context.toLowerCase()} mới từ 0,5 đến 12 giờ.`,
        );
      }
      throw new BadRequestException('Thời lượng công việc phải từ 0,5 đến 12 giờ');
    }
    return duration;
  }

  // ─── Customer: Đặt lại từ 1 đơn đã hoàn thành (1 chạm) ────────────────────

  async rebookJob(
    customerId: string,
    sourceJobId: string,
    dto: RebookJobDto,
  ): Promise<JobDocument> {
    const source = await this.jobModel.findById(sourceJobId).exec();
    if (!source) throw new NotFoundException('Đơn gốc không tồn tại');
    if (source.customer_id.toString() !== customerId) throw new ForbiddenException();
    if (source.status !== JobStatus.COMPLETED && source.status !== JobStatus.EXPIRED) {
      throw new BadRequestException('Chỉ có thể đặt lại từ đơn đã hoàn thành hoặc đã hết hạn');
    }

    // P2-5: Tính ngày mai theo múi giờ Việt Nam (+07:00)
    const vnTomorrow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    vnTomorrow.setUTCDate(vnTomorrow.getUTCDate() + 1);
    const tomorrowVnStr = vnTomorrow.toISOString().slice(0, 10);

    // H3 (R3): giờ đặt lại mặc định lấy từ đơn gốc — phải qua gate
    // 07:00–22:00 (đơn gốc hoàn thành lúc 23:00 thì báo lỗi rõ ràng).
    const startTime = dto.preferred_time_start ?? source.preferred_time_start;
    this.assertWorkingHoursStart(startTime, 'Đơn đặt lại');
    // H3 (R3): đơn gốc chỉ có duration → copy estimated_duration; đơn gốc
    // thiếu mọi tín hiệu thời lượng / duration vượt trần 12 giờ → lỗi rõ ràng.
    const inheritedDuration = this.resolveInheritedDuration(
      source,
      dto.estimated_duration,
      'Đặt lại',
    );

    const createDto: CreateJobDto = {
      service_id: source.service_id ? String(source.service_id) : undefined,
      custom_service_name: source.custom_service_name,
      target_price: source.target_price,
      title: source.title,
      description: source.description,
      photos: source.photos,
      videos: source.videos,
      address: {
        full_address: source.address.full_address,
        ward: source.address.ward,
        district: source.address.district,
        city: source.address.city,
        notes: source.address.notes,
        location: {
          type: 'Point',
          coordinates: source.address.location.coordinates,
        } as CreateJobDto['address']['location'],
      },
      preferred_date: (dto.preferred_date ?? tomorrowVnStr).slice(0, 10),
      preferred_time_start: startTime,
      // Khách nhập duration mới → duration là tín hiệu duy nhất, bỏ giờ kết
      // thúc cũ để tránh 2 tín hiệu mâu thuẫn.
      preferred_time_end:
        dto.estimated_duration !== undefined ? undefined : source.preferred_time_end,
      estimated_duration: inheritedDuration,
      is_flexible_time: source.is_flexible_time,
    };

    // Đặt lại: thợ của đơn cũ được ưu tiên (không bắt buộc phải nằm trong Yêu thích)
    const offerHelperId =
      dto.private_offer !== false && source.helper_id ? String(source.helper_id) : undefined;

    return this.createJob(customerId, createDto, {
      privateOfferHelperId: offerHelperId,
      privateOfferHours: dto.private_offer_hours,
      skipFavoriteCheck: true,
    });
  }

  // ─── Đơn bảo hành 1 chạm (Roadmap Phase 1 — Feature 9) ────────────────────
  // Điều kiện: đơn gốc COMPLETED, là của khách, đã có thợ + hợp đồng; còn
  // trong cửa sổ bảo hành tính từ lúc hoàn thành (contract.completed_at,
  // fallback job.updated_at): contract.warranty_days > 0 ? nó : 30 ngày.

  private async getWarrantyInfo(source: JobDocument): Promise<{
    eligible: boolean;
    windowDays: number;
    contract?: ContractDocument;
    existingWarrantyJobId?: string;
  }> {
    const windowFallback = 30;
    if (source.status !== JobStatus.COMPLETED || !source.helper_id) {
      return { eligible: false, windowDays: windowFallback };
    }
    const contract = await this.contractModel
      .findOne({ job_id: new Types.ObjectId(String(source._id)) })
      .exec();
    if (!contract) return { eligible: false, windowDays: windowFallback };

    const windowDays = contract.warranty_days > 0 ? contract.warranty_days : windowFallback;
    const completedAt = contract.completed_at ?? source.updated_at;
    const deadline = new Date(completedAt).getTime() + windowDays * 24 * 3600 * 1000;
    const eligible = Date.now() <= deadline;

    let existingWarrantyJobId: string | undefined;
    if (eligible) {
      const existing = await this.jobModel
        .findOne({
          warranty_source_job_id: new Types.ObjectId(String(source._id)),
          status: {
            $nin: [JobStatus.COMPLETED, JobStatus.CANCELLED, JobStatus.REFUNDED, JobStatus.EXPIRED],
          },
        })
        .select('_id')
        .exec();
      if (existing) existingWarrantyJobId = String(existing._id);
    }
    return { eligible, windowDays, contract, existingWarrantyJobId };
  }

  /** [Customer] Tạo đơn bảo hành miễn phí từ đơn đã hoàn thành còn hạn bảo hành */
  async createWarrantyJob(
    customerId: string,
    sourceJobId: string,
    dto?: CreateWarrantyDto,
  ): Promise<JobDocument> {
    const source = await this.jobModel.findById(sourceJobId).exec();
    if (!source) throw new NotFoundException('Đơn gốc không tồn tại');
    if (source.customer_id.toString() !== customerId) throw new ForbiddenException();
    if (source.is_warranty) {
      throw new BadRequestException('Không thể tạo bảo hành từ một đơn bảo hành');
    }

    const info = await this.getWarrantyInfo(source);
    if (!info.eligible || !source.helper_id) {
      throw new BadRequestException(
        'Đơn này không còn trong thời gian bảo hành hoặc chưa đủ điều kiện bảo hành (cần đơn đã hoàn thành, có thợ và hợp đồng).',
      );
    }
    if (info.existingWarrantyJobId) {
      throw new ConflictException(
        `Đơn này đã có đơn bảo hành đang xử lý (mã đơn bảo hành: ${info.existingWarrantyJobId}). Vui lòng mở đơn bảo hành đó để theo dõi.`,
      );
    }

    // P2-5: Tính ngày mai theo múi giờ Việt Nam (+07:00)
    const vnTomorrow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    vnTomorrow.setUTCDate(vnTomorrow.getUTCDate() + 1);
    const tomorrowVnStr = vnTomorrow.toISOString().slice(0, 10);

    const issueText =
      dto?.issue_description?.trim() || 'Khách yêu cầu kiểm tra / xử lý lại vấn đề.';
    const chosenDate = dto?.preferred_date?.trim() || tomorrowVnStr;
    const chosenTime = dto?.preferred_time_start?.trim() || source.preferred_time_start || '08:00';

    // H2 (R2): giờ bảo hành mặc định lấy từ đơn gốc — phải qua gate
    // 07:00–22:00 (đơn gốc hoàn thành lúc 23:00 thì báo lỗi rõ ràng).
    this.assertWorkingHoursStart(chosenTime, 'Đơn bảo hành');
    // H2 (R2): đơn gốc chỉ có duration → copy estimated_duration; đơn gốc
    // thiếu mọi tín hiệu thời lượng / duration vượt trần 12 giờ → lỗi rõ ràng.
    const warrantyDuration = this.resolveInheritedDuration(
      source,
      dto?.estimated_duration,
      'Bảo hành',
    );

    const createDto: CreateJobDto = {
      service_id: source.service_id ? String(source.service_id) : undefined,
      custom_service_name: source.custom_service_name,
      target_price: source.target_price,
      // Tiêu đề tối đa 200 ký tự (schema) — chừa chỗ cho tiền tố "Bảo hành: "
      title: `Bảo hành: ${source.title}`.slice(0, 200),
      description:
        `Đơn bảo hành MIỄN PHÍ phát sinh từ đơn gốc "${source.title}" (mã đơn ${String(source._id)}).\n` +
        `• Mô tả vấn đề cần bảo hành: ${issueText}\n` +
        `• Hạn bảo hành: ${info.windowDays} ngày\n\n` +
        `Mô tả đơn gốc: ${source.description}`,
      photos: source.photos,
      videos: source.videos,
      address: {
        full_address: source.address.full_address,
        ward: source.address.ward,
        district: source.address.district,
        city: source.address.city,
        notes: source.address.notes,
        location: {
          type: 'Point',
          coordinates: source.address.location.coordinates,
        } as CreateJobDto['address']['location'],
      },
      preferred_date: chosenDate,
      preferred_time_start: chosenTime,
      // Khách nhập duration mới → duration là tín hiệu duy nhất, bỏ giờ kết
      // thúc cũ để tránh 2 tín hiệu mâu thuẫn.
      preferred_time_end:
        dto?.estimated_duration !== undefined ? undefined : source.preferred_time_end,
      estimated_duration: warrantyDuration,
      is_flexible_time: source.is_flexible_time,
    };

    // Gửi riêng cho chính thợ đã làm đơn gốc trong 72h; thợ nhận qua
    // POST /jobs/:id/accept-fixed (nhánh bảo hành, hợp đồng 0₫).
    return this.createJob(customerId, createDto, {
      privateOfferHelperId: String(source.helper_id),
      privateOfferHours: 72,
      skipFavoriteCheck: true,
      isWarranty: true,
      warrantySourceJobId: sourceJobId,
    });
  }

  private async notifyNearbyHelpers(job: JobDocument): Promise<void> {
    const coordinates = job.address?.location?.coordinates;
    if (
      !Array.isArray(coordinates) ||
      coordinates.length !== 2 ||
      !coordinates.every(Number.isFinite)
    ) {
      return;
    }

    try {
      const candidates = await this.helperModel
        .aggregate<{
          user_id: Types.ObjectId;
          availability?: HelperAvailability;
          distance_meters?: number;
          rating?: number;
          completed_jobs?: number;
          cancellation_timestamps?: Date[];
          performance_score?: number;
        }>([
          {
            $geoNear: {
              near: { type: 'Point', coordinates },
              distanceField: 'distance_meters',
              maxDistance: QUOTE_SERVICE_RADIUS_KM * 1000,
              spherical: true,
              key: 'location',
              query: {
                user_id: { $ne: null },
                status: HelperStatus.ONLINE,
                verification_status: VerificationStatus.APPROVED,
                ...(job.service_id
                  ? {
                      $or: [
                        { service_ids: job.service_id },
                        { service_ids: { $size: 0 } },
                        { service_ids: { $exists: false } },
                        { service_ids: null },
                      ],
                    }
                  : {}),
              },
            },
          },
          {
            $lookup: {
              from: 'users',
              localField: 'user_id',
              foreignField: '_id',
              as: 'user',
            },
          },
          { $unwind: '$user' },
          { $match: { 'user.status': 'active', 'user.is_deleted': { $ne: true } } },
          {
            $project: {
              user_id: 1,
              availability: 1,
              distance_meters: 1,
              rating: 1,
              completed_jobs: 1,
              cancellation_timestamps: 1,
              performance_score: 1,
            },
          },
          { $limit: 100 },
        ])
        .exec();

      const requestedTier = normalizeRequestedTier((job as any).requested_tier);
      const cancelsMap =
        candidates.length > 0 && typeof this.jobModel.find === 'function'
          ? await countHelperSelfCancellationsBatch(
              this.jobModel,
              candidates.map(c => c.user_id),
            ).catch(() => new Map<string, number>())
          : new Map<string, number>();
      const scoreCfg = helperScoreConfigFromEnv(k => process.env[k]);
      const now = new Date();

      // Lịch làm việc (Feature 13) + R44 lọc đúng hạng khách yêu cầu
      const helpers = candidates.filter(candidate => {
        if (
          !this.isAvailableForDate(
            candidate.availability,
            job.preferred_date ?? undefined,
            job.preferred_time_start,
          )
        ) {
          return false;
        }
        if (requestedTier === 'standard') return true;
        const distKm =
          typeof candidate.distance_meters === 'number' && Number.isFinite(candidate.distance_meters)
            ? candidate.distance_meters / 1000
            : -1;
        const scoreRes = computeHelperScore(
          {
            distanceKm: distKm,
            completedJobs: Number(candidate.completed_jobs ?? 0) || 0,
            helperCancels: cancelsMap.get(String(candidate.user_id)) ?? 0,
            rating: candidate.rating ?? null,
            cancellationsInWindow: countCancellationsInWindow(
              candidate.cancellation_timestamps ?? [],
              now,
              scoreCfg.windowDays,
            ),
          },
          scoreCfg,
        );
        const effScore =
          distKm >= 0
            ? scoreRes.total
            : typeof candidate.performance_score === 'number'
              ? candidate.performance_score
              : scoreRes.total;
        return doesHelperMeetTier(effScore, requestedTier);
      });

      // A84: Chỉ phát sự kiện JOB_CREATED tới các thợ phù hợp (đúng dịch vụ, trong khu vực)
      for (const helper of helpers) {
        this.gateway.emitToUser(String(helper.user_id), SOCKET_EVENTS.JOB_CREATED, {
          job_id: String(job._id),
          service_id: job.service_id ? String(job.service_id) : '',
          status: job.status,
        });
      }

      const district = job.address?.district ? ` tại ${job.address.district}` : '';
      const notifications = await Promise.allSettled(
        helpers.map(helper =>
          this.notificationsService.create({
            userId: String(helper.user_id),
            type: NOTIFICATION_TYPES.NEW_JOB_NEARBY,
            title: 'Có đơn mới gần bạn',
            body: `${job.title}${district}. Mở mục Công việc để xem chi tiết và gửi báo giá.`,
            payload: {
              job_id: String(job._id),
              service_id: job.service_id ? String(job.service_id) : '',
              is_sos: false,
            },
          }),
        ),
      );
      const failedCount = notifications.filter(result => result.status === 'rejected').length;
      if (failedCount > 0) {
        this.logger.warn(`Could not deliver ${failedCount} nearby-job notifications`);
      }
    } catch (error) {
      this.logger.warn(
        `Could not find or notify helpers for job ${String(job._id)}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * R7 item 3: nút "Gửi lại cho thợ gần đây" trên banner đơn quá giờ hẹn.
   * Tái dùng đúng cơ chế phát đơn lúc tạo (notifyNearbyHelpers — socket
   * JOB_CREATED + thông báo NEW_JOB_NEARBY cho thợ ONLINE gần đó), KHÔNG
   * dựng hệ thống broadcast mới. Chỉ chủ đơn, đơn còn mở và chưa có thợ mới
   * gửi lại được; chống spam bằng khoảng cách tối thiểu 10 phút/lần.
   */
  async rebroadcastJob(
    customerId: string,
    jobId: string,
  ): Promise<{ success: boolean; message: string }> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.customer_id.toString() !== customerId) throw new ForbiddenException();
    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException('Chỉ có thể gửi lại đơn đang mở nhận báo giá');
    }
    if (job.helper_id) {
      throw new BadRequestException('Đơn đã có thợ phụ trách, không cần gửi lại');
    }
    const lastAt = job.last_rebroadcast_at ? new Date(job.last_rebroadcast_at).getTime() : 0;
    if (Date.now() - lastAt < 10 * 60 * 1000) {
      throw new BadRequestException(
        'Vừa gửi lại, vui lòng đợi vài phút rồi gửi lại cho thợ gần đây',
      );
    }
    await this.notifyNearbyHelpers(job);
    this.addEvent(job, job.status, customerId, 'customer', 'Gửi lại đơn cho thợ gần đây');
    job.last_rebroadcast_at = new Date();
    await job.save();
    return { success: true, message: 'Đã gửi lại đơn cho thợ gần đây' };
  }

  // ─── Customer: Create SOS Emergency Job ───────────────────────────────────

  async createSosJob(customerId: string, dto: CreateSosJobDto): Promise<JobDocument> {
    // P2-20: Chặn tạo đơn SOS khi tài khoản khách chưa xác minh email
    if (this.userModel?.findById) {
      const customerUser = await this.userModel.findById(customerId).select('is_verified').lean();
      if (customerUser && customerUser.is_verified === false) {
        throw new BadRequestException(
          'Tài khoản chưa được xác minh qua email. Vui lòng xác minh email trước khi tạo đơn cứu hộ SOS.',
        );
      }
    }

    const serviceSlug = dto.category || 'electrician';
    let service = await this.serviceModel.findOne({ slug: serviceSlug }).exec();
    if (!service) {
      service = await this.serviceModel.findOne({ name: new RegExp(serviceSlug, 'i') }).exec();
    }
    if (!service) {
      throw new BadRequestException(
        'Dịch vụ cứu hộ khẩn cấp không được hỗ trợ hoặc chưa được cấu hình',
      );
    }

    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 2);

    const surcharge = typeof dto.surcharge === 'number' ? dto.surcharge : SOS_SURCHARGE_VND;

    const job = await this.jobModel.create({
      customer_id: new Types.ObjectId(customerId),
      service_id: service?._id,
      custom_service_name: service ? undefined : `Cứu hộ ${dto.category || 'khẩn cấp'}`,
      status: JobStatus.OPEN,
      is_sos: true,
      sos_category: dto.category,
      sos_surcharge: surcharge,
      sos_eta_minutes: 15,
      title: `[SOS CỨU HỘ] ${dto.title}`,
      description: dto.description,
      photos: dto.photos ?? [],
      address: {
        full_address: dto.address.full_address,
        ward: dto.address.ward,
        district: dto.address.district,
        city: dto.address.city,
        location: { type: 'Point', coordinates: dto.address.location.coordinates },
        notes: dto.address.notes,
      },
      preferred_date: new Date(),
      preferred_time_start: 'Khẩn cấp (Có mặt sau 15p)',
      is_flexible_time: false,
      expires_at: expiresAt,
      events: [
        {
          status: JobStatus.OPEN,
          actor_id: new Types.ObjectId(customerId),
          actor_role: 'customer',
          timestamp: new Date(),
          note: 'Yêu cầu cứu hộ khẩn cấp SOS',
        },
      ],
    });

    const coordinates = dto.address?.location?.coordinates;
    let verifiedHelpers: { user_id: Types.ObjectId }[] = [];
    if (
      Array.isArray(coordinates) &&
      coordinates.length === 2 &&
      coordinates.every(Number.isFinite)
    ) {
      const candidates = await this.helperModel
        .aggregate<{ user_id: Types.ObjectId; availability?: HelperAvailability }>([
          {
            $geoNear: {
              near: { type: 'Point', coordinates },
              distanceField: 'distance_meters',
              maxDistance: QUOTE_SERVICE_RADIUS_KM * 1000,
              spherical: true,
              key: 'location',
              query: {
                status: HelperStatus.ONLINE,
                verification_status: VerificationStatus.APPROVED,
                ...(service?._id
                  ? {
                      $or: [
                        { service_ids: service._id },
                        { service_ids: { $size: 0 } },
                        { service_ids: { $exists: false } },
                        { service_ids: null },
                      ],
                    }
                  : {}),
              },
            },
          },
          { $lookup: { from: 'users', localField: 'user_id', foreignField: '_id', as: 'user' } },
          { $match: { 'user.status': { $ne: 'suspended' }, 'user.is_deleted': { $ne: true } } },
          { $project: { user_id: 1, availability: 1 } },
        ])
        .exec();

      verifiedHelpers = candidates.filter(helper =>
        this.isAvailableForDate(helper.availability, job.preferred_date, job.preferred_time_start),
      );
    } else {
      verifiedHelpers = await this.helperModel
        .aggregate([
          {
            $match: {
              status: HelperStatus.ONLINE,
              verification_status: VerificationStatus.APPROVED,
            },
          },
          { $lookup: { from: 'users', localField: 'user_id', foreignField: '_id', as: 'user' } },
          { $match: { 'user.status': { $ne: 'suspended' }, 'user.is_deleted': { $ne: true } } },
          { $project: { user_id: 1 } },
        ])
        .exec();
    }

    const broadcastPayload = {
      job_id: String(job._id),
      is_sos: true,
      category: dto.category,
      title: job.title,
      description: job.description,
      district: dto.address.district,
      address: dto.address.full_address,
      surcharge: surcharge,
      eta_minutes: 15,
      created_at: job.created_at,
    };

    for (const helper of verifiedHelpers) {
      this.gateway.emitToUser(
        String(helper.user_id),
        SOCKET_EVENTS.SOS_BROADCAST,
        broadcastPayload,
      );
      this.notificationsService
        .create({
          userId: String(helper.user_id),
          type: NOTIFICATION_TYPES.NEW_JOB_NEARBY,
          title: 'CỨU HỘ KHẨN CẤP SOS GẦN BẠN!',
          body: `${dto.title}${dto.address.district ? ` tại ${dto.address.district}` : ''}. Phụ phí SOS: +${surcharge.toLocaleString()}đ`,
          payload: { job_id: String(job._id), is_sos: true },
        })
        .catch(() => {});
    }

    this.gateway.emitToUser(customerId, SOCKET_EVENTS.JOB_CREATED, {
      job_id: String(job._id),
      is_sos: true,
      status: job.status,
    });

    return job;
  }

  // ─── Customer: Update job info & address (before completion) ──────────────

  async updateJob(customerId: string, jobId: string, dto: UpdateJobDto): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.customer_id.toString() !== customerId) throw new ForbiddenException();

    if (
      job.status === JobStatus.COMPLETED ||
      job.status === JobStatus.CANCELLED ||
      job.status === JobStatus.DISPUTED ||
      job.status === JobStatus.REFUNDED ||
      job.status === JobStatus.PENDING_REVIEW
    ) {
      throw new BadRequestException('Không thể cập nhật đơn hàng ở trạng thái này');
    }

    // F4 & P1-23: Kiểm tra thời điểm bắt đầu không ở quá khứ, qua gate giờ làm việc 07:00–22:00 và thời lượng 15m - 12h
    const mergedDate = dto.preferred_date ? new Date(dto.preferred_date) : job.preferred_date;
    const mergedTimeStart = dto.preferred_time_start ?? job.preferred_time_start;
    const mergedTimeEnd = dto.preferred_time_end ?? job.preferred_time_end;

    if (mergedTimeStart) {
      this.assertWorkingHoursStart(mergedTimeStart, 'Đơn hàng');
    }

    if (mergedDate && mergedTimeStart && /^\d{1,2}:\d{2}$/.test(mergedTimeStart.trim())) {
      const dateStr =
        mergedDate instanceof Date
          ? mergedDate.toISOString().split('T')[0]
          : String(mergedDate).split('T')[0];
      const [hours, minutes] = mergedTimeStart.trim().split(':').map(Number);
      const [year, month, day] = dateStr.split('-').map(Number);
      // Asia/Ho_Chi_Minh is UTC+7
      const startTimeUtc = new Date(Date.UTC(year, month - 1, day, hours - 7, minutes, 0, 0));
      if (startTimeUtc.getTime() < Date.now()) {
        throw new BadRequestException('Thời điểm bắt đầu không thể ở quá khứ');
      }
    }

    if (
      mergedTimeStart &&
      mergedTimeEnd &&
      /^\d{1,2}:\d{2}$/.test(mergedTimeStart.trim()) &&
      /^\d{1,2}:\d{2}$/.test(mergedTimeEnd.trim())
    ) {
      const [sh, sm] = mergedTimeStart.trim().split(':').map(Number);
      const [eh, em] = mergedTimeEnd.trim().split(':').map(Number);
      const startMin = sh * 60 + sm;
      const endMin = eh * 60 + em;
      if (endMin <= startMin) {
        throw new BadRequestException('Giờ kết thúc phải sau giờ bắt đầu');
      }
      const durMin = endMin - startMin;
      if (durMin < 15) {
        throw new BadRequestException('Thời lượng công việc tối thiểu là 15 phút');
      }
      if (durMin > 12 * 60) {
        throw new BadRequestException('Thời lượng công việc tối đa là 12 giờ');
      }
    }

    // A55: Nếu đơn đã có thợ phụ trách, kiểm tra xem thợ có bị trùng lịch với giờ mới không
    if (job.helper_id && (dto.preferred_date || dto.preferred_time_start)) {
      await this.checkHelperScheduleConflict(
        job.helper_id,
        mergedDate,
        mergedTimeStart,
        jobId,
        mergedTimeEnd,
        job.estimated_duration,
      );
    }

    const changes: string[] = [];
    if (dto.preferred_date) {
      changes.push(`ngày làm sang ${new Date(dto.preferred_date).toLocaleDateString('vi-VN')}`);
    }
    if (dto.preferred_time_start && dto.preferred_time_start !== job.preferred_time_start) {
      changes.push(`giờ làm sang ${dto.preferred_time_start}`);
    }
    if (dto.address?.full_address && dto.address.full_address !== job.address?.full_address) {
      changes.push(`địa chỉ làm việc sang "${dto.address.full_address}"`);
    }
    if (dto.description && dto.description !== job.description) {
      changes.push('mô tả công việc');
    }

    if (dto.title) job.title = dto.title;
    if (dto.description) job.description = dto.description;
    if (dto.photos) job.photos = dto.photos;
    if (dto.videos) job.videos = dto.videos;
    if (dto.preferred_date) job.preferred_date = new Date(dto.preferred_date);
    if (dto.preferred_time_start) job.preferred_time_start = dto.preferred_time_start;
    if (dto.preferred_time_end) job.preferred_time_end = dto.preferred_time_end;
    if (dto.is_flexible_time !== undefined) job.is_flexible_time = dto.is_flexible_time;

    if (dto.address) {
      const prevLocation = job.address?.location?.coordinates;
      const coordinates = dto.address.location?.coordinates || prevLocation;
      if (
        !coordinates ||
        coordinates.length !== 2 ||
        !Number.isFinite(coordinates[0]) ||
        Math.abs(coordinates[0]) > 180 ||
        !Number.isFinite(coordinates[1]) ||
        Math.abs(coordinates[1]) > 90
      ) {
        throw new BadRequestException('Địa chỉ cần tọa độ điểm hẹn hợp lệ');
      }
      job.address = {
        full_address: dto.address.full_address || job.address.full_address,
        ward: dto.address.ward ?? job.address.ward,
        district: dto.address.district || job.address.district,
        city: dto.address.city || job.address.city,
        notes: dto.address.notes ?? job.address.notes,
        location: {
          type: 'Point',
          coordinates,
        },
      } as any;
    }

    this.addEvent(job, job.status, customerId, 'customer', 'Cập nhật thông tin/địa chỉ đơn hàng');
    await job.save();

    // A55: Gửi thông báo cho thợ phụ trách về các thay đổi của đơn
    if (job.helper_id && changes.length > 0) {
      const helperIdStr = String(job.helper_id);
      const changesText = changes.join(', ');
      await this.notificationsService
        .create({
          userId: helperIdStr,
          type: NOTIFICATION_TYPES.JOB_UPDATED,
          title: 'Khách đã cập nhật thông tin đơn hàng',
          body: `Khách đã đổi ${changesText} cho đơn "${job.title}".`,
          payload: { job_id: jobId },
        })
        .catch(() => {});
    }

    this.emitJobStatusChange(job);

    return job;
  }

  // ─── Helper: Accept SOS Job Immediately (First-Accept Matching) ────────────

  async acceptSosJob(
    helperId: string,
    jobId: string,
  ): Promise<{ job: JobDocument; contract: ContractDocument }> {
    const job = await this.jobModel.findById(jobId).populate('service_id').exec();
    if (!job) throw new NotFoundException('Đơn cứu hộ SOS không tồn tại');
    if (!job.is_sos) throw new BadRequestException('Đây không phải đơn cứu hộ SOS');
    if (job.status !== JobStatus.OPEN) {
      throw new ConflictException('Đơn cứu hộ này đã có thợ khác nhận');
    }

    if (job.customer_id.toString() === helperId) {
      throw new BadRequestException('Bạn không thể tự nhận đơn cứu hộ của chính mình');
    }

    const user = await this.userModel.findById(helperId).select('is_verified status').lean();
    if (user && user.is_verified === false) {
      throw new BadRequestException(
        'Tài khoản thợ chưa được xác minh qua email. Vui lòng xác minh email trước khi nhận đơn cứu hộ SOS.',
      );
    }
    if (
      (user as any)?.status === UserStatus.SUSPENDED ||
      (user as any)?.status === UserStatus.INACTIVE
    ) {
      throw new ForbiddenException('Tài khoản của bạn đang bị tạm khoá hoặc ngừng hoạt động');
    }

    const helperProfile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .exec();
    if (!helperProfile || helperProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new ForbiddenException('Chỉ thợ đã xác thực e-KYC mới có quyền nhận đơn cứu hộ SOS');
    }
    if (helperProfile.status === HelperStatus.BUSY) {
      throw new ConflictException(
        'Bạn đang bận làm việc cho đơn khác, không thể nhận đơn cứu hộ lúc này',
      );
    }
    if (helperProfile.status === HelperStatus.OFFLINE) {
      throw new BadRequestException(
        'Bạn đang ở trạng thái Ngoại tuyến, vui lòng bật Nhận việc để nhận đơn',
      );
    }
    if (job.expires_at && new Date() > new Date(job.expires_at)) {
      throw new BadRequestException('Đơn cứu hộ SOS đã hết hạn');
    }

    await this.checkHelperScheduleConflict(
      helperId,
      job.preferred_date,
      job.preferred_time_start,
      jobId,
      job.preferred_time_end,
      1,
    );

    const claimedHelper = await this.helperModel
      .findOneAndUpdate(
        {
          user_id: new Types.ObjectId(helperId),
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
        },
        { $set: { status: HelperStatus.BUSY } },
        { new: true },
      )
      .exec();

    if (!claimedHelper) {
      const current = await this.helperModel
        .findOne({ user_id: new Types.ObjectId(helperId) })
        .exec();
      if (!current || current.verification_status !== VerificationStatus.APPROVED) {
        throw new ForbiddenException('Chỉ thợ đã xác thực e-KYC mới có quyền nhận đơn cứu hộ SOS');
      }
      if (current.status === HelperStatus.BUSY) {
        throw new ConflictException(
          'Bạn đang bận làm việc cho đơn khác, không thể nhận đơn cứu hộ lúc này',
        );
      }
      if (current.status === HelperStatus.OFFLINE) {
        throw new BadRequestException(
          'Bạn đang ở trạng thái Ngoại tuyến, vui lòng bật Nhận việc để nhận đơn',
        );
      }
      throw new ConflictException('Thợ không sẵn sàng nhận việc lúc này');
    }

    const claimed = await this.jobModel
      .findOneAndUpdate(
        { _id: job._id, status: JobStatus.OPEN, helper_id: null },
        { $set: { helper_id: new Types.ObjectId(helperId) } },
        { new: true },
      )
      .exec();
    if (!claimed) {
      await this.helperModel
        .updateOne(
          { user_id: new Types.ObjectId(helperId), status: HelperStatus.BUSY },
          { $set: { status: HelperStatus.ONLINE } },
        )
        .exec()
        .catch(() => undefined);
      throw new ConflictException('Đơn cứu hộ này đã có thợ khác nhận');
    }

    const baseCost = SOS_BASE_COST_VND;
    const surcharge = typeof job.sos_surcharge === 'number' ? job.sos_surcharge : 100000;
    const totalPrice = baseCost + surcharge;
    const platformFee = Math.round(totalPrice * PLATFORM_FEE_BY_SERVICE.default);
    const helperReceives = totalPrice - platformFee;

    let quote: QuoteDocument | undefined = undefined;
    let contract: ContractDocument | undefined = undefined;
    try {
      quote = await this.quoteModel.create({
        job_id: new Types.ObjectId(jobId),
        helper_id: new Types.ObjectId(helperId),
        labor_cost: baseCost,
        materials_cost: surcharge,
        total_price: totalPrice,
        platform_fee: platformFee,
        helper_receives: helperReceives,
        estimated_duration: 1,
        warranty_days: 30,
        notes: 'Đơn cứu hộ khẩn cấp SOS - Thợ có mặt sau 15 phút',
        status: QuoteStatus.ACCEPTED,
        expires_at: new Date(Date.now() + 3600 * 1000 * 2),
      });

      contract = await this.contractModel.create({
        job_id: new Types.ObjectId(jobId),
        quote_id: quote._id,
        customer_id: job.customer_id,
        helper_id: new Types.ObjectId(helperId),
        labor_cost: baseCost,
        materials_cost: surcharge,
        total_price: totalPrice,
        platform_fee: platformFee,
        helper_receives: helperReceives,
        warranty_days: 30,
        scheduled_at: new Date(),
        signed_by_customer_at: new Date(),
      });
    } catch (createErr) {
      if ((quote as any)?._id) {
        await this.quoteModel
          .deleteOne({ _id: (quote as any)._id })
          .exec()
          .catch(() => undefined);
      }
      await this.jobModel
        .updateOne({ _id: job._id }, { $set: { helper_id: null, status: JobStatus.OPEN } })
        .exec()
        .catch(() => undefined);
      await this.helperModel
        .updateOne(
          { user_id: new Types.ObjectId(helperId), status: HelperStatus.BUSY },
          { $set: { status: HelperStatus.ONLINE } },
        )
        .exec()
        .catch(() => undefined);
      throw createErr;
    }

    this.addEvent(job, JobStatus.CONFIRMED, helperId, 'helper', 'Thợ đã nhận cứu hộ SOS');
    job.helper_id = new Types.ObjectId(helperId);
    job.selected_quote_id = (quote?._id || quote) as any;
    await job.save();

    await this.helperModel
      .updateOne(
        { user_id: new Types.ObjectId(helperId) },
        {
          $inc: { total_quotes_sent: 1, accepted_quotes: 1 },
          $set: { status: HelperStatus.BUSY },
        },
      )
      .exec();
    void this.gateway.broadcastHelperStatus(helperId, HelperStatus.BUSY);

    await this.chatService.getOrCreateConversation(jobId, [String(job.customer_id), helperId]);

    const payload = {
      job_id: jobId,
      helper_id: helperId,
      contract_id: String(contract._id),
      status: JobStatus.CONFIRMED,
      eta_minutes: job.sos_eta_minutes || 15,
    };
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.SOS_ACCEPTED, payload);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.SOS_ACCEPTED, payload);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.JOB_STATUS_CHANGED, {
      job_id: jobId,
      status: JobStatus.CONFIRMED,
    });

    await this.notificationsService.create({
      userId: String(job.customer_id),
      type: NOTIFICATION_TYPES.JOB_CONFIRMED,
      title: 'ĐÃ CÓ THỢ NHẬN CỨU HỘ SOS!',
      body: `Thợ đang chuẩn bị đồ nghề và di chuyển gấp đến bạn (Dự kiến 15 phút).`,
      payload: { job_id: jobId, is_sos: true, job_title: job.title },
    });

    return { job, contract };
  }

  // ─── Customer: Get own jobs ───────────────────────────────────────────────

  /**
   * R2 (/jobs trống cả 7 tab, live 2026-11-12): so khớp id chủ đơn dù
   * `customer_id` / `helper_id` được lưu dưới dạng ObjectId (đường tạo đơn
   * bình thường qua Mongoose) HAY chuỗi hex (ghi thô: seed / Atlas / import
   * — `db.collection('jobs').insertOne`, không qua Mongoose nên không cast).
   *
   * Vì sao `{ customer_id: new Types.ObjectId(sub) }` cũ bỏ sót: Mongo chỉ
   * so khớp ĐÚNG KIỂU — ObjectId ≠ chuỗi hex cùng giá trị — nên đơn lưu
   * dạng chuỗi biến mất khỏi MỌI tab list, trong khi trang chi tiết vẫn mở
   * được (getJobById/getJobForUser chỉ so sánh `String(customer_id)`).
   * Không thể sửa bằng `$in: [ObjectId, 'hex']`: Mongoose cast mọi phần tử
   * của filter theo kiểu schema (ObjectId) nên chuỗi lại thành ObjectId và
   * vẫn trượt (đã kiểm chứng với mongodb-memory-server). `$expr` +
   * `$toString` được Mongo truyền thẳng, không bị cast: ObjectId → hex,
   * chuỗi → chính nó, thiếu/null → không khớp (không ném lỗi). Đồng thời
   * chịu được `sub` không phải hex hợp lệ (trả [] thay vì 500 BSONError
   * như `new Types.ObjectId(sub)` cũ).
   */
  private ownerIdFilter(field: 'customer_id' | 'helper_id', id: string) {
    return { $expr: { $eq: [{ $toString: `$${field}` }, id] } };
  }

  async getCustomerJobs(customerId: string, status?: string, page?: number, limit?: number) {
    const query: Record<string, unknown> = this.ownerIdFilter('customer_id', customerId);
    if (status) {
      const statuses = status
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      query['status'] = statuses.length > 1 ? { $in: statuses } : statuses[0];
    }

    if (page !== undefined || limit !== undefined) {
      const p = Math.max(1, Number(page) || 1);
      const l = Math.min(50, Math.max(1, Number(limit) || 20));
      const [items, total] = await Promise.all([
        this.jobModel
          .find(query)
          .populate(
            'service_id',
            'name slug icon base_price base_price_min price_range_min pricing_unit',
          )
          .populate('helper_id', 'full_name phone avatar')
          .sort({ created_at: -1 })
          .skip((p - 1) * l)
          .limit(l)
          .exec(),
        this.jobModel.countDocuments(query).exec(),
      ]);
      return {
        items,
        total,
        page: p,
        limit: l,
        total_pages: Math.ceil(total / l),
      };
    }

    return this.jobModel
      .find(query)
      .populate(
        'service_id',
        'name slug icon base_price base_price_min price_range_min pricing_unit',
      )
      .populate('helper_id', 'full_name phone avatar')
      .sort({ created_at: -1 })
      .exec();
  }

  // ─── Get single job ───────────────────────────────────────────────────────

  async getJobById(jobId: string): Promise<JobDocument> {
    const job = await this.jobModel
      .findById(jobId)
      .populate(
        'service_id',
        'name slug icon platform_fee_percent base_price base_price_min price_range_min pricing_unit estimated_duration_min',
      )
      .populate('customer_id', 'full_name phone avatar')
      .populate('helper_id', 'full_name phone avatar')
      .exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    return job;
  }

  private isBatchMatchingRunning = false;

  private attachAcceptanceFlags(jobObj: any, userId: string) {
    const acceptances = Array.isArray(jobObj?.acceptances) ? jobObj.acceptances : [];
    const activeCount = acceptances.filter((a: any) => a.status === 'active').length;
    const myAcc = acceptances.find(
      (a: any) => String((a.helper_id as any)?._id ?? a.helper_id) === userId,
    );
    jobObj.active_acceptances_count = activeCount;
    jobObj.has_accepted = Boolean(myAcc && myAcc.status === 'active');
    jobObj.my_acceptance = myAcc
      ? {
          helper_id: String((myAcc.helper_id as any)?._id ?? myAcc.helper_id),
          accepted_at: myAcc.accepted_at,
          status: myAcc.status,
        }
      : null;

    const interestedList = Array.isArray(jobObj?.interested_helpers)
      ? jobObj.interested_helpers
      : [];
    jobObj.interested_helpers_count = interestedList.length;
    jobObj.has_registered_interest = interestedList.some(
      (item: any) => String((item.helper_id as any)?._id ?? item.helper_id) === userId,
    );
    const reqTier = normalizeRequestedTier(jobObj?.requested_tier);
    jobObj.requested_tier = reqTier;
    jobObj.requested_tier_label = TIER_CONFIG[reqTier].label;
    return jobObj;
  }

  private evaluateHelperTierAtDistance(
    helperProfile: any,
    distanceKm: number | null,
    helperCancels = 0,
    now = new Date(),
  ) {
    const scoreCfg = helperScoreConfigFromEnv(k => process.env[k]);
    const cancellationsInWindow = countCancellationsInWindow(
      helperProfile?.cancellation_timestamps ?? [],
      now,
      scoreCfg.windowDays,
    );
    const scoreRes = computeHelperScore(
      {
        distanceKm: distanceKm !== null ? distanceKm : -1,
        completedJobs: Number(helperProfile?.completed_jobs ?? 0) || 0,
        helperCancels,
        rating: helperProfile?.rating ?? null,
        cancellationsInWindow,
      },
      scoreCfg,
    );
    const tierInfo = resolveHelperTier(scoreRes.total);
    const penaltyPoints = cancellationPenaltyPoints(cancellationsInWindow, scoreCfg);
    return {
      score: scoreRes.total,
      tierInfo,
      penaltyPoints,
    };
  }

  private buildHelperPricePreview(
    serviceDoc: any,
    jobObj: any,
    distanceKm: number | null,
    distanceEstimated: boolean,
  ) {
    const reqTier = normalizeRequestedTier(jobObj?.requested_tier);
    const reqBreakdown = calculatePriceBreakdown({
      service: serviceDoc,
      job: jobObj,
      tier: reqTier,
      distanceKm,
      distanceEstimated,
    });
    return {
      tier: reqTier,
      tier_label: TIER_CONFIG[reqTier].label,
      tier_multiplier: reqBreakdown.tier_multiplier,
      labor_cost: reqBreakdown.labor_cost,
      km_surcharge: reqBreakdown.km_surcharge,
      total_price: reqBreakdown.total_price,
      platform_fee: reqBreakdown.platform_fee,
      helper_receives: reqBreakdown.helper_receives,
      distance_km: reqBreakdown.distance_km,
      distance_estimated: reqBreakdown.distance_estimated,
    };
  }

  async getJobForUser(jobId: string, userId: string, roles: string[], routeOpts?: JobRouteOptions) {
    const job = await this.getJobById(jobId);
    const ownerId = String((job.customer_id as any)?._id ?? job.customer_id);
    const helperId = job.helper_id ? String((job.helper_id as any)?._id ?? job.helper_id) : null;
    const isAcceptedMember =
      Array.isArray(job.team) &&
      job.team.some(
        m => String((m.helper_id as any)?._id ?? m.helper_id) === userId && m.status === 'accepted',
      );
    const isOwnerOrHelper = ownerId === userId || helperId === userId || isAcceptedMember;

    if (roles.includes('admin') || isOwnerOrHelper) {
      let result: any;
      if (roles.includes('helper') || helperId === userId || isAcceptedMember) {
        result = await this.enrichJobWithDistance(
          await this.withTeamDisplay(job.toObject()),
          userId,
          routeOpts,
        );
      } else {
        result = await this.withTeamDisplay(job.toObject());
      }
      this.attachAcceptanceFlags(result, userId);
      // Feature 9: khách chủ đơn đã hoàn thành → gắn thông tin bảo hành 1 chạm
      if (ownerId === userId && job.status === JobStatus.COMPLETED) {
        const info = await this.getWarrantyInfo(job);
        result.warranty_eligible = info.eligible;
        result.warranty_days = info.windowDays;
        if (info.existingWarrantyJobId) {
          result.warranty_job_id = info.existingWarrantyJobId;
        }
      }
      return result;
    }

    if (job.status === JobStatus.CANCELLED && roles.includes('helper')) {
      const participatedInAcceptances = (job.acceptances ?? []).some(
        a => String(a.helper_id) === userId,
      );
      const quoted = participatedInAcceptances
        ? true
        : await this.quoteModel.exists({
            job_id: job._id,
            helper_id: new Types.ObjectId(userId),
          });
      if (quoted) {
        const isSystemReason = (job as any).cancelled_by_role === 'system';
        return {
          _id: job._id,
          status: JobStatus.CANCELLED,
          title: job.title,
          service_id: job.service_id,
          cancellation_reason: isSystemReason ? ((job as any).cancellation_reason ?? null) : null,
          cancelled_by_role: (job as any).cancelled_by_role ?? null,
        };
      }
    }

    const browsable = [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES].includes(job.status);
    if (!browsable) {
      // R8-B: đơn không còn khả dụng với thợ lạ (đã hủy / hết hạn / đã giao
      // cho thợ khác / đã hoàn thành, ...) — 410 Gone để client phân biệt
      // với 403 thật (gửi riêng cho thợ khác, chưa KYC) và với lỗi mạng /
      // máy chủ (5xx/timeout). Không lộ dữ liệu đơn trong lỗi.
      throw new GoneException(
        job.status === JobStatus.CANCELLED ? 'Đơn này đã bị hủy' : 'Đơn này không còn khả dụng',
      );
    }
    if (!roles.includes('helper')) {
      throw new ForbiddenException('Bạn không có quyền xem công việc này');
    }
    // Đơn đang gửi riêng: thợ khác (không phải người được ưu tiên) chưa xem được
    if (this.isPrivateOfferActive(job) && String(job.private_offer_helper_id) !== userId) {
      throw new ForbiddenException('Đơn này đang được ưu tiên cho một thợ khác');
    }
    await this.requireVerifiedHelper(userId);
    const reqTier = normalizeRequestedTier((job as any).requested_tier);
    if (reqTier !== 'standard') {
      const helperProfile = await this.unwrapQuery(
        this.helperModel
          .findOne({ user_id: new Types.ObjectId(userId) })
          .select('location rating completed_jobs cancellation_timestamps'),
      );
      if (!helperProfile) {
        throw new ForbiddenException(`Đơn này yêu cầu thợ hạng ${TIER_CONFIG[reqTier].label}`);
      }
      const helperCoords = helperProfile?.location?.coordinates;
      const jobCoords = job.address?.location?.coordinates;
      const distKm =
        Array.isArray(helperCoords) &&
        helperCoords.length >= 2 &&
        Array.isArray(jobCoords) &&
        jobCoords.length >= 2
          ? this.haversineKm(helperCoords[1], helperCoords[0], jobCoords[1], jobCoords[0])
          : null;
      const helperCancels = await countHelperSelfCancellations(this.jobModel, userId).catch(() => 0);
      const { score } = this.evaluateHelperTierAtDistance(helperProfile, distKm, helperCancels);
      if (!doesHelperMeetTier(score, reqTier)) {
        throw new ForbiddenException(`Đơn này yêu cầu thợ hạng ${TIER_CONFIG[reqTier].label}`);
      }
    }
    const preview = job.toObject() as any;
    const a = preview.address ?? {};
    preview.address = {
      ward: a.ward,
      district: a.district,
      city: a.city,
      full_address: [a.ward, a.district, a.city].filter(Boolean).join(', '),
      location: a.location && {
        type: 'Point',
        coordinates: a.location.coordinates.map((c: number) => Math.round(c * 100) / 100),
      },
    };
    if (preview.customer_id && typeof preview.customer_id === 'object') {
      preview.customer_id = {
        _id: preview.customer_id._id,
        full_name: preview.customer_id.full_name,
        avatar: preview.customer_id.avatar,
      };
    }
    this.attachAcceptanceFlags(preview, userId);
    return this.enrichJobWithDistance(preview, userId, routeOpts);
  }

  /**
   * B2: Vị trí GPS đã lưu quá 120 phút thì coi như hết hạn (cùng chuẩn H22 của SOS) —
   * đem một điểm cũ đi tính tuyến chỉ cho ra tuyến sai hoặc lỗi Goong khó hiểu.
   */
  private static readonly STALE_HELPER_GPS_MS = 120 * 60 * 1000;

  private async enrichJobWithDistance(jobObj: any, helperId: string, opts?: JobRouteOptions) {
    const helperProfile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .select(
        'location location_source last_location_update service_ids rating verification_status cancellation_timestamps',
      )
      .lean()
      .exec();
    const jobCoords = jobObj.address?.location?.coordinates;
    // B2: ưu tiên GPS thật của thiết bị (như danh sách đơn đã làm ở H24/K8) thay vì
    // chỉ dùng vị trí đã lưu — vị trí đã lưu có thể là điểm cũ từ lần bật online
    // trước, đem đi tính tuyến là sai ngay từ điểm xuất phát.
    const origin = this.resolveRouteOrigin(helperProfile, opts);
    let fallbackDistKm: number | null = null;
    if (origin && jobCoords) {
      try {
        const route = await this.routingService.getRoute(
          origin.lat,
          origin.lng,
          jobCoords[1],
          jobCoords[0],
          undefined,
          { forceRefresh: opts?.refreshRoute },
        );
        jobObj.distance_km = route.distance_km;
        jobObj.estimated_minutes = route.estimated_minutes;
        jobObj.estimated_travel_minutes = route.estimated_minutes;
        if (route.estimated) jobObj.estimated = true;
      } catch (err) {
        // B2: không nuốt lỗi lặng nữa — gắn lý do để client/log biết Goong lỗi vì
        // key, quota, timeout hay không có tuyến; giữ distance_km = undefined theo B2,
        // chỉ dùng Haversine nội bộ cho formula_price_preview (kèm distance_estimated=true).
        fallbackDistKm = this.haversineKm(origin.lat, origin.lng, jobCoords[1], jobCoords[0]);
        jobObj.routing_error = true;
        jobObj.routing_error_reason = err instanceof GoongRouteError ? err.kind : 'http';
      }
    }

    // R36: gắn khoảng giá ước tính (min = Thường ×1.0, max = Premium ×1.3, phụ thu km theo
    // khoảng cách của thợ đang xem) cho đơn mở — giá thật chốt theo Top 3 khi khách chọn thợ.
    if (
      helperProfile &&
      (jobObj.status === JobStatus.OPEN || jobObj.status === JobStatus.RECEIVING_QUOTES)
    ) {
      const distKm =
        typeof jobObj.distance_km === 'number' && Number.isFinite(jobObj.distance_km)
          ? jobObj.distance_km
          : (fallbackDistKm ?? -1);
      const serviceDoc =
        jobObj.service_id && typeof jobObj.service_id === 'object' ? jobObj.service_id : null;
      const distanceKm = distKm >= 0 ? distKm : null;
      const distanceEstimated = Boolean(jobObj.estimated || jobObj.routing_error || distKm < 0);
      const minBreakdown = calculatePriceBreakdown({
        service: serviceDoc,
        job: jobObj,
        tier: 'standard',
        distanceKm,
        distanceEstimated,
      });
      const maxBreakdown = calculatePriceBreakdown({
        service: serviceDoc,
        job: jobObj,
        tier: 'premium',
        distanceKm,
        distanceEstimated,
      });
      jobObj.formula_price_preview = {
        min_price: minBreakdown.total_price,
        max_price: maxBreakdown.total_price,
        distance_km: minBreakdown.distance_km,
        distance_estimated: minBreakdown.distance_estimated,
      };
      const reqTier = normalizeRequestedTier(jobObj.requested_tier);
      jobObj.requested_tier = reqTier;
      jobObj.requested_tier_label = TIER_CONFIG[reqTier].label;
      jobObj.helper_price_preview = this.buildHelperPricePreview(
        serviceDoc,
        jobObj,
        distanceKm,
        distanceEstimated,
      );
    }
    return jobObj;
  }

  /**
   * B2: chọn điểm xuất phát để tính tuyến. Thứ tự: (1) GPS thật gửi kèm request,
   * (2) vị trí đã lưu — ghim tay (manual) không hết hạn, GPS cũ > 120 phút thì bỏ.
   * Trả null khi không có điểm xuất phát đáng tin: không gọi Goong và không gắn
   * routing_error (chưa hề thử lấy tuyến thì không có gì để báo lỗi).
   */
  private resolveRouteOrigin(
    helperProfile: any,
    opts?: JobRouteOptions,
  ): { lat: number; lng: number } | null {
    if (
      opts?.lat != null &&
      opts?.lng != null &&
      Number.isFinite(opts.lat) &&
      Number.isFinite(opts.lng) &&
      opts.lat >= 8 &&
      opts.lat <= 23.5 &&
      opts.lng >= 102 &&
      opts.lng <= 110
    ) {
      return { lat: opts.lat, lng: opts.lng };
    }
    const stored = helperProfile?.location?.coordinates;
    if (!stored || !Array.isArray(stored) || stored.length < 2) return null;
    const source = helperProfile?.location_source;
    // Ghim tay (manual) là điểm cố định do thợ tự chọn nên không hết hạn; chỉ
    // GPS tự động mới cũ đi theo thời gian (chuẩn H22: 120 phút).
    if (source !== 'manual' && (source === 'gps' || helperProfile?.last_location_update)) {
      const updatedAt = helperProfile?.last_location_update
        ? new Date(helperProfile.last_location_update).getTime()
        : NaN;
      const ageMs = Number.isFinite(updatedAt) ? Date.now() - updatedAt : Number.POSITIVE_INFINITY;
      if (ageMs > JobsService.STALE_HELPER_GPS_MS) {
        this.logger.debug(
          'Bỏ qua vị trí GPS đã lưu quá 120 phút khi tính tuyến đường — cần GPS mới từ thiết bị',
        );
        return null;
      }
    }
    const [lng, lat] = stored;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  }

  /** Đồng bộ số lượng thợ đã bấm nhận đơn và trạng thái (OPEN <-> RECEIVING_QUOTES) */
  async syncJobQuotesState(jobId: string | Types.ObjectId): Promise<void> {
    const jobOid = typeof jobId === 'string' ? new Types.ObjectId(jobId) : jobId;
    const job = await this.jobModel.findById(jobOid).exec();
    if (!job) return;

    const activeCount = (job.acceptances ?? []).filter(a => a.status === 'active').length;
    const update: Record<string, unknown> = {
      total_quotes_count: activeCount,
    };

    if (
      (job.status === JobStatus.OPEN || job.status === JobStatus.RECEIVING_QUOTES) &&
      !job.helper_id
    ) {
      update.status = activeCount > 0 ? JobStatus.RECEIVING_QUOTES : JobStatus.OPEN;
    }

    await this.jobModel
      .findOneAndUpdate(
        { _id: jobOid, status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] } },
        { $set: update },
      )
      .exec();
  }

  // ─── Deprecated Quote Endpoints (410 Gone) ────────────────────────────────

  async submitQuote(): Promise<never> {
    throw new GoneException(
      'Tính năng báo giá đã được gỡ bỏ và thay thế bằng cơ chế nhận đơn trực tiếp và tính giá tự động theo hạng thợ.',
    );
  }

  async rejectQuote(): Promise<never> {
    throw new GoneException(
      'Tính năng báo giá đã được gỡ bỏ và thay thế bằng cơ chế nhận đơn trực tiếp và tính giá tự động theo hạng thợ.',
    );
  }

  async selectQuote(): Promise<never> {
    throw new GoneException(
      'Tính năng chọn báo giá đã được gỡ bỏ. Vui lòng sử dụng chọn thợ trong Top 3.',
    );
  }

  // ─── Get legacy quotes (hides old PENDING quotes on OPEN/RECEIVING_QUOTES) ─

  async getJobQuotes(jobId: string, requesterId: string, requesterRole: string) {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');

    const isOwner = job.customer_id.toString() === requesterId;
    const effectiveRole = isOwner ? 'customer' : requesterRole;

    if (effectiveRole === 'customer' && !isOwner) {
      throw new ForbiddenException();
    }

    // R24+R25: Đơn đang mở KHÔNG hiển thị bất kỳ báo giá PENDING cũ nào; thợ phải bấm "Nhận đơn".
    if (job.status === JobStatus.OPEN || job.status === JobStatus.RECEIVING_QUOTES) {
      return [];
    }

    // Chỉ giữ lịch sử ACCEPTED/REJECTED cho đơn cũ đã chốt hoặc đã đóng.
    const query: Record<string, unknown> = {
      job_id: new Types.ObjectId(jobId),
      status: { $in: [QuoteStatus.ACCEPTED, QuoteStatus.REJECTED] },
    };
    if (effectiveRole === 'helper') {
      query['helper_id'] = new Types.ObjectId(requesterId);
    }

    return this.quoteModel.find(query).populate('helper_id', 'full_name avatar').exec();
  }

  // ─── Shared Formula Pricing & Top 3 Ranking Helpers (R24+R25) ─────────────

  private async unwrapQuery<T = any>(query: any): Promise<T | null> {
    if (!query) return null;
    if (typeof query.lean === 'function') {
      const leaned = query.lean();
      return typeof leaned?.exec === 'function' ? await leaned.exec() : await leaned;
    }
    if (typeof query.exec === 'function') {
      return await query.exec();
    }
    return await query;
  }

  /**
   * Tính giá theo công thức (R24+R25) cho 1 thợ cụ thể với đơn hàng cho trước.
   * Dùng khi thợ nhận đơn, hiển thị Top 3, chốt thợ và admin gán thợ.
   */
  async calculateFormulaPriceForHelper(
    job: Pick<
      JobDocument,
      | '_id'
      | 'service_id'
      | 'custom_service_name'
      | 'target_price'
      | 'preferred_time_start'
      | 'preferred_time_end'
      | 'estimated_duration'
      | 'unit_quantity'
      | 'is_warranty'
      | 'address'
    >,
    helperId: string,
    overrideDistanceKm?: number | null,
    overrideDistanceEstimated?: boolean,
  ): Promise<{
    score: number;
    tierInfo: ReturnType<typeof resolveHelperTier>;
    distance_km: number | null;
    distance_estimated: boolean;
    breakdown: PriceBreakdownResult;
  }> {
    let serviceDoc: any = null;
    if (job.service_id) {
      if (typeof job.service_id === 'object' && 'base_price' in (job.service_id as any)) {
        serviceDoc = job.service_id as any;
      } else {
        serviceDoc = await this.unwrapQuery(this.serviceModel?.findById?.(job.service_id));
      }
    }

    const helperRawQuery = this.helperModel?.findOne?.({ user_id: new Types.ObjectId(helperId) });
    const helperSelectQuery =
      helperRawQuery && typeof helperRawQuery.select === 'function'
        ? helperRawQuery.select(
            'location rating completed_jobs years_experience service_ids verification_status cancellation_timestamps',
          )
        : helperRawQuery;
    const helperProfile = await this.unwrapQuery(helperSelectQuery);

    const jobCoords = job.address?.location?.coordinates;
    const helperCoords = helperProfile?.location?.coordinates;
    let distanceKm: number | null =
      typeof overrideDistanceKm === 'number' && Number.isFinite(overrideDistanceKm)
        ? overrideDistanceKm
        : null;
    let distanceEstimated = Boolean(overrideDistanceEstimated);

    if (
      distanceKm === null &&
      Array.isArray(jobCoords) &&
      jobCoords.length >= 2 &&
      Array.isArray(helperCoords) &&
      helperCoords.length >= 2
    ) {
      try {
        const route = await this.routingService.getRoute(
          helperCoords[1],
          helperCoords[0],
          jobCoords[1],
          jobCoords[0],
        );
        distanceKm = route.distance_km;
        distanceEstimated = Boolean(route.estimated || route.routing_error);
      } catch {
        distanceKm = this.haversineKm(helperCoords[1], helperCoords[0], jobCoords[1], jobCoords[0]);
        distanceEstimated = true;
      }
    } else {
      distanceEstimated = true;
    }

    const scoreCfg = helperScoreConfigFromEnv(k => process.env[k]);
    const cancellationsInWindow = countCancellationsInWindow(
      helperProfile?.cancellation_timestamps ?? [],
      new Date(),
      scoreCfg.windowDays,
    );
    const helperCancels = await countHelperSelfCancellations(this.jobModel, helperId);
    const scoreRes = computeHelperScore(
      {
        distanceKm: distanceKm !== null ? distanceKm : -1,
        completedJobs: Number(helperProfile?.completed_jobs ?? 0) || 0,
        helperCancels,
        rating: helperProfile?.rating ?? null,
        cancellationsInWindow,
      },
      scoreCfg,
    );
    const tierInfo = resolveHelperTier(scoreRes.total);
    const pricingTier =
      (job as any).matching_mode === 'batch_hungarian'
        ? normalizeRequestedTier((job as any).requested_tier)
        : tierInfo.tier;
    const breakdown = calculatePriceBreakdown({
      service: serviceDoc,
      job,
      tier: pricingTier,
      distanceKm,
      distanceEstimated,
    });

    return {
      score: scoreRes.total,
      tierInfo,
      distance_km: breakdown.distance_km,
      distance_estimated: breakdown.distance_estimated,
      breakdown,
    };
  }

  /** Helper: Bấm "Nhận đơn" trực tiếp (không cần gửi báo giá) */
  async acceptJob(
    helperId: string,
    jobId: string,
  ): Promise<{
    accepted: boolean;
    accepted_at: Date;
    job_status: JobStatus;
    active_acceptances_count: number;
  }> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');

    const helperProfile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .populate('user_id', 'full_name avatar status is_verified')
      .exec();
    if (!helperProfile || helperProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new ForbiddenException(
        'Tài khoản của bạn chưa hoàn tất xác thực danh tính (e-KYC). Vui lòng xác thực KYC để nhận đơn.',
      );
    }

    const helperUser = helperProfile.user_id as any;
    if (helperUser?.is_verified === false) {
      throw new BadRequestException(
        'Tài khoản thợ chưa được xác minh qua email. Vui lòng xác minh email trước khi nhận đơn.',
      );
    }
    if (helperUser?.status === UserStatus.SUSPENDED || helperUser?.status === UserStatus.INACTIVE) {
      throw new ForbiddenException('Tài khoản của bạn đang bị tạm khoá hoặc ngừng hoạt động');
    }
    if (helperProfile.status === HelperStatus.BUSY) {
      throw new BadRequestException(
        'Bạn đang bận làm việc cho đơn khác, không thể nhận đơn lúc này',
      );
    }
    if (helperProfile.status === HelperStatus.OFFLINE) {
      throw new BadRequestException(
        'Bạn đang ở trạng thái Ngoại tuyến, vui lòng bật Nhận việc để nhận đơn',
      );
    }

    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException('Đơn hàng không còn ở trạng thái nhận thợ');
    }
    if (job.expires_at && new Date() > new Date(job.expires_at)) {
      throw new BadRequestException('Đơn hàng đã hết hạn nhận thợ');
    }
    if (isPastStartUnassigned(job)) {
      throw new BadRequestException(
        'Đã quá giờ hẹn, đơn này không còn nhận thợ. Khách hàng cần cập nhật lại thời gian trước.',
      );
    }
    if (job.customer_id.toString() === helperId) {
      throw new BadRequestException('Bạn không thể tự nhận đơn của chính mình');
    }
    if (this.isPrivateOfferActive(job) && String(job.private_offer_helper_id) !== helperId) {
      throw new BadRequestException(
        'Đơn này đang được ưu tiên cho một thợ khác. Vui lòng quay lại sau khi đơn mở công khai.',
      );
    }

    if (
      (job.helper_id && String(job.helper_id) === helperId) ||
      (job.team ?? []).some(m => String(m.helper_id) === helperId && m.status === 'accepted')
    ) {
      throw new ConflictException('Bạn đã được chọn cho đơn hàng này');
    }

    await this.checkHelperScheduleConflict(
      helperId,
      job.preferred_date,
      job.preferred_time_start,
      jobId,
      job.preferred_time_end,
      job.estimated_duration,
    );

    const existingAcc = (job.acceptances ?? []).find(a => String(a.helper_id) === helperId);
    if (existingAcc && existingAcc.status === 'active') {
      throw new ConflictException('Bạn đã nhận đơn hàng này rồi');
    }

    const acceptedAt = new Date();
    const helperOid = new Types.ObjectId(helperId);

    let updatedJob: JobDocument | null = null;
    if (existingAcc) {
      updatedJob = await this.jobModel
        .findOneAndUpdate(
          {
            _id: job._id,
            status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
            'acceptances.helper_id': helperOid,
          },
          {
            $set: {
              'acceptances.$.status': 'active',
              'acceptances.$.accepted_at': acceptedAt,
            },
          },
          { new: true },
        )
        .exec();
    } else {
      updatedJob = await this.jobModel
        .findOneAndUpdate(
          {
            _id: job._id,
            status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
            'acceptances.helper_id': { $ne: helperOid },
          },
          {
            $push: {
              acceptances: {
                helper_id: helperOid,
                accepted_at: acceptedAt,
                status: 'active',
              },
            },
          },
          { new: true },
        )
        .exec();
    }

    if (!updatedJob) {
      throw new ConflictException(
        'Không thể nhận đơn lúc này (đơn vừa đổi trạng thái hoặc đã nhận)',
      );
    }

    await this.syncJobQuotesState(jobId);
    const refreshed = await this.jobModel.findById(jobId).exec();
    const activeCount = (refreshed?.acceptances ?? []).filter(a => a.status === 'active').length;

    const eventPayload = {
      job_id: jobId,
      helper_id: helperId,
      accepted_at: acceptedAt.toISOString(),
      active_acceptances_count: activeCount,
    };
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_HELPER_ACCEPTED, eventPayload);
    this.gateway.emitToUser(
      String(job.customer_id),
      SOCKET_EVENTS.JOB_HELPER_ACCEPTED,
      eventPayload,
    );
    if (refreshed) this.emitJobStatusChange(refreshed);

    const helperName = helperUser?.full_name || 'Thợ';
    await this.notificationsService
      .create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
        title: 'Có thợ mới nhận đơn của bạn',
        body: `${helperName} vừa bấm nhận đơn "${job.title}". Kiểm tra Top 3 đề xuất để chọn thợ phù hợp.`,
        payload: { job_id: jobId, helper_id: helperId },
      })
      .catch(() => undefined);

    await this.invalidateMatchingCache(jobId);

    return {
      accepted: true,
      accepted_at: acceptedAt,
      job_status: refreshed?.status ?? updatedJob.status,
      active_acceptances_count: activeCount,
    };
  }

  /** Helper: Rút lượt nhận đơn khi khách chưa chọn */
  async withdrawAcceptance(
    helperId: string,
    jobId: string,
  ): Promise<{ success: boolean; message: string }> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Đơn hàng không tồn tại');
    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException('Đơn không còn ở trạng thái mở để rút nhận đơn');
    }
    if (
      (job.helper_id && String(job.helper_id) === helperId) ||
      (job.team ?? []).some(m => String(m.helper_id) === helperId && m.status === 'accepted')
    ) {
      throw new BadRequestException('Bạn đã được khách chọn cho đơn này, không thể rút nhận đơn');
    }

    const helperOid = new Types.ObjectId(helperId);
    const updated = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          acceptances: { $elemMatch: { helper_id: helperOid, status: 'active' } },
        },
        {
          $set: { 'acceptances.$.status': 'withdrawn' },
        },
        { new: true },
      )
      .exec();

    if (!updated) {
      throw new NotFoundException('Không tìm thấy lượt nhận đơn đang chờ của bạn');
    }

    await this.syncJobQuotesState(jobId);
    const activeCount = (updated.acceptances ?? []).filter(a => a.status === 'active').length;
    const payload = {
      job_id: jobId,
      helper_id: helperId,
      active_acceptances_count: activeCount,
    };
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_HELPER_WITHDRAWN, payload);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.JOB_HELPER_WITHDRAWN, payload);
    const synced = await this.jobModel.findById(jobId).exec();
    if (synced) this.emitJobStatusChange(synced);

    return { success: true, message: 'Đã rút lại lượt nhận đơn thành công' };
  }

  // ─── R44: Đăng ký / Hủy đăng ký nhận đơn + Ghép đợt 30s bằng Hungarian ────

  /** Thợ đăng ký nhận đơn R44 — không gán ngay mà đưa vào đợt ghép 30s */
  async registerInterest(
    helperId: string,
    jobId: string,
  ): Promise<{
    registered: boolean;
    already_registered: boolean;
    interested_count: number;
    interested_helpers_count: number;
    job_status: JobStatus;
  }> {
    const job = await this.unwrapQuery<JobDocument>(this.jobModel.findById(jobId));
    if (!job) throw new NotFoundException('Job không tồn tại');

    if (
      job.helper_id ||
      [
        JobStatus.CONFIRMED,
        JobStatus.HELPER_ON_THE_WAY,
        JobStatus.HELPER_ARRIVED,
        JobStatus.IN_PROGRESS,
        JobStatus.COMPLETED,
      ].includes(job.status)
    ) {
      throw new ConflictException('Đơn này đã có thợ khác nhận');
    }
    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException('Đơn hàng không còn ở trạng thái nhận thợ');
    }

    const helperProfileRaw = this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .populate('user_id', 'full_name avatar status is_verified');
    const helperProfile = await this.unwrapQuery<any>(helperProfileRaw);

    if (!helperProfile || !helperProfile.user_id) {
      throw new ForbiddenException(
        'Tài khoản của bạn chưa hoàn tất xác thực danh tính (e-KYC). Vui lòng xác thực KYC để nhận đơn.',
      );
    }
    if (helperProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new ForbiddenException(
        'Tài khoản của bạn chưa hoàn tất xác thực danh tính (e-KYC). Vui lòng xác thực KYC để nhận đơn.',
      );
    }

    const helperUser = helperProfile.user_id as any;
    if (helperUser?.is_verified === false) {
      throw new BadRequestException(
        'Tài khoản thợ chưa được xác minh qua email. Vui lòng xác minh email trước khi nhận đơn.',
      );
    }
    if (helperUser?.status === UserStatus.SUSPENDED || helperUser?.status === UserStatus.INACTIVE) {
      throw new ForbiddenException('Tài khoản của bạn đang bị tạm khoá hoặc ngừng hoạt động');
    }
    if (helperProfile.status === HelperStatus.BUSY) {
      throw new BadRequestException(
        'Bạn đang bận làm việc cho đơn khác, không thể nhận đơn lúc này',
      );
    }
    if (helperProfile.status === HelperStatus.OFFLINE) {
      throw new BadRequestException(
        'Bạn đang ở trạng thái Ngoại tuyến, vui lòng bật Nhận việc để nhận đơn',
      );
    }

    if (job.expires_at && new Date() > new Date(job.expires_at)) {
      throw new BadRequestException('Đơn hàng đã hết hạn nhận thợ');
    }
    if (isPastStartUnassigned(job)) {
      throw new BadRequestException(
        'Đã quá giờ hẹn, đơn này không còn nhận thợ. Khách hàng cần cập nhật lại thời gian trước.',
      );
    }
    if (String((job.customer_id as any)?._id ?? job.customer_id) === helperId) {
      throw new BadRequestException('Bạn không thể tự nhận đơn của chính mình');
    }
    if (this.isPrivateOfferActive(job) && String(job.private_offer_helper_id) !== helperId) {
      throw new BadRequestException(
        'Đơn này đang được ưu tiên cho một thợ khác. Vui lòng quay lại sau khi đơn mở công khai.',
      );
    }

    const reqTier = normalizeRequestedTier((job as any).requested_tier);
    const jobCoords = job.address?.location?.coordinates;
    const helperCoords = helperProfile?.location?.coordinates;
    const distKm =
      Array.isArray(jobCoords) &&
      jobCoords.length >= 2 &&
      Array.isArray(helperCoords) &&
      helperCoords.length >= 2
        ? this.haversineKm(helperCoords[1], helperCoords[0], jobCoords[1], jobCoords[0])
        : null;
    if (distKm !== null && distKm > QUOTE_SERVICE_RADIUS_KM) {
      throw new BadRequestException('Đơn hàng nằm ngoài phạm vi phục vụ của bạn');
    }

    const helperCancels = await countHelperSelfCancellations(this.jobModel, helperId).catch(() => 0);
    const { score } = this.evaluateHelperTierAtDistance(helperProfile, distKm, helperCancels);
    if (!doesHelperMeetTier(score, reqTier)) {
      throw new ForbiddenException(`Đơn này yêu cầu thợ hạng ${TIER_CONFIG[reqTier].label}`);
    }

    await this.checkHelperScheduleConflict(
      helperId,
      job.preferred_date,
      job.preferred_time_start,
      jobId,
      job.preferred_time_end,
      job.estimated_duration,
    );

    const existingList = Array.isArray((job as any).interested_helpers)
      ? (job as any).interested_helpers
      : [];
    const alreadyRegistered = existingList.some(
      (item: any) => String((item.helper_id as any)?._id ?? item.helper_id) === helperId,
    );
    if (alreadyRegistered) {
      return {
        registered: true,
        already_registered: true,
        interested_count: existingList.length,
        interested_helpers_count: existingList.length,
        job_status: job.status,
      };
    }

    const helperOid = new Types.ObjectId(helperId);
    const updated = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
          helper_id: null,
          'interested_helpers.helper_id': { $ne: helperOid },
        },
        {
          $push: {
            interested_helpers: {
              helper_id: helperOid,
              registered_at: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();

    if (!updated) {
      const fresh = await this.unwrapQuery<JobDocument>(this.jobModel.findById(jobId));
      if (fresh?.helper_id || fresh?.status === JobStatus.CONFIRMED) {
        throw new ConflictException('Đơn này đã có thợ khác nhận');
      }
      const freshList = Array.isArray((fresh as any)?.interested_helpers)
        ? (fresh as any).interested_helpers
        : [];
      if (
        freshList.some(
          (item: any) => String((item.helper_id as any)?._id ?? item.helper_id) === helperId,
        )
      ) {
        return {
          registered: true,
          already_registered: true,
          interested_count: freshList.length,
          interested_helpers_count: freshList.length,
          job_status: fresh!.status,
        };
      }
      throw new ConflictException('Đơn này đã có thợ khác nhận');
    }

    this.emitJobStatusChange(updated);
    const updatedCount = ((updated as any).interested_helpers ?? []).length;
    return {
      registered: true,
      already_registered: false,
      interested_count: updatedCount,
      interested_helpers_count: updatedCount,
      job_status: updated.status,
    };
  }

  /** Thợ hủy đăng ký nhận đơn R44 trước khi đợt ghép chạy */
  async unregisterInterest(
    helperId: string,
    jobId: string,
  ): Promise<{ success: boolean; unregistered: boolean; interested_count: number; interested_helpers_count: number }> {
    const job = await this.unwrapQuery<JobDocument>(this.jobModel.findById(jobId));
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id || (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES)) {
      throw new BadRequestException('Đơn đã được gán hoặc đóng, không thể hủy đăng ký');
    }

    const helperOid = new Types.ObjectId(helperId);
    const updated = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
          helper_id: null,
        },
        {
          $pull: {
            interested_helpers: { helper_id: helperOid },
          },
        },
        { new: true },
      )
      .exec();

    if (!updated) {
      throw new BadRequestException('Đơn đã được gán hoặc đóng, không thể hủy đăng ký');
    }

    this.emitJobStatusChange(updated);
    const remainingCount = ((updated as any).interested_helpers ?? []).length;
    return {
      success: true,
      unregistered: true,
      interested_count: remainingCount,
      interested_helpers_count: remainingCount,
    };
  }

  /** Scheduler mỗi 30 giây: ghép toàn cục bằng thuật toán Hungarian cho mọi đơn OPEN có thợ đăng ký */
  @Cron('*/30 * * * * *')
  async runBatchHungarianMatching(): Promise<{
    matched: Array<{ jobId: string; helperId: string; cost: number; total_price: number }>;
  }> {
    if (this.isBatchMatchingRunning) {
      return { matched: [] };
    }
    this.isBatchMatchingRunning = true;
    const matched: Array<{ jobId: string; helperId: string; cost: number; total_price: number }> =
      [];

    try {
      const now = new Date();
      const rawJobsQuery = this.jobModel.find({
        status: JobStatus.OPEN,
        helper_id: null,
        is_sos: { $ne: true },
        is_fixed_price: { $ne: true },
        is_warranty: { $ne: true },
        'interested_helpers.0': { $exists: true },
      });
      const populatedQuery =
        rawJobsQuery && typeof (rawJobsQuery as any).populate === 'function'
          ? (rawJobsQuery as any).populate(
              'service_id',
              'name base_price base_price_min price_range_min pricing_unit platform_fee_percent',
            )
          : rawJobsQuery;
      const candidates = (await this.unwrapQuery<any[]>(populatedQuery)) ?? [];

      const openJobs = candidates.filter(job => {
        if (!job) return false;
        if (job.status !== JobStatus.OPEN || job.helper_id) return false;
        if (job.expires_at && new Date(job.expires_at) <= now) return false;
        if (isPastStartUnassigned(job, now)) return false;
        const interested = Array.isArray(job.interested_helpers) ? job.interested_helpers : [];
        return interested.length > 0;
      });

      if (openJobs.length === 0) {
        return { matched };
      }

      const helperIdSet = new Set<string>();
      for (const job of openJobs) {
        for (const item of job.interested_helpers ?? []) {
          const hId = String((item.helper_id as any)?._id ?? item.helper_id ?? '');
          if (hId) helperIdSet.add(hId);
        }
      }

      const helperIds = [...helperIdSet];
      if (helperIds.length === 0) {
        return { matched };
      }

      const helperOids = helperIds
        .filter(id => Types.ObjectId.isValid(id))
        .map(id => new Types.ObjectId(id));

      const profilesQuery = this.helperModel
        .find({
          user_id: { $in: helperOids.length > 0 ? helperOids : helperIds, $ne: null },
        })
        .populate('user_id', 'full_name avatar status is_verified');
      const rawProfiles = (await this.unwrapQuery<any[]>(profilesQuery)) ?? [];
      const profileByHelperId = new Map<string, any>();
      for (const p of rawProfiles) {
        if (!p || !p.user_id) continue; // Loại hồ sơ thợ mồ côi
        const uId = String((p.user_id as any)?._id ?? p.user_id);
        if (uId) profileByHelperId.set(uId, p);
      }

      const cancelsMap = await countHelperSelfCancellationsBatch(this.jobModel, helperIds).catch(
        () => new Map<string, number>(),
      );

      // Map dịch vụ nếu service_id chưa được populate
      const serviceCache = new Map<string, any>();
      for (const job of openJobs) {
        if (job.service_id && typeof job.service_id === 'object' && 'base_price' in job.service_id) {
          serviceCache.set(String(job.service_id._id ?? job.service_id), job.service_id);
        } else if (job.service_id && this.serviceModel?.findById) {
          const sId = String(job.service_id);
          if (!serviceCache.has(sId)) {
            const sDoc = await this.unwrapQuery(this.serviceModel.findById(sId)).catch(() => null);
            if (sDoc) serviceCache.set(sId, sDoc);
          }
        }
      }

      const distMatrix: Array<Array<{ distanceKm: number | null; distanceEstimated: boolean }>> =
        openJobs.map(() => helperIds.map(() => ({ distanceKm: null, distanceEstimated: true })));

      const costMatrix: number[][] = await Promise.all(
        openJobs.map(async (job, rowIdx) => {
          const jobIdStr = String(job._id);
          const customerIdStr = String((job.customer_id as any)?._id ?? job.customer_id);
          const reqTier = normalizeRequestedTier(job.requested_tier);
          const jobServiceId = String((job.service_id as any)?._id ?? job.service_id ?? '');
          const interestedSet = new Set<string>(
            (job.interested_helpers ?? []).map((item: any) =>
              String((item.helper_id as any)?._id ?? item.helper_id),
            ),
          );
          const jobCoords = job.address?.location?.coordinates;

          return Promise.all(
            helperIds.map(async (hId, colIdx) => {
              if (!interestedSet.has(hId)) return Number.POSITIVE_INFINITY;
              const profile = profileByHelperId.get(hId);
              if (!profile || !profile.user_id) return Number.POSITIVE_INFINITY;

              const u = profile.user_id as any;
              if (profile.verification_status !== VerificationStatus.APPROVED) {
                return Number.POSITIVE_INFINITY;
              }
              if (u.is_verified === false) return Number.POSITIVE_INFINITY;
              if (u.status === UserStatus.SUSPENDED || u.status === UserStatus.INACTIVE) {
                return Number.POSITIVE_INFINITY;
              }
              if (profile.status !== HelperStatus.ONLINE) return Number.POSITIVE_INFINITY;
              if (customerIdStr === hId) return Number.POSITIVE_INFINITY;
              if (this.isPrivateOfferActive(job) && String(job.private_offer_helper_id) !== hId) {
                return Number.POSITIVE_INFINITY;
              }
              if (
                jobServiceId &&
                Array.isArray(profile.service_ids) &&
                profile.service_ids.length > 0 &&
                !profile.service_ids.some((sid: any) => String(sid) === jobServiceId)
              ) {
                return Number.POSITIVE_INFINITY;
              }

              // Kiểm tra trùng lịch làm việc hiện tại
              try {
                await this.checkHelperScheduleConflict(
                  hId,
                  job.preferred_date,
                  job.preferred_time_start,
                  jobIdStr,
                  job.preferred_time_end,
                  job.estimated_duration,
                );
              } catch {
                return Number.POSITIVE_INFINITY;
              }

              // Tính km từ vị trí hiện tại của thợ lúc chạy đợt ghép
              const helperCoords = profile.location?.coordinates;
              let distanceKm: number | null = null;
              let distanceEstimated = true;
              if (
                Array.isArray(jobCoords) &&
                jobCoords.length >= 2 &&
                Array.isArray(helperCoords) &&
                helperCoords.length >= 2
              ) {
                if (typeof this.routingService?.getRoute === 'function') {
                  try {
                    const route = await this.routingService.getRoute(
                      helperCoords[1],
                      helperCoords[0],
                      jobCoords[1],
                      jobCoords[0],
                    );
                    distanceKm = route.distance_km;
                    distanceEstimated = Boolean(route.estimated || route.routing_error);
                  } catch {
                    distanceKm = this.haversineKm(
                      helperCoords[1],
                      helperCoords[0],
                      jobCoords[1],
                      jobCoords[0],
                    );
                    distanceEstimated = true;
                  }
                } else {
                  distanceKm = this.haversineKm(
                    helperCoords[1],
                    helperCoords[0],
                    jobCoords[1],
                    jobCoords[0],
                  );
                  distanceEstimated = true;
                }
                if (distanceKm > QUOTE_SERVICE_RADIUS_KM) {
                  return Number.POSITIVE_INFINITY;
                }
              }

              distMatrix[rowIdx][colIdx] = { distanceKm, distanceEstimated };

              const cancels = cancelsMap.get(hId) ?? 0;
              const { score, penaltyPoints } = this.evaluateHelperTierAtDistance(
                profile,
                distanceKm,
                cancels,
                now,
              );
              if (!doesHelperMeetTier(score, reqTier)) {
                return Number.POSITIVE_INFINITY;
              }

              const rating = Number(profile.rating ?? 0) || 0;
              const completedJobs = Number(profile.completed_jobs ?? 0) || 0;
              const kmForCost = distanceKm !== null ? distanceKm : 0;
              const cost =
                Math.round(
                  (kmForCost * 10 +
                    (5 - rating) * 20 +
                    Math.max(0, 50 - completedJobs) * 0.6 +
                    penaltyPoints * 2) *
                    100,
                ) / 100;
              return cost;
            }),
          );
        }),
      );

      const { pairs } = hungarianMinimize(costMatrix);
      const assignedHelperIds = new Set<string>();

      for (const pair of pairs) {
        const job = openJobs[pair.row];
        const helperId = helperIds[pair.col];
        if (!job || !helperId || assignedHelperIds.has(helperId)) continue;

        const profile = profileByHelperId.get(helperId);
        if (!profile) continue;

        const jobId = String(job._id);
        const customerId = String((job.customer_id as any)?._id ?? job.customer_id);
        const reqTier = normalizeRequestedTier(job.requested_tier);
        const serviceDoc =
          job.service_id && typeof job.service_id === 'object' && 'base_price' in job.service_id
            ? job.service_id
            : serviceCache.get(String(job.service_id ?? '')) ?? null;
        const { distanceKm, distanceEstimated } = distMatrix[pair.row][pair.col];
        const breakdown = calculatePriceBreakdown({
          service: serviceDoc,
          job,
          tier: reqTier,
          distanceKm,
          distanceEstimated,
        });

        const helperOid = new Types.ObjectId(helperId);
        const claimed = await this.jobModel
          .findOneAndUpdate(
            {
              _id: job._id,
              status: JobStatus.OPEN,
              helper_id: null,
            },
            {
              $set: {
                helper_id: helperOid,
                status: JobStatus.CONFIRMED,
                labor_cost: breakdown.labor_cost,
                km_surcharge: breakdown.km_surcharge,
                distance_km: breakdown.distance_km ?? undefined,
                distance_estimated: breakdown.distance_estimated,
                total_price: breakdown.total_price,
                platform_fee: breakdown.platform_fee,
                helper_receives: breakdown.helper_receives,
                pricing_tier: reqTier,
                tier_multiplier: breakdown.tier_multiplier,
              },
            },
            { new: true },
          )
          .exec();

        if (!claimed) continue;

        const resolvedScheduledAt = this.resolveContractScheduledAt(job);
        let contract: ContractDocument;
        try {
          contract = await this.contractModel.create({
            job_id: job._id,
            customer_id: new Types.ObjectId(customerId),
            helper_id: helperOid,
            labor_cost: breakdown.labor_cost,
            materials_cost: 0,
            total_price: breakdown.total_price,
            platform_fee: breakdown.platform_fee,
            helper_receives: breakdown.helper_receives,
            warranty_days: 30,
            scheduled_at: resolvedScheduledAt,
            signed_by_customer_at: new Date(),
          });
        } catch (contractErr) {
          this.logger.warn(
            `Batch Hungarian contract creation failed for job ${jobId}: ${(contractErr as Error)?.message ?? contractErr}`,
          );
          await this.jobModel
            .updateOne(
              { _id: job._id },
              {
                $set: {
                  helper_id: null,
                  status: JobStatus.OPEN,
                  total_price: null,
                  labor_cost: null,
                  km_surcharge: null,
                  platform_fee: null,
                  helper_receives: null,
                },
              },
            )
            .exec()
            .catch(() => undefined);
          continue;
        }

        assignedHelperIds.add(helperId);

        this.addEvent(
          claimed,
          JobStatus.CONFIRMED,
          helperId,
          'helper',
          `Ghép thợ tự động hạng ${TIER_CONFIG[reqTier].label} (${breakdown.total_price.toLocaleString('vi-VN')}₫)`,
        );
        await claimed.save().catch(() => undefined);

        await this.setHelperBusy(helperId, true).catch(() => undefined);
        await this.helperModel
          .updateOne({ user_id: helperOid }, { $inc: { accepted_quotes: 1 } })
          .exec()
          .catch(() => undefined);
        await this.chatService
          .getOrCreateConversation(jobId, [customerId, helperId])
          .catch(() => undefined);

        const helperName = (profile.user_id as any)?.full_name || 'Thợ';
        this.gateway.emitToUser(helperId, SOCKET_EVENTS.JOB_HELPER_SELECTED, {
          job_id: jobId,
          contract_id: String(contract._id),
          total_price: breakdown.total_price,
        });
        this.emitJobStatusChange(claimed);

        await this.notificationsService
          .create({
            userId: customerId,
            type: NOTIFICATION_TYPES.JOB_CONFIRMED,
            title: 'Đã có thợ nhận đơn',
            body: `${helperName} đã nhận đơn "${claimed.title}" (${breakdown.total_price.toLocaleString('vi-VN')}₫).`,
            payload: {
              job_id: jobId,
              contract_id: String(contract._id),
              helper_id: helperId,
              total_price: breakdown.total_price,
            },
          })
          .catch(() => undefined);
        await this.notificationsService
          .notifyQuoteAccepted(helperId, claimed.title, jobId)
          .catch(() => undefined);

        const losingHelpers = (job.interested_helpers ?? [])
          .map((item: any) => String((item.helper_id as any)?._id ?? item.helper_id))
          .filter((hId: string) => hId && hId !== helperId);
        for (const loserId of losingHelpers) {
          this.gateway.emitToUser(loserId, SOCKET_EVENTS.QUOTE_REJECTED, {
            job_id: jobId,
            reason: 'Đơn này đã có thợ khác nhận',
          });
          await this.notificationsService
            .create({
              userId: loserId,
              type: NOTIFICATION_TYPES.SYSTEM,
              title: 'Đơn này đã có thợ khác nhận',
              body: `Đơn "${claimed.title}" đã được ghép cho thợ phù hợp nhất.`,
              payload: { job_id: jobId },
            })
            .catch(() => undefined);
        }

        await this.invalidateMatchingCache(jobId);
        matched.push({
          jobId,
          helperId,
          cost: pair.cost,
          total_price: breakdown.total_price,
        });
      }

      if (matched.length > 0) {
        this.logger.log(
          `Batch Hungarian matched ${matched.length}/${openJobs.length} job(s)`,
        );
      }
      return { matched };
    } finally {
      this.isBatchMatchingRunning = false;
    }
  }

  /** Lấy danh sách Top 3 thợ (Premium / Plus / Thường) từ danh sách đã bấm "Nhận đơn" */
  private async computeTop3Candidates(job: JobDocument) {
    const selectedSet = new Set<string>();
    if (job.helper_id) selectedSet.add(String((job.helper_id as any)?._id ?? job.helper_id));
    for (const m of job.team ?? []) {
      if (m.status === 'accepted') {
        selectedSet.add(String((m.helper_id as any)?._id ?? m.helper_id));
      }
    }

    const activeAcceptances = (job.acceptances ?? []).filter(
      a => a.status === 'active' && !selectedSet.has(String(a.helper_id)),
    );
    if (activeAcceptances.length === 0) {
      return { top3: [], activeCount: 0 };
    }

    const helperOids = activeAcceptances.map(a => new Types.ObjectId(String(a.helper_id)));
    const accAtMap = new Map(activeAcceptances.map(a => [String(a.helper_id), a.accepted_at]));

    const [profiles, serviceDoc] = await Promise.all([
      this.helperModel
        .find({ user_id: { $in: helperOids } })
        .populate('user_id', 'full_name avatar status is_verified')
        .lean()
        .exec(),
      job.service_id
        ? typeof job.service_id === 'object' && 'base_price' in (job.service_id as any)
          ? Promise.resolve(job.service_id as any)
          : this.serviceModel.findById(job.service_id).lean().exec()
        : Promise.resolve(null),
    ]);

    const eligibleProfiles = (profiles ?? []).filter((p: any) => {
      const u = p.user_id as any;
      if (!u) return false;
      if (p.verification_status !== VerificationStatus.APPROVED) return false;
      if (u.is_verified === false) return false;
      if (u.status === UserStatus.SUSPENDED || u.status === UserStatus.INACTIVE) return false;
      if (p.status === HelperStatus.BUSY || p.status === HelperStatus.OFFLINE) return false;
      return true;
    });

    const jobCoords = job.address?.location?.coordinates;
    const destinations = eligibleProfiles
      .filter(
        (p: any) =>
          Array.isArray(jobCoords) &&
          jobCoords.length >= 2 &&
          Array.isArray(p.location?.coordinates) &&
          p.location.coordinates.length >= 2,
      )
      .map((p: any) => {
        const hId = String(p.user_id?._id ?? p.user_id);
        return {
          id: hId,
          lat: p.location.coordinates[1],
          lng: p.location.coordinates[0],
        };
      });

    let routeMap = new Map<string, any>();
    if (Array.isArray(jobCoords) && jobCoords.length >= 2 && destinations.length > 0) {
      try {
        routeMap = await this.routingService.getRoutesBatch(
          jobCoords[1],
          jobCoords[0],
          destinations,
        );
      } catch {
        routeMap = new Map();
      }
    }

    const scoreCfg = helperScoreConfigFromEnv(k => process.env[k]);
    const now = new Date();
    const helperCancelsMap = await countHelperSelfCancellationsBatch(
      this.jobModel,
      eligibleProfiles.map((p: any) => (p.user_id?._id ?? p.user_id) as any),
    );

    const scoredCandidates = eligibleProfiles.map((p: any) => {
      const userObj = p.user_id as any;
      const hId = String(userObj?._id ?? p.user_id);
      const route = routeMap.get(hId);
      const hasHelperCoords =
        Array.isArray(jobCoords) &&
        jobCoords.length >= 2 &&
        Array.isArray(p.location?.coordinates) &&
        p.location.coordinates.length >= 2;

      let distanceKm: number | null = null;
      let distanceEstimated = false;
      if (route && typeof route.distance_km === 'number' && Number.isFinite(route.distance_km)) {
        distanceKm = route.distance_km;
        distanceEstimated = Boolean(route.estimated || route.routing_error);
      } else if (hasHelperCoords) {
        distanceKm = this.haversineKm(
          p.location.coordinates[1],
          p.location.coordinates[0],
          jobCoords[1],
          jobCoords[0],
        );
        distanceEstimated = true;
      } else {
        distanceEstimated = true;
      }

      const cancellationsInWindow = countCancellationsInWindow(
        p.cancellation_timestamps ?? [],
        now,
        scoreCfg.windowDays,
      );
      const scoreResult = computeHelperScore(
        {
          distanceKm: distanceKm !== null ? distanceKm : -1,
          completedJobs: Number(p.completed_jobs ?? 0) || 0,
          helperCancels: helperCancelsMap.get(hId) ?? 0,
          rating: p.rating ?? null,
          cancellationsInWindow,
        },
        scoreCfg,
      );
      const tierInfo = resolveHelperTier(scoreResult.total);

      return {
        helper_id: hId,
        full_name: userObj?.full_name || 'Thợ',
        avatar: userObj?.avatar || null,
        rating: Number(p.rating ?? 0),
        total_reviews: Number(p.total_reviews ?? 0),
        completed_jobs: Number(p.completed_jobs ?? 0),
        years_experience: Number(p.years_experience ?? 0),
        score: scoreResult.total,
        tier: tierInfo.tier,
        distance_km: distanceKm,
        distance_estimated: Boolean(distanceEstimated || distanceKm === null),
        estimated_minutes: route?.estimated_minutes ?? null,
        accepted_at: accAtMap.get(hId) ?? null,
      };
    });

    const pickedTop3 = pickTop3ByTier(scoredCandidates).map(candidate => {
      const pricing = calculatePriceBreakdown({
        service: serviceDoc,
        job,
        tier: candidate.tier,
        distanceKm: candidate.distance_km,
        distanceEstimated: candidate.distance_estimated,
      });
      return {
        ...candidate,
        tier: pricing.tier,
        tier_label: pricing.tier_label,
        tier_multiplier: pricing.tier_multiplier,
        distance_km: pricing.distance_km,
        distance_estimated: pricing.distance_estimated,
        price_breakdown: pricing,
        total_price: pricing.total_price,
      };
    });

    return {
      top3: pickedTop3,
      activeCount: eligibleProfiles.length,
    };
  }

  async getTopHelpersForJob(jobId: string, requesterId: string, requesterRole: string) {
    const job = await this.getJobById(jobId);
    const ownerId = String((job.customer_id as any)?._id ?? job.customer_id);
    const isOwner = ownerId === requesterId;
    const isAdmin = requesterRole === 'admin';

    if (!isOwner && !isAdmin) {
      if (requesterRole !== 'helper') throw new ForbiddenException();
      const myAcc = (job.acceptances ?? []).find(a => String(a.helper_id) === requesterId);
      return {
        helpers: [],
        total_active_acceptances: (job.acceptances ?? []).filter(a => a.status === 'active').length,
        has_accepted: Boolean(myAcc && myAcc.status === 'active'),
        my_acceptance: myAcc ?? null,
      };
    }

    const { top3, activeCount } = await this.computeTop3Candidates(job);
    const helpersNeeded = Math.max(1, job.helpers_needed ?? 1);
    const selectedCount =
      (job.helper_id ? 1 : 0) + (job.team ?? []).filter(m => m.status === 'accepted').length;

    return {
      helpers: top3,
      total_active_acceptances: activeCount,
      helpers_needed: helpersNeeded,
      selected_helpers_count: selectedCount,
    };
  }

  private resolveContractScheduledAt(job: JobDocument, rawDtoScheduledAt?: string): Date {
    const jobDateStr = toVnDateString(job.preferred_date);
    const jobTimeStr = (job.preferred_time_start ?? '').trim();
    let jobScheduledAt: Date | null = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(jobDateStr) && /^\d{1,2}:\d{2}$/.test(jobTimeStr)) {
      const [jh, jm] = jobTimeStr.split(':').map(Number);
      const parsed = new Date(
        `${jobDateStr}T${String(jh).padStart(2, '0')}:${String(jm).padStart(2, '0')}:00+07:00`,
      );
      if (!Number.isNaN(parsed.getTime())) jobScheduledAt = parsed;
    }
    const dtoScheduledAt = (() => {
      if (typeof rawDtoScheduledAt !== 'string' || !rawDtoScheduledAt.trim()) return null;
      const raw = rawDtoScheduledAt.trim();
      const hasOffset = /([Zz]|[+-]\d{2}:?\d{2})$/.test(raw);
      const parsed = new Date(hasOffset ? raw : `${raw}+07:00`);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    })();
    const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const tomorrowVnKey = new Date(
      Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate() + 1),
    )
      .toISOString()
      .slice(0, 10);
    const isTomorrow0900Default =
      typeof rawDtoScheduledAt === 'string' &&
      rawDtoScheduledAt.slice(0, 10) === tomorrowVnKey &&
      rawDtoScheduledAt.slice(11, 16) === '09:00';
    return jobScheduledAt && (!dtoScheduledAt || isTomorrow0900Default)
      ? jobScheduledAt
      : (dtoScheduledAt ?? jobScheduledAt ?? new Date());
  }

  /** Customer: Chọn thợ từ Top 3 → tính giá công thức & tạo hợp đồng */
  async selectHelperFromTop3(
    customerId: string,
    jobId: string,
    dto: SelectHelperDto,
  ): Promise<{ job: JobDocument; contract: ContractDocument | null }> {
    const job = await this.getJobById(jobId);
    const jobOwnerId = String((job.customer_id as any)?._id ?? job.customer_id);
    if (jobOwnerId !== customerId) throw new ForbiddenException();

    const customerUser = await this.userModel.findById(customerId).select('is_verified').lean();
    if (customerUser && customerUser.is_verified === false) {
      throw new BadRequestException(
        'Tài khoản chưa được xác minh qua email. Vui lòng xác minh email trước khi chọn thợ.',
      );
    }
    if (job.status !== JobStatus.RECEIVING_QUOTES && job.status !== JobStatus.OPEN) {
      throw new BadRequestException('Đơn hàng không còn ở trạng thái chờ chọn thợ');
    }
    if (job.expires_at && new Date() > new Date(job.expires_at)) {
      throw new BadRequestException('Đơn hàng đã hết hạn nhận thợ');
    }

    if (
      job.preferred_date &&
      job.preferred_time_start &&
      /^\d{1,2}:\d{2}$/.test(job.preferred_time_start.trim())
    ) {
      const dateStr = toVnDateString(job.preferred_date);
      const [h, m] = job.preferred_time_start.trim().split(':').map(Number);
      const startUtc = new Date(
        `${dateStr}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+07:00`,
      );
      const nowUtcWithBuffer = new Date(Date.now() - 2 * 60 * 1000);
      if (startUtc < nowUtcWithBuffer) {
        throw new BadRequestException(
          'Thời gian bắt đầu công việc đã qua. Vui lòng cập nhật lại thời gian trước khi chọn thợ.',
        );
      }
    }

    if (job.preferred_time_start && /^\d{1,2}:\d{2}$/.test(job.preferred_time_start.trim())) {
      const [sh, sm] = job.preferred_time_start.trim().split(':').map(Number);
      const startMin = sh * 60 + sm;
      if (startMin < 7 * 60 || startMin > 22 * 60) {
        throw new BadRequestException(
          'Giờ làm việc phải trong khung 07:00–22:00. Vui lòng cập nhật lại thời gian trước khi chọn thợ.',
        );
      }
    }

    const helperId = dto.helper_id;
    const helperOid = new Types.ObjectId(helperId);

    const activeAcceptance = (job.acceptances ?? []).find(
      a => String(a.helper_id) === helperId && a.status === 'active',
    );
    if (!activeAcceptance) {
      throw new NotFoundException('Thợ này chưa nhận đơn hoặc đã rút lượt nhận đơn');
    }

    const helperProfile = await this.helperModel
      .findOne({ user_id: helperOid })
      .populate('user_id', 'full_name status is_verified')
      .exec();
    if (!helperProfile) throw new NotFoundException('Không tìm thấy thông tin thợ');
    const helperUser = helperProfile.user_id as any;
    if (helperUser?.status === UserStatus.SUSPENDED || helperUser?.status === UserStatus.INACTIVE) {
      throw new BadRequestException('Tài khoản thợ đang bị tạm khoá hoặc ngừng hoạt động');
    }
    if (helperProfile.status === HelperStatus.BUSY) {
      throw new BadRequestException('Thợ đang bận thực hiện đơn công việc khác');
    }
    if (helperProfile.status === HelperStatus.OFFLINE) {
      throw new BadRequestException('Thợ hiện đang ngoại tuyến');
    }
    if (helperProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new BadRequestException('Thợ này chưa được xác minh e-KYC, không thể chọn');
    }

    await this.checkHelperScheduleConflict(
      helperId,
      job.preferred_date,
      job.preferred_time_start,
      jobId,
      job.preferred_time_end,
      job.estimated_duration,
    );

    if (
      (job.helper_id && String((job.helper_id as any)?._id ?? job.helper_id) === helperId) ||
      (job.team ?? []).some(m => String(m.helper_id) === helperId && m.status === 'accepted')
    ) {
      throw new ConflictException('Thợ này đã được chọn cho đơn hàng này');
    }

    const { top3 } = await this.computeTop3Candidates(job);
    const chosenCandidate = top3.find(c => c.helper_id === helperId);
    if (!chosenCandidate) {
      throw new ConflictException(
        'Danh sách Top 3 thợ vừa được cập nhật, vui lòng tải lại danh sách để chọn thợ phù hợp',
      );
    }

    const calc = chosenCandidate.price_breakdown;

    const acceptanceClaimed = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
          acceptances: { $elemMatch: { helper_id: helperOid, status: 'active' } },
        },
        {
          $set: { 'acceptances.$.status': 'selected' },
        },
        { new: true },
      )
      .exec();
    if (!acceptanceClaimed) {
      throw new ConflictException('Lượt nhận đơn này không còn khả dụng hoặc đã được chọn');
    }

    const helpersNeeded = Math.max(1, job.helpers_needed ?? 1);
    if (helpersNeeded > 1) {
      return this.selectGroupHelper(job, helperOid, calc, customerId, dto, helpersNeeded);
    }

    const claimed = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
          helper_id: null,
        },
        {
          $set: {
            helper_id: helperOid,
            status: JobStatus.CONFIRMED,
            labor_cost: calc.labor_cost,
            km_surcharge: calc.km_surcharge,
            distance_km: calc.distance_km ?? undefined,
            distance_estimated: calc.distance_estimated,
            total_price: calc.total_price,
            platform_fee: calc.platform_fee,
            helper_receives: calc.helper_receives,
            pricing_tier: calc.tier,
            tier_multiplier: calc.tier_multiplier,
          },
        },
        { new: true },
      )
      .exec();

    if (!claimed) {
      await this.jobModel
        .updateOne(
          { _id: job._id, 'acceptances.helper_id': helperOid },
          { $set: { 'acceptances.$.status': 'active' } },
        )
        .exec()
        .catch(() => undefined);
      throw new ConflictException('Đơn hàng đã có thợ khác được chọn');
    }

    const resolvedScheduledAt = this.resolveContractScheduledAt(job, dto.scheduled_at);
    let contract: ContractDocument;
    try {
      contract = await this.contractModel.create({
        job_id: new Types.ObjectId(jobId),
        customer_id: new Types.ObjectId(customerId),
        helper_id: helperOid,
        labor_cost: calc.labor_cost,
        materials_cost: 0,
        total_price: calc.total_price,
        platform_fee: calc.platform_fee,
        helper_receives: calc.helper_receives,
        warranty_days: 30,
        scheduled_at: resolvedScheduledAt,
        signed_by_customer_at: new Date(),
      });
    } catch (contractErr) {
      await this.jobModel
        .updateOne(
          { _id: job._id },
          {
            $set: {
              helper_id: null,
              status: job.status,
              total_price: null,
              labor_cost: null,
              km_surcharge: null,
              platform_fee: null,
              helper_receives: null,
            },
          },
        )
        .exec()
        .catch(() => undefined);
      await this.jobModel
        .updateOne(
          { _id: job._id, 'acceptances.helper_id': helperOid },
          { $set: { 'acceptances.$.status': 'active' } },
        )
        .exec()
        .catch(() => undefined);
      throw contractErr;
    }

    const unchosenHelperIds = await this.expireOtherActiveAcceptancesAndNotify(
      job._id,
      job.title,
      jobId,
    );

    this.addEvent(
      claimed,
      JobStatus.CONFIRMED,
      customerId,
      'customer',
      `Đã chọn thợ ${chosenCandidate.tier_label} (${calc.total_price.toLocaleString('vi-VN')}₫)`,
    );
    await claimed.save();

    await this.helperModel
      .updateOne({ user_id: helperOid }, { $inc: { accepted_quotes: 1 } })
      .exec();
    await this.chatService.getOrCreateConversation(jobId, [customerId, helperId]);

    this.gateway.emitToUser(helperId, SOCKET_EVENTS.JOB_HELPER_SELECTED, {
      job_id: jobId,
      contract_id: String(contract._id),
      total_price: calc.total_price,
    });
    this.emitJobStatusChange(claimed);
    await this.notificationsService.notifyQuoteAccepted(helperId, claimed.title, jobId);
    for (const hId of unchosenHelperIds) {
      this.gateway.emitToUser(hId, SOCKET_EVENTS.QUOTE_REJECTED, {
        job_id: jobId,
        reason: 'Khách hàng đã chọn thợ khác',
      });
    }
    await this.invalidateMatchingCache(jobId);

    return { job: claimed, contract };
  }

  private async expireOtherActiveAcceptancesAndNotify(
    jobOid: Types.ObjectId,
    jobTitle: string,
    jobId: string,
  ): Promise<string[]> {
    const fresh = await this.jobModel.findById(jobOid).exec();
    if (!fresh || !Array.isArray(fresh.acceptances)) return [];
    const activeIds: string[] = [];
    for (const acc of fresh.acceptances) {
      if (acc.status === 'active') {
        activeIds.push(String(acc.helper_id));
        acc.status = 'expired';
      }
    }
    if (activeIds.length > 0) {
      fresh.total_quotes_count = 0;
      await fresh.save();
      for (const hId of activeIds) {
        await this.notificationsService
          .create({
            userId: hId,
            type: NOTIFICATION_TYPES.SYSTEM,
            title: 'Khách hàng đã chọn thợ khác',
            body: `Đơn "${jobTitle}" đã chọn xong thợ phù hợp. Cảm ơn bạn đã nhận đơn!`,
            payload: { job_id: jobId },
          })
          .catch(() => undefined);
      }
    }
    return activeIds;
  }

  private async selectGroupHelper(
    job: JobDocument,
    helperOid: Types.ObjectId,
    calc: PriceBreakdownResult,
    customerId: string,
    dto: SelectHelperDto,
    helpersNeeded: number,
  ): Promise<{ job: JobDocument; contract: ContractDocument | null }> {
    const jobId = String(job._id);
    const helperId = String(helperOid);
    const isFirstPick = !job.helper_id;

    if (isFirstPick) {
      const claimed = await this.jobModel
        .findOneAndUpdate(
          {
            _id: job._id,
            status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
            helper_id: null,
          },
          {
            $set: {
              helper_id: helperOid,
              status: JobStatus.RECEIVING_QUOTES,
              labor_cost: calc.labor_cost,
              km_surcharge: calc.km_surcharge,
              distance_km: calc.distance_km ?? undefined,
              distance_estimated: calc.distance_estimated,
              total_price: calc.total_price,
              platform_fee: calc.platform_fee,
              helper_receives: calc.helper_receives,
              pricing_tier: calc.tier,
              tier_multiplier: calc.tier_multiplier,
            },
          },
          { new: true },
        )
        .exec();

      if (!claimed) {
        await this.jobModel
          .updateOne(
            { _id: job._id, 'acceptances.helper_id': helperOid },
            { $set: { 'acceptances.$.status': 'active' } },
          )
          .exec()
          .catch(() => undefined);
        throw new ConflictException('Đơn đã chọn thợ bởi thao tác khác');
      }

      this.addEvent(
        claimed,
        JobStatus.RECEIVING_QUOTES,
        customerId,
        'customer',
        `Đã chọn thợ 1/${helpersNeeded} cho đơn nhóm (${calc.total_price.toLocaleString('vi-VN')}₫)`,
      );
      await claimed.save();
      await this.helperModel
        .updateOne({ user_id: helperOid }, { $inc: { accepted_quotes: 1 } })
        .exec();
      await this.chatService.getOrCreateConversation(jobId, [customerId, helperId]);
      this.gateway.emitToUser(helperId, SOCKET_EVENTS.JOB_HELPER_SELECTED, {
        job_id: jobId,
        total_price: calc.total_price,
      });
      this.emitJobStatusChange(claimed);
      await this.notificationsService.notifyQuoteAccepted(helperId, claimed.title, jobId);
      return { job: claimed, contract: null };
    }

    const acceptedMembersBefore = (job.team ?? []).filter(m => m.status === 'accepted').length;
    const newTotalCount = 1 + acceptedMembersBefore + 1;
    if (1 + acceptedMembersBefore >= helpersNeeded) {
      await this.jobModel
        .updateOne(
          { _id: job._id, 'acceptances.helper_id': helperOid },
          { $set: { 'acceptances.$.status': 'active' } },
        )
        .exec()
        .catch(() => undefined);
      throw new ConflictException(`Đơn đã chọn đủ ${helpersNeeded} thợ`);
    }

    const prevAcceptedTeam = (job.team ?? []).filter(m => m.status === 'accepted');
    const prevTeamTotal = prevAcceptedTeam.reduce(
      (s, m) => s + ((m as any).total_price ?? 0),
      0,
    );
    const leadTotal = Math.max(0, (job.total_price ?? 0) - prevTeamTotal);
    const runningTotal = leadTotal + prevTeamTotal + calc.total_price;

    const isFinalSelection = newTotalCount >= helpersNeeded;
    const memberEntry = {
      helper_id: helperOid,
      role: 'member' as const,
      status: 'accepted' as const,
      split_percent: 0,
      fixed_payout: calc.helper_receives,
      labor_cost: calc.labor_cost,
      km_surcharge: calc.km_surcharge,
      platform_fee: calc.platform_fee,
      total_price: calc.total_price,
      invited_at: new Date(),
      responded_at: new Date(),
    };

    const claimed = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
          helper_id: { $ne: null },
          'team.helper_id': { $ne: helperOid },
          $expr: {
            $lt: [
              {
                $add: [
                  1,
                  {
                    $size: {
                      $filter: {
                        input: { $ifNull: ['$team', []] },
                        cond: { $eq: ['$$this.status', 'accepted'] },
                      },
                    },
                  },
                ],
              },
              helpersNeeded,
            ],
          },
        },
        {
          $push: { team: memberEntry },
          $set: {
            status: isFinalSelection ? JobStatus.CONFIRMED : JobStatus.RECEIVING_QUOTES,
            total_price: runningTotal,
          },
        },
        { new: true },
      )
      .exec();

    if (!claimed) {
      await this.jobModel
        .updateOne(
          { _id: job._id, 'acceptances.helper_id': helperOid },
          { $set: { 'acceptances.$.status': 'active' } },
        )
        .exec()
        .catch(() => undefined);
      throw new ConflictException('Đơn đã chọn đủ số thợ hoặc thợ này đã có trong nhóm');
    }

    if (!isFinalSelection) {
      this.addEvent(
        claimed,
        JobStatus.RECEIVING_QUOTES,
        customerId,
        'customer',
        `Đã chọn thợ ${newTotalCount}/${helpersNeeded} cho đơn nhóm`,
      );
      await claimed.save();
      await this.helperModel
        .updateOne({ user_id: helperOid }, { $inc: { accepted_quotes: 1 } })
        .exec();
      await this.chatService.addParticipantByJob(jobId, helperId).catch(() => undefined);
      this.gateway.emitToUser(helperId, SOCKET_EVENTS.JOB_HELPER_SELECTED, {
        job_id: jobId,
        total_price: calc.total_price,
      });
      this.emitTeamUpdate(claimed);
      this.emitJobStatusChange(claimed);
      await this.notificationsService.notifyQuoteAccepted(helperId, claimed.title, jobId);
      return { job: claimed, contract: null };
    }

    const leadLabor = job.labor_cost ?? 0;
    const leadKm = job.km_surcharge ?? 0;
    const leadFee = job.platform_fee ?? 0;
    const leadReceives = job.helper_receives ?? 0;

    const acceptedTeam = (claimed.team ?? []).filter(m => m.status === 'accepted');
    const sumLabor = leadLabor + acceptedTeam.reduce((s, m) => s + ((m as any).labor_cost ?? 0), 0);
    const sumKm = leadKm + acceptedTeam.reduce((s, m) => s + ((m as any).km_surcharge ?? 0), 0);
    const sumTotal =
      leadTotal + acceptedTeam.reduce((s, m) => s + ((m as any).total_price ?? 0), 0);
    const sumFee = leadFee + acceptedTeam.reduce((s, m) => s + ((m as any).platform_fee ?? 0), 0);
    const sumReceives =
      leadReceives + acceptedTeam.reduce((s, m) => s + ((m as any).fixed_payout ?? 0), 0);

    if (sumReceives > 0 && Array.isArray(claimed.team)) {
      for (const m of claimed.team) {
        if (m.status === 'accepted' && typeof m.fixed_payout === 'number' && m.fixed_payout > 0) {
          m.split_percent = Math.round((m.fixed_payout / sumReceives) * 100);
        }
      }
    }

    claimed.labor_cost = sumLabor;
    claimed.km_surcharge = sumKm;
    claimed.total_price = sumTotal;
    claimed.platform_fee = sumFee;
    claimed.helper_receives = sumReceives;

    const resolvedScheduledAt = this.resolveContractScheduledAt(job, dto.scheduled_at);
    let contract: ContractDocument;
    try {
      contract = await this.contractModel.create({
        job_id: new Types.ObjectId(jobId),
        customer_id: new Types.ObjectId(customerId),
        helper_id: (claimed.helper_id as any)?._id ?? claimed.helper_id!,
        labor_cost: sumLabor,
        materials_cost: 0,
        total_price: sumTotal,
        platform_fee: sumFee,
        helper_receives: sumReceives,
        warranty_days: 30,
        scheduled_at: resolvedScheduledAt,
        signed_by_customer_at: new Date(),
      });
    } catch (contractErr) {
      await this.jobModel
        .updateOne(
          { _id: job._id },
          {
            $pull: { team: { helper_id: helperOid } },
            $set: { status: job.status, total_price: leadTotal + prevTeamTotal },
          },
        )
        .exec()
        .catch(() => undefined);
      await this.jobModel
        .updateOne(
          { _id: job._id, 'acceptances.helper_id': helperOid },
          { $set: { 'acceptances.$.status': 'active' } },
        )
        .exec()
        .catch(() => undefined);
      throw contractErr;
    }

    await this.expireOtherActiveAcceptancesAndNotify(job._id, claimed.title, jobId);
    this.addEvent(
      claimed,
      JobStatus.CONFIRMED,
      customerId,
      'customer',
      `Đã chọn đủ ${helpersNeeded}/${helpersNeeded} thợ cho đơn nhóm (${sumTotal.toLocaleString('vi-VN')}₫)`,
    );
    await claimed.save();
    await this.helperModel
      .updateOne({ user_id: helperOid }, { $inc: { accepted_quotes: 1 } })
      .exec();
    await this.chatService.addParticipantByJob(jobId, helperId).catch(() => undefined);
    this.gateway.emitToUser(helperId, SOCKET_EVENTS.JOB_HELPER_SELECTED, {
      job_id: jobId,
      contract_id: String(contract._id),
      total_price: sumTotal,
    });
    this.emitTeamUpdate(claimed);
    this.emitJobStatusChange(claimed);
    await this.notificationsService.notifyQuoteAccepted(helperId, claimed.title, jobId);
    await this.invalidateMatchingCache(jobId);

    return { job: claimed, contract };
  }

  // ─── Helper: Nhận việc trực tiếp với giá cam kết (Feature 7) ──────────────
  // Dành cho đơn is_fixed_price: bỏ qua vòng báo giá, thợ đầu tiên bấm nhận
  // (thắng claim nguyên tử helper_id: null) sẽ chốt hợp đồng với giá snapshot.
  // Công thức phí sàn / thợ thực nhận tính đúng như submitQuote tính từ total_price.
  // Feature 9: endpoint này cũng nhận đơn bảo hành (is_warranty) — hợp đồng 0₫.

  async acceptFixedPrice(
    helperId: string,
    jobId: string,
  ): Promise<{ job: JobDocument; contract: ContractDocument }> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');

    // P1-8: Kiểm tra đầy đủ điều kiện nhận việc như submitQuote
    const helperProfile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .populate('user_id', 'full_name status is_verified')
      .exec();
    if (!helperProfile || helperProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new ForbiddenException(
        'Tài khoản của bạn chưa hoàn tất xác thực danh tính (e-KYC). Vui lòng xác thực KYC để nhận việc.',
      );
    }
    const helperUser = helperProfile.user_id as any;
    if (helperUser?.is_verified === false) {
      throw new BadRequestException(
        'Tài khoản thợ chưa được xác minh qua email. Vui lòng xác minh email trước khi nhận việc.',
      );
    }
    if (helperUser?.status === UserStatus.SUSPENDED || helperUser?.status === UserStatus.INACTIVE) {
      throw new ForbiddenException('Tài khoản của bạn đang bị tạm khoá hoặc ngừng hoạt động');
    }
    if (helperProfile.status === HelperStatus.BUSY) {
      throw new BadRequestException(
        'Bạn đang bận làm việc cho đơn khác, không thể nhận việc lúc này',
      );
    }
    if (helperProfile.status === HelperStatus.OFFLINE) {
      throw new BadRequestException(
        'Bạn đang ở trạng thái Ngoại tuyến, vui lòng bật Nhận việc để nhận đơn',
      );
    }

    if (job.expires_at && new Date() > new Date(job.expires_at)) {
      throw new BadRequestException('Đơn hàng đã hết hạn nhận việc');
    }

    // R7 item 2: như submitQuote — quá giờ hẹn + chưa có thợ thì không nhận
    // việc trực tiếp (đơn giá cam kết / bảo hành cũng vậy).
    if (isPastStartUnassigned(job)) {
      throw new BadRequestException(
        'Đã quá giờ hẹn, đơn này không còn nhận thợ. Khách hàng cần cập nhật lại thời gian trước.',
      );
    }

    // Feature 9: cùng endpoint này nhận cả đơn bảo hành (is_warranty, giá 0₫)
    const isWarrantyJob = !!job.is_warranty;
    if (!job.is_fixed_price && !isWarrantyJob) {
      throw new BadRequestException(
        'Đơn này không phải đơn giá cam kết — vui lòng gửi báo giá như thông thường',
      );
    }
    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException('Đơn không còn ở trạng thái chờ thợ nhận việc');
    }
    if (job.customer_id.toString() === helperId) {
      throw new BadRequestException('Bạn không thể tự nhận đơn của chính mình');
    }
    // Đơn đang gửi riêng: chỉ thợ được ưu tiên mới nhận trực tiếp trong thời gian chờ
    if (this.isPrivateOfferActive(job) && String(job.private_offer_helper_id) !== helperId) {
      throw new BadRequestException(
        'Đơn này đang được ưu tiên cho một thợ khác. Vui lòng quay lại sau khi đơn mở công khai.',
      );
    }

    // Kiểm tra trùng lịch hẹn của thợ (có tính duration)
    await this.checkHelperScheduleConflict(
      helperId,
      job.preferred_date,
      job.preferred_time_start,
      jobId,
      job.preferred_time_end,
      job.estimated_duration,
    );

    // Claim nguyên tử: chỉ thợ đầu tiên (khi helper_id vẫn null) mới nhận được đơn
    const claimed = await this.jobModel
      .findOneAndUpdate(
        { _id: job._id, status: job.status, helper_id: null },
        { $set: { helper_id: new Types.ObjectId(helperId) } },
        { new: true },
      )
      .exec();
    if (!claimed) throw new ConflictException('Đơn giá cam kết này đã có thợ khác nhận');

    // Phí sàn + thợ thực nhận: đúng công thức của submitQuote trên total_price.
    // Đơn bảo hành: total = 0 → mọi khoản tiền đều 0 (miễn phí cho khách).
    const totalPrice = isWarrantyJob ? 0 : job.fixed_price;
    const service = await this.serviceModel
      .findById(job.service_id)
      .select('platform_fee_percent')
      .lean()
      .exec();
    const platformFeeRate =
      typeof service?.platform_fee_percent === 'number'
        ? service.platform_fee_percent / 100
        : PLATFORM_FEE_BY_SERVICE.default;
    const platformFee = Math.round(totalPrice * platformFeeRate);
    const helperReceives = totalPrice - platformFee;

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    // P2-4: scheduled_at phải là giờ làm thật của đơn, tính từ preferred_date + preferred_time_start (+07:00)
    const jobDateStr = toVnDateString(job.preferred_date);
    const jobTimeStr = (job.preferred_time_start ?? '').trim();
    let resolvedScheduledAt: Date = tomorrow;
    if (/^\d{4}-\d{2}-\d{2}$/.test(jobDateStr)) {
      const [jh, jm] = /^\d{1,2}:\d{2}$/.test(jobTimeStr)
        ? jobTimeStr.split(':').map(Number)
        : [9, 0];
      const parsed = new Date(
        `${jobDateStr}T${String(jh).padStart(2, '0')}:${String(jm).padStart(2, '0')}:00+07:00`,
      );
      if (!Number.isNaN(parsed.getTime())) resolvedScheduledAt = parsed;
    }

    let contract: ContractDocument;
    try {
      contract = await this.contractModel.create({
        job_id: new Types.ObjectId(jobId),
        customer_id: job.customer_id,
        helper_id: new Types.ObjectId(helperId),
        labor_cost: totalPrice,
        materials_cost: 0,
        total_price: totalPrice,
        platform_fee: platformFee,
        helper_receives: helperReceives,
        // Mặc định bảo hành của luồng chốt đơn trực tiếp (như đơn SOS): 30 ngày.
        // Riêng đơn bảo hành tự nó không sinh thêm kỳ bảo hành mới (0 ngày).
        warranty_days: isWarrantyJob ? 0 : 30,
        scheduled_at: resolvedScheduledAt,
        signed_by_customer_at: new Date(),
      });
    } catch (contractErr) {
      // P1-22: Rollback helper_id nếu tạo hợp đồng thất bại
      await this.jobModel
        .updateOne({ _id: job._id }, { $set: { helper_id: null, status: job.status } })
        .exec()
        .catch(() => undefined);
      throw contractErr;
    }

    this.addEvent(
      job,
      JobStatus.CONFIRMED,
      helperId,
      'helper',
      isWarrantyJob
        ? 'Thợ nhận việc bảo hành (miễn phí)'
        : `Thợ nhận việc trực tiếp với giá cam kết ${totalPrice.toLocaleString('vi-VN')}₫`,
    );
    job.helper_id = new Types.ObjectId(helperId);
    await job.save();

    await this.helperModel
      .updateOne({ user_id: new Types.ObjectId(helperId) }, { $inc: { accepted_quotes: 1 } })
      .exec();

    await this.chatService.getOrCreateConversation(jobId, [String(job.customer_id), helperId]);

    this.emitJobStatusChange(job);

    await this.notificationsService
      .create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.JOB_CONFIRMED,
        title: isWarrantyJob
          ? '🛡 Thợ đã nhận việc bảo hành!'
          : '✅ Đã có thợ nhận việc giá cam kết!',
        body: isWarrantyJob
          ? `Thợ đã nhận đơn bảo hành "${job.title}" (miễn phí) và sẽ liên hệ với bạn sớm.`
          : `Đơn "${job.title}" đã có thợ nhận với giá cam kết ${totalPrice.toLocaleString('vi-VN')}₫.`,
        payload: {
          job_id: jobId,
          contract_id: String(contract._id),
          is_fixed_price: true,
          is_warranty: isWarrantyJob,
          is_sos: false,
          job_title: job.title,
          total_price: totalPrice,
        },
      })
      .catch(() => undefined);

    return { job, contract };
  }

  // ─── Helper: Propose Contract Amendment (Phụ lục phát sinh vật tư/chi phí) ─

  async proposeContractAmendment(
    helperId: string,
    jobId: string,
    dto: ProposeAmendmentDto,
  ): Promise<ContractDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id?.toString() !== helperId) {
      throw new ForbiddenException('Chỉ thợ phụ trách đơn mới có quyền đề xuất phát sinh chi phí');
    }
    if (
      ![
        JobStatus.CONFIRMED,
        JobStatus.HELPER_ON_THE_WAY,
        JobStatus.HELPER_ARRIVED,
        JobStatus.IN_PROGRESS,
      ].includes(job.status)
    ) {
      throw new BadRequestException(
        'Chỉ có thể đề xuất phát sinh vật tư/chi phí khi đã nhận đơn, đang di chuyển, đã đến nơi hoặc đang làm việc',
      );
    }

    const addLabor = Math.max(0, Number(dto.additional_labor_cost ?? 0));
    const addMat = Math.max(0, Number(dto.additional_materials_cost ?? 0));
    if (addLabor + addMat <= 0) {
      throw new BadRequestException('Tổng chi phí phát sinh phải lớn hơn 0₫');
    }

    const contract = await this.contractModel.findOne({ job_id: new Types.ObjectId(jobId) }).exec();
    if (!contract) throw new NotFoundException('Hợp đồng không tồn tại');

    contract.amendments.push({
      proposed_by: new Types.ObjectId(helperId),
      proposed_role: 'helper',
      additional_labor_cost: addLabor,
      additional_materials_cost: addMat,
      reason: dto.reason.trim(),
      photos: dto.photos ?? [],
      status: 'pending',
      created_at: new Date(),
    });
    await contract.save();

    const latestAmendment = contract.amendments[contract.amendments.length - 1];
    const payload = {
      job_id: jobId,
      contract_id: String(contract._id),
      amendment: latestAmendment,
    };
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.CONTRACT_AMENDED, payload);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.CONTRACT_AMENDED, payload);

    await this.notificationsService
      .create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.COST_PROPOSAL,
        title: '📋 Đề xuất phát sinh vật tư / chi phí',
        body: `Thợ đề xuất bổ sung +${(addLabor + addMat).toLocaleString('vi-VN')}₫ cho "${job.title}". Lý do: ${dto.reason}`,
        payload: { job_id: jobId },
      })
      .catch(() => undefined);

    return contract;
  }

  // ─── Customer: Respond to Contract Amendment (Đồng ý / Từ chối) ────────────

  async respondContractAmendment(
    customerId: string,
    jobId: string,
    amendmentId: string,
    dto: RespondAmendmentDto,
  ): Promise<ContractDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.customer_id.toString() !== customerId) {
      throw new ForbiddenException('Chỉ chủ đơn hàng mới có quyền duyệt phụ lục hợp đồng');
    }

    // A50: Chỉ đơn đang hoạt động mới phản hồi sửa đổi hợp đồng được
    if (
      ![
        JobStatus.CONFIRMED,
        JobStatus.HELPER_ON_THE_WAY,
        JobStatus.HELPER_ARRIVED,
        JobStatus.IN_PROGRESS,
      ].includes(job.status)
    ) {
      throw new BadRequestException(
        'Chỉ có thể phản hồi sửa đổi hợp đồng khi công việc đang hoạt động',
      );
    }

    const contract = await this.contractModel.findOne({ job_id: new Types.ObjectId(jobId) }).exec();
    if (!contract) throw new NotFoundException('Hợp đồng không tồn tại');

    const amendment = contract.amendments.find(a => String(a._id) === amendmentId);
    if (!amendment) throw new NotFoundException('Không tìm thấy yêu cầu thay đổi hợp đồng');
    if (amendment.status !== 'pending') {
      throw new BadRequestException('Yêu cầu này đã được xử lý trước đó');
    }

    amendment.status = dto.action === 'accept' ? 'accepted' : 'rejected';
    amendment.responded_at = new Date();
    if (dto.action === 'reject' && dto.reason) {
      (amendment as any).rejection_reason = dto.reason;
    }

    if (dto.action === 'accept') {
      const extraLabor = amendment.additional_labor_cost || 0;
      const extraMaterials = amendment.additional_materials_cost || 0;
      const extraTotal = extraLabor + extraMaterials;

      contract.labor_cost += extraLabor;
      contract.materials_cost += extraMaterials;
      contract.total_price += extraTotal;
      const service = job.service_id
        ? await this.serviceModel
            .findById(job.service_id)
            .select('platform_fee_percent')
            .lean()
            .exec()
        : null;
      const platformFeeRate =
        typeof service?.platform_fee_percent === 'number'
          ? service.platform_fee_percent / 100
          : PLATFORM_FEE_BY_SERVICE.default;
      contract.platform_fee = Math.round(contract.total_price * platformFeeRate);
      contract.helper_receives = contract.total_price - contract.platform_fee;

      // P0-3: Nếu đơn đã thanh toán (PAID) mà phụ lục làm tăng giá (extraTotal > 0),
      // đưa payment_status về UNPAID để khách phải thanh toán phần chênh lệch trước khi giải ngân
      if (job.payment_status === PaymentStatus.PAID && extraTotal > 0) {
        job.payment_status = PaymentStatus.UNPAID;
      }

      this.addEvent(
        job,
        job.status,
        customerId,
        'customer',
        `Đồng ý phụ lục phát sinh +${extraTotal.toLocaleString('vi-VN')}₫ (${amendment.reason})${job.payment_status === PaymentStatus.UNPAID ? ' — Đơn chuyển sang chờ thanh toán bổ sung' : ''}`,
      );
      await job.save();
    } else {
      this.addEvent(
        job,
        job.status,
        customerId,
        'customer',
        `Từ chối phụ lục phát sinh (${amendment.reason})${dto.reason ? `: ${dto.reason}` : ''}`,
      );
      await job.save();
    }

    await contract.save();

    const payload = {
      job_id: jobId,
      contract_id: String(contract._id),
      amendment_id: amendmentId,
      status: amendment.status,
      total_price: contract.total_price,
    };
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.CONTRACT_AMENDMENT_ACCEPTED, payload);
    if (job.helper_id) {
      this.gateway.emitToUser(
        String(job.helper_id),
        SOCKET_EVENTS.CONTRACT_AMENDMENT_ACCEPTED,
        payload,
      );
      await this.notificationsService
        .create({
          userId: String(job.helper_id),
          type: NOTIFICATION_TYPES.COST_PROPOSAL_RESPONSE,
          title:
            dto.action === 'accept'
              ? '✅ Khách đã duyệt chi phí phát sinh'
              : '❌ Khách từ chối chi phí phát sinh',
          body:
            dto.action === 'accept'
              ? `Tổng giá trị hợp đồng mới: ${contract.total_price.toLocaleString('vi-VN')}₫`
              : dto.reason
                ? `Khách hàng đã từ chối khoản phát sinh (${amendment.reason}). Lý do: ${dto.reason}`
                : `Khách hàng không đồng ý khoản phát sinh (${amendment.reason}).`,
          payload: { job_id: jobId },
        })
        .catch(() => undefined);
    }

    return contract;
  }

  // ─── Helper: Start navigation ─────────────────────────────────────────────

  async helperOnTheWay(helperId: string, jobId: string): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id?.toString() !== helperId) throw new ForbiddenException();
    this.validateTransition(job.status, JobStatus.HELPER_ON_THE_WAY);
    if (!job.is_flexible_time && !job.is_sos) {
      const start = jobScheduledStart(job as any);
      if (start && start.getTime() - Date.now() > 60 * 60 * 1000) {
        throw new BadRequestException(
          'Chưa tới giờ làm, bạn có thể bắt đầu di chuyển trước giờ hẹn 60 phút',
        );
      }
    }
    this.addEvent(job, JobStatus.HELPER_ON_THE_WAY, helperId, 'helper');
    await job.save();
    await this.setHelperBusy(helperId, true);

    this.emitJobStatusChange(job);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.HELPER_ON_THE_WAY, {
      job_id: jobId,
      helper_id: helperId,
    });

    await this.notificationsService.create({
      userId: String(job.customer_id),
      type: NOTIFICATION_TYPES.HELPER_ON_THE_WAY,
      title: 'Người giúp việc đang trên đường',
      body: 'Người giúp việc đang di chuyển đến nơi của bạn.',
      payload: { job_id: jobId },
    });

    return job;
  }

  // ─── Helper: Arrived ──────────────────────────────────────────────────────

  async helperArrived(helperId: string, jobId: string): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id?.toString() !== helperId) throw new ForbiddenException();
    this.validateTransition(job.status, JobStatus.HELPER_ARRIVED);
    this.addEvent(job, JobStatus.HELPER_ARRIVED, helperId, 'helper');
    await job.save();

    this.emitJobStatusChange(job);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.HELPER_ARRIVED, {
      job_id: jobId,
      helper_id: helperId,
    });

    await this.notificationsService.create({
      userId: String(job.customer_id),
      type: NOTIFICATION_TYPES.HELPER_ARRIVED,
      title: 'Người giúp việc đã đến',
      body: 'Người giúp việc đã có mặt tại địa điểm của bạn.',
      payload: { job_id: jobId },
    });

    return job;
  }

  // ─── Helper: Start job ────────────────────────────────────────────────────

  async startJob(helperId: string, jobId: string): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id?.toString() !== helperId) throw new ForbiddenException();
    this.validateTransition(job.status, JobStatus.IN_PROGRESS);
    this.addEvent(job, JobStatus.IN_PROGRESS, helperId, 'helper', 'Bắt đầu làm việc');
    await job.save();

    this.emitJobStatusChange(job);
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_STARTED, {
      job_id: jobId,
      started_at: new Date().toISOString(),
    });

    // A75: Thông báo cho khách và thợ khi bắt đầu làm
    await Promise.allSettled([
      this.notificationsService.create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
        title: 'Thợ đã bắt đầu làm việc',
        body: `Thợ đã bắt đầu thực hiện công việc "${job.title}".`,
        payload: { job_id: jobId, status: JobStatus.IN_PROGRESS },
      }),
      this.notificationsService.create({
        userId: helperId,
        type: NOTIFICATION_TYPES.JOB_STATUS_CHANGED,
        title: 'Bắt đầu làm việc thành công',
        body: `Bạn đã bắt đầu thực hiện công việc "${job.title}". Chúc bạn hoàn thành tốt!`,
        payload: { job_id: jobId, status: JobStatus.IN_PROGRESS },
      }),
    ]);

    return job;
  }

  // ─── Helper: Complete (upload evidence) ──────────────────────────────────

  async completeByHelper(
    helperId: string,
    jobId: string,
    dto: CompleteJobDto,
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id?.toString() !== helperId) throw new ForbiddenException();
    // R3-B5a: đơn đã kẹt ở PENDING_REVIEW không có ảnh (thợ nộp hoàn thành
    // không kèm ảnh trước đây được app chấp nhận) — cho phép thợ bổ sung
    // bằng chứng mà KHÔNG đổi trạng thái. Không thêm PENDING_REVIEW →
    // PENDING_REVIEW vào JOB_STATUS_TRANSITIONS (không nới lỏng máy trạng
    // thái toàn cục); đây là nhánh cập nhật bằng chứng cùng-trạng-thái
    // tường minh trong completeByHelper.
    const isReupload = job.status === JobStatus.PENDING_REVIEW;
    if (!isReupload) {
      this.validateTransition(job.status, JobStatus.PENDING_REVIEW);
    }
    if (dto.completion_photos?.length) {
      job.completion_photos = dto.completion_photos;
    }
    if (dto.completion_videos?.length) {
      job.completion_videos = dto.completion_videos;
    }
    if (dto.completion_notes) {
      job.completion_notes = dto.completion_notes;
    }
    // B10 (R10): KHÔNG còn set helper_cash_confirmed ở đây. Nhánh cũ
    // (dto.cash_received) là dead code — không client nào gửi field này
    // (grep toàn repo: 0 sender) — và nó gộp "nộp ảnh hoàn thành" với
    // "xác nhận đã nhận tiền mặt", cho phép set cờ mà không cần thợ bấm
    // xác nhận. Xác nhận tiền mặt duy nhất qua confirmCashPayment.
    this.addEvent(
      job,
      JobStatus.PENDING_REVIEW,
      helperId,
      'helper',
      isReupload ? 'Bổ sung ảnh/video hoàn thành' : 'Upload ảnh/video hoàn thành',
    );
    await job.save();
    // Re-upload: thợ vẫn đang chờ nghiệm thu (PENDING_REVIEW nằm trong
    // ACTIVE_HELPER_JOB_STATUSES) nên không gọi setHelperBusy(false) lại.
    if (!isReupload) {
      await this.setHelperBusy(helperId, false);
    }

    this.emitJobStatusChange(job);
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_COMPLETION_UPLOADED, {
      job_id: jobId,
      completion_photos: dto.completion_photos ?? [],
      completion_videos: dto.completion_videos ?? [],
      completion_notes: dto.completion_notes,
    });

    // R7 (live 2026-11-14 08:47, E2E job): the 'Hoàn thành công việc'
    // acceptance notification arrived TWICE, identical. Root cause: this
    // notify ran on EVERY completeByHelper call, including re-uploads
    // (isReupload — R4 re-upload button, or the offline queue replaying a
    // completion whose first response was lost to a network error). A
    // re-upload is not a new completion — the customer was already told to
    // review at the first completion — so it must not notify again. One
    // completion → exactly one notification; the socket fan-out above still
    // fires on re-upload so the customer UI refreshes.
    if (!isReupload) {
      await this.notificationsService.notifyJobCompleted(String(job.customer_id), job.title, jobId);
    }

    return job;
  }

  // ─── Helper: Confirm Cash Payment ─────────────────────────────────────────

  async confirmCashPayment(helperId: string, jobId: string): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id?.toString() !== helperId) {
      throw new ForbiddenException('Chỉ thợ của đơn hàng mới có quyền xác nhận nhận tiền mặt');
    }
    // R11 (L2): chỉ xác nhận được ở PENDING_REVIEW (bước 7, chờ nghiệm thu)
    // — giống nút client (shouldShowCashConfirmButton). Xác nhận sớm ở trạng
    // thái khác sẽ nằm sẵn đó và tự thỏa gate P0-4/R10 ở bước nghiệm thu sau.
    // R12-2: đơn đang tranh chấp MỞ TỪ BƯỚC 7 cũng xác nhận được — tranh
    // chấp làm đơn rời PENDING_REVIEW nên nút biến mất, trong khi cả 3 hướng
    // phân xử đều cần cờ này (deadlock live 2026-11-16). Đơn tranh chấp mở
    // SAU khi đã nghiệm thu (events đã có mốc COMPLETED) thì KHÔNG: tiền đã
    // quyết toán ở bước nghiệm thu, xác nhận lúc này chỉ tạo cờ giả cho lần
    // phân xử sau.
    if (job.status !== JobStatus.PENDING_REVIEW && job.status !== JobStatus.DISPUTED) {
      throw new BadRequestException('Chỉ xác nhận nhận tiền mặt khi đơn đang chờ khách nghiệm thu');
    }
    if (
      job.status === JobStatus.DISPUTED &&
      (job.events ?? []).some((e: any) => e?.status === JobStatus.COMPLETED)
    ) {
      throw new BadRequestException(
        'Đơn đã nghiệm thu xong mới bị khiếu nại nên không cần xác nhận nhận tiền mặt nữa',
      );
    }
    // Review R11: chỉ xác nhận được khi đơn đang ở luồng tiền mặt.
    // R12-20: ở bước 7 chỉ chấp nhận tiền mặt ĐÃ GHI NHẬN (payment_method
    // 'cash') — nút cũ hiện cả cho đơn chưa chọn phương thức nên thợ thấy nút
    // trên cả đơn khách định trả VietQR/ví; phương thức chỉ được ghi nhận khi
    // khách bấm trả ở bước nghiệm thu, và lỗi cổng P0-4 ở lần nghiệm thu đầu
    // đã hướng dẫn khách yêu cầu thợ xác nhận rồi bấm lại. Trong lúc tranh
    // chấp thì khách KHÔNG thể ghi nhận phương thức (pay bị chặn ở DISPUTED)
    // nên vẫn giữ heuristic cũ (chưa chọn + chưa thanh toán = tiền mặt) để
    // không kẹt vĩnh viễn đơn tiền mặt bị khiếu nại trước khi nghiệm thu.
    // Đơn đã thu online (vietqr/wallet PAID) mà thợ bấm xác nhận trước rồi
    // khách đổi sang cash ở bước nghiệm thu sẽ lách gate P0-4 dù thợ chưa hề
    // cầm tiền mặt (hoa hồng bị trừ oan).
    const confirmMethod = (job.payment_method ?? '').trim().toLowerCase();
    const isCashFlow =
      job.status === JobStatus.DISPUTED
        ? confirmMethod === 'cash' || (!confirmMethod && job.payment_status !== PaymentStatus.PAID)
        : confirmMethod === 'cash';
    if (!isCashFlow) {
      throw new BadRequestException('Chỉ xác nhận nhận tiền mặt khi đơn thanh toán bằng tiền mặt');
    }
    job.helper_cash_confirmed = true;
    job.helper_cash_confirmed_at = new Date();
    this.addEvent(
      job,
      job.status,
      helperId,
      'helper',
      'Thợ xác nhận đã nhận đủ tiền mặt trực tiếp từ khách hàng',
    );
    await job.save();
    return job;
  }

  // ─── Customer: Approve completion (Escrow Release vs Cash Commission) ─────

  async approveCompletion(
    customerId: string,
    jobId: string,
    dto: ReviewJobDto,
  ): Promise<JobDocument> {
    const existing = await this.jobModel.findById(jobId).exec();
    if (!existing) throw new NotFoundException('Job không tồn tại');
    if (existing.customer_id.toString() !== customerId) throw new ForbiddenException();
    this.validateTransition(existing.status, JobStatus.COMPLETED);

    // B57: Nghiệm thu yêu cầu ít nhất 1 ảnh bằng chứng hoàn thành (thợ chụp
    // qua completeByHelper) — đơn hoàn thành không có ảnh thì không nghiệm thu.
    if (!existing.completion_photos || existing.completion_photos.length === 0) {
      throw new BadRequestException(
        'Chưa có ảnh bằng chứng hoàn thành. Vui lòng yêu cầu thợ chụp ảnh hoàn thành trước khi nghiệm thu.',
      );
    }

    // R11 (L1): phương thức nghiệm thu theo tiền THỰC THU. Đơn đã thu tiền
    // mặt (payment_method 'cash' + PAID) mà nghiệm thu với payment_method
    // 'vietqr' sẽ lách gate P0-4 rồi kẹt ở bước giải ngân với lỗi gây hiểu
    // lầm — ép về 'cash' để gate + nhánh tiền mặt luôn chạy. Đơn cash chưa
    // thu tiền (UNPAID) hoặc đơn bảo hành không bị ép.
    const cashCollected =
      !existing.is_warranty &&
      existing.payment_method === 'cash' &&
      existing.payment_status === PaymentStatus.PAID;
    const effectivePaymentMethod = cashCollected
      ? 'cash'
      : dto.payment_method || existing.payment_method || 'vietqr';

    // A56: Chặn đổi sang tiền mặt nếu đơn gốc đặt online và chưa thanh toán
    if (
      existing.payment_method &&
      existing.payment_method !== 'cash' &&
      dto.payment_method === 'cash' &&
      existing.payment_status !== PaymentStatus.PAID
    ) {
      throw new BadRequestException(
        'Không thể chuyển sang tiền mặt khi đơn hàng trực tuyến chưa được thanh toán',
      );
    }

    // P0-4: Nghiệm thu bằng tiền mặt bắt buộc thợ đã xác nhận nhận tiền mặt
    // B10 (R10): CHỈ helper_cash_confirmed mới mở gate. Giao dịch tiền mặt
    // do chính khách bấm trả (mockPayJob ghi metadata.cash_paid_in_hand)
    // KHÔNG được thay thế xác nhận của thợ — nếu không gate tự thỏa ngay
    // khi khách trả tiền, thợ không bao giờ cần bấm xác nhận.
    if (effectivePaymentMethod === 'cash' && !existing.is_warranty) {
      if (existing.helper_cash_confirmed !== true) {
        throw new BadRequestException(
          'Thợ chưa xác nhận đã nhận tiền mặt từ khách. Vui lòng yêu cầu thợ bấm xác nhận đã nhận tiền mặt trước khi nghiệm thu đơn tiền mặt.',
        );
      }
    }

    // A2: Nếu thanh toán online (không phải tiền mặt và không phải bảo hành), bắt buộc đơn phải PAID thật trước khi duyệt
    if (
      effectivePaymentMethod !== 'cash' &&
      !existing.is_warranty &&
      existing.payment_status !== PaymentStatus.PAID
    ) {
      throw new BadRequestException('Đơn hàng chưa được thanh toán trực tuyến thành công');
    }

    const contract = this.contractModel?.findOne
      ? await this.contractModel.findOne({ job_id: new Types.ObjectId(jobId) }).exec()
      : null;

    // P0-5: Cập nhật trạng thái COMPLETED TRƯỚC (atomic claim) để chống nghiệm thu trùng
    const job = await this.jobModel
      .findOneAndUpdate(
        { _id: existing._id, status: existing.status },
        {
          $set: {
            status: JobStatus.COMPLETED,
            payment_status: PaymentStatus.PAID,
            payment_method: effectivePaymentMethod,
            // B56: Ghi mốc hoàn thành để tính cửa sổ mở tranh chấp 72 giờ
            completed_at: new Date(),
            customer_rating: dto.rating,
            customer_review: dto.review,
          },
          $push: {
            events: {
              status: JobStatus.COMPLETED,
              note: `Nghiệm thu hoàn thành (${effectivePaymentMethod.toUpperCase()})`,
              actor_id: new Types.ObjectId(customerId),
              actor_role: 'customer',
              timestamp: new Date(),
            },
          },
        },
        { new: true },
      )
      .exec();

    if (!job) {
      throw new ConflictException('Công việc đã được nghiệm thu bởi thao tác khác');
    }

    let payoutCredited = false;
    let isCashCommission = false;
    let cashCommissionDeductedAmount = 0;
    let cashCommissionDebtAmount = 0;
    let payoutAmount = 0;
    try {
      if (job.helper_id && contract && contract.total_price > 0) {
        if (effectivePaymentMethod === 'cash') {
          // Đơn Tiền mặt: Thợ đã thu 100% tiền mặt trực tiếp từ khách -> Khấu trừ 15% phí sàn từ Ví thợ
          const commTx: any = await this.deductCashCommission(
            job,
            contract.platform_fee,
            contract.helper_receives,
          );
          // F5: set payoutCredited ở mọi nhánh kể cả tiền mặt
          payoutCredited = true;
          isCashCommission = true;
          cashCommissionDeductedAmount =
            typeof commTx?.amount === 'number' ? commTx.amount : contract.platform_fee;
          cashCommissionDebtAmount =
            typeof commTx?.metadata?.unpaid_fee === 'number' ? commTx.metadata.unpaid_fee : 0;
          payoutAmount = contract.platform_fee;
        } else if (contract.helper_receives > 0) {
          // P0-3: Chỉ giải ngân số tiền tương ứng với số tiền khách thực tế đã thanh toán (tránh giải ngân vượt số tiền đã thu)
          let maxPayable = contract.helper_receives;
          if (!job.is_warranty) {
            const totalPaidByCustomer =
              typeof this.paymentsService?.getTotalPaidForJob === 'function'
                ? await this.paymentsService.getTotalPaidForJob(String(job._id))
                : contract.total_price;
            const fee =
              contract.platform_fee ?? Math.max(0, contract.total_price - contract.helper_receives);
            maxPayable = Math.min(contract.helper_receives, Math.max(0, totalPaidByCustomer - fee));
          }
          payoutAmount = job.is_warranty ? contract.helper_receives : maxPayable;

          if (payoutAmount > 0) {
            if (job.is_warranty) {
              await this.creditJobPayout(job, payoutAmount);
              payoutCredited = true;
            } else {
              const verified =
                ((await this.paymentsService.hasVerifiedWalletPayment?.(jobId)) ?? false) ||
                ((await this.paymentsService.hasSimulatedOnlinePayment?.(jobId)) ?? false);
              if (!verified) {
                throw new BadRequestException(
                  'Đơn này chưa có khoản thanh toán trực tuyến đã xác minh. Vui lòng thanh toán trực tuyến hoặc nghiệm thu bằng tiền mặt nếu thợ đã nhận tiền mặt trực tiếp.',
                );
              }
              await this.creditJobPayout(job, payoutAmount);
              payoutCredited = true;
            }
          }
        }
      }
    } catch (payoutErr: any) {
      // F5: Rollback nếu giải ngân thất bại — log + báo lỗi rõ, không nuốt lặng
      try {
        await this.jobModel
          .updateOne(
            { _id: job._id },
            {
              $set: {
                status: existing.status,
                payment_status: existing.payment_status,
                payment_method: existing.payment_method,
                completed_at: existing.completed_at,
                customer_rating: existing.customer_rating,
                customer_review: existing.customer_review,
              },
              $pull: {
                events: { note: `Nghiệm thu hoàn thành (${effectivePaymentMethod.toUpperCase()})` },
              },
            },
          )
          .exec();
      } catch (rollbackStatusErr: any) {
        this.logger.error(
          `F5: Không thể khôi phục trạng thái đơn ${jobId} khi giải ngân thất bại: ${rollbackStatusErr?.message ?? rollbackStatusErr}`,
        );
      }

      if (payoutCredited && job.helper_id && payoutAmount > 0) {
        if (isCashCommission) {
          // R15 (API-M6): Rollback chỉ hoàn phần phí sàn THỰC TẾ đã trừ từ ví tiền mặt của thợ,
          // phần thiếu đã ghi nợ vào commission_debt thì giảm nợ tương ứng, không mint tiền mặt.
          const cashToRefund = cashCommissionDeductedAmount;
          if (cashToRefund > 0) {
            await this.paymentsService
              .creditWallet(String(job.helper_id), cashToRefund, {
                description: `Hoàn phí sàn đơn tiền mặt #${jobId.slice(-6)} do lỗi nghiệm thu`,
                reference: `ROLLBACK-COMMISSION-${jobId}`,
                type: 'refund',
                // R13-N1: hoàn tác phải trả nguyên vẹn cho thợ (khôi phục đúng
                // trạng thái trước lỗi), KHÔNG dùng để trừ nợ phí sàn khác.
                skipDebtRepayment: true,
              })
              .catch(rollbackErr => {
                this.logger.error(
                  `Failed to roll back cash commission for job ${jobId} after approval error: ${rollbackErr}`,
                );
              });
          }
          if (cashCommissionDebtAmount > 0) {
            await this.paymentsService
              .reverseCommissionDebt(String(job.helper_id), cashCommissionDebtAmount)
              .catch(() => undefined);
          }
        } else {
          await this.paymentsService
            .deductWallet(
              String(job.helper_id),
              payoutAmount,
              `Hoàn tác tiền công đơn ${jobId} do lỗi nghiệm thu`,
            )
            .catch(rollbackErr => {
              this.logger.error(
                `Failed to roll back payout for job ${jobId} after approval error: ${rollbackErr}`,
              );
            });
        }
      }
      throw payoutErr;
    }

    if (contract) {
      contract.status = ContractStatus.COMPLETED;
      contract.completed_at = new Date();
      await contract.save();
    }

    if (job.helper_id) {
      await this.helperModel
        .updateOne({ user_id: job.helper_id }, { $inc: { completed_jobs: 1 } })
        .exec();
      try {
        const helperDoc = await this.unwrapQuery(
          this.helperModel?.findOne?.({ user_id: job.helper_id }),
        );
        if (helperDoc) {
          const cancels = await countHelperSelfCancellations(this.jobModel, String(job.helper_id));
          const nextRate = computeCompletionRatePercent(helperDoc.completed_jobs ?? 0, cancels);
          await this.helperModel
            .updateOne({ user_id: job.helper_id }, { $set: { completion_rate: nextRate } })
            .exec();
        }
      } catch {
        // Bỏ qua nếu mock unit test không có helperModel.findOne
      }
      await this.setHelperBusy(job.helper_id, false);
    }

    this.emitJobStatusChange(job);
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_COMPLETED, {
      job_id: jobId,
      completed_at: new Date().toISOString(),
    });
    if (job.helper_id) {
      this.gateway.emitToUser(String(job.helper_id), SOCKET_EVENTS.JOB_COMPLETED, {
        job_id: jobId,
      });
    }

    if (job.helper_id) {
      await this.notificationsService.create({
        userId: String(job.helper_id),
        type: NOTIFICATION_TYPES.PAYMENT_SUCCESS,
        title:
          effectivePaymentMethod === 'cash'
            ? 'Hoàn tất đơn Tiền mặt!'
            : 'Tiền công đã cộng vào ví!',
        body:
          effectivePaymentMethod === 'cash'
            ? `Công việc "${job.title}" đã nghiệm thu. Phí nền tảng đã được đối soát.`
            : `Công việc "${job.title}" đã hoàn thành. Thu nhập đã được giải ngân vào ví của bạn.`,
        payload: {
          job_id: jobId,
          payment_method: effectivePaymentMethod,
          job_title: job.title,
        },
      });
    }

    // A81: Gửi thông báo nhắc đánh giá cho khách nếu chưa gửi
    if (!job.review_reminder_sent) {
      job.review_reminder_sent = true;
      await this.jobModel
        .updateOne({ _id: job._id }, { $set: { review_reminder_sent: true } })
        .exec();
      await this.notificationsService
        .create({
          userId: customerId,
          type: NOTIFICATION_TYPES.JOB_COMPLETED,
          title: 'Đánh giá dịch vụ',
          body: `Công việc "${job.title}" đã nghiệm thu thành công. Hãy chia sẻ đánh giá của bạn về thợ nhé!`,
          payload: { job_id: jobId },
        })
        .catch(() => undefined);
    }

    // ── Loyalty (Feature 12): cộng điểm tích lũy cho khách ─────────────────
    // Số tiền căn cứ = giá chốt − giảm voucher + phụ phí SOS. Lỗi loyalty
    // KHÔNG được làm hỏng nghiệm thu nên bọc try/catch + log warn (award
    // tự nó đã idempotent theo job).
    try {
      const loyaltyContract = await this.contractModel
        .findOne({ job_id: new Types.ObjectId(jobId) })
        .exec();
      if (loyaltyContract && loyaltyContract.total_price > 0) {
        // A36: Dùng computeNetPaidAmount để tránh cộng trùng sos_surcharge đã có trong total_price
        const paidAmount = computeNetPaidAmount(job, loyaltyContract.total_price);
        await this.loyaltyService.awardForJob(customerId, jobId, paidAmount);
      }
    } catch (err) {
      this.logger.warn(
        `Loyalty award failed for job ${jobId}: ${err instanceof Error ? err.message : err}`,
      );
    }

    return job;
  }

  // ─── Customer / Helper: Open Dispute (Báo sự cố / Khiếu nại nghiệm thu) ──

  /**
   * Mốc hoàn thành của 1 đơn để tính cửa sổ mở tranh chấp 72 giờ (B56).
   * Ưu tiên job.completed_at (ghi từ approveCompletion), sau đó
   * contract.completed_at (đơn hoàn thành trước khi có job.completed_at),
   * cuối cùng là updated_at.
   */
  private async getJobCompletedAt(job: JobDocument): Promise<Date | null> {
    if ((job as any).completed_at) return new Date((job as any).completed_at);
    try {
      const contract = await this.contractModel
        ?.findOne({ job_id: new Types.ObjectId(String(job._id)) })
        .select('completed_at')
        .exec();
      if ((contract as any)?.completed_at) return new Date((contract as any).completed_at);
    } catch {
      // Không đọc được hợp đồng thì dùng updated_at
    }
    return (job as any).updated_at ? new Date((job as any).updated_at) : null;
  }

  async openDispute(
    actorId: string,
    actorRole: string,
    jobId: string,
    dto: OpenDisputeDto,
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');

    const isCustomer = job.customer_id.toString() === actorId;
    const isHelper = job.helper_id?.toString() === actorId;
    if (!isCustomer && !isHelper) {
      throw new ForbiddenException('Bạn không có quyền mở khiếu nại cho công việc này');
    }

    // B56: Đơn COMPLETED vẫn mở được tranh chấp trong 72 giờ sau khi hoàn
    // thành (phát hiện lỗi sau nghiệm thu). Quá 72 giờ → lỗi rõ + hướng dẫn
    // liên hệ hỗ trợ. Đơn đã hủy vẫn không mở được (validateTransition chặn).
    if (job.status === JobStatus.COMPLETED) {
      const completedAt = await this.getJobCompletedAt(job);
      const hoursSinceCompletion = completedAt
        ? (Date.now() - completedAt.getTime()) / 3_600_000
        : Number.POSITIVE_INFINITY;
      if (hoursSinceCompletion > 72) {
        throw new BadRequestException(
          'Đơn đã hoàn thành quá 72 giờ nên không thể mở tranh chấp trực tuyến. Vui lòng liên hệ bộ phận hỗ trợ qua hotline 0365290805 hoặc mục Hỗ trợ trong app để được xử lý.',
        );
      }
    } else {
      this.validateTransition(job.status, JobStatus.DISPUTED);
    }

    job.dispute_reason = dto.reason.trim();
    job.dispute_photos = dto.photos ?? [];
    job.dispute_opened_by = new Types.ObjectId(actorId);
    job.dispute_opened_at = new Date();
    this.addEvent(
      job,
      JobStatus.DISPUTED,
      actorId,
      isCustomer ? 'customer' : actorRole,
      `Khiếu nại: ${dto.reason.trim()}`,
    );
    await job.save();

    // Tạo hồ sơ tranh chấp (timeline cho 2 bên + admin, bổ sung bằng chứng, kháng cáo)
    await this.disputesService
      .createCaseFromJob(job, actorId, isCustomer ? 'customer' : 'helper')
      .catch(err =>
        this.logger.error(
          `Could not create dispute case for job ${jobId}: ${err instanceof Error ? err.message : err}`,
        ),
      );

    await this.contractModel
      .findOneAndUpdate({ job_id: new Types.ObjectId(jobId) }, { status: ContractStatus.DISPUTED })
      .exec();

    if (job.helper_id) {
      // A52: Chỉ ghi nhận số lần có tranh chấp, KHÔNG trừ điểm thợ khi mới mở tranh chấp
      await this.helperModel
        .updateOne({ user_id: job.helper_id }, { $inc: { dispute_count: 1 } })
        .exec();
    }

    this.emitJobStatusChange(job);

    const targetNotifyId = isCustomer ? String(job.helper_id) : String(job.customer_id);
    if (targetNotifyId) {
      await this.notificationsService
        .create({
          userId: targetNotifyId,
          type: NOTIFICATION_TYPES.DISPUTE_OPENED,
          title: '⚠️ Đơn hàng đang có khiếu nại / tranh chấp',
          body: `Công việc "${job.title}" đã chuyển sang trạng thái chờ Admin phân xử. Lý do: ${dto.reason}`,
          payload: { job_id: jobId, dispute_id: jobId },
        })
        .catch(() => undefined);
    }

    // A77: Báo cho Admin khi có tranh chấp mới
    void this.notificationsService
      .notifyAdmins({
        type: NOTIFICATION_TYPES.DISPUTE_OPENED,
        title: 'Có tranh chấp mới cần xử lý',
        body: `Đơn "${job.title}" có khiếu nại mới từ ${isCustomer ? 'khách hàng' : 'thợ'}: ${dto.reason}`,
        payload: { job_id: jobId, dispute_id: jobId },
      })
      .catch(() => undefined);

    return job;
  }

  // ─── Admin: Resolve Dispute (Phân xử bằng chứng & Hoàn tiền / Giải ngân) ─

  async resolveDispute(
    adminId: string,
    isAdmin: boolean,
    jobId: string,
    dto: ResolveDisputeDto,
  ): Promise<JobDocument> {
    if (!isAdmin) {
      throw new ForbiddenException('Chỉ Quản trị viên (Admin) mới có quyền phân xử tranh chấp');
    }

    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.status !== JobStatus.DISPUTED) {
      // R15 (API-M2): Nếu phân xử trước đó bị lỗi hoàn tiền khiến cờ retry còn bật, cho phép thử lại
      if (
        job.refund_pending_retry &&
        (job.refund_pending_amount ?? 0) > 0 &&
        (job.status === JobStatus.REFUNDED || job.status === JobStatus.COMPLETED)
      ) {
        const pendingAmt = job.refund_pending_amount!;
        await this.paymentsService.refundCustomer(
          String(job.customer_id),
          jobId,
          pendingAmt,
          job.refund_pending_reason || 'Thử lại hoàn tiền tranh chấp',
        );
        job.refund_pending_retry = false;
        job.refund_pending_amount = undefined;
        job.refund_pending_reason = undefined;
        if (dto.action === 'refund_full') {
          job.payment_status = PaymentStatus.REFUNDED;
        }
        await job.save();
        return job;
      }
      throw new BadRequestException('Đơn hàng này không ở trạng thái tranh chấp (disputed)');
    }

    const contract = await this.contractModel.findOne({ job_id: new Types.ObjectId(jobId) }).exec();
    const totalPrice = contract?.total_price ?? job.fixed_price ?? 0;
    const defaultHelperReceives = contract?.helper_receives ?? 0;
    // R11 (L3): hoàn theo số tiền THỰC THU, không hoàn nhiều hơn số đã thu
    // (payment_status có thể bị gán tay PAID trong khi paid_amount < net).
    const contractNetPaid = computeNetPaidAmount(job, totalPrice);
    const actuallyPaidRaw =
      typeof this.paymentsService?.getTotalPaidForJob === 'function'
        ? await this.paymentsService.getTotalPaidForJob(jobId)
        : contractNetPaid;
    // Review R11: getTotalPaidForJob không bao giờ trả non-number ở bản thật,
    // nhưng Math.min lan NaN → hoàn 0₫ lặng lẽ nếu có stub lạ; fallback về net.
    const actuallyPaid = Number.isFinite(actuallyPaidRaw) ? actuallyPaidRaw : contractNetPaid;
    const netPaid = Math.max(0, Math.min(contractNetPaid, actuallyPaid));

    // R12-1: đơn đang ở luồng tiền mặt khi payment_method đã ghi 'cash',
    // HOẶC thợ đã xác nhận đã nhận tiền mặt mà chưa có phương thức nào được
    // ghi nhận (khách chưa nghiệm thu nên chưa chọn phương thức ở bước 8) và
    // cũng chưa có khoản thanh toán online nào (netPaid = 0). Phương thức
    // online đã ghi nhận thì luôn thắng cờ xác nhận tiền mặt (cờ có thể là
    // xác nhận sớm trước khi khách đổi sang thanh toán online).
    const isCashSettlement =
      job.payment_method === 'cash' ||
      (job.helper_cash_confirmed === true && !job.payment_method && netPaid <= 0);

    // Phân xử LẦN 2 (sau kháng cáo — Feature 4): tiền đã thực sự di chuyển ở
    // phán quyết đầu tiên, nên lần này KHÔNG tự động hoàn/giải ngân/khấu trừ
    // lần nữa (tránh giao dịch trùng). Admin đối soát & điều chỉnh ví thủ công
    // nếu phán quyết mới khác phán quyết cũ. Xem README Phase 1.
    // Review R11: gate tiền mặt KHÔNG áp cho phân xử lần 2 — lần này không
    // di chuyển tiền, chỉ sửa lại hồ sơ phán quyết; đơn đã về COMPLETED (hoặc
    // REFUNDED) từ phán quyết đầu nên gate không còn gì để chặn.
    const isReResolution = !!job.dispute_resolution;
    const moveMoney = !isReResolution;
    if (isReResolution) {
      this.logger.warn(
        `Re-resolving dispute for job ${jobId} after appeal — automatic money movement SKIPPED (manual wallet reconciliation required)`,
      );
    }

    // R11 (M1): phân xử KHÔNG được hoàn tất đơn tiền mặt khi thợ chưa xác nhận
    // đã nhận tiền mặt — cùng gate P0-4/R10 như approveCompletion. Tranh chấp
    // mở được trên đơn PENDING_REVIEW, nên không có gate này thì
    // release_to_helper đưa đơn về COMPLETED + khấu trừ hoa hồng tiền mặt
    // như thể thợ đã nhận tiền. Đặt TRƯỚC rào hoàn tiền để lỗi xác nhận tiền
    // mặt hiện ra trước cho cả hai nhánh cash (release_to_helper,
    // refund_partial); đơn bảo hành được miễn như ở approveCompletion.
    if (
      job.payment_method === 'cash' &&
      !job.is_warranty &&
      !isReResolution &&
      (dto.action === 'release_to_helper' || dto.action === 'refund_partial') &&
      job.helper_cash_confirmed !== true
    ) {
      throw new BadRequestException(
        'Thợ chưa xác nhận đã nhận tiền mặt từ khách. Vui lòng yêu cầu thợ bấm xác nhận đã nhận tiền mặt trước khi phân xử đơn tiền mặt.',
      );
    }

    if (['refund_full', 'refund_partial'].includes(dto.action)) {
      if (job.payment_status !== PaymentStatus.PAID) {
        throw new BadRequestException(
          'Đơn hàng chưa thu tiền hoặc thanh toán chưa hoàn tất, không thể hoàn tiền',
        );
      }
      if (job.payment_method === 'cash') {
        throw new BadRequestException(
          'Đơn hàng thanh toán tiền mặt không thể hoàn tiền điện tử vào ví',
        );
      }
    }

    // R12-1 (PHANTOM SETTLEMENT, live 2026-11-16 job ...7453):
    // release_to_helper trên đơn UNPAID (chưa thu tiền, không có escrow) vẫn
    // thành công: đơn lật UNPAID → PAID, biên lai ghi "ĐÃ QUYẾT TOÁN ESCROW"
    // 50.000₫ / thợ 42.500₫ dù KHÔNG có đồng nào di chuyển (releasePayoutForJob
    // đã tự chặn mint tiền ở P0-2 nhưng job vẫn lật trạng thái + phát hành
    // biên lai giả). Chỉ giải ngân khi CÓ tiền để giải ngân: đã thu online
    // (netPaid > 0) hoặc thợ đã nhận tiền mặt (helper_cash_confirmed).
    // Đơn bảo hành (không có tiền) và phân xử lần 2 sau kháng cáo (không di
    // chuyển tiền, chỉ sửa hồ sơ — như gate R11) được miễn.
    if (
      dto.action === 'release_to_helper' &&
      !isReResolution &&
      !job.is_warranty &&
      netPaid <= 0 &&
      job.helper_cash_confirmed !== true
    ) {
      throw new BadRequestException(
        'Đơn hàng chưa có khoản thanh toán hoặc đặt cọc nào nên không thể giải ngân cho thợ. Chỉ giải ngân được khi khách đã thanh toán online hoặc thợ đã xác nhận đã nhận tiền mặt.',
      );
    }

    let refundAmount = 0;
    let helperPayout = 0;
    let nextStatus = JobStatus.COMPLETED;
    let remaining = 0;

    // R12-2: trạng thái đơn trước khi bị khiếu nại — COMPLETED nếu tranh
    // chấp mở sau khi đã nghiệm thu (B56, trong 72 giờ), PENDING_REVIEW
    // nếu mở ở bước 7 (chưa nghiệm thu), IN_PROGRESS nếu mở giữa lúc
    // đang làm. DISPUTED chỉ tới được từ 3 trạng thái này
    // (JOB_STATUS_TRANSITIONS), và startJob/completeByHelper đều ghi event
    // đúng mốc, nên suy ra từ events là đủ (không cần thêm field schema).
    const eventStatuses = new Set((job.events ?? []).map(e => (e as any)?.status));
    const preDisputeStatus = eventStatuses.has(JobStatus.COMPLETED)
      ? JobStatus.COMPLETED
      : eventStatuses.has(JobStatus.PENDING_REVIEW)
        ? JobStatus.PENDING_REVIEW
        : JobStatus.IN_PROGRESS;

    if (dto.action === 'refund_full') {
      nextStatus = JobStatus.REFUNDED;
      refundAmount = netPaid;
      helperPayout = 0;
      job.payment_status = PaymentStatus.REFUNDED;
    } else if (dto.action === 'refund_partial') {
      nextStatus = JobStatus.COMPLETED;
      refundAmount = Math.min(netPaid, Math.max(0, Number(dto.refund_amount ?? 0)));
      remaining = Math.max(0, netPaid - refundAmount);
      const disputeService = job.service_id
        ? await this.serviceModel
            .findById(job.service_id)
            .select('platform_fee_percent')
            .lean()
            .exec()
        : null;
      const disputeFeeRate =
        typeof disputeService?.platform_fee_percent === 'number'
          ? disputeService.platform_fee_percent / 100
          : PLATFORM_FEE_BY_SERVICE.default;
      helperPayout = Math.round(remaining * (1 - disputeFeeRate));
      job.payment_status = PaymentStatus.PAID;
    } else if (dto.action === 'reject_dispute') {
      // R12-2: bác khiếu nại độc lập — KHÔNG di chuyển tiền (không hoàn,
      // không giải ngân, không khấu trừ hoa hồng), đơn trở lại đúng bước
      // trước khi bị khiếu nại để luồng thường tiếp tục (thợ xác nhận tiền
      // mặt ở bước 7, khách nghiệm thu). payment_status giữ nguyên.
      nextStatus = preDisputeStatus;
      refundAmount = 0;
      helperPayout = 0;
    } else {
      // release_to_helper: bác khiếu nại, giải ngân cho thợ
      nextStatus = JobStatus.COMPLETED;
      refundAmount = 0;
      helperPayout = defaultHelperReceives;
      job.payment_status = PaymentStatus.PAID;
    }

    // A49 & API-M1: Claim nguyên tử trạng thái DISPUTED chống 2 lần phân xử / hoàn tiền song song
    const eventNote = `Phân xử tranh chấp (${dto.action}): ${dto.admin_note}${dto.action === 'reject_dispute' ? ' [Bác khiếu nại — đơn trở lại bước trước tranh chấp, không di chuyển tiền]' : ''}${isReResolution ? ' [Phân xử lại sau kháng cáo — hệ thống không tự di chuyển tiền lần 2, Admin đối soát ví thủ công]' : ''}`;
    const disputeResolutionData = {
      action: dto.action,
      refund_amount: refundAmount,
      helper_payout: helperPayout,
      admin_note: dto.admin_note,
      resolved_by: new Types.ObjectId(adminId),
      resolved_at: new Date(),
    };

    const claimedJob = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: JobStatus.DISPUTED,
        },
        {
          $set: {
            status: nextStatus,
            dispute_resolution: disputeResolutionData,
            ...(refundAmount > 0 && moveMoney
              ? {
                  refund_pending_retry: true,
                  refund_pending_amount: refundAmount,
                  refund_pending_reason: dto.admin_note || `Phân xử tranh chấp (${dto.action})`,
                  refund_retry_count: 0,
                }
              : {}),
          },
          $push: {
            events: {
              status: nextStatus,
              actor_id: new Types.ObjectId(adminId),
              actor_role: 'admin',
              timestamp: new Date(),
              note: eventNote,
            },
          },
        },
        { new: true },
      )
      .exec();

    if (!claimedJob) {
      throw new BadRequestException(
        'Đơn hàng này không ở trạng thái tranh chấp (disputed) hoặc đang được xử lý bởi tiến trình khác',
      );
    }

    // Đồng bộ phán quyết vào hồ sơ tranh chấp + mở thời hạn kháng cáo
    await this.disputesService.recordResolution(claimedJob, adminId);

    if (contract) {
      if (nextStatus === JobStatus.REFUNDED) {
        contract.status = ContractStatus.CANCELLED;
        contract.completed_at = new Date();
      } else if (dto.action === 'reject_dispute') {
        // R12-2: bác khiếu nại → hợp đồng trở lại đúng trạng thái trước
        // tranh chấp (ACTIVE khi đơn về bước 7, COMPLETED khi đơn về đã
        // nghiệm thu); completed_at chỉ giữ khi đơn đã hoàn thành.
        contract.status =
          nextStatus === JobStatus.COMPLETED ? ContractStatus.COMPLETED : ContractStatus.ACTIVE;
        if (nextStatus === JobStatus.COMPLETED && !contract.completed_at) {
          contract.completed_at = new Date();
        }
      } else {
        contract.status = ContractStatus.COMPLETED;
        contract.completed_at = new Date();
      }
      await contract.save();
    }

    if (claimedJob.helper_id) {
      await this.setHelperBusy(claimedJob.helper_id, false);
    }

    // A49 & A52 & API-M2: Thực hiện chuyển tiền sau khi hồ sơ đã claim nguyên tử
    if (dto.action === 'refund_full') {
      if (refundAmount > 0 && moveMoney) {
        try {
          await this.paymentsService.refundCustomer(
            String(claimedJob.customer_id),
            jobId,
            refundAmount,
            dto.admin_note,
          );
          claimedJob.payment_status = PaymentStatus.REFUNDED;
          claimedJob.refund_pending_retry = false;
          claimedJob.refund_pending_amount = undefined;
          claimedJob.refund_pending_reason = undefined;
          await claimedJob.save();
        } catch (refundErr) {
          this.logger.error(
            `Refund on resolveDispute failed for job ${jobId}: ${(refundErr as Error).message}`,
          );
          throw refundErr;
        }
      }
      if (claimedJob.helper_id && moveMoney) {
        // A52: Trừ 5 điểm Reliability / risk score khi thợ sai
        await this.helperModel
          .updateOne({ user_id: claimedJob.helper_id }, { $inc: { risk_score: 5 } })
          .exec();
      }
    } else if (dto.action === 'refund_partial') {
      if (refundAmount > 0 && moveMoney) {
        try {
          await this.paymentsService.refundCustomer(
            String(claimedJob.customer_id),
            jobId,
            refundAmount,
            dto.admin_note,
          );
          claimedJob.payment_status = PaymentStatus.PAID;
          claimedJob.refund_pending_retry = false;
          claimedJob.refund_pending_amount = undefined;
          claimedJob.refund_pending_reason = undefined;
          await claimedJob.save();
        } catch (refundErr) {
          this.logger.error(
            `Partial refund on resolveDispute failed for job ${jobId}: ${(refundErr as Error).message}`,
          );
          throw refundErr;
        }
      }
      if (claimedJob.helper_id && helperPayout > 0 && moveMoney) {
        if (isCashSettlement) {
          const platformFee = Math.max(0, remaining - helperPayout);
          if (platformFee > 0) {
            await this.deductCashCommission(claimedJob, platformFee, helperPayout);
          }
        } else {
          await this.releasePayoutForJob(claimedJob, helperPayout);
        }
      }
      if (claimedJob.helper_id && moveMoney) {
        // A52: Trừ 5 điểm Reliability khi thợ sai một phần
        await this.helperModel
          .updateOne({ user_id: claimedJob.helper_id }, { $inc: { risk_score: 5 } })
          .exec();
      }
    } else if (dto.action === 'release_to_helper') {
      // release_to_helper
      if (claimedJob.helper_id && moveMoney) {
        // R12-1: đơn tiền mặt (kể cả payment_method chưa kịp ghi 'cash' —
        // xem isCashSettlement) thì khấu trừ hoa hồng từ ví ký quỹ thợ,
        // KHÔNG giải ngân escrow (không có escrow để giải ngân).
        if (isCashSettlement && contract) {
          await this.deductCashCommission(
            claimedJob,
            contract.platform_fee,
            contract.helper_receives,
          );
        } else if (helperPayout > 0) {
          await this.releasePayoutForJob(claimedJob, helperPayout);
        }
      }
    }
    // R12-2: reject_dispute — không di chuyển tiền (không hoàn, không giải
    // ngân, không khấu trừ hoa hồng), nên không có nhánh tiền nào ở đây.

    this.emitJobStatusChange(claimedJob);

    // B55: Hoàn 0₫ vẫn phải báo khách rõ ràng "không hoàn tiền" + lý do —
    // khách không được để tưởng đã hoàn. Giao dịch hoàn 0₫ KHÔNG được ghi
    // vào ví (refundCustomer chỉ gọi khi refundAmount > 0, xem khối trên).
    const customerBody =
      dto.action === 'reject_dispute'
        ? `Đơn "${claimedJob.title}": Admin đã bác khiếu nại — đơn trở lại ${nextStatus === JobStatus.COMPLETED ? 'trạng thái đã nghiệm thu' : 'bước chờ nghiệm thu (bước 7)'} để tiếp tục xử lý. Lý do: ${dto.admin_note}`
        : refundAmount === 0
          ? `Đơn "${claimedJob.title}": Kết quả phân xử: không hoàn tiền. Lý do: ${dto.admin_note}`
          : `Đơn "${claimedJob.title}": ${dto.admin_note}${moveMoney ? ` (Hoàn ví: +${refundAmount.toLocaleString('vi-VN')}₫)` : ''}`;
    await this.notificationsService
      .create({
        userId: String(claimedJob.customer_id),
        type: NOTIFICATION_TYPES.DISPUTE_RESOLVED,
        title: '⚖️ Kết quả phân xử khiếu nại từ Admin',
        body: customerBody,
        payload: { job_id: jobId, dispute_id: jobId },
      })
      .catch(() => undefined);

    // A59 & P2-1: Thông báo thợ ghi đúng kết quả phân xử (không báo trừ tiền sai sự thật; khi !moveMoney thông báo đối soát thủ công)
    if (claimedJob.helper_id) {
      let helperBody = `Đơn "${claimedJob.title}": ${dto.admin_note}`;
      if (!moveMoney) {
        helperBody = `Đơn "${claimedJob.title}": Phán quyết thay đổi, đối soát ví thủ công. Lý do: ${dto.admin_note}`;
      } else if (dto.action === 'refund_full') {
        helperBody = `Đã phân xử hoàn lại ${refundAmount.toLocaleString('vi-VN')}₫ cho khách hàng. Bạn bị trừ 5 điểm uy tín.`;
      } else if (dto.action === 'refund_partial') {
        helperBody = `Đã phân xử hoàn ${refundAmount.toLocaleString('vi-VN')}₫ cho khách hàng và giải ngân ${helperPayout.toLocaleString('vi-VN')}₫ cho bạn.`;
      } else if (dto.action === 'reject_dispute') {
        helperBody = `Khiếu nại đã bị Admin bác bỏ; đơn trở lại ${nextStatus === JobStatus.COMPLETED ? 'trạng thái đã nghiệm thu' : 'bước chờ nghiệm thu (bước 7)'}. Lý do: ${dto.admin_note}`;
      } else if (dto.action === 'release_to_helper') {
        // R12-1: đơn tiền mặt thì thợ đã cầm tiền mặt trực tiếp — chỉ khấu
        // trừ phí sàn từ ví ký quỹ, KHÔNG "giải ngân vào ví".
        helperBody = isCashSettlement
          ? `Khiếu nại được bác bỏ; tiền mặt bạn đã nhận trực tiếp, phí sàn đã được khấu trừ từ ví ký quỹ của bạn.`
          : `Khiếu nại được bác bỏ; giải ngân ${helperPayout.toLocaleString('vi-VN')}₫ vào ví của bạn.`;
      }

      await this.notificationsService
        .create({
          userId: String(claimedJob.helper_id),
          type: NOTIFICATION_TYPES.DISPUTE_RESOLVED,
          title: '⚖️ Kết quả phân xử khiếu nại từ Admin',
          body: helperBody,
          payload: { job_id: jobId, dispute_id: jobId },
        })
        .catch(() => undefined);
    }

    return claimedJob;
  }

  // ─── Cancel job ───────────────────────────────────────────────────────────

  async cancelJob(
    actorId: string,
    actorRole: string,
    jobId: string,
    dto: CancelJobDto,
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job không tồn tại');

    // A76: Huỷ đơn bắt buộc chọn/nhập lý do
    if (!dto?.reason?.trim()) {
      throw new BadRequestException('Vui lòng cung cấp lý do hủy đơn');
    }

    if (actorRole !== 'admin') {
      if (actorRole === 'customer' && job.customer_id.toString() !== actorId) {
        throw new ForbiddenException();
      }
      if (actorRole === 'helper' && job.helper_id?.toString() !== actorId) {
        throw new ForbiddenException();
      }
      if (actorRole !== 'customer' && actorRole !== 'helper') {
        throw new ForbiddenException();
      }
    }

    const previousStatus = job.status;

    // M5 (R11): guard P2-12 chạy TRƯỚC khối phạt — đơn IN_PROGRESS /
    // PENDING_REVIEW bị từ chối hủy thì KHÔNG được ghi phạt gì cả (trước đây
    // khối phạt chạy trước guard nên một lần hủy thất bại vẫn tính như một
    // lần hủy thật: +late_cancellation_count, +risk_score, +mốc hủy 7 ngày).
    // P2-12: Đơn đang làm hoặc chờ duyệt chỉ có thể khiếu nại (mở tranh chấp)
    if (previousStatus === JobStatus.IN_PROGRESS || previousStatus === JobStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        'Đơn hàng đang thực hiện hoặc chờ duyệt chỉ có thể khiếu nại (mở tranh chấp), không thể hủy trực tiếp.',
      );
    }

    // R22 Mục 1: Thợ không được tự ý hủy đơn đã chốt (confirmed / helper_on_the_way / helper_arrived).
    // Bắt buộc đi qua luồng SOS Backup để khách quyết định đổi người hoặc hủy đơn hoàn tiền 100%.
    if (
      actorRole === 'helper' &&
      job.helper_id &&
      [JobStatus.CONFIRMED, JobStatus.HELPER_ON_THE_WAY, JobStatus.HELPER_ARRIVED].includes(
        previousStatus,
      )
    ) {
      throw new BadRequestException(
        'Đơn đã chốt không thể hủy trực tiếp — vui lòng dùng SOS để xin đổi người hoặc để khách hàng quyết định.',
      );
    }

    this.validateTransition(job.status, JobStatus.CANCELLED);
    job.cancellation_reason = dto.reason;
    job.cancelled_by = new Types.ObjectId(actorId);
    job.cancelled_by_role = actorRole;

    // B60: Báo cho mọi thợ đã báo giá khi báo giá của họ bị chuyển sang
    // rejected do hủy đơn — lấy danh sách trước rồi mới cập nhật trạng thái.
    const pendingQuotes = await this.quoteModel
      .find({ job_id: new Types.ObjectId(jobId), status: QuoteStatus.PENDING })
      .select('helper_id')
      .lean()
      .exec();
    await this.quoteModel
      .updateMany(
        { job_id: new Types.ObjectId(jobId), status: QuoteStatus.PENDING },
        { status: QuoteStatus.REJECTED },
      )
      .exec();
    for (const q of pendingQuotes) {
      await this.notificationsService
        .create({
          userId: String((q as any).helper_id),
          type: NOTIFICATION_TYPES.SYSTEM,
          title: 'Đơn hàng đã bị hủy',
          body: `Công việc "${job.title}" đã bị hủy. Báo giá của bạn cho đơn này không còn hiệu lực.`,
          payload: { job_id: jobId },
        })
        .catch(() => undefined);
    }

    let contractTotalPrice: number | undefined;
    if (this.contractModel?.findOne) {
      const contract = await this.contractModel
        .findOne({ job_id: new Types.ObjectId(jobId) })
        .exec();
      if (contract) {
        contractTotalPrice = contract.total_price;
        if (contract.status !== ContractStatus.CANCELLED) {
          contract.status = ContractStatus.CANCELLED;
          await contract.save();
        }
      }
    }

    // B46: Xoá liên kết voucher–đơn khi huỷ (lượt dùng được trả lại trong
    // restoreJobBenefitsOnCancel qua VouchersService.restoreForJob — giảm
    // used_count + lật redemption sang 'reversed'; bản ghi redemption giữ lại
    // để đối soát). Đặt trước job.save() để liên kết được gỡ cùng lần lưu này.
    if (job.voucher_code) {
      job.voucher_code = undefined;
    }

    // R11 (M6 + L3): hoàn theo số tiền THỰC THU, không gate trên cờ
    // payment_status. Chấp nhận phụ lục tăng giá đưa đơn PAID về UNPAID
    // trong khi tiền gốc vẫn đang giữ — gate cũ làm hủy trong cửa sổ đó hoàn
    // 0₫ và không gắn cờ retry. Net theo hợp đồng có thể lớn hơn số thực thu
    // sau phụ lục (hoặc khi payment_status bị admin gán tay) nên lấy min()
    // để không hoàn nhiều hơn số đã thu.
    const contractNetPaid =
      job.payment_method !== 'cash' ? computeNetPaidAmount(job, contractTotalPrice) : 0;
    const actuallyPaidRaw =
      typeof this.paymentsService?.getTotalPaidForJob === 'function'
        ? await this.paymentsService.getTotalPaidForJob(String(job._id))
        : contractNetPaid;
    // Review R11: Math.min lan NaN → hoàn 0₫ lặng lẽ nếu có stub lạ; fallback về net.
    const actuallyPaid = Number.isFinite(actuallyPaidRaw) ? actuallyPaidRaw : contractNetPaid;
    const netPaid = Math.max(0, Math.min(contractNetPaid, actuallyPaid));

    // P1-2 & API-M1: Lưu trạng thái hủy và cờ refund_pending vào DB bằng findOneAndUpdate nguyên tử TRƯỚC khi gọi hoàn tiền
    const cancelEvent = {
      status: JobStatus.CANCELLED,
      actor_id: new Types.ObjectId(actorId),
      actor_role: actorRole,
      timestamp: new Date(),
      note: `Hủy: ${dto.reason}`,
    };
    const preSelectionStatuses = [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES];
    const cancelStatusFilter = preSelectionStatuses.includes(previousStatus as JobStatus)
      ? { $in: preSelectionStatuses }
      : previousStatus;
    const claimedCancelJob = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: cancelStatusFilter,
        },
        {
          $set: {
            status: JobStatus.CANCELLED,
            cancellation_reason: dto.reason,
            cancelled_by: new Types.ObjectId(actorId),
            cancelled_by_role: actorRole,
            ...(job.voucher_code ? { voucher_code: undefined } : {}),
            ...(netPaid > 0
              ? {
                  refund_pending_retry: true,
                  refund_pending_amount: netPaid,
                  refund_pending_reason: dto.reason || 'Hủy đơn hàng đã thanh toán',
                  refund_retry_count: 0,
                }
              : {}),
          },
          $push: {
            events: cancelEvent,
          },
        },
        { new: true },
      )
      .exec();

    if (!claimedCancelJob) {
      throw new BadRequestException('Đơn hàng đã được xử lý hoặc đã bị hủy bởi tiến trình khác');
    }
    job.status = JobStatus.CANCELLED;

    // P8(b): Quét dọn nguyên tử lần 2 mọi báo giá PENDING / lượt nhận đơn vừa được tạo trong lúc huỷ đơn
    await this.quoteModel
      .updateMany(
        { job_id: new Types.ObjectId(jobId), status: QuoteStatus.PENDING },
        { $set: { status: QuoteStatus.REJECTED } },
      )
      .exec();
    if (typeof this.jobModel.updateOne === 'function') {
      await this.jobModel
        .updateOne(
          { _id: job._id },
          {
            $set: {
              total_quotes_count: 0,
              'acceptances.$[acc].status': 'expired',
            },
          },
          { arrayFilters: [{ 'acc.status': 'active' }] },
        )
        .exec()
        .catch(() => undefined);
    }

    // A25 & F7 & P1-2 & N4: Tự động hoàn tiền vào ví khách khi huỷ đơn nếu đơn đã thanh toán điện tử
    if (netPaid > 0) {
      let refundedSoFar = 0;
      if (typeof this.paymentsService?.getTotalRefundedForJob === 'function') {
        refundedSoFar = await this.paymentsService.getTotalRefundedForJob(jobId);
      } else if (typeof this.paymentsService?.hasSuccessfulRefund === 'function') {
        refundedSoFar = (await this.paymentsService.hasSuccessfulRefund(jobId)) ? netPaid : 0;
      }
      const remainingRefund = Math.max(0, netPaid - refundedSoFar);

      if (remainingRefund > 0) {
        try {
          await this.paymentsService.refundCustomer(
            String(job.customer_id),
            jobId,
            remainingRefund,
            dto.reason || 'Hủy đơn hàng đã thanh toán',
          );
          refundedSoFar += remainingRefund;
          if (refundedSoFar >= netPaid) {
            job.payment_status = PaymentStatus.REFUNDED;
            job.refund_pending_retry = false;
            job.refund_pending_amount = undefined;
            job.refund_pending_reason = undefined;
          } else {
            job.refund_pending_amount = netPaid - refundedSoFar;
          }
          await job.save();
          await this.notificationsService
            .create({
              userId: String(job.customer_id),
              type: NOTIFICATION_TYPES.REFUND_RECEIVED,
              title: 'Hoàn tiền đơn hàng đã hủy',
              body: `Đã hoàn ${remainingRefund.toLocaleString('vi-VN')}₫ vào ví của bạn cho công việc "${job.title}"`,
              payload: { job_id: jobId, amount: remainingRefund },
            })
            .catch(() => undefined);
        } catch (refundErr) {
          this.logger.error(
            `Refund on cancel failed for job ${jobId}: ${(refundErr as Error).message}`,
          );
          // Cờ retry đã lưu trước đó, sweep sẽ tự động hoàn thành
        }
      } else {
        job.payment_status = PaymentStatus.REFUNDED;
        job.refund_pending_retry = false;
        job.refund_pending_amount = undefined;
        job.refund_pending_reason = undefined;
        await job.save();
      }
    }

    if (job.helper_id) await this.setHelperBusy(job.helper_id, false);

    if (actorRole === 'helper' && job.helper_id && this.helperModel) {
      await refreshHelperScoreSnapshot({
        helperModel: this.helperModel,
        jobModel: this.jobModel,
        helperId: String(job.helper_id),
      }).catch(() => undefined);
    }

    await this.restoreJobBenefitsOnCancel(job);

    this.emitJobStatusChange(job);
    const cancelPayload = {
      job_id: jobId,
      cancelled_by: actorRole,
      reason: dto.reason,
    };
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_CANCELLED, cancelPayload);
    if (job.is_sos) {
      this.gateway.emitToJob(jobId, SOCKET_EVENTS.SOS_CANCELLED, cancelPayload);
    }

    if (actorRole === 'admin') {
      await this.notificationsService
        .create({
          userId: String(job.customer_id),
          type: NOTIFICATION_TYPES.JOB_CANCELLED,
          title: 'Đơn hàng đã bị hủy bởi Quản trị viên',
          body: `Công việc "${job.title}" đã bị hủy. Lý do: ${dto.reason}`,
          payload: { job_id: jobId },
        })
        .catch(() => undefined);
      if (job.helper_id) {
        await this.notificationsService
          .create({
            userId: String(job.helper_id),
            type: NOTIFICATION_TYPES.JOB_CANCELLED,
            title: 'Đơn hàng đã bị hủy bởi Quản trị viên',
            body: `Công việc "${job.title}" đã bị hủy. Lý do: ${dto.reason}`,
            payload: { job_id: jobId },
          })
          .catch(() => undefined);
      }
    } else if (actorRole === 'customer' && job.helper_id) {
      await this.notificationsService.create({
        userId: String(job.helper_id),
        type: NOTIFICATION_TYPES.JOB_CANCELLED,
        title: 'Công việc bị hủy',
        body: `Khách hàng đã hủy công việc "${job.title}". Lý do: ${dto.reason}`,
        payload: { job_id: jobId, reason: dto.reason },
      });
    } else if (actorRole === 'helper') {
      await this.notificationsService.create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.JOB_CANCELLED,
        title: 'Công việc bị hủy',
        body: `Người giúp việc đã hủy công việc "${job.title}". Lý do: ${dto.reason}`,
        payload: { job_id: jobId, reason: dto.reason },
      });
    }

    // B67: Đơn đã huỷ → gợi ý thợ cũ đã lỗi thời
    await this.invalidateMatchingCache(jobId);

    return job;
  }

  /**
   * Khôi phục quyền lợi khách khi hủy đơn thường: trả lượt voucher
   * (VouchersService.restoreForJob) + hoàn điểm loyalty
   * (LoyaltyService.reverseRedeemForJob). Chỉ áp dụng khi lúc thanh toán đơn
   * THẬT SỰ đã ghi nhận lượt/điểm — không có bản ghi thì từng service tự
   * no-op, nên gọi vô điều kiện cho mọi đơn hủy.
   *
   * Chống khôi phục 2 lần:
   *  1. Cờ job.benefits_restored_at được claim bằng findOneAndUpdate nguyên
   *     tử (chỉ khi cờ đang trống) — luồng hủy nào đến sau thấy cờ đã có thì
   *     dừng ngay, không gọi xuống service nữa.
   *  2. Chính 2 service khôi phục cũng idempotent.
   * Từng service được bọc try/catch riêng: lỗi trả voucher không chặn hoàn
   * điểm và ngược lại; lỗi chỉ được log để đối soát, không ném ra ngoài.
   */
  /**
   * G5: Khôi phục quyền lợi khách khi hủy đơn (dùng chung cho cả cancelJob và admin updateJobStatus):
   * trả lượt voucher (VouchersService.restoreForJob) + hoàn điểm loyalty (LoyaltyService.reverseRedeemForJob).
   */
  async restoreJobBenefitsOnCancel(job: JobDocument): Promise<void> {
    const jobId = String(job._id);
    const customerId = String(job.customer_id);

    const claimed = await this.jobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          $or: [{ benefits_restored_at: { $exists: false } }, { benefits_restored_at: null }],
        },
        { $set: { benefits_restored_at: new Date() } },
        { new: true },
      )
      .exec();
    if (!claimed) return; // Đã khôi phục ở một lượt xử lý trước — không làm lại
    job.benefits_restored_at = claimed.benefits_restored_at;

    const restored: string[] = [];
    let restoredVoucherCode: string | undefined;
    let restoredPoints = 0;
    try {
      const v = await this.vouchersService.restoreForJob(customerId, jobId);
      if (v.restored) {
        restoredVoucherCode = v.code;
        restored.push(
          `voucher ${v.code ?? ''} (+1 lượt, giảm ${v.discount_amount.toLocaleString('vi-VN')}₫)`,
        );
      }
    } catch (err) {
      this.logger.error(`Voucher restore failed for job ${jobId}: ${(err as Error).message}`);
    }

    try {
      const l = await this.loyaltyService.reverseRedeemForJob(customerId, jobId);
      if (l && l.points_restored > 0) {
        restoredPoints = l.points_restored;
        restored.push(`${l.points_restored} điểm loyalty`);
      }
    } catch (err) {
      this.logger.error(`Loyalty restore failed for job ${jobId}: ${(err as Error).message}`);
    }

    if (restored.length > 0) {
      this.logger.log(
        `Cancel job ${jobId}: đã khôi phục quyền lợi cho khách — ${restored.join(' + ')}`,
      );
      // B98: huỷ đơn hoàn voucher/điểm thật thì báo cho khách (chỉ khi có hoàn trả thật, 1 lần)
      await this.notificationsService
        .create({
          userId: customerId,
          type: NOTIFICATION_TYPES.VOUCHER_RESTORED,
          title: 'Đã hoàn lại voucher và điểm',
          body: `Đơn #${jobId.slice(-6)} đã huỷ — đã hoàn lại ${restored.join(' và ')} cho bạn.`,
          payload: {
            job_id: jobId,
            ...(restoredVoucherCode ? { voucher_code: restoredVoucherCode } : {}),
            ...(restoredPoints > 0 ? { points_restored: restoredPoints } : {}),
          },
        })
        .catch(() => undefined);
    }
  }

  // ─── Helper: Get available jobs (job feed) ────────────────────────────────

  async rejectJob(helperId: string, jobId: string): Promise<{ success: boolean; message: string }> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Đơn hàng không tồn tại');
    if (job.helper_id && String(job.helper_id) === String(helperId)) {
      throw new BadRequestException('Không thể bỏ qua đơn hàng đã được chỉ định cho bạn');
    }
    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException('Chỉ có thể bỏ qua đơn hàng đang mở');
    }
    const helperOid = new Types.ObjectId(helperId);
    await Promise.all([
      this.jobModel
        .findByIdAndUpdate(
          jobId,
          {
            $addToSet: { rejected_helper_ids: helperOid },
            $set: { 'acceptances.$[acc].status': 'withdrawn' },
          },
          { arrayFilters: [{ 'acc.helper_id': helperOid, 'acc.status': 'active' }] },
        )
        .exec(),
      this.quoteModel
        .updateMany(
          { job_id: new Types.ObjectId(jobId), helper_id: helperOid, status: QuoteStatus.PENDING },
          { $set: { status: QuoteStatus.WITHDRAWN } },
        )
        .exec(),
    ]);
    await this.syncJobQuotesState(jobId);
    return { success: true, message: 'Đã bỏ qua đơn hàng thành công' };
  }

  async unrejectJob(
    helperId: string,
    jobId: string,
  ): Promise<{ success: boolean; message: string }> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Đơn hàng không tồn tại');
    if (job.status !== JobStatus.OPEN && job.status !== JobStatus.RECEIVING_QUOTES) {
      throw new BadRequestException('Chỉ có thể hoàn tác bỏ qua đơn hàng đang mở');
    }
    const helperOid = new Types.ObjectId(helperId);
    await this.jobModel
      .findByIdAndUpdate(jobId, {
        $pull: { rejected_helper_ids: helperOid },
      })
      .exec();
    await this.syncJobQuotesState(jobId);
    return { success: true, message: 'Đã hoàn tác và hiện lại đơn hàng thành công' };
  }

  /** @deprecated Báo giá đã gỡ bỏ (410 Gone) — giữ stub để tương thích caller cũ */
  async withdrawQuote(): Promise<never> {
    throw new GoneException(
      'Tính năng báo giá đã được gỡ bỏ. Vui lòng sử dụng rút lượt nhận đơn (withdrawAcceptance).',
    );
  }

  async getSkippedJobs(helperId: string, page = 1, limit = 20, lat?: number, lng?: number) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const now = new Date();
    const helperOid = new Types.ObjectId(helperId);
    const query: Record<string, unknown> = {
      status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
      expires_at: { $gt: now },
      rejected_helper_ids: helperOid,
      // R7 item 2: như feed — loại đơn có ngày hẹn đã qua (lớp DB).
      $and: [pastStartDateFilter(now)],
    };
    const [jobs, total, helperProfile] = await Promise.all([
      this.jobModel
        .find(query)
        .populate(
          'service_id',
          'name slug icon base_price base_price_min price_range_min pricing_unit',
        )
        .sort({ created_at: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .exec(),
      this.jobModel.countDocuments(query).exec(),
      this.helperModel.findOne({ user_id: helperOid }).select('location').lean().exec(),
    ]);

    // R7 item 2: lớp chính xác — ẩn đơn quá giờ hẹn hôm nay.
    const visibleJobs = jobs.filter(job => !isPastStartUnassigned(job as any, now));

    // H24 & K8: Ưu tiên GPS thiết bị gửi lên từ query, fallback sang profile location
    const helperCoords =
      lat != null && lng != null && !Number.isNaN(Number(lat)) && !Number.isNaN(Number(lng))
        ? [Number(lng), Number(lat)]
        : helperProfile?.location?.coordinates;
    const jobObjects = visibleJobs.map(job => {
      const obj = job.toObject() as any;
      obj.is_recurring = Boolean(job.recurring_plan_id);
      obj.is_fixed_price = Boolean(job.is_fixed_price);
      obj.fixed_price = job.fixed_price ?? 0;
      obj.is_warranty = Boolean(job.is_warranty);
      return obj;
    });

    if (helperCoords) {
      const destinations = jobObjects
        .filter(obj => obj.address?.location?.coordinates)
        .map(obj => ({
          id: String(obj._id),
          lat: obj.address.location.coordinates[1],
          lng: obj.address.location.coordinates[0],
        }));

      const routes = await this.routingService.getRoutesBatch(
        helperCoords[1],
        helperCoords[0],
        destinations,
      );

      for (const obj of jobObjects) {
        const route = routes.get(String(obj._id));
        if (route) {
          if (route.routing_error) {
            obj.routing_error = true;
          } else {
            obj.distance_km = route.distance_km;
            obj.estimated_minutes = route.estimated_minutes;
            if (route.estimated) obj.estimated = true;
          }
        }
      }
    }

    return {
      jobs: jobObjects,
      total,
      page: safePage,
      limit: safeLimit,
      total_pages: Math.max(1, Math.ceil(total / safeLimit)),
    };
  }

  async getAvailableJobs(
    helperId: string,
    serviceId?: string,
    page = 1,
    limit = 20,
    lat?: number,
    lng?: number,
  ) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 20));
    const now = new Date();
    const helperOid = new Types.ObjectId(helperId);
    const query: Record<string, unknown> = {
      status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
      expires_at: { $gt: now },
      rejected_helper_ids: { $ne: helperOid },
      // Ẩn đơn đang gửi riêng cho thợ khác; đơn gửi riêng cho chính mình thì hiện
      $or: [
        { private_offer_helper_id: { $exists: false } },
        { private_offer_helper_id: null },
        { private_offer_expires_at: { $lte: now } },
        { private_offer_helper_id: helperOid },
      ],
      // R7 item 2: lớp DB — loại đơn có ngày hẹn đã qua (ngày trước hôm nay).
      // Giờ đã qua trong NGÀY HÔM NAY do post-filter chính xác ở dưới quyết.
      $and: [pastStartDateFilter(now)],
    };
    if (serviceId && Types.ObjectId.isValid(serviceId)) {
      query['service_id'] = new Types.ObjectId(serviceId);
    }
    const [helperProfile, helperCancels] = await Promise.all([
      this.helperModel
        .findOne({ user_id: helperOid })
        .select(
          'location availability rating completed_jobs cancellation_timestamps verification_status status service_ids',
        )
        .lean()
        .exec(),
      countHelperSelfCancellations(this.jobModel, helperId).catch(() => 0),
    ]);

    const { tierInfo: maxTierInfoAtZero } = helperProfile
      ? this.evaluateHelperTierAtDistance(helperProfile, 0, helperCancels, now)
      : { tierInfo: { tier: 'standard' as HelperTierKey } };
    const maxTierAtZero = maxTierInfoAtZero.tier;
    const tierAllowedValues =
      maxTierAtZero === 'premium'
        ? null
        : maxTierAtZero === 'plus'
          ? ['standard', 'plus']
          : ['standard'];
    if (tierAllowedValues) {
      const tierFilter = {
        $or: [
          { requested_tier: { $exists: false } },
          { requested_tier: null },
          { requested_tier: { $in: tierAllowedValues } },
        ],
      };
      if (Array.isArray(query.$and)) {
        (query.$and as unknown[]).push(tierFilter);
      } else {
        query.$and = [tierFilter];
      }
    }
    const rawTotalCount = await this.jobModel.countDocuments(query).exec();

    // H24: Ưu tiên tọa độ GPS thật của thiết bị gửi lên từ query, nếu không có mới fallback sang profile location
    const helperCoords =
      lat != null && lng != null && !Number.isNaN(Number(lat)) && !Number.isNaN(Number(lng))
        ? [Number(lng), Number(lat)]
        : helperProfile?.location?.coordinates;
    const availabilityFiltered = Boolean(helperProfile?.availability?.enabled);

    let pagedJobs: JobDocument[] = [];
    let total = rawTotalCount;
    let geoNearSucceeded = false;

    // G4 & J1: Phân trang tầng DB khi không có tọa độ thợ và không lọc availability
    if (
      !availabilityFiltered &&
      (!helperCoords || !Array.isArray(helperCoords) || helperCoords.length < 2)
    ) {
      pagedJobs = await this.jobModel
        .find(query)
        .populate(
          'service_id',
          'name slug icon base_price base_price_min price_range_min pricing_unit',
        )
        .sort({ created_at: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit)
        .exec();
    } else {
      // M1 & N2: Khi có tọa độ thợ và không lọc availability, dùng $geoNear có bù đơn không có tọa độ ở cuối trang
      if (
        !availabilityFiltered &&
        helperCoords &&
        Array.isArray(helperCoords) &&
        helperCoords.length >= 2 &&
        typeof (this.jobModel as any).aggregate === 'function'
      ) {
        try {
          const geoQuery = { ...query, 'address.location.coordinates.0': { $exists: true } };
          const { $or: existingOr, $and: existingAnd, ...restQuery } = query as any;
          const nonGeoOr = [
            { 'address.location.coordinates.0': { $exists: false } },
            { 'address.location': { $exists: false } },
          ];
          // O1: Gộp điều kiện non-geo với query gốc qua $and thay vì ghi đè $or,
          // bảo toàn bộ lọc ẩn đơn private-offer cho thợ khác
          const nonGeoQuery = {
            ...restQuery,
            $and: [
              ...(Array.isArray(existingAnd) ? existingAnd : []),
              ...(existingOr ? [{ $or: existingOr }] : []),
              { $or: nonGeoOr },
            ],
          };

          const geoCount = await this.jobModel.countDocuments(geoQuery).exec();
          const pageSkip = (safePage - 1) * safeLimit;
          const pageSize = safeLimit;

          let combinedJobs: any[] = [];

          if (pageSkip + pageSize <= geoCount) {
            // Toàn bộ trang nằm trong tập có tọa độ
            const geoPipeline: any[] = [
              {
                $geoNear: {
                  near: { type: 'Point', coordinates: helperCoords },
                  distanceField: 'calculated_distance_m',
                  spherical: true,
                  query: geoQuery,
                },
              },
              { $skip: pageSkip },
              { $limit: pageSize },
              {
                $lookup: {
                  from: 'services',
                  localField: 'service_id',
                  foreignField: '_id',
                  as: 'service_id',
                  pipeline: [
                    {
                      $project: {
                        name: 1,
                        slug: 1,
                        icon: 1,
                        base_price: 1,
                        base_price_min: 1,
                        price_range_min: 1,
                        pricing_unit: 1,
                      },
                    },
                  ],
                },
              },
              {
                $unwind: {
                  path: '$service_id',
                  preserveNullAndEmptyArrays: true,
                },
              },
            ];
            const aggResults = await (this.jobModel as any).aggregate(geoPipeline).exec();
            combinedJobs = Array.isArray(aggResults) ? aggResults : [];
          } else if (pageSkip < geoCount) {
            // Trang ranh giới: một phần có tọa độ + phần bù không có tọa độ
            const neededGeo = geoCount - pageSkip;
            const neededNonGeo = pageSize - neededGeo;

            const geoPipeline: any[] = [
              {
                $geoNear: {
                  near: { type: 'Point', coordinates: helperCoords },
                  distanceField: 'calculated_distance_m',
                  spherical: true,
                  query: geoQuery,
                },
              },
              { $skip: pageSkip },
              { $limit: neededGeo },
              {
                $lookup: {
                  from: 'services',
                  localField: 'service_id',
                  foreignField: '_id',
                  as: 'service_id',
                  pipeline: [
                    {
                      $project: {
                        name: 1,
                        slug: 1,
                        icon: 1,
                        base_price: 1,
                        base_price_min: 1,
                        price_range_min: 1,
                        pricing_unit: 1,
                      },
                    },
                  ],
                },
              },
              {
                $unwind: {
                  path: '$service_id',
                  preserveNullAndEmptyArrays: true,
                },
              },
            ];
            const aggResults = await (this.jobModel as any).aggregate(geoPipeline).exec();
            const geoPart = Array.isArray(aggResults) ? aggResults : [];

            const nonGeoPart = await this.jobModel
              .find(nonGeoQuery)
              .populate(
                'service_id',
                'name slug icon base_price base_price_min price_range_min pricing_unit',
              )
              .sort({ created_at: -1 })
              .skip(0)
              .limit(neededNonGeo)
              .exec();

            combinedJobs = [...geoPart, ...(nonGeoPart || [])];
          } else {
            // Toàn bộ trang nằm trong tập không có tọa độ (xếp ở cuối feed)
            const nonGeoSkip = pageSkip - geoCount;
            const nonGeoPart = await this.jobModel
              .find(nonGeoQuery)
              .populate(
                'service_id',
                'name slug icon base_price base_price_min price_range_min pricing_unit',
              )
              .sort({ created_at: -1 })
              .skip(nonGeoSkip)
              .limit(pageSize)
              .exec();

            combinedJobs = nonGeoPart || [];
          }

          pagedJobs = combinedJobs;
          total = rawTotalCount;
          geoNearSucceeded = true;
        } catch (geoErr: any) {
          // N7(a): Log cảnh báo rõ context khi aggregate $geoNear lỗi trước khi fallback
          this.logger.warn(
            `[JobsService] $geoNear aggregation failed, falling back to in-memory sort: ${geoErr?.message || geoErr}`,
          );
          geoNearSucceeded = false;
        }
      }

      if (!geoNearSucceeded) {
        // M1 & J2: Giới hạn an toàn MAX_FEED_SORT_CANDIDATES khi cần sort khoảng cách hoặc lọc availability trong RAM
        // Tránh failure mode D-TIME load hết đơn OPEN vào RAM ở quy mô lớn
        if (availabilityFiltered && rawTotalCount > MAX_FEED_SORT_CANDIDATES) {
          // O3 & P7(b): Khi thợ bật bộ lọc thời gian rảnh và tổng số đơn > 200, quét lean các đơn OPEN để lấy đúng danh sách ID khớp lịch,
          // hỗ trợ phân trang sâu mà không trả rỗng ở các trang > 200 đơn và không phình RAM.
          // P7(b): Thêm sort({ created_at: -1 }) để khi không có GPS thì thứ tự trang sâu luôn xếp đơn mới nhất lên đầu.
          const leanQuery = this.jobModel
            .find(query)
            .select('preferred_date preferred_time_start address.location created_at');
          const sortedQuery =
            typeof (leanQuery as any)?.sort === 'function'
              ? (leanQuery as any).sort({ created_at: -1 })
              : leanQuery;
          const leanCandidates = await sortedQuery.lean().exec();

          const matchingCandidates = (leanCandidates || []).filter(job =>
            this.isAvailableForDate(
              helperProfile?.availability,
              job.preferred_date ?? undefined,
              job.preferred_time_start,
            ),
          );

          if (helperCoords && Array.isArray(helperCoords) && helperCoords.length >= 2) {
            matchingCandidates.sort((a, b) => {
              const coordsA = a.address?.location?.coordinates;
              const coordsB = b.address?.location?.coordinates;
              const distA =
                coordsA && coordsA.length >= 2
                  ? this.haversineKm(helperCoords[1], helperCoords[0], coordsA[1], coordsA[0])
                  : 9999;
              const distB =
                coordsB && coordsB.length >= 2
                  ? this.haversineKm(helperCoords[1], helperCoords[0], coordsB[1], coordsB[0])
                  : 9999;
              return distA - distB;
            });
          }

          total = matchingCandidates.length;
          const skip = (safePage - 1) * safeLimit;
          const pageCandidates = matchingCandidates.slice(skip, skip + safeLimit);
          const pageIds = pageCandidates.map(c => c._id);

          if (pageIds.length > 0) {
            const queryRes = this.jobModel
              .find({ _id: { $in: pageIds } })
              .populate(
                'service_id',
                'name slug icon base_price base_price_min price_range_min pricing_unit',
              );
            const fullJobs =
              typeof (queryRes as any)?.exec === 'function'
                ? await (queryRes as any).exec()
                : typeof (queryRes as any)?.sort === 'function'
                  ? await (queryRes as any).sort({ created_at: -1 }).exec()
                  : await (queryRes as any);
            const jobMap = new Map(
              (Array.isArray(fullJobs) ? fullJobs : []).map(j => [String(j._id), j]),
            );
            pagedJobs = pageIds.map(id => jobMap.get(String(id))).filter(Boolean) as JobDocument[];
          } else {
            pagedJobs = [];
          }
        } else {
          // P7(c): Phân trang ở nhánh không-availability khi không dùng được $geoNear
          // Q1: khi thợ bật lọc lịch rảnh và tổng ≤ 200 đơn, nhánh fallback này vẫn phải lọc isAvailableForDate
          const skip = (safePage - 1) * safeLimit;

          if (!availabilityFiltered && skip >= MAX_FEED_SORT_CANDIDATES) {
            // Khi phân trang sâu vượt quá MAX_FEED_SORT_CANDIDATES (200 đơn):
            // Truy vấn trực tiếp từ MongoDB theo sort { created_at: -1 } với skip & limit để các trang sâu
            // không bị trả về mảng rỗng [] trong khi total/total_pages vẫn báo còn dữ liệu.
            total = rawTotalCount;
            pagedJobs = await this.jobModel
              .find(query)
              .populate(
                'service_id',
                'name slug icon base_price base_price_min price_range_min pricing_unit',
              )
              .sort({ created_at: -1 })
              .skip(skip)
              .limit(safeLimit)
              .exec();
          } else {
            const candidateJobs = await this.jobModel
              .find(query)
              .populate(
                'service_id',
                'name slug icon base_price base_price_min price_range_min pricing_unit',
              )
              .sort({ created_at: -1 })
              .limit(MAX_FEED_SORT_CANDIDATES)
              .exec();

            // Q1: khôi phục filter lịch rảnh đã rớt ở P7(c) — chỉ giữ đơn khớp lịch khi availabilityFiltered bật
            const visibleJobs = availabilityFiltered
              ? candidateJobs.filter(job =>
                  this.isAvailableForDate(
                    helperProfile?.availability,
                    job.preferred_date ?? undefined,
                    job.preferred_time_start,
                  ),
                )
              : candidateJobs;

            // Q1: total/total_pages tính trên tập đã lọc khi lọc bật; giữ nguyên rawTotalCount khi không lọc
            total = availabilityFiltered ? visibleJobs.length : rawTotalCount;

            if (helperCoords && Array.isArray(helperCoords) && helperCoords.length >= 2) {
              visibleJobs.sort((a, b) => {
                const coordsA = a.address?.location?.coordinates;
                const coordsB = b.address?.location?.coordinates;
                const distA =
                  coordsA && coordsA.length >= 2
                    ? this.haversineKm(helperCoords[1], helperCoords[0], coordsA[1], coordsA[0])
                    : 9999;
                const distB =
                  coordsB && coordsB.length >= 2
                    ? this.haversineKm(helperCoords[1], helperCoords[0], coordsB[1], coordsB[0])
                    : 9999;
                return distA - distB;
              });
            }

            pagedJobs = visibleJobs.slice(skip, skip + safeLimit);
          }
        }
      }
    }

    const total_pages = Math.max(1, Math.ceil(total / safeLimit));

    // R7 item 2: lớp chính xác — ẩn đơn quá giờ hẹn trong NGÀY HÔM NAY (lớp
    // DB chỉ loại được ngày đã qua; giờ + ngày chỉ gộp được thành một mốc
    // trong bộ nhớ). Áp ở điểm hội tụ duy nhất của mọi nhánh feed (find /
    // $geoNear / fallback) nên mọi đường đều ẩn như nhau. `total` giữ nguyên
    // số đếm DB (đã loại ngày qua) — phần dư chỉ là các đơn quá giờ hôm nay.
    pagedJobs = pagedJobs.filter(job => !isPastStartUnassigned(job as any, now));

    const jobObjects = pagedJobs.map(job => {
      const obj =
        typeof (job as any).toObject === 'function' ? (job as any).toObject() : { ...(job as any) };
      obj.is_private_offer =
        this.isPrivateOfferActive(job) && String(job.private_offer_helper_id) === helperId;
      obj.is_recurring = Boolean(job.recurring_plan_id);
      obj.is_fixed_price = Boolean(job.is_fixed_price);
      obj.fixed_price = job.fixed_price ?? 0;
      obj.is_warranty = Boolean(job.is_warranty);
      this.attachAcceptanceFlags(obj, helperId);
      return obj;
    });

    if (helperCoords) {
      const destinations = jobObjects
        .filter(obj => obj.address?.location?.coordinates)
        .map(obj => ({
          id: String(obj._id),
          lat: obj.address.location.coordinates[1],
          lng: obj.address.location.coordinates[0],
        }));

      const routes = await this.routingService.getRoutesBatch(
        helperCoords[1],
        helperCoords[0],
        destinations,
      );

      for (const obj of jobObjects) {
        const route = routes.get(String(obj._id));
        if (route) {
          if (route.routing_error) {
            (obj as any).routing_error = true;
          } else {
            // G2: Đặt cả 2 tên trường estimated_minutes và estimated_travel_minutes để feed và chi tiết luôn đồng bộ
            (obj as any).distance_km = route.distance_km;
            (obj as any).estimated_minutes = route.estimated_minutes;
            (obj as any).estimated_travel_minutes = route.estimated_minutes;
            if (route.estimated) (obj as any).estimated = true;
          }
        }
      }

      jobObjects.sort((a, b) => ((a as any).distance_km ?? 999) - ((b as any).distance_km ?? 999));
    }

    const filteredJobObjects = jobObjects.filter(obj => {
      const reqTier = normalizeRequestedTier((obj as any).requested_tier);
      const serviceDoc =
        obj.service_id && typeof obj.service_id === 'object' ? obj.service_id : null;
      let distKm: number | null =
        typeof (obj as any).distance_km === 'number' && Number.isFinite((obj as any).distance_km)
          ? (obj as any).distance_km
          : null;
      if (
        distKm === null &&
        helperCoords &&
        Array.isArray(helperCoords) &&
        helperCoords.length >= 2 &&
        Array.isArray(obj.address?.location?.coordinates) &&
        obj.address.location.coordinates.length >= 2
      ) {
        distKm = this.haversineKm(
          helperCoords[1],
          helperCoords[0],
          obj.address.location.coordinates[1],
          obj.address.location.coordinates[0],
        );
      }
      const distEstimated = Boolean(
        (obj as any).estimated || (obj as any).routing_error || distKm === null,
      );
      (obj as any).requested_tier = reqTier;
      (obj as any).requested_tier_label = TIER_CONFIG[reqTier].label;
      (obj as any).helper_price_preview = this.buildHelperPricePreview(
        serviceDoc,
        obj,
        distKm,
        distEstimated,
      );

      if (reqTier === 'standard') return true;
      if (!helperProfile) return false;
      const { score } = this.evaluateHelperTierAtDistance(
        helperProfile,
        distKm,
        helperCancels,
        now,
      );
      return doesHelperMeetTier(score, reqTier);
    });

    let emptyReason: 'none' | 'outside_working_hours' | 'no_jobs' | 'expired_or_private' = 'none';
    if (total === 0) {
      if (rawTotalCount > 0 && availabilityFiltered) {
        emptyReason = 'outside_working_hours';
      } else if (rawTotalCount === 0) {
        emptyReason = 'no_jobs';
      } else {
        emptyReason = 'expired_or_private';
      }
    }

    const capApplies =
      !geoNearSucceeded &&
      !availabilityFiltered &&
      Boolean(helperCoords && Array.isArray(helperCoords) && helperCoords.length >= 2);
    const isActuallyCapped = capApplies && rawTotalCount > MAX_FEED_SORT_CANDIDATES;

    const tierFilteredOut = jobObjects.length - filteredJobObjects.length;
    const finalTotal = tierFilteredOut > 0 ? Math.max(0, total - tierFilteredOut) : total;

    return {
      jobs: filteredJobObjects,
      total: finalTotal,
      page: safePage,
      limit: safeLimit,
      total_pages,
      availability_filtered: availabilityFiltered,
      empty_reason: emptyReason,
      candidate_cap: capApplies ? MAX_FEED_SORT_CANDIDATES : undefined,
      is_capped: isActuallyCapped,
    };
  }

  // ─── Helper: Get own active job ───────────────────────────────────────────

  // ─── Bản đồ nhu cầu (Roadmap Phase 2 — Feature 15) ────────────────────────
  // Gom các đơn đang mở theo cùng bộ lọc với getAvailableJobs để bảo đảm đồng bộ
  async getDemandMap(helperId?: string, serviceId?: string) {
    let helperProfile: any = null;
    let helperOid: Types.ObjectId | null = null;
    if (helperId && Types.ObjectId.isValid(helperId)) {
      helperOid = new Types.ObjectId(helperId);
      helperProfile = await this.helperModel
        .findOne({ user_id: helperOid })
        .select('availability')
        .lean()
        .exec();
    }

    const now = new Date();
    const query: Record<string, unknown> = {
      status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
      expires_at: { $gt: now },
      ...(helperOid ? { rejected_helper_ids: { $ne: helperOid } } : {}),
      $or: [
        { private_offer_helper_id: { $exists: false } },
        { private_offer_helper_id: null },
        { private_offer_expires_at: { $lte: now } },
        ...(helperOid ? [{ private_offer_helper_id: helperOid }] : []),
      ],
      // R7 item 2: như feed — loại đơn có ngày hẹn đã qua (lớp DB).
      $and: [pastStartDateFilter(now)],
    };
    if (serviceId && Types.ObjectId.isValid(serviceId)) {
      query['service_id'] = new Types.ObjectId(serviceId);
    }

    const jobs = await this.jobModel
      .find(query)
      .select(
        'address preferred_date preferred_time_start helper_id is_fixed_price ai_price_suggestion',
      )
      .lean()
      .exec();

    // R7 item 2: lớp chính xác — ẩn đơn quá giờ hẹn hôm nay.
    const pastStartHidden = jobs.filter(j => !isPastStartUnassigned(j as any, now));
    const availabilityFiltered = Boolean(helperProfile?.availability?.enabled);
    const visibleJobs = availabilityFiltered
      ? pastStartHidden.filter(j =>
          this.isAvailableForDate(
            helperProfile?.availability,
            j.preferred_date ?? undefined,
            j.preferred_time_start,
          ),
        )
      : pastStartHidden;

    const groupMap = new Map<
      string,
      {
        district: string;
        city: string;
        open_jobs: number;
        fixed_price_jobs: number;
        ai_priced_jobs: number;
        lats: number[];
        lngs: number[];
      }
    >();

    for (const j of visibleJobs) {
      const district = j.address?.district || 'Chưa rõ';
      const city = j.address?.city || 'Chưa rõ';
      const key = `${district}|${city}`;
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          district,
          city,
          open_jobs: 0,
          fixed_price_jobs: 0,
          ai_priced_jobs: 0,
          lats: [],
          lngs: [],
        });
      }
      const g = groupMap.get(key)!;
      g.open_jobs++;
      if (j.is_fixed_price) g.fixed_price_jobs++;
      if ((j as any).ai_price_suggestion) g.ai_priced_jobs++;
      if (j.address?.location?.coordinates && j.address.location.coordinates.length >= 2) {
        g.lngs.push(j.address.location.coordinates[0]);
        g.lats.push(j.address.location.coordinates[1]);
      }
    }

    const rows = Array.from(groupMap.values())
      .map(g => ({
        district: g.district,
        city: g.city,
        open_jobs: g.open_jobs,
        fixed_price_jobs: g.fixed_price_jobs,
        ai_priced_jobs: g.ai_priced_jobs,
        lat: g.lats.length ? g.lats.reduce((a, b) => a + b, 0) / g.lats.length : null,
        lng: g.lngs.length ? g.lngs.reduce((a, b) => a + b, 0) / g.lngs.length : null,
      }))
      .sort((a, b) => b.open_jobs - a.open_jobs);

    return rows;
  }

  async getHelperJobs(helperId: string, status?: string, page?: number, limit?: number) {
    // R2 + R23 Mục 4: khớp cả lead (helper_id) và thành viên nhóm đã accepted.
    const teamFilter = Types.ObjectId.isValid(helperId)
      ? {
          $or: [
            this.ownerIdFilter('helper_id', helperId),
            {
              team: { $elemMatch: { helper_id: new Types.ObjectId(helperId), status: 'accepted' } },
            },
          ],
        }
      : this.ownerIdFilter('helper_id', helperId);
    const query: Record<string, unknown> = { ...teamFilter };
    if (status) {
      const statuses = status
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      query['status'] = statuses.length > 1 ? { $in: statuses } : statuses[0];
    }

    if (page !== undefined || limit !== undefined) {
      const p = Math.max(1, Number(page) || 1);
      const l = Math.min(50, Math.max(1, Number(limit) || 20));
      const [items, total] = await Promise.all([
        this.jobModel
          .find(query)
          .populate(
            'service_id',
            'name slug icon base_price base_price_min price_range_min pricing_unit',
          )
          .populate('customer_id', 'full_name phone avatar')
          .sort({ created_at: -1 })
          .skip((p - 1) * l)
          .limit(l)
          .exec(),
        this.jobModel.countDocuments(query).exec(),
      ]);
      return {
        items,
        total,
        page: p,
        limit: l,
        total_pages: Math.ceil(total / l),
      };
    }

    return this.jobModel
      .find(query)
      .populate(
        'service_id',
        'name slug icon base_price base_price_min price_range_min pricing_unit',
      )
      .populate('customer_id', 'full_name phone avatar')
      .sort({ created_at: -1 })
      .exec();
  }

  // ─── Get contract for job ─────────────────────────────────────────────────

  async getContract(
    jobId: string,
    requesterId: string,
    isAdmin = false,
  ): Promise<ContractDocument> {
    const contract = await this.contractModel.findOne({ job_id: new Types.ObjectId(jobId) }).exec();
    if (!contract) throw new NotFoundException('Hợp đồng không tồn tại');
    if (
      !isAdmin &&
      contract.customer_id.toString() !== requesterId &&
      contract.helper_id.toString() !== requesterId
    ) {
      const job = await this.jobModel.findById(jobId).select('team').lean().exec();
      const isTeamMember =
        Array.isArray((job as any)?.team) &&
        (job as any).team.some(
          (m: any) => String(m.helper_id) === requesterId && m.status === 'accepted',
        );
      if (!isTeamMember) throw new ForbiddenException();
    }
    return contract;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ĐƠN NHÓM / TEAM JOBS (Roadmap Phase 1 — Feature 5)
  // Lead = job.helper_id. Lead mời thêm thợ (tối đa helpers_needed - 1 người),
  // mỗi member có split_percent (% tiền công). Khi giải ngân escrow, tiền công
  // được chia theo tỉ lệ; lead nhận phần còn lại. Đơn thường (helpers_needed=1)
  // giữ nguyên luồng cũ 100%.
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * H5: Trừ phí sàn đơn tiền mặt trong 1 money transaction — session truyền
   * xuống $inc + ghi giao dịch trong deductCommissionForCashJob, như
   * creditJobPayout làm với creditHelper. Khi DB không hỗ trợ transaction
   * thì runMoneyTransaction chạy thẳng và từng lần $inc vẫn nguyên tử.
   */
  private async deductCashCommission(
    job: JobDocument,
    platformFee: number,
    helperNetEarned: number,
  ): Promise<void> {
    if (!job.helper_id) return;
    const jobId = String(job._id);
    const helperId = String(job.helper_id);
    await this.paymentsService.runMoneyTransaction(async session => {
      await this.paymentsService.deductCommissionForCashJob(
        helperId,
        jobId,
        platformFee,
        helperNetEarned,
        session,
      );
    });
  }

  /**
   * R39: Release real helper payout into `balance` when the job has a verified
   * online/wallet payment (or legacy pre-R39 online payment). Unpaid jobs skip
   * payout without minting money from uncollected funds.
   */
  private async releasePayoutForJob(job: JobDocument, amount: number): Promise<boolean> {
    const jobId = String(job._id);
    const verified =
      ((await this.paymentsService.hasVerifiedWalletPayment?.(jobId)) ?? false) ||
      ((await this.paymentsService.hasSimulatedOnlinePayment?.(jobId)) ?? false);
    if (verified) {
      await this.creditJobPayout(job, amount);
      return true;
    }
    this.logger.warn(
      `P0-2: skipping helper payout for job ${jobId} — no verified payment on record; refusing to mint payout from uncollected money`,
    );
    return false;
  }

  /** Helper dùng chung để chia tiền cho đơn nhóm (hỗ trợ cả thành viên chọn qua báo giá fixed_payout và thành viên do lead mời split_percent) */
  private async distributeTeamPayout(
    job: JobDocument,
    totalAmount: number,
    creditFn: (helperId: string, jobId: string, amount: number, session: any) => Promise<unknown>,
    logLabel: string,
  ): Promise<void> {
    if (!job.helper_id || totalAmount <= 0) return;
    const jobId = String(job._id);
    const acceptedMembers = (job.team ?? []).filter(m => m.status === 'accepted');
    await this.paymentsService.runMoneyTransaction(async session => {
      if (acceptedMembers.length === 0) {
        await creditFn(String(job.helper_id), jobId, totalAmount, session);
        return;
      }
      const quoteMembers = acceptedMembers.filter(
        m => typeof (m as any).fixed_payout === 'number' && (m as any).fixed_payout > 0,
      );
      const splitMembers = acceptedMembers.filter(
        m => !(typeof (m as any).fixed_payout === 'number' && (m as any).fixed_payout > 0),
      );
      let creditedToMembers = 0;
      const totalQuoteFixed = quoteMembers.reduce((s, m) => s + ((m as any).fixed_payout || 0), 0);
      const scale =
        totalQuoteFixed > totalAmount && totalQuoteFixed > 0 ? totalAmount / totalQuoteFixed : 1;
      for (const member of quoteMembers) {
        const share = Math.floor(((member as any).fixed_payout || 0) * scale);
        if (share > 0) {
          await creditFn(String(member.helper_id), jobId, share, session);
          creditedToMembers += share;
        }
      }
      const poolForLeadAndSplit = Math.max(0, totalAmount - creditedToMembers);
      for (const member of splitMembers) {
        const share = Math.floor((poolForLeadAndSplit * member.split_percent) / 100);
        if (share > 0) {
          await creditFn(String(member.helper_id), jobId, share, session);
          creditedToMembers += share;
        }
      }
      const leadShare = totalAmount - creditedToMembers;
      if (leadShare > 0) {
        await creditFn(String(job.helper_id), jobId, leadShare, session);
      }
      this.logger.log(
        `${logLabel} job ${jobId}: total=${totalAmount} members=${creditedToMembers} lead=${leadShare}`,
      );
    });
  }

  /** Cộng tiền vào ví thợ — có chia nhóm nếu job có members đã accept */
  private async creditJobPayout(job: JobDocument, totalAmount: number): Promise<void> {
    await this.distributeTeamPayout(
      job,
      totalAmount,
      (hId, jId, amt, sess) => this.paymentsService.creditHelper(hId, jId, amt, sess),
      'Team payout',
    );
  }

  /** Gắn team_display (tên/avatar từng thành viên + lead) vào job object cho mobile render */
  private async withTeamDisplay(jobObj: any): Promise<any> {
    if (!jobObj) return jobObj;
    const team: any[] = Array.isArray(jobObj.team) ? jobObj.team : [];
    if (!jobObj.helper_id && team.length === 0) return jobObj;
    const ids = new Set<string>();
    if (jobObj.helper_id) ids.add(String((jobObj.helper_id as any)?._id ?? jobObj.helper_id));
    team.forEach(m => ids.add(String(m.helper_id)));
    const profiles = await this.helperModel
      .find({ user_id: { $in: [...ids].map(id => new Types.ObjectId(id)) } })
      .populate('user_id', 'full_name avatar')
      .lean()
      .exec();
    const nameOf = new Map<string, { full_name: string; avatar: string | null }>();
    for (const p of profiles) {
      const u: any = p.user_id;
      if (u?._id)
        nameOf.set(String(u._id), {
          full_name: u.full_name ?? 'Thợ GreenHouse',
          avatar: u.avatar ?? null,
        });
    }
    const memberSplitUsed = team
      .filter(m => m.status !== 'declined')
      .reduce((sum, m) => sum + (m.split_percent ?? 0), 0);
    const leadId = jobObj.helper_id
      ? String((jobObj.helper_id as any)?._id ?? jobObj.helper_id)
      : null;
    jobObj.team_display = [
      ...(leadId
        ? [
            {
              helper_id: leadId,
              full_name: nameOf.get(leadId)?.full_name ?? 'Thợ chính',
              avatar: nameOf.get(leadId)?.avatar ?? null,
              role: 'lead',
              status: 'accepted',
              split_percent: Math.max(0, 100 - memberSplitUsed),
            },
          ]
        : []),
      ...team.map(m => ({
        helper_id: String(m.helper_id),
        full_name: nameOf.get(String(m.helper_id))?.full_name ?? 'Thợ GreenHouse',
        avatar: nameOf.get(String(m.helper_id))?.avatar ?? null,
        role: m.role,
        status: m.status,
        split_percent: m.split_percent,
        ...(typeof m.fixed_payout === 'number' ? { agreed_amount: m.fixed_payout } : {}),
      })),
    ];
    return jobObj;
  }

  private emitTeamUpdate(job: JobDocument) {
    const payload = {
      job_id: String(job._id),
      team: (job.team ?? []).map(m => ({
        helper_id: String(m.helper_id),
        role: m.role,
        status: m.status,
        split_percent: m.split_percent,
      })),
    };
    this.gateway.emitToJob(String(job._id), SOCKET_EVENTS.TEAM_UPDATED, payload);
    this.gateway.emitToUser(String(job.customer_id), SOCKET_EVENTS.TEAM_UPDATED, payload);
    if (job.helper_id) {
      this.gateway.emitToUser(String(job.helper_id), SOCKET_EVENTS.TEAM_UPDATED, payload);
    }
    // B114: phát cho MỌI thành viên trong team (kể cả thợ được mời chưa vào room job)
    const memberIds = new Set((job.team ?? []).map(m => String(m.helper_id)).filter(Boolean));
    for (const memberId of memberIds) {
      this.gateway.emitToUser(memberId, SOCKET_EVENTS.TEAM_UPDATED, payload);
    }
  }

  /** Danh sách lời mời vào nhóm đang chờ của 1 thợ */
  async getMyTeamInvitations(helperId: string) {
    const jobs = await this.jobModel
      .find({
        'team.helper_id': new Types.ObjectId(helperId),
        'team.status': 'invited',
        status: { $nin: [JobStatus.CANCELLED, JobStatus.COMPLETED, JobStatus.REFUNDED] },
      })
      .sort({ created_at: -1 })
      .limit(30)
      .lean()
      .exec();
    // Query trên mảng lồng nhau trả về mọi job có ÍT NHẤT 1 entry khớp →
    // lọc lại chính xác entry của thợ này trong từng job
    return jobs
      .map(job => {
        const entry = (job.team ?? []).find(
          m => String(m.helper_id) === helperId && m.status === 'invited',
        );
        if (!entry) return null;
        return {
          job_id: String(job._id),
          title: job.title,
          status: job.status,
          address_text: (job.address as any)?.full_address,
          scheduled_start: (job as any).scheduled_start,
          helpers_needed: job.helpers_needed ?? 1,
          split_percent: entry.split_percent,
          invited_at: entry.invited_at,
          lead_id: job.helper_id ? String(job.helper_id) : null,
          customer_id: String(job.customer_id),
        };
      })
      .filter(Boolean);
  }

  /** Thợ khả dụng để lead mời vào nhóm (đã duyệt e-KYC, đang online) */
  async getTeamCandidates(jobId: string, leadId: string) {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job not found');
    if (!job.helper_id || String(job.helper_id) !== leadId) {
      throw new ForbiddenException('Chỉ thợ chính (lead) mới được mời thành viên');
    }
    const excluded = new Set<string>([
      leadId,
      String(job.customer_id),
      ...(job.team ?? []).filter(m => m.status !== 'declined').map(m => String(m.helper_id)),
    ]);
    const profiles = await this.helperModel
      .find({
        verification_status: VerificationStatus.APPROVED,
        status: HelperStatus.ONLINE,
        user_id: { $nin: [...excluded].map(id => new Types.ObjectId(id)) },
      })
      .populate('user_id', 'full_name avatar')
      .sort({ rating: -1, completed_jobs: -1 })
      .limit(30)
      .lean()
      .exec();
    return profiles.map(p => ({
      helper_id: String(p.user_id?._id ?? p.user_id),
      full_name: (p.user_id as any)?.full_name ?? 'Thợ GreenHouse',
      avatar: (p.user_id as any)?.avatar ?? null,
      rating: p.rating ?? 0,
      total_reviews: p.total_reviews ?? 0,
      completed_jobs: p.completed_jobs ?? 0,
      skills: p.skills ?? [],
    }));
  }

  async inviteTeamMember(
    jobId: string,
    leadId: string,
    dto: { helper_id: string; split_percent: number },
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job not found');
    if (!job.helper_id || String(job.helper_id) !== leadId) {
      throw new ForbiddenException('Chỉ thợ chính (lead) mới được mời thành viên');
    }
    if ((job.helpers_needed ?? 1) <= 1) {
      throw new BadRequestException('Đơn này không phải đơn nhóm (chỉ cần 1 thợ)');
    }
    const teamStatuses: JobStatus[] = [
      JobStatus.CONFIRMED,
      JobStatus.HELPER_ON_THE_WAY,
      JobStatus.HELPER_ARRIVED,
    ];
    if (!teamStatuses.includes(job.status)) {
      throw new BadRequestException('Chỉ lập nhóm khi đơn đã chốt thợ và chưa bắt đầu làm');
    }
    if (dto.helper_id === leadId || dto.helper_id === String(job.customer_id)) {
      throw new BadRequestException('Không thể mời người này vào nhóm');
    }
    const active = (job.team ?? []).filter(m => m.status !== 'declined');
    if (active.some(m => String(m.helper_id) === dto.helper_id)) {
      throw new BadRequestException('Thợ này đã có trong nhóm hoặc đang chờ phản hồi');
    }
    if (1 + active.length >= (job.helpers_needed ?? 1)) {
      throw new BadRequestException(`Nhóm đã đủ ${job.helpers_needed} thợ cho đơn này`);
    }
    const usedSplit = active.reduce((sum, m) => sum + (m.split_percent ?? 0), 0);
    if (usedSplit + dto.split_percent > 90) {
      throw new BadRequestException(
        `Tổng tỉ lệ chia cho thành viên không vượt quá 90% (lead giữ tối thiểu 10%). Hiện đã dùng ${usedSplit}%.`,
      );
    }
    // P2-24: Kiểm tra thợ được mời: e-KYC, không bị khóa, không bận, không ngoại tuyến, không trùng lịch
    const invitedProfile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(dto.helper_id) })
      .populate('user_id', 'full_name status is_verified')
      .exec();
    if (!invitedProfile || invitedProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new BadRequestException('Thợ được mời chưa hoàn tất xác thực e-KYC');
    }
    const invitedUser = invitedProfile.user_id as any;
    if (invitedUser?.is_verified === false) {
      throw new BadRequestException('Tài khoản thợ chưa được xác minh qua email');
    }
    if (
      invitedUser?.status === UserStatus.SUSPENDED ||
      invitedUser?.status === UserStatus.INACTIVE
    ) {
      throw new BadRequestException('Tài khoản thợ đang bị tạm khoá hoặc ngừng hoạt động');
    }
    if (invitedProfile.status === HelperStatus.BUSY) {
      throw new BadRequestException('Thợ đang bận thực hiện đơn công việc khác');
    }
    if (invitedProfile.status === HelperStatus.OFFLINE) {
      throw new BadRequestException('Thợ hiện đang ngoại tuyến, không thể nhận lời mời');
    }

    await this.checkHelperScheduleConflict(
      dto.helper_id,
      job.preferred_date,
      job.preferred_time_start,
      jobId,
      job.preferred_time_end,
      job.estimated_duration,
    );

    job.team = [
      ...(job.team ?? []),
      {
        helper_id: new Types.ObjectId(dto.helper_id),
        role: 'member' as const,
        status: 'invited' as const,
        split_percent: dto.split_percent,
        invited_at: new Date(),
      },
    ];
    await job.save();

    this.emitTeamUpdate(job);
    this.gateway.emitToUser(dto.helper_id, SOCKET_EVENTS.TEAM_INVITATION, {
      job_id: jobId,
      split_percent: dto.split_percent,
    });
    await this.notificationsService
      .create({
        userId: dto.helper_id,
        type: NOTIFICATION_TYPES.TEAM_INVITATION,
        title: '👥 Lời mời vào nhóm làm việc',
        body: `Bạn được mời tham gia đơn "${job.title}" với tỉ lệ chia tiền công ${dto.split_percent}%.`,
        payload: { job_id: jobId },
      })
      .catch(() => undefined);
    return job;
  }

  async respondTeamInvitation(
    jobId: string,
    helperId: string,
    action: 'accept' | 'decline',
  ): Promise<JobDocument> {
    const job = await this.jobModel.findById(jobId).exec();
    if (!job) throw new NotFoundException('Job not found');
    const entry = (job.team ?? []).find(
      m => String(m.helper_id) === helperId && m.status === 'invited',
    );
    if (!entry) {
      throw new BadRequestException('Không tìm thấy lời mời đang chờ cho đơn này');
    }
    // B59: Chỉ nhận lời mời nhóm khi đơn còn đang hoạt động — đơn đã xong/hủy
    // thì không vào nhóm nữa. Từ chối thì vẫn cho (dọn lời mời cũ).
    if (action === 'accept') {
      const activeStatuses = [
        JobStatus.OPEN,
        JobStatus.RECEIVING_QUOTES,
        JobStatus.QUOTE_SELECTED,
        JobStatus.CONFIRMED,
        JobStatus.HELPER_ON_THE_WAY,
        JobStatus.HELPER_ARRIVED,
        JobStatus.IN_PROGRESS,
        JobStatus.PENDING_REVIEW,
      ];
      if (!activeStatuses.includes(job.status)) {
        throw new BadRequestException(
          'Đơn đã kết thúc hoặc đã hủy, không thể nhận lời mời vào nhóm',
        );
      }
    }
    entry.status = action === 'accept' ? 'accepted' : 'declined';
    entry.responded_at = new Date();
    await job.save();

    if (action === 'accept') {
      // Thành viên vào nhóm chat chung của đơn để trao đổi với khách + lead
      await this.chatService.addParticipantByJob(jobId, helperId).catch(() => undefined);
    }
    this.emitTeamUpdate(job);
    if (job.helper_id) {
      await this.notificationsService
        .create({
          userId: String(job.helper_id),
          type: NOTIFICATION_TYPES.TEAM_INVITATION_RESPONSE,
          title:
            action === 'accept'
              ? '✅ Thành viên đã nhận lời vào nhóm'
              : '❌ Thành viên từ chối lời mời nhóm',
          body: `Đơn "${job.title}": một thợ vừa ${action === 'accept' ? 'đồng ý' : 'từ chối'} tham gia nhóm.`,
          payload: { job_id: jobId },
        })
        .catch(() => undefined);
    }
    return job;
  }

  private haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
}
