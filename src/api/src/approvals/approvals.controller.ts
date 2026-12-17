import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '../../generated/prisma/client.js';
import { Roles } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import { verifyRequestOrigin } from '../events/origin-check.js';
import { ApprovalsService } from './approvals.service.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Controller('reviews')
export class ApprovalsController {
  constructor(
    @Inject(ApprovalsService) private readonly approvals: ApprovalsService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Get('units')
  @Roles(Role.APPROVER)
  @Header('Cache-Control', 'no-store')
  listUnits(@Req() request: SessionRequest) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.approvals.listMyApprovalUnits(request.sessionUser);
  }

  @Get('queue')
  @Roles(Role.APPROVER)
  @Header('Cache-Control', 'no-store')
  listQueue(
    @Req() request: SessionRequest,
    @Query('approvalUnitId') approvalUnitId?: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.approvals.listQueue(
      request.sessionUser,
      typeof approvalUnitId === 'string' && approvalUnitId.trim().length > 0
        ? approvalUnitId.trim()
        : undefined,
    );
  }

  @Get('history')
  @Roles(Role.APPROVER)
  @Header('Cache-Control', 'no-store')
  searchHistory(
    @Req() request: SessionRequest,
    @Query('q') query?: string,
    @Query('approvalUnitId') approvalUnitId?: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.approvals.searchHistory(
      request.sessionUser,
      query,
      typeof approvalUnitId === 'string' && approvalUnitId.trim().length > 0
        ? approvalUnitId.trim()
        : undefined,
    );
  }

  @Get(':eventId')
  @Roles(Role.APPROVER)
  @Header('Cache-Control', 'no-store')
  getDetail(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.approvals.getReviewDetail(request.sessionUser, eventId);
  }

  @Get(':eventId/history')
  @Roles(Role.APPROVER)
  @Header('Cache-Control', 'no-store')
  getEventHistory(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.approvals.getEventReviewHistory(request.sessionUser, eventId);
  }

  @Post(':eventId/decisions')
  @Roles(Role.APPROVER)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  recordDecision(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
    @Body() body: unknown,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    verifyRequestOrigin(request, this.config);
    if (!isPlainObject(body)) {
      throw new BadRequestException('Request body must be a JSON object.');
    }
    return this.approvals.recordDecision(request.sessionUser, eventId, body);
  }
}
