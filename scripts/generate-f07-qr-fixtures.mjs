#!/usr/bin/env node
/**
 * Deterministic test-only QR payload generator for F07 manual & physical-phone tests.
 * Uses the exact shared F05/F06/F07 HMAC-SHA256 format: `UE1.<ticketId>.<eventId>.<sig>`.
 *
 * Usage:
 *   TICKET_QR_SECRET=<test-secret> node scripts/generate-f07-qr-fixtures.mjs
 *
 * Never pass a production secret or commit generated production tokens into Git.
 */

import { createHmac } from 'node:crypto';

const secret =
  process.env.TICKET_QR_SECRET?.trim() ||
  process.env.SESSION_SECRET?.trim() ||
  'local-only-unievent-session-secret-change-in-staging';

function sign(ticketId, eventId) {
  const payload = `UE1.${ticketId}.${eventId}`;
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

const fixtures = [
  {
    caseRef: 'TC-F07-01 / TC-F07-09 (paid unchecked)',
    ticketId: 'tkt_issued_unchecked',
    eventId: 'evt_published_paid',
    token: sign('tkt_issued_unchecked', 'evt_published_paid'),
  },
  {
    caseRef: 'TC-F07-01 compat / TC-F07-02 wrong-event',
    ticketId: 'tkt_issued_free',
    eventId: 'evt_published_free',
    token: sign('tkt_issued_free', 'evt_published_free'),
  },
  {
    caseRef: 'TC-F07-02 / TC-F07-10 (already checked-in)',
    ticketId: 'tkt_checked_in',
    eventId: 'evt_published_paid',
    token: sign('tkt_checked_in', 'evt_published_paid'),
  },
  {
    caseRef: 'TC-F07-02 (already checked-out)',
    ticketId: 'tkt_checked_out',
    eventId: 'evt_published_paid',
    token: sign('tkt_checked_out', 'evt_published_paid'),
  },
  {
    caseRef: 'TC-F07-07 (tampered signature)',
    ticketId: 'tkt_issued_unchecked',
    eventId: 'evt_published_paid',
    token: `${sign('tkt_issued_unchecked', 'evt_published_paid').slice(0, -4)}XXXX`,
  },
  {
    caseRef: 'TC-F07-07 (unsigned payload)',
    ticketId: 'tkt_issued_unchecked',
    eventId: 'evt_published_paid',
    token: 'UE1.tkt_issued_unchecked.evt_published_paid',
  },
  {
    caseRef: 'TC-F07-08 (well-signed unknown Ticket ID)',
    ticketId: 'tkt_absent_from_db_999',
    eventId: 'evt_published_paid',
    token: sign('tkt_absent_from_db_999', 'evt_published_paid'),
  },
];

console.log(JSON.stringify({ format: 'UE1.<ticketId>.<eventId>.<sig>', fixtures }, null, 2));
