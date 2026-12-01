const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const localDatabases = new Set(['/unievent_dev', '/unievent_test']);

export function requireLocalDatabaseUrl(connectionString: string | undefined): string {
  const url = connectionString && URL.parse(connectionString);

  if (
    !url ||
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !localHosts.has(url.hostname) ||
    !localDatabases.has(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new Error('Seed and reset require unievent_dev or unievent_test on loopback with no URL options.');
  }

  return url.href;
}
