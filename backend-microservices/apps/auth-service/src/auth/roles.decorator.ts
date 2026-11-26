import { SetMetadata } from '@nestjs/common';
import type { RoleCode } from '../contracts/auth.types';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: RoleCode[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);
