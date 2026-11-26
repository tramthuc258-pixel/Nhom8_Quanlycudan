import { Type } from "class-transformer";
import {
  IsDateString,
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
class AuditActorDto {
  @IsUUID() id!: string;
  @IsString() @MaxLength(150) fullName!: string;
  @IsString() @MaxLength(255) email!: string;
}
export class AuditEventDto {
  @IsUUID() eventId!: string;
  @IsIn(["legacy-api", "api-gateway"]) producer!: "legacy-api" | "api-gateway";
  @IsDefined()
  @ValidateNested()
  @Type(() => AuditActorDto)
  actor!: AuditActorDto;
  @IsIn(["POST", "PATCH", "PUT", "DELETE"]) action!:
    "POST" | "PATCH" | "PUT" | "DELETE";
  @IsString() @MaxLength(100) resource!: string;
  @IsOptional() @IsString() @MaxLength(100) targetId?: string | null;
  @IsString() @MaxLength(500) path!: string;
  @IsInt() @Min(0) @Max(599) statusCode!: number;
  @IsOptional() @IsObject() metadata?: Record<string, unknown> | null;
  @IsOptional() @IsString() @MaxLength(64) ipAddress?: string | null;
  @IsDateString() createdAt!: string;
}
