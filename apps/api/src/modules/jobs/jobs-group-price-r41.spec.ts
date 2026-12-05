import { Types } from 'mongoose';
import { JobStatus } from '@homemate/types';
import { JobsService } from './jobs.service';

describe('JobsService — R41 Part B: tổng tiền tạm tính đơn nhóm cập nhật sau mỗi lần chọn', () => {
  const makeQuery = (resolved: any) => ({
    populate: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(resolved),
  });

  it('helpers_needed=3: pick 1 -> total=giá1, pick 2 -> total=giá1+giá2 & chưa tạo contract, pick 3 -> tổng=giá1+giá2+giá3 & tạo contract', async () => {
    const customerId = new Types.ObjectId();
    const h1 = new Types.ObjectId();
    const h2 = new Types.ObjectId();
    const h3 = new Types.ObjectId();
    const jobId = new Types.ObjectId();

    const jobState: any = {
      _id: jobId,
      customer_id: customerId,
      title: 'Dọn dẹp nhóm 3 người',
      status: JobStatus.RECEIVING_QUOTES,
      helpers_needed: 3,
      helper_id: null as Types.ObjectId | null,
      labor_cost: 0,
      km_surcharge: 0,
      total_price: 0,
      platform_fee: 0,
      helper_receives: 0,
      team: [] as any[],
      acceptances: [
        { helper_id: h1, status: 'active', accepted_at: new Date() },
        { helper_id: h2, status: 'active', accepted_at: new Date() },
        { helper_id: h3, status: 'active', accepted_at: new Date() },
      ],
      events: [] as any[],
      save: jest.fn(async () => jobState),
    };

    const jobModel: any = {
      findById: jest.fn(() => makeQuery({ ...jobState, team: [...jobState.team] })),
      findOneAndUpdate: jest.fn((_filter: any, update: any) => {
        if (update?.$set?.['acceptances.$.status'] === 'selected') {
          return makeQuery({ ...jobState, team: [...jobState.team] });
        }
        if (update?.$set) {
          Object.assign(jobState, update.$set);
        }
        if (update?.$push?.team) {
          jobState.team.push(update.$push.team);
        }
        return makeQuery(jobState);
      }),
      updateOne: jest.fn(() => makeQuery({})),
      countDocuments: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue([]),
    };

    const contractModel: any = {
      create: jest.fn(async (doc: any) => ({ _id: new Types.ObjectId(), ...doc })),
    };
    const helperModel: any = {
      findOne: jest.fn(() =>
        makeQuery({
          user_id: { full_name: 'Helper', status: 'active', is_verified: true },
          verification_status: 'approved',
          status: 'online',
          rating: 5,
          completed_jobs: 50,
          cancellation_timestamps: [],
        }),
      ),
      find: jest.fn(() => makeQuery([])),
      updateOne: jest.fn(() => makeQuery({})),
    };

    const service: any = Object.create(JobsService.prototype);
    Object.assign(service, {
      jobModel,
      quoteModel: { updateMany: jest.fn(() => makeQuery({})) },
      contractModel,
      helperModel,
      userModel: { findById: jest.fn(() => makeQuery({ is_verified: true })) },
      serviceModel: { findById: jest.fn(() => makeQuery(null)) },
      routingService: { getRoute: jest.fn().mockRejectedValue(new Error('no route')) },
      gateway: { emitToUser: jest.fn(), emitToJob: jest.fn(), emitToAdmins: jest.fn() },
      notificationsService: {
        notifyQuoteAccepted: jest.fn().mockResolvedValue(undefined),
        create: jest.fn().mockResolvedValue(undefined),
      },
      chatService: {
        getOrCreateConversation: jest.fn().mockResolvedValue(undefined),
        addParticipantByJob: jest.fn().mockResolvedValue(undefined),
      },
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    jest.spyOn(service, 'isVerifiedHelper').mockResolvedValue(true);
    jest.spyOn(service, 'checkHelperScheduleConflict').mockResolvedValue(undefined);
    jest.spyOn(service, 'invalidateMatchingCache').mockResolvedValue(undefined);
    jest.spyOn(service, 'emitJobStatusChange').mockImplementation(() => undefined);
    jest.spyOn(service, 'emitTeamUpdate').mockImplementation(() => undefined);

    const calc1 = {
      labor_cost: 100_000,
      km_surcharge: 0,
      distance_km: 2,
      distance_estimated: false,
      total_price: 100_000,
      platform_fee: 15_000,
      helper_receives: 85_000,
      tier: 'standard',
      tier_multiplier: 1,
    };
    const calc2 = { ...calc1, labor_cost: 120_000, total_price: 120_000, platform_fee: 18_000, helper_receives: 102_000 };
    const calc3 = { ...calc1, labor_cost: 150_000, total_price: 150_000, platform_fee: 22_500, helper_receives: 127_500 };

    // Pick 1/3
    const r1 = await service.selectGroupHelper(jobState, h1, calc1, String(customerId), {}, 3);
    expect(r1.contract).toBeNull();
    expect(r1.job.total_price).toBe(100_000);

    // Pick 2/3 (intermediate) -> phải cộng dồn total_price = 220_000 và CHƯA tạo contract
    const r2 = await service.selectGroupHelper(jobState, h2, calc2, String(customerId), {}, 3);
    expect(r2.contract).toBeNull();
    expect(contractModel.create).not.toHaveBeenCalled();
    expect(r2.job.total_price).toBe(220_000);

    // Pick 3/3 (final) -> tổng cuối phải đúng 100k + 120k + 150k = 370k (không cộng trùng h2!)
    const r3 = await service.selectGroupHelper(jobState, h3, calc3, String(customerId), {}, 3);
    expect(r3.contract).not.toBeNull();
    expect(r3.job.total_price).toBe(370_000);
    expect(r3.contract.total_price).toBe(370_000);
  });
});
