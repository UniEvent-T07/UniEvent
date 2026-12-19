import { csvFor } from './csv.js';
import { checkInRate } from './reports.service.js';

const ticket = {
  id: 'T1',
  issuedAt: new Date('2026-12-06T11:05:00Z'),
  attendance: null,
  reservation: {
    priceVnd: 0,
    confirmingPaymentReceipt: null,
    ticketType: { name: 'Free' },
    attendee: {
      displayName: 'Nguyễn Văn "A",\nK48',
      email: 'csv-test@student.hcmus.edu.vn',
    },
  },
};

it.each([
  [0, 0, 0],
  [1, 3, 33.3],
  [2, 3, 66.7],
  [3, 3, 100],
  [2, 4, 50],
])('rounds %i of %i', (n, total, rate) => {
  expect(checkInRate(n, total)).toBe(rate);
});

it.each(['=1+1', '+1+1', '-1+1', '@SUM(A1)', '\t=1+1', '\r=1+1'])(
  'escapes %j in text fields',
  (value) => {
    const reservation = {
      ...ticket.reservation,
      ticketType: { name: value },
      attendee: { ...ticket.reservation.attendee, displayName: value },
    };
    const csv = csvFor(value, [{ ...ticket, reservation }]).toString();
    expect(csv).toContain(
      ['T1', "'" + value, "'" + value, "'" + value]
        .map((v) => '"' + v + '"')
        .join(','),
    );
  },
);

it.each(['+', '-', '=', ''])(
  'protects email prefix %j and preserves quoted text',
  (prefix) => {
    const attendee = {
      ...ticket.reservation.attendee,
      email: prefix + ticket.reservation.attendee.email,
    };
    const csv = csvFor('Test', [
      { ...ticket, reservation: { ...ticket.reservation, attendee } },
    ]).toString();
    expect(csv).toContain(
      '"Nguyễn Văn ""A"",\nK48","' +
        (prefix ? "'" : '') +
        attendee.email +
        '","FREE","2026-12-06T18:05:00+07:00","","","Not Checked In"',
    );
  },
);

it('fails the entire export on an unconfirmed paid ticket', () => {
  expect(() =>
    csvFor('Test', [
      ticket,
      { ...ticket, reservation: { ...ticket.reservation, priceVnd: 50000 } },
    ]),
  ).toThrow('payment');
});
