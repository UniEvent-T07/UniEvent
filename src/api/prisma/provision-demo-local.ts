// Local recording/test fixtures only. This script creates no Supabase identities
// and cannot be used to provision staging accounts or run against a remote DB.
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { requireLocalDatabaseUrl } from './local-database.js';
import { PrismaService } from '../src/prisma.service.js';
import { DemoService } from '../src/demo/demo.service.js';
import { demoNames } from '../src/demo/demo-seed.js';

const databaseUrl = requireLocalDatabaseUrl(process.env.DATABASE_URL);
if (
  process.env.NODE_ENV === 'production' ||
  process.env.DEV_LOGIN_ENABLED !== 'true'
)
  throw new Error('This fixture requires non-production local dev-login.');
// Ignore inherited staging overrides: every connection used by this local-only
// fixture must resolve to the same database that passed the loopback guard.
const config = new ConfigService({
  ...process.env,
  DATABASE_URL: databaseUrl,
  DIRECT_URL: databaseUrl,
  DEMO_DATABASE_URL: databaseUrl,
  DEMO_ENABLED: 'true',
});
const db = new PrismaService(config);
try {
  for (let slot = 1; slot <= 6; slot++) {
    const id = `usr_demo_${slot}`;
    const existing = await db.primary.user.findUnique({
      where: { demoSlot: slot },
    });
    if (existing && existing.id !== id)
      throw new Error('Demo slot belongs to another fixture.');
    if (!existing)
      await db.primary.user.create({
        data: {
          id,
          code: id,
          displayName: demoNames[slot - 1],
          email: `${id}@unievent.example`,
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          supabaseId: randomUUID(),
          demoSlot: slot,
          roleAssignments: {
            create: [
              { role: 'ATTENDEE' },
              ...(slot === 1 ? [{ role: 'ADMINISTRATOR' as const }] : []),
            ],
          },
        },
      });
    else
      await db.primary.user.update({
        where: { id },
        data: { displayName: demoNames[slot - 1] },
      });
  }
  const active = await db.primary.$queryRaw<
    { id: string }[]
  >`SELECT id FROM public.demo_runs WHERE active`;
  await new DemoService(db, config).reset(
    {
      id: 'usr_demo_1',
      displayName: demoNames[0],
      demo: true,
      roles: [{ role: 'ADMINISTRATOR', scopeType: null, scopeId: null }],
    },
    active[0]?.id,
    'RESET_DEMO',
    !active[0],
  );
  console.log(
    'Local demo fixtures ready. Use /dev-login; this is not Supabase provisioning.',
  );
} finally {
  await db.primary.$disconnect();
}
