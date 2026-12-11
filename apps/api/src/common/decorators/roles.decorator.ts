import { SetMetadata } from '@nestjs/common';
import { UserRole } from '@homemate/types';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const ADMIN_ACCESS_KEY = 'admin_access';
export type AdminAccessLevel = 'read' | 'write';
export const AdminAccess = (level: AdminAccessLevel) => SetMetadata(ADMIN_ACCESS_KEY, level);
