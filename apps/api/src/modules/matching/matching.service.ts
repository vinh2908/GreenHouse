import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { AdminActor, AdminAuditService } from '../admin/admin-audit.service';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import { HelperProfile, HelperProfileDocument } from '../helpers/schemas/helper-profile.schema';
import { HungarianAlgorithm, AssignmentResult } from './algorithms/hungarian.algorithm';
import { HelperStatus, VerificationStatus, JobStatus, UserRole } from '@homemate/types';
import { AppGateway } from '../chat/app.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { MatchingCacheService } from './matching-cache.service';
import { SOCKET_EVENTS } from '@homemate/constants';
import {
  computeHelperScore,
  countCancellationsInWindow,
  countHelperSelfCancellations,
  countHelperSelfCancellationsBatch,
  helperScoreConfigFromEnv,
} from '../helpers/utils/helper-score';

export interface MatchPair {
  job: {
    _id: string;
    title: string;
    district: string;
  };
  helper: {
    _id: string;
    full_name: string;
    phone: string;
    average_rating: number;
    distance_km: number;
  };
  match_score: number;
  match_reasons: string[];
}

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  constructor(
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @InjectModel(HelperProfile.name) private helperModel: Model<HelperProfileDocument>,
    private readonly gateway: AppGateway,
    private readonly notificationsService: NotificationsService,
    private readonly cache: MatchingCacheService,
    @Optional() private readonly adminAuditService?: AdminAuditService,
  ) {}

  /**
   * Tính khoảng cách địa lý theo công thức Haversine (km)
   */
  private calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Bán kính Trái Đất (km)
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c * 10) / 10;
  }

  /**
   * Tính điểm số tương thích giữa 1 Thợ và 1 Công việc (0 - 100 điểm)
   */
  // R41: 1 công thức điểm thợ duy nhất — helpers/utils/helper-score.ts
  // (computeHelperScore, Distance 40 + Jobs 25 + Rating 20 + Completion 15).
  public computeUtilityScore(
    helper: any,
    job: any,
    helperCancels?: number,
  ): { score: number; distance_km: number; reasons: string[] } {
    const jobCoords = job.address?.location?.coordinates; // [lon, lat]
    const helperCoords = helper.location?.coordinates;
    const hasCoords = !!jobCoords && !!helperCoords;
    const distanceKm = hasCoords
      ? this.calculateDistanceKm(helperCoords[1], helperCoords[0], jobCoords[1], jobCoords[0])
      : -1;
    const config = helperScoreConfigFromEnv(key => process.env[key]);
    const resolvedCancels =
      typeof helperCancels === 'number'
        ? helperCancels
        : Number(helper.helperCancels ?? helper.helper_cancels ?? 0) || 0;
    const result = computeHelperScore(
      {
        distanceKm,
        completedJobs: Number(helper.completed_jobs ?? 0) || 0,
        helperCancels: resolvedCancels,
        rating: helper.rating || 0,
        cancellationsInWindow: countCancellationsInWindow(
          helper.cancellation_timestamps ?? [],
          new Date(),
          config.windowDays,
        ),
      },
      config,
    );
    return { score: result.total, distance_km: distanceKm, reasons: result.reasons };
  }

  /**
   * Ghép cặp tối ưu hàng loạt (Batch Matching với Hungarian Algorithm)
   * Phân bổ N thợ <-> M công việc sao cho tổng điểm hữu dụng toàn hệ thống là LỚN NHẤT
   */
  async matchBatchJobs(actor?: AdminActor): Promise<{
    total_matched: number;
    matches: MatchPair[];
    matrix_size: string;
  }> {
    // 1. Lấy danh sách công việc đang chờ (OPEN)
    const openJobs = await this.jobModel
      .find({ status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] } })
      .populate('service_id', 'name slug')
      .limit(20)
      .exec();

    // 2. Lấy danh sách thợ đang ONLINE & Đã xác minh e-KYC
    const onlineHelpers = await this.helperModel
      .find({
        status: HelperStatus.ONLINE,
        verification_status: VerificationStatus.APPROVED,
      })
      .populate('user_id', 'full_name phone avatar')
      .limit(20)
      .exec();

    if (openJobs.length === 0 || onlineHelpers.length === 0) {
      return {
        total_matched: 0,
        matches: [],
        matrix_size: `${onlineHelpers.length} thợ x ${openJobs.length} đơn`,
      };
    }

    // 3. Xây dựng ma trận điểm lợi ích Score Matrix [Helpers x Jobs]
    const helperCancelsMap = await countHelperSelfCancellationsBatch(
      this.jobModel,
      onlineHelpers.map(h => (h.user_id as any)?._id ?? h.user_id),
    );
    const scoreMatrix: number[][] = [];
    const detailsMatrix: { distance_km: number; reasons: string[] }[][] = [];

    for (let i = 0; i < onlineHelpers.length; i++) {
      scoreMatrix[i] = [];
      detailsMatrix[i] = [];
      const hId = String((onlineHelpers[i].user_id as any)?._id ?? onlineHelpers[i].user_id);
      const cancels = helperCancelsMap.get(hId) ?? 0;
      for (let j = 0; j < openJobs.length; j++) {
        const { score, distance_km, reasons } = this.computeUtilityScore(
          onlineHelpers[i],
          openJobs[j],
          cancels,
        );
        scoreMatrix[i][j] = score;
        detailsMatrix[i][j] = { distance_km, reasons };
      }
    }

    // 4. Giải bài toán phân bổ tối ưu bằng Hungarian Algorithm
    const assignments: AssignmentResult[] = HungarianAlgorithm.maximize(scoreMatrix);

    // 5. Tổng hợp kết quả ghép cặp
    const matches: MatchPair[] = assignments.map(a => {
      const h = onlineHelpers[a.workerIndex];
      const j = openJobs[a.jobIndex];
      const details = detailsMatrix[a.workerIndex][a.jobIndex];
      const user = h.user_id as any;

      return {
        job: {
          _id: String(j._id),
          title: j.title,
          district: j.address?.district || j.address?.city || 'Chưa rõ',
        },
        helper: {
          _id: String(user?._id || h.user_id),
          full_name: user?.full_name || 'Thợ đối tác',
          phone: user?.phone || '',
          average_rating: h.rating || 0,
          distance_km: details.distance_km,
        },
        match_score: a.score,
        match_reasons: details.reasons,
      };
    });

    this.logger.log(`Hungarian matching completed: ${matches.length} pairs matched optimally.`);

    await this.adminAuditService?.record({
      actor,
      action: 'matching.batch',
      targetType: 'matching',
      targetId: 'batch',
      targetLabel: `Ghép đợt Hungarian (${onlineHelpers.length} thợ × ${openJobs.length} đơn)`,
      beforeSummary: {
        open_jobs: openJobs.length,
        online_helpers: onlineHelpers.length,
      },
      afterSummary: {
        total_matched: matches.length,
        pairs: matches.slice(0, 10).map(m => ({
          job: m.job.title,
          helper: m.helper.full_name,
          score: m.match_score,
          distance_km: m.helper.distance_km,
        })),
      },
    });

    return {
      total_matched: matches.length,
      matches,
      matrix_size: `${onlineHelpers.length} thợ x ${openJobs.length} đơn`,
    };
  }

  async listOpenJobsForMatching(limit = 50) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const now = new Date();
    return this.jobModel
      .find({
        status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
        $or: [{ helper_id: { $exists: false } }, { helper_id: null }],
        $and: [
          {
            $or: [
              { expires_at: { $exists: false } },
              { expires_at: null },
              { expires_at: { $gt: now } },
            ],
          },
        ],
      })
      .populate('service_id', 'name slug')
      .populate('customer_id', 'full_name phone')
      .select(
        'title service_id customer_id requested_tier preferred_date preferred_time_start preferred_time_end address total_price status created_at',
      )
      .sort({ created_at: -1 })
      .limit(safeLimit)
      .lean()
      .exec();
  }

  async getMatchingHistory(limit = 20) {
    if (!this.adminAuditService) return [];
    const res = await this.adminAuditService.queryLogs({
      targetType: 'matching',
      limit: Math.min(50, Math.max(1, Number(limit) || 20)),
      page: 1,
    });
    const assignRes = await this.adminAuditService.queryLogs({
      action: 'job.assign_helper',
      limit: Math.min(50, Math.max(1, Number(limit) || 20)),
      page: 1,
    });
    return [...(res.logs || []), ...(assignRes.logs || [])]
      .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, Math.min(50, Math.max(1, Number(limit) || 20)));
  }

  /**
   * B116: khi một thợ mới trở nên phù hợp (vừa ONLINE / vừa đủ điều kiện),
   * phát event cập nhật danh sách gợi ý cho khách của các đơn đang mở mà thợ
   * đó phù hợp. Chỉ phát cho khách của đơn liên quan — không broadcast.
   */
  async notifyNewSuitableHelper(helperId: string): Promise<void> {
    const helper = await this.helperModel.findOne({ user_id: new Types.ObjectId(helperId) }).exec();
    if (!helper) return;
    if (
      helper.status !== HelperStatus.ONLINE ||
      helper.verification_status !== VerificationStatus.APPROVED
    ) {
      return;
    }
    const openJobs = await this.jobModel
      .find({
        status: { $in: [JobStatus.OPEN, JobStatus.RECEIVING_QUOTES] },
        service_id: { $in: helper.service_ids ?? [] },
      })
      .limit(20)
      .exec();
    const helperCancels = await countHelperSelfCancellations(this.jobModel, helperId);
    for (const job of openJobs) {
      const { score, distance_km } = this.computeUtilityScore(helper, job, helperCancels);
      // Chỉ báo khi thợ thật sự phù hợp: điểm >= 50 hoặc (không có GPS thì
      // chỉ cần đúng dịch vụ). Tránh spam khách với thợ ở xa/điểm thấp.
      // computeUtilityScore trả distance_km = -1 khi thiếu tọa độ
      const hasLocation = distance_km != null && distance_km >= 0;
      if (score < 50 && hasLocation) continue;
      const payload = {
        job_id: String(job._id),
        helper_id: helperId,
        match_score: score,
        distance_km,
      };
      this.gateway.emitToJob(String(job._id), SOCKET_EVENTS.MATCHING_SUGGESTION_UPDATED, payload);
      this.gateway.emitToUser(
        String(job.customer_id),
        SOCKET_EVENTS.MATCHING_SUGGESTION_UPDATED,
        payload,
      );
    }
  }

  /**
   * Tìm và xếp hạng các thợ tối ưu nhất cho 1 công việc cụ thể
   */
  async findOptimalHelpersForJob(
    jobId: string,
    userId: string,
    userRoles?: string[],
    limit = 10,
  ): Promise<MatchPair[]> {
    // B63: mặc định 10, kẹp trong 1–20 (controller đã trả 400 cho giá trị
    // ngoài khoảng; đây là lớp phòng thủ cho caller gọi trực tiếp service).
    const take = Number.isInteger(limit) ? Math.min(20, Math.max(1, limit)) : 10;
    const job = await this.jobModel.findById(jobId).populate('service_id').exec();
    if (!job) throw new NotFoundException('Công việc không tồn tại');

    // A66: Chỉ chủ đơn hoặc Admin mới xem được danh sách thợ gợi ý
    const isAdmin = (userRoles ?? []).includes(UserRole.ADMIN);
    const isOwner = String(job.customer_id) === userId;
    if (!isAdmin && !isOwner) {
      throw new ForbiddenException('Bạn không có quyền xem gợi ý thợ cho công việc này');
    }

    // B67: Trả cache nếu còn hạn (TTL 5 phút) — kiểm tra sau bước phân quyền
    const cached = await this.cache.get<MatchPair[]>(jobId, take);
    if (cached) return cached;

    // B68: Lọc trước rồi mới tính điểm — chỉ thợ đúng service của đơn
    // (bỏ lọc khi đơn không gắn service, vd đơn tự viết) và trong khu vực.
    const jobServiceId = (job.service_id as any)?._id ?? job.service_id;
    const helperFilter: Record<string, unknown> = {
      status: HelperStatus.ONLINE,
      verification_status: VerificationStatus.APPROVED,
    };
    if (jobServiceId) helperFilter.service_ids = jobServiceId;
    const helpers = await this.helperModel
      .find(helperFilter)
      .populate('user_id', 'full_name phone avatar')
      .exec();

    // Trong khu vực: ≤ 20km khi cả 2 bên đều có tọa độ; thợ chưa có tọa độ
    // vẫn giữ lại để tính điểm (không tự loại vì thiếu vị trí).
    const jobCoords = job.address?.location?.coordinates; // [lon, lat]
    const inArea = helpers.filter(h => {
      const coords = (h as any).location?.coordinates;
      if (!jobCoords || !coords) return true;
      return this.calculateDistanceKm(coords[1], coords[0], jobCoords[1], jobCoords[0]) <= 20;
    });

    const helperCancelsMap = await countHelperSelfCancellationsBatch(
      this.jobModel,
      inArea.map(h => (h.user_id as any)?._id ?? h.user_id),
    );
    const scored = inArea.map(h => {
      const hId = String((h.user_id as any)?._id ?? h.user_id);
      const { score, distance_km, reasons } = this.computeUtilityScore(
        h,
        job,
        helperCancelsMap.get(hId) ?? 0,
      );
      const user = h.user_id as any;
      return {
        job: {
          _id: String(job._id),
          title: job.title,
          district: job.address?.district || job.address?.city || 'Chưa rõ',
        },
        helper: {
          _id: String(user?._id || h.user_id),
          full_name: user?.full_name || 'Thợ đối tác',
          phone: user?.phone || '',
          average_rating: h.rating || 0,
          distance_km,
        },
        match_score: score,
        match_reasons: reasons,
      };
    });

    scored.sort((a, b) => b.match_score - a.match_score);
    const result = scored.slice(0, take);
    // B67: Lưu cache 5 phút cho lần gọi sau
    await this.cache.set(jobId, take, result);
    return result;
  }

  /**
   * B67: Xoá cache gợi ý thợ của 1 đơn — gọi khi đơn thay đổi (thợ mới báo
   * giá, chọn báo giá, huỷ đơn) để lần gợi ý sau tính lại từ dữ liệu mới.
   */
  async invalidateOptimalHelpersCache(jobId: string): Promise<void> {
    await this.cache.invalidateJob(jobId);
  }
}
