import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role, ScopeType } from '../../generated/prisma/client.js';
import { Roles, Scope } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import { verifyRequestOrigin } from '../events/origin-check.js';
import { AttendanceService } from './attendance.service.js';

@Controller('attendance')
export class AttendanceController {
  constructor(
    @Inject(AttendanceService)
    private readonly attendance: AttendanceService,
    @Inject(ConfigService)
    private readonly config: ConfigService,
  ) {}

  @Get('events')
  @Roles(Role.CHECKER)
  listAssignedEvents(@Req() request: SessionRequest) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.attendance.listAssignedEvents(request.sessionUser);
  }

  @Get('events/:eventId')
  @Roles(Role.CHECKER)
  @Scope({ type: ScopeType.EVENT, param: 'eventId' })
  getScannerEvent(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.attendance.getScannerEvent(request.sessionUser, eventId);
  }

  @Post('events/:eventId/scan')
  @Roles(Role.CHECKER)
  @Scope({ type: ScopeType.EVENT, param: 'eventId' })
  @HttpCode(HttpStatus.OK)
  scanTicket(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
    @Body() body: unknown,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.attendance.scanTicket(request.sessionUser, eventId, body);
  }

  @Post('events/:eventId/reconcile')
  @Roles(Role.CHECKER)
  @Scope({ type: ScopeType.EVENT, param: 'eventId' })
  @HttpCode(HttpStatus.OK)
  reconcileTicketStatus(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
    @Body() body: unknown,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.attendance.reconcileTicketStatus(
      request.sessionUser,
      eventId,
      body,
    );
  }
}
