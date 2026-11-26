import {
  Body,
  Controller,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import type { AuthenticatedUser } from '../auth/auth.types';
import { Roles, AuthGuard as BillingAuthGuard, RolesGuard } from '../../../../libs/common/src/auth';
import { RoleCode } from '../generated/prisma/client';
import { CreateInvoiceDto } from '../dto/create-invoice.dto';
import { SubmitPaymentDto } from '../dto/submit-payment.dto';
import { RejectPaymentDto } from '../dto/reject-payment.dto';
import { CreateVnpayPaymentDto } from '../dto/create-vnpay-payment.dto';
import { InvoicesService } from '../services/invoices.service';
import { VnpayService } from '../services/vnpay.service';
import { BillingInvoiceLocks } from '../database/invoice-locks';

type AuthenticatedRequest = Request & { user: AuthenticatedUser };

@Controller('invoices')
@UseGuards(BillingAuthGuard, RolesGuard)
export class InvoicesController {
  constructor(
    private readonly invoicesService: InvoicesService,
    private readonly vnpayService: VnpayService,
    @Optional() private readonly invoiceLocks?: BillingInvoiceLocks,
  ) {}

  @Get()
  findAll(@Req() request: AuthenticatedRequest): Promise<object> {
    return this.invoicesService.findAll(request.user);
  }

  @Get('fee-types')
  @Roles(RoleCode.ADMIN, RoleCode.MANAGEMENT, RoleCode.ACCOUNTANT)
  findFeeTypes(): Promise<object> {
    return this.invoicesService.findFeeTypes();
  }

  @Get('unbilled-services')
  @Roles(RoleCode.ADMIN, RoleCode.ACCOUNTANT)
  findUnbilledServices(@Req() request: AuthenticatedRequest): Promise<object> {
    return this.invoicesService.findUnbilledServices(request.user);
  }

  @Get('payment-options')
  paymentOptions(): object {
    return this.invoicesService.paymentOptions();
  }

  @Get(':id')
  detail(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<object> {
    return this.invoicesService.findDetail(id, request.user);
  }

  @Post()
  @Roles(RoleCode.ADMIN, RoleCode.ACCOUNTANT)
  create(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateInvoiceDto,
  ): Promise<object> {
    return this.invoicesService.create(request.user, dto);
  }

  @Patch(':id/publish')
  @Roles(RoleCode.ADMIN, RoleCode.ACCOUNTANT)
  publish(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<object> {
    return this.mutate(id, () =>
      this.invoicesService.publish(id, request.user),
    );
  }

  @Post(':id/payment-submission')
  @Roles(RoleCode.RESIDENT)
  submitPayment(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitPaymentDto,
  ): Promise<object> {
    return this.mutate(id, () =>
      this.invoicesService.submitPayment(id, request.user, dto),
    );
  }

  @Post(':id/vnpay/create')
  @Roles(RoleCode.RESIDENT)
  createVnpayPayment(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateVnpayPaymentDto,
  ): Promise<object> {
    return this.mutate(id, () =>
      this.vnpayService.createPaymentUrl(
        id,
        request.user,
        request.ip ?? '127.0.0.1',
        dto?.returnPlatform,
      ),
    );
  }

  @Patch(':id/payment-confirm')
  @Roles(RoleCode.ADMIN, RoleCode.ACCOUNTANT)
  confirmPayment(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<object> {
    return this.mutate(id, () =>
      this.invoicesService.confirmPayment(id, request.user),
    );
  }

  @Patch(':id/payment-reject')
  @Roles(RoleCode.ADMIN, RoleCode.ACCOUNTANT)
  rejectPayment(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectPaymentDto,
  ): Promise<object> {
    return this.mutate(id, () =>
      this.invoicesService.rejectPayment(id, request.user, dto),
    );
  }

  @Patch(':id/cancel')
  @Roles(RoleCode.ADMIN, RoleCode.ACCOUNTANT)
  cancel(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<object> {
    return this.mutate(id, () => this.invoicesService.cancel(id, request.user));
  }

  private mutate(id: string, task: () => Promise<object>): Promise<object> {
    return this.invoiceLocks ? this.invoiceLocks.run(id, task) : task();
  }
}
