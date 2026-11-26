import { Transform } from "class-transformer";
import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";
export const STAFF_ROLES = [
  "MANAGEMENT",
  "ACCOUNTANT",
  "RECEPTIONIST",
  "SECURITY",
  "TECHNICIAN",
] as const;
export class CreateStaffAccountDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName!: string;
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(255)
  email!: string;
  @IsIn(STAFF_ROLES) role!: string;
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID("4", { each: true })
  buildingIds?: string[];
}
export class UpdateStaffAccountDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName?: string;
  @IsOptional() @IsIn(STAFF_ROLES) role?: string;
}
export class UpdateStaffStatusDto {
  @IsIn(["ACTIVE", "INACTIVE", "LOCKED"]) status!: string;
}
