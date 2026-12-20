import { AuthModule } from '../auth/auth.module.js';
import { Module } from '@nestjs/common';
import { TicketIssuanceService } from '../tickets/ticket-issuance.service.js';
import { TicketsModule } from '../tickets/tickets.module.js';
import {
  ConfiguredPaymentProvider,
  MockPaymentAdapter,
  PAYMENT_PROVIDER_PORT,
  SePayGatewayAdapter,
} from './payment-provider.port.js';
import { ReservationsController } from './reservations.controller.js';
import { ReservationsService } from './reservations.service.js';
import {
  DefaultFreeTicketIssuanceService,
  TICKET_ISSUANCE_PORT,
} from './ticket-issuance.port.js';

@Module({
  imports: [TicketsModule, AuthModule],
  controllers: [ReservationsController],
  providers: [
    MockPaymentAdapter,
    SePayGatewayAdapter,
    ConfiguredPaymentProvider,
    {
      provide: PAYMENT_PROVIDER_PORT,
      useExisting: ConfiguredPaymentProvider,
    },
    DefaultFreeTicketIssuanceService,
    {
      provide: TICKET_ISSUANCE_PORT,
      useExisting: TicketIssuanceService,
    },
    ReservationsService,
  ],
  exports: [
    ReservationsService,
    PAYMENT_PROVIDER_PORT,
    TICKET_ISSUANCE_PORT,
    MockPaymentAdapter,
    DefaultFreeTicketIssuanceService,
  ],
})
export class ReservationsModule {}
