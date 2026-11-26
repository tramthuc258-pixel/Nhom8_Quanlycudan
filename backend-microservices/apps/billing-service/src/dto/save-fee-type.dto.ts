import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export class SaveFeeTypeDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsIn(['fixed', 'by_area', 'by_quantity'])
  calculationType!: 'fixed' | 'by_area' | 'by_quantity';

  @IsInt()
  @Min(1)
  @Max(999999999)
  defaultUnitPrice!: number;

  @IsBoolean()
  isActive!: boolean;
}

export class CreateFeeTypeDto extends SaveFeeTypeDto {
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value)
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,29}$/)
  code!: string;
}
