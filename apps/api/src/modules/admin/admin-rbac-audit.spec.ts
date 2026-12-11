import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Types } from 'mongoose';
import { UserRole } from '@homemate/types';
import { ADMIN_ACCESS_KEY, ROLES_KEY } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AdminAuditService, sanitizeAuditPayload } from './admin-audit.service';

function makeContext(
  user: any,
  requiredRoles: UserRole[] = [UserRole.ADMIN],
  adminAccess?: 'read' | 'write',
): {
  ctx: ExecutionContext;
  reflector: Reflector;
} {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === ROLES_KEY) return requiredRoles;
      if (key === ADMIN_ACCESS_KEY) return adminAccess;
      return undefined;
    }),
  } as unknown as Reflector;

  const ctx = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;

  return { ctx, reflector };
}

describe('Admin RBAC & Audit Log (Commercial Upgrade Items 2 & 11)', () => {
  it('blocks read_only admin on @AdminAccess("write") endpoints with ForbiddenException', () => {
    const { ctx, reflector } = makeContext(
      { _id: 'a1', roles: ['admin'], admin_access_level: 'read_only' },
      [UserRole.ADMIN],
      'write',
    );
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('allows full admin and read-only GET access without blocking', () => {
    const readOnlyGet = makeContext(
      { _id: 'a1', roles: ['admin'], admin_access_level: 'read_only' },
      [UserRole.ADMIN],
      undefined,
    );
    expect(new RolesGuard(readOnlyGet.reflector).canActivate(readOnlyGet.ctx)).toBe(true);

    const fullWrite = makeContext(
      { _id: 'a2', roles: ['admin'], admin_access_level: 'full' },
      [UserRole.ADMIN],
      'write',
    );
    expect(new RolesGuard(fullWrite.reflector).canActivate(fullWrite.ctx)).toBe(true);
  });

  it('sanitizeAuditPayload strips sensitive credentials while keeping non-secret fields', () => {
    const sanitized = sanitizeAuditPayload({
      status: 'suspended',
      reason: 'Vi phạm',
      password: 'secret-password',
      password_hash: 'hash123',
      access_token: 'jwt-xyz',
      refreshToken: 'ref-xyz',
      api_key: 'sk-123',
      nested: {
        secretKey: 'abc',
        note: 'ok',
      },
    });
    expect(sanitized).toEqual({
      status: 'suspended',
      reason: 'Vi phạm',
      nested: {
        note: 'ok',
      },
    });
  });

  it('AdminAuditService.record persists sanitized log and queryLogs filters cleanly', async () => {
    const createMock = jest.fn().mockResolvedValue({});
    const findChain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([{ action: 'user.suspend', admin_name: 'Admin A' }]),
    };
    const auditModel = {
      create: createMock,
      find: jest.fn().mockReturnValue(findChain),
      countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }),
    } as any;
    const settingModel = {
      findById: jest.fn(),
      findByIdAndUpdate: jest.fn(),
    } as any;

    const svc = new AdminAuditService(auditModel, settingModel);
    const actorId = new Types.ObjectId().toString();
    await svc.record({
      actor: { sub: actorId, full_name: 'Admin Chính', phone: '0999999999' },
      action: 'user.suspend',
      targetType: 'user',
      targetId: 'u-1',
      targetLabel: 'Nguyễn Văn A',
      beforeSummary: { status: 'active', password_hash: 'hidden' },
      afterSummary: { status: 'suspended', token: 'hidden' },
      note: 'Spam đơn',
    });

    expect(createMock).toHaveBeenCalledTimes(1);
    const createdDoc = createMock.mock.calls[0][0];
    expect(createdDoc.admin_name).toBe('Admin Chính');
    expect(createdDoc.action).toBe('user.suspend');
    expect(createdDoc.before_summary).toEqual({ status: 'active' });
    expect(createdDoc.after_summary).toEqual({ status: 'suspended' });

    const res = await svc.queryLogs({
      action: 'user.suspend',
      targetType: 'user',
      from: '2026-12-01',
      to: '2026-12-12',
      page: 1,
      limit: 20,
    });
    expect(res.total).toBe(1);
    expect(auditModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'user.suspend',
        target_type: 'user',
        created_at: expect.objectContaining({
          $gte: expect.any(Date),
          $lte: expect.any(Date),
        }),
      }),
    );
  });
});
