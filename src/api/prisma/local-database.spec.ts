import { requireLocalDatabaseUrl } from './local-database.js';

describe('seed and reset database target', () => {
  it.each([
    'postgresql://unievent:demo@localhost:5432/unievent_dev',
    'postgresql://unievent:demo@127.0.0.1:5432/unievent_test',
    'postgres://unievent:demo@[::1]:5432/unievent_test',
  ])('allows %s', (url) => {
    expect(requireLocalDatabaseUrl(url)).toBe(url);
  });

  it.each([
    undefined,
    'invalid-url',
    'postgresql://unievent:demo@staging.example/unievent_dev',
    'postgresql://unievent:demo@localhost:5432/postgres',
    'postgresql://unievent:demo@localhost:5432/unievent_dev?host=staging.example',
    'postgresql://unievent:demo@localhost:5432/unievent_dev?dbname=postgres',
  ])('rejects %s without including credentials in the error', (url) => {
    expect(() => requireLocalDatabaseUrl(url)).toThrow(/^Seed and reset require unievent_dev or unievent_test on loopback with no URL options\.$/);
  });
});
