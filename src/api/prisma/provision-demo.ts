import 'dotenv/config';
import { AuthClient } from '@supabase/auth-js';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { PrismaService } from '../src/prisma.service.js';
import { DemoService } from '../src/demo/demo.service.js';
import { demoNames } from '../src/demo/demo-seed.js';

type Account = {
  slot: number;
  email: string;
  password: string;
  supabaseId?: string;
  passwordApplied?: boolean;
};
const args = process.argv;
const out = args[args.indexOf('--credentials') + 1];
if (
  !args.includes('--apply') ||
  !args.includes('--credentials') ||
  !out ||
  !isAbsolute(out)
)
  throw new Error(
    'Usage: tsx prisma/provision-demo.ts --apply --credentials <private absolute path> [--adopt-existing --rotate-passwords] [--reset]',
  );
const repo = resolve(import.meta.dirname, '../../..');
const location = resolve(out);
const relativeLocation = relative(repo, location);
if (!relativeLocation.startsWith('..') && !isAbsolute(relativeLocation))
  throw new Error('Store demo passwords outside the repository.');
const config = new ConfigService();
const url = config.getOrThrow<string>('SUPABASE_URL');
const key = config.getOrThrow<string>('SUPABASE_SERVICE_ROLE_KEY');
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url))
  throw new Error('Invalid Supabase project URL.');
if (config.get('DEMO_ENABLED') !== 'true')
  throw new Error('DEMO_ENABLED=true is required.');
const auth = new AuthClient({
  url: url + '/auth/v1',
  headers: { apikey: key, Authorization: `Bearer ${key}` },
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
});
const db = new PrismaService(config);
const save = (accounts: Account[]) =>
  writeFileSync(location, JSON.stringify(accounts, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
try {
  // Check DB access and migration before creating or rotating any identity.
  const current = await db.primary.$queryRaw<
    { id: string }[]
  >`SELECT id FROM public.demo_runs WHERE active`;
  const existing = await db.primary.user.findMany({
    where: { demoSlot: { not: null } },
    orderBy: { demoSlot: 'asc' },
  });
  let accounts: Account[];
  if (existsSync(location))
    accounts = JSON.parse(readFileSync(location, 'utf8')) as Account[];
  else {
    if (existing.length && !args.includes('--adopt-existing'))
      throw new Error(
        'Existing demo identities require --adopt-existing and a reviewed slot mapping.',
      );
    if (existing.length) {
      if (
        existing.length !== 6 ||
        existing.some((u, i) => u.demoSlot !== i + 1 || !u.supabaseId)
      )
        throw new Error('Existing demo identities are incomplete.');
      accounts = existing.map((u) => ({
        slot: u.demoSlot!,
        email: u.email,
        supabaseId: u.supabaseId!,
        password: randomBytes(24).toString('base64url'),
      }));
      if (!args.includes('--rotate-passwords'))
        throw new Error(
          'Supply the original private credential file or explicitly choose --rotate-passwords.',
        );
    } else
      accounts = [
        'admin',
        'organiser',
        'approver',
        'attendee-1',
        'attendee-2',
        'checker',
      ].map((name, i) => ({
        slot: i + 1,
        email: `${name}@demo.unievent.example`,
        password: randomBytes(24).toString('base64url'),
      }));
    writeFileSync(location, JSON.stringify(accounts, null, 2), {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
  }
  if (
    accounts.length !== 6 ||
    accounts.some(
      (a, i) =>
        a.slot !== i + 1 ||
        !/^[a-z0-9._-]+@[a-z0-9.-]+\.example$/.test(a.email) ||
        a.password.length < 24,
    )
  )
    throw new Error(
      'Invalid demo account manifest; only explicitly provisioned test addresses are allowed.',
    );
  // Validate every existing binding before changing any password.
  for (const account of accounts) {
    const user = existing.find(
      (u) =>
        u.demoSlot === account.slot ||
        u.email === account.email ||
        u.supabaseId === account.supabaseId,
    );
    if (
      user &&
      (user.demoSlot !== account.slot ||
        user.email !== account.email ||
        user.supabaseId !== account.supabaseId)
    )
      throw new Error(
        `Slot ${account.slot}: identity conflict; no account was relinked.`,
      );
    if (account.supabaseId) {
      const result = await auth.admin.getUserById(account.supabaseId);
      if (
        result.error ||
        result.data.user.email !== account.email ||
        !result.data.user.email_confirmed_at ||
        result.data.user.app_metadata.provider !== 'email'
      )
        throw new Error(
          `Slot ${account.slot}: stored demo identity could not be verified.`,
        );
    }
  }
  for (const account of accounts) {
    if (!account.supabaseId) {
      const result = await auth.admin.createUser({
        email: account.email,
        password: account.password,
        email_confirm: true,
        user_metadata: { name: demoNames[account.slot - 1] },
      });
      if (result.error || !result.data.user)
        throw new Error(
          `Slot ${account.slot}: provisioning failed. Check existing users and the Before User Created hook; do not disable it automatically.`,
        );
      account.supabaseId = result.data.user.id;
      account.passwordApplied = true;
      save(accounts);
    } else if (args.includes('--rotate-passwords')) {
      const result = await auth.admin.updateUserById(account.supabaseId, {
        password: account.password,
      });
      if (result.error)
        throw new Error(
          `Slot ${account.slot}: password update failed; retry with the same private file.`,
        );
      account.passwordApplied = true;
      save(accounts);
    }
    await db.primary.$transaction(async (tx) => {
      let user = await tx.user.findUnique({
        where: { demoSlot: account.slot },
      });
      if (!user)
        user = await tx.user.create({
          data: {
            code: `demo_slot_${account.slot}`,
            displayName: demoNames[account.slot - 1],
            email: account.email,
            supabaseId: account.supabaseId,
            demoSlot: account.slot,
            status: 'ACTIVE',
            emailVerifiedAt: new Date(),
          },
        });
      else
        await tx.user.update({
          where: { id: user.id },
          data: { displayName: demoNames[account.slot - 1] },
        });
      for (const role of [
        'ATTENDEE',
        ...(account.slot === 1 ? ['ADMINISTRATOR'] : []),
      ] as const) {
        if (
          !(await tx.roleAssignment.findFirst({
            where: {
              userId: user.id,
              role: role as 'ATTENDEE' | 'ADMINISTRATOR',
              revokedAt: null,
            },
          }))
        )
          await tx.roleAssignment.create({
            data: {
              userId: user.id,
              role: role as 'ATTENDEE' | 'ADMINISTRATOR',
            },
          });
      }
    });
  }
  if (!current[0] || args.includes('--reset')) {
    const admin = await db.primary.user.findUniqueOrThrow({
      where: { demoSlot: 1 },
    });
    await new DemoService(db, config).reset(
      {
        id: admin.id,
        displayName: admin.displayName,
        demo: true,
        roles: [{ role: 'ADMINISTRATOR', scopeType: null, scopeId: null }],
      },
      current[0]?.id,
      'RESET_DEMO',
      !current[0],
    );
  }
  console.log(
    'Six demo identities are ready. Passwords are stored only in the requested private file.',
  );
} finally {
  await db.primary.$disconnect();
}
