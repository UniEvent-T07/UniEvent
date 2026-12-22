import { spawnSync } from 'node:child_process';
import { Client } from 'pg';
import { requireSystemTestDatabaseUrl } from './test-database';

const SEEDED_RESERVATION_IDS = [
  'res_holding_fresh',
  'res_holding_expired',
  'res_expired',
  'res_confirmed_unissued',
  'res_confirmed_refunded',
  'res_issued_paid',
  'res_issued_free',
  'res_issued_for_check_in',
  'res_issued_for_check_out',
];

const SEEDED_TICKET_IDS = [
  'tkt_issued_unchecked',
  'tkt_issued_free',
  'tkt_checked_in',
  'tkt_checked_out',
];

export default async function globalSetup(): Promise<void> {
  const databaseUrl = requireSystemTestDatabaseUrl(process.env.DATABASE_URL);
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('DELETE FROM sessions');
    await client.query(
      'DELETE FROM attendance_records WHERE NOT (ticket_id = ANY($1::text[]))',
      [SEEDED_TICKET_IDS],
    );
    await client.query(
      'DELETE FROM ticket_email_dispatches WHERE NOT (ticket_id = ANY($1::text[]))',
      [SEEDED_TICKET_IDS],
    );
    await client.query(
      'DELETE FROM tickets WHERE NOT (id = ANY($1::text[]))',
      [SEEDED_TICKET_IDS],
    );
    await client.query(
      'UPDATE allocations SET reservation_id = NULL WHERE reservation_id IS NOT NULL AND NOT (reservation_id = ANY($1::text[]))',
      [SEEDED_RESERVATION_IDS],
    );
    await client.query(
      'DELETE FROM reservations WHERE NOT (id = ANY($1::text[]))',
      [SEEDED_RESERVATION_IDS],
    );
  } finally {
    await client.end();
  }

  const seed =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm run db:seed --workspace @unievent/api'], {
          env: {
            ...process.env,
            DATABASE_URL: databaseUrl,
            DIRECT_URL: databaseUrl,
          },
          stdio: 'inherit',
        })
      : spawnSync('npm', ['run', 'db:seed', '--workspace', '@unievent/api'], {
          env: {
            ...process.env,
            DATABASE_URL: databaseUrl,
            DIRECT_URL: databaseUrl,
          },
          stdio: 'inherit',
        });
  if (seed.error) {
    throw seed.error;
  }
  if (seed.status !== 0) {
    throw new Error(`db:seed failed with exit code ${seed.status ?? 1}`);
  }
}
