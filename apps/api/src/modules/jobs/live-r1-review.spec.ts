import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { JobsService } from './jobs.service';
import { Job, Quote, Contract } from './schemas/job.schema';
import { Service } from '../services/schemas/service.schema';
import { HelperProfile } from '../helpers/schemas/helper-profile.schema';
import { HelperPenaltyEvent } from '../helpers/schemas/helper-penalty-event.schema';
import { User } from '../users/schemas/user.schema';
import { AppGateway } from '../chat/app.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { ChatService } from '../chat/chat.service';
import { PaymentsService } from '../payments/payments.service';
import { RoutingService } from './routing.service';
import { FavoritesService } from '../favorites/favorites.service';
import { VouchersService } from '../vouchers/vouchers.service';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { DisputesService } from './disputes.service';
import { JobStatus, QuoteStatus, VerificationStatus } from '@homemate/types';
import { Types } from 'mongoose';

/**
 * Live review R1 — vòng soát logic quote / trạng thái đơn / hoàn tác bỏ qua.
 * Mỗi test FAIL trên code cũ và PASS sau fix (xem chú thích từng test).
 */
describe('JobsService live review R1 (quote lifecycle)', () => {
  let service: JobsService;
  let jobModel: any;
  let quoteModel: any;
  let helperModel: any;
  let contractModel: any;
  let quoteFindExec: jest.Mock;

  function mockJob(status: JobStatus, overrides: Record<string, unknown> = {}) {
    const job: any = {
      _id: new Types.ObjectId(),
      customer_id: new Types.ObjectId(),
      status,
      title: 'Dọn nhà',
      preferred_date: new Date(Date.now() + 86400000),
      preferred_time_start: '09:00',
      preferred_time_end: '11:00',
      estimated_duration: 2,
      expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
      events: [],
      ...overrides,
    };
    jobModel.findById.mockReturnValue({ exec: jest.fn().mockResolvedValue(job) });
    return job;
  }

  beforeEach(async () => {
    quoteFindExec = jest.fn().mockResolvedValue([]);
    jobModel = {
      findById: jest.fn(),
      find: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
      findByIdAndUpdate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      findOneAndUpdate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(0) }),
    };
    quoteModel = {
      findOne: jest.fn(),
      findById: jest.fn(),
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({ exec: quoteFindExec }),
        }),
      }),
      create: jest.fn(),
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      updateMany: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      findOneAndUpdate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
      countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(0) }),
    };
    helperModel = {
      findOne: jest.fn().mockReturnValue({
        populate: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            verification_status: VerificationStatus.APPROVED,
            status: 'online',
            user_id: { full_name: 'Thợ Giỏi', is_verified: true, status: 'active' },
          }),
        }),
      }),
      exists: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'x' }) }),
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
    };
    contractModel = {
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
      create: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JobsService,
        { provide: getModelToken(Job.name), useValue: jobModel },
        { provide: getModelToken(Quote.name), useValue: quoteModel },
        { provide: getModelToken(Contract.name), useValue: contractModel },
        {
          provide: getModelToken(Service.name),
          useValue: {
            findById: jest.fn().mockReturnValue({
              select: jest.fn().mockReturnValue({
                lean: jest.fn().mockReturnValue({
                  exec: jest.fn().mockResolvedValue({ platform_fee_percent: 15 }),
                }),
              }),
            }),
          },
        },
        { provide: getModelToken(HelperProfile.name), useValue: helperModel },
        { provide: getModelToken(HelperPenaltyEvent.name), useValue: {} },
        {
          provide: getModelToken(User.name),
          useValue: {
            findById: jest.fn().mockReturnValue({
              select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
            }),
          },
        },
        {
          provide: AppGateway,
          useValue: { emitToJob: jest.fn(), emitToUser: jest.fn(), emitToAdmins: jest.fn() },
        },
        {
          provide: NotificationsService,
          useValue: {
            create: jest.fn().mockResolvedValue({}),
            notifyNewQuote: jest.fn().mockResolvedValue({}),
            notifyAdmins: jest.fn().mockResolvedValue({}),
            notifyQuoteRejected: jest.fn().mockResolvedValue({}),
          },
        },
        { provide: ChatService, useValue: {} },
        { provide: PaymentsService, useValue: {} },
        { provide: RoutingService, useValue: {} },
        { provide: FavoritesService, useValue: {} },
        { provide: VouchersService, useValue: {} },
        { provide: LoyaltyService, useValue: {} },
        { provide: DisputesService, useValue: {} },
      ],
    }).compile();

    service = module.get<JobsService>(JobsService);
    jest.spyOn(service, 'checkHelperScheduleConflict').mockResolvedValue(undefined as any);
  });

  describe('F1-F5: R24+R25 Deprecated Quote Methods + Unreject + Expiry Sync', () => {
    it('F1-F3: submitQuote / selectQuote / rejectQuote đều trả về 410 Gone', async () => {
      await expect(service.submitQuote()).rejects.toMatchObject({ status: 410 });
      await expect(service.selectQuote()).rejects.toMatchObject({ status: 410 });
      await expect(service.rejectQuote()).rejects.toMatchObject({ status: 410 });
    });

    it('F2b: withdrawAcceptance đồng bộ đơn về OPEN + total_quotes_count 0', async () => {
      const helperId = new Types.ObjectId();
      const job = mockJob(JobStatus.RECEIVING_QUOTES, { customer_id: new Types.ObjectId() });
      jobModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ ...job, acceptances: [] }),
      });
      jobModel.findById.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({ ...job, acceptances: [] }),
      });

      const res = await service.withdrawAcceptance(String(helperId), String(job._id));
      expect(res.success).toBe(true);
      expect(jobModel.findOneAndUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          status: expect.objectContaining({
            $in: expect.arrayContaining([JobStatus.OPEN, JobStatus.RECEIVING_QUOTES]),
          }),
        }),
        expect.objectContaining({
          $set: expect.objectContaining({ total_quotes_count: 0, status: JobStatus.OPEN }),
        }),
      );
    });
  });

  describe('F4: unrejectJob — chỉ hoàn tác trên đơn đang mở', () => {
    it('đơn đã CONFIRMED → chặn, không chạm rejected_helper_ids', async () => {
      const helperId = new Types.ObjectId().toString();
      const jobId = new Types.ObjectId().toString();
      mockJob(JobStatus.CONFIRMED);

      await expect(service.unrejectJob(helperId, jobId)).rejects.toThrow(
        'Chỉ có thể hoàn tác bỏ qua đơn hàng đang mở',
      );
      expect(jobModel.findByIdAndUpdate).not.toHaveBeenCalled();
    });

    it('đơn OPEN → hoàn tác, gỡ helper khỏi rejected_helper_ids', async () => {
      const helperId = new Types.ObjectId().toString();
      const jobId = new Types.ObjectId().toString();
      mockJob(JobStatus.OPEN);

      const res = await service.unrejectJob(helperId, jobId);
      expect(res.success).toBe(true);
      expect(jobModel.findByIdAndUpdate).toHaveBeenCalled();
    });
  });

  describe('F5: sweepExpiredJobsAndQuotes — hết hạn đơn 72h, không còn quét quote 24h', () => {
    it('hết hạn đơn quá 72h → set status EXPIRED và count 0', async () => {
      const jobId = new Types.ObjectId();
      const expiredJob = mockJob(JobStatus.RECEIVING_QUOTES, {
        _id: jobId,
        acceptances: [{ helper_id: new Types.ObjectId(), status: 'active' }],
      });
      jobModel.find.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue([expiredJob]) });
      jobModel.find.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue([]) });
      jobModel.find.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue([]) });

      await service.sweepExpiredJobsAndQuotes();

      expect(expiredJob.status).toBe(JobStatus.EXPIRED);
      expect(expiredJob.total_quotes_count).toBe(0);
    });
  });
});
