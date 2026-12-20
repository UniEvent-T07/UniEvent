import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  OrganisationStatus,
  OrganisationType,
  Role,
  ScopeType,
  UserStatus,
  type Prisma,
} from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import { PrismaService } from '../prisma.service.js';
import { databaseContext } from '../demo/database-context.js';
import type { SessionRequest } from './session.service.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

type GrantableAdministratorRole = typeof Role.ORGANISER | typeof Role.APPROVER;

const GRANTABLE_ADMIN_ROLES = new Set<string>([Role.ORGANISER, Role.APPROVER]);

const expectedScopeForAdministratorRole: Record<
  GrantableAdministratorRole,
  { scopeType: ScopeType; orgType: OrganisationType }
> = {
  [Role.ORGANISER]: {
    scopeType: ScopeType.CLUB,
    orgType: OrganisationType.CLUB,
  },
  [Role.APPROVER]: {
    scopeType: ScopeType.APPROVAL_UNIT,
    orgType: OrganisationType.APPROVAL_UNIT,
  },
};

function readNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException({
      code: 'INVALID_INPUT',
      message: `${field} must be a non-empty string.`,
    });
  }
  return value.trim();
}

function parseGrantableAdministratorRole(
  value: unknown,
): GrantableAdministratorRole {
  if (typeof value !== 'string' || !GRANTABLE_ADMIN_ROLES.has(value)) {
    throw new BadRequestException({
      code: 'INVALID_ROLE',
      message: 'Only ORGANISER and APPROVER roles can be granted here.',
    });
  }
  return value as GrantableAdministratorRole;
}

@Injectable()
export class RoleAssignmentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private assertNonDemoActor(actor: SessionUser) {
    if (actor.demo && !databaseContext.getStore()?.runId) {
      throw new ForbiddenException({
        code: 'DEMO_BOUNDARY_VIOLATION',
        message: 'Demo sessions cannot access regular role assignments.',
      });
    }
  }

  private async assertActorActiveRole(
    tx: Prisma.TransactionClient,
    actorId: string,
    role: Role,
    scope?: { type: ScopeType; id: string },
    targetId = actorId,
  ) {
    // Reciprocal grants must lock the same pair in the same order.
    const rows = await tx.$queryRaw<
      { id: string; status: UserStatus; demo_slot: number | null }[]
    >`
      SELECT id, status, demo_slot FROM users
      WHERE id IN (${actorId}, ${targetId})
      ORDER BY id FOR UPDATE
    `;
    const actorRow = rows.find((row) => row.id === actorId);
    if (!actorRow || actorRow.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException();
    }
    if (actorRow.demo_slot !== null) {
      throw new ForbiddenException({
        code: 'DEMO_BOUNDARY_VIOLATION',
        message: 'Demo accounts cannot access regular role assignments.',
      });
    }
    const activeGrant = await tx.roleAssignment.findFirst({
      where: {
        userId: actorId,
        role,
        revokedAt: null,
        ...(scope ? { scopeType: scope.type, scopeId: scope.id } : {}),
      },
      select: { id: true },
    });
    if (!activeGrant) {
      throw new ForbiddenException({
        code: scope ? 'FORBIDDEN_CLUB_SCOPE' : 'FORBIDDEN_ROLE',
        message: 'Active permission is required for this operation.',
      });
    }
  }

  async hasActiveCheckerScope(
    userId: string,
    eventId: string,
  ): Promise<boolean> {
    const assignment = await this.prisma.roleAssignment.findFirst({
      where: {
        userId,
        role: Role.CHECKER,
        scopeType: ScopeType.EVENT,
        scopeId: eventId,
        revokedAt: null,
        user: {
          status: UserStatus.ACTIVE,
          emailVerifiedAt: { not: null },
          demoSlot: null,
        },
      },
      select: { id: true },
    });
    return assignment !== null;
  }

  async listAdministratorRoleAssignments(
    actor: SessionUser,
    filters?: { userId?: string; role?: string; scopeId?: string },
  ) {
    this.assertNonDemoActor(actor);
    if (!actor.roles.some((r) => r.role === Role.ADMINISTRATOR)) {
      throw new ForbiddenException();
    }

    let roleFilter: GrantableAdministratorRole | undefined;
    if (filters?.role) {
      roleFilter = parseGrantableAdministratorRole(filters.role);
    }

    const [assignments, users, allOrganisations] = await Promise.all([
      this.prisma.roleAssignment.findMany({
        where: {
          revokedAt: null,
          role: roleFilter ?? { in: [Role.ORGANISER, Role.APPROVER] },
          user: { demoSlot: null },
          ...(filters?.userId ? { userId: filters.userId } : {}),
          ...(filters?.scopeId ? { scopeId: filters.scopeId } : {}),
        },
        select: {
          id: true,
          userId: true,
          role: true,
          scopeType: true,
          scopeId: true,
          user: {
            select: {
              id: true,
              code: true,
              displayName: true,
              email: true,
              status: true,
            },
          },
        },
        orderBy: [
          { user: { displayName: 'asc' } },
          { role: 'asc' },
          { scopeId: 'asc' },
          { id: 'asc' },
        ],
      }),
      this.prisma.user.findMany({
        where: { demoSlot: null },
        select: {
          id: true,
          code: true,
          displayName: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
        },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.organisation.findMany({
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          status: true,
        },
        orderBy: [{ type: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const orgById = new Map(allOrganisations.map((org) => [org.id, org]));

    return {
      assignments: assignments.map((item) => {
        const org = item.scopeId ? orgById.get(item.scopeId) : undefined;
        return {
          id: item.id,
          userId: item.userId,
          user: item.user,
          role: item.role,
          scopeType: item.scopeType,
          scopeId: item.scopeId,
          scopeName: org?.name ?? item.scopeId ?? '',
          scopeStatus: org?.status ?? null,
        };
      }),
      users: users.map(({ emailVerifiedAt, ...user }) => ({
        ...user,
        emailVerified: emailVerifiedAt !== null,
      })),
      organisations: allOrganisations.filter(
        (org) => org.status === OrganisationStatus.ACTIVE,
      ),
    };
  }

  async grantRole(actor: SessionUser, body: Record<string, unknown>) {
    this.assertNonDemoActor(actor);

    const userId = readNonEmptyString(body.userId, 'userId');
    const role = parseGrantableAdministratorRole(body.role);
    const scopeId = readNonEmptyString(body.scopeId, 'scopeId');
    const expected = expectedScopeForAdministratorRole[role];

    if (body.scopeType !== undefined && body.scopeType !== expected.scopeType) {
      throw new BadRequestException({
        code: 'INVALID_SCOPE_TYPE',
        message: `${role} role requires scopeType ${expected.scopeType}.`,
      });
    }

    return this.prisma.$transaction(async (tx) => {
      await this.assertActorActiveRole(
        tx,
        actor.id,
        Role.ADMINISTRATOR,
        undefined,
        userId,
      );

      const targetUser = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          code: true,
          displayName: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
          demoSlot: true,
        },
      });
      if (!targetUser) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'Target user not found.',
        });
      }
      if (targetUser.demoSlot !== null) {
        throw new ForbiddenException({
          code: 'DEMO_BOUNDARY_VIOLATION',
          message: 'Cannot grant regular roles to a demo account.',
        });
      }
      if (
        targetUser.status !== UserStatus.ACTIVE ||
        targetUser.emailVerifiedAt === null
      ) {
        throw new BadRequestException({
          code: 'INELIGIBLE_USER',
          message: 'Target account must be verified and active.',
        });
      }

      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations WHERE id = ${scopeId} FOR SHARE
      `;
      const org = await tx.organisation.findUnique({
        where: { id: scopeId },
        select: { id: true, code: true, name: true, type: true, status: true },
      });
      if (!org) {
        throw new NotFoundException({
          code: 'ORGANISATION_NOT_FOUND',
          message: 'Target organisation not found.',
        });
      }
      if (org.type !== expected.orgType) {
        throw new BadRequestException({
          code: 'INVALID_SCOPE_TYPE',
          message:
            role === Role.ORGANISER
              ? 'Organiser role must be scoped to a Club.'
              : 'Approver role must be scoped to an Approval Unit.',
        });
      }
      if (org.status !== OrganisationStatus.ACTIVE) {
        throw new BadRequestException({
          code: 'INACTIVE_ORGANISATION',
          message: 'Target organisation must be active.',
        });
      }

      const duplicate = await tx.roleAssignment.findFirst({
        where: {
          userId: targetUser.id,
          role,
          scopeType: expected.scopeType,
          scopeId: org.id,
          revokedAt: null,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException({
          code: 'DUPLICATE_ROLE_ASSIGNMENT',
          message: 'Account already holds this role in the selected scope.',
        });
      }

      const created = await tx.roleAssignment.create({
        data: {
          userId: targetUser.id,
          role,
          scopeType: expected.scopeType,
          scopeId: org.id,
        },
      });

      await this.audit.record(tx, {
        actorId: actor.id,
        action:
          role === Role.ORGANISER
            ? 'ROLE_ORGANISER_GRANTED'
            : 'ROLE_APPROVER_GRANTED',
        targetType: 'User',
        targetId: targetUser.id,
        scopeType: expected.scopeType,
        scopeId: org.id,
        result: 'SUCCESS',
      });

      return {
        id: created.id,
        userId: created.userId,
        user: {
          id: targetUser.id,
          code: targetUser.code,
          displayName: targetUser.displayName,
          email: targetUser.email,
          status: targetUser.status,
        },
        role: created.role,
        scopeType: created.scopeType,
        scopeId: created.scopeId,
        scopeName: org.name,
        scopeStatus: org.status,
      };
    });
  }

  async revokeRole(actor: SessionUser, assignmentId: string) {
    this.assertNonDemoActor(actor);
    const id = readNonEmptyString(assignmentId, 'assignmentId');

    return this.prisma.$transaction(async (tx) => {
      const initial = await tx.roleAssignment.findUnique({
        where: { id },
        select: { id: true, userId: true },
      });
      if (!initial) {
        await this.assertActorActiveRole(tx, actor.id, Role.ADMINISTRATOR);
        throw new NotFoundException({
          code: 'ROLE_ASSIGNMENT_NOT_FOUND',
          message: 'Role assignment not found.',
        });
      }

      await this.assertActorActiveRole(
        tx,
        actor.id,
        Role.ADMINISTRATOR,
        undefined,
        initial.userId,
      );

      const assignment = await tx.roleAssignment.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          role: true,
          scopeType: true,
          scopeId: true,
          revokedAt: true,
          user: { select: { demoSlot: true } },
        },
      });
      if (!assignment) {
        throw new NotFoundException({
          code: 'ROLE_ASSIGNMENT_NOT_FOUND',
          message: 'Role assignment not found.',
        });
      }
      if (assignment.user.demoSlot !== null) {
        throw new ForbiddenException({
          code: 'DEMO_BOUNDARY_VIOLATION',
          message: 'Cannot revoke roles for a demo account from regular API.',
        });
      }
      if (
        assignment.role !== Role.ORGANISER &&
        assignment.role !== Role.APPROVER
      ) {
        throw new BadRequestException({
          code: 'INVALID_ROLE_FOR_REVOCATION',
          message:
            'Only ORGANISER and APPROVER role assignments can be revoked here.',
        });
      }
      if (assignment.revokedAt !== null) {
        throw new ConflictException({
          code: 'ROLE_ALREADY_REVOKED',
          message: 'Role assignment has already been revoked.',
        });
      }

      const now = new Date();
      const updated = await tx.roleAssignment.update({
        where: { id: assignment.id },
        data: { revokedAt: now },
      });

      await this.audit.record(tx, {
        actorId: actor.id,
        action:
          assignment.role === Role.ORGANISER
            ? 'ROLE_ORGANISER_REVOKED'
            : 'ROLE_APPROVER_REVOKED',
        targetType: 'User',
        targetId: assignment.userId,
        scopeType: assignment.scopeType,
        scopeId: assignment.scopeId,
        result: 'SUCCESS',
      });

      return {
        id: updated.id,
        userId: updated.userId,
        role: updated.role,
        scopeType: updated.scopeType,
        scopeId: updated.scopeId,
        revokedAt: now.toISOString(),
      };
    });
  }

  async listEventCheckers(actor: SessionUser, eventId: string, userId?: string) {
    this.assertNonDemoActor(actor);
    const trimmedEventId = readNonEmptyString(eventId, 'eventId');

    const event = await this.prisma.event.findUnique({
      where: { id: trimmedEventId },
      select: {
        id: true,
        title: true,
        status: true,
        clubId: true,
        club: { select: { id: true, code: true, name: true, status: true } },
      },
    });
    if (!event) {
      throw new NotFoundException({
        code: 'EVENT_NOT_FOUND',
        message: 'Event not found.',
      });
    }

    const hasClubScope = actor.roles.some(
      (grant) =>
        grant.role === Role.ORGANISER &&
        grant.scopeType === ScopeType.CLUB &&
        grant.scopeId === event.clubId,
    );
    if (!hasClubScope) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_CLUB_SCOPE',
        message: 'Organiser role for this event club is required.',
      });
    }

    const checkers = await this.prisma.roleAssignment.findMany({
      where: {
        role: Role.CHECKER,
        scopeType: ScopeType.EVENT,
        scopeId: event.id,
        revokedAt: null,
        user: { demoSlot: null },
      },
      select: {
        id: true,
        userId: true,
        role: true,
        scopeType: true,
        scopeId: true,
        user: {
          select: {
            id: true,
            displayName: true,
            status: true,
          },
        },
      },
      orderBy: [{ user: { displayName: 'asc' } }, { id: 'asc' }],
    });

    const candidateId =
      userId === undefined ? undefined : readNonEmptyString(userId, 'userId');
    const candidate =
      candidateId && event.club.status === OrganisationStatus.ACTIVE
        ? await this.prisma.user.findFirst({
            where: {
              id: candidateId,
              demoSlot: null,
              status: UserStatus.ACTIVE,
              emailVerifiedAt: { not: null },
              roleAssignments: {
                none: {
                  role: Role.CHECKER,
                  scopeType: ScopeType.EVENT,
                  scopeId: event.id,
                  revokedAt: null,
                },
              },
            },
            select: { id: true, displayName: true },
          })
        : null;
    return {
      event: {
        id: event.id,
        title: event.title,
        status: event.status,
        club: event.club,
      },
      checkers,
      eligibleUsers: candidate ? [candidate] : [],
    };
  }

  async assignEventChecker(
    actor: SessionUser,
    eventId: string,
    body: Record<string, unknown>,
  ) {
    this.assertNonDemoActor(actor);
    const trimmedEventId = readNonEmptyString(eventId, 'eventId');
    const userId = readNonEmptyString(body.userId, 'userId');

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM events WHERE id = ${trimmedEventId} FOR SHARE
      `;
      const event = await tx.event.findUnique({
        where: { id: trimmedEventId },
        select: {
          id: true,
          title: true,
          clubId: true,
          club: { select: { id: true, status: true } },
        },
      });
      if (!event) {
        throw new NotFoundException({
          code: 'EVENT_NOT_FOUND',
          message: 'Event not found.',
        });
      }

      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations WHERE id = ${event.clubId} FOR SHARE
      `;
      const club = await tx.organisation.findUnique({
        where: { id: event.clubId },
        select: { id: true, status: true },
      });

      await this.assertActorActiveRole(
        tx,
        actor.id,
        Role.ORGANISER,
        { type: ScopeType.CLUB, id: event.clubId },
        userId,
      );

      if (!club || club.status !== OrganisationStatus.ACTIVE) {
        throw new ForbiddenException({
          code: 'INACTIVE_CLUB',
          message:
            'Cannot assign checkers because the organising club is inactive.',
        });
      }

      const targetUser = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          displayName: true,
          status: true,
          emailVerifiedAt: true,
          demoSlot: true,
        },
      });
      if (!targetUser) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'Target user not found.',
        });
      }
      if (targetUser.demoSlot !== null) {
        throw new ForbiddenException({
          code: 'DEMO_BOUNDARY_VIOLATION',
          message:
            'Cannot assign a demo account as checker for a regular event.',
        });
      }
      if (
        targetUser.status !== UserStatus.ACTIVE ||
        targetUser.emailVerifiedAt === null
      ) {
        throw new BadRequestException({
          code: 'INELIGIBLE_CHECKER',
          message: 'Checker account must be verified and unlocked.',
        });
      }

      const duplicate = await tx.roleAssignment.findFirst({
        where: {
          userId: targetUser.id,
          role: Role.CHECKER,
          scopeType: ScopeType.EVENT,
          scopeId: event.id,
          revokedAt: null,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException({
          code: 'DUPLICATE_CHECKER_ASSIGNMENT',
          message: 'Account is already assigned as checker for this event.',
        });
      }

      const created = await tx.roleAssignment.create({
        data: {
          userId: targetUser.id,
          role: Role.CHECKER,
          scopeType: ScopeType.EVENT,
          scopeId: event.id,
        },
      });

      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'CHECKER_ASSIGNED',
        targetType: 'User',
        targetId: targetUser.id,
        scopeType: ScopeType.EVENT,
        scopeId: event.id,
        result: 'SUCCESS',
      });

      return {
        id: created.id,
        userId: created.userId,
        user: {
          id: targetUser.id,
          displayName: targetUser.displayName,
          status: targetUser.status,
        },
        role: created.role,
        scopeType: created.scopeType,
        scopeId: created.scopeId,
      };
    });
  }

  async removeEventChecker(
    actor: SessionUser,
    eventId: string,
    assignmentId: string,
  ) {
    this.assertNonDemoActor(actor);
    const trimmedEventId = readNonEmptyString(eventId, 'eventId');
    const trimmedAssignmentId = readNonEmptyString(
      assignmentId,
      'assignmentId',
    );

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM events WHERE id = ${trimmedEventId} FOR SHARE
      `;
      const event = await tx.event.findUnique({
        where: { id: trimmedEventId },
        select: { id: true, clubId: true },
      });
      if (!event) {
        throw new NotFoundException({
          code: 'EVENT_NOT_FOUND',
          message: 'Event not found.',
        });
      }

      const initial = await tx.roleAssignment.findUnique({
        where: { id: trimmedAssignmentId },
        select: { id: true, userId: true },
      });
      if (!initial) {
        await this.assertActorActiveRole(tx, actor.id, Role.ORGANISER, {
          type: ScopeType.CLUB,
          id: event.clubId,
        });
        throw new NotFoundException({
          code: 'CHECKER_ASSIGNMENT_NOT_FOUND',
          message: 'Checker assignment not found.',
        });
      }

      await this.assertActorActiveRole(
        tx,
        actor.id,
        Role.ORGANISER,
        { type: ScopeType.CLUB, id: event.clubId },
        initial.userId,
      );

      const assignment = await tx.roleAssignment.findUnique({
        where: { id: trimmedAssignmentId },
        select: {
          id: true,
          userId: true,
          role: true,
          scopeType: true,
          scopeId: true,
          revokedAt: true,
          user: { select: { demoSlot: true } },
        },
      });
      if (!assignment) {
        throw new NotFoundException({
          code: 'CHECKER_ASSIGNMENT_NOT_FOUND',
          message: 'Checker assignment not found.',
        });
      }
      if (assignment.user.demoSlot !== null) {
        throw new ForbiddenException({
          code: 'DEMO_BOUNDARY_VIOLATION',
          message:
            'Cannot modify demo account checker assignments from regular API.',
        });
      }
      if (
        assignment.role !== Role.CHECKER ||
        assignment.scopeType !== ScopeType.EVENT
      ) {
        throw new BadRequestException({
          code: 'INVALID_CHECKER_ASSIGNMENT',
          message: 'Target assignment is not an event checker role.',
        });
      }
      if (assignment.scopeId !== event.id) {
        throw new ForbiddenException({
          code: 'EVENT_SCOPE_MISMATCH',
          message: 'Checker assignment does not belong to this event.',
        });
      }
      if (assignment.revokedAt !== null) {
        throw new ConflictException({
          code: 'CHECKER_ALREADY_REMOVED',
          message: 'Checker assignment has already been removed.',
        });
      }

      const now = new Date();
      const updated = await tx.roleAssignment.update({
        where: { id: assignment.id },
        data: { revokedAt: now },
      });

      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'CHECKER_REMOVED',
        targetType: 'User',
        targetId: assignment.userId,
        scopeType: ScopeType.EVENT,
        scopeId: event.id,
        result: 'SUCCESS',
      });

      return {
        id: updated.id,
        userId: updated.userId,
        role: updated.role,
        scopeType: updated.scopeType,
        scopeId: updated.scopeId,
        revokedAt: now.toISOString(),
      };
    });
  }
}
