import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import { Role } from '../../generated/prisma/client.js';
import { Roles } from './authorization.js';
import { RoleAssignmentsService } from './role-assignments.service.js';
import type { SessionRequest } from './session.service.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalQueryString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

@Controller('admin/role-assignments')
export class AdministratorRoleAssignmentsController {
  constructor(
    @Inject(RoleAssignmentsService)
    private readonly roleAssignments: RoleAssignmentsService,
  ) {}

  @Get()
  @Roles(Role.ADMINISTRATOR)
  @Header('Cache-Control', 'no-store')
  list(
    @Req() request: SessionRequest,
    @Query('userId') userId?: string,
    @Query('role') role?: string,
    @Query('scopeId') scopeId?: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.roleAssignments.listAdministratorRoleAssignments(
      request.sessionUser,
      {
        userId: optionalQueryString(userId),
        role: optionalQueryString(role),
        scopeId: optionalQueryString(scopeId),
      },
    );
  }

  @Post()
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  grant(@Req() request: SessionRequest, @Body() body: unknown) {
    if (!request.sessionUser) throw new UnauthorizedException();
    if (!isPlainObject(body)) {
      throw new BadRequestException({
        code: 'INVALID_INPUT',
        message: 'Request body must be a JSON object.',
      });
    }
    return this.roleAssignments.grantRole(request.sessionUser, body);
  }

  @Delete(':assignmentId')
  @Roles(Role.ADMINISTRATOR)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  revoke(
    @Req() request: SessionRequest,
    @Param('assignmentId') assignmentId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.roleAssignments.revokeRole(request.sessionUser, assignmentId);
  }
}

@Controller('organiser/events')
export class OrganiserEventCheckersController {
  constructor(
    @Inject(RoleAssignmentsService)
    private readonly roleAssignments: RoleAssignmentsService,
  ) {}

  @Get(':eventId/checkers')
  @Roles(Role.ORGANISER)
  @Header('Cache-Control', 'no-store')
  listForEvent(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
    @Query('userId') userId?: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.roleAssignments.listEventCheckers(
      request.sessionUser,
      eventId,
      userId,
    );
  }

  @Post(':eventId/checkers')
  @Roles(Role.ORGANISER)
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  assignForEvent(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
    @Body() body: unknown,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    if (!isPlainObject(body)) {
      throw new BadRequestException({
        code: 'INVALID_INPUT',
        message: 'Request body must be a JSON object.',
      });
    }
    return this.roleAssignments.assignEventChecker(
      request.sessionUser,
      eventId,
      body,
    );
  }

  @Delete(':eventId/checkers/:assignmentId')
  @Roles(Role.ORGANISER)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  removeForEvent(
    @Req() request: SessionRequest,
    @Param('eventId') eventId: string,
    @Param('assignmentId') assignmentId: string,
  ) {
    if (!request.sessionUser) throw new UnauthorizedException();
    return this.roleAssignments.removeEventChecker(
      request.sessionUser,
      eventId,
      assignmentId,
    );
  }
}
