export const TX_HOOK = Symbol('UNIEVENT_TX_HOOK');

export interface TxHook {
  onAfterLock?(operation: string, targetId: string): Promise<void>;
}
