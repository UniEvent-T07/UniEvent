import { Module } from '@nestjs/common';
import { ProposalsController } from './proposals.controller.js';
import { ProposalsService } from './proposals.service.js';
import { PublicEventsController } from './public-events.controller.js';

@Module({
  controllers: [ProposalsController, PublicEventsController],
  providers: [ProposalsService],
  exports: [ProposalsService],
})
export class ProposalsModule {}
