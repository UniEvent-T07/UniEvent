import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import { PaymentIpnService } from './payment-ipn.service.js';

/**
 * Server-to-server SePay Payment Gateway IPN endpoint (FR-F06-01, ADR-003, ADR-004).
 * Uses independent `X-Secret-Key` verification inside `PaymentIpnService` instead of browser session cookies.
 * Note for F01 PR #141 integration: mark as public/webhook route exempt from browser `Origin` CSRF check.
 */
@Controller('payments/sepay')
export class PaymentsController {
  constructor(
    @Inject(PaymentIpnService)
    private readonly ipnService: PaymentIpnService,
  ) {}

  @Post('ipn')
  @HttpCode(HttpStatus.OK)
  handleSePayIpn(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ) {
    return this.ipnService.processSePayIpn(headers, body);
  }
}
