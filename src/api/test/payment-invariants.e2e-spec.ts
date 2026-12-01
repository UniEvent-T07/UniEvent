import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { Prisma, ReservationStatus } from '../generated/prisma/client.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma.service.js';

describe('Setup v0 payment fixtures and database constraints', () => {
  let prisma: PrismaService;
  let close: (() => Promise<void>) | undefined;
  const rollback = new Error('Roll back test data');

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    close = () => module.close();
    await module.init();
    prisma = module.get(PrismaService);
  });

  afterAll(async () => close?.());

  async function rolledBackWrite(
    write: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) {
    await prisma.$transaction(async (tx) => {
      await write(tx);
      throw rollback;
    });
  }

  async function holdingReservation(
    tx: Prisma.TransactionClient,
    priceVnd: number,
  ) {
    return tx.reservation.create({
      data: {
        attendeeId: 'usr_attendee',
        ticketTypeId: priceVnd === 0 ? 'tt_free_open' : 'tt_locked',
        requestCode: randomUUID(),
        priceVnd,
        status: 'HOLDING',
      },
    });
  }

  async function receiptFor(
    tx: Prisma.TransactionClient,
    reservationId: string,
  ) {
    return tx.paymentReceipt.create({
      data: { reservationId, providerReference: randomUUID() },
    });
  }

  it.each<{ status: ReservationStatus; priceVnd: number; confirming: boolean }>(
    [
      { status: 'CONFIRMED', priceVnd: 50_000, confirming: false },
      { status: 'ISSUED', priceVnd: 50_000, confirming: false },
      { status: 'HOLDING', priceVnd: 50_000, confirming: true },
      { status: 'EXPIRED', priceVnd: 50_000, confirming: true },
      { status: 'ISSUED', priceVnd: 0, confirming: true },
    ],
  )(
    'rejects $status with price $priceVnd and confirming receipt=$confirming',
    async ({ status, priceVnd, confirming }) => {
      await expect(
        rolledBackWrite(async (tx) => {
          const reservation = await holdingReservation(tx, priceVnd);
          const receipt = confirming
            ? await receiptFor(tx, reservation.id)
            : null;
          await tx.reservation.update({
            where: { id: reservation.id },
            data: { status, confirmingPaymentReceiptId: receipt?.id ?? null },
          });
        }),
      ).rejects.toThrow('reservations_confirming_receipt_state_check');
    },
  );

  it('accepts a paid confirmation with its own receipt, followed by issuance', async () => {
    await expect(
      rolledBackWrite(async (tx) => {
        const reservation = await holdingReservation(tx, 50_000);
        const receipt = await receiptFor(tx, reservation.id);
        await tx.reservation.update({
          where: { id: reservation.id },
          data: { status: 'CONFIRMED', confirmingPaymentReceiptId: receipt.id },
        });
        await tx.reservation.update({
          where: { id: reservation.id },
          data: { status: 'ISSUED' },
        });
      }),
    ).rejects.toThrow(rollback);
  });

  it('rejects confirming a reservation with a receipt from another reservation', async () => {
    await expect(
      rolledBackWrite(async (tx) => {
        const reservation = await holdingReservation(tx, 50_000);
        await tx.reservation.update({
          where: { id: reservation.id },
          data: {
            status: 'CONFIRMED',
            confirmingPaymentReceiptId: 'rcpt_confirming_paid',
          },
        });
      }),
    ).rejects.toThrow('reservations_confirming_payment_receipt_id_id_fkey');
  });

  it.each(['replace', 'clear'] as const)(
    'rejects attempts to %s a receipt after confirmation',
    async (action) => {
      await expect(
        rolledBackWrite(async (tx) => {
          const id = 'res_issued_paid';
          const replacement =
            action === 'replace' ? await receiptFor(tx, id) : null;
          await tx.reservation.update({
            where: { id },
            data: { confirmingPaymentReceiptId: replacement?.id ?? null },
          });
        }),
      ).rejects.toThrow(
        'Confirming Payment Receipt cannot be changed after confirmation',
      );
    },
  );

  it('rejects an exception without a target', async () => {
    await expect(
      rolledBackWrite((tx) =>
        tx.paymentException.create({ data: { kind: 'MISMATCH' } }),
      ),
    ).rejects.toThrow('payment_exceptions_has_target_check');
  });

  it('rejects an exception whose receipt belongs to another reservation', async () => {
    await expect(
      rolledBackWrite((tx) =>
        tx.paymentException.create({
          data: {
            kind: 'MISMATCH',
            reservationId: 'res_expired',
            paymentReceiptId: 'rcpt_confirming_paid',
          },
        }),
      ),
    ).rejects.toThrow('payment_exceptions_receipt_reservation_fkey');
  });

  it('preserves unmatched evidence, issued-ticket coverage, and refund history after seeding', async () => {
    const unmatched = await prisma.paymentException.findUniqueOrThrow({
      where: { id: 'pex_unmatched' },
      include: { paymentReceipt: true },
    });
    expect(unmatched.reservationId).toBeNull();
    expect(unmatched.paymentReceipt).toMatchObject({
      reservationId: null,
      reconciliationStatus: 'UNMATCHED',
    });

    const reservations = await prisma.reservation.findMany({
      where: {
        ticketType: { eventId: 'evt_published_paid' },
        priceVnd: { gt: 0 },
        status: { in: ['CONFIRMED', 'ISSUED'] },
      },
      include: {
        confirmingPaymentReceipt: true,
        ticket: { include: { attendance: true } },
      },
    });
    const revenue = reservations.reduce(
      (total, reservation) =>
        total + (reservation.confirmingPaymentReceipt?.amountVnd ?? 0),
      0,
    );
    expect(revenue).toBe(250_000);
    expect(reservations.filter(({ ticket }) => ticket)).toHaveLength(3);
    expect(
      reservations.filter(({ ticket }) => ticket?.attendance?.checkedInAt),
    ).toHaveLength(2);
    expect(
      reservations.find(({ id }) => id === 'res_issued_paid')?.ticket,
    ).toMatchObject({ attendance: null });
    const legacyUnchecked = await prisma.attendanceRecord.findUniqueOrThrow({
      where: { ticketId: 'tkt_issued_free' },
    });
    expect(legacyUnchecked).toMatchObject({
      checkedInAt: null,
      checkedOutAt: null,
    });

    const refund = await prisma.externalRefund.findUniqueOrThrow({
      where: { id: 'refund_full' },
      include: { paymentReceipt: true },
    });
    const audit = await prisma.auditLog.findUniqueOrThrow({
      where: { id: 'audit_payment_resolution' },
    });
    const resolved = await prisma.paymentException.findUniqueOrThrow({
      where: { id: 'pex_resolved_refund' },
    });
    expect(refund.refundedAt.getTime()).toBeGreaterThan(
      refund.paymentReceipt.receivedAt.getTime(),
    );
    expect(audit.occurredAt.getTime()).toBeGreaterThan(
      refund.refundedAt.getTime(),
    );
    expect(resolved.resolvedAt).toEqual(audit.occurredAt);
  });
});
