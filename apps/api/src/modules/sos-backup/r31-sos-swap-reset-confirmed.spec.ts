import * as fs from 'node:fs';
import * as path from 'node:path';
import { Types } from 'mongoose';
import { HelperStatus, JobStatus, VerificationStatus } from '@homemate/types';
import { SosBackupService } from './sos-backup.service';
import { SosBackupReason, SosBackupStatus } from './schemas/sos-backup.schema';
import { JobsService } from '../jobs/jobs.service';

/**
 * R31: After SOS helper swap, the replacement helper MUST always tap
 * "Bắt đầu di chuyển" — even if the original helper had already started moving
 * (HELPER_ON_THE_WAY). Swap resets HELPER_ON_THE_WAY -> CONFIRMED atomically
 * with helper_id swap and live_helper_location removal.
 */
describe('R31 — SOS swap resets HELPER_ON_THE_WAY to CONFIRMED', () => {
  function buildHarness(initialStatus: JobStatus) {
    const customerId = new Types.ObjectId();
    const helperAId = new Types.ObjectId();
    const helperBId = new Types.ObjectId();
    const serviceId = new Types.ObjectId();
    const jobId = new Types.ObjectId();
    const sosId = new Types.ObjectId();

    const jobState: any = {
      _id: jobId,
      customer_id: customerId,
      helper_id: helperAId,
      service_id: serviceId,
      title: 'R31 SOS Swap Job',
      status: initialStatus,
      total_price: 406000,
      live_helper_location:
        initialStatus === JobStatus.HELPER_ON_THE_WAY
          ? {
              lat: 16.0716,
              lng: 108.2216,
              accuracy: 20,
              recorded_at: Date.now() - 2000,
              helper_id: String(helperAId),
            }
          : undefined,
      events: [],
      save: jest.fn(async function save(this: any) {
        return this;
      }),
    };

    const contractState: any = {
      _id: new Types.ObjectId(),
      job_id: jobId,
      customer_id: customerId,
      helper_id: helperAId,
      status: 'active',
      labor_cost: 400000,
      total_price: 406000,
      platform_fee: 60900,
      helper_receives: 345100,
    };

    const sosDoc: any = {
      _id: sosId,
      job_id: jobId,
      customer_id: customerId,
      original_helper_id: helperAId,
      service_id: serviceId,
      job_title: jobState.title,
      reason: SosBackupReason.VEHICLE_BREAKDOWN,
      status: SosBackupStatus.PENDING,
      candidates: [{ helper_id: helperBId, state: 'invited', wave: 1 }],
      expires_at: new Date(Date.now() + 600_000),
    };

    const sosModel: any = {
      findById: jest.fn(() => ({ exec: async () => sosDoc })),
      findOneAndUpdate: jest.fn((_filter: any, update: any) => ({
        exec: async () => {
          const merged = { ...sosDoc, ...(update?.$set ?? {}) };
          return { ...merged, toObject: () => ({ ...merged }) };
        },
      })),
      updateOne: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
    };

    const jobModel: any = {
      findById: jest.fn(() => ({
        select: jest.fn(() => ({
          lean: jest.fn(() => ({
            exec: async () => ({ _id: jobId, status: jobState.status, title: jobState.title }),
          })),
        })),
        exec: async () => jobState,
      })),
      exists: jest.fn(() => ({ exec: async () => false })),
      countDocuments: jest.fn(() => ({ exec: async () => 0 })),
      findOneAndUpdate: jest.fn((filter: any, update: any) => ({
        exec: async () => {
          if (String(filter.helper_id) !== String(jobState.helper_id)) return null;
          Object.assign(jobState, update?.$set ?? {});
          if (update?.$unset && 'live_helper_location' in update.$unset) {
            delete jobState.live_helper_location;
          }
          if (update?.$push?.events) {
            jobState.events.push(update.$push.events);
          }
          jobState.sos_backup_count = (jobState.sos_backup_count ?? 0) + (update?.$inc?.sos_backup_count ?? 0);
          return { ...jobState };
        },
      })),
    };

    const contractModel: any = {
      updateOne: jest.fn((_filter: any, update: any) => ({
        exec: async () => {
          Object.assign(contractState, update?.$set ?? {});
          return { modifiedCount: 1 };
        },
      })),
    };

    const helperBProfile = {
      _id: new Types.ObjectId(),
      user_id: helperBId,
      status: HelperStatus.ONLINE,
      verification_status: VerificationStatus.APPROVED,
    };

    const helperModel: any = {
      findOne: jest.fn(() => ({
        select: jest.fn(() => ({ lean: jest.fn(() => ({ exec: async () => helperBProfile })) })),
        exec: async () => helperBProfile,
      })),
      updateOne: jest.fn(() => ({ exec: async () => ({ modifiedCount: 1 }) })),
    };

    const userModel: any = {
      findById: jest.fn(() => ({
        select: jest.fn(() => ({ lean: jest.fn(() => ({ exec: async () => ({ full_name: 'Lê Hồng Minh' }) })) })),
      })),
    };

    const gateway: any = { emitToUser: jest.fn(), emitToJob: jest.fn() };
    const chatService: any = { addParticipantByJob: jest.fn(async () => undefined) };
    const notificationsService: any = { create: jest.fn(async () => ({})) };
    const dummy = {} as never;

    const sosService = new SosBackupService(
      sosModel,
      jobModel,
      contractModel,
      helperModel,
      dummy,
      userModel,
      gateway,
      chatService,
      notificationsService,
      dummy,
      dummy,
      dummy,
      dummy,
    );

    const jobsService = new JobsService(
      jobModel,
      dummy,
      dummy,
      dummy,
      helperModel,
      dummy,
      userModel,
      gateway,
      notificationsService,
      chatService,
      dummy,
      dummy,
      dummy,
      dummy,
      dummy,
      dummy,
    );

    return {
      customerId,
      helperAId,
      helperBId,
      jobId,
      sosId,
      jobState,
      contractState,
      jobModel,
      gateway,
      sosService,
      jobsService,
    };
  }

  it('swap from HELPER_ON_THE_WAY resets status to CONFIRMED, swaps helper_id, clears live_helper_location, preserves price/contract', async () => {
    const h = buildHarness(JobStatus.HELPER_ON_THE_WAY);

    const res: any = await h.sosService.acceptSos(h.helperBId.toString(), h.sosId.toString());

    expect(res.job.status).toBe(JobStatus.CONFIRMED);
    expect(h.jobState.status).toBe(JobStatus.CONFIRMED);
    expect(String(h.jobState.helper_id)).toBe(h.helperBId.toString());
    expect(h.jobState.live_helper_location).toBeUndefined();

    // Atomic single update set status=CONFIRMED alongside helper_id
    const updateArg = h.jobModel.findOneAndUpdate.mock.calls[0][1];
    expect(updateArg.$set.status).toBe(JobStatus.CONFIRMED);
    expect(updateArg.$unset).toEqual({ live_helper_location: '' });
    expect(h.jobState.events[h.jobState.events.length - 1].status).toBe(JobStatus.CONFIRMED);

    // Contract financials untouched
    expect(String(h.contractState.helper_id)).toBe(h.helperBId.toString());
    expect(h.contractState.total_price).toBe(406000);
    expect(h.contractState.labor_cost).toBe(400000);
    expect(h.contractState.helper_receives).toBe(345100);

    // Socket emits both replacement & CONFIRMED status update
    expect(h.gateway.emitToJob).toHaveBeenCalledWith(
      h.jobId.toString(),
      'sos:backup_helper_replaced',
      expect.objectContaining({ new_helper_id: h.helperBId.toString() }),
    );
    expect(h.gateway.emitToUser).toHaveBeenCalledWith(
      h.customerId.toString(),
      'job:status_changed',
      expect.objectContaining({ job_id: h.jobId.toString(), status: JobStatus.CONFIRMED }),
    );
  });

  it('swap from CONFIRMED keeps status CONFIRMED and clears live_helper_location', async () => {
    const h = buildHarness(JobStatus.CONFIRMED);

    const res: any = await h.sosService.acceptSos(h.helperBId.toString(), h.sosId.toString());

    expect(res.job.status).toBe(JobStatus.CONFIRMED);
    expect(h.jobState.status).toBe(JobStatus.CONFIRMED);
    expect(String(h.jobState.helper_id)).toBe(h.helperBId.toString());
    expect(h.jobState.live_helper_location).toBeUndefined();
    expect(h.contractState.total_price).toBe(406000);
  });

  it('replacement helper can press "Bắt đầu di chuyển" after swap (CONFIRMED -> HELPER_ON_THE_WAY)', async () => {
    const h = buildHarness(JobStatus.HELPER_ON_THE_WAY);

    await h.sosService.acceptSos(h.helperBId.toString(), h.sosId.toString());
    expect(h.jobState.status).toBe(JobStatus.CONFIRMED);

    // Stub setHelperBusy helper model lookup for JobsService.helperOnTheWay
    jest.spyOn(h.jobsService, 'setHelperBusy').mockResolvedValue(undefined as never);
    jest.spyOn(h.jobsService as any, 'emitJobStatusChange').mockImplementation(() => undefined);

    const moved = await h.jobsService.helperOnTheWay(h.helperBId.toString(), h.jobId.toString());
    expect(moved.status).toBe(JobStatus.HELPER_ON_THE_WAY);
    expect(h.jobState.status).toBe(JobStatus.HELPER_ON_THE_WAY);
  });

  it('useLiveGps and useBackgroundGps never auto-emit GPS for CONFIRMED jobs (only helper_on_the_way)', () => {
    const mobileHooksDir = path.resolve(__dirname, '../../../../mobile/hooks');
    const liveGpsSrc = fs.readFileSync(path.join(mobileHooksDir, 'use-live-gps.ts'), 'utf8');
    const bgGpsSrc = fs.readFileSync(path.join(mobileHooksDir, 'use-background-gps.ts'), 'utf8');

    expect(liveGpsSrc).toContain("params: { status: 'helper_on_the_way' }");
    expect(liveGpsSrc).not.toMatch(/status:\s*['"][^'"]*confirmed[^'"]*['"]/);
    expect(bgGpsSrc).toContain("params: { status: 'helper_on_the_way' }");
    expect(bgGpsSrc).not.toMatch(/status:\s*['"][^'"]*confirmed[^'"]*['"]/);
  });
});
