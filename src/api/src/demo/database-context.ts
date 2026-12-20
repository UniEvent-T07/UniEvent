import { AsyncLocalStorage } from 'node:async_hooks';
import type { PrismaClient } from '../../generated/prisma/client.js';

// A fresh store is installed before every HTTP request. Never use enterWith():
// concurrent regular and demo requests must not inherit one another's client.
export const databaseContext = new AsyncLocalStorage<{
  client?: PrismaClient;
  runId?: string;
  release?: () => Promise<void>;
}>();

export function demoInvoicePrefix(): string {
  const runId = databaseContext.getStore()?.runId;
  return runId ? `DEMO-${runId}-` : '';
}
