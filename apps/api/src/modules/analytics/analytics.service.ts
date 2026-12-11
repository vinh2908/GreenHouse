import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Transaction, TransactionDocument } from '../payments/schemas/payment.schema';
import { Review, ReviewDocument } from '../reviews/schemas/review.schema';
import { buildUtf8BomCsv, parseVnDateRange } from '../admin/admin-audit.service';

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Transaction.name) private transactionModel: Model<TransactionDocument>,
    @InjectModel(Review.name) private reviewModel: Model<ReviewDocument>,
  ) {}

  private buildDateMatch(field: string, from?: string, to?: string, defaultDays?: number) {
    const { fromDate, toDate } = parseVnDateRange(from, to);
    if (fromDate || toDate) {
      const range: Record<string, Date> = {};
      if (fromDate) range['$gte'] = fromDate;
      if (toDate) range['$lte'] = toDate;
      return { [field]: range };
    }
    if (defaultDays !== undefined) {
      const since = new Date();
      since.setDate(since.getDate() - defaultDays);
      return { [field]: { $gte: since } };
    }
    return {};
  }

  // ─── Jobs per day (last N days or custom range) ────────────────────────────

  async getJobsPerDay(days = 30, from?: string, to?: string) {
    const match = this.buildDateMatch('created_at', from, to, days);
    return this.jobModel
      .aggregate([
        { $match: match },
        {
          $group: {
            _id: {
              $dateToString: { format: '%Y-%m-%d', date: '$created_at', timezone: '+07:00' },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { date: '$_id', count: 1, _id: 0 } },
      ])
      .exec();
  }

  // ─── Jobs by status breakdown ──────────────────────────────────────────────

  async getJobsByStatus(from?: string, to?: string) {
    const match = this.buildDateMatch('created_at', from, to);
    return this.jobModel
      .aggregate([
        ...(Object.keys(match).length ? [{ $match: match }] : []),
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
        { $project: { status: '$_id', count: 1, _id: 0 } },
        { $sort: { count: -1 } },
      ])
      .exec();
  }

  // ─── Revenue per month (last 6 months or custom range) ─────────────────────

  // B89: doanh thu theo tháng = tổng thu (payment) − tiền hoàn (refund) − phí
  // (commission/phí sàn). Trả cả gross và net để admin đối soát.
  async getRevenuePerMonth(months = 6, from?: string, to?: string) {
    const { fromDate, toDate } = parseVnDateRange(from, to);
    const createdAt: Record<string, Date> = {};
    if (fromDate || toDate) {
      if (fromDate) createdAt['$gte'] = fromDate;
      if (toDate) createdAt['$lte'] = toDate;
    } else {
      const since = new Date();
      since.setMonth(since.getMonth() - months);
      createdAt['$gte'] = since;
    }

    const rows = await this.transactionModel
      .aggregate([
        {
          $match: {
            type: { $in: ['payment', 'refund', 'commission'] },
            status: 'success',
            created_at: createdAt,
          },
        },
        {
          $group: {
            _id: {
              month: {
                $dateToString: { format: '%Y-%m', date: '$created_at', timezone: '+07:00' },
              },
              type: '$type',
            },
            total: { $sum: '$amount' },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.month': 1 } },
      ])
      .exec();

    const byMonth = new Map<
      string,
      { gross: number; refunds: number; fees: number; count: number }
    >();
    for (const r of rows as any[]) {
      const m = r._id.month as string;
      const cur = byMonth.get(m) ?? { gross: 0, refunds: 0, fees: 0, count: 0 };
      if (r._id.type === 'payment') {
        cur.gross += r.total;
        cur.count += r.count;
      } else if (r._id.type === 'refund') cur.refunds += r.total;
      else if (r._id.type === 'commission') cur.fees += r.total;
      byMonth.set(m, cur);
    }
    return [...byMonth.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, v]) => ({
        month,
        total: v.gross - v.refunds - v.fees, // net — giữ key 'total' cho client cũ
        gross: v.gross,
        refunds: v.refunds,
        fees: v.fees,
        net: v.gross - v.refunds - v.fees,
        count: v.count,
      }));
  }

  /** B89: cộng dồn 1 kỳ: { gross, refunds, fees, net } */
  private async sumRevenue(
    from?: Date,
    to?: Date,
  ): Promise<{ gross: number; refunds: number; fees: number; net: number }> {
    const match: Record<string, unknown> = {
      type: { $in: ['payment', 'refund', 'commission'] },
      status: 'success',
    };
    if (from || to) {
      const created: Record<string, Date> = {};
      if (from) created['$gte'] = from;
      if (to) created['$lte'] = to;
      match['created_at'] = created;
    }
    const rows = await this.transactionModel
      .aggregate([{ $match: match }, { $group: { _id: '$type', total: { $sum: '$amount' } } }])
      .exec();
    let gross = 0,
      refunds = 0,
      fees = 0;
    for (const r of rows as any[]) {
      if (r._id === 'payment') gross = r.total;
      else if (r._id === 'refund') refunds = r.total;
      else if (r._id === 'commission') fees = r.total;
    }
    return { gross, refunds, fees, net: gross - refunds - fees };
  }

  // ─── New users per day ─────────────────────────────────────────────────────

  async getNewUsersPerDay(days = 30, from?: string, to?: string) {
    const match = this.buildDateMatch('created_at', from, to, days);
    return this.userModel
      .aggregate([
        { $match: { ...match, is_deleted: false } },
        {
          $group: {
            _id: {
              $dateToString: { format: '%Y-%m-%d', date: '$created_at', timezone: '+07:00' },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { date: '$_id', count: 1, _id: 0 } },
      ])
      .exec();
  }

  // ─── Top helpers by completed jobs ────────────────────────────────────────

  async getTopHelpers(limit = 10, from?: string, to?: string) {
    const dateMatch = this.buildDateMatch('created_at', from, to);
    return this.jobModel
      .aggregate([
        { $match: { status: 'completed', helper_id: { $exists: true }, ...dateMatch } },
        {
          $group: {
            _id: '$helper_id',
            completed_jobs: { $sum: 1 },
            total_receives: { $sum: { $ifNull: ['$helper_receives', 0] } },
          },
        },
        { $sort: { completed_jobs: -1 } },
        { $limit: limit },
        {
          $lookup: {
            from: 'users',
            localField: '_id',
            foreignField: '_id',
            as: 'user',
          },
        },
        {
          $lookup: {
            from: 'helperprofiles',
            localField: '_id',
            foreignField: 'user_id',
            as: 'profile',
          },
        },
        {
          $project: {
            helper_id: '$_id',
            completed_jobs: 1,
            total_receives: 1,
            full_name: { $arrayElemAt: ['$user.full_name', 0] },
            phone: { $arrayElemAt: ['$user.phone', 0] },
            rating: { $ifNull: [{ $arrayElemAt: ['$profile.rating', 0] }, 0] },
            _id: 0,
          },
        },
      ])
      .exec();
  }

  // ─── Average rating per service ────────────────────────────────────────────

  async getRatingByService(from?: string, to?: string) {
    const dateMatch = this.buildDateMatch('created_at', from, to);
    return this.reviewModel
      .aggregate([
        ...(Object.keys(dateMatch).length ? [{ $match: dateMatch }] : []),
        {
          $lookup: {
            from: 'jobs',
            localField: 'job_id',
            foreignField: '_id',
            as: 'job',
          },
        },
        { $unwind: '$job' },
        {
          $group: {
            _id: '$job.service_id',
            avg_rating: { $avg: '$rating' },
            total_reviews: { $sum: 1 },
          },
        },
        {
          $lookup: {
            from: 'services',
            localField: '_id',
            foreignField: '_id',
            as: 'service',
          },
        },
        {
          $project: {
            service_id: '$_id',
            service_name: { $arrayElemAt: ['$service.name', 0] },
            avg_rating: { $round: ['$avg_rating', 1] },
            total_reviews: 1,
            review_count: '$total_reviews',
            _id: 0,
          },
        },
        { $sort: { avg_rating: -1 } },
      ])
      .exec();
  }

  // ─── Summary stats ─────────────────────────────────────────────────────────

  async getSummary(from?: string, to?: string) {
    // T2: Mốc tháng theo múi giờ Việt Nam Asia/Ho_Chi_Minh (UTC+7)
    const vnNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const vnYear = vnNow.getUTCFullYear();
    const vnMonth = vnNow.getUTCMonth(); // 0-based
    const startOfMonth = new Date(Date.UTC(vnYear, vnMonth, 1) - 7 * 60 * 60 * 1000);
    const startOfLastMonth = new Date(Date.UTC(vnYear, vnMonth - 1, 1) - 7 * 60 * 60 * 1000);
    const endOfLastMonth = new Date(
      Date.UTC(vnYear, vnMonth, 0, 23, 59, 59, 999) - 7 * 60 * 60 * 1000,
    );

    const { fromDate, toDate } = parseVnDateRange(from, to);
    const hasCustomRange = Boolean(fromDate || toDate);
    const customRangeMatch = this.buildDateMatch('created_at', from, to);

    const [
      thisMonthJobs,
      lastMonthJobs,
      thisMonthRevenue,
      lastMonthRevenue,
      thisMonthUsers,
      lastMonthUsers,
      avgRating,
      rangeJobs,
      rangeRevenue,
      rangeUsers,
    ] = await Promise.all([
      this.jobModel.countDocuments({ created_at: { $gte: startOfMonth } }).exec(),
      this.jobModel
        .countDocuments({ created_at: { $gte: startOfLastMonth, $lte: endOfLastMonth } })
        .exec(),
      this.sumRevenue(startOfMonth),
      this.sumRevenue(startOfLastMonth, endOfLastMonth),
      this.userModel
        .countDocuments({ created_at: { $gte: startOfMonth }, is_deleted: false })
        .exec(),
      this.userModel
        .countDocuments({
          created_at: { $gte: startOfLastMonth, $lte: endOfLastMonth },
          is_deleted: false,
        })
        .exec(),
      this.reviewModel
        .aggregate([
          ...(hasCustomRange ? [{ $match: customRangeMatch }] : []),
          { $group: { _id: null, avg: { $avg: '$rating' } } },
        ])
        .exec(),
      hasCustomRange
        ? this.jobModel.countDocuments(customRangeMatch).exec()
        : Promise.resolve(null),
      hasCustomRange ? this.sumRevenue(fromDate, toDate) : Promise.resolve(null),
      hasCustomRange
        ? this.userModel.countDocuments({ ...customRangeMatch, is_deleted: false }).exec()
        : Promise.resolve(null),
    ]);

    const thisMonthRev = (thisMonthRevenue as { net: number }).net;
    const lastMonthRev = (lastMonthRevenue as { net: number }).net;
    const avg = avgRating[0]?.avg ?? 0;

    return {
      jobs: {
        this_month: thisMonthJobs,
        last_month: lastMonthJobs,
        ...(rangeJobs !== null ? { selected_range: rangeJobs } : {}),
        growth_pct:
          lastMonthJobs > 0
            ? Math.round(((thisMonthJobs - lastMonthJobs) / lastMonthJobs) * 100)
            : 0,
      },
      revenue: {
        this_month: thisMonthRev,
        last_month: lastMonthRev,
        gross_this_month: (thisMonthRevenue as { gross: number }).gross,
        refunds_this_month: (thisMonthRevenue as { refunds: number }).refunds,
        fees_this_month: (thisMonthRevenue as { fees: number }).fees,
        net_this_month: thisMonthRev,
        gross_last_month: (lastMonthRevenue as { gross: number }).gross,
        refunds_last_month: (lastMonthRevenue as { refunds: number }).refunds,
        fees_last_month: (lastMonthRevenue as { fees: number }).fees,
        net_last_month: lastMonthRev,
        ...(rangeRevenue !== null ? { selected_range: rangeRevenue } : {}),
        growth_pct:
          lastMonthRev > 0 ? Math.round(((thisMonthRev - lastMonthRev) / lastMonthRev) * 100) : 0,
      },
      users: {
        this_month: thisMonthUsers,
        last_month: lastMonthUsers,
        ...(rangeUsers !== null ? { selected_range: rangeUsers } : {}),
        growth_pct:
          lastMonthUsers > 0
            ? Math.round(((thisMonthUsers - lastMonthUsers) / lastMonthUsers) * 100)
            : 0,
      },
      avg_rating: Math.round(avg * 10) / 10,
    };
  }

  // ─── Comprehensive Report (separated from Dashboard) ───────────────────────

  async getReport(from?: string, to?: string) {
    const { fromDate, toDate } = parseVnDateRange(from, to);
    const createdAt: Record<string, Date> = {};
    if (fromDate) createdAt['$gte'] = fromDate;
    if (toDate) createdAt['$lte'] = toDate;
    const hasRange = Boolean(fromDate || toDate);
    const jobMatch = hasRange ? { created_at: createdAt } : {};

    const txCreatedAt: Record<string, Date> = {};
    if (fromDate || toDate) {
      if (fromDate) txCreatedAt['$gte'] = fromDate;
      if (toDate) txCreatedAt['$lte'] = toDate;
    } else {
      const since30 = new Date();
      since30.setDate(since30.getDate() - 30);
      txCreatedAt['$gte'] = since30;
    }

    const [
      revenueTotal,
      revenueDailyRows,
      revenueMonthly,
      jobsByStatus,
      jobsByService,
      topHelpers,
      topCustomers,
      ratingByService,
      newUsersCount,
    ] = await Promise.all([
      this.sumRevenue(fromDate, toDate),
      this.transactionModel
        .aggregate([
          {
            $match: {
              type: { $in: ['payment', 'refund', 'commission'] },
              status: 'success',
              created_at: txCreatedAt,
            },
          },
          {
            $group: {
              _id: {
                date: {
                  $dateToString: { format: '%Y-%m-%d', date: '$created_at', timezone: '+07:00' },
                },
                type: '$type',
              },
              total: { $sum: '$amount' },
              count: { $sum: 1 },
            },
          },
          { $sort: { '_id.date': 1 } },
        ])
        .exec(),
      this.getRevenuePerMonth(6, from, to),
      this.getJobsByStatus(from, to),
      this.jobModel
        .aggregate([
          ...(hasRange ? [{ $match: jobMatch }] : []),
          {
            $group: {
              _id: '$service_id',
              total_jobs: { $sum: 1 },
              completed_jobs: {
                $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
              },
              cancelled_jobs: {
                $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] },
              },
              total_price_sum: {
                $sum: {
                  $cond: [{ $eq: ['$status', 'completed'] }, { $ifNull: ['$total_price', 0] }, 0],
                },
              },
            },
          },
          {
            $lookup: {
              from: 'services',
              localField: '_id',
              foreignField: '_id',
              as: 'service',
            },
          },
          {
            $project: {
              service_id: { $toString: '$_id' },
              service_name: {
                $ifNull: [{ $arrayElemAt: ['$service.name', 0] }, 'Dịch vụ khác'],
              },
              total_jobs: 1,
              completed_jobs: 1,
              cancelled_jobs: 1,
              total_price_sum: 1,
              _id: 0,
            },
          },
          { $sort: { total_jobs: -1 } },
        ])
        .exec(),
      this.getTopHelpers(10, from, to),
      this.jobModel
        .aggregate([
          { $match: { customer_id: { $exists: true }, ...jobMatch } },
          {
            $group: {
              _id: '$customer_id',
              total_jobs: { $sum: 1 },
              completed_jobs: {
                $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
              },
              total_spent: {
                $sum: {
                  $cond: [
                    { $eq: ['$payment_status', 'paid'] },
                    { $ifNull: ['$paid_amount', 0] },
                    0,
                  ],
                },
              },
            },
          },
          { $sort: { completed_jobs: -1, total_spent: -1 } },
          { $limit: 10 },
          {
            $lookup: {
              from: 'users',
              localField: '_id',
              foreignField: '_id',
              as: 'user',
            },
          },
          {
            $project: {
              customer_id: { $toString: '$_id' },
              total_jobs: 1,
              completed_jobs: 1,
              total_spent: 1,
              full_name: { $arrayElemAt: ['$user.full_name', 0] },
              phone: { $arrayElemAt: ['$user.phone', 0] },
              _id: 0,
            },
          },
        ])
        .exec(),
      this.getRatingByService(from, to),
      this.userModel
        .countDocuments({
          is_deleted: false,
          ...(hasRange ? { created_at: createdAt } : {}),
        })
        .exec(),
    ]);

    const byDay = new Map<
      string,
      { gross: number; refunds: number; fees: number; count: number }
    >();
    for (const r of revenueDailyRows as any[]) {
      const d = r._id.date as string;
      const cur = byDay.get(d) ?? { gross: 0, refunds: 0, fees: 0, count: 0 };
      if (r._id.type === 'payment') {
        cur.gross += r.total;
        cur.count += r.count;
      } else if (r._id.type === 'refund') cur.refunds += r.total;
      else if (r._id.type === 'commission') cur.fees += r.total;
      byDay.set(d, cur);
    }
    const revenueByDay = [...byDay.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, v]) => ({
        date,
        gross: v.gross,
        refunds: v.refunds,
        fees: v.fees,
        net: v.gross - v.refunds - v.fees,
        count: v.count,
      }));

    return {
      revenue: revenueTotal,
      new_users: newUsersCount,
      revenue_by_day: revenueByDay,
      revenue_by_month: revenueMonthly,
      jobs_by_status: jobsByStatus,
      jobs_by_service: jobsByService,
      top_helpers: topHelpers,
      top_customers: topCustomers,
      rating_by_service: ratingByService,
    };
  }

  async exportReportCsv(from?: string, to?: string) {
    const report = await this.getReport(from, to);
    const headers = [
      'Nhóm báo cáo',
      'Mục / Ngày / Tháng',
      'Số lượng / Tổng thu',
      'Hoàn tiền / Hoàn thành',
      'Phí sàn / Đã hủy',
      'Doanh thu ròng / Ghi chú',
    ];
    const rows: unknown[][] = [];

    rows.push([
      'Tổng kết doanh thu',
      from || to ? `${from || '...'} đến ${to || '...'}` : 'Toàn bộ dữ liệu',
      report.revenue.gross,
      report.revenue.refunds,
      report.revenue.fees,
      report.revenue.net,
    ]);

    for (const d of report.revenue_by_day) {
      rows.push(['Doanh thu theo ngày', d.date, d.gross, d.refunds, d.fees, d.net]);
    }
    for (const m of report.revenue_by_month) {
      rows.push(['Doanh thu theo tháng', m.month, m.gross, m.refunds, m.fees, m.net]);
    }
    for (const s of report.jobs_by_status as any[]) {
      rows.push(['Đơn theo trạng thái', s.status, s.count, '', '', '']);
    }
    for (const svc of report.jobs_by_service as any[]) {
      rows.push([
        'Đơn theo dịch vụ',
        svc.service_name,
        svc.total_jobs,
        svc.completed_jobs,
        svc.cancelled_jobs,
        svc.total_price_sum,
      ]);
    }
    for (const h of report.top_helpers as any[]) {
      rows.push([
        'Thợ hoạt động nhiều nhất',
        `${h.full_name || ''} (${h.phone || ''})`,
        h.completed_jobs,
        '',
        '',
        h.total_receives ?? 0,
      ]);
    }
    for (const c of report.top_customers as any[]) {
      rows.push([
        'Khách đặt nhiều nhất',
        `${c.full_name || ''} (${c.phone || ''})`,
        c.total_jobs,
        c.completed_jobs,
        '',
        c.total_spent ?? 0,
      ]);
    }

    const stamp = new Date().toISOString().slice(0, 10);
    return {
      buffer: buildUtf8BomCsv(headers, rows),
      filename: `bao-cao-thong-ke-${stamp}.csv`,
    };
  }
}
