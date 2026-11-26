import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard, Roles, RolesGuard } from '../../../../libs/common/src/auth';
import { RoleCode } from '../generated/prisma/client';
import { CreateFeeTypeDto, SaveFeeTypeDto } from '../dto/save-fee-type.dto';
import { FeeTypesService } from '../services/fee-types.service';

@Controller('invoices/fee-types')
@UseGuards(AuthGuard, RolesGuard)
@Roles(RoleCode.ADMIN)
export class FeeTypesController {
  constructor(private readonly fees: FeeTypesService) {}

  @Get('catalog')
  catalog() { return this.fees.catalog(); }

  @Post()
  create(@Body() dto: CreateFeeTypeDto) { return this.fees.create(dto); }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveFeeTypeDto) {
    return this.fees.update(id, dto);
  }
}
