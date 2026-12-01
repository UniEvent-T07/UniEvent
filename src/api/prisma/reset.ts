import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { requireLocalDatabaseUrl } from './local-database.js';

if (process.argv.length > 2) {
  throw new Error('db:reset does not accept additional arguments.');
}

const connectionString = requireLocalDatabaseUrl(process.env.DIRECT_URL ?? process.env.DATABASE_URL);
const require = createRequire(import.meta.url);
const prismaCli = require.resolve('prisma/build/index.js');
const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'reset', '--force'], {
  env: { ...process.env, DIRECT_URL: connectionString, DATABASE_URL: connectionString },
  stdio: 'inherit',
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
