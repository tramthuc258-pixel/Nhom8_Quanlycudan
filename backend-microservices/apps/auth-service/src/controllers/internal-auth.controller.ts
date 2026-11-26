import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { AuthConnectorGuard } from '../auth/auth-connector';
import { IdentityRegistry } from '../integrations/identity-registry.service';

class ActorDto { @IsUUID() userId!: string; }
class LookupDto {
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(5000) @IsUUID(undefined,{each:true}) ids?: string[];
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(5000) @IsEmail({}, {each:true}) emails?: string[];
  @IsOptional() @IsString() @MaxLength(150) search?: string;
  @IsOptional() @IsIn(['ACTIVE','INACTIVE','LOCKED']) status?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsIn(['ADMIN','RESIDENT','MANAGEMENT','ACCOUNTANT','RECEPTIONIST','SECURITY','TECHNICIAN'],{each:true}) roleCodes?: string[];
  @IsOptional() @IsBoolean() includeInactive?: boolean;
}
class EffectDto extends ActorDto { @IsString() @MinLength(1) @MaxLength(200) operationId!: string; }
class ProfileEffectDto extends EffectDto {
  @IsOptional() @IsString() @Matches(/^[0-9+\s.-]{8,20}$/) fillPhone?: string;
  @IsOptional() @IsString() @Matches(/^[0-9+\s.-]{8,20}$/) setPhone?: string | null;
}
@Controller('internal/auth')
@UseGuards(AuthConnectorGuard)
@SkipThrottle()
export class InternalAuthController {
  constructor(private readonly registry: IdentityRegistry) {}
  @Post('actor') actor(@Body() dto: ActorDto) { return this.registry.actor(dto.userId); }
  @Post('users/lookup') users(@Body() dto: LookupDto) { return this.registry.users(dto); }
  @Post('staff/lookup') staff(@Body() dto: LookupDto) { return this.registry.staffLookup(dto); }
  @Post('roles/ensure-resident') resident(@Body() dto: EffectDto) { return this.registry.ensureResident(dto); }
  @Post('profile-effects') profile(@Body() dto: ProfileEffectDto) { return this.registry.profileEffects(dto); }
}
