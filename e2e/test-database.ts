import { requireLocalDatabaseUrl } from '../src/api/prisma/local-database';

export function requireSystemTestDatabaseUrl(
  connectionString: string | undefined,
): string {
  const url = new URL(
    requireLocalDatabaseUrl(
      connectionString ??
        'postgresql://unievent:unievent@127.0.0.1:5432/unievent_test',
    ),
  );

  if (url.pathname !== '/unievent_test') {
    throw new Error(
      'System tests require the disposable unievent_test database on loopback.',
    );
  }

  return url.href;
}
