import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import {
  SosBackupRequest,
  SosBackupRequestDocument,
  SosBackupStatus,
  SosBackupDecision,
} from './schemas/sos-backup.schema';
import { CreateSosBackupDto, CustomerDecisionDto } from './dto/sos-backup.dto';
import { hungarianMinimize } from './utils/hungarian';
import { Job, JobDocument, Contract, ContractDocument } from '../jobs/schemas/job.schema';
import { HelperProfile, HelperProfileDocument } from '../helpers/schemas/helper-profile.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  HelperPenaltyEvent,
  HelperPenaltyEventDocument,
} from '../helpers/schemas/helper-penalty-event.schema';
import {
  cancellationPenaltyPoints,
  countCancellationsInWindow,
  helperScoreConfigFromEnv,
} from '../helpers/utils/helper-score';
import {
  recordHelperCancellation,
  CancellationScoreSummary,
} from '../helpers/utils/record-cancellation';
import { removeCancellationTimestamp } from '../helpers/utils/remove-cancellation';
import { AppGateway } from '../chat/app.gateway';
import { ChatService } from '../chat/chat.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { VouchersService } from '../vouchers/vouchers.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import {
  ContractStatus,
  HelperStatus,
  JobStatus,
  PaymentStatus,
  VerificationStatus,
} from '@homemate/types';
import { NOTIFICATION_TYPES, SOCKET_EVENTS } from '@homemate/constants';

/** Các trạng thái đơn mà thợ đang thực sự "giữ" đơn — được phép SOS và được phép thay người */
const ACTIVE_JOB_STATUSES: JobStatus[] = [
  JobStatus.CONFIRMED,
  JobStatus.HELPER_ON_THE_WAY,
  JobStatus.HELPER_ARRIVED,
  JobStatus.IN_PROGRESS,
];

interface CandidateInfo {
  helperId: string;
  cost: number;
  distanceKm: number;
  penaltyPoints: number;
  rating: number;
  completedJobs: number;
  activeJobs: number;
}

@Injectable()
export class SosBackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SosBackupService.name);
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  /** Mutex theo từng thợ khi accept — chống 1 thợ thắng 2 SOS cùng lúc */
  private acceptLocks = new Map<string, Promise<unknown>>();

  constructor(
    @InjectModel(SosBackupRequest.name)
    private readonly sosModel: Model<SosBackupRequestDocument>,
    @InjectModel(Job.name) private readonly jobModel: Model<JobDocument>,
    @InjectModel(Contract.name) private readonly contractModel: Model<ContractDocument>,
    @InjectModel(HelperProfile.name)
    private readonly helperModel: Model<HelperProfileDocument>,
    @InjectModel(HelperPenaltyEvent.name)
    private readonly penaltyEventModel: Model<HelperPenaltyEventDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly gateway: AppGateway,
    private readonly chatService: ChatService,
    private readonly notificationsService: NotificationsService,
    private readonly paymentsService: PaymentsService,
    private readonly vouchersService: VouchersService,
    private readonly loyaltyService: LoyaltyService,
    private readonly configService: ConfigService,
  ) {}

  // ─── Config (env, có mặc định an toàn) ──────────────────────────────────────
  // SOS_BACKUP_CUSTOMER_DECISION_TTL_SECONDS  — hạn khách quyết định (mặc định 300 = 5 phút)
  // SOS_BACKUP_DECISION_REMINDER_SECONDS      — mốc gửi 1 lần nhắc (mặc định 150 = giữa hạn)
  // SOS_BACKUP_ON_DECISION_TIMEOUT            — 'cancel_job' (mặc định) | 'accept_replacement'
  // SOS_BACKUP_BROADCAST_TTL_SECONDS          — tổng thời gian phát sóng tìm người thay (mặc định 240 = 4 phút)
  // SOS_BACKUP_WAVE_SIZE                      — số thợ mỗi đợt mời (mặc định 5)
  // SOS_BACKUP_WAVE_INTERVAL_SECONDS          — giãn cách leo thang đợt mời (mặc định 60)
  // SOS_BACKUP_MAX_DISTANCE_KM                — bán kính ứng viên đợt 1 (mặc định 30km); F13 mở rộng theo đợt: 30 → 50 → 100km
  // SOS_BACKUP_LOCATION_MAX_AGE_MINUTES       — độ tươi tối đa của vị trí GPS (mặc định 120 phút)
  private cfgNum(key: string, def: number): number {
    const raw = this.configService.get<string>(key) ?? process.env[key];
    const n = raw == null ? Number.NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : def;
  }
  private get decisionTtlMs(): number {
    return this.cfgNum('SOS_BACKUP_CUSTOMER_DECISION_TTL_SECONDS', 300) * 1000;
  }
  private get decisionReminderMs(): number {
    return this.cfgNum('SOS_BACKUP_DECISION_REMINDER_SECONDS', 150) * 1000;
  }
  private get broadcastTtlMs(): number {
    // B66: 360s — 3 đợt phát ở phút 0/2/4 + 2 phút cho đợt cuối trả lời
    return this.cfgNum('SOS_BACKUP_BROADCAST_TTL_SECONDS', 360) * 1000;
  }
  private get waveSize(): number {
    return Math.max(1, Math.floor(this.cfgNum('SOS_BACKUP_WAVE_SIZE', 5)));
  }
  private get waveIntervalMs(): number {
    // B66: mỗi đợt phát cách nhau 2 phút
    return this.cfgNum('SOS_BACKUP_WAVE_INTERVAL_SECONDS', 120) * 1000;
  }
  /** B66: Tối đa 3 đợt phát sóng cho 1 lần SOS (env SOS_BACKUP_MAX_WAVES) */
  private get maxWaves(): number {
    return Math.max(1, Math.floor(this.cfgNum('SOS_BACKUP_MAX_WAVES', 3)));
  }
  private get maxDistanceKm(): number {
    return this.cfgNum('SOS_BACKUP_MAX_DISTANCE_KM', 30);
  }
  /**
   * F13: bán kính ứng viên mở rộng theo từng đợt mời — đợt 1 = cấu hình
   * SOS_BACKUP_MAX_DISTANCE_KM (mặc định 30km), đợt 2 = 50km, đợt 3+ = 100km.
   */
  private waveRadiusKm(wave: number): number {
    const steps = [this.maxDistanceKm, 50, 100];
    const upto = steps.slice(0, Math.min(Math.max(1, wave), steps.length));
    return Math.max(...upto);
  }
  private get locationMaxAgeMs(): number {
    return this.cfgNum('SOS_BACKUP_LOCATION_MAX_AGE_MINUTES', 120) * 60_000; // H22: Mặc định 120 phút (2 giờ) cho đơn cứu hộ SOS khẩn cấp
  }
  /** R22 Mục 2: Ngưỡng hoạt động gần đây cho thợ đang OFFLINE (mặc định 24 giờ) */
  private get recentActiveMaxMs(): number {
    return this.cfgNum('SOS_BACKUP_RECENT_ACTIVE_HOURS', 24) * 3600_000;
  }
  /** Trọng số điểm phạt hủy đơn trong chi phí Hungarian (env SOS_BACKUP_COST_PENALTY_WEIGHT, mặc định 2) */
  private get penaltyCostWeight(): number {
    return this.cfgNum('SOS_BACKUP_COST_PENALTY_WEIGHT', 2);
  }
  private get onDecisionTimeout(): SosBackupDecision {
    const raw =
      this.configService.get<string>('SOS_BACKUP_ON_DECISION_TIMEOUT') ??
      process.env['SOS_BACKUP_ON_DECISION_TIMEOUT'];
    return raw === 'accept_replacement'
      ? SosBackupDecision.ACCEPT_REPLACEMENT
      : SosBackupDecision.CANCEL_JOB;
  }

  // ─── Vòng đời sweep: nhắc quyết định / quá hạn quyết định / leo thang đợt / hết hạn phát sóng ──
  onModuleInit() {
    const timer = setInterval(() => {
      void this.sweep().catch(err =>
        this.logger.error(`SOS sweep failed: ${(err as Error).message}`),
      );
    }, 15_000);
    (timer as unknown as { unref?: () => void }).unref?.();
    this.sweepTimer = timer;
    // Chạy ngay 1 vòng để khôi phục các yêu cầu tồn đọng sau khi server restart
    void this.sweep().catch(() => undefined);
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 1) Thợ tạo SOS → CHỈ chuyển sang chờ khách quyết định, CHƯA phát sóng
  // ═══════════════════════════════════════════════════════════════════════════
  async createSos(helperId: string, jobId: string, dto: CreateSosBackupDto) {
    if (!Types.ObjectId.isValid(jobId)) throw new BadRequestException('job_id không hợp lệ');

    // H6 & K13(c): Thợ phải được xác minh danh tính (falsy check — doc cũ thiếu trường hoặc is_verified=false đều bị chặn)
    const helperUser = await this.userModel.findById(helperId).select('is_verified').lean();
    if (!helperUser || !helperUser.is_verified) {
      throw new ForbiddenException('Tài khoản người giúp việc chưa được xác minh danh tính');
    }

    const job = await this.jobModel.findById(jobId).populate('service_id', 'name slug').exec();
    if (!job) throw new NotFoundException('Job không tồn tại');
    if (job.helper_id?.toString() !== helperId) {
      throw new ForbiddenException('Chỉ thợ đang giữ đơn mới có thể gửi SOS cho đơn này');
    }
    if (!ACTIVE_JOB_STATUSES.includes(job.status)) {
      throw new BadRequestException('Đơn không ở trạng thái đang thực hiện nên không thể SOS');
    }
    const acceptedMembers = (job.team ?? []).filter(
      m => m.status === 'accepted' && m.helper_id.toString() !== helperId,
    );
    if (acceptedMembers.length > 0) {
      throw new BadRequestException(
        'Đơn nhóm đang có thành viên khác — SOS thay người chưa hỗ trợ đơn nhóm',
      );
    }

    const existing = await this.sosModel
      .findOne({
        job_id: job._id,
        status: { $in: [SosBackupStatus.AWAITING_CUSTOMER, SosBackupStatus.PENDING] },
      })
      .exec();
    if (existing) {
      throw new ConflictException('Đơn này đang có một yêu cầu SOS chưa xử lý xong');
    }

    const contract = await this.contractModel
      .findOne({ job_id: job._id })
      .select('helper_receives')
      .lean()
      .exec();

    const service = job.service_id as unknown as { _id?: Types.ObjectId; name?: string };
    const serviceId = service?._id ?? (job.service_id as unknown as Types.ObjectId);
    const now = new Date();
    let sos: SosBackupRequestDocument;
    try {
      sos = await this.sosModel.create({
        job_id: job._id,
        customer_id: job.customer_id,
        original_helper_id: new Types.ObjectId(helperId),
        service_id: serviceId,
        reason: dto.reason,
        reason_note: dto.note,
        photo_urls: (dto.photo_urls ?? []).filter(u => typeof u === 'string' && u).slice(0, 4),
        status: SosBackupStatus.AWAITING_CUSTOMER,
        decision_deadline: new Date(now.getTime() + this.decisionTtlMs),
        job_title: job.title,
        service_name: service?.name,
        district: job.address?.district,
        city: job.address?.city,
        helper_payout: contract?.helper_receives,
        candidates: [],
      });
    } catch (err) {
      if ((err as { code?: number })?.code === 11000) {
        throw new ConflictException('Đơn này đang có một yêu cầu SOS chưa xử lý xong');
      }
      throw err;
    }

    // Báo khách NGAY: popup qua socket + thông báo bền (notification).
    // Chưa hề phát sóng cho thợ dự phòng ở bước này — phải chờ khách đồng ý.
    const payload = this.decisionPayload(sos);
    this.gateway.emitToUser(
      String(job.customer_id),
      SOCKET_EVENTS.SOS_BACKUP_DECISION_REQUESTED,
      payload,
    );
    await this.notificationsService
      .create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.SOS_BACKUP_DECISION_REQUEST,
        title: 'Người giúp việc có sự cố khẩn cấp',
        body: `Người giúp việc của đơn "${job.title}" gặp sự cố và không thể tiếp tục. Vui lòng chọn đổi người khác (giữ nguyên giá) hoặc hủy đơn (hoàn tiền 100%).`,
        payload: { job_id: jobId, sos_id: String(sos._id) },
      })
      .catch(() => undefined);

    // Điểm hiệu suất: 1 lần SOS = 1 lần thợ không thể hoàn thành đơn → tính vào
    // cửa sổ hủy 7 ngày như hủy đơn thường (bất kể khách chọn đổi người hay hủy
    // đơn sau đó). Đây là điểm UY TÍN, khác với "không bị phạt" của SOS (không
    // tính late-cancel/risk cho chính đơn này). Lỗi ghi điểm không chặn SOS.
    let cancellationScore: CancellationScoreSummary | null = null;
    try {
      cancellationScore = await recordHelperCancellation({
        helperModel: this.helperModel,
        penaltyEventModel: this.penaltyEventModel,
        jobModel: this.jobModel,
        helperId,
        source: 'sos_initiation',
        jobId,
        sosId: String(sos._id),
        envGet: key => this.configService.get<string>(key) ?? process.env[key],
      });
    } catch (err) {
      this.logger.warn(
        `recordHelperCancellation (SOS) failed for helper ${helperId}: ${(err as Error).message}`,
      );
    }

    return {
      ...this.serialize(sos),
      // Cho app hiển thị cảnh báo khi thợ gần/vượt ngưỡng hủy (approaching | penalized)
      cancellation_score: cancellationScore,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2) Khách quyết định: đổi người (mới bắt đầu ghép Hungarian + phát sóng) / hủy đơn
  // ═══════════════════════════════════════════════════════════════════════════
  async customerDecision(customerId: string, sosId: string, dto: CustomerDecisionDto) {
    if (!Types.ObjectId.isValid(sosId)) throw new BadRequestException('sos_id không hợp lệ');
    const sos = await this.sosModel.findById(sosId).exec();
    if (!sos) throw new NotFoundException('Yêu cầu SOS không tồn tại');
    if (sos.customer_id.toString() !== customerId) throw new ForbiddenException();

    const now = new Date();
    // Claim nguyên tử bước quyết định: chỉ 1 request thắng, tránh khách bấm 2 lần / 2 thiết bị
    const claimed = await this.sosModel
      .findOneAndUpdate(
        { _id: sos._id, status: SosBackupStatus.AWAITING_CUSTOMER },
        {
          $set: {
            customer_decision: dto.decision,
            decided_by: 'customer',
            decided_at: now,
            status:
              dto.decision === SosBackupDecision.ACCEPT_REPLACEMENT
                ? SosBackupStatus.PENDING
                : SosBackupStatus.CUSTOMER_CANCELLED,
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) {
      throw new ConflictException('Yêu cầu SOS này đã được xử lý hoặc đã hết hạn chờ quyết định');
    }

    if (dto.decision === SosBackupDecision.ACCEPT_REPLACEMENT) {
      await this.beginBroadcast(claimed);
    } else {
      await this.cancelJobWithSosPolicy(claimed, 'customer');
    }
    return this.serialize(claimed);
  }

  /** Xử lý khi khách quá hạn không quyết định — mặc định cấu hình: hủy đơn + hoàn tiền */
  private async handleDecisionTimeout(sos: SosBackupRequestDocument) {
    const decision = this.onDecisionTimeout;
    const now = new Date();
    const claimed = await this.sosModel
      .findOneAndUpdate(
        { _id: sos._id, status: SosBackupStatus.AWAITING_CUSTOMER },
        {
          $set: {
            customer_decision: decision,
            decided_by: 'timeout_default',
            decided_at: now,
            status:
              decision === SosBackupDecision.ACCEPT_REPLACEMENT
                ? SosBackupStatus.PENDING
                : SosBackupStatus.DECISION_TIMEOUT,
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) return; // đã có luồng khác xử lý

    this.logger.warn(
      `SOS ${String(sos._id)}: khách không quyết định trong hạn → áp dụng mặc định "${decision}"`,
    );
    if (decision === SosBackupDecision.ACCEPT_REPLACEMENT) {
      await this.beginBroadcast(claimed);
    } else {
      await this.cancelJobWithSosPolicy(claimed, 'timeout');
    }
  }

  /**
   * Hủy đơn theo chính sách SOS: khách được hoàn 100% số tiền THỰC TRẢ (nếu đã
   * trả online), thợ gốc được giải phóng và KHÔNG bị tính phạt (không đụng vào
   * late_cancellation_count / risk_score / cancellation_rate), hợp đồng hủy.
   * Lưu ý: trạng thái HELPER_ARRIVED / IN_PROGRESS không có cạnh → CANCELLED
   * trong state machine thường; chính sách SOS cho phép ép hủy vì thợ không
   * thể tiếp tục và khách đã đồng ý (hoặc quá hạn theo cấu hình mặc định).
   *
   * `by` phân biệt đúng nguyên nhân hủy — R12-21: hết hạn tìm thợ thay thế
   * (rematch_expired) KHÔNG được ghi nhận là "khách không phản hồi trong hạn"
   * (timeout); khách đã phản hồi đúng hạn (chọn đổi người) nhưng không tìm
   * được thợ thay.
   */
  private async cancelJobWithSosPolicy(
    sos: SosBackupRequestDocument,
    by: 'customer' | 'timeout' | 'rematch_expired',
  ): Promise<{ refundFailed: boolean; refundAmount: number; isCashPaid: boolean }> {
    const jobId = String(sos.job_id);
    const job = await this.jobModel.findById(sos.job_id).exec();
    if (!job) return { refundFailed: false, refundAmount: 0, isCashPaid: false };

    let refundAmount = 0;
    let refundFailed = false;
    const contract = await this.contractModel.findOne({ job_id: job._id }).exec();
    if (job.payment_method !== 'cash' && contract && contract.total_price > 0) {
      // R11 (M6 + L3): hoàn theo số tiền THỰC THU, không gate trên cờ
      // payment_status. Chấp nhận phụ lục tăng giá đưa đơn PAID về UNPAID
      // trong khi tiền gốc vẫn đang giữ — gate cũ làm SOS hủy trong cửa sổ
      // đó hoàn 0₫ và không gắn cờ retry. Net theo hợp đồng có thể lớn hơn
      // số thực thu sau phụ lục nên lấy min() để không hoàn nhiều hơn đã thu.
      const contractNetPaid = Math.max(
        0,
        contract.total_price - (job.discount_amount || 0) - (job.loyalty_discount_amount || 0),
      );
      const actuallyPaidRaw =
        typeof this.paymentsService?.getTotalPaidForJob === 'function'
          ? await this.paymentsService.getTotalPaidForJob(jobId)
          : contractNetPaid;
      // Review R11: Math.min lan NaN → hoàn 0₫ lặng lẽ nếu có stub lạ; fallback về net.
      const actuallyPaid = Number.isFinite(actuallyPaidRaw) ? actuallyPaidRaw : contractNetPaid;
      refundAmount = Math.min(contractNetPaid, Math.max(0, actuallyPaid));
      // R12-21: lý do hoàn tiền theo đúng nguyên nhân hủy — hết hạn tìm thợ
      // thay thế là 'rematch_expired', KHÔNG phải 'timeout' (khách không phản hồi).
      const sosCancelReason =
        by === 'customer'
          ? 'Hủy đơn do thợ gặp sự cố (SOS) — khách chọn hủy'
          : by === 'rematch_expired'
            ? 'Hủy đơn do thợ gặp sự cố (SOS) — hết hạn tìm thợ thay thế'
            : 'Hủy đơn do thợ gặp sự cố (SOS) — khách không phản hồi trong hạn';
      if (refundAmount > 0) {
        try {
          await this.paymentsService.refundCustomer(
            String(job.customer_id),
            jobId,
            refundAmount,
            sosCancelReason,
          );
          job.payment_status = PaymentStatus.REFUNDED;
        } catch (err) {
          refundFailed = true;
          // Hoàn tiền lỗi KHÔNG được chặn việc hủy (thợ không thể tiếp tục) —
          // gắn cờ admin đối soát ví thủ công.
          this.logger.error(
            `SOS refund failed for job ${jobId}: ${(err as Error).message} — flagging admin`,
          );
          await this.sosModel
            .updateOne(
              { _id: sos._id },
              {
                $set: {
                  admin_attention: true,
                  admin_note: `Hoàn tiền tự động thất bại (${refundAmount.toLocaleString('vi-VN')}₫) — cần đối soát ví thủ công`,
                },
              },
            )
            .exec();
          // P1-4: Thiết lập cờ refund_pending_retry để sweep 5 phút tự thử lại
          job.refund_pending_retry = true;
          job.refund_retry_count = 0;
          job.refund_pending_amount = refundAmount;
          job.refund_pending_reason = sosCancelReason;
        }
      }
    }

    if (contract && contract.status !== ContractStatus.CANCELLED) {
      contract.status = ContractStatus.CANCELLED;
      await contract.save();
    }

    // R11 (LM1): đơn tiền mặt ĐÃ thu tiền thì không có khoản hoàn ví nào —
    // tiền mặt đang ở tay thợ, phải đối soát trực tiếp giữa khách và thợ.
    // Nhắn rõ ở event + thông báo hai bên để khách không tưởng sẽ có hoàn
    // tiền vào ví. Đơn cash chưa thu tiền (UNPAID) thì không có gì để đối soát.
    const isCashPaid = job.payment_method === 'cash' && job.payment_status === PaymentStatus.PAID;
    const cashSettlementNote = isCashPaid
      ? ' Tiền mặt khách đã trả cần đối soát trực tiếp với thợ.'
      : '';

    const previousStatus = job.status;
    job.status = JobStatus.CANCELLED;
    // R12-21: lý do hủy ghi đúng nguyên nhân — 'rematch_expired' (khách đã
    // chọn đổi người đúng hạn nhưng hết hạn tìm thợ thay) khác 'timeout'
    // (khách không phản hồi trong hạn).
    job.cancellation_reason =
      by === 'customer'
        ? 'sos_backup: khách chọn hủy đơn sau khi thợ báo sự cố'
        : by === 'rematch_expired'
          ? 'sos_backup: hết hạn tìm thợ thay thế — hủy theo chính sách SOS'
          : 'sos_backup: khách không phản hồi trong hạn — hủy theo chính sách mặc định';
    job.cancelled_by = job.customer_id;
    job.live_helper_location = undefined;
    job.events.push({
      status: JobStatus.CANCELLED,
      note:
        by === 'customer'
          ? `SOS Backup: khách đồng ý hủy đơn (trạng thái trước: ${previousStatus}), hoàn tiền ${refundAmount.toLocaleString('vi-VN')}₫, thợ không bị phạt${cashSettlementNote}`
          : by === 'rematch_expired'
            ? `SOS Backup: hết hạn tìm thợ thay thế → hủy đơn, hoàn tiền ${refundAmount.toLocaleString('vi-VN')}₫, thợ không bị phạt${cashSettlementNote}`
            : `SOS Backup: quá hạn chờ khách quyết định → hủy đơn theo mặc định, hoàn tiền ${refundAmount.toLocaleString('vi-VN')}₫, thợ không bị phạt${cashSettlementNote}`,
      actor_id: job.customer_id,
      actor_role: by === 'customer' ? 'customer' : 'system',
      timestamp: new Date(),
    });
    await job.save();

    // Giải phóng thợ gốc (BUSY → ONLINE), tuyệt đối không tính phạt
    await this.setHelperBusy(String(sos.original_helper_id), false);
    await this.sosModel
      .updateOne(
        { _id: sos._id },
        {
          $set: {
            refund_amount: refundAmount,
            resolved_at: new Date(),
            original_helper_released: true,
          },
        },
      )
      .exec();
    // R12-23: cập nhật trạng thái hồ sơ SOS về giá trị kết thúc tương ứng
    // với nguyên nhân hủy khi hồ sơ còn đang hoạt động (các luồng gọi đã
    // claim trạng thái trước đó, đây là chốt chặn phòng khi có luồng gọi mới
    // quên claim — hồ sơ không được ở lại "Đang xử lý" sau khi đã hủy đơn).
    await this.sosModel
      .updateOne(
        {
          _id: sos._id,
          status: { $in: [SosBackupStatus.AWAITING_CUSTOMER, SosBackupStatus.PENDING] },
        },
        {
          $set: {
            status:
              by === 'customer'
                ? SosBackupStatus.CUSTOMER_CANCELLED
                : by === 'rematch_expired'
                  ? SosBackupStatus.EXPIRED
                  : SosBackupStatus.DECISION_TIMEOUT,
          },
        },
      )
      .exec();

    // Khôi phục quyền lợi khách (voucher + điểm loyalty đã trừ lúc thanh
    // toán) — việc PHỤ, best-effort: chạy sau khi hủy + hoàn tiền đã xong,
    // lỗi ở đây không bao giờ được lật ngược quyết định hủy.
    await this.restoreJobBenefitsOnSosCancel(job).catch(err =>
      this.logger.error(`SOS benefits restore failed for job ${jobId}: ${(err as Error).message}`),
    );

    const decidedPayload = {
      sos_id: String(sos._id),
      job_id: jobId,
      decision: SosBackupDecision.CANCEL_JOB,
      decided_by:
        by === 'customer'
          ? 'customer'
          : by === 'rematch_expired'
            ? 'rematch_expired'
            : 'timeout_default',
      refund_amount: refundAmount,
    };
    this.gateway.emitToUser(
      String(sos.original_helper_id),
      SOCKET_EVENTS.SOS_BACKUP_DECIDED,
      decidedPayload,
    );
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.SOS_BACKUP_DECIDED, decidedPayload);
    this.gateway.emitToJob(jobId, SOCKET_EVENTS.JOB_CANCELLED, {
      job_id: jobId,
      cancelled_by: 'sos_backup',
      reason: job.cancellation_reason,
    });

    await this.notificationsService
      .create({
        userId: String(sos.original_helper_id),
        type: NOTIFICATION_TYPES.SOS_BACKUP_JOB_CANCELLED,
        title: 'Đơn đã hủy — bạn được giải phóng',
        body:
          by === 'customer'
            ? `Khách hàng đã chọn hủy đơn "${sos.job_title}" sau yêu cầu SOS của bạn. Bạn không bị tính phạt cho lần hủy này.${isCashPaid ? ' Nếu bạn đã nhận tiền mặt của khách, vui lòng trả lại trực tiếp cho khách.' : ''}`
            : by === 'rematch_expired'
              ? `Đơn "${sos.job_title}" đã tự động hủy do hết hạn tìm thợ thay thế. Bạn không bị tính phạt cho lần hủy này.${isCashPaid ? ' Nếu bạn đã nhận tiền mặt của khách, vui lòng trả lại trực tiếp cho khách.' : ''}`
              : `Đơn "${sos.job_title}" đã tự động hủy do khách không phản hồi yêu cầu SOS trong thời hạn. Bạn không bị tính phạt cho lần hủy này.${isCashPaid ? ' Nếu bạn đã nhận tiền mặt của khách, vui lòng trả lại trực tiếp cho khách.' : ''}`,
        payload: { job_id: jobId, sos_id: String(sos._id) },
      })
      .catch(() => undefined);

    // R12-22: tiêu đề + nội dung phải phản ánh đúng số tiền THỰC HOÀN —
    // đơn chưa từng trả tiền (refundAmount = 0) thì KHÔNG được ghi "đã hoàn
    // tiền" (tiêu đề cũ 'Đơn đã hủy & hoàn tiền theo chính sách SOS' hiện cả
    // khi hoàn 0₫). Đơn tiền mặt đã thu thì đã có nhánh riêng (đối soát
    // trực tiếp, không hoàn ví).
    await this.notificationsService
      .create({
        userId: String(job.customer_id),
        type: NOTIFICATION_TYPES.SOS_BACKUP_JOB_CANCELLED,
        title: refundFailed
          ? 'Đơn đã hủy — Khoản hoàn tiền đang chờ đối soát'
          : refundAmount > 0
            ? 'Đơn đã hủy & hoàn tiền theo chính sách SOS'
            : 'Đơn đã hủy theo chính sách SOS',
        body: refundFailed
          ? `Đơn "${sos.job_title}" đã hủy. Khoản hoàn ${refundAmount.toLocaleString('vi-VN')}₫ đang chờ quản trị viên đối soát ví thủ công.`
          : isCashPaid
            ? `Đơn "${sos.job_title}" đã hủy. Bạn đã trả tiền mặt cho thợ — vui lòng liên hệ trực tiếp với thợ để nhận lại số tiền mặt đã trả.`
            : refundAmount > 0
              ? `Đơn "${sos.job_title}" đã hủy. ${refundAmount.toLocaleString('vi-VN')}₫ đã được hoàn vào ví của bạn.`
              : `Đơn "${sos.job_title}" đã hủy theo chính sách SOS. Bạn chưa thanh toán đơn này nên không có khoản hoàn tiền.`,
        payload: { job_id: jobId, sos_id: String(sos._id) },
      })
      .catch(() => undefined);

    return { refundFailed, refundAmount, isCashPaid };
  }

  /**
   * Khôi phục quyền lợi khách khi hủy đơn theo chính sách SOS: trả lượt
   * voucher (VouchersService.restoreForJob) + hoàn điểm loyalty
   * (LoyaltyService.reverseRedeemForJob). Chỉ áp dụng khi lúc thanh toán đơn
   * THẬT SỰ đã ghi nhận lượt/điểm — không có bản ghi thì từng service tự
   * no-op, nên gọi vô điều kiện cho mọi đơn hủy SOS.
   *
   * Chống khôi phục 2 lần, 2 lớp:
   *  1. Cờ job.benefits_restored_at được claim bằng findOneAndUpdate nguyên
   *     tử (chỉ khi cờ đang trống) — luồng hủy nào đến sau thấy cờ đã có thì
   *     dừng ngay, không gọi xuống service nữa.
   *  2. Chính 2 service khôi phục cũng idempotent (lật trạng thái redemption /
   *     kiểm tra giao dịch 'reversal' đã tồn tại).
   * Từng service được bọc try/catch riêng: lỗi trả voucher không chặn hoàn
   * điểm và ngược lại; lỗi chỉ được log để đối soát, không ném ra ngoài.
   */
  private async restoreJobBenefitsOnSosCancel(job: JobDocument): Promise<void> {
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
    try {
      const v = await this.vouchersService.restoreForJob(customerId, jobId);
      if (v.restored) {
        restored.push(
          `voucher ${v.code ?? ''} (+1 lượt, giảm ${v.discount_amount.toLocaleString('vi-VN')}₫)`,
        );
      }
    } catch (err) {
      this.logger.error(`SOS voucher restore failed for job ${jobId}: ${(err as Error).message}`);
    }

    try {
      const l = await this.loyaltyService.reverseRedeemForJob(customerId, jobId);
      if (l && l.points_restored > 0) {
        restored.push(`${l.points_restored} điểm loyalty`);
      }
    } catch (err) {
      this.logger.error(`SOS loyalty restore failed for job ${jobId}: ${(err as Error).message}`);
    }

    if (restored.length > 0) {
      this.logger.log(
        `SOS cancel job ${jobId}: đã khôi phục quyền lợi cho khách — ${restored.join(' + ')}`,
      );
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3) Phát sóng tìm người thay (chỉ chạy SAU khi khách đã đồng ý đổi người)
  // ═══════════════════════════════════════════════════════════════════════════

  /** Bắt đầu giai đoạn phát sóng: tính ứng viên, chạy Hungarian toàn cục, mời đợt 1 */
  private async beginBroadcast(sos: SosBackupRequestDocument): Promise<void> {
    const now = new Date();
    await this.sosModel
      .updateOne(
        { _id: sos._id },
        {
          $set: {
            expires_at: new Date(now.getTime() + this.broadcastTtlMs),
            wave_started_at: now,
          },
        },
      )
      .exec();
    sos.expires_at = new Date(now.getTime() + this.broadcastTtlMs);
    sos.wave_started_at = now;

    // Báo thợ gốc: khách đã đồng ý đổi người → đang tìm người thay
    const decidedPayload = {
      sos_id: String(sos._id),
      job_id: String(sos.job_id),
      decision: SosBackupDecision.ACCEPT_REPLACEMENT,
      decided_by: sos.decided_by ?? 'customer',
    };
    this.gateway.emitToUser(
      String(sos.original_helper_id),
      SOCKET_EVENTS.SOS_BACKUP_DECIDED,
      decidedPayload,
    );
    this.gateway.emitToJob(String(sos.job_id), SOCKET_EVENTS.SOS_BACKUP_DECIDED, decidedPayload);

    // Cập nhật trạng thái bền trên job: đang tìm thợ thay thế (SOS Backup)
    try {
      const job = await this.jobModel.findById(sos.job_id).exec();
      if (job) {
        (job as any).sos_backup_searching = true;
        job.events.push({
          status: job.status,
          note: 'Khách hàng đã đồng ý đổi người (SOS Backup). Hệ thống đang phát sóng tìm thợ thay thế phù hợp...',
          actor_id: job.customer_id,
          actor_role: 'customer',
          timestamp: now,
        });
        job.markModified('events');
        await job.save();
      }
    } catch (jobErr) {
      this.logger.warn(
        `Failed to update job events on SOS beginBroadcast: ${(jobErr as Error).message}`,
      );
    }

    await this.inviteWave(sos, 1);
  }

  /**
   * Chạy Hungarian trên TẤT CẢ SOS đang phát sóng (gồm cả sos hiện tại):
   * hàng = đơn SOS, cột = hợp nhất ứng viên, ô = chi phí (Infinity nếu thợ
   * không đủ điều kiện cho đơn đó). Trả về ghép tối ưu toàn cục cho từng SOS.
   */
  private async runGlobalMatching(
    focusSos: SosBackupRequestDocument,
    focusWave = 1,
  ): Promise<Map<string, { pool: CandidateInfo[]; optimalHelperId?: string }>> {
    const pendings = await this.sosModel
      .find({
        status: SosBackupStatus.PENDING,
        _id: { $ne: focusSos._id },
      })
      .exec();
    const all = [focusSos, ...pendings];

    const jobs = await this.jobModel.find({ _id: { $in: all.map(s => s.job_id) } }).exec();
    const jobById = new Map(jobs.map(j => [String(j._id), j]));

    const pools = new Map<string, CandidateInfo[]>();
    const helperIds = new Set<string>();
    for (const s of all) {
      const job = jobById.get(String(s.job_id));
      if (!job) {
        pools.set(String(s._id), []);
        continue;
      }
      // F13: mỗi SOS dùng bán kính theo đợt mời hiện tại của chính nó —
      // đợt sau mở rộng hơn (30 → 50 → 100km) để tìm được thợ ở xa.
      const wave = s._id.equals(focusSos._id) ? focusWave : s.current_wave || 1;
      const pool = await this.computeCandidatePool(job, s, this.waveRadiusKm(wave));
      pools.set(String(s._id), pool);
      pool.forEach(c => helperIds.add(c.helperId));
    }

    const helpers = [...helperIds];
    const result = new Map<string, { pool: CandidateInfo[]; optimalHelperId?: string }>();
    if (helpers.length === 0) {
      for (const s of all) result.set(String(s._id), { pool: pools.get(String(s._id)) ?? [] });
      return result;
    }

    const matrix: number[][] = all.map(s => {
      const pool = pools.get(String(s._id)) ?? [];
      const byHelper = new Map(pool.map(c => [c.helperId, c.cost]));
      return helpers.map(h => byHelper.get(h) ?? Number.POSITIVE_INFINITY);
    });
    const { pairs } = hungarianMinimize(matrix);
    const optimalBySos = new Map<string, string>();
    for (const pair of pairs) {
      optimalBySos.set(String(all[pair.row]._id), helpers[pair.col]);
    }
    for (const s of all) {
      result.set(String(s._id), {
        pool: pools.get(String(s._id)) ?? [],
        optimalHelperId: optimalBySos.get(String(s._id)),
      });
    }
    return result;
  }

  /**
   * Mời 1 đợt thợ cho 1 SOS: thợ tối ưu (Hungarian) của chính SOS này được ưu
   * tiên đầu tiên; các suất còn lại lấy theo chi phí tăng dần, LOẠI những thợ
   * đang là ghép tối ưu của SOS khác (họ nhận popup của SOS kia trước).
   */
  private async inviteWave(sos: SosBackupRequestDocument, wave: number): Promise<void> {
    // B66: Tối đa 3 đợt phát — quá giới hạn thì không mời thêm
    if (wave > this.maxWaves) return;
    const matching = await this.runGlobalMatching(sos, wave);
    const mine = matching.get(String(sos._id));
    if (!mine) return;
    const optimalOfOthers = new Set(
      [...matching.entries()]
        .filter(([sosId]) => sosId !== String(sos._id))
        .map(([, v]) => v.optimalHelperId)
        .filter((v): v is string => !!v),
    );

    const alreadyInvited = new Set(
      sos.candidates.filter(c => c.wave > 0).map(c => String(c.helper_id)),
    );
    const declined = new Set(
      sos.candidates.filter(c => c.state === 'declined').map(c => String(c.helper_id)),
    );

    const ranked = [...mine.pool].sort((a, b) => a.cost - b.cost);
    const invitees: CandidateInfo[] = [];
    const optimal = ranked.find(c => c.helperId === mine.optimalHelperId);
    if (optimal && !alreadyInvited.has(optimal.helperId) && !declined.has(optimal.helperId)) {
      invitees.push(optimal);
    }
    for (const c of ranked) {
      if (invitees.length >= this.waveSize) break;
      if (invitees.some(x => x.helperId === c.helperId)) continue;
      if (alreadyInvited.has(c.helperId) || declined.has(c.helperId)) continue;
      if (optimalOfOthers.has(c.helperId)) continue; // ưu tiên cho SOS mà họ là ghép tối ưu
      invitees.push(c);
    }

    const now = new Date();
    const isReCheckingSameWave = wave === sos.current_wave && !!sos.wave_started_at;
    const waveStartedAt = isReCheckingSameWave ? sos.wave_started_at : now;

    // Nếu re-check cùng đợt mà không tìm được ai mới và danh sách candidates giống hệt cũ thì không cần ghi DB lại
    if (isReCheckingSameWave && invitees.length === 0 && ranked.length === sos.candidates.length) {
      return;
    }

    // Ghi lại toàn bộ pool (chi phí + trạng thái) — ứng viên đã mời ở đợt trước giữ nguyên wave/state
    const previousByHelper = new Map(sos.candidates.map(c => [String(c.helper_id), c]));
    const merged = ranked.map(c => {
      const prev = previousByHelper.get(c.helperId);
      const invitedNow = invitees.some(x => x.helperId === c.helperId);
      return {
        helper_id: new Types.ObjectId(c.helperId),
        cost: c.cost,
        distance_km: c.distanceKm,
        penalty_points: c.penaltyPoints,
        rating: c.rating,
        completed_jobs: c.completedJobs,
        active_jobs: c.activeJobs,
        is_optimal_pick: mine.optimalHelperId === c.helperId,
        wave: invitedNow ? wave : (prev?.wave ?? 0),
        state: invitedNow
          ? ('invited' as const)
          : prev && prev.wave > 0
            ? prev.state
            : ('ranked' as const),
        invited_at: invitedNow ? now : prev?.invited_at,
        responded_at: prev?.responded_at,
      };
    });

    await this.sosModel
      .updateOne(
        { _id: sos._id, status: SosBackupStatus.PENDING },
        {
          $set: {
            candidates: merged,
            optimal_helper_id: mine.optimalHelperId
              ? new Types.ObjectId(mine.optimalHelperId)
              : undefined,
            current_wave: wave,
            wave_started_at: waveStartedAt,
          },
        },
      )
      .exec();
    sos.candidates = merged as SosBackupRequestDocument['candidates'];
    sos.current_wave = wave;
    sos.wave_started_at = waveStartedAt;

    for (const c of invitees) {
      this.gateway.emitToUser(c.helperId, SOCKET_EVENTS.SOS_BACKUP_REQUEST, {
        ...this.popupPayload(sos),
        distance_km: c.distanceKm,
      });

      // A11: Tạo notification + push cho ứng viên khi có lời mời thay thế SOS
      const locStr = [sos.district, sos.city].filter(Boolean).join(', ');
      const payoutStr = sos.helper_payout
        ? `${sos.helper_payout.toLocaleString('vi-VN')}₫`
        : 'Theo đơn';
      void this.notificationsService
        .create({
          userId: c.helperId,
          type: NOTIFICATION_TYPES.SOS_BACKUP_REQUEST,
          title: 'Lời mời hỗ trợ khẩn cấp (SOS Backup)',
          body: `Có đơn SOS "${sos.job_title}" tại ${locStr || 'khu vực của bạn'} đang cần bạn hỗ trợ thay thế. Thu nhập: ${payoutStr}.`,
          payload: {
            ...this.popupPayload(sos),
            job_id: String(sos.job_id),
            sos_id: String(sos._id),
            distance_km: c.distanceKm,
          },
        })
        .catch(err => {
          this.logger.warn(
            `Failed to create notification for SOS candidate ${c.helperId}: ${(err as Error).message}`,
          );
        });
    }
    if (invitees.length > 0) {
      this.logger.log(
        `SOS ${String(sos._id)} wave ${wave}: invited ${invitees.length} helpers (optimal: ${mine.optimalHelperId ?? 'none'})`,
      );
    }
  }

  /**
   * Pool ứng viên cho 1 đơn SOS:
   *  - Hồ sơ thợ: ONLINE + đã duyệt e-KYC + có service của đơn trong service_ids
   *  - Đang kết nối socket (đang hoạt động trong app)
   *  - Có vị trí: GPS còn tươi (mặc định ≤ 120 phút) hoặc vị trí ghim tay (manual)
   *  - Trong bán kính tối đa và KHÔNG đang giữ đơn active nào
   * Chi phí (càng thấp càng tốt):
   *   cost = distance_km × 10 + (5 − rating) × 20 + max(0, 50 − completed_jobs) × 0.6
   *        + active_jobs × 100 + penalty_points × 2
   *   (penalty_points = điểm phạt hủy đơn hiện tại theo helper-score.ts — thợ bị
   *   trừ điểm tin cậy sẽ kém cạnh tranh hơn; hệ số 2 chỉnh bằng env
   *   SOS_BACKUP_COST_PENALTY_WEIGHT)
   * Khác chuyên môn = loại khỏi pool (= Infinity trong ma trận toàn cục).
   */
  private async computeCandidatePool(
    job: JobDocument,
    sos: SosBackupRequestDocument,
    maxDistanceKm?: number,
  ): Promise<CandidateInfo[]> {
    const jobCoords = job.address?.location?.coordinates; // [lng, lat]
    if (!jobCoords) return [];

    // R22 Mục 2: Mời cả thợ ONLINE (kể cả socket ngắt/chạy nền) VÀ thợ OFFLINE nhưng mới hoạt động gần đây, qua push notification.
    const helperFilter: Record<string, unknown> = {
      status: { $in: [HelperStatus.ONLINE, HelperStatus.OFFLINE] },
      verification_status: VerificationStatus.APPROVED,
      user_id: { $ne: sos.original_helper_id },
      deleted_at: null,
    };
    // A65 & P1-10: Nếu đơn có service_id thì lọc theo service, hoặc chấp nhận thợ chưa đăng ký dịch vụ (như notifyNearbyHelpers)
    if (job.service_id) {
      helperFilter['$or'] = [
        { service_ids: job.service_id },
        { service_ids: { $size: 0 } },
        { service_ids: { $exists: false } },
        { service_ids: null },
      ];
    }

    const profiles = await this.helperModel.find(helperFilter).exec();
    // F13: log số ứng viên sau mỗi bước lọc để chẩn đoán vì sao SOS không tìm được thợ.
    const filterSteps = {
      totalApproved: profiles.length,
      onlineOrRecent: 0,
      afterSelf: 0,
      hasCoords: 0,
      gpsFresh: 0,
      withinRadius: 0,
      notBusy: 0,
    };
    if (profiles.length === 0) {
      this.logger.log(
        `SOS candidate filter job ${job._id}: totalApproved=0 -> qualified=0 (no approved helpers)`,
      );
      return [];
    }

    const userIds = profiles.map(p => String(p.user_id));

    // H6 & K13(c): Thợ dự phòng SOS phải có user.is_verified = true (chặn falsy / thiếu trường)
    let eligibleProfiles = profiles;
    if (this.userModel && typeof this.userModel.find === 'function') {
      const unverifiedUsers = await this.userModel
        .find({
          _id: { $in: userIds.map(id => new Types.ObjectId(id)) },
          is_verified: { $ne: true },
        })
        .select('_id')
        .lean()
        .exec();
      const unverifiedSet = new Set((unverifiedUsers || []).map(u => String(u._id)));
      eligibleProfiles = profiles.filter(p => !unverifiedSet.has(String(p.user_id)));
    }

    const activeJobs = await this.jobModel
      .find({
        helper_id: { $in: userIds.map(id => new Types.ObjectId(id)) },
        status: { $in: ACTIVE_JOB_STATUSES },
      })
      .select('helper_id')
      .lean()
      .exec();
    const activeCountByHelper = new Map<string, number>();
    for (const j of activeJobs) {
      const key = String(j.helper_id);
      activeCountByHelper.set(key, (activeCountByHelper.get(key) ?? 0) + 1);
    }

    const nowMs = Date.now();
    const pool: CandidateInfo[] = [];
    const maxGpsAgeMs = this.locationMaxAgeMs;
    const recentActiveMs = this.recentActiveMaxMs;
    // F13: bán kính theo đợt mời (30 → 50 → 100km), truyền từ inviteWave.
    const maxAllowedDist = maxDistanceKm ?? this.maxDistanceKm;

    for (const profile of eligibleProfiles) {
      const helperId = String(profile.user_id);
      if (helperId === String(job.customer_id)) continue;
      filterSteps.afterSelf += 1;
      // A64: Không yêu cầu socket đang mở — thợ đang chạy nền vẫn nhận notification + push

      // R22 Mục 2: Thợ ONLINE luôn đạt; thợ OFFLINE đạt nếu hoạt động gần đây (24h) hoặc đang bật lịch nhận việc.
      if (profile.status === HelperStatus.OFFLINE) {
        const updatedTs = (profile as any).updated_at
          ? new Date((profile as any).updated_at).getTime()
          : 0;
        const locTs = profile.last_location_update
          ? new Date(profile.last_location_update).getTime()
          : 0;
        const lastActiveTs = Math.max(
          Number.isFinite(updatedTs) ? updatedTs : 0,
          Number.isFinite(locTs) ? locTs : 0,
        );
        const isRecent = lastActiveTs > 0 && nowMs - lastActiveTs <= recentActiveMs;
        const hasAvailability = Boolean((profile as any).availability?.enabled);
        if (!isRecent && !hasAvailability) continue;
      }
      filterSteps.onlineOrRecent += 1;

      const coords = profile.location?.coordinates;
      if (!coords || coords.length < 2) continue;
      filterSteps.hasCoords += 1;
      // R22 Mục 2: Không loại thợ khi có vị trí ghim tay ('manual') dù last_location_update cũ > 120 phút;
      // chỉ áp hạn 120 phút cho vị trí GPS tự động.
      if (
        profile.location_source !== 'manual' &&
        (profile.location_source === 'gps' || profile.last_location_update)
      ) {
        const age = profile.last_location_update
          ? nowMs - new Date(profile.last_location_update).getTime()
          : Number.POSITIVE_INFINITY;
        if (age > maxGpsAgeMs) continue; // H22: vị trí GPS quá 120 phút
      }
      filterSteps.gpsFresh += 1;

      const distanceKm = this.haversineKm(coords[1], coords[0], jobCoords[1], jobCoords[0]);
      if (distanceKm > maxAllowedDist) continue;
      filterSteps.withinRadius += 1;

      const activeJobsCount = activeCountByHelper.get(helperId) ?? 0;
      if (activeJobsCount > 0) continue; // đang bận đơn khác
      filterSteps.notBusy += 1;

      const rating = profile.rating ?? 0;
      const completedJobs = profile.completed_jobs ?? 0;
      // Điểm phạt hủy đơn hiện tại (tính tươi từ các mốc hủy trong cửa sổ) —
      // thợ đang bị trừ điểm tin cậy sẽ kém cạnh tranh hơn khi ghép Hungarian.
      const scoreConfig = helperScoreConfigFromEnv(
        key => this.configService.get<string>(key) ?? process.env[key],
      );
      const penaltyPoints = cancellationPenaltyPoints(
        countCancellationsInWindow(
          profile.cancellation_timestamps ?? [],
          new Date(nowMs),
          scoreConfig.windowDays,
        ),
        scoreConfig,
      );
      const cost =
        Math.round(
          (distanceKm * 10 +
            (5 - rating) * 20 +
            Math.max(0, 50 - completedJobs) * 0.6 +
            activeJobsCount * 100 +
            penaltyPoints * this.penaltyCostWeight) *
            100,
        ) / 100;

      pool.push({
        helperId,
        cost,
        distanceKm: Math.round(distanceKm * 10) / 10,
        penaltyPoints,
        rating,
        completedJobs,
        activeJobs: activeJobsCount,
      });
    }
    this.logger.log(
      `SOS candidate filter job ${job._id} radius=${maxAllowedDist}km: ` +
        `totalApproved=${filterSteps.totalApproved} -> afterSelf=${filterSteps.afterSelf} ` +
        `-> onlineOrRecent=${filterSteps.onlineOrRecent} -> hasCoords=${filterSteps.hasCoords} ` +
        `-> gpsFresh=${filterSteps.gpsFresh} -> withinRadius=${filterSteps.withinRadius} ` +
        `-> notBusy=${filterSteps.notBusy} -> qualified=${pool.length}`,
    );
    return pool.sort((a, b) => a.cost - b.cost);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4) Ứng viên accept (claim nguyên tử — first-accept-wins) / decline
  // ═══════════════════════════════════════════════════════════════════════════
  async acceptSos(helperId: string, sosId: string) {
    // Mutex theo thợ: 1 thợ không thể thắng 2 SOS trong cùng khoảnh khắc
    const previous = this.acceptLocks.get(helperId) ?? Promise.resolve();
    const run = previous.then(() => this.acceptSosLocked(helperId, sosId));
    this.acceptLocks.set(
      helperId,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async acceptSosLocked(helperId: string, sosId: string) {
    if (!Types.ObjectId.isValid(sosId)) throw new BadRequestException('sos_id không hợp lệ');
    const sos = await this.sosModel.findById(sosId).exec();
    if (!sos) throw new NotFoundException('Yêu cầu SOS không tồn tại');
    if (sos.status === SosBackupStatus.AWAITING_CUSTOMER) {
      throw new BadRequestException('Khách hàng chưa đồng ý đổi người — chưa thể nhận thay');
    }
    if (sos.status !== SosBackupStatus.PENDING) {
      throw new ConflictException('Yêu cầu SOS này đã kết thúc');
    }
    if (sos.expires_at && sos.expires_at.getTime() <= Date.now()) {
      await this.expireSos(sos, 'ttl');
      throw new ConflictException('Yêu cầu SOS đã hết hạn');
    }

    const candidate = sos.candidates.find(c => String(c.helper_id) === helperId);
    if (!candidate) {
      throw new ForbiddenException('Bạn không nằm trong đợt mời hiện tại của yêu cầu này');
    }
    // B80: thợ đã rút/từ chối khỏi SOS (state 'declined') thì không chọn/nhận lại được nữa → 409
    if (candidate.state === 'declined') {
      throw new ConflictException('Thợ này đã rút khỏi SOS, không thể chọn nữa');
    }
    if (candidate.state !== 'invited') {
      throw new ForbiddenException('Bạn không nằm trong đợt mời hiện tại của yêu cầu này');
    }

    // A62 & R22 Mục 2: Cho phép thợ được mời đang OFFLINE (vào từ push notification) nhận đơn;
    // vẫn chặn BUSY, chưa KYC hoặc đã giữ đơn active khác.
    const helperProfile = await this.helperModel
      .findOne({ user_id: new Types.ObjectId(helperId) })
      .select('status verification_status')
      .lean()
      .exec();
    if (!helperProfile) {
      throw new ConflictException('Không tìm thấy hồ sơ người giúp việc');
    }
    if (helperProfile.status === HelperStatus.BUSY) {
      throw new ConflictException('Bạn đang ở trạng thái Bận, không thể nhận đơn thay thế');
    }
    if (helperProfile.verification_status !== VerificationStatus.APPROVED) {
      throw new ConflictException('Tài khoản chưa hoàn tất xác thực e-KYC');
    }

    // Thợ vừa nhận 1 đơn active khác trong lúc chờ → không đủ điều kiện nữa
    const busyElsewhere = await this.jobModel
      .exists({
        helper_id: new Types.ObjectId(helperId),
        status: { $in: ACTIVE_JOB_STATUSES },
        _id: { $ne: sos.job_id },
      })
      .exec();
    if (busyElsewhere) {
      throw new ConflictException('Bạn đang có đơn khác đang thực hiện');
    }

    const now = new Date();
    // CLAIM NGUYÊN TỬ: chỉ request đầu tiên chuyển pending → accepted thắng
    const claimed = await this.sosModel
      .findOneAndUpdate(
        { _id: sos._id, status: SosBackupStatus.PENDING },
        {
          $set: {
            status: SosBackupStatus.ACCEPTED,
            replacement_helper_id: new Types.ObjectId(helperId),
            resolved_at: now,
            original_helper_released: true,
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) throw new ConflictException('Đã có người khác nhận thay rồi');

    await this.sosModel
      .updateOne(
        { _id: sos._id },
        {
          $set: {
            'candidates.$[winner].state': 'accepted',
            'candidates.$[winner].responded_at': now,
          },
        },
        { arrayFilters: [{ 'winner.helper_id': new Types.ObjectId(helperId) }] },
      )
      .exec();

    // Đổi thợ trên đơn — NGUYÊN TỬ theo helper cũ + trạng thái active.
    // Chỉ đổi helper_id: giá, hợp đồng tiền, payment_status KHÔNG hề đụng tới
    // (tiền khách giữ đảm bảo đứng yên; thợ mới nhận đúng helper_receives cũ
    // khi đơn hoàn thành như thợ thường).
    const [jobBefore, newHelperUser] = await Promise.all([
      this.jobModel.findById(sos.job_id).select('status title').lean().exec(),
      this.userModel?.findById
        ? this.userModel.findById(helperId).select('full_name').lean().exec()
        : Promise.resolve(null),
    ]);
    const newHelperName = (newHelperUser as { full_name?: string } | null)?.full_name;
    // R31: Nếu đơn lúc SOS đang HELPER_ON_THE_WAY, đưa về CONFIRMED trong cùng lần
    // swap atomic để thợ thay thế BẮT BUỘC bấm "Bắt đầu di chuyển" trước khi map phát GPS.
    const resetToConfirmed = jobBefore?.status === JobStatus.HELPER_ON_THE_WAY;
    const nextEventStatus = resetToConfirmed
      ? JobStatus.CONFIRMED
      : (jobBefore?.status ?? JobStatus.CONFIRMED);
    const swapped = await this.jobModel
      .findOneAndUpdate(
        {
          _id: sos.job_id,
          helper_id: sos.original_helper_id,
          status: { $in: ACTIVE_JOB_STATUSES },
        },
        {
          $set: {
            helper_id: new Types.ObjectId(helperId),
            ...(resetToConfirmed ? { status: JobStatus.CONFIRMED } : {}),
            sos_backup_searching: false,
            sos_backup_replacement: {
              sos_request_id: sos._id,
              previous_helper_id: sos.original_helper_id,
              new_helper_id: new Types.ObjectId(helperId),
              ...(newHelperName ? { new_helper_name: newHelperName } : {}),
              reason: sos.reason,
              replaced_at: now,
            },
          },
          $unset: { live_helper_location: '' },
          $inc: { sos_backup_count: 1 },
          $push: {
            events: {
              status: nextEventStatus,
              note: `SOS Backup: thay người giúp việc do sự cố (${sos.reason}) — khách đã đồng ý đổi người`,
              actor_id: new Types.ObjectId(helperId),
              actor_role: 'helper',
              timestamp: now,
            },
          },
        },
        { new: true },
      )
      .exec();

    if (!swapped) {
      // Đơn đã đổi trạng thái ngoài dự kiến (vd vừa bị hủy) → trả claim lại và đưa ứng viên về lại trạng thái invited
      await this.sosModel
        .updateOne(
          { _id: sos._id, status: SosBackupStatus.ACCEPTED },
          {
            $set: {
              status: SosBackupStatus.PENDING,
              replacement_helper_id: undefined,
              'candidates.$[cand].state': 'invited',
            },
            $unset: { resolved_at: '', 'candidates.$[cand].responded_at': '' },
          },
          { arrayFilters: [{ 'cand.helper_id': new Types.ObjectId(helperId) }] },
        )
        .exec();
      throw new ConflictException('Đơn đã thay đổi trạng thái — không thể thay người lúc này');
    }

    // Hợp đồng: chỉ đổi người thực hiện, giữ nguyên mọi con số tiền
    await this.contractModel
      .updateOne(
        { job_id: sos.job_id, status: ContractStatus.ACTIVE },
        { $set: { helper_id: new Types.ObjectId(helperId) } },
      )
      .exec();

    // Thêm thợ mới vào cuộc trò chuyện của đơn để nhắn với khách ngay
    await this.chatService.addParticipantByJob(String(sos.job_id), helperId).catch(err => {
      this.logger.warn(`addParticipantByJob failed for SOS ${sosId}: ${(err as Error).message}`);
    });

    // Trạng thái bận/rảnh: thợ cũ được giải phóng (nếu không còn đơn active nào),
    // thợ mới thành BUSY nếu đơn đang ở giai đoạn di chuyển/làm việc
    const originalStillBusy = await this.jobModel
      .exists({
        helper_id: sos.original_helper_id,
        status: { $in: ACTIVE_JOB_STATUSES },
        _id: { $ne: sos.job_id },
      })
      .exec();
    if (!originalStillBusy) await this.setHelperBusy(String(sos.original_helper_id), false);
    if (
      [JobStatus.HELPER_ON_THE_WAY, JobStatus.HELPER_ARRIVED, JobStatus.IN_PROGRESS].includes(
        swapped.status,
      )
    ) {
      await this.setHelperBusy(helperId, true);
    } else if (helperProfile.status === HelperStatus.OFFLINE) {
      // Thợ vốn offline nhận đơn thay từ push notification → chuyển sang ONLINE để tiếp nhận đơn
      await this.helperModel
        .updateOne(
          { user_id: new Types.ObjectId(helperId), status: HelperStatus.OFFLINE },
          { status: HelperStatus.ONLINE },
        )
        .exec()
        .catch(() => undefined);
    }

    // Đóng các ứng viên còn lại
    await this.sosModel
      .updateOne(
        { _id: sos._id },
        { $set: { 'candidates.$[rest].state': 'resolved' } },
        {
          arrayFilters: [
            { 'rest.state': 'invited', 'rest.helper_id': { $ne: new Types.ObjectId(helperId) } },
          ],
        },
      )
      .exec();

    const replacedPayload = {
      sos_id: String(sos._id),
      job_id: String(sos.job_id),
      previous_helper_id: String(sos.original_helper_id),
      new_helper_id: helperId,
      ...(newHelperName ? { new_helper_name: newHelperName } : {}),
      replaced_at: now.toISOString(),
    };
    this.gateway.emitToJob(
      String(sos.job_id),
      SOCKET_EVENTS.SOS_BACKUP_HELPER_REPLACED,
      replacedPayload,
    );
    this.gateway.emitToUser(
      String(sos.customer_id),
      SOCKET_EVENTS.SOS_BACKUP_HELPER_REPLACED,
      replacedPayload,
    );
    this.gateway.emitToUser(String(sos.customer_id), SOCKET_EVENTS.JOB_STATUS_CHANGED, {
      job_id: String(sos.job_id),
      status: swapped.status,
    });
    for (const c of sos.candidates) {
      const cid = String(c.helper_id);
      if (c.state === 'invited' && cid !== helperId) {
        this.gateway.emitToUser(cid, SOCKET_EVENTS.SOS_BACKUP_RESOLVED, {
          sos_id: String(sos._id),
          job_id: String(sos.job_id),
          outcome: 'taken',
        });
      }
    }

    await this.notificationsService
      .create({
        userId: String(sos.customer_id),
        type: NOTIFICATION_TYPES.SOS_BACKUP_HELPER_REPLACED,
        title: 'Đã có người giúp việc thay thế',
        body: `Một người giúp việc khác sẽ tiếp tục đơn "${sos.job_title}" của bạn. Giá và số tiền đang giữ đảm bảo không thay đổi.`,
        payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
      })
      .catch(() => undefined);
    await this.notificationsService
      .create({
        userId: String(sos.original_helper_id),
        type: NOTIFICATION_TYPES.SOS_BACKUP_HELPER_REPLACED,
        title: 'Đã có người thay thế bạn',
        body: `Đơn "${sos.job_title}" đã được bàn giao cho thợ khác. Bạn được giải phóng và không bị tính phạt.`,
        payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
      })
      .catch(() => undefined);

    return { sos: this.serialize(claimed), job: swapped };
  }

  // B105: từ chối lời mời SOS kèm lý do (lưu lại); thợ đã từ chối không được
  // mời lại trong cùng lần SOS (findCandidates loại trừ state 'declined').
  async declineSos(helperId: string, sosId: string, reason?: string) {
    if (!Types.ObjectId.isValid(sosId)) throw new BadRequestException('sos_id không hợp lệ');
    const sos = await this.sosModel.findById(sosId).exec();
    if (!sos) throw new NotFoundException('Yêu cầu SOS không tồn tại');
    // P3-6: Trả trạng thái thật khi không còn PENDING
    if (sos.status !== SosBackupStatus.PENDING) {
      return {
        success: false,
        status: sos.status,
        message: 'Yêu cầu cứu hộ SOS không còn khả dụng hoặc đã kết thúc',
      };
    }

    const candidate = sos.candidates.find(c => String(c.helper_id) === helperId);
    if (!candidate || candidate.state !== 'invited') {
      return {
        success: false,
        status: candidate?.state ?? 'not_invited',
        message: 'Bạn không có lời mời nào đang chờ phản hồi cho yêu cầu SOS này',
      };
    }

    const now = new Date();
    await this.sosModel
      .updateOne(
        { _id: sos._id },
        {
          $set: {
            'candidates.$[c].state': 'declined',
            'candidates.$[c].responded_at': now,
            ...(reason?.trim()
              ? { 'candidates.$[c].decline_reason': reason.trim().slice(0, 300) }
              : {}),
          },
        },
        { arrayFilters: [{ 'c.helper_id': new Types.ObjectId(helperId) }] },
      )
      .exec();
    candidate.state = 'declined';
    if (reason?.trim()) (candidate as any).decline_reason = reason.trim().slice(0, 300);

    // B80: thợ rút/từ chối → cập nhật danh sách trên màn khách ngay
    const withdrawnPayload = {
      sos_id: String(sos._id),
      job_id: String(sos.job_id),
      helper_id: helperId,
    };
    this.gateway.emitToUser(
      String(sos.customer_id),
      SOCKET_EVENTS.SOS_BACKUP_CANDIDATE_WITHDRAWN,
      withdrawnPayload,
    );
    this.gateway.emitToJob(
      String(sos.job_id),
      SOCKET_EVENTS.SOS_BACKUP_CANDIDATE_WITHDRAWN,
      withdrawnPayload,
    );

    // Mọi người được mời đều từ chối → leo thang đợt tiếp ngay (hoặc hết hạn nếu cạn ứng viên)
    const anyoneLeftInvited = sos.candidates.some(c => c.state === 'invited');
    if (!anyoneLeftInvited) {
      const fresh = await this.sosModel.findById(sos._id).exec();
      if (fresh && fresh.status === SosBackupStatus.PENDING) {
        await this.escalateOrExpire(fresh);
      }
    }
    return { success: true };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5) Thợ gốc thu hồi SOS (khi chưa có người thay)
  // ═══════════════════════════════════════════════════════════════════════════
  async cancelSos(helperId: string, sosId: string) {
    if (!Types.ObjectId.isValid(sosId)) throw new BadRequestException('sos_id không hợp lệ');
    const sos = await this.sosModel.findById(sosId).exec();
    if (!sos) throw new NotFoundException('Yêu cầu SOS không tồn tại');
    if (sos.original_helper_id.toString() !== helperId) throw new ForbiddenException();

    const wasBroadcasting = sos.status === SosBackupStatus.PENDING;
    const wasAwaiting = sos.status === SosBackupStatus.AWAITING_CUSTOMER;
    if (!wasBroadcasting && !wasAwaiting) {
      throw new ConflictException('Yêu cầu SOS này đã kết thúc — không thể thu hồi');
    }

    const claimed = await this.sosModel
      .findOneAndUpdate(
        { _id: sos._id, status: sos.status },
        { $set: { status: SosBackupStatus.CANCELLED, resolved_at: new Date() } },
        { new: true },
      )
      .exec();
    if (!claimed) throw new ConflictException('Yêu cầu SOS này đã kết thúc — không thể thu hồi');

    if (wasBroadcasting) {
      for (const c of sos.candidates) {
        if (c.state === 'invited') {
          this.gateway.emitToUser(String(c.helper_id), SOCKET_EVENTS.SOS_BACKUP_RESOLVED, {
            sos_id: String(sos._id),
            job_id: String(sos.job_id),
            outcome: 'withdrawn',
          });
        }
      }
    }
    if (wasAwaiting) {
      const payload = {
        sos_id: String(sos._id),
        job_id: String(sos.job_id),
        decision: 'sos_withdrawn',
      };
      this.gateway.emitToUser(String(sos.customer_id), SOCKET_EVENTS.SOS_BACKUP_DECIDED, payload);
      await this.notificationsService
        .create({
          userId: String(sos.customer_id),
          type: NOTIFICATION_TYPES.SOS_BACKUP_WITHDRAWN,
          title: 'Người giúp việc đã thu hồi yêu cầu SOS',
          body: `Đơn "${sos.job_title}" vẫn tiếp tục với người giúp việc hiện tại như bình thường.`,
          payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
        })
        .catch(() => undefined);
    }

    // A61: Rollback trạng thái đơn gốc khi thợ thu hồi SOS
    try {
      const job = await this.jobModel.findById(sos.job_id).exec();
      if (job) {
        (job as any).sos_backup_searching = false;
        job.events.push({
          status: job.status,
          note: 'Người giúp việc đã thu hồi yêu cầu SOS. Đơn tiếp tục bình thường.',
          actor_id: new Types.ObjectId(helperId),
          actor_role: 'helper',
          timestamp: new Date(),
        });
        job.markModified('events');
        await job.save();
      }
    } catch (err) {
      // R13-B1: đừng nuốt lặng lỗi rollback — sos_backup_searching=true còn
      // sót sẽ giữ banner phụ ở helper-job-detail; ghi log để thấy.
      this.logger.warn(
        `cancelSos: A61 rollback failed for job ${sos.job_id}: ${(err as Error)?.message ?? err}`,
      );
    }

    // R13-N4: thợ thu hồi SOS → lần SOS này KHÔNG còn tính là hủy đơn.
    // Gỡ mốc hủy mà createSos đã ghi lúc khởi tạo + miễn sự kiện phạt (nếu
    // có) để điểm phục hồi (vd 37 → 42). Lỗi ở đây không bao giờ chặn việc
    // thu hồi SOS — chỉ ghi log (như recordHelperCancellation ở createSos).
    try {
      await removeCancellationTimestamp({
        helperModel: this.helperModel,
        penaltyEventModel: this.penaltyEventModel,
        jobModel: this.jobModel,
        helperId,
        near: (sos as any).created_at ? new Date((sos as any).created_at) : null,
        sosId: String(sos._id),
        waiveReason:
          'SOS withdrawn by helper — withdrawn SOS must not count as cancellation (R13-N4)',
      });
    } catch (err) {
      this.logger.warn(
        `cancelSos: penalty negation failed for sos ${sos._id}: ${(err as Error)?.message ?? err}`,
      );
    }

    return this.serialize(claimed);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 6) Truy vấn cho app (bắt kịp trạng thái khi reconnect / mở lại màn hình)
  // ═══════════════════════════════════════════════════════════════════════════

  /** Cho thợ: popup SOS mình đang được mời (incoming) + SOS mình đã gửi (outgoing) */
  async getActiveForHelper(helperId: string) {
    const helperOid = new Types.ObjectId(helperId);
    const [incomingSos, outgoingSos] = await Promise.all([
      this.sosModel
        .find({
          status: SosBackupStatus.PENDING,
          candidates: {
            $elemMatch: { helper_id: helperOid, state: 'invited' },
          },
        })
        .sort({ created_at: -1 })
        .exec(),
      this.sosModel
        .find({
          original_helper_id: helperOid,
          status: { $in: [SosBackupStatus.AWAITING_CUSTOMER, SosBackupStatus.PENDING] },
        })
        .sort({ created_at: -1 })
        .exec(),
    ]);

    return {
      incoming: incomingSos.map(sos => {
        const candidate = sos.candidates.find(c => String(c.helper_id) === helperId);
        return { ...this.popupPayload(sos), distance_km: candidate?.distance_km ?? null };
      }),
      outgoing: outgoingSos.map(sos => this.serialize(sos)),
    };
  }

  /** Cho khách: các SOS đang chờ mình quyết định (hiện popup khi khách mở lại app) */
  async getCustomerPending(customerId: string) {
    const list = await this.sosModel
      .find({
        customer_id: new Types.ObjectId(customerId),
        status: SosBackupStatus.AWAITING_CUSTOMER,
      })
      .sort({ created_at: -1 })
      .exec();
    return { items: list.map(sos => this.decisionPayload(sos)) };
  }

  /** B81: Trả về mọi SOS của 1 đơn (đang chờ + đã xử lý xong), mới nhất trước.
   * `status` lọc khi cần. `sos` giữ tương thích cũ = SOS mới nhất khớp lọc
   * (mặc định là SOS đang hoạt động); `sos_list` là toàn bộ lịch sử. */
  async getByJob(userId: string, jobId: string, status?: string) {
    if (!Types.ObjectId.isValid(jobId)) return { sos: null, sos_list: [] };
    const query: Record<string, unknown> = {
      job_id: new Types.ObjectId(jobId),
      $or: [
        { original_helper_id: new Types.ObjectId(userId) },
        { customer_id: new Types.ObjectId(userId) },
        { 'candidates.helper_id': new Types.ObjectId(userId) },
      ],
    };
    if (status && Object.values(SosBackupStatus).includes(status as SosBackupStatus)) {
      query['status'] = status;
    }
    const list = await this.sosModel.find(query).sort({ created_at: -1 }).exec();
    if (!list.length) return { sos: null, sos_list: [] };
    const serialized = list.map(s => {
      const candidates = s.candidates ?? [];
      const invitedCount = candidates.filter(c => c.wave > 0).length;
      const activeInvitedCount = candidates.filter(c => c.state === 'invited').length;
      const declinedCount = candidates.filter(c => c.state === 'declined').length;
      return this.serialize(s, {
        my_state:
          s.original_helper_id.toString() === userId
            ? 'originator'
            : s.customer_id.toString() === userId
              ? 'customer'
              : 'candidate',
        my_candidate_state: candidates.find(c => String(c.helper_id) === userId)?.state,
        max_waves: this.maxWaves,
        invited_count: invitedCount,
        active_invited_count: activeInvitedCount,
        declined_count: declinedCount,
      });
    });
    // Mặc định (không lọc status): sos = SOS đang hoạt động mới nhất, nếu có
    const active =
      !status &&
      serialized.find(
        s => s.status === SosBackupStatus.AWAITING_CUSTOMER || s.status === SosBackupStatus.PENDING,
      );
    // R13-B1: `sos` chỉ là SOS đang hoạt động; bản ghi terminal (cancelled/
    // resolved/expired) không được lộ làm SOS hiện tại — fallback cũ
    // `serialized[0]` khiến banner thợ hiện "Đang tìm người thay thế…" mãi
    // sau khi thợ đã thu hồi SOS. Lịch sử vẫn đầy đủ trong `sos_list`.
    // Khi lọc ?status= thì giữ tương thích cũ: sos = mới nhất khớp lọc.
    const sos = status ? (serialized[0] ?? null) : active || null;
    return { sos, sos_list: serialized };
  }

  // A95 & P2-21: Lấy toàn bộ lịch sử các lần SOS của đơn hàng (kiểm tra quyền truy cập)
  async getHistoryByJob(userId: string, jobId: string, isAdmin = false) {
    if (!Types.ObjectId.isValid(jobId)) return [];
    if (!isAdmin) {
      const isParticipant = await this.sosModel.exists({
        job_id: new Types.ObjectId(jobId),
        $or: [
          { original_helper_id: new Types.ObjectId(userId) },
          { customer_id: new Types.ObjectId(userId) },
          { replacement_helper_id: new Types.ObjectId(userId) },
          { 'candidates.helper_id': new Types.ObjectId(userId) },
        ],
      });
      if (!isParticipant) {
        throw new ForbiddenException('Bạn không có quyền xem lịch sử cứu hộ SOS của đơn này');
      }
    }
    const list = await this.sosModel
      .find({
        job_id: new Types.ObjectId(jobId),
      })
      .populate('original_helper_id', 'full_name phone avatar')
      .populate('replacement_helper_id', 'full_name phone avatar')
      .sort({ created_at: -1 })
      .lean()
      .exec();
    return list;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7) Leo thang / hết hạn / sweep định kỳ
  // ═══════════════════════════════════════════════════════════════════════════

  /** Đợt hiện tại đã hết người mời hoặc đủ thời gian → leo thang đợt tiếp theo; chỉ hết hạn khi đủ maxWaves hoặc hết TTL */
  private async escalateOrExpire(sos: SosBackupRequestDocument): Promise<void> {
    if (sos.expires_at && sos.expires_at.getTime() <= Date.now()) {
      await this.expireSos(sos, 'ttl');
      return;
    }
    // B66: Đã phát đủ số đợt tối đa mà chưa ai nhận → dừng, báo khách
    if (sos.current_wave >= this.maxWaves) {
      await this.expireSos(sos, 'max_waves');
      return;
    }
    // R22 Mục 2: Nếu đợt tiếp theo vẫn 0 ứng viên (pool rỗng), KHÔNG kết thúc sớm sau ~1 phút;
    // giữ nguyên PENDING để tiếp tục mở rộng bán kính / chờ đủ TTL theo cấu hình.
    await this.inviteWave(sos, sos.current_wave + 1);
  }

  /** Hết hạn phát sóng: khách + thợ gốc được báo, gắn cờ admin xử lý thủ công */
  private async expireSos(
    sos: SosBackupRequestDocument,
    reason: 'ttl' | 'no_candidates' | 'max_waves',
  ): Promise<void> {
    const claimed = await this.sosModel
      .findOneAndUpdate(
        { _id: sos._id, status: SosBackupStatus.PENDING },
        {
          $set: {
            status: SosBackupStatus.EXPIRED,
            resolved_at: new Date(),
            admin_attention: true,
            admin_note:
              reason === 'ttl'
                ? 'SOS backup hết hạn phát sóng — chưa có thợ thay thế, cần admin hỗ trợ thủ công'
                : reason === 'max_waves'
                  ? 'SOS backup đã phát đủ 3 đợt — chưa có thợ thay thế, cần admin hỗ trợ thủ công'
                  : 'SOS backup cạn ứng viên phù hợp — cần admin hỗ trợ thủ công',
          },
        },
        { new: true },
      )
      .exec();
    if (!claimed) return;

    for (const c of sos.candidates) {
      if (c.state === 'invited') {
        this.gateway.emitToUser(String(c.helper_id), SOCKET_EVENTS.SOS_BACKUP_RESOLVED, {
          sos_id: String(sos._id),
          job_id: String(sos.job_id),
          outcome: 'expired',
        });
      }
    }

    // B65: Ứng viên đã bấm nhận nhưng chưa được xác nhận (state 'accepted'
    // còn sót lại — vd claim bị rollback khi đơn đổi trạng thái) cũng phải
    // nhận thông báo khi SOS hết hạn, không chỉ socket.
    for (const c of sos.candidates) {
      if (c.state === 'accepted') {
        this.gateway.emitToUser(String(c.helper_id), SOCKET_EVENTS.SOS_BACKUP_RESOLVED, {
          sos_id: String(sos._id),
          job_id: String(sos.job_id),
          outcome: 'expired',
        });
        await this.notificationsService
          .create({
            userId: String(c.helper_id),
            type: NOTIFICATION_TYPES.SOS_BACKUP_EXPIRED,
            title: 'SOS đã hết hạn',
            body: `Yêu cầu thay thế cho đơn "${sos.job_title}" đã hết hạn. Cảm ơn bạn đã sẵn sàng hỗ trợ.`,
            payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
          })
          .catch(() => undefined);
      }
    }

    const payload = {
      sos_id: String(sos._id),
      job_id: String(sos.job_id),
      reason,
    };
    this.gateway.emitToUser(String(sos.customer_id), SOCKET_EVENTS.SOS_BACKUP_EXPIRED, payload);
    this.gateway.emitToUser(
      String(sos.original_helper_id),
      SOCKET_EVENTS.SOS_BACKUP_EXPIRED,
      payload,
    );

    // A60 & P1-5: Khi SOS hết hạn phát sóng không có thợ thay, tự động huỷ đơn + hoàn tiền 100% số thực trả cho khách
    // R12-21: hết hạn tìm thợ thay thế là 'rematch_expired' — khách ĐÃ phản
    // hồi đúng hạn (chọn đổi người), không được ghi là "không phản hồi".
    let cancelResult:
      { refundFailed: boolean; refundAmount: number; isCashPaid: boolean } | undefined;
    try {
      cancelResult = await this.cancelJobWithSosPolicy(claimed, 'rematch_expired');
    } catch (cancelErr) {
      this.logger.error(
        `Failed to cancel and refund job on SOS expiry: ${(cancelErr as Error).message}`,
      );
    }

    const refundFailed = cancelResult?.refundFailed ?? false;
    const refundAmount = cancelResult?.refundAmount ?? 0;
    const isCashPaid = cancelResult?.isCashPaid ?? false;
    // R12-22: thông báo phải phản ánh đúng số tiền THỰC HOÀN — đơn chưa
    // từng trả tiền (0₫) thì không được ghi "đã hoàn tiền vào ví"; đơn
    // tiền mặt đã thu thì đối soát trực tiếp với thợ, không hoàn ví.
    await this.notificationsService
      .create({
        userId: String(sos.customer_id),
        type: NOTIFICATION_TYPES.SOS_BACKUP_EXPIRED,
        title: refundFailed
          ? 'Không tìm được thợ thay, đang chờ đối soát hoàn tiền'
          : refundAmount > 0
            ? 'Không tìm được thợ thay, đã hoàn tiền'
            : 'Không tìm được thợ thay, đơn đã hủy',
        body: refundFailed
          ? `Không tìm được người giúp việc thay thế cho đơn "${sos.job_title}". Đơn đã tự động hủy, hệ thống đang đối soát để hoàn tiền vào ví cho bạn trong thời gian sớm nhất.`
          : refundAmount > 0
            ? `Không tìm được người giúp việc thay thế cho đơn "${sos.job_title}". Đơn đã tự động hủy và hoàn tiền vào ví của bạn.`
            : isCashPaid
              ? `Không tìm được người giúp việc thay thế cho đơn "${sos.job_title}". Đơn đã tự động hủy. Bạn đã trả tiền mặt cho thợ — vui lòng liên hệ trực tiếp với thợ để nhận lại số tiền mặt đã trả.`
              : `Không tìm được người giúp việc thay thế cho đơn "${sos.job_title}". Đơn đã tự động hủy. Bạn chưa thanh toán đơn này nên không có khoản hoàn tiền.`,
        payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
      })
      .catch(() => undefined);
    await this.notificationsService
      .create({
        userId: String(sos.original_helper_id),
        type: NOTIFICATION_TYPES.SOS_BACKUP_EXPIRED,
        title: 'Chưa có thợ thay thế phù hợp',
        body: `Khách hàng đã đồng ý đổi người nhưng hệ thống chưa tìm được thợ thay thế phù hợp cho đơn "${sos.job_title}". Đội ngũ hỗ trợ sẽ liên hệ với khách để hỗ trợ tiếp.`,
        payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
      })
      .catch(() => undefined);

    // Xóa cờ đang tìm kiếm trên job và lưu event
    try {
      const job = await this.jobModel.findById(sos.job_id).exec();
      if (job) {
        (job as any).sos_backup_searching = false;
        job.events.push({
          status: job.status,
          note: 'SOS Backup: Chưa tìm được thợ thay thế phù hợp sau các đợt phát sóng. Chuyển hỗ trợ viên can thiệp.',
          actor_id: (sos.original_helper_id as any) || new Types.ObjectId(),
          actor_role: 'system',
          timestamp: new Date(),
        });
        job.markModified('events');
        await job.save();
      }
    } catch (err) {
      // R13-B1: đừng nuốt lặng lỗi rollback (như ở cancelSos).
      this.logger.warn(
        `expireSos: searching-flag rollback failed for job ${sos.job_id}: ${(err as Error)?.message ?? err}`,
      );
    }

    // Admin: thông báo cho mọi tài khoản admin (P1-6: sửa query User schema đúng field roles và is_deleted)
    const admins = await this.userModel
      .find({ roles: 'admin', is_deleted: false })
      .select('_id')
      .lean()
      .exec();
    for (const admin of admins) {
      await this.notificationsService
        .create({
          userId: String(admin._id),
          type: NOTIFICATION_TYPES.SOS_BACKUP_EXPIRED,
          title: 'SOS backup hết hạn — cần xử lý thủ công',
          body: `Đơn "${sos.job_title}" (SOS của thợ ${String(sos.original_helper_id)}) không tìm được người thay. Khách: ${String(sos.customer_id)}.`,
          payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
        })
        .catch(() => undefined);
    }
  }

  /** Vòng quét 15s: nhắc khách quyết định → quá hạn quyết định → leo thang đợt → hết hạn phát sóng */
  private async sweep(): Promise<void> {
    const now = new Date();

    // (a) Nhắc khách 1 lần ở mốc giữa hạn
    const toRemind = await this.sosModel
      .find({
        status: SosBackupStatus.AWAITING_CUSTOMER,
        decision_reminder_sent: false,
        decision_deadline: { $gt: now },
      })
      .exec();
    for (const sos of toRemind) {
      if (now.getTime() - sos.created_at.getTime() < this.decisionReminderMs) continue;
      const marked = await this.sosModel
        .updateOne(
          {
            _id: sos._id,
            status: SosBackupStatus.AWAITING_CUSTOMER,
            decision_reminder_sent: false,
          },
          { $set: { decision_reminder_sent: true } },
        )
        .exec();
      if (marked.modifiedCount === 0) continue;
      this.gateway.emitToUser(
        String(sos.customer_id),
        SOCKET_EVENTS.SOS_BACKUP_DECISION_REQUESTED,
        { ...this.decisionPayload(sos), reminder: true },
      );
      await this.notificationsService
        .create({
          userId: String(sos.customer_id),
          type: NOTIFICATION_TYPES.SOS_BACKUP_DECISION_REMINDER,
          title: 'Nhắc: cần bạn quyết định cho đơn đang chờ',
          body: `Người giúp việc của đơn "${sos.job_title}" đang chờ bạn chọn đổi người hoặc hủy đơn. Nếu quá hạn, hệ thống sẽ tự hủy đơn và hoàn tiền 100%.`,
          payload: { job_id: String(sos.job_id), sos_id: String(sos._id) },
        })
        .catch(() => undefined);
    }

    // (b) Quá hạn chờ khách quyết định → áp dụng hành vi mặc định (env)
    const timedOut = await this.sosModel
      .find({
        status: SosBackupStatus.AWAITING_CUSTOMER,
        decision_deadline: { $lte: now },
      })
      .exec();
    for (const sos of timedOut) {
      await this.handleDecisionTimeout(sos).catch(err =>
        this.logger.error(
          `Decision timeout failed for SOS ${String(sos._id)}: ${(err as Error).message}`,
        ),
      );
    }

    // (c) + (d) Các SOS đang phát sóng: leo thang đợt / hết hạn
    const broadcasting = await this.sosModel.find({ status: SosBackupStatus.PENDING }).exec();
    for (const sos of broadcasting) {
      try {
        if (sos.expires_at && sos.expires_at.getTime() <= now.getTime()) {
          await this.expireSos(sos, 'ttl');
          continue;
        }
        const waveAge = sos.wave_started_at
          ? now.getTime() - sos.wave_started_at.getTime()
          : Number.POSITIVE_INFINITY;
        const anyoneInvited = sos.candidates.some(c => c.state === 'invited');
        const anyoneInvitedInCurrentWave = sos.candidates.some(
          c => c.wave === sos.current_wave && (c.state === 'invited' || c.state === 'declined'),
        );
        // B66: Đã phát đủ 3 đợt quá thời gian đợt mà vẫn chưa có thợ nhận → dừng, báo khách
        if (sos.current_wave >= this.maxWaves && waveAge >= this.waveIntervalMs) {
          await this.expireSos(sos, 'max_waves');
          continue;
        }
        if (waveAge >= this.waveIntervalMs) {
          if (sos.current_wave < this.maxWaves) {
            await this.inviteWave(sos, sos.current_wave + 1);
          }
        } else if (!anyoneInvited) {
          if (anyoneInvitedInCurrentWave) {
            await this.escalateOrExpire(sos);
          } else {
            // R22 Mục 2: Pool đang rỗng ở đợt hiện tại → không kết thúc sớm;
            // quét lại trong cùng đợt (nếu có thợ mới online thì mời ngay) và giữ đủ tới khi leo thang hoặc hết TTL.
            await this.inviteWave(sos, sos.current_wave || 1);
          }
        }
      } catch (err) {
        this.logger.error(
          `Broadcast sweep failed for SOS ${String(sos._id)}: ${(err as Error).message}`,
        );
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Helpers
  // ═══════════════════════════════════════════════════════════════════════════

  /** Payload popup quyết định cho KHÁCH (chỉ mã lý do, không chi tiết riêng tư của thợ) */
  private decisionPayload(sos: SosBackupRequestDocument) {
    return {
      sos_id: String(sos._id),
      job_id: String(sos.job_id),
      job_title: sos.job_title,
      service_name: sos.service_name,
      reason: sos.reason,
      photo_urls: sos.photo_urls ?? [],
      district: sos.district,
      city: sos.city,
      status: sos.status,
      decision_deadline: sos.decision_deadline?.toISOString(),
      decision_expires_at_ms: sos.decision_deadline?.getTime(),
    };
  }

  /** Payload popup "có người cần backup" cho ỨNG VIÊN */
  private popupPayload(sos: SosBackupRequestDocument) {
    return {
      sos_id: String(sos._id),
      job_id: String(sos.job_id),
      job_title: sos.job_title,
      service_name: sos.service_name,
      photo_urls: sos.photo_urls ?? [],
      district: sos.district,
      city: sos.city,
      payout: sos.helper_payout ?? null,
      wave: sos.current_wave,
      expires_at: sos.expires_at?.toISOString(),
      expires_at_ms: sos.expires_at?.getTime(),
    };
  }

  private serialize(
    sos: SosBackupRequestDocument,
    extra?: Record<string, unknown>,
  ): Record<string, unknown> {
    const obj = sos.toObject() as unknown as Record<string, unknown>;
    return {
      ...obj,
      _id: String(sos._id),
      sos_id: String(sos._id),
      job_id: String(sos.job_id),
      customer_id: String(sos.customer_id),
      original_helper_id: String(sos.original_helper_id),
      ...(extra ?? {}),
    };
  }

  /** Đồng bộ trạng thái bận/rảnh của thợ (cùng quy ước như JobsService.setHelperBusy) */
  private async setHelperBusy(helperId: string, busy: boolean): Promise<void> {
    if (busy) {
      await this.helperModel
        .updateOne(
          {
            user_id: new Types.ObjectId(helperId),
            status: { $in: [HelperStatus.ONLINE, HelperStatus.OFFLINE] },
          },
          { status: HelperStatus.BUSY },
        )
        .exec()
        .catch(() => undefined);
    } else {
      // P1-7: Chỉ đặt thợ về ONLINE khi không còn đơn đang hoạt động nào khác
      const otherActiveJobsCount = await this.jobModel
        .countDocuments({
          helper_id: new Types.ObjectId(helperId),
          status: { $in: [...ACTIVE_JOB_STATUSES, JobStatus.PENDING_REVIEW] },
        })
        .exec();

      if (otherActiveJobsCount === 0) {
        await this.helperModel
          .updateOne(
            { user_id: new Types.ObjectId(helperId), status: HelperStatus.BUSY },
            { status: HelperStatus.ONLINE },
          )
          .exec()
          .catch(() => undefined);
      }
    }
  }

  /** Khoảng cách đường chim bay (km) — cùng công thức như MatchingService */
  private haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
}
