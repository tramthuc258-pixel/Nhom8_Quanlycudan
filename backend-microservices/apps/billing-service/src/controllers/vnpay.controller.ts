import {
  Controller,
  Get,
  Header,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';

import { VnpayService } from '../services/vnpay.service';

type VnpayQuery = Record<string, string | string[] | undefined>;

@Controller('payments/vnpay')
export class VnpayController {
  constructor(private readonly vnpay: VnpayService) {}

  @Get('ipn')
  async ipn(@Query() query: VnpayQuery): Promise<object> {
    try {
      const { RspCode, Message } = await this.vnpay.processCallback(query);
      return { RspCode, Message };
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error;
      return {
        RspCode: '99',
        Message: 'Payment is being processed. Retry later.',
      };
    }
  }

  @Get('return')
  @Header('content-type', 'text/html; charset=utf-8')
  async returnPage(@Query() query: VnpayQuery): Promise<string> {
    const result = await this.vnpay.processReturn(query);
    return this.vnpay.renderReturnPage(result);
  }
}
