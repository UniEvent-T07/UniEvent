import type { Prisma } from '../../generated/prisma/client.js';

export const TX_HOOK = Symbol('UNIEVENT_TX_HOOK');

export interface TxHook {
  onAfterLock?(
    operation: string,
    targetId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void>;
}
