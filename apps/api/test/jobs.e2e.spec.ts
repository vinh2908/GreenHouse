import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Types } from 'mongoose';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { HelperStatus, VerificationStatus, PaymentStatus } from '@homemate/types';
import { AuthModule } from '../src/modules/auth/auth.module';
import { UsersModule } from '../src/modules/users/users.module';
import { ServicesModule } from '../src/modules/services/services.module';
import { JobsModule } from '../src/modules/jobs/jobs.module';
import { NotificationsModule } from '../src/modules/notifications/notifications.module';
import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { ServicesService } from '../src/modules/services/services.service';
import { HelperProfile } from '../src/modules/helpers/schemas/helper-profile.schema';
import appConfig from '../src/config/app.config';
import jwtConfig from '../src/config/jwt.config';

import * as fs from 'fs';
import * as path from 'path';

const request = require('supertest');

describe('Jobs E2E (Phase 5)', () => {
  let app: INestApplication;
  let mongod: MongoMemoryServer;
  let customerToken: string;
  let helperToken: string;
  let helperId: string;
  let serviceId: string;
  let jobId: string;
  let quoteId: string;

  beforeAll(async () => {
    const dbPath = path.join('D:\\tmp', 'mongo_jobs_' + Date.now());
    fs.mkdirSync(dbPath, { recursive: true });
    mongod = await MongoMemoryServer.create({
      instance: {
        dbPath,
        args: ['--wiredTigerCacheSizeGB', '0.25'],
      },
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [appConfig, jwtConfig], ignoreEnvFile: true }),
        MongooseModule.forRoot(mongod.getUri()),
        ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),
        AuthModule,
        UsersModule,
        ServicesModule,
        JobsModule,
        NotificationsModule,
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.init();

    // Seed services
    await app.get(ServicesService).seedDefaultServices();
    const svcRes = await request(app.getHttpServer()).get('/api/v1/services');
    serviceId = svcRes.body.data[0]._id;

    // Register customer
    let res = await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      phone: '0911111111',
      email: 'customer.a@example.com',
      full_name: 'Customer A',
      password: 'Password123!',
    });
    customerToken = res.body.data.access_token;

    // Register helper
    res = await request(app.getHttpServer()).post('/api/v1/auth/register').send({
      phone: '0922222222',
      email: 'helper.a@example.com',
      full_name: 'Helper A',
      password: 'Password123!',
    });
    helperToken = res.body.data.access_token;
    helperId = res.body.data.user._id;

    await app.get(getModelToken(HelperProfile.name)).create({
      user_id: new Types.ObjectId(helperId),
      service_ids: [new Types.ObjectId(serviceId)],
      location: { type: 'Point', coordinates: [106.701, 10.731] },
      status: HelperStatus.ONLINE,
      verification_status: VerificationStatus.APPROVED,
    });

    await app.get(getModelToken(HelperProfile.name)).syncIndexes();

    // K12(c): Seed user đã xác minh email để qua gate xác minh tài khoản
    await app.get(getModelToken('User')).updateMany({}, { $set: { is_verified: true } });
  });

  afterAll(async () => {
    await app.close();
    await mongod.stop();
  });

  // ── 1. Create Job ──────────────────────────────────────────────────────────

  describe('POST /jobs', () => {
    it('should create job and set status to OPEN', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          service_id: serviceId,
          title: 'Cần người dọn căn hộ 2PN',
          description: 'Dọn sạch toàn bộ căn hộ 2 phòng ngủ, bao gồm cả bếp và phòng tắm.',
          address: {
            full_address: '123 Nguyễn Văn Linh, Quận 7, TP.HCM',
            district: 'Quận 7',
            city: 'TP. Hồ Chí Minh',
            location: { type: 'Point', coordinates: [106.7, 10.73] },
          },
          preferred_date: new Date(Date.now() + 86400000).toISOString(),
          preferred_time_start: '08:00',
          preferred_time_end: '10:00',
          is_flexible_time: true,
        })
        .expect(201);

      expect(res.body.data.status).toBe('open');
      expect(res.body.data.title).toBe('Cần người dọn căn hộ 2PN');
      expect(res.body.data.expires_at).toBeDefined();
      jobId = res.body.data._id;
    });

    it('should notify nearby online and verified helpers for the matching service', async () => {
      let notifications: any[] = [];
      for (let i = 0; i < 20; i++) {
        const res = await request(app.getHttpServer())
          .get('/api/v1/notifications')
          .set('Authorization', `Bearer ${helperToken}`)
          .expect(200);
        notifications = res.body.data;
        if (notifications.length > 0) break;
        await new Promise(r => setTimeout(r, 100));
      }

      expect(notifications).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'new_job_nearby',
            title: 'Có đơn mới gần bạn',
            data: expect.objectContaining({ job_id: jobId, is_sos: false }),
          }),
        ]),
      );
    });

    it('should reject without token', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/jobs')
        .send({ service_id: serviceId, title: 'Test', description: 'Test' })
        .expect(401);
    });

    it('should reject missing required fields', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ service_id: serviceId })
        .expect(400);
    });
  });

  // ── 2. Get available jobs (helper feed) ────────────────────────────────────

  describe('GET /jobs/available', () => {
    it('should return the created job', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/jobs/available')
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(200);
      expect(res.body.data.jobs.length).toBeGreaterThan(0);
      expect(res.body.data.jobs[0]._id).toBe(jobId);
    });
  });

  // ── 3. Get job detail ──────────────────────────────────────────────────────

  describe('GET /jobs/:jobId', () => {
    it('should return job detail', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/jobs/${jobId}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(200);
      expect(res.body.data._id).toBe(jobId);
      expect(res.body.data.status).toBe('open');
    });
  });

  // ── 4. Deprecated quotes return 410 Gone + Helper direct accept ────────────

  describe('POST /jobs/:jobId/accept & 410 Gone legacy quote routes', () => {
    it('legacy quote endpoints return 410 Gone cleanly', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/quotes`)
        .set('Authorization', `Bearer ${helperToken}`)
        .send({})
        .expect(410);
      await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/select-quote`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({})
        .expect(410);
      await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/quotes/withdraw`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(410);
    });

    it('should accept job directly and update job status to receiving_quotes', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/accept`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.accepted).toBe(true);
      expect(res.body.data.active_acceptances_count).toBe(1);

      // Check job status updated
      const jobRes = await request(app.getHttpServer())
        .get(`/api/v1/jobs/${jobId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(jobRes.body.data.status).toBe('receiving_quotes');
      expect(jobRes.body.data.active_acceptances_count).toBe(1);
    });

    it('should reject duplicate acceptance from same helper', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/accept`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(409);
    });
  });

  // ── 5. Customer views Top 3 helpers & formula pricing ─────────────────────

  describe('GET /jobs/:jobId/top-helpers', () => {
    it('customer should see Top 3 ranked helpers with calculated formula price; old quotes hidden', async () => {
      const legacyQuotes = await request(app.getHttpServer())
        .get(`/api/v1/jobs/${jobId}/quotes`)
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(200);
      expect(legacyQuotes.body.data).toEqual([]);

      const res = await request(app.getHttpServer())
        .get(`/api/v1/jobs/${jobId}/top-helpers`)
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(200);
      expect(res.body.data.helpers.length).toBe(1);
      expect(res.body.data.helpers[0].helper_id).toBe(helperId);
      expect(res.body.data.helpers[0].total_price).toBeGreaterThanOrEqual(50000);
      quoteId = res.body.data.helpers[0].helper_id;
    });
  });

  // ── 6. Customer selects helper from Top 3 → Contract created ──────────────

  describe('POST /jobs/:jobId/select-helper', () => {
    let confirmedContractPrice = 0;

    it('should select helper and create contract with formula price', async () => {
      const tomorrow = new Date(Date.now() + 86400000).toISOString();
      const res = await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/select-helper`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ helper_id: helperId, scheduled_at: tomorrow })
        .expect(200);

      expect(res.body.data.job.status).toBe('confirmed');
      expect(res.body.data.contract.total_price).toBeGreaterThanOrEqual(50000);
      expect(res.body.data.contract.signed_by_customer_at).toBeDefined();
      confirmedContractPrice = res.body.data.contract.total_price;
    });

    it('should reject selecting again (job no longer receiving acceptances)', async () => {
      const tomorrow = new Date(Date.now() + 86400000).toISOString();
      await request(app.getHttpServer())
        .post(`/api/v1/jobs/${jobId}/select-helper`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ helper_id: helperId, scheduled_at: tomorrow })
        .expect(400);
    });

    it('contract matches confirmed total_price', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/jobs/${jobId}/contract`)
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(200);
      expect(res.body.data.total_price).toBe(confirmedContractPrice);
    });
  });

  // ── 7. Get contract ────────────────────────────────────────────────────────

  describe('GET /jobs/:jobId/contract', () => {
    it('customer can view contract', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/jobs/${jobId}/contract`)
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(200);
      expect(res.body.data.total_price).toBeGreaterThanOrEqual(50000);
    });
  });

  // ── 8. Full execution flow ─────────────────────────────────────────────────

  describe('Job execution lifecycle', () => {
    it('helper: on the way', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${jobId}/on-the-way`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(200);
      expect(res.body.data.status).toBe('helper_on_the_way');
    });

    it('helper: arrived', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${jobId}/arrived`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(200);
      expect(res.body.data.status).toBe('helper_arrived');
    });

    it('helper: start job', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${jobId}/start`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(200);
      expect(res.body.data.status).toBe('in_progress');
    });

    it('helper: complete job with photos', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${jobId}/complete`)
        .set('Authorization', `Bearer ${helperToken}`)
        .send({
          completion_photos: [
            'http://minio/completion/before.jpg',
            'http://minio/completion/after.jpg',
          ],
        })
        .expect(200);
      expect(res.body.data.status).toBe('pending_review');
      expect(res.body.data.completion_photos).toHaveLength(2);
    });

    it('customer: approve completion + review', async () => {
      await app
        .get(getModelToken('Job'))
        .updateOne(
          { _id: new Types.ObjectId(jobId) },
          { $set: { payment_status: PaymentStatus.PAID } },
        );
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${jobId}/approve`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ rating: 5, review: 'Làm việc rất sạch sẽ, đúng giờ!' })
        .expect(200);
      expect(res.body.data.status).toBe('completed');
      expect(res.body.data.customer_rating).toBe(5);
    });

    it('should reject invalid transition (completed → in_progress)', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${jobId}/start`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(400);
    });
  });

  // ── 9. Cancel job test ─────────────────────────────────────────────────────

  describe('PATCH /jobs/:jobId/cancel', () => {
    let cancelJobId: string;

    it('should cancel a job in OPEN status', async () => {
      // Create a new job to cancel
      const res = await request(app.getHttpServer())
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          service_id: serviceId,
          title: 'Job để hủy',
          description: 'Test cancel',
          address: {
            full_address: '456 Test, Q1, HCM',
            district: 'Quận 1',
            city: 'TP. Hồ Chí Minh',
            location: { type: 'Point', coordinates: [106.7, 10.77] },
          },
          preferred_date: new Date(Date.now() + 86400000 * 2).toISOString(),
          preferred_time_start: '08:00',
          preferred_time_end: '10:00',
        })
        .expect(201);
      cancelJobId = res.body.data._id;

      const cancelRes = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${cancelJobId}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ reason: 'Không cần nữa' })
        .expect(200);
      expect(cancelRes.body.data.status).toBe('cancelled');
    });

    it('R22 Mục 1 & 4: helper bị chặn hủy trực tiếp đơn đã chốt (400 dùng SOS), khách vẫn hủy được khi helper_on_the_way', async () => {
      await app
        .get(getModelToken('User'))
        .updateOne(
          { _id: new Types.ObjectId(helperId) },
          { $set: { active_role: 'helper', roles: ['customer', 'helper'] } },
        );
      const createRes = await request(app.getHttpServer())
        .post('/api/v1/jobs')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          service_id: serviceId,
          title: 'Job R22 cancel flow',
          description: 'Kiểm chứng thợ bị chặn hủy trực tiếp & khách hủy đơn đã chốt',
          address: {
            full_address: '456 Test, Q1, HCM',
            district: 'Quận 1',
            city: 'TP. Hồ Chí Minh',
            location: { type: 'Point', coordinates: [106.7, 10.77] },
          },
          preferred_date: new Date(Date.now() + 86400000 * 4).toISOString(),
          preferred_time_start: '09:00',
          preferred_time_end: '11:00',
          is_flexible_time: true,
        })
        .expect(201);
      const confirmedJobId = createRes.body.data._id;

      await request(app.getHttpServer())
        .post(`/api/v1/jobs/${confirmedJobId}/accept`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(200);

      const scheduledAt = new Date(Date.now() + 86400000 * 4).toISOString();
      await request(app.getHttpServer())
        .post(`/api/v1/jobs/${confirmedJobId}/select-helper`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ helper_id: helperId, scheduled_at: scheduledAt })
        .expect(200);

      // Thợ cố tình gọi cancel trực tiếp ở CONFIRMED -> phải bị 400
      const helperBlockedConfirmed = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${confirmedJobId}/cancel`)
        .set('Authorization', `Bearer ${helperToken}`)
        .send({ reason: 'Bận đột xuất' })
        .expect(400);
      expect(helperBlockedConfirmed.body.message).toContain('dùng SOS để xin đổi người');

      // Chuyển sang helper_on_the_way
      await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${confirmedJobId}/on-the-way`)
        .set('Authorization', `Bearer ${helperToken}`)
        .expect(200);

      // Thợ cố tình gọi cancel trực tiếp ở HELPER_ON_THE_WAY -> phải bị 400
      const helperBlockedOnTheWay = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${confirmedJobId}/cancel`)
        .set('Authorization', `Bearer ${helperToken}`)
        .send({ reason: 'Kẹt xe' })
        .expect(400);
      expect(helperBlockedOnTheWay.body.message).toContain('dùng SOS để xin đổi người');

      // Khách hủy đơn khi đang helper_on_the_way -> phải 200
      const customerCancelRes = await request(app.getHttpServer())
        .patch(`/api/v1/jobs/${confirmedJobId}/cancel`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ reason: 'Thay đổi thời gian / kế hoạch' })
        .expect(200);
      expect(customerCancelRes.body.data.status).toBe('cancelled');
      expect(customerCancelRes.body.data.cancellation_reason).toBe('Thay đổi thời gian / kế hoạch');
    });
  });

  // ── 10. Get my jobs (customer) ─────────────────────────────────────────────

  describe('GET /jobs/my', () => {
    it('should return all customer jobs', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/jobs/my')
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(200);
      expect(res.body.data.length).toBeGreaterThanOrEqual(2);
    });
  });
});
