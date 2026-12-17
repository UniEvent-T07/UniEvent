import { Public } from '../auth/authorization.js';
import { Controller, Get, Header, Inject, Param } from '@nestjs/common';
import { ProposalsService } from './proposals.service.js';

@Controller('events')
export class PublicEventsController {
  constructor(
    @Inject(ProposalsService) private readonly proposals: ProposalsService,
  ) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'no-store')
  listPublishedEvents() {
    return this.proposals.listPublicEvents();
  }

  @Public()
  @Get(':eventId')
  @Header('Cache-Control', 'no-store')
  getPublishedEvent(@Param('eventId') eventId: string) {
    return this.proposals.getPublicEvent(eventId);
  }
}
