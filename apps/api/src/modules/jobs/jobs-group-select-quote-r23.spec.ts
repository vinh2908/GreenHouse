import { Types } from 'mongoose';
import { JobStatus, QuoteStatus } from '@homemate/types';
import { JobsService } from './jobs.service';

describe('JobsService — R23 Mục 4 (đơn nhóm chọn đủ số thợ)', () => {
  const makeQuery = (resolved: any) => ({
    populate: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(resolved),
  });

  function setupService() {
    const jobModel: any = {
      findById: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(() => makeQuery({})),
    };
    const quoteModel: any = {
      findById: jest.fn(),
      findOneAndUpdate: jest.fn(),
      find: jest.fn(),
      updateMany: jest.fn(() => makeQuery({})),
      updateOne: jest.fn(() => makeQuery({})),
    };
    const contractModel: any = {
      create: jest.fn(),
    };
    const helperModel: any = {
      findOne: jest.fn(),
      updateOne: jest.fn(() => makeQuery({})),
    };
    const userModel: any = {
      findById: jest.fn(() => makeQuery({ is_verified: true })),
    };
    const gateway: any = {
      emitToUser: jest.fn(),
      emitToJob: jest.fn(),
      emitToAdmins: jest.fn(),
    };
    const notificationsService: any = {
      notifyQuoteAccepted: jest.fn().mockResolvedValue(undefined),
      notifyQuoteRejected: jest.fn().mockResolvedValue(undefined),
      create: jest.fn().mockResolvedValue(undefined),
    };
    const chatService: any = {
      getOrCreateConversation: jest.fn().mockResolvedValue(undefined),
      addParticipantByJob: jest.fn().mockResolvedValue(undefined),
    };
    const paymentsService: any = {
      runMoneyTransaction: jest.fn(async (fn: any) => fn(undefined)),
      creditHelper: jest.fn().mockResolvedValue(undefined),
    };

    const service: any = Object.create(JobsService.prototype);
    Object.assign(service, {
      jobModel,
      quoteModel,
      contractModel,
      helperModel,
      userModel,
      gateway,
      notificationsService,
      chatService,
      paymentsService,
      logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    });
    jest.spyOn(service, 'isVerifiedHelper').mockResolvedValue(true);
    jest.spyOn(service, 'checkHelperScheduleConflict').mockResolvedValue(undefined);
    jest.spyOn(service, 'invalidateMatchingCache').mockResolvedValue(undefined);
    jest.spyOn(service, 'emitJobStatusChange').mockImplementation(() => undefined);

    return {
      service,
      jobModel,
      quoteModel,
      contractModel,
      helperModel,
      gateway,
      notificationsService,
      paymentsService,
    };
  }

  it('đơn nhóm helpers_needed=2: chọn thợ 1/2 giữ RECEIVING_QUOTES, chưa tạo contract; chọn 2/2 chốt CONFIRMED + 1 contract cộng tổng', async () => {
    const { service, jobModel, contractModel, helperModel, notificationsService, gateway } =
      setupService();
    const customerId = new Types.ObjectId();
    const h1 = new Types.ObjectId();
    const h2 = new Types.ObjectId();
    const h3 = new Types.ObjectId();
    const jobId = new Types.ObjectId();

    const makeProfile = (uid: Types.ObjectId, name: string, rating: number) => ({
      user_id: { _id: uid, full_name: name, status: 'active', is_verified: true },
      verification_status: 'approved',
      status: 'online',
      rating,
      completed_jobs: 10,
      years_experience: 2,
      service_ids: [],
      cancellation_timestamps: [],
    });

    const jobPick1: any = {
      _id: jobId,
      customer_id: customerId,
      title: 'Dọn kho nhóm 2 người',
      status: JobStatus.RECEIVING_QUOTES,
      helpers_needed: 2,
      helper_id: null,
      target_price: 100000,
      team: [],
      acceptances: [
        { helper_id: h1, status: 'active', accepted_at: new Date() },
        { helper_id: h2, status: 'active', accepted_at: new Date() },
        { helper_id: h3, status: 'active', accepted_at: new Date() },
      ],
      events: [],
      save: jest.fn().mockResolvedValue(undefined),
    };

    const makeFindQuery = (res: any) => ({
      populate: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(res),
    });

    service.serviceModel = { findById: jest.fn(() => makeFindQuery(null)) };
    service.routingService = { getRoutesBatch: jest.fn().mockResolvedValue(new Map()) };

    // Pick 1/2 (h1)
    jobModel.findById.mockReturnValue(makeFindQuery(jobPick1));
    helperModel.findOne.mockReturnValue(
      makeFindQuery({
        user_id: { full_name: 'H1', status: 'active', is_verified: true },
        verification_status: 'approved',
        status: 'online',
      }),
    );
    helperModel.find = jest.fn(() =>
      makeFindQuery([
        makeProfile(h1, 'H1', 5),
        makeProfile(h2, 'H2', 3.5),
        makeProfile(h3, 'H3', 2),
      ]),
    );
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(makeFindQuery({ ...jobPick1 }))
      .mockReturnValueOnce(
        makeFindQuery({
          ...jobPick1,
          helper_id: h1,
          status: JobStatus.RECEIVING_QUOTES,
          events: [],
          save: jest.fn().mockResolvedValue(undefined),
        }),
      );

    const res1 = await service.selectHelperFromTop3(String(customerId), String(jobId), {
      helper_id: String(h1),
    });
    expect(res1.job.status).toBe(JobStatus.RECEIVING_QUOTES);
    expect(res1.contract).toBeNull();
    expect(contractModel.create).not.toHaveBeenCalled();

    // Pick 2/2 (h2)
    const jobPick2: any = {
      ...jobPick1,
      helper_id: h1,
      labor_cost: 100000,
      km_surcharge: 0,
      total_price: 100000,
      platform_fee: 15000,
      helper_receives: 85000,
      acceptances: [
        { helper_id: h1, status: 'selected', accepted_at: new Date() },
        { helper_id: h2, status: 'active', accepted_at: new Date() },
        { helper_id: h3, status: 'active', accepted_at: new Date() },
      ],
    };
    const updatedJob2: any = {
      ...jobPick2,
      status: JobStatus.CONFIRMED,
      team: [
        {
          helper_id: h2,
          role: 'member',
          status: 'accepted',
          split_percent: 0,
          fixed_payout: 85000,
          labor_cost: 100000,
          km_surcharge: 0,
          platform_fee: 15000,
          total_price: 100000,
        },
      ],
      events: [],
      save: jest.fn().mockResolvedValue(undefined),
    };
    const afterExpire: any = {
      ...updatedJob2,
      acceptances: [
        { helper_id: h1, status: 'selected' },
        { helper_id: h2, status: 'selected' },
        { helper_id: h3, status: 'active' },
      ],
      save: jest.fn().mockResolvedValue(undefined),
    };

    jobModel.findById
      .mockReturnValueOnce(makeFindQuery(jobPick2))
      .mockReturnValueOnce(makeFindQuery(afterExpire));
    helperModel.findOne.mockReturnValue(
      makeFindQuery({
        user_id: { full_name: 'H2', status: 'active', is_verified: true },
        verification_status: 'approved',
        status: 'online',
      }),
    );
    helperModel.find = jest.fn(() =>
      makeFindQuery([makeProfile(h2, 'H2', 3.5), makeProfile(h3, 'H3', 2)]),
    );
    jobModel.findOneAndUpdate
      .mockReturnValueOnce(makeFindQuery({ ...jobPick2 }))
      .mockReturnValueOnce(makeFindQuery(updatedJob2));
    contractModel.create.mockImplementation(async (doc: any) => ({
      _id: new Types.ObjectId(),
      ...doc,
    }));

    const res2 = await service.selectHelperFromTop3(String(customerId), String(jobId), {
      helper_id: String(h2),
    });

    expect(res2.job.status).toBe(JobStatus.CONFIRMED);
    expect(contractModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        labor_cost: 200000,
        total_price: 200000,
        platform_fee: 30000,
        helper_receives: 170000,
      }),
    );
    expect(notificationsService.notifyQuoteAccepted).toHaveBeenCalled();
    expect(gateway.emitToUser).toHaveBeenCalled();
  });

  it('creditJobPayout giải ngân đúng fixed_payout cho từng thợ báo giá + giữ nguyên split_percent cho thợ do lead mời', async () => {
    const { service, paymentsService } = setupService();
    const leadId = new Types.ObjectId();
    const mQuoteId = new Types.ObjectId();
    const mSplitId = new Types.ObjectId();
    const job: any = {
      _id: new Types.ObjectId(),
      helper_id: leadId,
      team: [
        {
          helper_id: mQuoteId,
          role: 'member',
          status: 'accepted',
          fixed_payout: 170000,
          split_percent: 67,
        },
        { helper_id: mSplitId, role: 'member', status: 'accepted', split_percent: 20 },
      ],
    };

    // Total = 270,000: mQuote gets exact 170,000; pool for lead+split = 100,000 -> mSplit gets 20,000; lead gets 80,000
    await service.creditJobPayout(job, 270000);

    expect(paymentsService.creditHelper).toHaveBeenCalledWith(
      String(mQuoteId),
      String(job._id),
      170000,
      undefined,
    );
    expect(paymentsService.creditHelper).toHaveBeenCalledWith(
      String(mSplitId),
      String(job._id),
      20000,
      undefined,
    );
    expect(paymentsService.creditHelper).toHaveBeenCalledWith(
      String(leadId),
      String(job._id),
      80000,
      undefined,
    );
  });
});
