import type { Actor } from '../../../../libs/contracts/src/index';
import type { RoleCode } from '../generated/prisma/client';
export type AuthenticatedUser = Omit<Actor,'roles'> & {roles:RoleCode[]};
