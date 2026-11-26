import { Controller, Get, UseGuards } from '@nestjs/common';
import { Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedUser } from './contracts/auth.types';
import { JwtAuthGuard } from './auth/auth.guard';

@Controller(['micro/auth','auth'])
export class AuthInternalController {
  @Get('verify')
  @UseGuards(JwtAuthGuard)
  verify(@Req() request: Request & { user: AuthenticatedUser }): object {
    return { valid: true, user: request.user };
  }
}
