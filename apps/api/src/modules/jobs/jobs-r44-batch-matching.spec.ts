import * as fs from 'node:fs';
import * as path from 'node:path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { HelperStatus, JobStatus, UserStatus, VerificationStatus } from '@homemate/types';
import { JobsService } from './jobs.service';
import { ChatService } from '../chat/chat.service';
import { HelpersService } from '../helpers/helpers.service';

const REPO_ROOT = path.resolve(__dirname, '../../../../..');

function makeQuery(result: any) {
  const q: any = {
    populate: jest.fn(() => q),
    select: jest.fn(() => q),
    sort: jest.fn(() => q),
    skip: jest.fn(() => q),
    limit: jest.fn(() => q),
    lean: jest.fn(() => q),
    exec: jest.fn(async () => result),
  };
  return q;
}

describe('R44 — Tier Selection, 30s Hungarian Batch Matching & Early Travel Guard', () => {
  function buildServiceHarness(opts?: {
    jobs?: any[];
    profiles?: any[];
    services?: any[];
    activeJobsByHelper?: Record<string, number>;
    selfCancelsByHelper?: Record<string, number>;
    distanceByPair?: Record<string, number>;
  }) {
    const jobsState = (opts?.jobs ?? []).map(j => ({
      interested_helpers: [],
      acceptances: [],
      rejected_helper_ids: [],
      team: [],
      helpers_needed: 1,
      events: [],
      save: jest.fn(async function save(this: any) {
        return this;
      }),
      toObject() {
        const clone = { ...this };
        delete clone.save;
        delete clone.toObject;
        return clone;
      },
      ...j,
    }));

    const profilesState = opts?.profiles ?? [];
    const servicesState = opts?.services ?? [];
    const activeMap = opts?.activeJobsByHelper ?? {};
    const selfCancels = opts?.selfCancelsByHelper ?? {};
    const distanceByPair = opts?.distanceByPair ?? {};

    const jobModel: any = {
      findById: jest.fn((id: any) => {
        const found = jobsState.find(j => String(j._id) === String(id)) ?? null;
        return makeQuery(found);
      }),
      find: jest.fn((filter: any) => {
        // countHelperSelfCancellationsBatch / countDocuments / batch find / getAvailableJobs
        if (filter && filter['interested_helpers.0']?.$exists) {
          const matched = jobsState.filter(
            j =>
              j.status === JobStatus.OPEN &&
              !j.helper_id &&
              Array.isArray(j.interested_helpers) &&
              j.interested_helpers.length > 0 &&
              (!j.expires_at || new Date(j.expires_at) > new Date()),
          );
          return makeQuery(matched);
        }
        if (filter && filter.status?.$in && Array.isArray(filter.status.$in)) {
          if (filter.helper_id?.$in) {
            // Active job lookup for helpers
            const activeList: any[] = [];
            for (const hId of filter.helper_id.$in) {
              const cnt = activeMap[String(hId)] ?? 0;
              for (let k = 0; k < cnt; k++) {
                activeList.push({ _id: new Types.ObjectId(), helper_id: hId, status: JobStatus.CONFIRMED });
              }
            }
            return makeQuery(activeList);
          }
          // getAvailableJobs
          const openList = jobsState.filter(j => filter.status.$in.includes(j.status));
          return makeQuery(openList);
        }
        if (filter && filter.cancelled_by_role === 'helper') {
          const list: any[] = [];
          for (const hId of Object.keys(selfCancels)) {
            for (let k = 0; k < (selfCancels[hId] ?? 0); k++) {
              list.push({ helper_id: new Types.ObjectId(hId) });
            }
          }
          return makeQuery(list);
        }
        return makeQuery(jobsState);
      }),
      countDocuments: jest.fn((filter: any) => {
        if (filter?.cancelled_by_role === 'helper' && filter?.helper_id) {
          return makeQuery(selfCancels[String(filter.helper_id)] ?? 0);
        }
        if (filter?.status?.$in) {
          return makeQuery(jobsState.filter(j => filter.status.$in.includes(j.status)).length);
        }
        return makeQuery(0);
      }),
      findOne: jest.fn(() => makeQuery(null)),
      findOneAndUpdate: jest.fn((filter: any, update: any) => ({
        exec: async () => {
          const job = jobsState.find(j => String(j._id) === String(filter._id));
          if (!job) return null;

          const statusOk = (s: any) =>
            !filter.status
              ? true
              : Array.isArray(filter.status.$in)
                ? filter.status.$in.includes(s)
                : s === filter.status;

          // registerInterest: check status OPEN and not already in interested_helpers
          if (update?.$push?.interested_helpers) {
            const entry = update.$push.interested_helpers;
            if (!statusOk(job.status)) return null;
            const exists = (job.interested_helpers ?? []).some(
              (item: any) => String(item.helper_id) === String(entry.helper_id),
            );
            if (exists) return null;
            job.interested_helpers = [...(job.interested_helpers ?? []), entry];
            return { ...job };
          }

          // unregisterInterest: pull from interested_helpers while OPEN
          if (update?.$pull?.interested_helpers) {
            if (!statusOk(job.status)) return null;
            if (filter.helper_id === null && job.helper_id) return null;
            const targetId = String(update.$pull.interested_helpers.helper_id);
            const before = job.interested_helpers?.length ?? 0;
            job.interested_helpers = (job.interested_helpers ?? []).filter(
              (item: any) => String(item.helper_id) !== targetId,
            );
            if (job.interested_helpers.length === before) return null;
            return { ...job };
          }

          // Atomic batch claim: status = OPEN, helper_id = null -> CONFIRMED
          if (filter.status === JobStatus.OPEN && filter.helper_id === null) {
            if (job.status !== JobStatus.OPEN || job.helper_id) return null;
            Object.assign(job, update.$set ?? {});
            return job;
          }

          return job;
        },
      })),
      updateOne: jest.fn((filter: any, update: any) => ({
        exec: async () => {
          const job = jobsState.find(j => String(j._id) === String(filter._id));
          if (job && update?.$set) Object.assign(job, update.$set);
          return { modifiedCount: job ? 1 : 0 };
        },
      })),
    };

    const helperModel: any = {
      findOne: jest.fn((filter: any) => {
        const hId = String(filter?.user_id ?? '');
        const p = profilesState.find(item => String(item.user_id?._id ?? item.user_id) === hId) ?? null;
        return makeQuery(p);
      }),
      find: jest.fn((filter: any) => {
        const ids = (filter?.user_id?.$in ?? []).map(String);
        const list =
          ids.length > 0
            ? profilesState.filter(p => ids.includes(String(p.user_id?._id ?? p.user_id)))
            : profilesState;
        return makeQuery(list);
      }),
      updateOne: jest.fn((filter: any, update: any) => ({
        exec: async () => {
          const p = profilesState.find(
            item => String(item.user_id?._id ?? item.user_id) === String(filter?.user_id),
          );
          if (p && update?.$set) Object.assign(p, update.$set);
          if (p && update?.$inc) {
            for (const [k, v] of Object.entries(update.$inc)) {
              p[k] = (p[k] ?? 0) + (v as number);
            }
          }
          return { modifiedCount: 1 };
        },
      })),
      aggregate: jest.fn(() => ({ exec: async () => [] })),
    };

    const serviceModel: any = {
      findById: jest.fn((id: any) => {
        const s = servicesState.find(item => String(item._id) === String(id)) ?? null;
        return makeQuery(s);
      }),
      find: jest.fn(() => makeQuery(servicesState)),
    };

    const contractModel: any = {
      create: jest.fn(async (doc: any) => ({ _id: new Types.ObjectId(), ...doc })),
      findOne: jest.fn(() => makeQuery(null)),
    };

    const notificationsService: any = {
      create: jest.fn(async () => undefined),
      notifyQuoteAccepted: jest.fn(async () => undefined),
      notifyJobConfirmed: jest.fn(async () => undefined),
    };
    const gateway: any = {
      emitToUser: jest.fn(),
      emitToJob: jest.fn(),
      emitJobStatusChange: jest.fn(),
    };
    const chatService: any = {
      getOrCreateConversation: jest.fn(async () => ({ _id: new Types.ObjectId() })),
    };
    const routingService: any = {
      getRoutesBatch: jest.fn(async (lat: number, lng: number, dests: any[]) => {
        const m = new Map<string, any>();
        for (const d of dests) {
          const key = `${lat},${lng}->${d.lat},${d.lng}`;
          const km = key in distanceByPair ? distanceByPair[key] : 0;
          m.set(String(d.id), { distance_km: km, estimated_minutes: 5, estimated: false });
        }
        return m;
      }),
    };

    const svc: any = new JobsService(
      jobModel,
      {} as any, // quoteModel
      contractModel,
      serviceModel,
      helperModel,
      {} as any, // penaltyEventModel
      { findById: jest.fn(() => makeQuery(null)) } as any, // userModel
      gateway,
      notificationsService,
      chatService,
      {} as any, // paymentsService
      routingService,
      {} as any, // favoritesService
      {} as any, // vouchersService
      {} as any, // loyaltyService
      {} as any, // disputesService
      {} as any, // matchingService
      {} as any, // mailService
    );

    svc.haversineKm = jest.fn((lat1: number, lng1: number, lat2: number, lng2: number) => {
      const key = `${lat1},${lng1}->${lat2},${lng2}`;
      if (key in distanceByPair) return distanceByPair[key];
      const R = 6371;
      const dLat = ((lat2 - lat1) * Math.PI) / 180;
      const dLng = ((lng2 - lng1) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) *
          Math.cos((lat2 * Math.PI) / 180) *
          Math.sin(dLng / 2) ** 2;
      return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
    });
    svc.checkHelperScheduleConflict = jest.fn(async () => undefined);
    svc.invalidateMatchingCache = jest.fn(async () => undefined);
    svc.emitJobStatusChange = jest.fn();

    return { svc, jobsState, profilesState, contractModel, notificationsService, gateway };
  }

  it('(a1) Hungarian assigns 2 open jobs + 2 helpers without collision & beats greedy total cost', async () => {
    const customerId = new Types.ObjectId();
    const serviceId = new Types.ObjectId();
    const helper1Id = new Types.ObjectId();
    const helper2Id = new Types.ObjectId();
    const job1Id = new Types.ObjectId();
    const job2Id = new Types.ObjectId();

    const serviceDoc = {
      _id: serviceId,
      base_price: 75000,
      pricing_unit: 'hour',
      platform_fee_percent: 15,
    };

    // Helper 1 & Helper 2 have 50 jobs, 5 stars, 0 penalty => cost = km * 10
    // Helper 1 at (10.0, 106.0), Helper 2 at (10.1, 106.1)
    // Job 1 at (10.2, 106.2): dist H1->J1 = 2km (cost 20), dist H2->J1 = 5km (cost 50)
    // Job 2 at (10.3, 106.3): dist H1->J2 = 3km (cost 30), dist H2->J2 = 10km (cost 100)
    // Greedy per-row picks H1 for Job1 (20) leaving H2 for Job2 (100) => total 120.
    // Optimal Hungarian assigns: Job1 -> H2 (50), Job2 -> H1 (30) => total 80 < 120!
    const { svc, jobsState } = buildServiceHarness({
      services: [serviceDoc],
      profiles: [
        {
          user_id: {
            _id: helper1Id,
            full_name: 'Thợ Một',
            status: UserStatus.ACTIVE,
            is_verified: true,
          },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 5,
          completed_jobs: 50,
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.0, 10.0] },
          location_source: 'gps',
          last_location_update: new Date(),
        },
        {
          user_id: {
            _id: helper2Id,
            full_name: 'Thợ Hai',
            status: UserStatus.ACTIVE,
            is_verified: true,
          },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 5,
          completed_jobs: 50,
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.1, 10.1] },
          location_source: 'gps',
          last_location_update: new Date(),
        },
      ],
      jobs: [
        {
          _id: job1Id,
          customer_id: customerId,
          service_id: serviceDoc,
          status: JobStatus.OPEN,
          title: 'Đơn 1',
          requested_tier: 'standard',
          estimated_duration: 2,
          address: { location: { type: 'Point', coordinates: [106.2, 10.2] } },
          expires_at: new Date(Date.now() + 3600_000),
          interested_helpers: [
            { helper_id: helper1Id, registered_at: new Date(Date.now() - 10_000) },
            { helper_id: helper2Id, registered_at: new Date(Date.now() - 5_000) },
          ],
        },
        {
          _id: job2Id,
          customer_id: customerId,
          service_id: serviceDoc,
          status: JobStatus.OPEN,
          title: 'Đơn 2',
          requested_tier: 'standard',
          estimated_duration: 2,
          address: { location: { type: 'Point', coordinates: [106.3, 10.3] } },
          expires_at: new Date(Date.now() + 3600_000),
          interested_helpers: [
            { helper_id: helper1Id, registered_at: new Date(Date.now() - 8_000) },
            { helper_id: helper2Id, registered_at: new Date(Date.now() - 3_000) },
          ],
        },
      ],
      distanceByPair: {
        '10,106->10.2,106.2': 2,
        '10.1,106.1->10.2,106.2': 5,
        '10,106->10.3,106.3': 3,
        '10.1,106.1->10.3,106.3': 10,
      },
    });

    await svc.runBatchHungarianMatching();

    expect(jobsState[0].status).toBe(JobStatus.CONFIRMED);
    expect(jobsState[1].status).toBe(JobStatus.CONFIRMED);
    expect(String(jobsState[0].helper_id)).toBe(String(helper2Id));
    expect(String(jobsState[1].helper_id)).toBe(String(helper1Id));
  });

  it('(a2 + c) lower-cost helper wins even when registering AFTER higher-cost helper; Plus price = base * 1.15 + km surcharge', async () => {
    const customerId = new Types.ObjectId();
    const serviceId = new Types.ObjectId();
    const firstHighCostHelper = new Types.ObjectId();
    const laterLowCostHelper = new Types.ObjectId();
    const jobId = new Types.ObjectId();

    const serviceDoc = {
      _id: serviceId,
      base_price: 75000,
      pricing_unit: 'hour',
      platform_fee_percent: 15,
    };

    const { svc, jobsState, notificationsService, gateway } = buildServiceHarness({
      services: [serviceDoc],
      profiles: [
        {
          user_id: {
            _id: firstHighCostHelper,
            full_name: 'Thợ Bấm Trước Đắt Hơn',
            status: UserStatus.ACTIVE,
            is_verified: true,
          },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 4.0, // +20 cost
          completed_jobs: 10, // +24 cost
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.0, 10.0] },
          location_source: 'gps',
          last_location_update: new Date(),
        },
        {
          user_id: {
            _id: laterLowCostHelper,
            full_name: 'Thợ Bấm Sau Rẻ Hơn',
            status: UserStatus.ACTIVE,
            is_verified: true,
          },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 5.0,
          completed_jobs: 50,
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.1, 10.1] },
          location_source: 'gps',
          last_location_update: new Date(),
        },
      ],
      jobs: [
        {
          _id: jobId,
          customer_id: customerId,
          service_id: serviceDoc,
          status: JobStatus.OPEN,
          title: 'Đơn Plus test giá',
          requested_tier: 'plus',
          estimated_duration: 2,
          address: { location: { type: 'Point', coordinates: [106.2, 10.2] } },
          expires_at: new Date(Date.now() + 3600_000),
          interested_helpers: [
            { helper_id: firstHighCostHelper, registered_at: new Date(Date.now() - 20_000) },
            { helper_id: laterLowCostHelper, registered_at: new Date(Date.now() - 1_000) },
          ],
        },
      ],
      distanceByPair: {
        '10,106->10.2,106.2': 5,
        '10.1,106.1->10.2,106.2': 4, // 4km => surcharge (4 - 2) * 2000 = 4000
      },
    });

    await svc.runBatchHungarianMatching();

    // Plus 2h = 75000 * 2 * 1.15 = 172500 + 4000 km surcharge = 176500
    expect(jobsState[0].status).toBe(JobStatus.CONFIRMED);
    expect(String(jobsState[0].helper_id)).toBe(String(laterLowCostHelper));
    expect(jobsState[0].labor_cost).toBe(172500);
    expect(jobsState[0].km_surcharge).toBe(4000);
    expect(jobsState[0].total_price).toBe(176500);
    expect(jobsState[0].pricing_tier).toBe('plus');

    expect(notificationsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: String(customerId),
        title: 'Đã có thợ nhận đơn',
      }),
    );
    expect(gateway.emitToUser).toHaveBeenCalledWith(
      String(firstHighCostHelper),
      expect.anything(),
      expect.objectContaining({
        job_id: String(jobId),
        reason: 'Đơn này đã có thợ khác nhận',
      }),
    );
  });

  it('(b) requested_tier visibility gating: Thường all, Plus >=60, Premium >=80', async () => {
    const customerId = new Types.ObjectId();
    const serviceId = new Types.ObjectId();
    const stdHelper = new Types.ObjectId();
    const plusHelper = new Types.ObjectId();
    const premHelper = new Types.ObjectId();

    const stdJobId = new Types.ObjectId();
    const plusJobId = new Types.ObjectId();
    const premJobId = new Types.ObjectId();

    const serviceDoc = { _id: serviceId, base_price: 75000, pricing_unit: 'hour' };

    const { svc } = buildServiceHarness({
      services: [serviceDoc],
      profiles: [
        // score without distance: 0 + 0 + 12 + 7.5 = 19.5 (plus 10km distance = 20 -> 39.5 < 60 => Thường)
        {
          user_id: { _id: stdHelper, status: UserStatus.ACTIVE, is_verified: true },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 3,
          completed_jobs: 0,
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.0, 10.0] },
        },
        // score with 10km distance: 20 + 10 + 20 + 15 = 65 => Plus
        {
          user_id: { _id: plusHelper, status: UserStatus.ACTIVE, is_verified: true },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 5,
          completed_jobs: 20,
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.1, 10.1] },
        },
        // score with 2km distance: 36 + 25 + 20 + 15 = 96 => Premium
        {
          user_id: { _id: premHelper, status: UserStatus.ACTIVE, is_verified: true },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 5,
          completed_jobs: 50,
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.2, 10.2] },
        },
      ],
      jobs: [
        {
          _id: stdJobId,
          customer_id: customerId,
          service_id: serviceDoc,
          status: JobStatus.OPEN,
          title: 'Đơn Thường',
          requested_tier: 'standard',
          address: { location: { type: 'Point', coordinates: [106.3, 10.3] } },
          expires_at: new Date(Date.now() + 3600_000),
        },
        {
          _id: plusJobId,
          customer_id: customerId,
          service_id: serviceDoc,
          status: JobStatus.OPEN,
          title: 'Đơn Plus',
          requested_tier: 'plus',
          address: { location: { type: 'Point', coordinates: [106.3, 10.3] } },
          expires_at: new Date(Date.now() + 3600_000),
        },
        {
          _id: premJobId,
          customer_id: customerId,
          service_id: serviceDoc,
          status: JobStatus.OPEN,
          title: 'Đơn Premium',
          requested_tier: 'premium',
          address: { location: { type: 'Point', coordinates: [106.3, 10.3] } },
          expires_at: new Date(Date.now() + 3600_000),
        },
      ],
      distanceByPair: {
        '10,106->10.3,106.3': 10,
        '10.1,106.1->10.3,106.3': 10,
        '10.2,106.2->10.3,106.3': 2,
      },
    });

    const stdFeed = await svc.getAvailableJobs(String(stdHelper));
    expect(stdFeed.jobs.map((j: any) => j.title)).toEqual(['Đơn Thường']);

    const plusFeed = await svc.getAvailableJobs(String(plusHelper));
    expect(plusFeed.jobs.map((j: any) => j.title).sort()).toEqual(['Đơn Plus', 'Đơn Thường']);

    const premFeed = await svc.getAvailableJobs(String(premHelper));
    expect(premFeed.jobs.map((j: any) => j.title).sort()).toEqual([
      'Đơn Plus',
      'Đơn Premium',
      'Đơn Thường',
    ]);
  });

  it('(f) blocks helperOnTheWay > 60 minutes before scheduled start and allows at 30 minutes before start', async () => {
    const helperId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const jobId = new Types.ObjectId();

    const nowSpy = jest.spyOn(Date, 'now');
    try {
      const startToday = new Date('2026-12-10T15:00:00+07:00');
      const job = {
        _id: jobId,
        customer_id: customerId,
        helper_id: helperId,
        status: JobStatus.CONFIRMED,
        is_flexible_time: false,
        is_sos: false,
        preferred_date: new Date('2026-12-10T00:00:00.000Z'),
        preferred_time_start: '15:00',
        events: [],
      };
      const { svc } = buildServiceHarness({ jobs: [job] });
      svc.setHelperBusy = jest.fn(async () => undefined);

      // 13:00 (+07:00) -> 120 minutes before 15:00 => must reject with exact message
      nowSpy.mockReturnValue(new Date('2026-12-10T13:00:00+07:00').getTime());
      await expect(svc.helperOnTheWay(String(helperId), String(jobId))).rejects.toThrow(
        'Chưa tới giờ làm, bạn có thể bắt đầu di chuyển trước giờ hẹn 60 phút',
      );
      await expect(svc.helperOnTheWay(String(helperId), String(jobId))).rejects.toBeInstanceOf(
        BadRequestException,
      );

      // 14:30 (+07:00) -> 30 minutes before start => succeeds -> HELPER_ON_THE_WAY
      expect(startToday.getTime() - new Date('2026-12-10T14:30:00+07:00').getTime()).toBe(
        30 * 60 * 1000,
      );
      nowSpy.mockReturnValue(new Date('2026-12-10T14:30:00+07:00').getTime());
      const res = await svc.helperOnTheWay(String(helperId), String(jobId));
      expect(res.status).toBe(JobStatus.HELPER_ON_THE_WAY);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('(g) registerInterest deduplicates & unregisterInterest removes helper before batch runs', async () => {
    const customerId = new Types.ObjectId();
    const helperId = new Types.ObjectId();
    const jobId = new Types.ObjectId();

    const { svc, jobsState } = buildServiceHarness({
      profiles: [
        {
          user_id: {
            _id: helperId,
            status: UserStatus.ACTIVE,
            is_verified: true,
          },
          verification_status: VerificationStatus.APPROVED,
          status: HelperStatus.ONLINE,
          rating: 5,
          completed_jobs: 50,
          cancellation_timestamps: [],
          location: { type: 'Point', coordinates: [106.2, 10.2] },
        },
      ],
      jobs: [
        {
          _id: jobId,
          customer_id: customerId,
          status: JobStatus.OPEN,
          title: 'Đơn test đăng ký & hủy',
          requested_tier: 'standard',
          address: { location: { type: 'Point', coordinates: [106.2, 10.2] } },
          expires_at: new Date(Date.now() + 3600_000),
        },
      ],
    });

    const r1 = await svc.registerInterest(String(helperId), String(jobId));
    expect(r1.registered).toBe(true);
    expect(r1.interested_helpers_count).toBe(1);

    // Calling twice must not create duplicate
    const r2 = await svc.registerInterest(String(helperId), String(jobId));
    expect(r2.interested_helpers_count).toBe(1);
    expect(jobsState[0].interested_helpers.length).toBe(1);

    // Unregister removes helper cleanly before batch runs
    const u = await svc.unregisterInterest(String(helperId), String(jobId));
    expect(u.success).toBe(true);
    expect(u.interested_helpers_count).toBe(0);
    expect(jobsState[0].interested_helpers.length).toBe(0);

    // Running batch does not assign helper since unregistered
    await svc.runBatchHungarianMatching();
    expect(jobsState[0].status).toBe(JobStatus.OPEN);
    expect(jobsState[0].helper_id).toBeUndefined();
  });

  it('(e) Booking screen UI removes helpers_needed, adds requested_tier, hides app permissions & monthly contract entry points', () => {
    const bookingSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/mobile/app/(customer)/booking.tsx'),
      'utf8',
    );
    expect(bookingSrc).toContain('requested_tier');
    expect(bookingSrc).toContain('Thường');
    expect(bookingSrc).toContain('Plus');
    expect(bookingSrc).toContain('Premium');
    expect(bookingSrc).not.toContain('booking_helpers_needed_title');
    expect(bookingSrc).not.toContain('helpersNeeded');
    expect(bookingSrc).not.toContain('(+ hệ số hạng & km)');

    const custProf = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/mobile/app/(customer)/profile.tsx'),
      'utf8',
    );
    const helperProf = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/mobile/app/(helper)/profile.tsx'),
      'utf8',
    );
    const helperPub = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/mobile/app/helper-profile/[id].tsx'),
      'utf8',
    );
    expect(custProf).not.toContain('<AppPermissionsSection');
    expect(helperProf).not.toContain('<AppPermissionsSection');
    expect(custProf).not.toContain('profile_monthly_contracts');
    expect(helperProf).not.toContain('/monthly-contracts');
    expect(helperPub).not.toContain('Thuê theo tháng');
  });
});
