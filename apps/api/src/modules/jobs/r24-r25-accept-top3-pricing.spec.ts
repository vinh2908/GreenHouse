import { BadRequestException, ConflictException, GoneException } from '@nestjs/common';
import { Types } from 'mongoose';
import ExcelJS from 'exceljs';
import {
  calculateKmSurcharge,
  calculatePriceBreakdown,
  pickTop3ByTier,
  resolveHelperTier,
} from './utils/formula-pricing';
import { AdminExportService, EXCEL_SHEET_NAMES } from '../admin/admin-export.service';
import { AdminService } from '../admin/admin.service';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { JobStatus, VerificationStatus } from '@homemate/types';

describe('R24+R25 Formula Pricing & Top 3 Ranking & Deprecated Quotes & Admin Export', () => {
  describe('resolveHelperTier boundaries (computeHelperScore 0-100)', () => {
    it('maps >=80 to Premium x1.3, 60-79.9 to Plus x1.15, <60 to Thường x1.0', () => {
      expect(resolveHelperTier(80)).toEqual({ tier: 'premium', label: 'Premium', multiplier: 1.3 });
      expect(resolveHelperTier(100)).toEqual({
        tier: 'premium',
        label: 'Premium',
        multiplier: 1.3,
      });
      expect(resolveHelperTier(79.9)).toEqual({ tier: 'plus', label: 'Plus', multiplier: 1.15 });
      expect(resolveHelperTier(60)).toEqual({ tier: 'plus', label: 'Plus', multiplier: 1.15 });
      expect(resolveHelperTier(59.9)).toEqual({
        tier: 'standard',
        label: 'Thường',
        multiplier: 1.0,
      });
      expect(resolveHelperTier(0)).toEqual({ tier: 'standard', label: 'Thường', multiplier: 1.0 });
    });
  });

  describe('calculateKmSurcharge', () => {
    it('is free for <= 2km and charges 2,000đ per km rounded to 0.1km beyond 2km', () => {
      expect(calculateKmSurcharge(null)).toBe(0);
      expect(calculateKmSurcharge(0)).toBe(0);
      expect(calculateKmSurcharge(2)).toBe(0);
      expect(calculateKmSurcharge(2.04)).toBe(0);
      expect(calculateKmSurcharge(2.1)).toBe(200);
      expect(calculateKmSurcharge(3.5)).toBe(3000);
      expect(calculateKmSurcharge(5.26)).toBe(6600); // rounds to 5.3 -> 3.3 * 2000 = 6600
    });
  });

  describe('calculatePriceBreakdown', () => {
    it('calculates hourly services from time range × tier multiplier + km surcharge + 15% fee', () => {
      const b = calculatePriceBreakdown({
        service: { base_price: 75000, pricing_unit: 'hour', platform_fee_percent: 15 },
        job: {
          service_id: 'svc1',
          preferred_time_start: '09:00',
          preferred_time_end: '12:00',
        },
        tier: 'plus',
        distanceKm: 4.5,
        distanceEstimated: false,
      });
      // 75000 * 1.15 * 3 = 258,750; km = (4.5 - 2) * 2000 = 5,000 -> total = 263,750
      expect(b.hours).toBe(3);
      expect(b.labor_cost).toBe(258750);
      expect(b.km_surcharge).toBe(5000);
      expect(b.total_price).toBe(263750);
      expect(b.distance_estimated).toBe(false);
      expect(b.platform_fee).toBe(Math.round(263750 * 0.15));
      expect(b.helper_receives).toBe(263750 - b.platform_fee);
    });

    it('uses estimated_duration when preferred_time_end is omitted, and multiplies unit_quantity for camera', () => {
      const cooking = calculatePriceBreakdown({
        service: { base_price: 80000, pricing_unit: 'hour', platform_fee_percent: 15 },
        job: { service_id: 'svc2', preferred_time_start: '10:00', estimated_duration: 2.5 },
        tier: 'premium',
        distanceKm: 1.8,
        distanceEstimated: false,
      });
      // 80000 * 1.3 * 2.5 = 260,000 + 0
      expect(cooking.labor_cost).toBe(260000);
      expect(cooking.km_surcharge).toBe(0);
      expect(cooking.total_price).toBe(260000);

      const camera = calculatePriceBreakdown({
        service: { base_price: 200000, pricing_unit: 'eye', platform_fee_percent: 15 },
        job: { service_id: 'svc3', unit_quantity: 3 },
        tier: 'standard',
        distanceKm: 3.0,
        distanceEstimated: true,
      });
      // 200000 * 1.0 * 3 = 600,000 + 2,000
      expect(camera.labor_cost).toBe(600000);
      expect(camera.km_surcharge).toBe(2000);
      expect(camera.total_price).toBe(602000);
      expect(camera.distance_estimated).toBe(true);
    });

    it('uses custom target_price with minimum floor 50,000đ for custom services', () => {
      const custom = calculatePriceBreakdown({
        service: null,
        job: { custom_service_name: 'Sửa mái tôn', target_price: 40000 },
        tier: 'standard',
        distanceKm: 1,
        distanceEstimated: false,
      });
      expect(custom.base_price).toBe(50000);
      expect(custom.total_price).toBe(50000);
    });
  });

  describe('pickTop3ByTier', () => {
    it('selects strictly 1 highest-score helper per tier and omits empty tiers', () => {
      const top3 = pickTop3ByTier([
        {
          helper_id: 'p1',
          tier: 'premium',
          score: 85,
          distance_km: 3,
          rating: 4.8,
          completed_jobs: 10,
        },
        {
          helper_id: 'p2',
          tier: 'premium',
          score: 92,
          distance_km: 1.2,
          rating: 5,
          completed_jobs: 20,
        },
        {
          helper_id: 's1',
          tier: 'standard',
          score: 45,
          distance_km: 8,
          rating: 4.0,
          completed_jobs: 2,
        },
        {
          helper_id: 's2',
          tier: 'standard',
          score: 55,
          distance_km: 4,
          rating: 4.2,
          completed_jobs: 5,
        },
      ]);
      expect(top3.map(h => h.helper_id)).toEqual(['p2', 's2']);
    });

    it('breaks identical scores deterministically by distance then rating then completed_jobs', () => {
      const top3 = pickTop3ByTier([
        {
          helper_id: 'pl1',
          tier: 'plus',
          score: 72,
          distance_km: 5.0,
          rating: 4.9,
          completed_jobs: 30,
        },
        {
          helper_id: 'pl2',
          tier: 'plus',
          score: 72,
          distance_km: 2.0,
          rating: 4.5,
          completed_jobs: 10,
        },
      ]);
      expect(top3.map(h => h.helper_id)).toEqual(['pl2']);
    });
  });

  describe('Deprecated Quote Controller Endpoints (410 Gone)', () => {
    it('returns GoneException (HTTP 410) for submitQuote, selectQuote, rejectQuote, withdrawQuote', async () => {
      const ctrl = new JobsController({} as any);
      await expect(ctrl.submitQuote()).rejects.toThrow(GoneException);
      await expect(ctrl.selectQuote()).rejects.toThrow(GoneException);
      await expect(ctrl.rejectQuote()).rejects.toThrow(GoneException);
      await expect(ctrl.withdrawQuote()).rejects.toThrow(GoneException);
    });
  });

  describe('AdminExportService 10-sheet Excel generation', () => {
    it('creates valid .xlsx workbook with all 10 required Vietnamese sheets and numeric currency cells', async () => {
      const svc = new AdminExportService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const buffer = await svc.buildWorkbookBuffer({
        jobs: [
          {
            id: 'job1',
            title: 'Dọn dẹp nhà cửa định kỳ',
            customer_name: 'Nguyễn Thị Mai',
            helper_name: 'Trần Văn Hùng',
            service_name: 'Giúp việc theo giờ',
            address: '123 Lê Lợi, Q1, TP.HCM',
            total_price: 292500,
            platform_fee: 43875,
            status: 'completed',
            payment_status: 'paid',
            created_at: '28/11/2026 09:30',
          },
        ],
        revenueTransactions: [
          {
            id: 'tx1',
            user_name: 'Nguyễn Thị Mai',
            type: 'payment',
            description: 'Thanh toán đơn hàng',
            amount: 292500,
            platform_fee: 43875,
            status: 'completed',
            created_at: '28/11/2026 10:00',
          },
        ],
        helpers: [],
        customers: [],
        disputes: [],
        monthlyContracts: [],
        vouchers: [],
        claims: [],
        sosRequests: [],
        reviews: [],
      });

      expect(Buffer.isBuffer(buffer)).toBe(true);
      expect(buffer.length).toBeGreaterThan(1000);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as any);
      const sheetNames = wb.worksheets.map(w => w.name);
      expect(sheetNames).toEqual([...EXCEL_SHEET_NAMES]);

      const jobSheet = wb.getWorksheet('Đơn hàng')!;
      expect(jobSheet.getRow(2).getCell(3).value).toBe('Dọn dẹp nhà cửa định kỳ');
      expect(typeof jobSheet.getRow(2).getCell(8).value).toBe('number');
      expect(jobSheet.getRow(2).getCell(8).value).toBe(292500);
      expect(jobSheet.getRow(2).getCell(8).numFmt).toBe('#,##0');
    });
  });

  describe('JobsService Top 3 Goong fallback & AdminService formula assignment', () => {
    const q = (res: any) => ({
      populate: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(res),
    });

    it('falls back to Haversine with distance_estimated=true when Goong batch routing errors', async () => {
      const customerId = new Types.ObjectId();
      const jobId = new Types.ObjectId();
      const svcId = new Types.ObjectId();
      const h1 = new Types.ObjectId();
      const jobDoc: any = {
        _id: jobId,
        customer_id: customerId,
        service_id: {
          _id: svcId,
          base_price: 75000,
          pricing_unit: 'hour',
          platform_fee_percent: 15,
        },
        status: JobStatus.RECEIVING_QUOTES,
        preferred_time_start: '09:00',
        preferred_time_end: '11:00',
        address: { location: { coordinates: [106.7, 10.77] } },
        acceptances: [{ helper_id: h1, status: 'active', accepted_at: new Date() }],
      };

      const svc: any = Object.create(JobsService.prototype);
      svc.jobModel = { findById: jest.fn(() => q(jobDoc)) };
      svc.helperModel = {
        find: jest.fn(() =>
          q([
            {
              user_id: { _id: h1, full_name: 'H1', status: 'active', is_verified: true },
              verification_status: VerificationStatus.APPROVED,
              status: 'online',
              rating: 5,
              completed_jobs: 15,
              years_experience: 3,
              service_ids: [svcId],
              location: { coordinates: [106.73, 10.8] },
              cancellation_timestamps: [],
            },
          ]),
        ),
      };
      svc.serviceModel = { findById: jest.fn(() => q(jobDoc.service_id)) };
      svc.routingService = {
        getRoutesBatch: jest.fn().mockRejectedValue(new Error('Goong timeout')),
      };
      svc.haversineKm = jest.fn(() => 4.7);

      const top = await svc.getTopHelpersForJob(String(jobId), String(customerId), 'customer');
      expect(top.helpers).toHaveLength(1);
      expect(top.helpers[0].distance_km).toBe(4.7);
      expect(top.helpers[0].distance_estimated).toBe(true);
      expect(top.helpers[0].tier).toBe('premium');
      // 75,000 * 1.3 * 2 + (4.7 - 2) * 2,000 = 195,000 + 5,400 = 200,400
      expect(top.helpers[0].total_price).toBe(200400);
    });

    it('AdminService.adminAssignHelper computes formula price without requiring target_price', async () => {
      const customerId = new Types.ObjectId();
      const helperId = new Types.ObjectId();
      const jobId = new Types.ObjectId();
      const svcId = new Types.ObjectId();
      const jobDoc: any = {
        _id: jobId,
        customer_id: customerId,
        service_id: svcId,
        title: 'Sửa điện',
        status: JobStatus.OPEN,
        helper_id: null,
        is_fixed_price: false,
        is_warranty: false,
        preferred_date: new Date(Date.now() + 86400000),
        preferred_time_start: '10:00',
        events: [],
        save: jest.fn().mockResolvedValue(undefined),
      };
      const claimedJob: any = {
        ...jobDoc,
        helper_id: helperId,
        status: JobStatus.QUOTE_SELECTED,
        events: [],
        save: jest.fn().mockResolvedValue(undefined),
      };

      const adminSvc: any = Object.create(AdminService.prototype);
      adminSvc.jobModel = {
        findById: jest.fn(() => q(jobDoc)),
        findOneAndUpdate: jest.fn(() => q(claimedJob)),
        updateOne: jest.fn(() => q({})),
      };
      adminSvc.helperModel = {
        findOne: jest.fn(() =>
          q({
            user_id: { full_name: 'Thợ Điện', status: 'active', is_verified: true },
            verification_status: VerificationStatus.APPROVED,
            status: 'online',
          }),
        ),
      };
      adminSvc.contractModel = {
        create: jest.fn(async (d: any) => ({ _id: new Types.ObjectId(), ...d })),
      };
      adminSvc.notificationsService = { create: jest.fn().mockResolvedValue({}) };
      adminSvc.jobsService = {
        checkHelperScheduleConflict: jest.fn().mockResolvedValue(undefined),
        setHelperBusy: jest.fn().mockResolvedValue(undefined),
        emitJobStatusChange: jest.fn(),
        calculateFormulaPriceForHelper: jest.fn().mockResolvedValue({
          score: 70,
          tierInfo: { tier: 'plus', label: 'Plus', multiplier: 1.15 },
          distance_km: 3.0,
          distance_estimated: false,
          breakdown: {
            labor_cost: 287500,
            km_surcharge: 2000,
            total_price: 289500,
            platform_fee: 43425,
            helper_receives: 246075,
          },
        }),
      };

      await adminSvc.adminAssignHelper(String(jobId), String(helperId), undefined);

      expect(adminSvc.contractModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          labor_cost: 287500,
          total_price: 289500,
          platform_fee: 43425,
          helper_receives: 246075,
        }),
      );
    });
  });

  describe('R26 — Giá theo giờ / kg & bỏ kẹp tối thiểu đơn giá', () => {
    it('caregiving 3 giờ, Plus, 4.1km -> total_price=521700, hours=3, labor_cost=517500, km_surcharge=4200', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 150000, pricing_unit: 'hour' },
        job: {
          service_id: 'svc',
          preferred_time_start: '09:00',
          preferred_time_end: '12:00',
        },
        tier: 'plus',
        distanceKm: 4.1,
      });
      expect(res.hours).toBe(3);
      expect(res.labor_cost).toBe(517500);
      expect(res.km_surcharge).toBe(4200);
      expect(res.total_price).toBe(521700);
    });

    it('pet_care 2 giờ, Thường, 0km -> total_price=200000', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 100000, pricing_unit: 'hour' },
        job: {
          service_id: 'svc',
          preferred_time_start: '14:00',
          preferred_time_end: '16:00',
        },
        tier: 'standard',
        distanceKm: 0,
      });
      expect(res.total_price).toBe(200000);
    });

    it('laundry 5kg, Plus, 0km -> total_price=115000', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 20000, pricing_unit: 'kg' },
        job: { service_id: 'svc', unit_quantity: 5 },
        tier: 'plus',
        distanceKm: 0,
      });
      expect(res.total_price).toBe(115000);
    });

    it('plumber 2 giờ, Premium, 0km -> total_price=780000, hours=2', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 300000, pricing_unit: 'hour' },
        job: {
          service_id: 'svc',
          preferred_time_start: '09:00',
          preferred_time_end: '11:00',
        },
        tier: 'premium',
        distanceKm: 0,
      });
      expect(res.hours).toBe(2);
      expect(res.total_price).toBe(780000);
    });

    it('laundry với unit_quantity thiếu (mặc định 1), Plus, 0km -> labor_cost=23000, total_price=50000 (kẹp sàn tối thiểu tổng)', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 20000, pricing_unit: 'kg' },
        job: { service_id: 'svc' },
        tier: 'plus',
        distanceKm: 0,
      });
      expect(res.labor_cost).toBe(23000);
      expect(res.total_price).toBe(50000);
    });
  });

  describe('R28 — 3 dịch vụ thợ đổi sang tính theo giờ (plumber, moving_help, handyman)', () => {
    it('plumber 2 giờ, Plus, 4.1km -> total_price=694200, hours=2, labor_cost=690000, km_surcharge=4200', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 300000, pricing_unit: 'hour' },
        job: {
          service_id: 'svc',
          preferred_time_start: '09:00',
          preferred_time_end: '11:00',
        },
        tier: 'plus',
        distanceKm: 4.1,
      });
      expect(res.hours).toBe(2);
      expect(res.labor_cost).toBe(690000);
      expect(res.km_surcharge).toBe(4200);
      expect(res.total_price).toBe(694200);
    });

    it('moving_help 3 giờ, Thường, 5km -> total_price=906000, labor_cost=900000, km_surcharge=6000', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 300000, pricing_unit: 'hour' },
        job: {
          service_id: 'svc',
          preferred_time_start: '09:00',
          preferred_time_end: '12:00',
        },
        tier: 'standard',
        distanceKm: 5,
      });
      expect(res.labor_cost).toBe(900000);
      expect(res.km_surcharge).toBe(6000);
      expect(res.total_price).toBe(906000);
    });

    it('handyman 1 giờ, Premium, 1.5km -> total_price=260000, labor_cost=260000, km_surcharge=0', () => {
      const res = calculatePriceBreakdown({
        service: { base_price: 200000, pricing_unit: 'hour' },
        job: {
          service_id: 'svc',
          preferred_time_start: '09:00',
          preferred_time_end: '10:00',
        },
        tier: 'premium',
        distanceKm: 1.5,
      });
      expect(res.labor_cost).toBe(260000);
      expect(res.km_surcharge).toBe(0);
      expect(res.total_price).toBe(260000);
    });
  });
});
