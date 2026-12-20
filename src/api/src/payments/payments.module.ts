import { Module } from '@nestjs/common';
import { AuditService } from '../audit.service.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import { PaymentExceptionsController } from './payment-exceptions.controller.js';
import { PaymentExceptionsService } from './payment-exceptions.service.js';
import { PaymentIpnService } from './payment-ipn.service.js';
import { PaymentsController } from './payments.controller.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [TicketsModule, AuthModule],
  controllers: [PaymentsController, PaymentExceptionsController],
  providers: [AuditService, PaymentIpnService, PaymentExceptionsService],
  exports: [PaymentIpnService, PaymentExceptionsService],
})
export class PaymentsModule {}
