import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import { Webhook } from '../auth/authorization.js';
import { PaymentIpnService } from './payment-ipn.service.js';

/**
 * Server-to-server SePay Payment Gateway IPN endpoint (FR-F06-01, ADR-003, ADR-004).
 * Uses `@Webhook()` so SessionGuard exempts only this server-to-server handler from browser
 * session cookies and `Origin` checks while `PaymentIpnService` independently verifies `X-Secret-Key`.
 */
@Controller('payments/sepay')
export class PaymentsController {
  constructor(
    @Inject(PaymentIpnService)
    private readonly ipnService: PaymentIpnService,
  ) {}

  @Post('ipn')
  @Webhook()
  @HttpCode(HttpStatus.OK)
  handleSePayIpn(
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() body: unknown,
  ) {
    return this.ipnService.processSePayIpn(headers, body);
  }
}
