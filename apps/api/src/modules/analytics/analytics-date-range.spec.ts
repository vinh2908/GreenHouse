import { BadRequestException } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';

describe('AnalyticsService date range & report parity (Commercial Upgrade Item 4)', () => {
  function makeMockService() {
    const jobModel = {
      countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(12) }),
      aggregate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
    } as any;
    const userModel = {
      countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(4) }),
    } as any;
    const transactionModel = {
      aggregate: jest.fn().mockImplementation((pipeline: any[]) => ({
        exec: jest.fn().mockResolvedValue(
          pipeline.some(s => s.$group?._id === '$type')
            ? [
                { _id: 'payment', total: 1_000_000 },
                { _id: 'refund', total: 150_000 },
                { _id: 'commission', total: 50_000 },
              ]
            : [],
        ),
      })),
    } as any;
    const reviewModel = {
      aggregate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([{ avg: 4.9 }]) }),
    } as any;

    return {
      svc: new AnalyticsService(jobModel, userModel, transactionModel, reviewModel),
      jobModel,
      transactionModel,
    };
  }

  it('computes net revenue in selected VN date range as payment - refund - commission on status=success', async () => {
    const { svc, transactionModel } = makeMockService();
    const summary = await svc.getSummary('2026-12-01', '2026-12-11');

    expect((summary.jobs as any).selected_range).toBe(12);
    expect((summary.users as any).selected_range).toBe(4);
    expect((summary.revenue as any).selected_range).toEqual({
      gross: 1_000_000,
      refunds: 150_000,
      fees: 50_000,
      net: 800_000,
    });

    const txMatches = transactionModel.aggregate.mock.calls.map((c: any[]) => c[0][0].$match);
    expect(txMatches.every((m: any) => m.status === 'success')).toBe(true);
    expect(
      txMatches.some(
        (m: any) =>
          m.created_at?.$gte instanceof Date &&
          m.created_at.$gte.toISOString() === '2026-11-30T17:00:00.000Z',
      ),
    ).toBe(true);
  });

  it('getReport returns separated financial and operational sections and rejects invalid date range', async () => {
    const { svc } = makeMockService();
    const report = await svc.getReport('2026-12-01', '2026-12-11');
    expect(report.revenue.net).toBe(800_000);
    expect(report).toHaveProperty('revenue_by_day');
    expect(report).toHaveProperty('jobs_by_service');
    expect(report).toHaveProperty('top_helpers');
    expect(report).toHaveProperty('top_customers');

    await expect(svc.getReport('2026-12-12', '2026-12-01')).rejects.toThrow(BadRequestException);
  });
});
