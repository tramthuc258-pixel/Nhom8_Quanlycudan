import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsDefined, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AuthGuard, InternalGuard, Roles, RolesGuard } from '../../../libs/common/src/auth';
import { AuditEventDto } from './dto/audit-event.dto';
import { FindAuditLogsDto } from './dto/find-audit-logs.dto';
import { AuditService } from './audit.service';
class PrepareDto {@IsDefined() @ValidateNested() @Type(()=>AuditEventDto) event!:AuditEventDto;}
class CompleteDto {
 @IsUUID() eventId!:string;
 @IsInt() @Min(0) @Max(599) statusCode!:number;
 @IsOptional() @IsString() @MaxLength(100) targetId?:string|null;
}
@Controller('audit-logs')
@UseGuards(AuthGuard,RolesGuard)
@Roles('ADMIN')
export class AuditController {
 constructor(private readonly service:AuditService) {}
 @Get() list(@Query() query:FindAuditLogsDto){return this.service.findAll(query);}
}
@Controller('internal/communication/audit')
@UseGuards(InternalGuard)
export class InternalAuditController {
 constructor(private readonly service:AuditService) {}
 @Post('prepare') prepare(@Body() dto:PrepareDto){return this.service.prepare(dto.event);}
 @Post('complete') complete(@Body() dto:CompleteDto){return this.service.complete(dto);}
}
