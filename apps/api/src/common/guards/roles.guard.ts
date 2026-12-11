import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@homemate/types';
import { ADMIN_ACCESS_KEY, AdminAccessLevel, ROLES_KEY } from '../decorators/roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // B93: fail-CLOSED — mọi lỗi khi kiểm tra quyền đều chặn (403),
    // chỉ cho qua khi kiểm tra rõ ràng là có quyền.
    try {
      const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);

      if (!requiredRoles || requiredRoles.length === 0) {
        return true;
      }

      const request = context.switchToHttp().getRequest();
      const user = request?.user;
      if (!user) return false;

      const roles: unknown = user.roles;
      const activeRole: unknown = user.active_role;
      const hasRole = requiredRoles.some(
        role => (Array.isArray(roles) && roles.includes(role)) || activeRole === role,
      );
      if (!hasRole) return false;

      const requiredAccess = this.reflector.getAllAndOverride<AdminAccessLevel>(ADMIN_ACCESS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      if (requiredAccess === 'write' && user.admin_access_level === 'read_only') {
        throw new ForbiddenException(
          'Tài khoản Quản trị viên chỉ có quyền xem (read-only), không thể thực hiện thao tác thay đổi dữ liệu',
        );
      }

      return true;
    } catch (err) {
      if (err instanceof ForbiddenException) {
        throw err;
      }
      this.logger.error(`RolesGuard check failed (fail-closed): ${(err as Error)?.message ?? err}`);
      return false;
    }
  }
}
