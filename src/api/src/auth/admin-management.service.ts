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
  EventStatus,
  OrganisationStatus,
  OrganisationType,
  PaymentExceptionStatus,
  ReservationStatus,
  Prisma,
  Role,
  ScopeType,
  UserStatus,
} from '../../generated/prisma/client.js';
import { AuditService } from '../audit.service.js';
import { ClockService } from '../events/clock.service.js';
import { PrismaService } from '../prisma.service.js';
import { databaseContext } from '../demo/database-context.js';
import type { SessionRequest } from './session.service.js';

type SessionUser = NonNullable<SessionRequest['sessionUser']>;

export type OrganisationDeactivationBlockerCode =
  | 'ACTIVE_DEPENDENT_CLUB'
  | 'SUBMITTED_PROPOSAL'
  | 'FUTURE_PUBLISHED_EVENT'
  | 'ONGOING_PUBLISHED_EVENT'
  | 'UNRELEASED_ALLOCATION'
  | 'UNRESOLVED_PAYMENT_EXCEPTION';

export type OrganisationDeactivationBlocker = {
  code: OrganisationDeactivationBlockerCode;
  count: number;
  message: string;
};

const MAX_ORG_CODE_LENGTH = 64;
const MAX_ORG_NAME_LENGTH = 150;
const ORG_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DEFAULT_AUDIT_PAGE_SIZE = 20;
const MAX_AUDIT_PAGE_SIZE = 100;
const SESSION_IDLE_MS = 30 * 60 * 1_000;

const ORGANISATION_TYPES = new Set<string>([
  OrganisationType.CLUB,
  OrganisationType.APPROVAL_UNIT,
]);

type OrgQueryClient = Pick<
  Prisma.TransactionClient,
  'organisation' | 'event' | 'allocation' | 'paymentException'
>;

function readNonEmptyString(
  value: unknown,
  field: string,
  maxLength?: number,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException({
      code: 'INVALID_INPUT',
      message: `${field} must be a non-empty string.`,
    });
  }
  const trimmed = value.trim();
  if (maxLength !== undefined && trimmed.length > maxLength) {
    throw new BadRequestException({
      code: 'INVALID_INPUT',
      message: `${field} must be at most ${maxLength} characters.`,
    });
  }
  return trimmed;
}

function parseOrganisationCode(value: unknown): string {
  const code = readNonEmptyString(value, 'code', MAX_ORG_CODE_LENGTH);
  if (!ORG_CODE_PATTERN.test(code)) {
    throw new BadRequestException({
      code: 'INVALID_ORGANISATION_CODE',
      message:
        'Organisation code must start with a letter or digit and contain only letters, digits, dots, hyphens, or underscores.',
    });
  }
  return code;
}

function parseOrganisationType(value: unknown): OrganisationType {
  if (typeof value !== 'string' || !ORGANISATION_TYPES.has(value)) {
    throw new BadRequestException({
      code: 'INVALID_ORGANISATION_TYPE',
      message: 'Organisation type must be CLUB or APPROVAL_UNIT.',
    });
  }
  return value as OrganisationType;
}

function parsePositiveIntQuery(
  raw: string | undefined,
  fallback: number,
  errorCode: string,
  fieldName: string,
  max?: number,
): number {
  if (raw !== undefined && typeof raw !== 'string') {
    throw new BadRequestException({
      code: errorCode,
      message: `${fieldName} must be specified once.`,
    });
  }
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new BadRequestException({
      code: errorCode,
      message: `${fieldName} must be a positive integer.`,
    });
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new BadRequestException({
      code: errorCode,
      message: `${fieldName} must be a positive integer.`,
    });
  }
  if (max !== undefined && parsed > max) {
    throw new BadRequestException({
      code: errorCode,
      message: `${fieldName} must be between 1 and ${max}.`,
    });
  }
  return parsed;
}

@Injectable()
export class AdministratorManagementService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ClockService) private readonly clock: ClockService,
  ) {}

  private assertNonDemoAdministrator(actor: SessionUser) {
    if (actor.demo && !databaseContext.getStore()?.runId) {
      throw new ForbiddenException({
        code: 'DEMO_BOUNDARY_VIOLATION',
        message: 'Demo sessions cannot access regular administration APIs.',
      });
    }
    if (!actor.roles.some((grant) => grant.role === Role.ADMINISTRATOR)) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_ROLE',
        message: 'Administrator permission is required.',
      });
    }
  }

  private async assertActorActiveAdministratorInTx(
    tx: Prisma.TransactionClient,
    actorId: string,
    options: { targetUserId?: string; allowUserReferences?: boolean } = {},
  ) {
    const { targetUserId, allowUserReferences } = options;
    const userIds =
      targetUserId && targetUserId !== actorId
        ? [actorId, targetUserId].sort()
        : [actorId];

    const rows =
      userIds.length === 1
        ? await tx.$queryRaw<
            { id: string; status: UserStatus; demo_slot: number | null }[]
          >`
            SELECT id, status, demo_slot FROM users
            WHERE id = ${userIds[0]}
            ${allowUserReferences ? Prisma.sql`FOR NO KEY UPDATE` : Prisma.sql`FOR UPDATE`}
          `
        : await tx.$queryRaw<
            { id: string; status: UserStatus; demo_slot: number | null }[]
          >`
            SELECT id, status, demo_slot FROM users
            WHERE id IN (${userIds[0]}, ${userIds[1]})
            ORDER BY id FOR UPDATE
          `;

    const actorRow = rows.find((row) => row.id === actorId);
    if (!actorRow || actorRow.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException();
    }
    if (actorRow.demo_slot !== null) {
      throw new ForbiddenException({
        code: 'DEMO_BOUNDARY_VIOLATION',
        message: 'Demo accounts cannot access regular administration APIs.',
      });
    }

    const activeAdmin = await tx.roleAssignment.findFirst({
      where: {
        userId: actorId,
        role: Role.ADMINISTRATOR,
        revokedAt: null,
      },
      select: { id: true },
    });
    if (!activeAdmin) {
      throw new ForbiddenException({
        code: 'FORBIDDEN_ROLE',
        message: 'Active Administrator permission is required.',
      });
    }
  }

  private async findDeactivationBlockers(
    client: OrgQueryClient,
    organisationId: string,
    organisationType: OrganisationType,
    now: Date,
  ): Promise<OrganisationDeactivationBlocker[]> {
    const orgEventFilter: Prisma.EventWhereInput =
      organisationType === OrganisationType.CLUB
        ? { clubId: organisationId }
        : {
            OR: [
              { clubId: organisationId },
              { approvalUnitId: organisationId },
            ],
          };

    // Interactive transactions share one PostgreSQL connection.
    const activeDependentClubs =
      organisationType === OrganisationType.APPROVAL_UNIT
        ? await client.organisation.count({
            where: {
              approvalUnitId: organisationId,
              type: OrganisationType.CLUB,
              status: OrganisationStatus.ACTIVE,
            },
          })
        : 0;
    const submittedProposals = await client.event.count({
      where: {
        ...orgEventFilter,
        status: EventStatus.SUBMITTED,
      },
    });
    const futurePublishedEvents = await client.event.count({
      where: {
        ...orgEventFilter,
        status: EventStatus.PUBLISHED,
        eventStart: { gt: now },
      },
    });
    const ongoingPublishedEvents = await client.event.count({
      where: {
        ...orgEventFilter,
        status: EventStatus.PUBLISHED,
        eventStart: { lte: now },
        eventEnd: { gt: now },
      },
    });
    const unreleasedAllocations = await client.allocation.count({
      where: {
        reservationId: { not: null },
        // BR-10: an issued ticket retains its historical allocation for inventory.
        reservation: {
          is: {
            NOT: { status: ReservationStatus.ISSUED, ticket: { isNot: null } },
          },
        },
        ticketType: {
          event: orgEventFilter,
        },
      },
    });
    const unresolvedPaymentExceptions = await client.paymentException.count({
      where: {
        status: PaymentExceptionStatus.OPEN,
        OR: [
          {
            reservation: {
              ticketType: {
                event: orgEventFilter,
              },
            },
          },
          {
            paymentReceipt: {
              reservation: {
                ticketType: {
                  event: orgEventFilter,
                },
              },
            },
          },
        ],
      },
    });

    const blockers: OrganisationDeactivationBlocker[] = [];
    if (activeDependentClubs > 0) {
      blockers.push({
        code: 'ACTIVE_DEPENDENT_CLUB',
        count: activeDependentClubs,
        message: `Còn ${activeDependentClubs} CLB đang hoạt động thuộc tuyến duyệt này.`,
      });
    }
    if (submittedProposals > 0) {
      blockers.push({
        code: 'SUBMITTED_PROPOSAL',
        count: submittedProposals,
        message: `Còn ${submittedProposals} đề xuất đang chờ duyệt (Submitted).`,
      });
    }
    if (futurePublishedEvents > 0) {
      blockers.push({
        code: 'FUTURE_PUBLISHED_EVENT',
        count: futurePublishedEvents,
        message: `Còn ${futurePublishedEvents} sự kiện đã công bố (Published) sắp diễn ra.`,
      });
    }
    if (ongoingPublishedEvents > 0) {
      blockers.push({
        code: 'ONGOING_PUBLISHED_EVENT',
        count: ongoingPublishedEvents,
        message: `Còn ${ongoingPublishedEvents} sự kiện đã công bố (Published) đang diễn ra.`,
      });
    }
    if (unreleasedAllocations > 0) {
      blockers.push({
        code: 'UNRELEASED_ALLOCATION',
        count: unreleasedAllocations,
        message: `Còn ${unreleasedAllocations} suất vé (Allocation) chưa được giải phóng.`,
      });
    }
    if (unresolvedPaymentExceptions > 0) {
      blockers.push({
        code: 'UNRESOLVED_PAYMENT_EXCEPTION',
        count: unresolvedPaymentExceptions,
        message: `Còn ${unresolvedPaymentExceptions} ngoại lệ thanh toán (Payment Exception) chưa giải quyết.`,
      });
    }
    return blockers;
  }

  async listOrganisations(actor: SessionUser) {
    this.assertNonDemoAdministrator(actor);
    const now = this.clock.now();

    const organisations = await this.prisma.organisation.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        type: true,
        status: true,
        approvalUnitId: true,
        approvalUnit: {
          select: { id: true, code: true, name: true, status: true },
        },
      },
      orderBy: [{ type: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });

    const items = await Promise.all(
      organisations.map(async (org) => {
        const deactivationBlockers =
          org.status === OrganisationStatus.ACTIVE
            ? await this.findDeactivationBlockers(
                this.prisma,
                org.id,
                org.type,
                now,
              )
            : [];
        return {
          ...org,
          deactivationBlockers,
        };
      }),
    );

    const activeApprovalUnits = organisations
      .filter(
        (org) =>
          org.type === OrganisationType.APPROVAL_UNIT &&
          org.status === OrganisationStatus.ACTIVE,
      )
      .map(({ id, code, name, status }) => ({ id, code, name, status }));

    return {
      organisations: items,
      activeApprovalUnits,
    };
  }

  async createOrganisation(actor: SessionUser, body: Record<string, unknown>) {
    this.assertNonDemoAdministrator(actor);

    const code = parseOrganisationCode(body.code);
    const name = readNonEmptyString(body.name, 'name', MAX_ORG_NAME_LENGTH);
    const type = parseOrganisationType(body.type);

    if (
      body.status !== undefined &&
      body.status !== OrganisationStatus.ACTIVE
    ) {
      throw new BadRequestException({
        code: 'INVALID_INPUT',
        message: 'New organisations are always created as ACTIVE.',
      });
    }

    let approvalUnitId: string | null = null;
    if (type === OrganisationType.CLUB) {
      if (
        typeof body.approvalUnitId !== 'string' ||
        body.approvalUnitId.trim().length === 0
      ) {
        throw new BadRequestException({
          code: 'APPROVAL_UNIT_REQUIRED',
          message: 'Club requires an active Approval Unit.',
        });
      }
      approvalUnitId = body.approvalUnitId.trim();
    } else if (
      body.approvalUnitId !== undefined &&
      body.approvalUnitId !== null &&
      body.approvalUnitId !== ''
    ) {
      throw new BadRequestException({
        code: 'APPROVAL_UNIT_NOT_ALLOWED',
        message: 'Approval Unit must not specify an approvalUnitId.',
      });
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.assertActorActiveAdministratorInTx(tx, actor.id);

        // Serialize case variants even when the code has no row to lock yet.
        await tx.$queryRaw`
          SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(lower(${code}), 103))
        `;
        const existingCode = await tx.organisation.findFirst({
          where: { code: { equals: code, mode: 'insensitive' } },
          select: { id: true },
        });
        if (existingCode) {
          throw new ConflictException({
            code: 'DUPLICATE_ORGANISATION_CODE',
            message: 'Organisation code already exists.',
          });
        }

        if (approvalUnitId !== null) {
          await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM organisations WHERE id = ${approvalUnitId} FOR SHARE
          `;
          const unit = await tx.organisation.findUnique({
            where: { id: approvalUnitId },
            select: {
              id: true,
              code: true,
              name: true,
              type: true,
              status: true,
            },
          });
          if (!unit || unit.type !== OrganisationType.APPROVAL_UNIT) {
            throw new BadRequestException({
              code: 'INVALID_APPROVAL_UNIT',
              message: 'Designated Approval Unit does not exist.',
            });
          }
          if (unit.status !== OrganisationStatus.ACTIVE) {
            throw new BadRequestException({
              code: 'INACTIVE_APPROVAL_UNIT',
              message: 'Designated Approval Unit must be active.',
            });
          }
        }

        const created = await tx.organisation.create({
          data: {
            code,
            name,
            type,
            approvalUnitId,
            status: OrganisationStatus.ACTIVE,
          },
          select: {
            id: true,
            code: true,
            name: true,
            type: true,
            status: true,
            approvalUnitId: true,
            approvalUnit: {
              select: { id: true, code: true, name: true, status: true },
            },
          },
        });

        return {
          ...created,
          deactivationBlockers: [] as OrganisationDeactivationBlocker[],
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'DUPLICATE_ORGANISATION_CODE',
          message: 'Organisation code already exists.',
        });
      }
      throw error;
    }
  }

  async renameOrganisation(
    actor: SessionUser,
    organisationId: string,
    body: Record<string, unknown>,
  ) {
    this.assertNonDemoAdministrator(actor);
    const id = readNonEmptyString(organisationId, 'organisationId');

    return this.prisma.$transaction(async (tx) => {
      await this.assertActorActiveAdministratorInTx(tx, actor.id);

      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations WHERE id = ${id} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundException({
          code: 'ORGANISATION_NOT_FOUND',
          message: 'Organisation not found.',
        });
      }

      const existing = await tx.organisation.findUnique({
        where: { id },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          status: true,
          approvalUnitId: true,
        },
      });
      if (!existing) {
        throw new NotFoundException({
          code: 'ORGANISATION_NOT_FOUND',
          message: 'Organisation not found.',
        });
      }

      if (
        'code' in body &&
        body.code !== undefined &&
        body.code !== existing.code
      ) {
        throw new BadRequestException({
          code: 'IMMUTABLE_ORGANISATION_FIELD',
          message: 'Organisation code cannot be changed after creation.',
        });
      }
      if (
        'type' in body &&
        body.type !== undefined &&
        body.type !== existing.type
      ) {
        throw new BadRequestException({
          code: 'IMMUTABLE_ORGANISATION_FIELD',
          message: 'Organisation type cannot be changed after creation.',
        });
      }
      if (
        'approvalUnitId' in body &&
        body.approvalUnitId !== undefined &&
        body.approvalUnitId !== existing.approvalUnitId
      ) {
        throw new BadRequestException({
          code: 'IMMUTABLE_ORGANISATION_FIELD',
          message:
            'Organisation approval route cannot be changed after creation.',
        });
      }
      if (
        'status' in body &&
        body.status !== undefined &&
        body.status !== existing.status
      ) {
        throw new BadRequestException({
          code: 'INVALID_INPUT',
          message:
            'Organisation status cannot be changed via rename; use deactivate.',
        });
      }

      const name = readNonEmptyString(body.name, 'name', MAX_ORG_NAME_LENGTH);

      const updated = await tx.organisation.update({
        where: { id: existing.id },
        data: { name },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          status: true,
          approvalUnitId: true,
          approvalUnit: {
            select: { id: true, code: true, name: true, status: true },
          },
        },
      });

      const deactivationBlockers =
        updated.status === OrganisationStatus.ACTIVE
          ? await this.findDeactivationBlockers(
              tx,
              updated.id,
              updated.type,
              this.clock.now(),
            )
          : [];

      return {
        ...updated,
        deactivationBlockers,
      };
    });
  }

  async deactivateOrganisation(actor: SessionUser, organisationId: string) {
    this.assertNonDemoAdministrator(actor);
    const id = readNonEmptyString(organisationId, 'organisationId');

    return this.prisma.$transaction(async (tx) => {
      // Keep account writes serialized while allowing ReviewRound and AuditLog FK checks.
      await this.assertActorActiveAdministratorInTx(tx, actor.id, {
        allowUserReferences: true,
      });

      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM organisations WHERE id = ${id} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new NotFoundException({
          code: 'ORGANISATION_NOT_FOUND',
          message: 'Organisation not found.',
        });
      }

      const existing = await tx.organisation.findUnique({
        where: { id },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          status: true,
          approvalUnitId: true,
        },
      });
      if (!existing) {
        throw new NotFoundException({
          code: 'ORGANISATION_NOT_FOUND',
          message: 'Organisation not found.',
        });
      }

      if (existing.status === OrganisationStatus.DISABLED) {
        throw new ConflictException({
          code: 'ORGANISATION_ALREADY_DISABLED',
          message: 'Organisation is already disabled.',
        });
      }

      const blockers = await this.findDeactivationBlockers(
        tx,
        existing.id,
        existing.type,
        this.clock.now(),
      );
      if (blockers.length > 0) {
        throw new ConflictException({
          code: 'ORGANISATION_DEACTIVATION_BLOCKED',
          message: `Cannot deactivate organisation due to BR-10 dependencies: ${blockers.map((item) => item.message).join(' ')}`,
          blockers,
        });
      }

      const updated = await tx.organisation.update({
        where: { id: existing.id },
        data: { status: OrganisationStatus.DISABLED },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          status: true,
          approvalUnitId: true,
          approvalUnit: {
            select: { id: true, code: true, name: true, status: true },
          },
        },
      });

      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'ORGANISATION_DEACTIVATED',
        targetType: 'Organisation',
        targetId: existing.id,
        scopeType:
          existing.type === OrganisationType.CLUB
            ? ScopeType.CLUB
            : ScopeType.APPROVAL_UNIT,
        scopeId: existing.id,
        result: 'SUCCESS',
      });

      return {
        ...updated,
        deactivationBlockers: [] as OrganisationDeactivationBlocker[],
      };
    });
  }

  async listAccounts(actor: SessionUser) {
    this.assertNonDemoAdministrator(actor);
    const now = this.clock.now();
    const idleSince = new Date(now.getTime() - SESSION_IDLE_MS);

    const users = await this.prisma.user.findMany({
      where: { demoSlot: null },
      select: {
        id: true,
        code: true,
        displayName: true,
        email: true,
        status: true,
        emailVerifiedAt: true,
        roleAssignments: {
          where: { revokedAt: null },
          select: {
            role: true,
            scopeType: true,
            scopeId: true,
          },
          orderBy: [{ role: 'asc' }, { scopeId: 'asc' }],
        },
        sessions: {
          where: {
            revokedAt: null,
            expiresAt: { gt: now },
            lastActivityAt: { gt: idleSince },
          },
          select: { id: true },
        },
      },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    });

    return {
      accounts: users.map(
        ({ emailVerifiedAt, roleAssignments, sessions, ...user }) => ({
          ...user,
          emailVerified: emailVerifiedAt !== null,
          isAdministrator: roleAssignments.some(
            (grant) => grant.role === Role.ADMINISTRATOR,
          ),
          roles: roleAssignments,
          activeSessionCount: sessions.length,
        }),
      ),
    };
  }

  async lockAccount(actor: SessionUser, userId: string) {
    this.assertNonDemoAdministrator(actor);
    const targetId = readNonEmptyString(userId, 'userId');

    return this.prisma.$transaction(async (tx) => {
      await this.assertActorActiveAdministratorInTx(tx, actor.id, {
        targetUserId: targetId,
      });

      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          code: true,
          displayName: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
          demoSlot: true,
          roleAssignments: {
            where: { revokedAt: null },
            select: { role: true, scopeType: true, scopeId: true },
          },
        },
      });
      if (!target) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'Target account not found.',
        });
      }
      if (target.demoSlot !== null) {
        throw new ForbiddenException({
          code: 'DEMO_BOUNDARY_VIOLATION',
          message: 'Cannot lock a demo account from regular administration.',
        });
      }
      if (
        target.id === actor.id ||
        target.roleAssignments.some(
          (grant) => grant.role === Role.ADMINISTRATOR,
        )
      ) {
        throw new BadRequestException({
          code: 'CANNOT_LOCK_ADMINISTRATOR',
          message: 'Administrator accounts cannot be locked.',
        });
      }
      if (target.status === UserStatus.LOCKED) {
        throw new ConflictException({
          code: 'ACCOUNT_ALREADY_LOCKED',
          message: 'Account is already locked.',
        });
      }
      if (target.status !== UserStatus.ACTIVE) {
        throw new BadRequestException({
          code: 'ACCOUNT_NOT_ACTIVE',
          message: 'Only active verified accounts can be locked.',
        });
      }

      const now = this.clock.now();
      const updated = await tx.user.update({
        where: { id: target.id },
        data: { status: UserStatus.LOCKED },
        select: {
          id: true,
          code: true,
          displayName: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
        },
      });

      const revoked = await tx.session.updateMany({
        where: {
          userId: target.id,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      // Demo account state is scoped to the run; login sessions are held in public.
      // Revoke them in this same transaction so unlock cannot revive an old cookie.
      const demoRevoked = databaseContext.getStore()?.runId
        ? await tx.$executeRaw`
            UPDATE public.sessions SET revoked_at = ${now}
            WHERE user_id = ${target.id} AND revoked_at IS NULL
          `
        : 0;

      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'ACCOUNT_LOCKED',
        targetType: 'User',
        targetId: target.id,
        scopeType: null,
        scopeId: null,
        result: 'SUCCESS',
      });

      return {
        id: updated.id,
        code: updated.code,
        displayName: updated.displayName,
        email: updated.email,
        status: updated.status,
        emailVerified: updated.emailVerifiedAt !== null,
        isAdministrator: false,
        roles: target.roleAssignments,
        activeSessionCount: 0,
        revokedSessions: revoked.count + demoRevoked,
      };
    });
  }

  async unlockAccount(actor: SessionUser, userId: string) {
    this.assertNonDemoAdministrator(actor);
    const targetId = readNonEmptyString(userId, 'userId');

    return this.prisma.$transaction(async (tx) => {
      await this.assertActorActiveAdministratorInTx(tx, actor.id, {
        targetUserId: targetId,
      });

      const target = await tx.user.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          code: true,
          displayName: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
          demoSlot: true,
          roleAssignments: {
            where: { revokedAt: null },
            select: { role: true, scopeType: true, scopeId: true },
          },
        },
      });
      if (!target) {
        throw new NotFoundException({
          code: 'USER_NOT_FOUND',
          message: 'Target account not found.',
        });
      }
      if (target.demoSlot !== null) {
        throw new ForbiddenException({
          code: 'DEMO_BOUNDARY_VIOLATION',
          message: 'Cannot unlock a demo account from regular administration.',
        });
      }
      if (
        target.roleAssignments.some(
          (grant) => grant.role === Role.ADMINISTRATOR,
        )
      ) {
        throw new BadRequestException({
          code: 'CANNOT_MODIFY_ADMINISTRATOR_ACCOUNT',
          message: 'Administrator accounts cannot be unlocked here.',
        });
      }
      if (target.status !== UserStatus.LOCKED) {
        throw new ConflictException({
          code: 'ACCOUNT_NOT_LOCKED',
          message: 'Account is not currently locked.',
        });
      }

      const nextStatus =
        target.emailVerifiedAt !== null
          ? UserStatus.ACTIVE
          : UserStatus.UNVERIFIED;

      const updated = await tx.user.update({
        where: { id: target.id },
        data: { status: nextStatus },
        select: {
          id: true,
          code: true,
          displayName: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
        },
      });

      await this.audit.record(tx, {
        actorId: actor.id,
        action: 'ACCOUNT_UNLOCKED',
        targetType: 'User',
        targetId: target.id,
        scopeType: null,
        scopeId: null,
        result: 'SUCCESS',
      });

      return {
        id: updated.id,
        code: updated.code,
        displayName: updated.displayName,
        email: updated.email,
        status: updated.status,
        emailVerified: updated.emailVerifiedAt !== null,
        isAdministrator: false,
        roles: target.roleAssignments,
        activeSessionCount: 0,
      };
    });
  }

  async listAuditLogs(
    actor: SessionUser,
    query?: { page?: string; pageSize?: string },
  ) {
    this.assertNonDemoAdministrator(actor);

    const page = parsePositiveIntQuery(query?.page, 1, 'INVALID_PAGE', 'page');
    const pageSize = parsePositiveIntQuery(
      query?.pageSize,
      DEFAULT_AUDIT_PAGE_SIZE,
      'INVALID_PAGE_SIZE',
      'pageSize',
      MAX_AUDIT_PAGE_SIZE,
    );

    const where: Prisma.AuditLogWhereInput = {
      actor: { demoSlot: null },
    };

    const total = await this.prisma.auditLog.count({ where });
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    if (page > totalPages) {
      throw new BadRequestException({
        code: 'PAGE_OUT_OF_RANGE',
        message: `Page ${page} exceeds the last available page (${totalPages}).`,
        totalPages,
      });
    }

    const entries = await this.prisma.auditLog.findMany({
      where,
      select: {
        id: true,
        occurredAt: true,
        actorId: true,
        actor: {
          select: {
            id: true,
            code: true,
            displayName: true,
          },
        },
        action: true,
        targetType: true,
        targetId: true,
        scopeType: true,
        scopeId: true,
        result: true,
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    });

    return {
      items: entries.map((entry) => ({
        ...entry,
        occurredAt: entry.occurredAt.toISOString(),
      })),
      page,
      pageSize,
      total,
      totalPages,
      hasPreviousPage: page > 1,
      hasNextPage: page < totalPages,
    };
  }
}
