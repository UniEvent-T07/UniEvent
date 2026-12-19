import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '../../generated/prisma/client.js';
import { Roles } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import { verifyRequestOrigin } from '../events/origin-check.js';
import { MyTicketsService } from './my-tickets.service.js';

@Controller('my-tickets')
export class MyTicketsController {
  constructor(
    @Inject(MyTicketsService) private readonly myTickets: MyTicketsService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Get()
  @Roles(Role.ATTENDEE)
  @Header('Cache-Control', 'no-store')
  listMyTickets(@Req() request: SessionRequest) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.myTickets.listMyTickets(request.sessionUser);
  }

  @Get(':ticketId')
  @Roles(Role.ATTENDEE)
  @Header('Cache-Control', 'no-store')
  getMyTicket(
    @Req() request: SessionRequest,
    @Param('ticketId') ticketId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.myTickets.getMyTicket(request.sessionUser, ticketId);
  }

  @Post('reservations/:reservationId/report-payment')
  @Roles(Role.ATTENDEE)
  @HttpCode(HttpStatus.CREATED)
  reportPaymentWithoutIpn(
    @Req() request: SessionRequest,
    @Param('reservationId') reservationId: string,
    @Body() body: unknown,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.myTickets.reportPaymentWithoutIpn(
      request.sessionUser,
      reservationId,
      body,
    );
  }
}
