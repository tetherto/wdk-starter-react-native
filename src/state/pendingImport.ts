import { create } from 'zustand';

interface PendingImportState {
  imported: boolean;
  markImported: () => void;
  clear: () => void;
}

/**
 * Records IN MEMORY ONLY that import.tsx just restored a wallet, so the
 * password screen it pushes next can tell it was reached through the import
 * flow.
 *
 * Why: password.tsx in any mode but `create` sets the app password without
 * committing a wallet, because import.tsx already did. The mode is a route
 * param, and any route param can come from a `wdkstarterreactnative://`
 * link, so without this record a link could open `password?mode=import` (or
 * any other mode) and replace the app password with no wallet step.
 * import.tsx writes here after importWallet() succeeds.
 *
 * password.tsx in create mode also writes here, once its own importWallet()
 * succeeds: if setting the app password then fails, the wallet is committed
 * and unlocked with no password, the same spot as an import that backed out
 * of the password step (see wdk/hooks/useNoWalletOnEntry.ts).
 *
 * Same lifetime as pendingMnemonic: the onboarding layout clears it when
 * onboarding ends, and nothing repopulates it after a cold start.
 */
export const usePendingImport = create<PendingImportState>((set) => ({
  imported: false,
  markImported: () => set({ imported: true }),
  clear: () => set({ imported: false }),
}));
