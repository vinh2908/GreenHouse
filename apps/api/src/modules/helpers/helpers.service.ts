import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { HelperProfile, HelperProfileDocument } from './schemas/helper-profile.schema';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import {
  UpdateHelperProfileDto,
  SetHelperStatusDto,
  SubmitKycDto,
  UpdateLocationDto,
  BankAccountDto,
  UpdateAvailabilityDto,
  SetIncomeGoalDto,
} from './dto/helper.dto';
import { DEFAULT_HELPER_AVAILABILITY, HelperAvailability } from './schemas/helper-profile.schema';
import { HelperStatus, VerificationStatus } from '@homemate/types';
import { AppGateway } from '../chat/app.gateway';
import { MatchingService } from '../matching/matching.service';
import { maskHelperBankAccount } from './utils/mask-bank-account';
import { refreshHelperScoreSnapshot } from './utils/refresh-score-snapshot';
import {
  computeHelperScore,
  countCancellationsInWindow,
  countHelperSelfCancellationsBatch,
  helperScoreConfigFromEnv,
} from './utils/helper-score';
import { resolveHelperTier } from '../jobs/utils/formula-pricing';

/**
 * B1: availability lưu trong Mongoose là subdocument — spread trực tiếp
 * {...subdoc} không copy các field (nằm trong _doc, chỉ đọc qua getter)
 * nên caller nhận về object rỗng/lạ thay vì giá trị đã lưu. Chuyển về
 * POJO sạch trước khi merge/trả về; plain object thì giữ nguyên.
 */
function plainAvailability(value: unknown): HelperAvailability {
  if (!value) return {} as HelperAvailability;
  if (typeof (value as any).toObject === 'function') {
    const plain = (value as any).toObject();
    // Schema bật virtuals nên toObject() kèm _id + virtual id — không thuộc
    // HelperAvailability nên gỡ để GET/PATCH trả đúng shape cho client.
    delete plain._id;
    delete plain.id;
    return plain as HelperAvailability;
  }
  return value as HelperAvailability;
}

@Injectable()
export class HelpersService {
  private readonly logger = new Logger(HelpersService.name);

  constructor(
    @InjectModel(HelperProfile.name)
    private helperModel: Model<HelperProfileDocument>,
    private readonly gateway: AppGateway,
    // B116: MatchingService không phụ thuộc HelpersModule nên không tạo chu trình
    private readonly matchingService: MatchingService,
    @Optional() @InjectModel(Job.name) private jobModel?: Model<JobDocument>,
  ) {}

  async getOrCreate(userId: string): Promise<HelperProfileDocument> {
    const profile = await this.helperModel
      .findOneAndUpdate(
        { user_id: new Types.ObjectId(userId) },
        { $setOnInsert: { user_id: new Types.ObjectId(userId) } },
        { upsert: true, new: true },
      )
      .exec();
    return profile!;
  }

  // G4 (F8): che số tài khoản — logic dùng chung trong utils/mask-bank-account.
  maskHelperBankAccount<T extends Record<string, any>>(profile: T): any {
    return maskHelperBankAccount(profile);
  }

  async getProfile(userId: string): Promise<any> {
    const profile = await this.getOrCreate(userId);
    // R13-N2-I2: snapshot điểm có thể cũ (duyệt KYC / đổi dịch vụ / mốc hủy
    // hết hạn 7 ngày) — làm mới lười trước khi trả; lỗi làm mới không chặn
    // việc đọc hồ sơ (trả snapshot cũ như trước).
    try {
      const refreshed = await refreshHelperScoreSnapshot({
        helperModel: this.helperModel,
        jobModel: this.jobModel,
        helperId: userId,
      });
      return this.maskHelperBankAccount(refreshed ?? profile);
    } catch (err) {
      this.logger.warn(
        `getProfile: refreshHelperScoreSnapshot failed for ${userId}: ${(err as Error)?.message ?? err}`,
      );
      return this.maskHelperBankAccount(profile);
    }
  }

  toSafePublicProfile(profile: any): any {
    if (!profile) return null;
    const doc = typeof profile.toObject === 'function' ? profile.toObject() : { ...profile };
    delete doc.id_card_number;
    delete doc.id_card_front;
    delete doc.id_card_back;
    delete doc.selfie_photo;
    delete doc.bank_account;
    delete doc.rejection_reason;
    delete doc.private_notes;
    if (doc.user_id && typeof doc.user_id === 'object') {
      delete doc.user_id.phone;
      delete doc.user_id.password;
      delete doc.user_id.tokens;
      delete doc.user_id.invalid_tokens;
      delete doc.user_id.status;
      delete doc.user_id.is_deleted;
    }
    return doc;
  }

  async getPublicProfile(idOrUserId: string): Promise<any> {
    const query = Types.ObjectId.isValid(idOrUserId)
      ? {
          $or: [
            { user_id: new Types.ObjectId(idOrUserId) },
            { _id: new Types.ObjectId(idOrUserId) },
          ],
        }
      : { user_id: idOrUserId };

    // Public view: never expose KYC documents, bank details or the helper's phone.
    const profile = await this.helperModel
      .findOne(query)
      .select(
        '-id_card_number -id_card_front -id_card_back -selfie_photo -bank_account -rejection_reason -private_notes',
      )
      .populate('user_id', 'full_name avatar created_at')
      .populate('service_ids', 'name slug icon base_price_min base_price_max')
      .exec();

    if (!profile) throw new NotFoundException('Helper không tồn tại');
    // R13-N2-I2: làm mới lười snapshot điểm (như getProfile) — hồ sơ đã
    // tải rồi nên chép các giá trị mới vào bản sao trong bộ nhớ thay vì
    // đọc lại từ DB.
    try {
      const refreshed = await refreshHelperScoreSnapshot({
        helperModel: this.helperModel,
        jobModel: this.jobModel,
        helperId: String((profile.user_id as any)?._id ?? profile.user_id),
      });
      if (refreshed) {
        profile.performance_score = refreshed.performance_score;
        profile.penalty_points = refreshed.penalty_points;
        profile.cancellations_last_7_days = refreshed.cancellations_last_7_days;
        profile.score_breakdown = refreshed.score_breakdown;
      }
    } catch (err) {
      this.logger.warn(
        `getPublicProfile: refreshHelperScoreSnapshot failed: ${(err as Error)?.message ?? err}`,
      );
    }
    return this.toSafePublicProfile(profile);
  }

  async updateProfile(userId: string, dto: UpdateHelperProfileDto): Promise<any> {
    const profile = await this.getOrCreate(userId);
    Object.assign(profile, dto);
    if (dto.service_ids) {
      profile.service_ids = dto.service_ids.map(id => new Types.ObjectId(id)) as any;
    }
    const saved = await profile.save();
    return this.maskHelperBankAccount(saved);
  }

  async setStatus(userId: string, dto: SetHelperStatusDto): Promise<any> {
    const profile = await this.getOrCreate(userId);

    // Can't go ONLINE if not verified
    if (
      dto.status === HelperStatus.ONLINE &&
      profile.verification_status !== VerificationStatus.APPROVED
    ) {
      throw new BadRequestException('Tài khoản chưa được xác minh. Vui lòng hoàn thành KYC trước.');
    }

    // Can't change status if BUSY (actively working)
    if (profile.status === HelperStatus.BUSY) {
      throw new BadRequestException('Đang thực hiện công việc, không thể thay đổi trạng thái.');
    }

    profile.status = dto.status;
    const saved = await profile.save();

    // B113: phát cho thợ + khách đang xem hồ sơ thợ + khách có đơn đang
    // hoạt động với thợ đó; không phát cho khách không liên quan.
    void this.gateway.broadcastHelperStatus(userId, dto.status);

    // B116: thợ vừa ONLINE (đủ điều kiện) → báo cho khách của các đơn đang mở
    // mà thợ này phù hợp để cập nhật danh sách gợi ý.
    if (dto.status === HelperStatus.ONLINE) {
      void this.matchingService.notifyNewSuitableHelper(userId);
    }

    // G4 (F8): che số tài khoản như GET/PATCH me/profile — không trả số đầy đủ.
    return this.maskHelperBankAccount(saved);
  }

  async submitKyc(userId: string, dto: SubmitKycDto): Promise<any> {
    const profile = await this.getOrCreate(userId);

    if (profile.verification_status === VerificationStatus.APPROVED) {
      throw new ConflictException('Tài khoản đã được xác minh.');
    }

    Object.assign(profile, {
      id_card_number: dto.id_card_number,
      id_card_front: dto.id_card_front,
      id_card_back: dto.id_card_back,
      selfie_photo: dto.selfie_photo,
      verification_status: VerificationStatus.PENDING,
      verification_submitted_at: new Date(),
      rejection_reason: undefined,
    });

    const saved = await profile.save();
    // G4 (F8): che số tài khoản như GET/PATCH me/profile — không trả số đầy đủ.
    return this.maskHelperBankAccount(saved);
  }

  async updateLocation(userId: string, dto: UpdateLocationDto): Promise<void> {
    const source = dto.source ?? 'auto';
    // The service only operates in Vietnam; a point outside it is a mis-tap or an
    // emulator's default GPS and would put the helper thousands of km from every job.
    const [lng, lat] = dto.coordinates;
    if (!(lat >= 8 && lat <= 23.5 && lng >= 102 && lng <= 110)) {
      throw new BadRequestException('Vị trí nằm ngoài Việt Nam');
    }
    await this.helperModel
      .findOneAndUpdate(
        // A raw string never matches the stored ObjectId, so the location was silently dropped.
        // A background ping never replaces an address the helper pinned by hand; pressing
        // the GPS button ('gps') or pinning again ('manual') always does.
        {
          user_id: new Types.ObjectId(userId),
          ...(source === 'auto' ? { location_source: { $ne: 'manual' } } : {}),
        },
        {
          location: { type: 'Point', coordinates: dto.coordinates },
          location_source: source === 'manual' ? 'manual' : 'gps',
          last_location_update: new Date(),
        },
      )
      .exec();
  }

  async updateBankAccount(userId: string, dto: BankAccountDto): Promise<any> {
    const profile = await this.getOrCreate(userId);
    profile.bank_account = dto;
    const saved = await profile.save();
    return this.maskHelperBankAccount(saved);
  }

  // ─── Lịch làm việc (Feature 13) ────────────────────────────────────────────

  async getAvailability(userId: string): Promise<HelperAvailability> {
    const profile = await this.getOrCreate(userId);
    // B1: profile.availability là Mongoose subdocument — spread trực tiếp
    // {...subdoc} KHÔNG copy các field (chúng nằm trong _doc, chỉ đọc được
    // qua getter), nên GET luôn trả về DEFAULT dù PATCH đã lưu đúng xuống
    // MongoDB, và app revert về OFF/đủ 7 ngày sau mỗi lần refetch/reload.
    // Phải chuyển về POJO qua toObject() trước khi merge với default.
    return { ...DEFAULT_HELPER_AVAILABILITY, ...plainAvailability(profile.availability) };
  }

  async updateAvailability(
    userId: string,
    dto: UpdateAvailabilityDto,
  ): Promise<HelperAvailability> {
    if (dto.start_time >= dto.end_time) {
      throw new BadRequestException('Giờ bắt đầu phải nhỏ hơn giờ kết thúc');
    }
    const profile = await this.getOrCreate(userId);
    profile.availability = {
      enabled: dto.enabled,
      days_of_week: [...new Set(dto.days_of_week)].sort((a, b) => a - b),
      start_time: dto.start_time,
      end_time: dto.end_time,
      blocked_dates: [...new Set(dto.blocked_dates ?? [])].sort(),
    };
    await profile.save();
    // B1: trả về POJO như getAvailability (không trả subdocument thô).
    return plainAvailability(profile.availability);
  }

  // ─── Mục tiêu thu nhập tháng (Feature 14) ──────────────────────────────────

  async setIncomeGoal(
    userId: string,
    dto: SetIncomeGoalDto,
  ): Promise<{ income_goal_monthly: number }> {
    const profile = await this.getOrCreate(userId);
    profile.income_goal_monthly = Math.floor(dto.amount);
    await profile.save();
    return { income_goal_monthly: profile.income_goal_monthly };
  }

  // ─── Admin: verify / reject KYC ──────────────────────────────────────────

  async approveKyc(userId: string): Promise<any> {
    const profile = await this.helperModel.findOne({ user_id: new Types.ObjectId(userId) }).exec();
    if (!profile) throw new NotFoundException('Helper không tồn tại');
    if (
      profile.verification_status !== VerificationStatus.PENDING &&
      profile.verification_status !== VerificationStatus.REJECTED
    ) {
      throw new BadRequestException('Hồ sơ không ở trạng thái chờ duyệt');
    }
    // A72: Bắt buộc đủ giấy tờ e-KYC
    if (!profile.id_card_front || !profile.id_card_back || !profile.selfie_photo) {
      throw new BadRequestException(
        'Hồ sơ thiếu giấy tờ xác minh (CCCD mặt trước, mặt sau hoặc ảnh chân dung)',
      );
    }
    profile.verification_status = VerificationStatus.APPROVED;
    profile.verified_at = new Date();
    const saved = await profile.save();
    // G4 (F8): che số tài khoản như setStatus/submitKyc — không trả số đầy đủ.
    return this.maskHelperBankAccount(saved);
  }

  async rejectKyc(userId: string, reason: string): Promise<any> {
    const profile = await this.helperModel.findOne({ user_id: new Types.ObjectId(userId) }).exec();
    if (!profile) throw new NotFoundException('Helper không tồn tại');
    // B82: chỉ từ chối được e-KYC đang chờ duyệt
    if (profile.verification_status !== VerificationStatus.PENDING) {
      throw new BadRequestException(
        'Hồ sơ không ở trạng thái chờ duyệt (PENDING), không thể từ chối',
      );
    }
    profile.verification_status = VerificationStatus.REJECTED;
    profile.rejection_reason = reason;
    const saved = await profile.save();
    // G4 (F8): che số tài khoản như setStatus/submitKyc — không trả số đầy đủ.
    return this.maskHelperBankAccount(saved);
  }

  // ─── Find nearby helpers ──────────────────────────────────────────────────

  async findNearby(
    coordinates: [number, number],
    radiusKm: number,
    serviceId?: string,
  ): Promise<any[]> {
    const query: Record<string, unknown> = {
      user_id: { $ne: null },
      status: HelperStatus.ONLINE,
      verification_status: VerificationStatus.APPROVED,
      location: {
        $near: {
          $geometry: { type: 'Point', coordinates },
          $maxDistance: radiusKm * 1000,
        },
      },
    };
    if (serviceId) {
      query['service_ids'] = new Types.ObjectId(serviceId);
    }
    const profiles = await this.helperModel
      .find(query)
      .select(
        '-id_card_number -id_card_front -id_card_back -selfie_photo -bank_account -rejection_reason',
      )
      .populate('user_id', 'full_name avatar status is_deleted')
      .populate('service_ids', 'name slug icon base_price_min base_price_max')
      .limit(50)
      .exec();

    // R44: Loại bỏ hoàn toàn hồ sơ mồ côi (user_id null/không tồn tại hoặc user bị khóa/xóa)
    const validProfiles = (profiles ?? []).filter((p: any) => {
      const u = p?.user_id;
      if (!u || typeof u !== 'object' || !u._id) return false;
      if (u.status && u.status !== 'active') return false;
      if (u.is_deleted === true) return false;
      return true;
    });

    const cancelsMap =
      this.jobModel && typeof this.jobModel.find === 'function' && validProfiles.length > 0
        ? await countHelperSelfCancellationsBatch(
            this.jobModel,
            validProfiles.map((p: any) => p.user_id._id),
          ).catch(() => new Map<string, number>())
        : new Map<string, number>();

    const scoreCfg = helperScoreConfigFromEnv(k => process.env[k]);
    const now = new Date();
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const haversineKm = (lat1: number, lng1: number, lat2: number, lng2: number) => {
      const dLat = toRad(lat2 - lat1);
      const dLng = toRad(lng2 - lng1);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
      return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
    };

    return validProfiles.map((p: any) => {
      const safe = this.toSafePublicProfile(p);
      const uId = String(safe?.user_id?._id ?? '');
      const hCoords = safe?.location?.coordinates;
      const distKm =
        Array.isArray(hCoords) &&
        hCoords.length >= 2 &&
        Number.isFinite(coordinates[0]) &&
        Number.isFinite(coordinates[1])
          ? haversineKm(coordinates[1], coordinates[0], hCoords[1], hCoords[0])
          : -1;
      const cancelsInWindow = countCancellationsInWindow(
        safe.cancellation_timestamps ?? [],
        now,
        scoreCfg.windowDays,
      );
      const scoreRes = computeHelperScore(
        {
          distanceKm: distKm,
          completedJobs: Number(safe.completed_jobs ?? 0) || 0,
          helperCancels: cancelsMap.get(uId) ?? 0,
          rating: safe.rating ?? null,
          cancellationsInWindow: cancelsInWindow,
        },
        scoreCfg,
      );
      const effectiveScore =
        distKm >= 0
          ? scoreRes.total
          : typeof safe.performance_score === 'number'
            ? safe.performance_score
            : scoreRes.total;
      const tierInfo = resolveHelperTier(effectiveScore);
      safe.distance_km = distKm >= 0 ? distKm : undefined;
      safe.score = effectiveScore;
      safe.tier = tierInfo.tier;
      return safe;
    });
  }
}
