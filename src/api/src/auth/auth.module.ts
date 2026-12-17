import { AccountService } from './account.service.js';
import { SupabaseService } from './supabase.service.js';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { RolesGuard, ScopeGuard, SessionGuard } from './authorization.js';
import {
  AdministratorRoleAssignmentsController,
  OrganiserEventCheckersController,
} from './role-assignments.controller.js';
import { RoleAssignmentsService } from './role-assignments.service.js';
import { SessionService } from './session.service.js';

@Module({
  controllers: [
    AuthController,
    AdministratorRoleAssignmentsController,
    OrganiserEventCheckersController,
  ],
  providers: [
    AccountService,
    SupabaseService,
    SessionService,
    RoleAssignmentsService,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ScopeGuard },
  ],
  exports: [RoleAssignmentsService],
})
export class AuthModule {}
