import {
  HELPER_SCORE_WEIGHTS,
  computeCompletionRatePercent,
  computeHelperScore,
  helperScoreInputFromProfile,
} from './helper-score';

describe('R41: computeHelperScore (40 distance / 20 rating / 25 jobs / 15 completion − cancel penalty)', () => {
  it('trọng số R41 đúng 40/20/25/15 và tổng bằng 100', () => {
    expect(HELPER_SCORE_WEIGHTS).toEqual({
      distance: 40,
      rating: 20,
      jobs: 25,
      completion: 15,
    });
  });

  it('(a) 2km / 5 sao / 50 việc / 0 tự hủy = 96 (36 + 20 + 25 + 15)', () => {
    const res = computeHelperScore({
      distanceKm: 2,
      rating: 5,
      completedJobs: 50,
      helperCancels: 0,
      cancellationsInWindow: 0,
    });
    expect(res.breakdown).toEqual({
      distance: 36,
      rating: 20,
      jobs: 25,
      completion: 15,
    });
    expect(res.total).toBe(96);
  });

  it('(b) 0 việc / 0 tự hủy → completion mặc định 7.5đ (chưa đủ 3 đơn quyết định)', () => {
    const res = computeHelperScore({
      distanceKm: 2,
      rating: 5,
      completedJobs: 0,
      helperCancels: 0,
      cancellationsInWindow: 0,
    });
    expect(res.breakdown.jobs).toBe(0);
    expect(res.breakdown.completion).toBe(7.5);
  });

  it('(c) 100 việc → jobs bị trần ở 25đ', () => {
    const res = computeHelperScore({
      distanceKm: 2,
      rating: 5,
      completedJobs: 100,
      helperCancels: 0,
      cancellationsInWindow: 0,
    });
    expect(res.breakdown.jobs).toBe(25);
    expect(res.total).toBe(96);
  });

  it('(d) 10 xong + 10 tự hủy → 50% = 7.5đ completion', () => {
    const res = computeHelperScore({
      distanceKm: 2,
      rating: 5,
      completedJobs: 10,
      helperCancels: 10,
      cancellationsInWindow: 0,
    });
    expect(res.breakdown.completion).toBe(7.5);
    expect(res.breakdown.jobs).toBe(5);
  });

  it('(e) 2 xong + 0 tự hủy (< 3 đơn quyết định) → mặc định 50% = 7.5đ', () => {
    const res = computeHelperScore({
      distanceKm: 2,
      rating: 5,
      completedJobs: 2,
      helperCancels: 0,
      cancellationsInWindow: 0,
    });
    expect(res.breakdown.completion).toBe(7.5);
    expect(res.breakdown.jobs).toBe(1);
  });

  it('(f) KYC vs chưa KYC → cùng điểm khi các chỉ số R41 giống nhau', () => {
    const baseInput = helperScoreInputFromProfile(
      { rating: 5, completed_jobs: 50, helperCancels: 0, verification_status: 'approved' } as any,
      0,
    );
    const unverifiedInput = helperScoreInputFromProfile(
      { rating: 5, completed_jobs: 50, helperCancels: 0, verification_status: 'pending' } as any,
      0,
    );
    expect(computeHelperScore({ ...baseInput, distanceKm: 2 }).total).toBe(
      computeHelperScore({ ...unverifiedInput, distanceKm: 2 }).total,
    );
  });

  it('(g) đúng/sai nghề → cùng điểm khi các chỉ số R41 giống nhau', () => {
    const withService = helperScoreInputFromProfile(
      { rating: 5, completed_jobs: 50, helperCancels: 0, service_ids: ['svc1'] } as any,
      0,
    );
    const noService = helperScoreInputFromProfile(
      { rating: 5, completed_jobs: 50, helperCancels: 0, service_ids: [] } as any,
      0,
    );
    expect(computeHelperScore({ ...withService, distanceKm: 2 }).total).toBe(
      computeHelperScore({ ...noService, distanceKm: 2 }).total,
    );
  });

  it('(h) đường admin (distanceKm = -1), 5 sao, 50 việc + 0 tự hủy = 60 (0 + 20 + 25 + 15)', () => {
    const input = helperScoreInputFromProfile(
      { rating: 5, completed_jobs: 50, helperCancels: 0 },
      0,
    );
    const res = computeHelperScore(input);
    expect(input.distanceKm).toBe(-1);
    expect(res.breakdown).toEqual({
      distance: 0,
      rating: 20,
      jobs: 25,
      completion: 15,
    });
    expect(res.total).toBe(60);
  });

  it('duy trì phạt hủy 7 ngày (> 3 lần, mỗi lần -5đ, sàn 0)', () => {
    const res = computeHelperScore({
      distanceKm: 2,
      rating: 5,
      completedJobs: 50,
      helperCancels: 0,
      cancellationsInWindow: 5,
    });
    expect(res.penaltyPoints).toBe(10);
    expect(res.total).toBe(86);
  });

  it('computeCompletionRatePercent trả 50 khi < 3 đơn và % chính xác khi >= 3 đơn', () => {
    expect(computeCompletionRatePercent(0, 0)).toBe(50);
    expect(computeCompletionRatePercent(2, 0)).toBe(50);
    expect(computeCompletionRatePercent(2, 1)).toBe(66.7);
    expect(computeCompletionRatePercent(10, 10)).toBe(50);
    expect(computeCompletionRatePercent(27, 0)).toBe(100);
  });
});
