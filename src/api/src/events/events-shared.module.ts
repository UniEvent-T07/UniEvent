import { Global, Module } from '@nestjs/common';
import { ClockService } from './clock.service.js';
import { TX_HOOK } from './tx-hook.js';

@Global()
@Module({
  providers: [
    ClockService,
    { provide: TX_HOOK, useValue: undefined },
  ],
  exports: [ClockService, TX_HOOK],
})
export class EventsSharedModule {}
