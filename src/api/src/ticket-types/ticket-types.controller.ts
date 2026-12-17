import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '../../generated/prisma/client.js';
import { Public, Roles } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import type { TicketTypeInputPayload } from './ticket-type.rules.js';
import { verifyTicketTypesOrigin } from './ticket-types.clock.js';
import { TicketTypesService } from './ticket-types.service.js';

@Controller('events')
export class PublicTicketTypesController {
  constructor(
    @Inject(TicketTypesService)
    private readonly ticketTypes: TicketTypesService,
  ) {}

  @Public()
  @Get(':eventId/ticket-types')
  @Header('Cache-Control', 'no-store')
  getPublicTicketTypes(@Param('eventId') eventId: string) {
    return this.ticketTypes.getPublicEventTicketTypes(eventId);
  }
}

@Controller('organiser/events')
export class OrganiserTicketTypesController {
  constructor(
    @Inject(TicketTypesService)
    private readonly ticketTypes: TicketTypesService,
    @Inject(ConfigService)
    private readonly config: ConfigService,
  ) {}

  @Get(':eventId/ticket-types')
  @Roles(Role.ORGANISER)
  @Header('Cache-Control', 'no-store')
  listForEvent(
    @Param('eventId') eventId: string,
    @Req() request: SessionRequest,
  ) {
    if (!request.sessionUser) {
      throw new UnauthorizedException();
    }
    return this.ticketTypes.listOrganiserEventTicketTypes(
      request.sessionUser,
      eventId,
    );
  }

  @Post(':eventId/ticket-types')
  @Roles(Role.ORGANISER)
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  createForEvent(
    @Param('eventId') eventId: string,
    @Body() body: TicketTypeInputPayload,
    @Req() request: SessionRequest,
  ) {
    verifyTicketTypesOrigin(request, this.config);
    if (!request.sessionUser) {
      throw new UnauthorizedException();
    }
    return this.ticketTypes.createTicketType(request.sessionUser, eventId, body);
  }

  @Patch(':eventId/ticket-types/:ticketTypeId')
  @Roles(Role.ORGANISER)
  @Header('Cache-Control', 'no-store')
  updateForEvent(
    @Param('eventId') eventId: string,
    @Param('ticketTypeId') ticketTypeId: string,
    @Body() body: Partial<TicketTypeInputPayload>,
    @Req() request: SessionRequest,
  ) {
    verifyTicketTypesOrigin(request, this.config);
    if (!request.sessionUser) {
      throw new UnauthorizedException();
    }
    return this.ticketTypes.updateTicketType(
      request.sessionUser,
      eventId,
      ticketTypeId,
      body,
    );
  }
}
