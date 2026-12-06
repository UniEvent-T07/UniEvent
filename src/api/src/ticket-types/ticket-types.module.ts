import { Module } from '@nestjs/common';
import { TicketTypesClock } from './ticket-types.clock.js';
import {
  OrganiserTicketTypesController,
  PublicTicketTypesController,
} from './ticket-types.controller.js';
import { TicketTypesService } from './ticket-types.service.js';

@Module({
  controllers: [PublicTicketTypesController, OrganiserTicketTypesController],
  providers: [TicketTypesClock, TicketTypesService],
  exports: [TicketTypesService, TicketTypesClock],
})
export class TicketTypesModule {}
