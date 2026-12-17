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
import type { PrismaService } from '../prisma.service.js';
import { RoleAssignmentsService } from './role-assignments.service.js';

const adminActor = {
  id: 'usr_admin',
  displayName: 'Administrator',
  roles: [{ role: Role.ADMINISTRATOR, scopeType: null, scopeId: null }],
};

const organiserActor = {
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

function makeTxMocks() {
  const tx = {
    $queryRaw: vi
      .fn()
      .mockResolvedValue([
        { id: 'usr_admin', status: UserStatus.ACTIVE, demo_slot: null },
      ]),
    user: {
      findUnique: vi.fn(),
    },
    organisation: {
      findUnique: vi.fn(),
    },
    event: {
      findUnique: vi.fn(),
    },
    roleAssignment: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  };
  const transactionMock = vi.fn((fn: (client: typeof tx) => Promise<unknown>) =>
    fn(tx),
  );
  const eventFindUnique = vi.fn();
  const prisma = {
    $transaction: transactionMock,
    event: {
      findUnique: eventFindUnique,
    },
    roleAssignment: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    organisation: {
      findMany: vi.fn(),
    },
  } as unknown as PrismaService;
  const auditRecord = vi.fn().mockResolvedValue({ id: 'audit_1' });
  const audit = {
    record: auditRecord,
  } as unknown as AuditService;
  return { tx, prisma, audit, transactionMock, eventFindUnique, auditRecord };
}

describe('RoleAssignmentsService', () => {
  it('blocks demo callers before touching the database', async () => {
    const { prisma, audit, transactionMock } = makeTxMocks();
    const service = new RoleAssignmentsService(prisma, audit);
    const demoAdministrator = { ...adminActor, demo: true };

    await expect(
      service.grantRole(demoAdministrator, {
        userId: 'usr_attendee',
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.assignEventChecker(
        { ...organiserActor, demo: true },
        'evt_published_paid',
        { userId: 'usr_attendee' },
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(transactionMock).not.toHaveBeenCalled();
  });

  it('rejects granting unsupported roles or mismatched scopeType', async () => {
    const { prisma, audit } = makeTxMocks();
    const service = new RoleAssignmentsService(prisma, audit);

    await expect(
      service.grantRole(adminActor, {
        userId: 'usr_attendee',
        role: Role.ADMINISTRATOR,
        scopeId: 'org_club_a',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.grantRole(adminActor, {
        userId: 'usr_attendee',
        role: Role.CHECKER,
        scopeId: 'evt_published_paid',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.grantRole(adminActor, {
        userId: 'usr_attendee',
        role: Role.ORGANISER,
        scopeType: ScopeType.APPROVAL_UNIT,
        scopeId: 'org_unit_a',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects granting regular roles to a demo target user', async () => {
    const { tx, prisma, audit, auditRecord } = makeTxMocks();
    tx.roleAssignment.findFirst.mockResolvedValueOnce({ id: 'ra_admin' });
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_demo_1',
      code: 'usr_demo_1',
      displayName: 'Demo User',
      email: 'demo1@demo.example',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      demoSlot: 1,
    });

    const service = new RoleAssignmentsService(prisma, audit);
    await expect(
      service.grantRole(adminActor, {
        userId: 'usr_demo_1',
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(tx.roleAssignment.create).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('rejects duplicate active grants and inactive organisations', async () => {
    const { tx, prisma, audit, auditRecord } = makeTxMocks();
    const service = new RoleAssignmentsService(prisma, audit);

    // Inactive organisation
    tx.roleAssignment.findFirst.mockResolvedValueOnce({ id: 'ra_admin' });
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_attendee',
      code: 'usr_attendee',
      displayName: 'Attendee',
      email: 'usr_attendee@unievent.example',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      demoSlot: null,
    });
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_club_disabled',
      code: 'org_club_disabled',
      name: 'Disabled Club',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.DISABLED,
    });
    await expect(
      service.grantRole(adminActor, {
        userId: 'usr_attendee',
        role: Role.ORGANISER,
        scopeId: 'org_club_disabled',
      }),
    ).rejects.toThrow(BadRequestException);

    // Duplicate active assignment
    tx.roleAssignment.findFirst
      .mockResolvedValueOnce({ id: 'ra_admin' })
      .mockResolvedValueOnce({ id: 'ra_existing' });
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_attendee',
      code: 'usr_attendee',
      displayName: 'Attendee',
      email: 'usr_attendee@unievent.example',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      demoSlot: null,
    });
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_club_a',
      code: 'org_club_a',
      name: 'Club A',
      type: OrganisationType.CLUB,
      status: OrganisationStatus.ACTIVE,
    });
    await expect(
      service.grantRole(adminActor, {
        userId: 'usr_attendee',
        role: Role.ORGANISER,
        scopeId: 'org_club_a',
      }),
    ).rejects.toThrow(ConflictException);
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('propagates audit failure inside the transaction for grantRole and revokeRole', async () => {
    const { tx, prisma, audit, auditRecord } = makeTxMocks();
    auditRecord.mockRejectedValue(new Error('audit write failed'));
    const service = new RoleAssignmentsService(prisma, audit);

    // Grant audit failure
    tx.roleAssignment.findFirst
      .mockResolvedValueOnce({ id: 'ra_admin' })
      .mockResolvedValueOnce(null);
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_attendee',
      code: 'usr_attendee',
      displayName: 'Attendee',
      email: 'usr_attendee@unievent.example',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      demoSlot: null,
    });
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_unit_a',
      code: 'org_unit_a',
      name: 'Approval Unit A',
      type: OrganisationType.APPROVAL_UNIT,
      status: OrganisationStatus.ACTIVE,
    });
    tx.roleAssignment.create.mockResolvedValueOnce({
      id: 'ra_new',
      userId: 'usr_attendee',
      role: Role.APPROVER,
      scopeType: ScopeType.APPROVAL_UNIT,
      scopeId: 'org_unit_a',
    });

    await expect(
      service.grantRole(adminActor, {
        userId: 'usr_attendee',
        role: Role.APPROVER,
        scopeId: 'org_unit_a',
      }),
    ).rejects.toThrow('audit write failed');
    expect(auditRecord).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actorId: 'usr_admin',
        action: 'ROLE_APPROVER_GRANTED',
        targetType: 'User',
        targetId: 'usr_attendee',
        scopeType: ScopeType.APPROVAL_UNIT,
        scopeId: 'org_unit_a',
        result: 'SUCCESS',
      }),
    );

    // Revoke audit failure
    tx.roleAssignment.findUnique
      .mockResolvedValueOnce({
        id: 'ra_organiser_a',
        userId: 'usr_organiser_club_a',
      })
      .mockResolvedValueOnce({
        id: 'ra_organiser_a',
        userId: 'usr_organiser_club_a',
        role: Role.ORGANISER,
        scopeType: ScopeType.CLUB,
        scopeId: 'org_club_a',
        revokedAt: null,
        user: { demoSlot: null },
      });
    tx.roleAssignment.findFirst.mockResolvedValueOnce({ id: 'ra_admin' });
    tx.roleAssignment.update.mockResolvedValueOnce({
      id: 'ra_organiser_a',
      userId: 'usr_organiser_club_a',
      role: Role.ORGANISER,
      scopeType: ScopeType.CLUB,
      scopeId: 'org_club_a',
      revokedAt: new Date(),
    });

    await expect(
      service.revokeRole(adminActor, 'ra_organiser_a'),
    ).rejects.toThrow('audit write failed');
  });

  it('rejects Organiser checker assignment for ineligible user, wrong event removal, and missing event', async () => {
    const { tx, prisma, audit, eventFindUnique, auditRecord } = makeTxMocks();
    const service = new RoleAssignmentsService(prisma, audit);

    // Missing event on list
    eventFindUnique.mockResolvedValueOnce(null);
    await expect(
      service.listEventCheckers(organiserActor, 'evt_missing'),
    ).rejects.toThrow(NotFoundException);

    // Ineligible locked checker on assign
    tx.$queryRaw.mockResolvedValue([
      {
        id: 'usr_organiser_club_a',
        status: UserStatus.ACTIVE,
        demo_slot: null,
      },
    ]);
    tx.event.findUnique.mockResolvedValueOnce({
      id: 'evt_published_paid',
      title: 'Paid Event',
      clubId: 'org_club_a',
      club: { id: 'org_club_a', status: OrganisationStatus.ACTIVE },
    });
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_club_a',
      status: OrganisationStatus.ACTIVE,
    });
    tx.roleAssignment.findFirst.mockResolvedValueOnce({ id: 'ra_organiser_a' });
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_attendee_locked',
      code: 'usr_attendee_locked',
      displayName: 'Locked',
      email: 'usr_attendee_locked@unievent.example',
      status: UserStatus.LOCKED,
      emailVerifiedAt: new Date(),
      demoSlot: null,
    });

    await expect(
      service.assignEventChecker(organiserActor, 'evt_published_paid', {
        userId: 'usr_attendee_locked',
      }),
    ).rejects.toThrow(BadRequestException);

    // Wrong event on removeEventChecker
    tx.event.findUnique.mockResolvedValueOnce({
      id: 'evt_published_paid',
      clubId: 'org_club_a',
    });
    tx.roleAssignment.findUnique
      .mockResolvedValueOnce({
        id: 'ra_checker_free',
        userId: 'usr_checker_other_evt',
      })
      .mockResolvedValueOnce({
        id: 'ra_checker_free',
        userId: 'usr_checker_other_evt',
        role: Role.CHECKER,
        scopeType: ScopeType.EVENT,
        scopeId: 'evt_published_free',
        revokedAt: null,
        user: { demoSlot: null },
      });
    tx.roleAssignment.findFirst.mockResolvedValueOnce({ id: 'ra_organiser_a' });

    await expect(
      service.removeEventChecker(
        organiserActor,
        'evt_published_paid',
        'ra_checker_free',
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(tx.roleAssignment.update).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('propagates audit failure inside the transaction for assignEventChecker and removeEventChecker', async () => {
    const { tx, prisma, audit, auditRecord } = makeTxMocks();
    auditRecord.mockRejectedValue(new Error('checker audit failed'));
    tx.$queryRaw.mockResolvedValue([
      {
        id: 'usr_organiser_club_a',
        status: UserStatus.ACTIVE,
        demo_slot: null,
      },
    ]);
    const service = new RoleAssignmentsService(prisma, audit);

    // Assign audit failure
    tx.event.findUnique.mockResolvedValueOnce({
      id: 'evt_published_paid',
      title: 'Paid Event',
      clubId: 'org_club_a',
      club: { id: 'org_club_a', status: OrganisationStatus.ACTIVE },
    });
    tx.organisation.findUnique.mockResolvedValueOnce({
      id: 'org_club_a',
      status: OrganisationStatus.ACTIVE,
    });
    tx.roleAssignment.findFirst
      .mockResolvedValueOnce({ id: 'ra_organiser_a' })
      .mockResolvedValueOnce(null);
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'usr_attendee',
      code: 'usr_attendee',
      displayName: 'Attendee',
      email: 'usr_attendee@unievent.example',
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
      demoSlot: null,
    });
    tx.roleAssignment.create.mockResolvedValueOnce({
      id: 'ra_chk_new',
      userId: 'usr_attendee',
      role: Role.CHECKER,
      scopeType: ScopeType.EVENT,
      scopeId: 'evt_published_paid',
    });

    await expect(
      service.assignEventChecker(organiserActor, 'evt_published_paid', {
        userId: 'usr_attendee',
      }),
    ).rejects.toThrow('checker audit failed');

    // Remove audit failure
    tx.event.findUnique.mockResolvedValueOnce({
      id: 'evt_published_paid',
      clubId: 'org_club_a',
    });
    tx.roleAssignment.findUnique
      .mockResolvedValueOnce({
        id: 'ra_checker_paid',
        userId: 'usr_checker_evt',
      })
      .mockResolvedValueOnce({
        id: 'ra_checker_paid',
        userId: 'usr_checker_evt',
        role: Role.CHECKER,
        scopeType: ScopeType.EVENT,
        scopeId: 'evt_published_paid',
        revokedAt: null,
        user: { demoSlot: null },
      });
    tx.roleAssignment.findFirst.mockResolvedValueOnce({ id: 'ra_organiser_a' });
    tx.roleAssignment.update.mockResolvedValueOnce({
      id: 'ra_checker_paid',
      userId: 'usr_checker_evt',
      role: Role.CHECKER,
      scopeType: ScopeType.EVENT,
      scopeId: 'evt_published_paid',
      revokedAt: new Date(),
    });

    await expect(
      service.removeEventChecker(
        organiserActor,
        'evt_published_paid',
        'ra_checker_paid',
      ),
    ).rejects.toThrow('checker audit failed');
  });
});
