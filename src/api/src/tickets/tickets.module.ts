import { Module } from '@nestjs/common';
import { AuditService } from '../audit.service.js';
import {
  LocalMailAdapter,
  MAIL_ADAPTER_PORT,
} from './mail-adapter.port.js';
import { MyTicketsController } from './my-tickets.controller.js';
import { MyTicketsService } from './my-tickets.service.js';
import { TicketIssuanceService } from './ticket-issuance.service.js';
import { TicketQrService } from './ticket-qr.service.js';

@Module({
  controllers: [MyTicketsController],
  providers: [
    AuditService,
    TicketQrService,
    LocalMailAdapter,
    {
      provide: MAIL_ADAPTER_PORT,
      useExisting: LocalMailAdapter,
    },
    TicketIssuanceService,
    MyTicketsService,
  ],
  exports: [
    TicketQrService,
    TicketIssuanceService,
    MyTicketsService,
    MAIL_ADAPTER_PORT,
    LocalMailAdapter,
  ],
})
export class TicketsModule {}
