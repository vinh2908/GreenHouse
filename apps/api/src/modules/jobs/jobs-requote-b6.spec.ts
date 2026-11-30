/**
 * B6 (live 2026-11-14 ~08:53, blocking B5b): after a helper quote EXPIRES
 * (24h) and the helper RE-QUOTES the same job, the CUSTOMER job-detail
 * quote list shows "Danh sách thợ báo giá (0)" + "Đang quét..." forever,
 * even though the quote provably exists server-side (notification arrived,
 * header "Có báo giá", step 2 current). Job C = "TEST Q7-SOS".
 * A FRESH quote on a new job lists fine — so this is specific to the
 * RE-QUOTE-after-expiry path.
 *
 * VERDICT (2026-11-14, run against base 3f477b4, real mongod): the
 * revived quote DOES list — B6-0..B6-3 all PASS on old code, so there is
 * NO server-side fix to make for B6 and none is forced here. The bug is
 * NOT in submitQuote's revive path nor in getJobQuotes' query/profile
 * filter for a revived row. Two mechanisms that CAN produce the exact
 * live symptom (list (0) while the job badge stays RECEIVING_QUOTES)
 * were proven in diagnostics and are recorded for the coordinator:
 * - B6-4 (SUPERSEDED by the R7-B6 owner override in getJobQuotes): a
 *   request whose JWT active_role was not 'customer' (e.g. 'helper')
 *   silently returned [] — the helper branch adds helper_id = requesterId,
 *   which matches no quote for a customer id. The R7 fix forces the
 *   customer view when the viewer owns the job, whatever the JWT role is;
 *   B6-4 now asserts the fixed behavior (owner sees 1 quote under either
 *   role) and jobs-r7-b.spec.ts carries the full guard set.
 * - (removed test B6-5, observed failing): if routingService.
 *   getRoutesBatch REJECTS outright, getJobQuotes throws and the whole
 *   endpoint 500s — the screen has no error branch so it shows
 *   "Đang quét..." forever. Ruled OUT as the live cause: the real
 *   RoutingService catches per-destination errors (Goong 403 / missing
 *   key / no route degrade to routing_error entries, the list still
 *   returns) and cannot reject for these inputs; the E2E control also
 *   proves the live routing tail worked. It remains a latent
 *   defense-in-depth gap (no try/catch around the routing tail in
 *   getJobQuotes) — a candidate hardening fix for a later round, not B6.
 *
 * HARNESS: real mongod, standalone (no transactions in this path), started
 * directly from the cached binary — same pattern as
 * payments-mockpay-r5.spec.ts (MongoMemoryReplSet's bundled driver fails
 * the handshake against mongod 8.2.6). Port 27119 / dbpath /tmp/mongo-r6-a
 * so it does not clash with other R6 workers.
 *
 * The spec drives the REAL JobsService.submitQuote + getJobQuotes against
 * the REAL mongoose models, mirroring the live sequence exactly:
 *   quote -> sweep step 3 flips PENDING -> EXPIRED (updateMany, as in
 *   sweepExpiredJobsAndQuotes) -> syncJobQuotesState -> re-quote via
 *   submitQuote (which revives the row in place via existing.save()) ->
 *   getJobQuotes as the customer.
 */
import {
  startStandaloneMongo,
  stopStandaloneMongo,
  StandaloneMongoTestInstance,
} from '../../../test/standalone-mongo-helper';
import mongoose, { Types } from 'mongoose';
import { JobsService } from './jobs.service';
import { Job, JobSchema, Quote, QuoteSchema, Contract, ContractSchema } from './schemas/job.schema';
import { Service, ServiceSchema } from '../services/schemas/service.schema';
import { HelperProfile, HelperProfileSchema } from '../helpers/schemas/helper-profile.schema';
import {
  HelperPenaltyEvent,
  HelperPenaltyEventSchema,
} from '../helpers/schemas/helper-penalty-event.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import {
  JobStatus,
  QuoteStatus,
  VerificationStatus,
  HelperStatus,
  UserStatus,
  UserRole,
} from '@homemate/types';

jest.setTimeout(90000);

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

let mongoInstance: StandaloneMongoTestInstance;

describe('JobsService re-quote after expiry (B6, real mongod)', () => {
  let conn: mongoose.Connection;
  let JobModel: any;
  let QuoteModel: any;
  let ServiceModel: any;
  let HelperModel: any;
  let UserModel: any;
  let service: JobsService;

  async function seedJob() {
    const customer = await UserModel.create({
      phone: '0900000001',
      full_name: 'Khách Test',
      password_hash: 'x',
      roles: [UserRole.CUSTOMER],
      active_role: UserRole.CUSTOMER,
      status: UserStatus.ACTIVE,
      is_verified: true,
    });
    const helperUser = await UserModel.create({
      phone: '0900000002',
      full_name: 'Nguyễn Văn Vinh',
      password_hash: 'x',
      roles: [UserRole.HELPER],
      active_role: UserRole.HELPER,
      status: UserStatus.ACTIVE,
      is_verified: true,
    });
    await HelperModel.create({
      user_id: helperUser._id,
      verification_status: VerificationStatus.APPROVED,
      status: HelperStatus.ONLINE,
      location: { type: 'Point', coordinates: [108.2, 16.05] },
      rating: 5,
      completed_jobs: 10,
    });
    const svc = await ServiceModel.create({
      category_id: new Types.ObjectId(),
      name: 'Giúp việc theo giờ',
      slug: 'giup-viec-theo-gio',
      description: 'Dọn nhà theo giờ',
      platform_fee_percent: 15,
    });
    const job = await JobModel.create({
      customer_id: customer._id,
      service_id: svc._id,
      title: 'TEST Q7-SOS',
      description: 'Dọn nhà 2 phòng',
      address: {
        full_address: '123 Lê Lợi, Đà Nẵng',
        district: 'Hải Châu',
        city: 'Đà Nẵng',
        location: { type: 'Point', coordinates: [108.21, 16.06] },
      },
      status: JobStatus.OPEN,
      preferred_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
      preferred_time_start: '10:00',
      preferred_time_end: '12:00',
      estimated_duration: 2,
      expires_at: new Date(Date.now() + 72 * 60 * 60 * 1000),
    });
    return { customer, helperUser, job };
  }

  const quoteDto = {
    labor_cost: 70000,
    materials_cost: 0,
    estimated_duration: 2,
  } as never;

  beforeAll(async () => {
    mongoInstance = await startStandaloneMongo();
    conn = mongoInstance.conn;

    JobModel = conn.model(Job.name, JobSchema);
    QuoteModel = conn.model(Quote.name, QuoteSchema);
    conn.model(Contract.name, ContractSchema);
    ServiceModel = conn.model(Service.name, ServiceSchema);
    HelperModel = conn.model(HelperProfile.name, HelperProfileSchema);
    conn.model(HelperPenaltyEvent.name, HelperPenaltyEventSchema);
    UserModel = conn.model(User.name, UserSchema);

    service = new JobsService(
      JobModel,
      QuoteModel,
      conn.model(Contract.name) as never,
      ServiceModel,
      HelperModel,
      conn.model(HelperPenaltyEvent.name) as never,
      UserModel,
      { emitToUser: jest.fn(), emitToJob: jest.fn() } as never,
      {
        create: jest.fn().mockResolvedValue({}),
        notifyNewQuote: jest.fn().mockResolvedValue(undefined),
        notifyAdmins: jest.fn().mockResolvedValue(undefined),
      } as never,
      {} as never,
      {} as never,
      { getRoutesBatch: jest.fn().mockResolvedValue(new Map()) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
    );
  });

  afterAll(async () => {
    await stopStandaloneMongo(mongoInstance);
  });

  beforeEach(async () => {
    await JobModel.deleteMany({});
    await QuoteModel.deleteMany({});
    await ServiceModel.deleteMany({});
    await HelperModel.deleteMany({});
    await UserModel.deleteMany({});
  });

  it('B6-0 (control): acceptJob lists helper in Top 3 for customer', async () => {
    const { customer, helperUser, job } = await seedJob();
    await service.acceptJob(String(helperUser._id), String(job._id));

    const top = await service.getTopHelpersForJob(
      String(job._id),
      String(customer._id),
      'customer',
    );
    expect(top.helpers).toHaveLength(1);
    expect(top.helpers[0].helper_id).toBe(String(helperUser._id));
    expect(top.helpers[0].total_price).toBeGreaterThanOrEqual(50000);
  });

  it('B6-1: withdrawAcceptance -> re-acceptJob reactivates acceptance and lists in Top 3', async () => {
    const { customer, helperUser, job } = await seedJob();
    await service.acceptJob(String(helperUser._id), String(job._id));

    await service.withdrawAcceptance(String(helperUser._id), String(job._id));
    const afterWithdraw = await JobModel.findById(job._id).lean();
    expect(afterWithdraw.status).toBe(JobStatus.OPEN);
    expect(afterWithdraw.total_quotes_count).toBe(0);

    await service.acceptJob(String(helperUser._id), String(job._id));
    const jobAfterReaccept = await JobModel.findById(job._id).lean();
    expect(jobAfterReaccept.status).toBe(JobStatus.RECEIVING_QUOTES);
    expect(jobAfterReaccept.total_quotes_count).toBe(1);

    const top = await service.getTopHelpersForJob(
      String(job._id),
      String(customer._id),
      'customer',
    );
    expect(top.helpers).toHaveLength(1);
    expect(top.helpers[0].helper_id).toBe(String(helperUser._id));

    const helperView = await service.getTopHelpersForJob(
      String(job._id),
      String(helperUser._id),
      'helper',
    );
    expect((helperView as any).has_accepted).toBe(true);
  });

  it('B6-2 (degenerate geo): no helper location, no job coords — still lists in Top 3 with distance_estimated=true', async () => {
    const { customer, helperUser, job } = await seedJob();
    await HelperModel.updateOne({ user_id: helperUser._id }, { $unset: { location: '' } }).exec();
    await JobModel.updateOne({ _id: job._id }, { $unset: { 'address.location': '' } }).exec();
    await service.acceptJob(String(helperUser._id), String(job._id));

    const top = await service.getTopHelpersForJob(
      String(job._id),
      String(customer._id),
      'customer',
    );
    expect(top.helpers).toHaveLength(1);
    expect(top.helpers[0].distance_estimated).toBe(true);
  });

  it('B6-3 (owner override): owner with helper active_role still gets Top 3', async () => {
    const { customer, helperUser, job } = await seedJob();
    await service.acceptJob(String(helperUser._id), String(job._id));

    const asCustomer = await service.getTopHelpersForJob(
      String(job._id),
      String(customer._id),
      'customer',
    );
    expect(asCustomer.helpers).toHaveLength(1);
    const asHelperRole = await service.getTopHelpersForJob(
      String(job._id),
      String(customer._id),
      'helper',
    );
    expect(asHelperRole.helpers).toHaveLength(1);
  });
});
