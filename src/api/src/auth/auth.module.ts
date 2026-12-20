import { AccountService } from './account.service.js';
import {
  AdministratorAccountsController,
  AdministratorAuditLogsController,
  AdministratorOrganisationsController,
} from './admin-management.controller.js';
import { AdministratorManagementService } from './admin-management.service.js';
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
import { DemoService } from '../demo/demo.service.js';
import { DemoController } from '../demo/demo.controller.js';

@Module({
  controllers: [
    DemoController,
    AuthController,
    AdministratorRoleAssignmentsController,
    OrganiserEventCheckersController,
    AdministratorOrganisationsController,
    AdministratorAccountsController,
    AdministratorAuditLogsController,
  ],
  providers: [
    DemoService,
    AccountService,
    AdministratorManagementService,
    SupabaseService,
    SessionService,
    RoleAssignmentsService,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ScopeGuard },
  ],
  exports: [RoleAssignmentsService, AdministratorManagementService, DemoService],
})
export class AuthModule {}
