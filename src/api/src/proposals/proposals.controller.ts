import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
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
import { ProposalsService } from './proposals.service.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Controller('proposals')
@Roles(Role.ORGANISER)
export class ProposalsController {
  constructor(
    @Inject(ProposalsService) private readonly proposals: ProposalsService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Get('clubs')
  @Header('Cache-Control', 'no-store')
  listClubs(@Req() request: SessionRequest) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.proposals.listMyClubs(request.sessionUser);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  listProposals(
    @Req() request: SessionRequest,
    @Query('clubId') clubId?: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.proposals.listProposals(
      request.sessionUser,
      typeof clubId === 'string' && clubId.trim().length > 0
        ? clubId.trim()
        : undefined,
    );
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  createDraft(@Req() request: SessionRequest, @Body() body: unknown) {
    if (!request.sessionUser) throw new UnauthorizedException();
    verifyRequestOrigin(request, this.config);
    if (!isPlainObject(body)) {
      throw new BadRequestException('Request body must be a JSON object.');
    }
    return this.proposals.createDraft(request.sessionUser, body);
  }

  @Get(':eventId')
  @Header('Cache-Control', 'no-store')
  getProposal(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.proposals.getProposal(request.sessionUser, eventId);
  }

  @Get(':eventId/history')
  @Header('Cache-Control', 'no-store')
  getProposalHistory(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.proposals.getProposalHistory(request.sessionUser, eventId);
  }

  @Patch(':eventId')
  @Header('Cache-Control', 'no-store')
  updateDraft(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
    @Body() body: unknown,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    verifyRequestOrigin(request, this.config);
    if (!isPlainObject(body)) {
      throw new BadRequestException('Request body must be a JSON object.');
    }
    return this.proposals.updateDraft(request.sessionUser, eventId, body);
  }

  @Post(':eventId/submit')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  submitProposal(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    verifyRequestOrigin(request, this.config);
    return this.proposals.submitProposal(request.sessionUser, eventId);
  }

  @Post(':eventId/publish')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  publishProposal(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    verifyRequestOrigin(request, this.config);
    return this.proposals.publishProposal(request.sessionUser, eventId);
  }
}
