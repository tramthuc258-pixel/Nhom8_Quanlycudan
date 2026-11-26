import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard } from "../auth/auth.guard";
import { RolesGuard } from "../auth/roles.guard";
import { Roles } from "../auth/roles.decorator";
import { RoleCode, type AuthenticatedUser } from "../contracts/auth.types";
import {
  CreateStaffAccountDto,
  UpdateStaffAccountDto,
  UpdateStaffStatusDto,
} from "../dto/staff-account.dto";
import { StaffAccountsService } from "../services/staff-accounts.service";
import type { Request } from "express";
@Controller("staff-building-assignments/staff")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(RoleCode.ADMIN)
export class StaffAccountsController {
  constructor(private readonly accounts: StaffAccountsService) {}
  @Get() list() {
    return this.accounts.findAll();
  }
  @Post() create(
    @Body() dto: CreateStaffAccountDto,
    @Req() request: Request & { user: AuthenticatedUser },
  ) {
    return this.accounts.create(dto, request.user.id);
  }
  @Patch(":id") update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffAccountDto,
  ) {
    return this.accounts.update(id, dto);
  }
  @Patch(":id/status") status(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffStatusDto,
  ) {
    return this.accounts.status(id, dto.status);
  }
  @Post(":id/reset-password") reset(@Param("id", ParseUUIDPipe) id: string) {
    return this.accounts.resetPassword(id);
  }
}
