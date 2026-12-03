import * as fs from 'fs';
import * as path from 'path';
import { Types } from 'mongoose';
import { JobStatus, VerificationStatus } from '@homemate/types';
import { JobsService } from './jobs.service';
import { calculatePriceBreakdown } from './utils/formula-pricing';

const REPO_ROOT = path.resolve(__dirname, '../../../../..');

describe('R36 — Bỏ hiển thị công thức giá, chỉ hiện khoảng giá bên thợ & tổng tiền Top 3 bên khách', () => {
  const q = (res: any) => ({
    populate: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(res),
  });

  function makeJobsService(opts: {
    jobStatus: JobStatus;
    distanceKm?: number;
    routingError?: Error;
    helperRating?: number;
  }) {
    const customerId = new Types.ObjectId();
    const helperId = new Types.ObjectId();
    const jobId = new Types.ObjectId();
    const svcId = new Types.ObjectId();

    const serviceDoc: any = {
      _id: svcId,
      name: 'Sửa chữa điện nước',
      base_price: 200000,
      pricing_unit: 'hour',
      platform_fee_percent: 15,
    };

    const rawJob: any = {
      _id: jobId,
      customer_id: { _id: customerId, full_name: 'Khách Test', avatar: null },
      helper_id: opts.jobStatus === JobStatus.CONFIRMED ? helperId : undefined,
      service_id: serviceDoc,
      status: opts.jobStatus,
      preferred_time_start: '09:00',
      preferred_time_end: '12:00',
      address: {
        ward: 'Phường Hải Châu',
        district: 'Quận Hải Châu',
        city: 'Đà Nẵng',
        location: { coordinates: [108.22, 16.07] },
      },
      acceptances: [],
    };

    const jobDoc: any = {
      ...rawJob,
      toObject: () => ({ ...rawJob }),
    };

    // Thợ có điểm tuyệt đối hạng Plus (vd: 71đ)
    const helperProfile: any = {
      user_id: helperId,
      verification_status: VerificationStatus.APPROVED,
      status: 'online',
      rating: opts.helperRating ?? 5.0,
      service_ids: [svcId],
      location: { type: 'Point', coordinates: [108.19, 16.05] },
      location_source: 'manual',
      last_location_update: new Date(),
      cancellation_timestamps: [],
    };

    const svc: any = Object.create(JobsService.prototype);
    svc.getJobById = jest.fn().mockResolvedValue(jobDoc);
    svc.isPrivateOfferActive = jest.fn().mockReturnValue(false);
    svc.requireVerifiedHelper = jest.fn().mockResolvedValue(helperProfile);
    svc.attachAcceptanceFlags = jest.fn((obj: any) => obj);
    svc.withTeamDisplay = jest.fn(async (obj: any) => obj);
    svc.helperModel = {
      findOne: jest.fn(() => q(helperProfile)),
    };
    svc.routingService = {
      getRoute: opts.routingError
        ? jest.fn().mockRejectedValue(opts.routingError)
        : jest.fn().mockResolvedValue({
            distance_km: opts.distanceKm ?? 4.2,
            estimated_minutes: 12,
            estimated: false,
          }),
    };
    svc.haversineKm = jest.fn(() => opts.distanceKm ?? 4.2);

    return { svc, jobId: String(jobId), helperId: String(helperId), serviceDoc, rawJob };
  }

  describe('1. Backend formula_price_preview trả về khoảng min–max (Thường → Premium)', () => {
    it('Plus helper viewing OPEN job receives min_price (standard) & max_price (premium) with helper km surcharge, without tier/formula breakdown fields', async () => {
      const { svc, jobId, helperId, serviceDoc, rawJob } = makeJobsService({
        jobStatus: JobStatus.OPEN,
        distanceKm: 4.2,
      });

      const preview = await svc.getJobForUser(jobId, helperId, ['helper']);

      const expectedMin = calculatePriceBreakdown({
        service: serviceDoc,
        job: rawJob,
        tier: 'standard',
        distanceKm: 4.2,
        distanceEstimated: false,
      });
      const expectedMax = calculatePriceBreakdown({
        service: serviceDoc,
        job: rawJob,
        tier: 'premium',
        distanceKm: 4.2,
        distanceEstimated: false,
      });

      // 200k × 3h = 600k (Thường) / 780k (Premium) + (4.2 - 2) * 2000 = 4,400đ => 604,400đ – 784,400đ
      expect(expectedMin.total_price).toBe(604400);
      expect(expectedMax.total_price).toBe(784400);

      expect(preview.formula_price_preview).toEqual({
        min_price: expectedMin.total_price,
        max_price: expectedMax.total_price,
        distance_km: 4.2,
        distance_estimated: false,
      });

      // Không còn trả về hạng tuyệt đối hay chi tiết công thức bên trong formula_price_preview
      expect(preview.formula_price_preview).not.toHaveProperty('tier');
      expect(preview.formula_price_preview).not.toHaveProperty('tier_label');
      expect(preview.formula_price_preview).not.toHaveProperty('tier_multiplier');
      expect(preview.formula_price_preview).not.toHaveProperty('labor_cost');
      expect(preview.formula_price_preview).not.toHaveProperty('km_surcharge');
      expect(preview.formula_price_preview).not.toHaveProperty('helper_receives');
      expect(preview.formula_price_preview).not.toHaveProperty('total_price');
    });

    it('RECEIVING_QUOTES job with Goong error falls back to Haversine distance_estimated=true for min–max range', async () => {
      const { svc, jobId, helperId } = makeJobsService({
        jobStatus: JobStatus.RECEIVING_QUOTES,
        distanceKm: 3.5,
        routingError: new Error('Goong unavailable'),
      });

      const preview = await svc.getJobForUser(jobId, helperId, ['helper']);

      // 200k × 3h + (3.5 - 2) * 2000 = 603,000đ – 783,000đ
      expect(preview.formula_price_preview).toEqual({
        min_price: 603000,
        max_price: 783000,
        distance_km: 3.5,
        distance_estimated: true,
      });
    });

    it('does not attach formula_price_preview when job is already CONFIRMED', async () => {
      const { svc, jobId, helperId } = makeJobsService({
        jobStatus: JobStatus.CONFIRMED,
        distanceKm: 2.0,
      });

      const result = await svc.getJobForUser(jobId, helperId, ['helper']);
      expect(result.formula_price_preview).toBeUndefined();
    });
  });

  describe('2. Mobile helper-job-detail/[id].tsx chỉ hiện khoảng giá ước tính + ghi chú Top 3', () => {
    const helperScreenPath = path.join(REPO_ROOT, 'apps/mobile/app/helper-job-detail/[id].tsx');
    const helperSource = fs.readFileSync(helperScreenPath, 'utf8');

    it('removes Chi phí công thức, Thu nhập dự kiến, hạng × hệ số và chi tiết giá gốc/phụ thu/thực nhận ở preview', () => {
      expect(helperSource).not.toContain('Chi phí công thức');
      expect(helperSource).not.toContain('Estimated Formula Price');
      expect(helperSource).not.toContain('Thu nhập dự kiến theo công thức');
      expect(helperSource).not.toContain('Formula Price Estimate');
      expect(helperSource).not.toContain('formulaPreview.tier_label');
      expect(helperSource).not.toContain('formulaPreview.tier_multiplier');
      expect(helperSource).not.toContain('formulaPreview.labor_cost');
      expect(helperSource).not.toContain('formulaPreview.km_surcharge');
      expect(helperSource).not.toContain('formulaPreview.helper_receives');
      expect(helperSource).not.toContain('formulaPreview.total_price');
    });

    it('renders min–max range "Ước tính ... – ..." and Top 3 lock note', () => {
      expect(helperSource).toContain('formulaPreview.min_price');
      expect(helperSource).toContain('formulaPreview.max_price');
      expect(helperSource).toMatch(/Ước tính .* – .*/);
      expect(helperSource).toContain('Giá thật chốt theo Top 3 khi khách chọn thợ');
    });
  });

  describe('3. Mobile job-detail/[id].tsx màn Top 3 chỉ hiện tổng tiền, bỏ công thức', () => {
    const customerScreenPath = path.join(REPO_ROOT, 'apps/mobile/app/job-detail/[id].tsx');
    const customerSource = fs.readFileSync(customerScreenPath, 'utf8');

    const top3Start = customerSource.indexOf('topHelpers.map((c: TopHelperCandidate)');
    const top3End = customerSource.indexOf(') : topHelpersError ?', top3Start);
    const top3Section =
      top3Start !== -1 && top3End !== -1 ? customerSource.slice(top3Start, top3End) : '';

    it('removes Giá gốc, Base, Phụ thu khoảng cách, Distance fee, and price_breakdown from Top 3 cards', () => {
      expect(top3Section.length).toBeGreaterThan(100);
      expect(top3Section).not.toContain('Giá gốc');
      expect(top3Section).not.toContain('Base ${formatCurrency');
      expect(top3Section).not.toContain('Phụ thu khoảng cách');
      expect(top3Section).not.toContain('Distance fee');
      expect(top3Section).not.toContain('price_breakdown');
    });

    it('keeps helper card essentials: name, tier_label, rating, score, distance_km, travel time, and total_price', () => {
      expect(top3Section).toContain('c.full_name');
      expect(top3Section).toContain('c.tier_label');
      expect(top3Section).toContain('c.rating');
      expect(top3Section).toContain('c.score');
      expect(top3Section).toContain('c.distance_km');
      expect(top3Section).toContain('formatTravelTime');
      expect(top3Section).toContain('<PriceText amount={c.total_price}');
    });

    it('preserves contract details (labor_cost, pricing_tier, km_surcharge) after helper selection', () => {
      expect(customerSource).toContain('contract.labor_cost');
      expect(customerSource).toContain('pricing_tier');
      expect(customerSource).toContain('(job as any)?.km_surcharge');
    });
  });
});
