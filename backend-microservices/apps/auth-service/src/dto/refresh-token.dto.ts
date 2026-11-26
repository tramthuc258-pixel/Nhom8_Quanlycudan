import { IsNotEmpty, IsString, Matches } from 'class-validator';
export class RefreshTokenDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]+$/i, {
    message: 'Refresh token không đúng định dạng.',
  })
  refreshToken!: string;
}
