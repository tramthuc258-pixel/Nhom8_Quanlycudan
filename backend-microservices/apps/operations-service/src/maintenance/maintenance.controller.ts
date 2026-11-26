import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { CurrentUser } from "../../../../libs/common/src/auth";
import type { Actor as AuthenticatedUser } from "../../../../libs/contracts/src/index";
import { AuthGuard as JwtAuthGuard } from "../../../../libs/common/src/auth";
import { CreateMaintenanceDto } from "./create-maintenance.dto";
import { MaintenanceService } from "./maintenance.service";
import {
  AssignMaintenanceDto,
  RespondMaintenanceDto,
  UpdateMaintenanceStatusDto,
} from "./maintenance-action.dto";

@Controller("maintenance-requests")
@UseGuards(JwtAuthGuard)
export class MaintenanceController {
  constructor(private readonly service: MaintenanceService) {}

  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser): Promise<object> {
    return this.service.findAll(user);
  }

  @Get(":id")
  findOne(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<object> {
    return this.service.findOne(id, user);
  }

  @Get(":id/assignees")
  findAssignees(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<object> {
    return this.service.findAssignees(id, user);
  }

  @Patch(":id/assign")
  assign(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AssignMaintenanceDto,
  ): Promise<object> {
    return this.service.assign(id, user, dto);
  }

  @Patch(":id/status")
  updateStatus(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateMaintenanceStatusDto,
  ): Promise<object> {
    return this.service.updateStatus(id, user, dto);
  }

  @Patch(":id/resident-response")
  respondToResult(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RespondMaintenanceDto,
  ): Promise<object> {
    return this.service.respondToResult(id, user, dto);
  }

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateMaintenanceDto,
  ): Promise<object> {
    return this.service.create(user, dto);
  }
}
