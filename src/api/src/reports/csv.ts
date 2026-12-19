type TicketRow = {
  id: string;
  issuedAt: Date;
  attendance: { checkedInAt: Date | null; checkedOutAt: Date | null } | null;
  reservation: {
    priceVnd: number;
    confirmingPaymentReceipt: { amountVnd: number | null } | null;
    ticketType: { name: string };
    attendee: { displayName: string; email: string };
  };
};

function timestamp(date?: Date | null) {
  return date
    ? new Date(date.getTime() + 7 * 3600000)
        .toISOString()
        .replace(/(?:\.000)?Z$/, '+07:00')
    : '';
}

function cell(value: string) {
  const safe = /^\s*[=+\-@\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csvFor(title: string, tickets: TicketRow[]) {
  const lines = [
    'ticket_id,event_title,ticket_type,attendee_name,attendee_email,payment_status,issued_at,check_in_at,check_out_at,attendance_state',
  ];
  for (const { id, issuedAt, attendance, reservation } of tickets) {
    const {
      priceVnd,
      confirmingPaymentReceipt: receipt,
      ticketType,
      attendee,
    } = reservation;
    const free = priceVnd === 0 && !receipt;
    if (!free && !(priceVnd > 0 && receipt?.amountVnd === priceVnd))
      throw new Error('Invalid ticket payment');
    const checkIn = attendance?.checkedInAt;
    const checkOut = attendance?.checkedOutAt;
    if (checkOut && !checkIn) throw new Error('Invalid attendance');
    lines.push(
      [
        id,
        title,
        ticketType.name,
        attendee.displayName,
        attendee.email,
        free ? 'FREE' : 'PAID',
        timestamp(issuedAt),
        timestamp(checkIn),
        timestamp(checkOut),
        checkOut ? 'Checked Out' : checkIn ? 'Checked In' : 'Not Checked In',
      ]
        .map(cell)
        .join(','),
    );
  }
  return Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
}
