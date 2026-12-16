/**
 * Matches a parsed payment QR code (see parse.ts) against the assets this
 * wallet holds, so the scan screen knows which send flow to open.
 *
 * Pure, like parse.ts: it takes the asset list as plain data rather than
 * importing it, so it stays testable with `node --test`.
 */
import type { ScanPayload } from './parse';

export interface ScanAsset {
  id: string;
  kind: 'bitcoin' | 'evm';
  /** EVM chain ID; absent for Bitcoin. */
  chainId?: number;
  /** Token contract; `null` for a chain's native coin. */
  address: string | null;
  decimals: number;
  /** For messages, e.g. "USDT on Polygon". */
  label: string;
}

export type ResolvedScan =
  | {
      ok: true;
      /** Every asset this code could pay with. One means: go straight to it. */
      assetIds: string[];
      recipient: string;
      /** Decimal amount in the asset's own units, when the code asks for one. */
      amount?: string;
    }
  | { ok: false; message: string };

type PaymentPayload = Extract<ScanPayload, { kind: 'bitcoin' | 'evm' }>;

/**
 * @param onlyAssetId set when scanning from an asset's own send screen: the
 *   code must be payable with that asset, or it's rejected with a reason.
 */
export function resolveScan(payload: PaymentPayload, assets: ScanAsset[], onlyAssetId?: string): ResolvedScan {
  let matches: ScanAsset[];
  let amountFor: (asset: ScanAsset) => string | undefined = () => undefined;

  if (payload.kind === 'bitcoin') {
    matches = assets.filter((a) => a.kind === 'bitcoin');
    if (matches.length === 0) return fail('This is a Bitcoin address, and this wallet has no Bitcoin account.');
    amountFor = () => payload.amount;
  } else {
    if (payload.nativeValue !== undefined) {
      // e.g. "pay 0.1 ETH". This wallet only sends tokens on EVM networks,
      // and paying the right amount in the wrong coin is worse than refusing.
      return fail("This code asks for a payment in the network's own coin, which this wallet can't send.");
    }

    matches = assets.filter((a) => a.kind === 'evm');

    if (payload.chainId !== undefined) {
      matches = matches.filter((a) => a.chainId === payload.chainId);
      if (matches.length === 0) return fail(`This code is for a network this wallet doesn't support (chain ${payload.chainId}).`);
    }

    if (payload.tokenAddress !== undefined) {
      const token = payload.tokenAddress.toLowerCase();
      matches = matches.filter((a) => a.address?.toLowerCase() === token);
      if (matches.length === 0) return fail("This code asks for a token this wallet doesn't hold.");
      const baseUnits = payload.tokenAmount;
      if (baseUnits !== undefined) amountFor = (a) => fromBaseUnits(baseUnits, a.decimals);
    }
  }

  if (onlyAssetId !== undefined) {
    const only = assets.find((a) => a.id === onlyAssetId);
    if (!matches.some((a) => a.id === onlyAssetId)) {
      const target = matches.length === 1 ? matches[0].label : payload.kind === 'bitcoin' ? 'Bitcoin' : 'another token or network';
      return fail(`This code is for ${target}, not ${only?.label ?? 'this asset'}.`);
    }
    matches = matches.filter((a) => a.id === onlyAssetId);
  }

  const amount = matches.length === 1 ? amountFor(matches[0]) : undefined;
  return {
    ok: true,
    assetIds: matches.map((a) => a.id),
    recipient: payload.address,
    ...(amount !== undefined && !/^0*\.?0*$/.test(amount) ? { amount } : {}),
  };
}

/** "2500000", 6 → "2.5". Exact: string arithmetic, no floats. */
export function fromBaseUnits(baseUnits: string, decimals: number): string {
  const digits = baseUnits.replace(/^0+(?=\d)/, '').padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

function fail(message: string): ResolvedScan {
  return { ok: false, message };
}
