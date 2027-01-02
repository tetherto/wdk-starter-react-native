import { create } from 'zustand';

export interface ScannedPayment {
  /** The asset the scan was started from; only that send screen takes it. */
  assetId: string;
  recipient: string;
  /** Decimal amount in the asset's own units, when the code asked for one. */
  amount?: string;
}

interface ScanResultState {
  pending: ScannedPayment | null;
  set: (result: ScannedPayment) => void;
  /** Returns the pending result for this asset, if any, and clears it. */
  take: (assetId: string) => ScannedPayment | null;
}

/**
 * Hands a scan back to the send screen that opened the scanner. The scanner
 * is a separate route, so it can't call back into that screen directly: it
 * leaves the result here and goes back, and the send screen picks it up
 * when it regains focus.
 */
export const useScanResult = create<ScanResultState>((set, get) => ({
  pending: null,
  set: (result) => set({ pending: result }),
  take: (assetId) => {
    const pending = get().pending;
    if (!pending || pending.assetId !== assetId) return null;
    set({ pending: null });
    return pending;
  },
}));
