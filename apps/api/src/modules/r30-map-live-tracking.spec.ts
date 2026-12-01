import * as fs from 'fs';
import * as path from 'path';
import { Types } from 'mongoose';
import { WsException } from '@nestjs/websockets';
import { AppGateway } from './chat/app.gateway';
import { buildTrackingMapHtml } from '../../../mobile/components/common/tracking-map-document';
import {
  acceptTrackingEvent,
  createHeartbeatTrackingPoint,
  GPS_MAX_AGE_MS,
  resolveCustomerTrackingTopBanner,
  shouldKeepCustomerHelperMarker,
  TrackingPoint,
} from '../../../mobile/services/tracking';

const MOBILE_ROOT = path.resolve(__dirname, '../../../mobile');

describe('R30 Map Live-Tracking Stand-Still Fix (fail-on-old verification)', () => {
  it('heartbeat re-emits the last valid GPS coordinates with a fresh recorded_at even after >30s without a new OS fix', () => {
    const initialFix: TrackingPoint = {
      lat: 16.055357,
      lng: 108.183102,
      accuracy: 20,
      recorded_at: 1_796_000_000_000,
    };
    const nowAfter45s = initialFix.recorded_at + 45_000;

    // 1. Helper heartbeat generator must refresh recorded_at instead of returning null after 30s
    const hb = createHeartbeatTrackingPoint(initialFix, initialFix.recorded_at, nowAfter45s);
    expect(hb).not.toBeNull();
    expect(hb!.lat).toBe(initialFix.lat);
    expect(hb!.lng).toBe(initialFix.lng);
    expect(hb!.accuracy).toBe(initialFix.accuracy);
    expect(hb!.recorded_at).toBeGreaterThan(initialFix.recorded_at);
    expect(hb!.recorded_at).toBe(nowAfter45s);

    // 2. Also verify use-live-gps.ts actually uses heartbeat refresh without dropping >30s
    const liveGpsSrc = fs.readFileSync(path.join(MOBILE_ROOT, 'hooks/use-live-gps.ts'), 'utf8');
    expect(liveGpsSrc).toContain('createHeartbeatTrackingPoint');
    expect(liveGpsSrc).not.toContain('Date.now() - latest.recorded_at > 30_000');
  });

  it('server AppGateway accepts heartbeat re-emission with same coordinates and newer recorded_at', async () => {
    const jobId = new Types.ObjectId().toHexString();
    const helperId = new Types.ObjectId().toHexString();
    let storedPoint: any = null;

    const jobModelMock: any = {
      findOneAndUpdate: jest.fn((filter: any, update: any) => {
        const incomingTs = update.$set.live_helper_location.recorded_at;
        const canUpdate =
          String(filter._id) === jobId &&
          String(filter.helper_id) === helperId &&
          (!storedPoint || storedPoint.recorded_at < incomingTs);
        if (canUpdate) {
          storedPoint = update.$set.live_helper_location;
        }
        return {
          select: () => ({
            lean: () => ({
              exec: async () => (canUpdate ? { _id: jobId } : null),
            }),
          }),
        };
      }),
    };

    const emitFn = jest.fn();
    const gw: any = Object.create(AppGateway.prototype);
    gw.jobModel = jobModelMock;
    gw.logger = { warn: jest.fn(), log: jest.fn() };
    gw.server = { to: jest.fn(() => ({ emit: emitFn })) };

    const client: any = { data: { userId: helperId } };
    const t0 = Date.now();

    // First real fix succeeds
    await expect(
      gw.handleLocationUpdate(client, {
        job_id: jobId,
        lat: 16.055357,
        lng: 108.183102,
        recorded_at: t0,
        accuracy: 20,
      }),
    ).resolves.toEqual({ ok: true, recorded_at: t0 });

    // Stale recorded_at <= stored is rejected
    await expect(
      gw.handleLocationUpdate(client, {
        job_id: jobId,
        lat: 16.055357,
        lng: 108.183102,
        recorded_at: t0,
        accuracy: 20,
      }),
    ).rejects.toThrow(WsException);

    // Heartbeat re-emission with same lat/lng and fresh recorded_at succeeds & broadcasts
    const tFresh = Date.now() + 1;
    await expect(
      gw.handleLocationUpdate(client, {
        job_id: jobId,
        lat: 16.055357,
        lng: 108.183102,
        recorded_at: tFresh,
        accuracy: 20,
      }),
    ).resolves.toEqual({ ok: true, recorded_at: tFresh });

    expect(emitFn).toHaveBeenCalledTimes(2);
    expect(emitFn).toHaveBeenLastCalledWith(
      'helper:location_update',
      expect.objectContaining({
        job_id: jobId,
        helper_id: helperId,
        location: expect.objectContaining({ lat: 16.055357, lng: 108.183102, recorded_at: tFresh }),
      }),
    );
  });

  it('customer acceptTrackingEvent accepts heartbeat-refreshed stationary point (same coords, newer recorded_at)', () => {
    const now = 1_796_000_050_000;
    const prev: TrackingPoint = { lat: 16.055357, lng: 108.183102, recorded_at: now - 45_000, accuracy: 20 };
    const hb = createHeartbeatTrackingPoint(prev, prev.recorded_at, now)!;

    // Duplicate same timestamp is rejected, but heartbeat-refreshed timestamp is accepted
    expect(
      acceptTrackingEvent({ job_id: 'j1', helper_id: 'h1', location: prev }, 'j1', 'h1', prev, now),
    ).toBe(false);
    expect(
      acceptTrackingEvent({ job_id: 'j1', helper_id: 'h1', location: hb }, 'j1', 'h1', prev, now),
    ).toBe(true);
  });

  it('customer banner shows "Thợ đang đứng yên · vị trí cách đây X" (not lost) and keeps marker while age <= 10 min', () => {
    const age2Min = 120_000; // <= 10 min
    expect(age2Min).toBeLessThanOrEqual(GPS_MAX_AGE_MS);
    expect(shouldKeepCustomerHelperMarker(age2Min)).toBe(true);
    expect(shouldKeepCustomerHelperMarker(GPS_MAX_AGE_MS + 1)).toBe(false);

    const banner = resolveCustomerTrackingTopBanner({
      status: 'helper_on_the_way',
      viewerRole: 'customer',
      lang: 'vi',
      socketConnected: true,
      helperPos: { lat: 16.055357, lng: 108.183102, recorded_at: 1000 },
      hadHelperPos: true,
      helperAgeMs: age2Min,
    });
    expect(banner).toContain('Thợ đang đứng yên · vị trí cách đây');
    expect(banner).not.toContain('mất kết nối');

    // Check tracking-map-document.ts also shows stationary banner and keeps marker <= 10 min
    const html = buildTrackingMapHtml('vi');
    expect(html).toContain('Thợ đang đứng yên · ');
    expect(html).not.toContain("('Đã mất kết nối GPS thợ, đang thử lại… · ' + agoText)");
    expect(html).toContain('CUSTOMER_HIDE_MS = 600000');
  });
});
