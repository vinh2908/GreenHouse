import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Review, ReviewDocument } from './schemas/review.schema';
import { CreateReviewDto, HelperReplyDto } from './dto/review.dto';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import { HelperProfile, HelperProfileDocument } from '../helpers/schemas/helper-profile.schema';
import { JobStatus } from '@homemate/types';
import { NOTIFICATION_TYPES } from '@homemate/constants';
import { NotificationsService } from '../notifications/notifications.service';
import { escapeRegexSafe, parseVnDateRange } from '../admin/admin-audit.service';
import {
  computeCompletionRatePercent,
  computeHelperScore,
  countCancellationsInWindow,
  countHelperSelfCancellations,
  helperScoreConfigFromEnv,
  helperScoreInputFromProfile,
  pruneCancellationTimestamps,
} from '../helpers/utils/helper-score';

@Injectable()
export class ReviewsService {
  private readonly logger = new Logger(ReviewsService.name);

  constructor(
    @InjectModel(Review.name) private reviewModel: Model<ReviewDocument>,
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @InjectModel(HelperProfile.name) private helperModel: Model<HelperProfileDocument>,
    private readonly notificationsService: NotificationsService,
  ) {}

  // ─── Customer: Create review after job completion ──────────────────────────

  async createReview(customerId: string, dto: CreateReviewDto): Promise<ReviewDocument> {
    const job = await this.jobModel.findById(dto.job_id).exec();
    if (!job) throw new NotFoundException('Công việc không tồn tại');
    if (job.customer_id.toString() !== customerId) {
      throw new ForbiddenException('Bạn chỉ có thể đánh giá công việc của mình');
    }
    if (job.status !== JobStatus.COMPLETED || !job.helper_id) {
      throw new BadRequestException('Chỉ đánh giá được công việc đã hoàn thành');
    }

    const existing = await this.reviewModel.findOne({ job_id: job._id }).exec();
    if (existing) throw new ConflictException('Bạn đã đánh giá công việc này rồi');

    const review = await this.reviewModel.create({
      job_id: job._id,
      customer_id: new Types.ObjectId(customerId),
      helper_id: job.helper_id,
      rating: dto.rating,
      comment: dto.comment,
      rating_punctuality: dto.rating_punctuality,
      rating_quality: dto.rating_quality,
      rating_attitude: dto.rating_attitude,
      tags: dto.tags ?? [],
    });

    await this.syncHelperRating(String(job.helper_id));
    await this.notificationsService
      .create({
        userId: String(job.helper_id),
        type: NOTIFICATION_TYPES.REVIEW_RECEIVED,
        title: `Bạn nhận được đánh giá ${dto.rating}★`,
        body: dto.comment
          ? `"${dto.comment.slice(0, 100)}" — ${job.title}`
          : `Công việc "${job.title}"`,
        payload: { job_id: String(job._id), review_id: String(review._id) },
      })
      .catch(() => undefined);
    return review;
  }

  // Keep the denormalised rating on the helper profile in step with the reviews collection.
  // R11 (Copilot review): rating nuôi thành phần Rating-20 của performance_score
  // nên phải tính lại snapshot điểm tại đây — nếu không, điểm lưu trên hồ sơ
  // (hiển thị trên thẻ thợ SOS) lỗi thời ngay sau đánh giá mới, tới tận lần
  // hủy/miễn phạt tiếp theo mới được tính lại. Hoàn thành đơn KHÔNG cần tính
  // lại: completed_jobs không phải input của công thức điểm.
  private async syncHelperRating(helperId: string) {
    // Ghi điểm là việc phụ: lỗi ở đây không được chặn việc tạo/sửa/xoá đánh
    // giá (đánh giá đã lưu rồi mà sync ném lỗi thì client retry sẽ dính
    // Conflict dù đánh giá đã tồn tại). Log warn để đối soát sau.
    try {
      const stats = await this.getHelperRatingStats(helperId);
      const profile = await this.helperModel
        .findOne({ user_id: new Types.ObjectId(helperId) })
        .exec();
      if (!profile) return;
      profile.rating = stats.average_rating;
      profile.total_reviews = stats.total_reviews;

      const config = helperScoreConfigFromEnv(key => process.env[key]);
      const now = new Date();
      const pruned = pruneCancellationTimestamps(
        profile.cancellation_timestamps ?? [],
        now,
        config.windowDays,
      );
      const count = countCancellationsInWindow(pruned, now, config.windowDays);
      const helperCancels = await countHelperSelfCancellations(this.jobModel, helperId);
      const result = computeHelperScore(
        helperScoreInputFromProfile(profile, count, helperCancels),
        config,
      );
      profile.cancellation_timestamps = pruned;
      profile.cancellations_last_7_days = count;
      profile.penalty_points = result.penaltyPoints;
      profile.performance_score = result.total;
      profile.score_breakdown = result.breakdown;
      profile.completion_rate = computeCompletionRatePercent(
        profile.completed_jobs ?? 0,
        helperCancels,
      );
      profile.score_updated_at = now;
      await profile.save();
    } catch (err) {
      this.logger.warn(
        `syncHelperRating failed for helper ${helperId}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  // ─── Helper: Reply to review ───────────────────────────────────────────────

  async replyToReview(
    helperId: string,
    reviewId: string,
    dto: HelperReplyDto,
  ): Promise<ReviewDocument> {
    const review = await this.reviewModel.findById(reviewId).exec();
    if (!review) throw new NotFoundException('Đánh giá không tồn tại');
    if (review.helper_id.toString() !== helperId) throw new ForbiddenException();
    // B72: sửa được câu trả lời của mình trong 24h sau khi trả lời, lưu lịch sử sửa
    if (review.helper_reply) {
      if (!review.helper_replied_at) {
        throw new BadRequestException('Không thể sửa câu trả lời này');
      }
      const elapsedMs = Date.now() - new Date(review.helper_replied_at).getTime();
      if (elapsedMs > 24 * 60 * 60 * 1000) {
        throw new BadRequestException('Đã quá 24 giờ, không thể sửa câu trả lời nữa');
      }
      review.reply_history = [
        ...(review.reply_history ?? []),
        { reply: review.helper_reply, edited_at: new Date(review.helper_replied_at) },
      ];
      review.helper_reply = dto.reply;
      review.helper_replied_at = new Date();
      return review.save();
    }

    review.helper_reply = dto.reply;
    review.helper_replied_at = new Date();
    return review.save();
  }

  // ─── Resolve helper User._id from either User._id or HelperProfile._id ────

  private async resolveHelperUserId(idOrProfileId: string): Promise<string> {
    if (!Types.ObjectId.isValid(idOrProfileId)) return idOrProfileId;
    if (typeof this.helperModel?.findById === 'function') {
      try {
        const profile = await this.helperModel
          .findById(idOrProfileId)
          .select('user_id')
          .lean()
          .exec();
        if ((profile as any)?.user_id) {
          return String((profile as any).user_id);
        }
      } catch {
        // Fallback to raw ID if helper lookup fails
      }
    }
    return idOrProfileId;
  }

  // ─── Get reviews for a helper ─────────────────────────────────────────────

  async getHelperReviews(helperId: string, page = 1, limit = 10) {
    const resolvedId = await this.resolveHelperUserId(helperId);
    if (!Types.ObjectId.isValid(resolvedId)) {
      return { reviews: [], total: 0, page, limit, total_pages: 0 };
    }
    const skip = (page - 1) * limit;
    // B71: đánh giá đã bị admin ẩn (kháng nghị được chấp nhận) không hiện công khai
    const query = { helper_id: new Types.ObjectId(resolvedId), is_hidden: { $ne: true } };
    const [reviews, total] = await Promise.all([
      this.reviewModel
        .find(query)
        .populate('customer_id', 'full_name avatar')
        .populate('job_id', 'title')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.reviewModel.countDocuments(query).exec(),
    ]);

    return { reviews, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  // ─── B71: Helper kháng nghị đánh giá ──────────────────────────────────────
  async appealReview(helperId: string, reviewId: string, reason: string): Promise<ReviewDocument> {
    const review = await this.reviewModel.findById(reviewId).exec();
    if (!review) throw new NotFoundException('Đánh giá không tồn tại');
    if (review.helper_id.toString() !== helperId) throw new ForbiddenException();
    if (review.appeal_status === 'pending') {
      throw new ConflictException('Đánh giá này đang chờ admin xử lý kháng nghị');
    }
    review.appeal_reason = reason;
    review.appeal_status = 'pending';
    review.appealed_at = new Date();
    const saved = await review.save();
    // B71: không tự ẩn khi thợ kháng nghị — chỉ báo admin xử lý
    await this.notificationsService
      .notifyAdmins({
        type: NOTIFICATION_TYPES.REVIEW_APPEAL,
        title: 'Kháng nghị đánh giá mới',
        body: `Thợ đã kháng nghị đánh giá ${review.rating}★: "${reason.slice(0, 120)}"`,
        payload: { review_id: String(review._id), job_id: String(review.job_id) },
      })
      .catch(() => undefined);
    return saved;
  }

  // ─── B71: Admin quyết định kháng nghị ─────────────────────────────────────
  async resolveAppeal(reviewId: string, decision: 'upheld' | 'rejected'): Promise<ReviewDocument> {
    const review = await this.reviewModel.findById(reviewId).exec();
    if (!review) throw new NotFoundException('Đánh giá không tồn tại');
    if (review.appeal_status !== 'pending') {
      throw new BadRequestException('Đánh giá này không có kháng nghị đang chờ xử lý');
    }
    review.appeal_status = decision;
    // upheld = kháng nghị đúng → ẩn đánh giá; rejected = giữ hiển thị
    if (decision === 'upheld') review.is_hidden = true;
    const saved = await review.save();
    await this.syncHelperRating(String(review.helper_id));
    await this.notificationsService
      .create({
        userId: String(review.helper_id),
        type: NOTIFICATION_TYPES.REVIEW_APPEAL,
        title:
          decision === 'upheld'
            ? 'Kháng nghị đánh giá được chấp nhận'
            : 'Kháng nghị đánh giá bị từ chối',
        body:
          decision === 'upheld'
            ? 'Đánh giá bạn kháng nghị đã được ẩn khỏi trang công khai.'
            : 'Đánh giá bạn kháng nghị vẫn được giữ hiển thị.',
        payload: { review_id: String(review._id), job_id: String(review.job_id) },
      })
      .catch(() => undefined);
    return saved;
  }

  // ─── B71: Admin ẩn/hiện đánh giá ──────────────────────────────────────────
  async setReviewVisibility(reviewId: string, hidden: boolean): Promise<ReviewDocument> {
    const review = await this.reviewModel.findById(reviewId).exec();
    if (!review) throw new NotFoundException('Đánh giá không tồn tại');
    review.is_hidden = hidden;
    const saved = await review.save();
    await this.syncHelperRating(String(review.helper_id));
    return saved;
  }

  // ─── B1: Admin quản lý đánh giá ─────────────────────────────────────────────
  // Trả lời thay mặt nền tảng (admin_reply), ẩn/hiện, xoá đánh giá.
  async adminReplyToReview(reviewId: string, reply: string): Promise<ReviewDocument> {
    const review = await this.reviewModel.findById(reviewId).exec();
    if (!review) throw new NotFoundException('Đánh giá không tồn tại');
    review.admin_reply = reply;
    review.admin_replied_at = new Date();
    return review.save();
  }

  async adminSetHidden(reviewId: string, hidden: boolean): Promise<ReviewDocument> {
    return this.setReviewVisibility(reviewId, hidden);
  }

  async adminDeleteReview(reviewId: string): Promise<{ deleted: boolean; id: string }> {
    const review = await this.reviewModel.findById(reviewId).exec();
    if (!review) throw new NotFoundException('Đánh giá không tồn tại');
    await this.reviewModel.findByIdAndDelete(reviewId).exec();
    await this.syncHelperRating(String(review.helper_id));
    return { deleted: true, id: reviewId };
  }

  async bulkSetVisibility(reviewIds: string[], hidden: boolean) {
    const validIds = [...new Set((reviewIds ?? []).filter(id => Types.ObjectId.isValid(id)))];
    if (validIds.length === 0) {
      throw new BadRequestException('Vui lòng chọn ít nhất một đánh giá hợp lệ');
    }
    if (validIds.length > 50) {
      throw new BadRequestException('Chỉ được phép thao tác tối đa 50 đánh giá mỗi lần');
    }

    const objectIds = validIds.map(id => new Types.ObjectId(id));
    const docs = await this.reviewModel
      .find({ _id: { $in: objectIds } })
      .select('_id helper_id')
      .lean()
      .exec();
    const res = await this.reviewModel
      .updateMany({ _id: { $in: objectIds } }, { $set: { is_hidden: hidden } })
      .exec();

    const helperIds = [...new Set(docs.map((d: any) => String(d.helper_id)).filter(Boolean))];
    await Promise.all(helperIds.map(hid => this.syncHelperRating(hid).catch(() => undefined)));

    return {
      updated_count: res.modifiedCount ?? docs.length,
      is_hidden: hidden,
    };
  }

  // ─── Get rating stats for a helper ────────────────────────────────────────

  async getHelperRatingStats(helperId: string) {
    const resolvedId = await this.resolveHelperUserId(helperId);
    if (!Types.ObjectId.isValid(resolvedId)) {
      return {
        average_rating: 0,
        total_reviews: 0,
        rating_breakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      };
    }
    const stats = await this.reviewModel
      .aggregate([
        { $match: { helper_id: new Types.ObjectId(resolvedId), is_hidden: { $ne: true } } },
        {
          $group: {
            _id: null,
            average_rating: { $avg: '$rating' },
            total_reviews: { $sum: 1 },
            avg_punctuality: { $avg: '$rating_punctuality' },
            avg_quality: { $avg: '$rating_quality' },
            avg_attitude: { $avg: '$rating_attitude' },
            rating_1: { $sum: { $cond: [{ $eq: ['$rating', 1] }, 1, 0] } },
            rating_2: { $sum: { $cond: [{ $eq: ['$rating', 2] }, 1, 0] } },
            rating_3: { $sum: { $cond: [{ $eq: ['$rating', 3] }, 1, 0] } },
            rating_4: { $sum: { $cond: [{ $eq: ['$rating', 4] }, 1, 0] } },
            rating_5: { $sum: { $cond: [{ $eq: ['$rating', 5] }, 1, 0] } },
          },
        },
      ])
      .exec();

    if (!stats.length) {
      return {
        average_rating: 0,
        total_reviews: 0,
        rating_breakdown: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      };
    }

    const s = stats[0];
    return {
      average_rating: Math.round(s.average_rating * 10) / 10,
      total_reviews: s.total_reviews,
      avg_punctuality: s.avg_punctuality ? Math.round(s.avg_punctuality * 10) / 10 : null,
      avg_quality: s.avg_quality ? Math.round(s.avg_quality * 10) / 10 : null,
      avg_attitude: s.avg_attitude ? Math.round(s.avg_attitude * 10) / 10 : null,
      rating_breakdown: {
        1: s.rating_1,
        2: s.rating_2,
        3: s.rating_3,
        4: s.rating_4,
        5: s.rating_5,
      },
    };
  }

  // ─── Get review for a specific job ───────────────────────────────────────

  async getReviewByJob(jobId: string): Promise<ReviewDocument | null> {
    return this.reviewModel
      .findOne({ job_id: new Types.ObjectId(jobId) })
      .populate('customer_id', 'full_name avatar')
      .exec();
  }

  // ─── Get reviews written by a customer ───────────────────────────────────

  async getCustomerReviews(customerId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;
    const [reviews, total] = await Promise.all([
      this.reviewModel
        .find({ customer_id: new Types.ObjectId(customerId) })
        .populate('helper_id', 'full_name avatar')
        .populate('job_id', 'title')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.reviewModel.countDocuments({ customer_id: new Types.ObjectId(customerId) }).exec(),
    ]);
    return { reviews, total, page, limit, total_pages: Math.ceil(total / limit) };
  }

  // ─── Admin: Get all reviews ───────────────────────────────────────────────

  async getAllReviews(
    minRating?: number,
    maxRating?: number,
    page = 1,
    limit = 20,
    appealStatus?: string,
    search?: string,
    isHidden?: string,
    from?: string,
    to?: string,
  ) {
    const query: Record<string, unknown> = {};
    if (appealStatus === 'pending' || appealStatus === 'upheld' || appealStatus === 'rejected') {
      query['appeal_status'] = appealStatus;
    }
    if (isHidden === 'true') query['is_hidden'] = true;
    else if (isHidden === 'false') query['is_hidden'] = false;

    if (minRating || maxRating) {
      query['rating'] = {};
      if (minRating) (query['rating'] as Record<string, unknown>)['$gte'] = minRating;
      if (maxRating) (query['rating'] as Record<string, unknown>)['$lte'] = maxRating;
    }

    const { fromDate, toDate } = parseVnDateRange(from, to);
    if (fromDate || toDate) {
      const createdAt: Record<string, Date> = {};
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
      query['created_at'] = createdAt;
    }

    if (search?.trim()) {
      const q = search.trim();
      const safe = escapeRegexSafe(q);
      const orClauses: Record<string, unknown>[] = [
        { comment: { $regex: safe, $options: 'i' } },
        { helper_reply: { $regex: safe, $options: 'i' } },
        { admin_reply: { $regex: safe, $options: 'i' } },
      ];
      if (Types.ObjectId.isValid(q)) {
        const oid = new Types.ObjectId(q);
        orClauses.push({ _id: oid }, { job_id: oid }, { customer_id: oid }, { helper_id: oid });
      }
      const UserModel = this.reviewModel.db?.models?.User;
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
      query['$or'] = orClauses;
    }

    const skip = (page - 1) * limit;
    const [reviews, total] = await Promise.all([
      this.reviewModel
        .find(query)
        .populate('customer_id', 'full_name phone avatar')
        .populate('helper_id', 'full_name phone avatar')
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limit)
        .exec(),
      this.reviewModel.countDocuments(query).exec(),
    ]);
    return { reviews, total, page, limit, total_pages: Math.ceil(total / limit) };
  }
}
