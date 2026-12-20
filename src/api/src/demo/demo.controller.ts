import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Post,
  Req,
} from '@nestjs/common';
import { Authenticated, DemoSafe, Roles } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import { DemoService } from './demo.service.js';

@Controller('demo')
export class DemoController {
  constructor(@Inject(DemoService) private readonly demo: DemoService) {}

  @Get('status')
  @Authenticated()
  @DemoSafe(true)
  @Header('Cache-Control', 'no-store')
  status(@Req() request: SessionRequest) {
    return this.demo.status(request.sessionUser!);
  }

  @Post('reset')
  @Roles('ADMINISTRATOR')
  @DemoSafe(true)
  @Header('Cache-Control', 'no-store')
  reset(
    @Req() request: SessionRequest,
    @Body() body: { expectedRunId?: unknown; confirm?: unknown },
  ) {
    return this.demo.reset(
      request.sessionUser!,
      body?.expectedRunId,
      body?.confirm,
    );
  }
}
