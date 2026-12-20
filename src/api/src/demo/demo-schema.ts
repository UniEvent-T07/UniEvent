import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function demoSchemaSql(): string {
  const directory = [
    resolve('prisma/migrations'),
    resolve('src/api/prisma/migrations'),
  ].find(existsSync);
  if (!directory)
    throw new Error('Prisma migrations are required for demo reset.');
  let sql = readdirSync(directory)
    .sort()
    .filter(
      (name) =>
        name !== 'migration_lock.toml' && !name.endsWith('_f01_demo_runs'),
    )
    .map((name) =>
      readFileSync(resolve(directory, name, 'migration.sql'), 'utf8'),
    )
    .join('\n');
  sql = sql
    .replace(/^\s*(BEGIN|COMMIT);\s*$/gm, '')
    .replace('CREATE SCHEMA IF NOT EXISTS "public";', '');
  // PostgreSQL cannot use an enum value added in the same transaction. Include
  // additions in the original CREATE TYPE so the whole reset can be atomic.
  const additions = [
    ...sql.matchAll(
      /ALTER TYPE "([A-Za-z]+)" ADD VALUE IF NOT EXISTS '([A-Z_]+)';/g,
    ),
  ];
  for (const [statement, type, value] of additions) {
    const create = new RegExp(`CREATE TYPE "${type}" AS ENUM \\(([^;]+)\\);`);
    if (!create.test(sql)) throw new Error(`Missing enum definition: ${type}`);
    sql = sql
      .replace(
        create,
        (_match, values: string) =>
          `CREATE TYPE "${type}" AS ENUM (${values}, '${value}');`,
      )
      .replace(statement, '');
  }
  if (/\bpublic\s*\.|CREATE\s+SCHEMA/i.test(sql))
    throw new Error('Demo migrations must not reference a shared schema.');
  return sql;
}
