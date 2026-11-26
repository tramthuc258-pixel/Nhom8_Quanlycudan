import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser, UserStatus } from '../contracts/auth.types';
import { IdentityRegistry } from './identity-registry.service';
import type { UpdateProfileDto } from '../dto/update-profile.dto';
export interface Identity { id: string; email: string; status: UserStatus; passwordHash: string; profile: AuthenticatedUser; }
export interface RegisterIdentity { id: string; email: string; fullName: string; phone?: string | null; passwordHash: string; roleId?: string; mustChangePassword?: boolean; }
@Injectable()
export class IdentityClient {
  constructor(private readonly registry: IdentityRegistry) {}
  lookup(key: {id?: string; email?: string}) { return this.registry.lookup(key); }
  register(body: RegisterIdentity) { return this.registry.register(body); }
  password(id: string, expectedHash: string, passwordHash: string) { return this.registry.password(id,expectedHash,passwordHash); }
  profile(id: string, dto: UpdateProfileDto) { return this.registry.profile(id,dto); }
}
