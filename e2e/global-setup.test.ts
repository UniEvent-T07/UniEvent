import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const connect = vi.fn().mockResolvedValue(undefined);
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const end = vi.fn().mockResolvedValue(undefined);
  return {
    connect,
    query,
    end,
    Client: vi.fn(function () {
      return { connect, query, end };
    }),
    spawnSync: vi.fn().mockReturnValue({ status: 0 }),
  };
});

vi.mock('pg', () => ({ Client: mocks.Client }));
vi.mock('node:child_process', () => ({ spawnSync: mocks.spawnSync }));

const unsafeUrls = [
  [
    'remote host',
    'postgresql://test:test@db.example.invalid:5432/unievent_test',
  ],
  ['production database', 'postgresql://test:test@127.0.0.1:5432/postgres'],
  [
    'development database',
    'postgresql://test:test@127.0.0.1:5432/unievent_dev',
  ],
  [
    'lookalike test database',
    'postgresql://test:test@localhost:5432/unievent_test_backup',
  ],
  [
    'host override',
    'postgresql://test:test@localhost:5432/unievent_test?host=db.example.invalid',
  ],
  [
    'schema override',
    'postgresql://test:test@localhost:5432/unievent_test?schema=public',
  ],
  ['fragment', 'postgresql://test:test@localhost:5432/unievent_test#options'],
  ['wrong protocol', 'https://localhost:5432/unievent_test'],
  ['empty URL', ''],
  ['malformed URL', 'not-a-database-url'],
];

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

afterEach(() => vi.unstubAllEnvs());

describe('system-test database safety at the setup entry point', () => {
  it.each(unsafeUrls)(
    'rejects %s before connecting, SQL or seed',
    async (_label, url) => {
      vi.stubEnv('DATABASE_URL', url);
      await expect(async () => {
        const { default: setup } = await import('./global-setup');
        await setup();
      }).rejects.toThrow();
      expect(mocks.Client).not.toHaveBeenCalled();
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(mocks.query).not.toHaveBeenCalled();
      expect(mocks.spawnSync).not.toHaveBeenCalled();
    },
  );

  it.each([
    'postgresql://test:test@127.0.0.1:5432/unievent_test',
    'postgres://test:test@localhost:5439/unievent_test',
    'postgresql://test:test@[::1]:5432/unievent_test',
  ])('cleans and seeds only the validated test target: %s', async (url) => {
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv(
      'DIRECT_URL',
      'postgresql://test:test@db.example.invalid/postgres',
    );
    const { default: setup } = await import('./global-setup');
    await setup();
    expect(mocks.Client).toHaveBeenCalledWith({
      connectionString: new URL(url).href,
    });
    expect(mocks.query).toHaveBeenCalledWith('DELETE FROM sessions');
    expect(mocks.end).toHaveBeenCalledOnce();
    expect(mocks.spawnSync).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Array),
      expect.objectContaining({
        env: expect.objectContaining({
          DATABASE_URL: new URL(url).href,
          DIRECT_URL: new URL(url).href,
        }),
      }),
    );
  });

  it('uses the disposable loopback test database when DATABASE_URL is absent', async () => {
    vi.stubEnv('DATABASE_URL', undefined);
    const { default: setup } = await import('./global-setup');
    await setup();
    expect(mocks.Client).toHaveBeenCalledWith({
      connectionString:
        'postgresql://unievent:unievent@127.0.0.1:5432/unievent_test',
    });
  });
});

describe('Playwright configuration database safety', () => {
  it.each(unsafeUrls)(
    'rejects %s before starting web servers',
    async (_label, url) => {
      vi.stubEnv('DATABASE_URL', url);
      await expect(
        import('../playwright.config').then(() => undefined),
      ).rejects.toThrow();
      expect(mocks.Client).not.toHaveBeenCalled();
      expect(mocks.spawnSync).not.toHaveBeenCalled();
    },
  );
});
