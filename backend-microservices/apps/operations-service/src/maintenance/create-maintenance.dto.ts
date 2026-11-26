import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";

export class CreateMaintenanceDto {
  @IsUUID()
  apartmentId!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MinLength(5)
  @MaxLength(200)
  title!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MinLength(15)
  @MaxLength(5000)
  description!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(255)
  location!: string;

  @IsIn([
    "ELECTRICAL",
    "PLUMBING",
    "ELEVATOR",
    "COMMON_AREA",
    "SECURITY",
    "OTHER",
  ])
  category!: string;

  @IsIn(["LOW", "NORMAL", "HIGH", "URGENT"])
  priority!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsUrl({}, { each: true })
  imageUrls?: string[];
}
