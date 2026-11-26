import { IsIn, IsOptional } from 'class-validator';

export class CreateVnpayPaymentDto {
  @IsOptional()
  @IsIn(['WEB', 'ANDROID'])
  returnPlatform?: 'WEB' | 'ANDROID';
}
