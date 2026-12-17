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
import { Role } from '../../generated/prisma/client.js';
import { AdministratorManagementService } from './admin-management.service.js';
import { Roles } from './authorization.js';
import type { SessionRequest } from './session.service.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Controller('admin/organisations')
export class AdministratorOrganisationsController {
  constructor(
    @Inject(AdministratorManagementService)
    private readonly admin: AdministratorManagementService,
  ) {}

  @Get()
  @Roles(Role.ADMINISTRATOR)
  @Header('Cache-Control', 'no-store')
  list(@Req() request: SessionRequest) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.admin.listOrganisations(request.sessionUser);
  }

  @Post()
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  create(@Req() request: SessionRequest, @Body() body: unknown) {
    if (!request.sessionUser) throw new UnauthorizedException();
    if (!isPlainObject(body)) {
      throw new BadRequestException({
        code: 'INVALID_INPUT',
        message: 'Request body must be a JSON object.',
      });
    }
    return this.admin.createOrganisation(request.sessionUser, body);
  }

  @Patch(':organisationId')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  rename(
    @Req() request: SessionRequest,
    @Param('organisationId') organisationId: string,
    @Body() body: unknown,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    if (!isPlainObject(body)) {
      throw new BadRequestException({
        code: 'INVALID_INPUT',
        message: 'Request body must be a JSON object.',
      });
    }
    return this.admin.renameOrganisation(
      request.sessionUser,
      organisationId,
      body,
    );
  }

  @Post(':organisationId/deactivate')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  deactivate(
    @Req() request: SessionRequest,
    @Param('organisationId') organisationId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.admin.deactivateOrganisation(
      request.sessionUser,
      organisationId,
    );
  }
}

@Controller('admin/accounts')
export class AdministratorAccountsController {
  constructor(
    @Inject(AdministratorManagementService)
    private readonly admin: AdministratorManagementService,
  ) {}

  @Get()
  @Roles(Role.ADMINISTRATOR)
  @Header('Cache-Control', 'no-store')
  list(@Req() request: SessionRequest) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.admin.listAccounts(request.sessionUser);
  }

  @Post(':userId/lock')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  lock(@Req() request: SessionRequest, @Param('userId') userId: string) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.admin.lockAccount(request.sessionUser, userId);
  }

  @Post(':userId/unlock')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  unlock(@Req() request: SessionRequest, @Param('userId') userId: string) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.admin.unlockAccount(request.sessionUser, userId);
  }
}

@Controller('admin/audit-logs')
export class AdministratorAuditLogsController {
  constructor(
    @Inject(AdministratorManagementService)
    private readonly admin: AdministratorManagementService,
  ) {}

  @Get()
  @Roles(Role.ADMINISTRATOR)
  @Header('Cache-Control', 'no-store')
  list(
    @Req() request: SessionRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.admin.listAuditLogs(request.sessionUser, { page, pageSize });
  }
}
