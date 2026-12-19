import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ApprovalsModule } from './approvals/approvals.module.js';
import { AttendanceModule } from './attendance/attendance.module.js';
import { AuthModule } from './auth/auth.module.js';
import { EventsSharedModule } from './events/events-shared.module.js';
import { PrismaModule } from './prisma.module.js';
import { ProposalsModule } from './proposals/proposals.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { ReservationsModule } from './reservations/reservations.module.js';
import { TicketTypesModule } from './ticket-types/ticket-types.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    PrismaModule,
    EventsSharedModule,
    AuthModule,
    ProposalsModule,
    ApprovalsModule,
    TicketTypesModule,
    ReportsModule,
    ReservationsModule,
    AttendanceModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
