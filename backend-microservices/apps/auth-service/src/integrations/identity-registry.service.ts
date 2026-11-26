import {
  BadRequestException, ConflictException, Injectable, NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import { DatabaseService } from '../../../../libs/common/src/database/database.service';
import { AuthLocks } from '../database/auth-locks';
import type { Identity, RegisterIdentity } from './identity.client';
import type { AuthenticatedUser, RoleCode, UserStatus } from '../contracts/auth.types';
import type { UpdateProfileDto } from '../dto/update-profile.dto';

export const STAFF_ROLE_CODES = ['MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN'];
type UserRow = {
  id: string; email: string; password_hash: string; full_name: string;
  phone: string | null; date_of_birth: Date | null; contact_address: string | null;
  avatar_url: string | null; status: UserStatus; must_change_password: boolean;
  deleted: boolean; roles: RoleCode[];
};
type Lookup = {ids?: string[]; emails?: string[]; search?: string; status?: string; roleCodes?: string[]; includeInactive?: boolean};
const userSelect = `SELECT u.*, coalesce(ARRAY(SELECT r.code FROM user_roles a
  JOIN roles r ON r.id=a.role_id WHERE a.user_id=u.id AND r.is_active ORDER BY r.code), ARRAY[]::varchar[]) AS roles
  FROM users u`;

export function publicUser(row: UserRow) {
  return {
    id: row.id, email: row.email, fullName: row.full_name, phone: row.phone,
    dateOfBirth: row.date_of_birth, contactAddress: row.contact_address,
    avatarUrl: row.avatar_url, apartmentCode: null,
    status: row.status, mustChangePassword: row.must_change_password, roles: row.roles,
  } satisfies AuthenticatedUser;
}

@Injectable()
export class IdentityRegistry {
  constructor(private readonly db: DatabaseService, private readonly locks: AuthLocks) {}

  private async identity(tx: {query<T extends QueryResultRow>(text: string,values?: unknown[]):Promise<QueryResult<T>>}, key: {id?: string; email?: string}): Promise<Identity | null> {
    if (!key.id && !key.email) throw new BadRequestException('Thiếu thông tin tài khoản.');
    const row = (await tx.query<UserRow>(userSelect +
      (key.id ? ' WHERE u.id=$1' : ' WHERE lower(u.email)=lower($1)'),
      [key.id ?? key.email])).rows[0];
    if (!row || row.deleted) return null;
    return {id:row.id,email:row.email,status:row.status,passwordHash:row.password_hash,profile:publicUser(row)};
  }
  lookup(key: {id?: string; email?: string}) { return this.identity(this.db, key); }

  async actor(userId: string): Promise<AuthenticatedUser> {
    const identity = await this.lookup({id:userId});
    if (!identity || identity.status !== 'ACTIVE') throw new UnauthorizedException('Tài khoản không còn hoạt động.');
    return identity.profile;
  }

  async users(body: Lookup = {}) {
    const values: unknown[] = [];
    const where: string[] = [];
    const bind = (value: unknown) => { values.push(value); return '$' + values.length; };
    const explicit = Boolean(body.ids?.length || body.emails?.length);
    if (body.ids?.length) where.push(`u.id=ANY(${bind(body.ids)}::uuid[])`);
    if (body.emails?.length) where.push(`lower(u.email)=ANY(${bind(body.emails.map(x=>x.trim().toLowerCase()))}::text[])`);
    if (!explicit) where.push('NOT u.deleted');
    if (body.status) where.push(`u.status=${bind(body.status)}`);
    else if (!explicit && !body.includeInactive) where.push("u.status='ACTIVE'");
    if (body.search?.trim()) {
      const field = bind('%' + body.search.trim() + '%');
      where.push(`(u.full_name ILIKE ${field} OR u.email ILIKE ${field} OR u.phone ILIKE ${field})`);
    }
    if (body.roleCodes?.length) where.push(`EXISTS(SELECT 1 FROM user_roles a JOIN roles r ON r.id=a.role_id
      WHERE a.user_id=u.id AND r.is_active AND r.code=ANY(${bind(body.roleCodes)}::text[]))`);
    const rows = (await this.db.query<UserRow>(userSelect +
      (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY u.full_name,u.id', values)).rows;
    return {items: rows.map(row=>({...publicUser(row),deleted:row.deleted}))};
  }

  async staffRoles() {
    return (await this.db.query(`SELECT id,code,jsonb_build_object('is_active',is_active,'name',name) AS record
      FROM roles WHERE code=ANY($1::text[]) ORDER BY code`,[STAFF_ROLE_CODES])).rows;
  }
  async staffDirectory() {
    return (await this.users({roleCodes:STAFF_ROLE_CODES, includeInactive:true})).items;
  }
  async staffLookup(body: {roleCodes?: string[]; includeInactive?: boolean}) {
    return this.users({roleCodes: body.roleCodes?.length ? body.roleCodes : STAFF_ROLE_CODES,
      includeInactive: body.includeInactive});
  }

  private async revoke(tx: PoolClient, id: string) {
    await tx.query('UPDATE refresh_sessions SET revoked_at=coalesce(revoked_at,now()),updated_at=now() WHERE user_id=$1',[id]);
    await tx.query('DELETE FROM password_reset_challenges WHERE user_id=$1',[id]);
    const eventId = randomUUID();
    await tx.query('INSERT INTO outbox_events(event_id,payload) VALUES($1,$2)',[eventId,
      {eventId,kind:'devices.revoke-user',userId:id,occurredAt:new Date().toISOString()}]);
  }

  async abortStaffProvision(id: string) {
    return this.locks.run('user:'+id,()=>this.db.transaction(async tx=> {
      const changed = await tx.query(`UPDATE users u SET status='INACTIVE',updated_at=now()
        WHERE u.id=$1 AND u.must_change_password AND EXISTS(SELECT 1 FROM user_roles a
        JOIN roles r ON r.id=a.role_id WHERE a.user_id=u.id AND r.code=ANY($2::text[])) RETURNING u.id`,
        [id,STAFF_ROLE_CODES]);
      if (changed.rowCount) await this.revoke(tx,id);
      return {disabled:Boolean(changed.rowCount)};
    }));
  }

  async register(body: RegisterIdentity): Promise<Identity> {
    try {
      return await this.db.transaction(async tx=> {
        const previous = await this.identity(tx,{email:body.email});
        if (previous) {
          if (previous.id!==body.id || previous.passwordHash!==body.passwordHash)
            throw new ConflictException('Email đã được sử dụng.');
          return previous;
        }
        const role = (await tx.query(`SELECT id FROM roles WHERE ${body.roleId ? 'id=$1' : "code='RESIDENT'"} AND is_active`,body.roleId?[body.roleId]:[])).rows[0];
        if (!role) throw new ConflictException('Vai trò chưa được kích hoạt.');
        await tx.query(`INSERT INTO users(id,email,password_hash,full_name,phone,must_change_password)
          VALUES($1,lower($2),$3,$4,$5,$6)`,[body.id,body.email.trim(),body.passwordHash,body.fullName.trim(),body.phone??null,body.mustChangePassword??false]);
        await tx.query('INSERT INTO user_roles(id,user_id,role_id) VALUES($1,$2,$3)',[randomUUID(),body.id,role.id]);
        return (await this.identity(tx,{id:body.id}))!;
      });
    } catch (error) {
      if ((error as {code?: string}).code==='23505') throw new ConflictException('Email đã được sử dụng.');
      throw error;
    }
  }

  async password(id: string, expectedHash: string, passwordHash: string) {
    return this.db.transaction(async tx=> {
      const changed = await tx.query(`UPDATE users SET password_hash=$3,must_change_password=false,updated_at=now()
        WHERE id=$1 AND password_hash=$2 AND status='ACTIVE' AND NOT deleted RETURNING id`,[id,expectedHash,passwordHash]);
      if (!changed.rowCount) throw new ConflictException('Tài khoản vừa thay đổi. Hãy thử lại.');
      await this.revoke(tx,id);
      return (await this.identity(tx,{id}))!;
    });
  }

  async profile(id: string, dto: UpdateProfileDto): Promise<AuthenticatedUser> {
    if (dto.avatarUrl) {
      const base = process.env.SUPABASE_URL?.replace(/\/$/,'');
      if (!base || !dto.avatarUrl.startsWith(base+'/storage/v1/'))
        throw new BadRequestException('Ảnh đại diện phải được tải lên Storage của Homie.');
    }
    return this.db.transaction(async tx=> {
      const changed = await tx.query(`UPDATE users SET full_name=$2,phone=$3,date_of_birth=$4,contact_address=$5,
        avatar_url=coalesce($6,avatar_url),updated_at=now() WHERE id=$1 AND status='ACTIVE' AND NOT deleted RETURNING id`,
        [id,dto.fullName.trim(),dto.phoneNumber?.trim()||null,dto.dateOfBirth??null,dto.contactAddress?.trim()||null,dto.avatarUrl??null]);
      if (!changed.rowCount) throw new UnauthorizedException('Tài khoản không còn hoạt động.');
      return (await this.identity(tx,{id}))!.profile;
    });
  }

  async mutateStaff(id: string, patch: {fullName?: string; role?: string; status?: string; passwordHash?: string}) {
    return this.locks.run('user:'+id,()=>this.db.transaction(async tx=> {
      const current = (await tx.query(`SELECT u.id FROM users u WHERE u.id=$1 AND NOT u.deleted
        AND EXISTS(SELECT 1 FROM user_roles a JOIN roles r ON r.id=a.role_id
          WHERE a.user_id=u.id AND r.code=ANY($2::text[])) FOR UPDATE OF u`,[id,STAFF_ROLE_CODES])).rows[0];
      if (!current) throw new NotFoundException('Không tìm thấy nhân viên.');
      if (patch.role) {
        if (!STAFF_ROLE_CODES.includes(patch.role)) throw new BadRequestException('Vai trò nhân viên không hợp lệ.');
        const role = (await tx.query('SELECT id FROM roles WHERE code=$1 AND is_active',[patch.role])).rows[0];
        if (!role) throw new ConflictException('Vai trò nhân viên chưa được kích hoạt.');
        await tx.query('UPDATE user_roles SET role_id=$2,assigned_at=now() WHERE user_id=$1',[id,role.id]);
      }
      if (patch.status && !['ACTIVE','INACTIVE','LOCKED'].includes(patch.status)) throw new BadRequestException('Trạng thái không hợp lệ.');
      await tx.query(`UPDATE users SET full_name=coalesce($2,full_name),status=coalesce($3,status),
        password_hash=coalesce($4,password_hash),must_change_password=CASE WHEN $4::text IS NULL THEN must_change_password ELSE true END,
        updated_at=now() WHERE id=$1`,[id,patch.fullName?.trim()??null,patch.status??null,patch.passwordHash??null]);
      if (patch.passwordHash || patch.role || (patch.status && patch.status!=='ACTIVE')) await this.revoke(tx,id);
      return {id};
    }));
  }

  private async effect(operationId: string, payload: unknown, work: (tx: PoolClient)=>Promise<void>) {
    const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    return this.db.transaction(async tx=> {
      const result = await tx.query('INSERT INTO processed_events(operation_id,fingerprint) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING operation_id',[operationId,fingerprint]);
      if (!result.rowCount) {
        const previous = (await tx.query('SELECT fingerprint FROM processed_events WHERE operation_id=$1',[operationId])).rows[0];
        if (previous?.fingerprint!==fingerprint) throw new ConflictException('Mã thao tác đã được dùng cho nội dung khác.');
        return {success:true};
      }
      await work(tx);
      return {success:true};
    });
  }

  ensureResident(body: {operationId:string;userId:string}) {
    return this.effect(body.operationId,{kind:'ensure-resident',userId:body.userId},async tx=> {
      const user = (await tx.query('SELECT id FROM users WHERE id=$1 AND NOT deleted FOR UPDATE',[body.userId])).rows[0];
      if (!user) throw new NotFoundException('Không tìm thấy tài khoản.');
      const role = (await tx.query("SELECT id FROM roles WHERE code='RESIDENT' AND is_active")).rows[0];
      if (!role) throw new ConflictException('Vai trò cư dân chưa được kích hoạt.');
      // One role per account: never replace ADMIN or a staff role while linking a residence.
      await tx.query('INSERT INTO user_roles(id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT(user_id) DO NOTHING',[randomUUID(),body.userId,role.id]);
    });
  }

  profileEffects(body: {operationId:string;userId:string;fillPhone?:string;setPhone?:string|null}) {
    return this.effect(body.operationId,{kind:'profile-effects',userId:body.userId,fillPhone:body.fillPhone??null,setPhone:body.setPhone??null,hasSetPhone:body.setPhone!==undefined},async tx=> {
      const changed = await tx.query(`UPDATE users SET phone=CASE WHEN $2 THEN $3
        WHEN nullif(trim(phone),'') IS NULL THEN coalesce($4,phone) ELSE phone END,updated_at=now()
        WHERE id=$1 AND NOT deleted RETURNING id`,[body.userId,body.setPhone!==undefined,body.setPhone?.trim()||null,body.fillPhone?.trim()||null]);
      if (!changed.rowCount) throw new NotFoundException('Không tìm thấy tài khoản.');
    });
  }
}
