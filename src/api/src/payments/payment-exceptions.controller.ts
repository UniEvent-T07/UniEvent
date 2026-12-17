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
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '../../generated/prisma/client.js';
import { Roles } from '../auth/authorization.js';
import type { SessionRequest } from '../auth/session.service.js';
import { verifyRequestOrigin } from '../events/origin-check.js';
import { PaymentExceptionsService } from './payment-exceptions.service.js';

@Controller('payment-exceptions')
export class PaymentExceptionsController {
  constructor(
    @Inject(PaymentExceptionsService)
    private readonly exceptions: PaymentExceptionsService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}

  @Get()
  @Roles(Role.ADMINISTRATOR)
  @Header('Cache-Control', 'no-store')
  listExceptions(
    @Req() request: SessionRequest,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
    @Query('providerReference') providerReference?: string,
    @Query('invoiceCode') invoiceCode?: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.listExceptions({
      status,
      kind,
      providerReference,
      invoiceCode,
    });
  }

  @Post('reconcile-issuance')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(HttpStatus.OK)
  reconcileUnissuedConfirmed(@Req() request: SessionRequest) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.reconcileUnissuedConfirmedReservations();
  }

  @Get('revenue/:eventId')
  @Roles(Role.ADMINISTRATOR)
  @Header('Cache-Control', 'no-store')
  getEventRevenue(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.getEventRevenueSnapshot(eventId);
  }

  @Get(':id')
  @Roles(Role.ADMINISTRATOR)
  @Header('Cache-Control', 'no-store')
  getExceptionDetail(
    @Req() request: SessionRequest,
    @Param('id') id: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.getExceptionDetail(id);
  }

  @Post(':id/retry-issuance')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(HttpStatus.OK)
  retryIssuance(
    @Req() request: SessionRequest,
    @Param('id') id: string,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.retryIssuance(request.sessionUser, id);
  }

  @Post(':id/resend-email')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(HttpStatus.OK)
  resendEmail(
    @Req() request: SessionRequest,
    @Param('id') id: string,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.resendTicketEmailForException(
      request.sessionUser,
      id,
    );
  }

  @Post(':id/refund')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(HttpStatus.OK)
  recordExternalRefund(
    @Req() request: SessionRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.recordExternalRefund(request.sessionUser, id, body);
  }

  @Post('tickets/:ticketId/resend-email')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(HttpStatus.OK)
  resendEmailByTicketId(
    @Req() request: SessionRequest,
    @Param('ticketId') ticketId: string,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.resendTicketEmailByTicketId(
      request.sessionUser,
      ticketId,
    );
  }

  @Post('tickets/:ticketId/policy-review')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(HttpStatus.CREATED)
  recordIssuedTicketPolicyReview(
    @Req() request: SessionRequest,
    @Param('ticketId') ticketId: string,
    @Body() body: unknown,
  ) {
    verifyRequestOrigin(request, this.config);
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.exceptions.recordIssuedTicketPolicyReview(
      request.sessionUser,
      ticketId,
      body,
    );
  }
}
