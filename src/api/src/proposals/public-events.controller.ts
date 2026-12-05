import { Controller, Get, Header, Inject, Param } from '@nestjs/common';
import { ProposalsService } from './proposals.service.js';

@Controller('events')
export class PublicEventsController {
  constructor(
    @Inject(ProposalsService) private readonly proposals: ProposalsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  listPublishedEvents() {
    return this.proposals.listPublicEvents();
  }

  @Get(':eventId')
  @Header('Cache-Control', 'no-store')
  getPublishedEvent(@Param('eventId') eventId: string) {
    return this.proposals.getPublicEvent(eventId);
  }
}
