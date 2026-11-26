import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { RoleCode } from '../contracts/auth.types';
import { minutes, Throttle } from '@nestjs/throttler';
import { AuthService } from '../services/auth.service';
import type {
  AuthenticatedUser,
  AuthResponse,
  ForgotPasswordResponse,
  RegistrationOtpResponse,
} from '../contracts/auth.types';
import { Roles } from '../auth/roles.decorator';
import { LoginDto } from '../dto/login.dto';
import { RegisterDto } from '../dto/register.dto';
import { ChangePasswordDto } from '../dto/change-password.dto';
import { UpdateProfileDto } from '../dto/update-profile.dto';
import { ForgotPasswordDto } from '../dto/forgot-password.dto';
import { ResetPasswordDto } from '../dto/reset-password.dto';
import { VerifyRegistrationDto } from '../dto/verify-registration.dto';
import { RefreshTokenDto } from '../dto/refresh-token.dto';
import { JwtAuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}
  @Post('register')
  @Throttle({ default: { limit: 3, ttl: minutes(15) } })
  register(
    @Body()
    dto: RegisterDto,
  ): Promise<RegistrationOtpResponse> {
    return this.authService.requestRegistrationOtp(dto);
  }
  @Post('register/verify')
  @Throttle({ default: { limit: 10, ttl: minutes(15) } })
  @HttpCode(HttpStatus.OK)
  verifyRegistration(
    @Body()
    dto: VerifyRegistrationDto,
  ): Promise<AuthResponse> {
    return this.authService.verifyRegistrationOtp(dto);
  }
  @Post('login')
  @Throttle({ default: { limit: 8, ttl: minutes(15) } })
  @HttpCode(HttpStatus.OK)
  login(
    @Body()
    dto: LoginDto,
  ): Promise<AuthResponse> {
    return this.authService.login(dto);
  }
  @Post('refresh')
  @Throttle({ default: { limit: 20, ttl: minutes(15) } })
  @HttpCode(HttpStatus.OK)
  refresh(
    @Body()
    dto: RefreshTokenDto,
  ): Promise<AuthResponse> {
    return this.authService.refresh(dto.refreshToken);
  }
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(
    @Body()
    dto: RefreshTokenDto,
  ): Promise<void> {
    return this.authService.logout(dto.refreshToken);
  }
  @Post('forgot-password')
  @Throttle({ default: { limit: 3, ttl: minutes(15) } })
  @HttpCode(HttpStatus.OK)
  forgotPassword(
    @Body()
    dto: ForgotPasswordDto,
  ): Promise<ForgotPasswordResponse> {
    return this.authService.requestPasswordReset(dto);
  }
  @Post('reset-password')
  @Throttle({ default: { limit: 6, ttl: minutes(15) } })
  @HttpCode(HttpStatus.NO_CONTENT)
  resetPassword(
    @Body()
    dto: ResetPasswordDto,
  ): Promise<void> {
    return this.authService.resetPassword(dto);
  }
  @Get('profile')
  @UseGuards(JwtAuthGuard)
  profile(
    @Req()
    request: AuthenticatedRequest,
  ): Promise<AuthenticatedUser> {
    return this.authService.publicProfile(request.user);
  }
  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  updateProfile(
    @Req()
    request: AuthenticatedRequest,
    @Body()
    dto: UpdateProfileDto,
  ): Promise<AuthenticatedUser> {
    return this.authService.updateProfile(request.user.id, dto);
  }
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  changePassword(
    @Req()
    request: AuthenticatedRequest,
    @Body()
    dto: ChangePasswordDto,
  ): Promise<AuthResponse> {
    return this.authService.changePassword(request.user.id, dto);
  }
  @Get('admin-check')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleCode.ADMIN)
  adminCheck(
    @Req()
    request: AuthenticatedRequest,
  ): object {
    return {
      message: 'Bạn có quyền quản trị viên.',
      user: request.user,
    };
  }
}
