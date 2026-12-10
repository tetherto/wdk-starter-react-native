import { NETWORKS, type NetworkDefinition, type NetworkId } from '../networks';
import type { SupportedNamespace } from './types';

/** The WalletConnect namespaces this wallet answers on. */
export type Namespace = 'eip155' | 'solana' | 'tron';

/** The methods this wallet answers. Anything else is rejected. */
const METHODS: Record<Namespace, string[]> = {
  eip155: ['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction'],
  solana: ['solana_signMessage', 'solana_signTransaction'],
  tron: ['tron_signMessage', 'tron_signTransaction'],
};

const EVENTS: Record<Namespace, string[]> = {
  eip155: ['chainChanged', 'accountsChanged'],
  solana: [],
  tron: [],
};

/**
 * The CAIP-2 chain a network is offered to dApps as, if it is. An EVM
 * network without its provider or bundler URL can't create an account, so
 * offering it would only produce requests the wallet can't sign.
 */
function chainOf(n: NetworkDefinition): string | undefined {
  if (n.kind === 'evm') return n.evm?.provider && n.evm.bundlerUrl ? `eip155:${n.evm.chainId}` : undefined;
  return n.caip2;
}

const NETWORK_BY_CHAIN = new Map<string, NetworkId>(
  NETWORKS.flatMap((n) => {
    const chain = chainOf(n);
    return chain ? [[chain, n.network] as [string, NetworkId]] : [];
  }),
);

const namespaceOf = (chain: string) => chain.split(':')[0] as Namespace;

/** The networks offered to a dApp, in the order they are listed to the user. */
export const DAPP_NETWORKS = Array.from(NETWORK_BY_CHAIN.values());

export function networkForChain(chainId: string): NetworkId | undefined {
  return NETWORK_BY_CHAIN.get(chainId);
}

/**
 * What the wallet offers a dApp: every chain whose network has an address
 * in `addresses`. A namespace with no address is left out, so a dApp that
 * only asked for it optionally can still connect on the others.
 */
export function supportedNamespacesFor(
  addresses: Partial<Record<NetworkId, string>>,
): Record<string, SupportedNamespace> {
  const namespaces: Record<string, SupportedNamespace> = {};
  for (const [chain, network] of NETWORK_BY_CHAIN) {
    const address = addresses[network];
    if (!address) continue;
    const key = namespaceOf(chain);
    namespaces[key] ??= { chains: [], methods: METHODS[key], events: EVENTS[key], accounts: [] };
    namespaces[key].chains.push(chain);
    namespaces[key].accounts.push(`${chain}:${address}`);
  }
  return namespaces;
}

/** The address a session was approved for on `chainId`, from its CAIP-10 `accounts`. */
export function sessionAccount(accounts: string[], chainId: string): string | undefined {
  const prefix = `${chainId}:`;
  return accounts.find((account) => account.startsWith(prefix))?.slice(prefix.length);
}

/**
 * Whether a session approved for `accounts` (CAIP-10) covers `address` on
 * `chainId`. EVM addresses are compared without case, since dApps send them
 * with or without a checksum; Solana and Tron addresses are case-sensitive.
 */
export function sessionAllows(accounts: string[], chainId: string, address: string): boolean {
  const wanted = `${chainId}:${address}`;
  const same =
    namespaceOf(chainId) === 'eip155'
      ? (account: string) => account.toLowerCase() === wanted.toLowerCase()
      : (account: string) => account === wanted;
  return accounts.some(same);
}
