import { Injectable, ServiceUnavailableException, HttpException } from '@nestjs/common';
import type { Actor, AccessContext, UserSummary, ApartmentSummary, BuildingSummary, MembershipSummary } from '../../contracts/src';

export function internalToken(): string {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  if (!token || token.length < 24) throw new Error('INTERNAL_SERVICE_TOKEN must have at least 24 characters.');
  return token;
}
export async function internalPost<T>(base: string, path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(new URL(path, base), {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': internalToken() },
      body: JSON.stringify(body), signal: AbortSignal.timeout(8000), redirect: 'error',
    });
  } catch { throw new ServiceUnavailableException('Dịch vụ cung cấp dữ liệu chưa sẵn sàng.'); }
  if (!response.ok) {
    if ([400, 401, 403, 404, 409, 422].includes(response.status)) {
      const error = await response.json().catch(() => ({})) as { message?: string | string[] };
      throw new HttpException(error.message ?? 'Yêu cầu nội bộ bị từ chối.', response.status);
    }
    throw new ServiceUnavailableException('Dịch vụ cung cấp dữ liệu chưa sẵn sàng.');
  }
  return await response.json() as T;
}
@Injectable()
export class DirectoryClient {
  authUrl() { return process.env.AUTH_SERVICE_URL ?? 'http://127.0.0.1:7101'; }
  residenceUrl() { return process.env.RESIDENCE_SERVICE_URL ?? 'http://127.0.0.1:7102'; }
  post<T>(service: 'auth'|'residence'|'operations'|'billing'|'communication', path: string, body: unknown): Promise<T> {
    const defaults = {auth:7101,residence:7102,operations:7103,billing:7106,communication:7104};
    return internalPost(process.env[`${service.toUpperCase()}_SERVICE_URL`] ?? `http://127.0.0.1:${defaults[service]}`, path, body);
  }
  actor(userId: string): Promise<Actor> { return this.post('auth','/api/internal/auth/actor',{userId}); }
  async users(idsOrFilter: string[] | {ids?:string[];emails?:string[];search?:string;includeInactive?:boolean} = {}, emails?: string[]): Promise<UserSummary[]> {
    if (Array.isArray(idsOrFilter) && !idsOrFilter.length && !emails?.length) return [];
    const result = await this.post<{items:UserSummary[]}>('auth','/api/internal/auth/users/lookup',Array.isArray(idsOrFilter)?{ids:idsOrFilter,emails}:idsOrFilter);
    return result.items;
  }
  async staff(roleCodes?: string[]): Promise<UserSummary[]> { return (await this.post<{items:UserSummary[]}>('auth','/api/internal/auth/staff/lookup',{roleCodes})).items; }
  async lookupUsers(query: {ids?:string[];emails?:string[];search?:string;status?:string;roleCodes?:string[];includeInactive?:boolean}):Promise<UserSummary[]> {
    return (await this.post<{items:UserSummary[]}>('auth','/api/internal/auth/users/lookup',query)).items;
  }
  access(userId: string): Promise<AccessContext> { return this.post('residence','/api/internal/residence/access',{userId}); }
  async apartments(filter: {ids?:string[];codes?:string[];buildingIds?:string[];includeDeleted?:boolean} = {}): Promise<ApartmentSummary[]> {
    return (await this.post<{items:ApartmentSummary[]}>('residence','/api/internal/residence/apartments/lookup',filter)).items;
  }
  async buildings(filter: {ids?:string[]} = {}): Promise<BuildingSummary[]> {
    return (await this.post<{items:BuildingSummary[]}>('residence','/api/internal/residence/buildings/lookup',filter)).items;
  }
  async memberships(filter: {userIds?:string[];apartmentIds?:string[]} = {}): Promise<MembershipSummary[]> {
    return (await this.post<{items:MembershipSummary[]}>('residence','/api/internal/residence/memberships/lookup',filter)).items;
  }
}
