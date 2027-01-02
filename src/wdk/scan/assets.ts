import { NETWORKS } from '@/wdk/networks';
import type { ScanAsset } from './resolve';

/**
 * The wallet's assets in the plain shape resolve.ts matches scanned codes
 * against, derived from the network registry so a network added there is
 * scannable with no change here.
 */
export const SCAN_ASSETS: ScanAsset[] = NETWORKS.flatMap((network) =>
  network.assets.map((asset) => ({
    id: asset.id,
    kind: network.kind === 'evm' ? 'evm' : 'bitcoin',
    chainId: 'evm' in network ? network.evm?.chainId : undefined,
    address: asset.address,
    decimals: asset.decimals,
    label: `${asset.symbol} on ${network.displayNameBase}`,
  })),
);
