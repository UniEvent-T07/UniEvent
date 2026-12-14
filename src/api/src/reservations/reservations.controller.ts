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
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { Role } from '../../generated/prisma/client.js';
import { Roles } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import { verifyRequestOrigin } from '../events/origin-check.js';
import { ReservationsService } from './reservations.service.js';

@Controller('reservations')
@Roles(Role.ATTENDEE)
export class ReservationsController {
  constructor(
    @Inject(ReservationsService)
    private readonly reservations: ReservationsService,
    @Inject(ConfigService)
    private readonly config: ConfigService,
  ) {}

  @Post()
  async createReservation(
    @Req() request: SessionRequest,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    const result = await this.reservations.createReservation(
      request.sessionUser,
      body,
    );
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result;
  }

  @Get()
  listMyReservations(@Req() request: SessionRequest) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.reservations.listMyReservations(request.sessionUser);
  }

  @Get(':reservationId')
  getReservation(
    @Req() request: SessionRequest,
    @Param('reservationId') reservationId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.reservations.getReservation(request.sessionUser, reservationId);
  }

  @Post(':reservationId/checkout')
  @HttpCode(HttpStatus.OK)
  prepareCheckout(
    @Req() request: SessionRequest,
    @Param('reservationId') reservationId: string,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.reservations.prepareCheckout(
      request.sessionUser,
      reservationId,
    );
  }
}
