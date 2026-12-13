import { Types } from 'mongoose';
import { UsersService } from '../users/users.service';
import { CallsService } from './calls.service';
import * as fs from 'fs';
import * as path from 'path';

describe('Android background push isolation & incoming call wake', () => {
  describe('UsersService push/voip token isolation across accounts on same device', () => {
    it('removes the Expo push token from all other users before adding to the active user', async () => {
      const updateManyExec = jest.fn().mockResolvedValue({ modifiedCount: 1 });
      const findByIdAndUpdateExec = jest.fn().mockResolvedValue({});
      const userModel: any = {
        updateMany: jest.fn().mockReturnValue({ exec: updateManyExec }),
        findByIdAndUpdate: jest.fn().mockReturnValue({ exec: findByIdAndUpdateExec }),
      };

      const svc = new UsersService(userModel);
      const activeUserId = new Types.ObjectId().toHexString();
      const sharedDeviceToken = 'ExponentPushToken[shared-android-device]';

      await svc.addPushToken(activeUserId, sharedDeviceToken, 'vi');

      expect(userModel.updateMany).toHaveBeenCalledWith(
        { _id: { $ne: activeUserId }, push_tokens: sharedDeviceToken },
        { $pull: { push_tokens: sharedDeviceToken } },
      );
      expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith(activeUserId, {
        $addToSet: { push_tokens: sharedDeviceToken },
        language: 'vi',
      });
    });

    it('removes VoIP token from all other users before attaching to the active user', async () => {
      const updateManyExec = jest.fn().mockResolvedValue({ modifiedCount: 1 });
      const findByIdAndUpdateExec = jest.fn().mockResolvedValue({});
      const userModel: any = {
        updateMany: jest.fn().mockReturnValue({ exec: updateManyExec }),
        findByIdAndUpdate: jest.fn().mockReturnValue({ exec: findByIdAndUpdateExec }),
      };

      const svc = new UsersService(userModel);
      const activeUserId = new Types.ObjectId().toHexString();
      const voipTok = 'fcm-or-voip-device-token';

      await svc.addVoipToken(activeUserId, voipTok, 'android');

      expect(userModel.updateMany).toHaveBeenCalledWith(
        { _id: { $ne: activeUserId }, 'voip_tokens.token': voipTok },
        { $pull: { voip_tokens: { token: voipTok } } },
      );
    });
  });

  describe('CallsService background Expo push wake & callee-ready handshake', () => {
    const callerId = new Types.ObjectId().toHexString();
    const calleeId = new Types.ObjectId().toHexString();
    const jobId = new Types.ObjectId().toHexString();
    const sessionId = new Types.ObjectId().toHexString();

    it('dispatches sendIncomingCallPush to callee when initiateCall creates a session', async () => {
      const jobModel: any = {
        findById: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            _id: new Types.ObjectId(jobId),
            status: 'confirmed',
            customer_id: new Types.ObjectId(callerId),
            helper_id: new Types.ObjectId(calleeId),
            team: [],
          }),
        }),
      };
      const callSessionModel: any = {
        findOne: jest.fn().mockReturnValue({
          sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
        }),
        create: jest.fn().mockResolvedValue({
          _id: new Types.ObjectId(sessionId),
          provider: 'stringee',
          provider_room_id: `gh-job-${jobId}`,
        }),
      };
      const userModel: any = {
        findById: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            exec: jest.fn().mockResolvedValue({ full_name: 'Nguyễn Văn Khách' }),
          }),
        }),
      };
      const provider: any = {
        name: 'stringee',
        isConfigured: () => true,
        createAccessToken: jest
          .fn()
          .mockResolvedValue({ token: 'jwt-tok', expires_at: '2027-01-01T00:00:00Z' }),
      };
      const gateway: any = { emitToUser: jest.fn() };
      const voipPush: any = {
        notifyIncomingCall: jest.fn().mockResolvedValue({ sent: 0, skipped: true }),
      };
      const notificationsService: any = {
        sendIncomingCallPush: jest.fn().mockResolvedValue(undefined),
      };

      const svc = new CallsService(
        callSessionModel,
        jobModel,
        userModel,
        provider,
        gateway,
        voipPush,
        notificationsService,
      );

      await svc.initiateCall(jobId, callerId);
      // flush microtasks for fire-and-forget wake
      await new Promise(r => setImmediate(r));

      expect(notificationsService.sendIncomingCallPush).toHaveBeenCalledWith(calleeId, {
        sessionId,
        callerId,
        callerName: 'Nguyễn Văn Khách',
        jobId,
      });
    });

    it('emits call:callee_ready to caller when callee wakes up and connects Stringee', async () => {
      const save = jest.fn().mockResolvedValue(undefined);
      const callSessionModel: any = {
        findById: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            _id: new Types.ObjectId(sessionId),
            job_id: new Types.ObjectId(jobId),
            caller_id: new Types.ObjectId(callerId),
            callee_id: new Types.ObjectId(calleeId),
            status: 'initiated',
            save,
          }),
        }),
      };
      const gateway: any = { emitToUser: jest.fn() };
      const svc = new CallsService(
        callSessionModel,
        {} as any,
        {} as any,
        { isConfigured: () => true } as any,
        gateway,
        {} as any,
        {} as any,
      );

      const res = await svc.notifyCalleeReady(calleeId, sessionId);

      expect(res.notified).toBe(true);
      expect(save).toHaveBeenCalled();
      expect(gateway.emitToUser).toHaveBeenCalledWith(
        callerId,
        'call:callee_ready',
        expect.objectContaining({
          session_id: sessionId,
          job_id: jobId,
          callee_id: calleeId,
        }),
      );
    });
  });

  describe('Mobile incoming_call deep-link & logout token cleanup audit', () => {
    const mobileRoot = path.resolve(__dirname, '../../../../mobile');

    it('routes incoming_call notification directly to /call/[jobId] in answer mode', () => {
      const routeSrc = fs.readFileSync(
        path.join(mobileRoot, 'utils/notification-route.ts'),
        'utf8',
      );
      expect(routeSrc).toContain("if (type === 'incoming_call')");
      expect(routeSrc).toContain("pathname: '/call/[jobId]'");
      expect(routeSrc).toContain("mode: 'answer'");
    });

    it('unregisters push token BEFORE deleting access token on logout', () => {
      const authStoreSrc = fs.readFileSync(path.join(mobileRoot, 'stores/auth.store.ts'), 'utf8');
      const deletePushIdx = authStoreSrc.indexOf(
        "apiClient\n          .delete('/users/me/push-token'",
      );
      const fallbackIdx =
        deletePushIdx !== -1 ? deletePushIdx : authStoreSrc.indexOf('/users/me/push-token');
      const wipeTokenIdx = authStoreSrc.indexOf('SecureStore.deleteItemAsync(TOKEN_KEY)');
      expect(fallbackIdx).toBeGreaterThan(-1);
      expect(wipeTokenIdx).toBeGreaterThan(fallbackIdx);
    });
  });
});
