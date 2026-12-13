import { Module } from '@nestjs/common';
import { TICKET_TYPES_TX_HOOK, TicketTypesClock } from './ticket-types.clock.js';
import {
  OrganiserTicketTypesController,
  PublicTicketTypesController,
} from './ticket-types.controller.js';
import { TicketTypesService } from './ticket-types.service.js';

@Module({
  controllers: [PublicTicketTypesController, OrganiserTicketTypesController],
  providers: [
    TicketTypesClock,
    TicketTypesService,
    { provide: TICKET_TYPES_TX_HOOK, useValue: undefined },
  ],
  exports: [TicketTypesService, TicketTypesClock],
})
export class TicketTypesModule {}
