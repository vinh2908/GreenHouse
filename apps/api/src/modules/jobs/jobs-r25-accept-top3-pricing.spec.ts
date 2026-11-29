/**
 * R25 — Bỏ báo giá: thợ "Nhận đơn" → Top 3 (mỗi hạng 1 người) → khách chọn → hợp đồng
 * với giá theo công thức (giá chuẩn × hệ số hạng + phụ thu km theo đường đi thật).
 *
 * Spec chạy KHÔNG cần MongoDB (mock model), FAIL trên code cũ vì chưa có
 * pricing/tier-pricing, acceptJob, getTop3, selectHelper và endpoint 410.
 */
import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpStatus,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { HelperStatus, JobStatus, UserStatus, VerificationStatus } from '@homemate/types';
import {
  computeJobPrice,
  computeKmSurcharge,
  pickTop3,
  resolveServicePriceRule,
  SERVICE_BASE_PRICES,
  tierForScore,
  TIER_MULTIPLIER,
} from './pricing/tier-pricing';
import { JobsService } from './jobs.service';
import { JobsController, QUOTE_FLOW_GONE_MESSAGE } from './jobs.controller';
import { GoongRouteError } from './routing.service';

const oid = () => new Types.ObjectId();
const chain = (value: unknown) => {
  const q: any = {};
  for (const m of ['select', 'lean', 'populate', 'sort', 'limit', 'skip']) q[m] = jest.fn(() => q);
  q.exec = jest.fn().mockResolvedValue(value);
  q.then = (res: any, rej: any) => Promise.resolve(value).then(res, rej);
  return q;
};

// ─── PHẦN 3: công thức giá ───────────────────────────────────────────────────

describe('R25 Phần 3 — công thức giá', () => {
  const rule = (slug: string) => resolveServicePriceRule({ slug });
  const base = { isCustomService: false, tier: 'standard' as const, distanceKm: 0 };

  it('đủ 8 dịch vụ có giá chuẩn 2026 đúng bảng', () => {
    expect(SERVICE_BASE_PRICES.housekeeping_hourly).toEqual({
      base_price: 75_000,
      pricing_unit: 'hour',
    });
    expect(SERVICE_BASE_PRICES.cooking).toEqual({ base_price: 80_000, pricing_unit: 'hour' });
    expect(SERVICE_BASE_PRICES.deep_cleaning).toEqual({
      base_price: 1_000_000,
      pricing_unit: 'package',
    });
    expect(SERVICE_BASE_PRICES.electrician).toEqual({ base_price: 250_000, pricing_unit: 'shift' });
    expect(SERVICE_BASE_PRICES.plumbing).toEqual({ base_price: 300_000, pricing_unit: 'shift' });
    expect(SERVICE_BASE_PRICES.ac_repair).toEqual({ base_price: 250_000, pricing_unit: 'device' });
    expect(SERVICE_BASE_PRICES.appliance).toEqual({ base_price: 300_000, pricing_unit: 'shift' });
    expect(SERVICE_BASE_PRICES.locksmith).toEqual({ base_price: 250_000, pricing_unit: 'shift' });
    expect(resolveServicePriceRule({ slug: 'locksmith' }, 'camera')).toEqual({
      base_price: 200_000,
      pricing_unit: 'camera',
    });
  });

  it('giúp việc theo giờ: giá_giờ × hệ_số × số_giờ (giờ kết thúc − giờ bắt đầu)', () => {
    const p = computeJobPrice({
      ...base,
      rule: rule('housekeeping_hourly'),
      timeStart: '08:00',
      timeEnd: '11:00',
    });
    expect(p.hours).toBe(3);
    expect(p.labor_cost).toBe(225_000);
    expect(p.total_price).toBe(225_000);
  });

  it('theo giờ thiếu giờ kết thúc → lấy estimated_duration_min của service', () => {
    const p = computeJobPrice({
      ...base,
      tier: 'plus',
      rule: rule('cooking'),
      timeStart: '10:00',
      serviceEstimatedDurationMin: 2,
    });
    expect(p.hours_source).toBe('service_estimate');
    expect(p.labor_cost).toBe(Math.round(80_000 * 1.15 * 2)); // 184.000
  });

  it.each([
    ['deep_cleaning', 1_000_000],
    ['electrician', 250_000],
    ['plumbing', 300_000],
    ['appliance', 300_000],
    ['locksmith', 250_000],
  ])('%s theo ca/gói: giá_chuẩn × hệ_số (Premium ×1.3)', (slug, price) => {
    const p = computeJobPrice({ ...base, tier: 'premium', rule: rule(slug) });
    expect(p.labor_cost).toBe(Math.round(price * 1.3));
  });

  it('máy lạnh × số máy, camera × số mắt', () => {
    expect(computeJobPrice({ ...base, rule: rule('ac_repair'), quantity: 3 }).labor_cost).toBe(
      750_000,
    );
    const cam = computeJobPrice({
      ...base,
      tier: 'plus',
      rule: resolveServicePriceRule({ slug: 'locksmith' }, 'camera'),
      quantity: 4,
    });
    expect(cam.labor_cost).toBe(Math.round(200_000 * 1.15 * 4));
  });

  it('dịch vụ khác: giá gốc = target_price của khách (tối thiểu 50.000₫)', () => {
    expect(
      computeJobPrice({ isCustomService: true, targetPrice: 400_000, tier: 'plus' }).labor_cost,
    ).toBe(460_000);
    expect(
      computeJobPrice({ isCustomService: true, targetPrice: 10_000, tier: 'standard' }).total_price,
    ).toBe(50_000);
  });

  it('miễn phí 2km đầu; từ km 3: (km − 2) × 2.000₫, làm tròn 0,1km', () => {
    expect(computeKmSurcharge(1.9).km_surcharge).toBe(0);
    expect(computeKmSurcharge(2).km_surcharge).toBe(0);
    expect(computeKmSurcharge(2.04).km_surcharge).toBe(0); // 2.0km
    expect(computeKmSurcharge(5.26)).toEqual({
      distance_km: 5.3,
      chargeable_km: 3.3,
      km_surcharge: 6_600,
    });
    const p = computeJobPrice({ ...base, rule: rule('electrician'), distanceKm: 7 });
    expect(p.km_surcharge).toBe(10_000);
    expect(p.total_price).toBe(260_000);
  });

  it('phí nền tảng 15% (hoặc platform_fee_percent của service); thợ nhận = tổng − phí', () => {
    const p = computeJobPrice({ ...base, rule: rule('plumbing'), distanceKm: 4 });
    expect(p.total_price).toBe(304_000);
    expect(p.platform_fee).toBe(Math.round(304_000 * 0.15));
    expect(p.helper_receives).toBe(304_000 - p.platform_fee);
    const p20 = computeJobPrice({ ...base, rule: rule('plumbing'), platformFeePercent: 20 });
    expect(p20.platform_fee).toBe(60_000);
  });

  it('hệ số hạng: Thường 1.0 / Plus 1.15 / Premium 1.3; hạng theo điểm 80/60', () => {
    expect(TIER_MULTIPLIER).toEqual({ standard: 1, plus: 1.15, premium: 1.3 });
    expect(tierForScore(80)).toBe('premium');
    expect(tierForScore(79.9)).toBe('plus');
    expect(tierForScore(60)).toBe('plus');
    expect(tierForScore(59.9)).toBe('standard');
  });
});

// ─── PHẦN 2.3: Top 3 ─────────────────────────────────────────────────────────

describe('R25 Phần 2.3 — Top 3 (mỗi hạng 1 người, top 1 theo điểm)', () => {
  const t = (m: number) => new Date(Date.UTC(2026, 10, 29, 8, m));
  it('đủ 3 hạng → đúng 3 người, mỗi hạng người điểm cao nhất', () => {
    const top = pickTop3([
      { helper_id: 'a', score: 92, accepted_at: t(1) },
      { helper_id: 'b', score: 85, accepted_at: t(2) },
      { helper_id: 'c', score: 70, accepted_at: t(3) },
      { helper_id: 'd', score: 65, accepted_at: t(4) },
      { helper_id: 'e', score: 40, accepted_at: t(5) },
      { helper_id: 'f', score: 55, accepted_at: t(6) },
    ]);
    expect(top.map(c => [c.tier, c.helper_id])).toEqual([
      ['premium', 'a'],
      ['plus', 'c'],
      ['standard', 'f'],
    ]);
  });

  it('thiếu hạng → để trống, không bịa thợ giả', () => {
    const top = pickTop3([
      { helper_id: 'a', score: 81, accepted_at: t(1) },
      { helper_id: 'b', score: 30, accepted_at: t(2) },
    ]);
    expect(top).toHaveLength(2);
    expect(top.map(c => c.tier)).toEqual(['premium', 'standard']);
    expect(pickTop3([])).toEqual([]);
  });

  it('điểm bằng nhau → ai nhận đơn trước được ưu tiên', () => {
    const top = pickTop3([
      { helper_id: 'late', score: 66, accepted_at: t(9) },
      { helper_id: 'early', score: 66, accepted_at: t(1) },
    ]);
    expect(top[0].helper_id).toBe('early');
  });

  it('thợ mới nhận điểm cao hơn thay người cũ cùng hạng', () => {
    const before = pickTop3([{ helper_id: 'old', score: 62, accepted_at: t(1) }]);
    const after = pickTop3([
      { helper_id: 'old', score: 62, accepted_at: t(1) },
      { helper_id: 'new', score: 74, accepted_at: t(30) },
    ]);
    expect(before[0].helper_id).toBe('old');
    expect(after).toHaveLength(1);
    expect(after[0].helper_id).toBe('new');
  });

  it('đơn nhóm: loại người đã chọn khỏi top 3 lượt sau', () => {
    const top = pickTop3(
      [
        { helper_id: 'a', score: 90, accepted_at: t(1) },
        { helper_id: 'b', score: 88, accepted_at: t(2) },
      ],
      ['a'],
    );
    expect(top.map(c => c.helper_id)).toEqual(['b']);
  });
});

// ─── JobsService: accept / top3 / select ─────────────────────────────────────

function buildService(over: Partial<Record<string, any>> = {}) {
  const jobModel: any = over.jobModel ?? {};
  const helperModel: any = over.helperModel ?? {};
  const serviceModel: any = over.serviceModel ?? { findById: jest.fn(() => chain(null)) };
  const contractModel: any = over.contractModel ?? {
    create: jest.fn(async (doc: any) => ({ ...doc, _id: oid() })),
  };
  const userModel: any = over.userModel ?? {
    findById: jest.fn(() => chain({ is_verified: true })),
  };
  const gateway: any = { emitToUser: jest.fn(), emitToJob: jest.fn(), emitToAdmins: jest.fn() };
  const notifications: any = { create: jest.fn().mockResolvedValue({}) };
  const chat: any = {
    getOrCreateConversation: jest.fn().mockResolvedValue({}),
    addParticipantByJob: jest.fn().mockResolvedValue({}),
  };
  const routing: any = over.routing ?? {
    getRoute: jest.fn().mockRejectedValue(new GoongRouteError('missing_key', 'no key')),
  };
  const svc = new JobsService(
    jobModel,
    {} as any,
    contractModel,
    serviceModel,
    helperModel,
    {} as any,
    userModel,
    gateway,
    notifications,
    chat,
    {} as any,
    routing,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  jest.spyOn(svc, 'checkHelperScheduleConflict').mockResolvedValue(undefined as any);
  jest.spyOn(svc, 'emitJobStatusChange').mockReturnValue(undefined as any);
  return {
    svc,
    jobModel,
    helperModel,
    serviceModel,
    contractModel,
    gateway,
    notifications,
    routing,
  };
}

const JOB_COORDS = [106.7, 10.77];
function openJob(extra: Record<string, unknown> = {}) {
  const future = new Date(Date.now() + 3 * 86400000);
  return {
    _id: oid(),
    customer_id: oid(),
    service_id: oid(),
    title: 'Sửa điện',
    status: JobStatus.OPEN,
    helper_id: null,
    team: [],
    acceptances: [],
    helpers_needed: 1,
    unit_quantity: 1,
    preferred_date: future,
    preferred_time_start: '09:00',
    expires_at: new Date(Date.now() + 86400000),
    address: { location: { type: 'Point', coordinates: JOB_COORDS } },
    events: [],
    save: jest.fn().mockResolvedValue(undefined),
    ...extra,
  };
}

function helperProfile(extra: Record<string, unknown> = {}) {
  return {
    verification_status: VerificationStatus.APPROVED,
    status: HelperStatus.ONLINE,
    user_id: { full_name: 'Thợ A', status: UserStatus.ACTIVE, is_verified: true },
    ...extra,
  };
}

describe('R25 Phần 2.2 — acceptJob (gate như submitQuote cũ)', () => {
  const setup = (profile: any, job = openJob()) => {
    const jobModel = {
      findById: jest.fn(() => chain(job)),
      findOneAndUpdate: jest.fn(() => chain({ ...job, status: JobStatus.RECEIVING_QUOTES })),
    };
    const helperModel = { findOne: jest.fn(() => chain(profile)) };
    const built = buildService({ jobModel, helperModel });
    jest.spyOn(built.svc, 'syncAcceptanceState').mockResolvedValue(undefined);
    return { ...built, job };
  };

  it('chưa e-KYC → 403', async () => {
    const { svc, job } = setup(helperProfile({ verification_status: VerificationStatus.PENDING }));
    await expect(svc.acceptJob(String(oid()), String(job._id))).rejects.toThrow(ForbiddenException);
  });

  it('thợ BUSY → 400', async () => {
    const { svc, job } = setup(helperProfile({ status: HelperStatus.BUSY }));
    await expect(svc.acceptJob(String(oid()), String(job._id))).rejects.toThrow(/đang bận/);
  });

  it('thợ OFFLINE → 400', async () => {
    const { svc, job } = setup(helperProfile({ status: HelperStatus.OFFLINE }));
    await expect(svc.acceptJob(String(oid()), String(job._id))).rejects.toThrow(/Ngoại tuyến/);
  });

  it('tài khoản SUSPENDED → 403', async () => {
    const { svc, job } = setup(
      helperProfile({ user_id: { status: UserStatus.SUSPENDED, is_verified: true } }),
    );
    await expect(svc.acceptJob(String(oid()), String(job._id))).rejects.toThrow(ForbiddenException);
  });

  it('đơn hết hạn 72h → 400', async () => {
    const { svc, job } = setup(
      helperProfile(),
      openJob({ expires_at: new Date(Date.now() - 1000) }),
    );
    await expect(svc.acceptJob(String(oid()), String(job._id))).rejects.toThrow(/hết hạn/);
  });

  it('nhận đơn hợp lệ → push acceptance active, KHÔNG có ô giá nào', async () => {
    const { svc, job, jobModel } = setup(helperProfile());
    const helperId = String(oid());
    const res = await svc.acceptJob(helperId, String(job._id));
    expect(res).toEqual(expect.objectContaining({ success: true, status: 'active' }));
    const [, update] = (jobModel.findOneAndUpdate as jest.Mock).mock.calls[0];
    expect(update.$push.acceptances).toEqual(
      expect.objectContaining({ status: 'active', helper_id: new Types.ObjectId(helperId) }),
    );
    expect(JSON.stringify(update)).not.toMatch(/price|labor_cost/);
  });

  it('mỗi thợ chỉ nhận 1 lần/đơn → 409', async () => {
    const helperId = oid();
    const job = openJob({
      acceptances: [{ helper_id: helperId, accepted_at: new Date(), status: 'active' }],
    });
    const { svc } = setup(helperProfile(), job);
    await expect(svc.acceptJob(String(helperId), String(job._id))).rejects.toThrow(
      ConflictException,
    );
  });
});

describe('R25 Phần 2.3 + 3 — getTop3 / selectHelper', () => {
  const coordsAt = (km: number) => [JOB_COORDS[0], JOB_COORDS[1] + km / 111.19];
  const mkProfile = (id: Types.ObjectId, name: string, rating: number, km: number) => ({
    user_id: { _id: id, full_name: name, status: UserStatus.ACTIVE },
    verification_status: VerificationStatus.APPROVED,
    status: HelperStatus.ONLINE,
    rating,
    completed_jobs: 12,
    years_experience: 3,
    service_ids: [] as Types.ObjectId[],
    location: { type: 'Point', coordinates: coordsAt(km) },
    cancellation_timestamps: [],
  });

  it('Top 3 chỉ gồm thợ đã nhận đơn, mỗi hạng 1 người + giá breakdown; Goong lỗi → Haversine "ước tính"', async () => {
    const [p1, p2, p3, p4] = [oid(), oid(), oid(), oid()];
    const job = openJob({
      acceptances: [p1, p2, p3, p4].map((h, i) => ({
        helper_id: h,
        accepted_at: new Date(Date.UTC(2026, 10, 29, 8, i)),
        status: 'active',
      })),
    });
    const profiles = [
      mkProfile(p1, 'Premium A', 5, 1), // 38 + 30 + 20 + 10 = 98 (đúng chuyên môn)
      mkProfile(p2, 'Premium B', 4, 1), // thấp hơn A cùng hạng → bị loại
      mkProfile(p3, 'Plus C', 5, 12), // 16 + 30 + 20 + 10 = 76
      mkProfile(p4, 'Thường D', 1, 19), // 2 + 30 + 4 + 10 = 46
    ];
    for (const p of profiles) p.service_ids = [job.service_id as Types.ObjectId];
    const { svc } = buildService({
      jobModel: { findById: jest.fn(() => chain(job)) },
      helperModel: { find: jest.fn(() => chain(profiles)) },
      serviceModel: {
        findById: jest.fn(() => chain({ slug: 'electrician', platform_fee_percent: 15 })),
      },
    });
    const top = await svc.getTop3(String(job._id), String(job.customer_id));
    expect(top.candidates.map(c => [c.tier, c.full_name])).toEqual([
      ['premium', 'Premium A'],
      ['plus', 'Plus C'],
      ['standard', 'Thường D'],
    ]);
    const plus = top.candidates[1];
    expect(plus.price.distance_estimated).toBe(true); // Goong lỗi → fallback + cờ
    expect(plus.price.distance_km).toBeCloseTo(12, 0);
    expect(plus.price.labor_cost).toBe(Math.round(250_000 * 1.15));
    expect(plus.price.km_surcharge).toBe(Math.round((plus.price.distance_km - 2) * 2000));
    expect(plus.price.total_price).toBe(plus.price.labor_cost + plus.price.km_surcharge);
  });

  it('khách khác chủ đơn → 403', async () => {
    const job = openJob();
    const { svc } = buildService({ jobModel: { findById: jest.fn(() => chain(job)) } });
    await expect(svc.getTop3(String(job._id), String(oid()))).rejects.toThrow(ForbiddenException);
  });

  it('Goong OK → dùng quãng đường đường đi thật (không Haversine) để tính tiền', async () => {
    const { svc } = buildService({
      routing: {
        getRoute: jest.fn().mockResolvedValue({ distance_km: 9.46, estimated_minutes: 20 }),
      },
    });
    const p = await svc.priceJobForHelper(openJob(), 'standard', coordsAt(3), {
      slug: 'plumbing',
      platform_fee_percent: 15,
    });
    expect(p.distance_km).toBe(9.5);
    expect(p.distance_estimated).toBe(false);
    expect(p.km_surcharge).toBe(15_000);
    expect(p.total_price).toBe(315_000);
  });

  const priceOf = (total: number) =>
    computeJobPrice({
      isCustomService: true,
      targetPrice: total,
      tier: 'standard',
      distanceKm: 0,
    });

  it('chọn thợ (đơn 1 thợ) → CONFIRMED + 1 Contract đúng số tiền đã tính, người còn lại hết lượt', async () => {
    const helperId = oid();
    const job = openJob({
      acceptances: [{ helper_id: helperId, status: 'active', accepted_at: new Date() }],
    });
    const claimed = { ...job, status: JobStatus.CONFIRMED, helper_id: helperId, save: jest.fn() };
    const jobModel = {
      findById: jest.fn(() => chain(job)),
      findOneAndUpdate: jest.fn(() => chain(claimed)),
      updateOne: jest.fn(() => chain({})),
    };
    const { svc, contractModel } = buildService({
      jobModel,
      helperModel: {
        findOne: jest.fn(() => chain(helperProfile())),
        updateOne: jest.fn(() => chain({})),
      },
    });
    jest.spyOn(svc, 'isVerifiedHelper').mockResolvedValue(true);
    const price = priceOf(320_000);
    jest.spyOn(svc, 'getTop3').mockResolvedValue({
      candidates: [{ helper_id: String(helperId), full_name: 'Thợ A', price } as any],
    } as any);
    const closeSpy = jest.spyOn(svc as any, 'closeOtherAcceptances').mockResolvedValue(undefined);

    const res = await svc.selectHelper(String(job.customer_id), String(job._id), {
      helper_id: String(helperId),
    });
    const [, update] = jobModel.findOneAndUpdate.mock.calls[0] as any[];
    expect(update.$set).toEqual(
      expect.objectContaining({
        status: JobStatus.CONFIRMED,
        total_price: 320_000,
        platform_fee: 48_000,
        helper_receives: 272_000,
      }),
    );
    expect(contractModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        total_price: 320_000,
        platform_fee: 48_000,
        helper_receives: 272_000,
      }),
    );
    expect((contractModel.create as jest.Mock).mock.calls[0][0].quote_id).toBeUndefined();
    expect(res.contract).toBeTruthy();
    expect(closeSpy).toHaveBeenCalledWith(claimed, [String(helperId)]);
  });

  it('không cho chọn thợ ngoài Top 3 / khi đơn đã CONFIRMED', async () => {
    const job = openJob();
    const { svc } = buildService({ jobModel: { findById: jest.fn(() => chain(job)) } });
    jest.spyOn(svc, 'getTop3').mockResolvedValue({ candidates: [] } as any);
    await expect(
      svc.selectHelper(String(job.customer_id), String(job._id), { helper_id: String(oid()) }),
    ).rejects.toThrow(/Top 3/);

    const confirmed = openJob({ status: JobStatus.CONFIRMED });
    const b = buildService({ jobModel: { findById: jest.fn(() => chain(confirmed)) } });
    await expect(
      b.svc.selectHelper(String(confirmed.customer_id), String(confirmed._id), {
        helper_id: String(oid()),
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('đơn nhóm 2 thợ: lượt 1 chưa CONFIRMED + chưa có Contract; lượt 2 đủ team → Contract = tổng tiền từng thợ', async () => {
    const lead = oid();
    const member = oid();
    const leadPrice = { ...priceOf(300_000), helper_id: String(lead) };
    const memberPrice = { ...priceOf(260_000), helper_id: String(member) };

    // Lượt 1
    const job1 = openJob({
      helpers_needed: 2,
      acceptances: [
        { helper_id: lead, status: 'active', accepted_at: new Date() },
        { helper_id: member, status: 'active', accepted_at: new Date() },
      ],
    });
    const claimed1 = {
      ...job1,
      helper_id: lead,
      status: JobStatus.RECEIVING_QUOTES,
      save: jest.fn(),
    };
    const m1 = {
      findById: jest.fn(() => chain(job1)),
      findOneAndUpdate: jest.fn(() => chain(claimed1)),
    };
    const s1 = buildService({
      jobModel: m1,
      helperModel: {
        findOne: jest.fn(() => chain(helperProfile())),
        updateOne: jest.fn(() => chain({})),
      },
    });
    jest.spyOn(s1.svc, 'isVerifiedHelper').mockResolvedValue(true);
    jest.spyOn(s1.svc, 'getTop3').mockResolvedValue({
      candidates: [{ helper_id: String(lead), full_name: 'Lead', price: leadPrice }],
    } as any);
    const r1 = await s1.svc.selectHelper(String(job1.customer_id), String(job1._id), {
      helper_id: String(lead),
    });
    expect(r1.contract).toBeNull();
    expect((m1.findOneAndUpdate.mock.calls[0] as any[])[1].$set.status).toBe(
      JobStatus.RECEIVING_QUOTES,
    );
    expect(s1.contractModel.create).not.toHaveBeenCalled();

    // Lượt 2 (đủ team)
    const job2 = openJob({
      helpers_needed: 2,
      helper_id: lead,
      status: JobStatus.RECEIVING_QUOTES,
      acceptances: [
        { helper_id: lead, status: 'selected', price: leadPrice },
        { helper_id: member, status: 'active', accepted_at: new Date() },
      ],
    });
    const claimed2: any = {
      ...job2,
      status: JobStatus.CONFIRMED,
      team: [{ helper_id: member, status: 'accepted', fixed_payout: memberPrice.helper_receives }],
      acceptances: [
        { helper_id: lead, status: 'selected', price: leadPrice },
        { helper_id: member, status: 'selected', price: memberPrice },
      ],
      save: jest.fn(),
    };
    const m2 = {
      findById: jest.fn(() => chain(job2)),
      findOneAndUpdate: jest.fn(() => chain(claimed2)),
    };
    const s2 = buildService({
      jobModel: m2,
      helperModel: {
        findOne: jest.fn(() => chain(helperProfile())),
        updateOne: jest.fn(() => chain({})),
      },
    });
    jest.spyOn(s2.svc, 'isVerifiedHelper').mockResolvedValue(true);
    jest.spyOn(s2.svc as any, 'closeOtherAcceptances').mockResolvedValue(undefined);
    jest.spyOn(s2.svc as any, 'emitTeamUpdate').mockReturnValue(undefined);
    jest.spyOn(s2.svc, 'getTop3').mockResolvedValue({
      candidates: [{ helper_id: String(member), full_name: 'Member', price: memberPrice }],
    } as any);
    const r2 = await s2.svc.selectHelper(String(job2.customer_id), String(job2._id), {
      helper_id: String(member),
    });
    expect((m2.findOneAndUpdate.mock.calls[0] as any[])[1].$set.status).toBe(JobStatus.CONFIRMED);
    expect(s2.contractModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        total_price: 560_000,
        platform_fee: leadPrice.platform_fee + memberPrice.platform_fee,
        helper_receives: leadPrice.helper_receives + memberPrice.helper_receives,
      }),
    );
    expect(r2.job.total_price).toBe(560_000);
  });
});

describe('R25 Phần 2.1 — endpoint báo giá cũ trả 410 Gone (không 500)', () => {
  const ctrl = new JobsController({} as any);
  it.each(['submitQuote', 'selectQuote', 'rejectQuote', 'withdrawQuote'] as const)(
    '%s → 410',
    name => {
      try {
        (ctrl as any)[name]();
        throw new Error('should throw');
      } catch (err) {
        expect(err).toBeInstanceOf(GoneException);
        expect((err as GoneException).getStatus()).toBe(HttpStatus.GONE);
        expect((err as GoneException).message).toBe(QUOTE_FLOW_GONE_MESSAGE);
      }
    },
  );

  it('GET quotes: báo giá cũ bị ẩn hoàn toàn (danh sách rỗng)', async () => {
    await expect(ctrl.getQuotes()).resolves.toEqual([]);
  });
});

describe('R25 Phần 4 — SOS Backup không phụ thuộc báo giá', () => {
  it('module sos-backup không import Quote/QuoteModel — bỏ báo giá không đụng luồng SOS', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs') as typeof import('fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path') as typeof import('path');
    const dir = path.join(__dirname, '..', 'sos-backup');
    const files = fs
      .readdirSync(dir)
      .filter((f: string) => f.endsWith('.ts') && !f.endsWith('.spec.ts'));
    for (const f of files) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(src).not.toMatch(/\bQuote(Model|Schema|Document|Status)?\b/);
    }
  });
});
