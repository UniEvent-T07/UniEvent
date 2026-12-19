import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Module,
  Param,
  Post,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { Roles } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import { ReportsService } from './reports.service.js';

@Controller('reports')
class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  @Get()
  @Roles('ORGANISER')
  @Header('Cache-Control', 'private, no-store')
  list(@Req() req: SessionRequest) {
    return this.reports.list(req.sessionUser!.id);
  }

  @Get(':eventId')
  @Roles('ORGANISER')
  @Header('Cache-Control', 'private, no-store')
  dashboard(@Req() req: SessionRequest, @Param('eventId') eventId: string) {
    return this.reports.dashboard(req.sessionUser!.id, eventId);
  }

  @Post(':eventId/csv')
  @HttpCode(200)
  @Roles('ORGANISER')
  @Header('Cache-Control', 'private, no-store')
  async exportCsv(
    @Req() req: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    const bytes = await this.reports.exportCsv(req.sessionUser!.id, eventId);
    return new StreamableFile(bytes, {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="unievent.csv"',
    });
  }
}

@Module({ controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
