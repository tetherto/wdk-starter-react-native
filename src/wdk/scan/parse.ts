/**
 * Turns the text of a scanned QR code into something the app can act on.
 *
 * Pure and dependency-free on purpose: no React Native, no path aliases, no
 * WDK. That keeps it testable with plain `node --test` (see parse.test.ts),
 * and keeps the decision of whether an address is *valid* where it already
 * lives, in the send screen's @tetherto/wdk-utils validators. This module
 * only works out what kind of payload it is and pulls its parts out.
 *
 * Understood:
 * - WalletConnect pairing links: `wc:…`
 * - Bitcoin payment links (BIP 21): `bitcoin:<address>?amount=0.001`
 * - Ethereum payment links (EIP 681), native and ERC-20 transfers:
 *   `ethereum:<address>@<chainId>`
 *   `ethereum:<token>@<chainId>/transfer?address=<to>&uint256=<baseUnits>`
 * - Bare addresses: `0x…` (EVM) and anything else that looks like Bitcoin.
 */

export type ScanPayload =
  | { kind: 'walletconnect'; uri: string }
  | {
      kind: 'bitcoin';
      address: string;
      /** Decimal BTC, as written in the link (BIP 21 uses BTC, not sats). */
      amount?: string;
    }
  | {
      kind: 'evm';
      /** Who receives the funds. */
      address: string;
      chainId?: number;
      /** Set for an ERC-20 `transfer` link: the token's contract. */
      tokenAddress?: string;
      /** Integer amount in the token's base units, for a `transfer` link. */
      tokenAmount?: string;
      /** Integer amount in wei, for a native-coin link (`value=`). */
      nativeValue?: string;
    }
  | { kind: 'unsupported'; reason: UnsupportedReason };

export type UnsupportedReason =
  | 'empty'
  | 'not-a-payment' // a URL, plain text, or a scheme we don't handle
  | 'ens-name' // ethereum:vitalik.eth — would need a resolver
  | 'unsupported-function' // ethereum:…/approve, or any call but transfer
  | 'required-parameter' // BIP 21 `req-*` we don't understand
  | 'malformed';

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
// Loose on purpose: base58 (1…, 3…, m…, n…, 2…) and bech32 (bc1…, tb1…,
// bcrt1…). The send screen's validator decides whether it's really valid.
const BITCOIN_LIKE = /^(?:[13mn2][1-9A-HJ-NP-Za-km-z]{25,39}|(?:bc|tb|bcrt)1[0-9a-z]{8,87})$/i;
const DECIMAL = /^\d+(?:\.\d+)?$/;
const INTEGER = /^\d+$/;

export function parseScanPayload(raw: string): ScanPayload {
  const text = raw.trim();
  if (!text) return { kind: 'unsupported', reason: 'empty' };

  const scheme = schemeOf(text);
  if (scheme === 'wc') return { kind: 'walletconnect', uri: text };
  if (scheme === 'bitcoin') return parseBitcoinUri(text);
  if (scheme === 'ethereum') return parseEthereumUri(text);
  if (scheme !== null) return { kind: 'unsupported', reason: 'not-a-payment' };

  if (EVM_ADDRESS.test(text)) return { kind: 'evm', address: text };
  if (BITCOIN_LIKE.test(text)) return { kind: 'bitcoin', address: normalizeBech32(text) };
  return { kind: 'unsupported', reason: 'not-a-payment' };
}

function schemeOf(text: string): string | null {
  const match = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(text);
  return match ? match[1].toLowerCase() : null;
}

function parseBitcoinUri(text: string): ScanPayload {
  const [path, query = ''] = splitOnce(text.slice('bitcoin:'.length), '?');
  // A `//` after the scheme isn't BIP 21, but some wallets emit it.
  const address = normalizeBech32(decodeURIComponent(path.replace(/^\/\//, '')));
  if (!BITCOIN_LIKE.test(address)) return { kind: 'unsupported', reason: 'malformed' };

  const params = parseQuery(query);
  if (params === null) return { kind: 'unsupported', reason: 'malformed' };

  // BIP 21: a `req-` parameter the wallet doesn't understand makes the whole
  // URI invalid, so the payer never silently ignores a requirement.
  if ([...params.keys()].some((key) => key.toLowerCase().startsWith('req-'))) {
    return { kind: 'unsupported', reason: 'required-parameter' };
  }

  const amount = params.get('amount');
  if (amount === undefined) return { kind: 'bitcoin', address };
  if (!DECIMAL.test(amount)) return { kind: 'unsupported', reason: 'malformed' };
  return { kind: 'bitcoin', address, amount };
}

function parseEthereumUri(text: string): ScanPayload {
  const rest = text.slice('ethereum:'.length);
  const [beforeQuery, query = ''] = splitOnce(rest, '?');
  const [targetAndChain, fn] = splitOnce(beforeQuery, '/');
  const [targetRaw, chainRaw] = splitOnce(targetAndChain, '@');
  const target = targetRaw.replace(/^pay-/i, '');

  if (!EVM_ADDRESS.test(target)) {
    return { kind: 'unsupported', reason: target.includes('.') ? 'ens-name' : 'malformed' };
  }

  let chainId: number | undefined;
  if (chainRaw !== undefined) {
    if (!INTEGER.test(chainRaw)) return { kind: 'unsupported', reason: 'malformed' };
    chainId = Number(chainRaw);
  }

  const params = parseQuery(query);
  if (params === null) return { kind: 'unsupported', reason: 'malformed' };

  if (fn === undefined || fn === '') {
    const value = params.get('value');
    if (value === undefined) return { kind: 'evm', address: target, chainId };
    const nativeValue = toIntegerString(value);
    if (nativeValue === null) return { kind: 'unsupported', reason: 'malformed' };
    return { kind: 'evm', address: target, chainId, nativeValue };
  }

  if (fn !== 'transfer') return { kind: 'unsupported', reason: 'unsupported-function' };

  const to = params.get('address');
  if (to === undefined || !EVM_ADDRESS.test(to)) return { kind: 'unsupported', reason: 'malformed' };

  const amount = params.get('uint256');
  if (amount === undefined) return { kind: 'evm', address: to, chainId, tokenAddress: target };
  const tokenAmount = toIntegerString(amount);
  if (tokenAmount === null) return { kind: 'unsupported', reason: 'malformed' };
  return { kind: 'evm', address: to, chainId, tokenAddress: target, tokenAmount };
}

/**
 * EIP 681 amounts are integers, but may be written in scientific notation
 * (`2.014e18`). Expands that exactly, without going through a float, and
 * rejects anything that wouldn't be a whole number of base units.
 */
export function toIntegerString(value: string): string | null {
  const match = /^(\d+)(?:\.(\d+))?(?:[eE](\d+))?$/.exec(value);
  if (!match) return null;
  const [, whole, fraction = '', exponentRaw] = match;
  const exponent = exponentRaw === undefined ? 0 : Number(exponentRaw);
  if (fraction.length > exponent) {
    // Only fine if every digit past the exponent is a zero.
    if (/[^0]/.test(fraction.slice(exponent))) return null;
  }
  const digits = whole + fraction.slice(0, exponent).padEnd(exponent, '0');
  return digits.replace(/^0+(?=\d)/, '');
}

/**
 * Bech32 addresses are often upper-cased in QR codes (it lets the code use
 * the denser alphanumeric mode); the validators expect lower case.
 */
function normalizeBech32(address: string): string {
  return /^(?:BC|TB|BCRT)1[0-9A-Z]+$/.test(address) ? address.toLowerCase() : address;
}

function splitOnce(text: string, separator: string): [string, string | undefined] {
  const index = text.indexOf(separator);
  return index === -1 ? [text, undefined] : [text.slice(0, index), text.slice(index + 1)];
}

function parseQuery(query: string): Map<string, string> | null {
  const params = new Map<string, string>();
  if (!query) return params;
  try {
    for (const pair of query.split('&')) {
      if (!pair) continue;
      const [key, value = ''] = splitOnce(pair, '=');
      params.set(decodeURIComponent(key), decodeURIComponent(value.replace(/\+/g, ' ')));
    }
  } catch {
    return null; // a bad %-escape
  }
  return params;
}
