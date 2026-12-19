import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  OrganisationStatus,
  OrganisationType,
  Role,
  ScopeType,
  UserStatus,
} from '../../generated/prisma/client.js';
import type { AuditService } from '../audit.service.js';
import type { ClockService } from '../events/clock.service.js';
import type { PrismaService } from '../prisma.service.js';
import { AdministratorManagementService } from './admin-management.service.js';

const fixedNow = new Date('2026-12-17T09:00:00.000Z');

const adminActor = {
  id: 'usr_admin',
  displayName: 'Administrator',
  roles: [{ role: Role.ADMINISTRATOR, scopeType: null, scopeId: null }],
};

const nonAdministratorActor = {
  id: 'usr_organiser_club_a',
  displayName: 'Club A Organiser',
  roles: [
    {
      role: Role.ORGANISER,
      scopeType: ScopeType.CLUB,
      scopeId: 'org_club_a',
    },
  ],
};

function makeMocks() {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { id: 'usr_admin', status: UserStatus.ACTIVE, demo_slot: null },
      ]),
    roleAssignment: {
      findFirst: vi.fn().mockResolvedValue({ id: 'ra_admin' }),
    },
    organisation: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
    },
    event: {
      count: vi.fn().mockResolvedValue(0),
    },
    allocation: {
      count: vi.fn().mockResolvedValue(0),
    },
    paymentException: {
      count: vi.fn().mockResolvedValue(0),
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    session: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };

  const transactionMock = vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
    fn(tx),
  );

  const auditLogCount = vi.fn();
  const auditLogFindMany = vi.fn();

  const prisma = {
    $transaction: transactionMock,
    organisation: {
      findMany: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
    },
    event: {
      count: vi.fn().mockResolvedValue(0),
    },
    allocation: {
      count: vi.fn().mockResolvedValue(0),
    },
    paymentException: {
      count: vi.fn().mockResolvedValue(0),
    },
    user: {
      findMany: vi.fn(),
    },
    auditLog: {
      count: auditLogCount,
      findMany: auditLogFindMany,
    },
  } as unknown as PrismaService;

  const auditRecord = vi.fn().mockResolvedValue({ id: 'audit_1' });
  const audit = { record: auditRecord } as unknown as AuditService;
  const clock = { now: () => fixedNow } as unknown as ClockService;

  return {
    tx,
    prisma,
    audit,
    clock,
    transactionMock,
    auditRecord,
    auditLogCount,
    auditLogFindMany,
  };
}

describe('AdministratorManagementService', () => {
  it('blocks demo and non-admin callers across all operations without touching the DB', async () => {
    const { prisma, audit, clock, transactionMock } = makeMocks();
    const service = new AdministratorManagementService(prisma, audit, clock);
    const demoAdministrator = { ...adminActor, demo: true };

    for (const actor of [demoAdministrator, nonAdministratorActor]) {
      await expect(service.listOrganisations(actor)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.createOrganisation(actor, {
          code: 'org_x',
          name: 'Org X',
          type: OrganisationType.APPROVAL_UNIT,
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.renameOrganisation(actor, 'org_club_a', { name: 'New' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.deactivateOrganisation(actor, 'org_club_a'),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.listAccounts(actor)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(service.lockAccount(actor, 'usr_attendee')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        service.unlockAccount(actor, 'usr_attendee_locked'),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.listAuditLogs(actor)).rejects.toThrow(
        ForbiddenException,
      );
    }

    expect(transactionMock).not.toHaveBeenCalled();
  });

  it('validates organisation creation (code, type, active approval unit, duplicate code) without writing audit', async () => {
    const { tx, prisma, audit, clock, auditRecord } = makeMocks();
    const service = new AdministratorManagementService(prisma, audit, clock);

    // Club missing approvalUnitId
    await expect(
      service.createOrganisation(adminActor, {
        code: 'org_new_club',
        name: 'New Club',
        type: OrganisationType.CLUB,
      }),
    ).rejects.toThrow(BadRequestException);

    // Approval unit with approvalUnitId
    await expect(
      service.createOrganisation(adminActor, {
        code: 'org_new_unit',
        name: 'New Unit',
        type: OrganisationType.APPROVAL_UNIT,
        approvalUnitId: 'org_unit_a',
      }),
    ).rejects.toThrow(BadRequestException);

    // Duplicate code -> 409
    tx.organisation.findFirst.mockResolvedValueOnce({ id: 'org_existing' });
    await expect(
      service.createOrganisation(adminActor, {
        code: 'org_club_a',
        name: 'Duplicate Club',
        type: OrganisationType.APPROVAL_UNIT,
      }),
    ).rejects.toThrow(ConflictException);

    // Club with inactive approval unit -> 400
    tx.organisation.findFirst.mockResolvedValueOnce(null);
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_unit_disabled',
      code: 'org_unit_disabled',
      name: 'Disabled Unit',
      type: OrganisationType.APPROVAL_UNIT,
      status: OrganisationStatus.DISABLED,
    });
    await expect(
      service.createOrganisation(adminActor, {
        code: 'org_club_bad_unit',
        name: 'Bad Unit Club',
        type: OrganisationType.CLUB,
        approvalUnitId: 'org_unit_disabled',
      }),
    ).rejects.toThrow(BadRequestException);

    // Valid Club creation succeeds without audit log (outside BR-11)
    tx.organisation.findFirst.mockResolvedValueOnce(null);
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_unit_a',
      code: 'org_unit_a',
      name: 'Approval Unit A',
      type: OrganisationType.APPROVAL_UNIT,
      status: OrganisationStatus.ACTIVE,
    });
    tx.organisation.create.mockResolvedValueOnce({
      id: 'org_club_new',
      code: 'org_club_new',
      name: 'New Club',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
      approvalUnitId: 'org_unit_a',
      approvalUnit: {
        id: 'org_unit_a',
        code: 'org_unit_a',
        name: 'Approval Unit A',
        status: OrganisationStatus.ACTIVE,
      },
    });

    const created = await service.createOrganisation(adminActor, {
      code: 'org_club_new',
      name: 'New Club',
      type: OrganisationType.CLUB,
      approvalUnitId: 'org_unit_a',
    });
    expect(created.code).toBe('org_club_new');
    expect(created.approvalUnitId).toBe('org_unit_a');
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('rejects changing immutable fields on organisation rename and updates only name without audit', async () => {
    const { tx, prisma, audit, clock, auditRecord } = makeMocks();
    const service = new AdministratorManagementService(prisma, audit, clock);
    const existing = {
      id: 'org_club_1',
      code: 'org_club_1',
      name: 'Original Club',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
      approvalUnitId: 'org_unit_a',
    };

    for (const payload of [
      { code: 'org_club_changed', name: 'Renamed' },
      { type: OrganisationType.APPROVAL_UNIT, name: 'Renamed' },
      { approvalUnitId: 'org_unit_b', name: 'Renamed' },
      { status: OrganisationStatus.DISABLED, name: 'Renamed' },
    ]) {
      tx.organisation.findUnique.mockResolvedValueOnce(existing);
      await expect(
        service.renameOrganisation(adminActor, 'org_club_1', payload),
      ).rejects.toThrow(BadRequestException);
    }
    expect(tx.organisation.update).not.toHaveBeenCalled();

    // Valid rename updates only name
    tx.organisation.findUnique.mockResolvedValueOnce(existing);
    tx.organisation.update.mockResolvedValueOnce({
      ...existing,
      name: 'Renamed Club',
      approvalUnit: {
        id: 'org_unit_a',
        code: 'org_unit_a',
        name: 'Approval Unit A',
        status: OrganisationStatus.ACTIVE,
      },
    });

    const renamed = await service.renameOrganisation(adminActor, 'org_club_1', {
      name: '  Renamed Club  ',
    });
    expect(renamed.name).toBe('Renamed Club');
    expect(renamed.code).toBe('org_club_1');
    expect(tx.organisation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'org_club_1' },
        data: { name: 'Renamed Club' },
      }),
    );
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'active dependent Club',
      orgType: OrganisationType.APPROVAL_UNIT,
      setup: (tx: ReturnType<typeof makeMocks>['tx']) =>
        tx.organisation.count.mockResolvedValueOnce(1),
      expectedCode: 'ACTIVE_DEPENDENT_CLUB',
    },
    {
      label: 'Submitted proposal',
      orgType: OrganisationType.CLUB,
      setup: (tx: ReturnType<typeof makeMocks>['tx']) =>
        tx.event.count
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(0),
      expectedCode: 'SUBMITTED_PROPOSAL',
    },
    {
      label: 'future Published Event',
      orgType: OrganisationType.CLUB,
      setup: (tx: ReturnType<typeof makeMocks>['tx']) =>
        tx.event.count
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(0),
      expectedCode: 'FUTURE_PUBLISHED_EVENT',
    },
    {
      label: 'ongoing Published Event',
      orgType: OrganisationType.CLUB,
      setup: (tx: ReturnType<typeof makeMocks>['tx']) =>
        tx.event.count
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(1),
      expectedCode: 'ONGOING_PUBLISHED_EVENT',
    },
    {
      label: 'unreleased Allocation',
      orgType: OrganisationType.CLUB,
      setup: (tx: ReturnType<typeof makeMocks>['tx']) =>
        tx.allocation.count.mockResolvedValueOnce(2),
      expectedCode: 'UNRELEASED_ALLOCATION',
    },
    {
      label: 'unresolved Payment Exception',
      orgType: OrganisationType.CLUB,
      setup: (tx: ReturnType<typeof makeMocks>['tx']) =>
        tx.paymentException.count.mockResolvedValueOnce(1),
      expectedCode: 'UNRESOLVED_PAYMENT_EXCEPTION',
    },
  ])(
    'blocks organisation deactivation on BR-10 dependency: $label',
    async ({ orgType, setup, expectedCode }) => {
      const { tx, prisma, audit, clock, auditRecord } = makeMocks();
      const service = new AdministratorManagementService(prisma, audit, clock);

      tx.organisation.findUnique.mockResolvedValueOnce({
        id: 'org_target',
        code: 'org_target',
        name: 'Target Org',
        type: orgType,
        status: OrganisationStatus.ACTIVE,
        approvalUnitId: orgType === OrganisationType.CLUB ? 'org_unit_a' : null,
      });
      setup(tx);

      let caught: unknown;
      try {
        await service.deactivateOrganisation(adminActor, 'org_target');
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ConflictException);
      const response = (caught as ConflictException).getResponse() as {
        code: string;
        blockers: { code: string }[];
      };
      expect(response.code).toBe('ORGANISATION_DEACTIVATION_BLOCKED');
      expect(response.blockers.map((b) => b.code)).toContain(expectedCode);
      expect(tx.organisation.update).not.toHaveBeenCalled();
      expect(auditRecord).not.toHaveBeenCalled();
    },
  );

  it('checks BR-10 dependencies on a single transaction connection without overlapping queries', async () => {
    const { tx, prisma, audit, clock } = makeMocks();
    const service = new AdministratorManagementService(prisma, audit, clock);
    tx.organisation.findUnique.mockResolvedValue({
      id: 'org_unit_a',
      type: OrganisationType.APPROVAL_UNIT,
      status: OrganisationStatus.ACTIVE,
    });
    let busy = false;
    const count = async (value: number) => {
      if (busy) throw new Error('Transaction connection is busy');
      busy = true;
      await Promise.resolve();
      busy = false;
      return value;
    };
    tx.organisation.count.mockImplementation(() => count(0));
    tx.event.count.mockImplementation(() => count(0));
    tx.allocation.count.mockImplementation(() => count(0));
    tx.paymentException.count.mockImplementation(() => count(1));

    await expect(service.deactivateOrganisation(adminActor, 'org_unit_a'))
      .rejects.toMatchObject({
        response: { blockers: [expect.objectContaining({ code: 'UNRESOLVED_PAYMENT_EXCEPTION' })] },
      });
    expect(tx.organisation.update).not.toHaveBeenCalled();
  });

  it('deactivates dependency-free organisation with audit and propagates audit failure', async () => {
    const { tx, prisma, audit, clock, auditRecord } = makeMocks();
    const service = new AdministratorManagementService(prisma, audit, clock);

    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_clean',
      code: 'org_clean',
      name: 'Clean Club',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
      approvalUnitId: 'org_unit_a',
    });
    tx.organisation.update.mockResolvedValueOnce({
      id: 'org_clean',
      code: 'org_clean',
      name: 'Clean Club',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.DISABLED,
      approvalUnitId: 'org_unit_a',
      approvalUnit: null,
    });

    const result = await service.deactivateOrganisation(
      adminActor,
      'org_clean',
    );
    expect(result.status).toBe(OrganisationStatus.DISABLED);
    expect(auditRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actorId: 'usr_admin',
        action: 'ORGANISATION_DEACTIVATED',
        targetType: 'Organisation',
        targetId: 'org_clean',
        scopeType: ScopeType.CLUB,
        scopeId: 'org_clean',
        result: 'SUCCESS',
      }),
    );

    // Audit failure propagates to roll back the transaction
    auditRecord.mockRejectedValueOnce(new Error('audit failed'));
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_clean',
      code: 'org_clean',
      name: 'Clean Club',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
      approvalUnitId: 'org_unit_a',
    });
    tx.organisation.update.mockResolvedValueOnce({
      id: 'org_clean',
      code: 'org_clean',
      name: 'Clean Club',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.DISABLED,
      approvalUnitId: 'org_unit_a',
      approvalUnit: null,
    });

    await expect(
      service.deactivateOrganisation(adminActor, 'org_clean'),
    ).rejects.toThrow('audit failed');
  });

  it('enforces lock/unlock rules: rejects Administrator, demo target, invalid state; revokes sessions on lock; keeps sessions revoked on unlock', async () => {
    const { tx, prisma, audit, clock, auditRecord } = makeMocks();
    const service = new AdministratorManagementService(prisma, audit, clock);

    // Missing user -> 404
    tx.user.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.lockAccount(adminActor, 'usr_missing'),
    ).rejects.toThrow(NotFoundException);

    // Demo user -> 403
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_demo_1',
      code: 'usr_demo_1',
      displayName: 'Demo',
      email: 'demo@demo.example',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: fixedNow,
      demoSlot: 1,
      roleAssignments: [],
    });
    await expect(service.lockAccount(adminActor, 'usr_demo_1')).rejects.toThrow(
      ForbiddenException,
    );

    // Administrator target -> 400
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_other_admin',
      code: 'usr_other_admin',
      displayName: 'Other Admin',
      email: 'admin2@student.hcmus.edu.vn',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: fixedNow,
      demoSlot: null,
      roleAssignments: [
        { role: Role.ADMINISTRATOR, scopeType: null, scopeId: null },
      ],
    });
    await expect(
      service.lockAccount(adminActor, 'usr_other_admin'),
    ).rejects.toThrow(BadRequestException);

    // Unverified target -> 400
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_unverified',
      code: 'usr_unverified',
      displayName: 'Unverified',
      email: 'unverified@student.hcmus.edu.vn',
      status: UserStatus.UNVERIFIED,
      emailVerifiedAt: null,
      demoSlot: null,
      roleAssignments: [
        { role: Role.ATTENDEE, scopeType: null, scopeId: null },
      ],
    });
    await expect(
      service.lockAccount(adminActor, 'usr_unverified'),
    ).rejects.toThrow(BadRequestException);

    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.session.updateMany).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();

    // Lock active regular user -> revokes sessions and writes ACCOUNT_LOCKED
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_target',
      code: 'usr_target',
      displayName: 'Regular User',
      email: 'regular@student.hcmus.edu.vn',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: fixedNow,
      demoSlot: null,
      roleAssignments: [
        { role: Role.ATTENDEE, scopeType: null, scopeId: null },
      ],
    });
    tx.user.update.mockResolvedValueOnce({
      id: 'usr_target',
      code: 'usr_target',
      displayName: 'Regular User',
      email: 'regular@student.hcmus.edu.vn',
      status: UserStatus.LOCKED,
      emailVerifiedAt: fixedNow,
    });
    tx.session.updateMany.mockResolvedValueOnce({ count: 2 });

    const locked = await service.lockAccount(adminActor, 'usr_target');
    expect(locked.status).toBe(UserStatus.LOCKED);
    expect(locked.revokedSessions).toBe(2);
    expect(tx.session.updateMany).toHaveBeenCalledWith({
      where: { userId: 'usr_target', revokedAt: null },
      data: { revokedAt: fixedNow },
    });
    expect(auditRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actorId: 'usr_admin',
        action: 'ACCOUNT_LOCKED',
        targetType: 'User',
        targetId: 'usr_target',
        result: 'SUCCESS',
      }),
    );

    // Unlock locked regular user -> restores ACTIVE, does NOT touch sessions, writes ACCOUNT_UNLOCKED
    tx.session.updateMany.mockClear();
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_target',
      code: 'usr_target',
      displayName: 'Regular User',
      email: 'regular@student.hcmus.edu.vn',
      status: UserStatus.LOCKED,
      emailVerifiedAt: fixedNow,
      demoSlot: null,
      roleAssignments: [
        { role: Role.ATTENDEE, scopeType: null, scopeId: null },
      ],
    });
    tx.user.update.mockResolvedValueOnce({
      id: 'usr_target',
      code: 'usr_target',
      displayName: 'Regular User',
      email: 'regular@student.hcmus.edu.vn',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: fixedNow,
    });

    const unlocked = await service.unlockAccount(adminActor, 'usr_target');
    expect(unlocked.status).toBe(UserStatus.ACTIVE);
    expect(tx.session.updateMany).not.toHaveBeenCalled();
    expect(auditRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actorId: 'usr_admin',
        action: 'ACCOUNT_UNLOCKED',
        targetType: 'User',
        targetId: 'usr_target',
        result: 'SUCCESS',
      }),
    );

    // Unlocking already active user -> 409
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_target',
      code: 'usr_target',
      displayName: 'Regular User',
      email: 'regular@student.hcmus.edu.vn',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: fixedNow,
      demoSlot: null,
      roleAssignments: [
        { role: Role.ATTENDEE, scopeType: null, scopeId: null },
      ],
    });
    await expect(
      service.unlockAccount(adminActor, 'usr_target'),
    ).rejects.toThrow(ConflictException);
  });

  it('validates audit log pagination boundaries (0, negative, 1, last, last + 1) and returns newest-first entries', async () => {
    const { prisma, audit, clock, auditLogCount, auditLogFindMany } =
      makeMocks();
    const service = new AdministratorManagementService(prisma, audit, clock);

    // Invalid pages: 0, negative, non-numeric
    for (const page of ['0', '-1', 'abc', '1.5']) {
      await expect(service.listAuditLogs(adminActor, { page })).rejects.toThrow(
        BadRequestException,
      );
    }

    // Invalid pageSize
    for (const pageSize of ['0', '-5', '101', 'xyz']) {
      await expect(
        service.listAuditLogs(adminActor, { page: '1', pageSize }),
      ).rejects.toThrow(BadRequestException);
    }

    // 5 entries with pageSize=2 -> totalPages = 3
    auditLogCount.mockResolvedValue(5);
    auditLogFindMany.mockResolvedValueOnce([
      {
        id: 'audit_5',
        occurredAt: new Date('2026-12-17T08:05:00.000Z'),
        actorId: 'usr_admin',
        actor: { id: 'usr_admin', code: 'usr_admin', displayName: 'Admin' },
        action: 'ACCOUNT_LOCKED',
        targetType: 'User',
        targetId: 'usr_attendee',
        scopeType: null,
        scopeId: null,
        result: 'SUCCESS',
      },
    ]);

    const lastPage = await service.listAuditLogs(adminActor, {
      page: '3',
      pageSize: '2',
    });
    expect(lastPage).toMatchObject({
      page: 3,
      pageSize: 2,
      total: 5,
      totalPages: 3,
      hasPreviousPage: true,
      hasNextPage: false,
    });
    expect(auditLogFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { actor: { demoSlot: null } },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        skip: 4,
        take: 2,
      }),
    );

    // page = last + 1 -> 400 PAGE_OUT_OF_RANGE
    await expect(
      service.listAuditLogs(adminActor, { page: '4', pageSize: '2' }),
    ).rejects.toThrow(BadRequestException);
  });
});
