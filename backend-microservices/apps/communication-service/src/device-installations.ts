import { Body, Controller, Get, Injectable, Patch, Post, UseGuards } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { CurrentUser, AuthGuard } from '../../../libs/common/src/auth';
import type { Actor as AuthenticatedUser } from '../../../libs/contracts/src';
import { DatabaseService } from '../../../libs/common/src/database/database.service';

export class DeviceTokenDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @MinLength(20) @MaxLength(4096) firebaseToken!: string;
}
export class SaveDeviceDto extends DeviceTokenDto {
  @IsIn(['ANDROID','IOS','WEB']) platform!: string;
  @IsOptional() @IsString() @MaxLength(150) deviceName?: string;
}
const deviceColumns = `id,lower(platform) AS platform,device_name AS "deviceName",is_active AS "isActive",
last_seen_at AS "lastSeenAt",created_at AS "createdAt"`;

@Injectable()
export class DeviceInstallationsRepository {
  constructor(private readonly db: DatabaseService) {}

  async save(userId: string, dto: SaveDeviceDto): Promise<object> {
    const { rows } = await this.db.query(`INSERT INTO device_installations(id,user_id,firebase_token,platform,device_name)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(firebase_token) DO UPDATE SET user_id=EXCLUDED.user_id,
      platform=EXCLUDED.platform,device_name=EXCLUDED.device_name,is_active=true,last_seen_at=clock_timestamp(),updated_at=clock_timestamp()
      RETURNING ${deviceColumns}`, [randomUUID(), userId, dto.firebaseToken, dto.platform, dto.deviceName?.trim() || null]);
    return rows[0];
  }
  async mine(userId: string): Promise<object> {
    const { rows } = await this.db.query(`SELECT ${deviceColumns} FROM device_installations
      WHERE user_id=$1 ORDER BY is_active DESC,last_seen_at DESC`, [userId]);
    return { items: rows };
  }
  async deactivate(userId: string, token: string): Promise<object> {
    const result = await this.db.query(`UPDATE device_installations SET is_active=false,last_seen_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE user_id=$1 AND firebase_token=$2 AND is_active`, [userId, token]);
    return { success: true, updated: result.rowCount ?? 0 };
  }
  async disableUsers(userIds: string[]): Promise<object> {
    const users=[...new Set(userIds)].sort();
    return this.db.transaction(async tx => {
      const result=await tx.query(`UPDATE device_installations SET is_active=false,updated_at=clock_timestamp()
        WHERE user_id=ANY($1::uuid[]) AND is_active`,[users]);
      return {success:true,updated:result.rowCount ?? 0};
    });
  }
}

@Controller(['device-installations','micro/device-installations'])
@UseGuards(AuthGuard)
export class DeviceInstallationsController {
  constructor(private readonly devices: DeviceInstallationsRepository) {}
  @Post() save(@CurrentUser() user: AuthenticatedUser, @Body() dto: SaveDeviceDto) {
    return this.devices.save(user.id,dto);
  }
  @Get('me') mine(@CurrentUser() user: AuthenticatedUser) { return this.devices.mine(user.id); }
  @Patch('deactivate') deactivate(@CurrentUser() user: AuthenticatedUser, @Body() dto: DeviceTokenDto) {
    return this.devices.deactivate(user.id,dto.firebaseToken);
  }
}
