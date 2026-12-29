import { sessionAccount } from './chains';
import { base58Decode, base58Encode, hexDecode, utf8Decode } from './encoding';
import { readSolanaTransaction, SIGNATURE_LENGTH, type SolanaTransactionInfo } from './solanaTransaction';
import type { SessionRequest } from './types';

/**
 * Turns a raw WalletConnect request into something the request screen can
 * show and sign or send — or a reason it can't be.
 */

export interface TypedData {
  domain: Record<string, unknown>;
  types: Record<string, { name: string; type: string }[]>;
  primaryType?: string;
  message: Record<string, unknown>;
}

/** The part of a dApp transaction this wallet sends. `value` is in wei, as a decimal string. */
export interface DappTransaction {
  to: string;
  value: string;
  data: string;
}

/** A Tron transaction as TronWeb builds it. It is signed as it is. */
export interface TronTransaction {
  txID: string;
  raw_data: { contract?: { type?: string; parameter?: { value?: Record<string, unknown> } }[]; fee_limit?: unknown };
  raw_data_hex: string;
  [field: string]: unknown;
}

export type ParsedRequest =
  | { kind: 'message'; address: string; message: string }
  | { kind: 'typedData'; address: string; typedData: TypedData }
  | { kind: 'transaction'; address: string; tx: DappTransaction }
  | { kind: 'solanaTransaction'; address: string; serialized: string; tx: SolanaTransactionInfo }
  | { kind: 'tronTransaction'; address: string; tx: TronTransaction }
  | { kind: 'unsupported'; reason: string };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x([0-9a-fA-F]{2})*$/;

const BINARY_MESSAGE: ParsedRequest = {
  kind: 'unsupported',
  reason: 'This message is raw binary data, which this wallet cannot sign yet.',
};

function parsePersonalSign(params: unknown): ParsedRequest {
  if (!Array.isArray(params) || typeof params[0] !== 'string' || typeof params[1] !== 'string') {
    return { kind: 'unsupported', reason: 'Malformed personal_sign request.' };
  }
  // The spec order is [message, address], but some dApps send it reversed.
  let [raw, address] = params as [string, string];
  if (!ADDRESS.test(address) && ADDRESS.test(raw)) [raw, address] = [address, raw];
  if (!ADDRESS.test(address)) {
    return { kind: 'unsupported', reason: 'The request does not name a valid account.' };
  }

  if (!HEX.test(raw)) return { kind: 'message', address, message: raw };

  // WDK's account.sign() takes the message as text, and the arguments cross
  // the worklet boundary as JSON, so raw bytes can't be passed through.
  // Refuse non-text payloads rather than sign something other than what the
  // dApp asked for.
  const message = utf8Decode(hexDecode(raw)!);
  return message === null ? BINARY_MESSAGE : { kind: 'message', address, message };
}

const MAX_BASE58_MESSAGE = 10_000;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

/** `{ message, pubkey }`, the message being the bytes to sign in base58. */
function parseSolanaMessage(params: unknown): ParsedRequest {
  if (!isRecord(params) || typeof params.message !== 'string' || typeof params.pubkey !== 'string') {
    return { kind: 'unsupported', reason: 'Malformed solana_signMessage request.' };
  }
  // Decoding base58 takes time that grows with the square of the length, and
  // this runs each time the request screen renders.
  if (params.message.length > MAX_BASE58_MESSAGE) return { kind: 'unsupported', reason: 'The message is too long.' };
  const bytes = base58Decode(params.message);
  if (!bytes) return { kind: 'unsupported', reason: 'The message is not valid base58.' };
  // Same limit as personal_sign: the account signs text.
  const message = utf8Decode(bytes);
  return message === null ? BINARY_MESSAGE : { kind: 'message', address: params.pubkey, message };
}

/**
 * `{ transaction }`, a serialized transaction in base64. The request names
 * no account, so it is the one the session was approved for on this chain.
 *
 * The account signs a transaction only when it pays the fee and every other
 * signature is already there (@tetherto/wdk-wallet-solana refuses the rest),
 * so those cases are turned down here with a reason the user can read.
 */
function parseSolanaTransaction(params: unknown, request: SessionRequest): ParsedRequest {
  if (!isRecord(params) || typeof params.transaction !== 'string') {
    return { kind: 'unsupported', reason: 'Malformed solana_signTransaction request.' };
  }
  const tx = readSolanaTransaction(params.transaction);
  if (!tx) return { kind: 'unsupported', reason: 'The transaction could not be read.' };

  const address = sessionAccount(request.accounts, request.chainId);
  if (!address) return { kind: 'unsupported', reason: 'This app was not given an account on this network.' };

  const slot = tx.signers.indexOf(address);
  if (slot < 0) return { kind: 'unsupported', reason: 'This transaction does not need a signature from your account.' };
  if (slot > 0) {
    return {
      kind: 'unsupported',
      reason: 'Another account pays the fee of this transaction. This wallet cannot sign that kind yet.',
    };
  }
  const unsigned = (i: number) => {
    const at = tx.signaturesAt + i * SIGNATURE_LENGTH;
    return tx.bytes.subarray(at, at + SIGNATURE_LENGTH).every((b) => b === 0);
  };
  if (tx.signers.some((_, i) => i > 0 && unsigned(i))) {
    return {
      kind: 'unsupported',
      reason: 'This transaction needs another signature that is not there yet. This wallet cannot sign that kind yet.',
    };
  }
  return { kind: 'solanaTransaction', address, serialized: params.transaction, tx };
}

/** `{ address, message }`, the message being plain text. */
function parseTronMessage(params: unknown): ParsedRequest {
  if (!isRecord(params) || typeof params.message !== 'string' || typeof params.address !== 'string') {
    return { kind: 'unsupported', reason: 'Malformed tron_signMessage request.' };
  }
  return { kind: 'message', address: params.address, message: params.message };
}

/**
 * The contract types that can be shown in full, with the fields the account
 * signs. It ignores any other field, so a dApp could add one to mislead the user.
 */
const TRON_FIELDS = new Map([
  ['TransferContract', ['owner_address', 'to_address', 'amount']],
  ['TransferAssetContract', ['owner_address', 'to_address', 'asset_name', 'amount']],
  ['TriggerSmartContract', ['owner_address', 'contract_address', 'data', 'call_value', 'call_token_value', 'token_id']],
  ['FreezeBalanceV2Contract', ['owner_address', 'frozen_balance', 'resource']],
  ['UnfreezeBalanceV2Contract', ['owner_address', 'unfreeze_balance', 'resource']],
  ['DelegateResourceContract', ['owner_address', 'receiver_address', 'balance', 'resource', 'lock', 'lock_period']],
  ['UnDelegateResourceContract', ['owner_address', 'receiver_address', 'balance', 'resource']],
  ['WithdrawBalanceContract', ['owner_address']],
  ['WithdrawExpireUnfreezeContract', ['owner_address']],
  ['CancelAllUnfreezeV2Contract', ['owner_address']],
]);

/** Whether the account signs `value` as it is shown. It also takes others, but reads them as something else. */
function signedAsShown(field: string, value: unknown): boolean {
  if (field === 'resource') return value === 'ENERGY' || value === 'BANDWIDTH';
  if (field === 'lock') return typeof value === 'boolean';
  return Number.isSafeInteger(value) || (typeof value === 'string' && HEX.test(`0x${value.replace(/^0x/, '')}`));
}

/**
 * `{ address, transaction }`. Older dApps wrap the transaction once more
 * (`transaction.transaction`); both forms are accepted. The account checks
 * that the ID matches the content and that the transaction is its own
 * before it signs.
 */
function parseTronTransaction(params: unknown): ParsedRequest {
  if (!isRecord(params) || typeof params.address !== 'string' || !isRecord(params.transaction)) {
    return { kind: 'unsupported', reason: 'Malformed tron_signTransaction request.' };
  }
  const tx = isRecord(params.transaction.transaction) ? params.transaction.transaction : params.transaction;
  if (typeof tx.txID !== 'string' || typeof tx.raw_data_hex !== 'string' || !isRecord(tx.raw_data)) {
    return { kind: 'unsupported', reason: 'The transaction is incomplete.' };
  }
  if (Array.isArray(tx.signature) && tx.signature.length > 0) {
    return { kind: 'unsupported', reason: 'This transaction is already signed. This wallet cannot add a signature to it yet.' };
  }
  // The account also signs a limit sent as text, which the request screen would not show.
  const fee = tx.raw_data.fee_limit;
  if (fee !== undefined && !Number.isSafeInteger(fee)) {
    return { kind: 'unsupported', reason: 'The transaction has an invalid fee limit.' };
  }
  const contract = (tx as TronTransaction).raw_data.contract?.[0];
  const fields = TRON_FIELDS.get(contract?.type ?? '');
  const value = contract?.parameter?.value;
  if (!fields || !isRecord(value) || Object.entries(value).some(([k, v]) => !fields.includes(k) || !signedAsShown(k, v))) {
    return { kind: 'unsupported', reason: 'This wallet cannot show everything in this transaction, so it cannot sign it.' };
  }
  return { kind: 'tronTransaction', address: params.address, tx: tx as TronTransaction };
}

/**
 * A request must not ask for one chain through a session on another. Returns
 * the refusal when `named` (a chain ID in any number form) differs from the
 * request's CAIP-2 `chainId`.
 */
function wrongChain(what: string, named: unknown, chainId: string): ParsedRequest | undefined {
  if (named === undefined || `eip155:${Number(named)}` === chainId) return undefined;
  return { kind: 'unsupported', reason: `The ${what} is for chain ${String(named)}, but the request came in on ${chainId}.` };
}

/**
 * The EntryPoints that take a user operation signed as EIP-712 typed data,
 * v0.8 and v0.9, in lower case. Older versions hash it in another way, so
 * typed data cannot authorize an operation there.
 */
const ENTRY_POINTS = ['0x4337084d9e255ff0702461cf8895ce9e3b5ff108', '0x433709009b8330fda32311df1c2afa402ed8d009'];

/**
 * Whether typed data is an ERC-4337 user operation. The EVM accounts are
 * EIP-7702 delegated EOAs, so the signature would be all that is needed to
 * run the operation. `primaryType` proves nothing: the account ignores it and
 * works the type out from `types`.
 */
function isUserOperation({ domain, types }: TypedData): boolean {
  const contract = domain?.verifyingContract;
  return (
    types.PackedUserOperation !== undefined ||
    (typeof contract === 'string' && ENTRY_POINTS.includes(contract.toLowerCase()))
  );
}

function parseTypedData(params: unknown, chainId: string): ParsedRequest {
  if (!Array.isArray(params) || typeof params[0] !== 'string') {
    return { kind: 'unsupported', reason: 'Malformed typed-data request.' };
  }
  const address = params[0];
  if (!ADDRESS.test(address)) {
    return { kind: 'unsupported', reason: 'The request does not name a valid account.' };
  }

  let typedData: TypedData;
  try {
    typedData = typeof params[1] === 'string' ? JSON.parse(params[1]) : (params[1] as TypedData);
  } catch {
    return { kind: 'unsupported', reason: 'The typed data is not valid JSON.' };
  }
  if (!typedData || typeof typedData !== 'object' || !typedData.types || !typedData.message) {
    return { kind: 'unsupported', reason: 'The typed data is incomplete.' };
  }

  const mismatch = wrongChain('typed data', typedData.domain?.chainId, chainId);
  if (mismatch) return mismatch;
  if (isUserOperation(typedData)) {
    return {
      kind: 'unsupported',
      reason: 'This is a user operation: signing it would authorize a transaction from your account. This wallet does not sign those for apps.',
    };
  }
  return { kind: 'typedData', address, typedData: { ...typedData, domain: typedData.domain ?? {} } };
}

/** A JSON-RPC quantity (0x-hex, or decimal from lenient dApps) as a decimal string; null if invalid. */
function quantity(value: unknown): string | null {
  if (value === undefined || value === null || value === '' || value === '0x') return '0';
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  try {
    const n = BigInt(value);
    return n < 0n ? null : n.toString();
  } catch {
    return null;
  }
}

/**
 * Only `to`, `value` and `data` are kept. The account is an EIP-7702
 * delegated EOA that sends through a bundler and a sponsoring paymaster, so
 * they set the gas fields and the nonce themselves; whatever the dApp
 * suggested for those is ignored.
 */
function parseSendTransaction(params: unknown, chainId: string): ParsedRequest {
  const tx = Array.isArray(params) ? params[0] : undefined;
  if (!tx || typeof tx !== 'object') {
    return { kind: 'unsupported', reason: 'Malformed transaction request.' };
  }
  const { from, to, value, data, input, chainId: txChain } = tx as Record<string, unknown>;

  if (typeof from !== 'string' || !ADDRESS.test(from)) {
    return { kind: 'unsupported', reason: 'The transaction does not name a valid sending account.' };
  }
  // The smart account executes calls; it has no way to deploy a contract.
  if (to === undefined || to === null) {
    return { kind: 'unsupported', reason: 'Contract deployment is not supported by this wallet.' };
  }
  if (typeof to !== 'string' || !ADDRESS.test(to)) {
    return { kind: 'unsupported', reason: 'The transaction does not name a valid recipient.' };
  }
  const mismatch = wrongChain('transaction', txChain, chainId);
  if (mismatch) return mismatch;

  const wei = quantity(value);
  if (wei === null) return { kind: 'unsupported', reason: 'The transaction value is not a valid amount.' };

  // `input` is the newer name for `data`; some dApps send only that one.
  const calldata = data ?? input ?? '0x';
  if (typeof calldata !== 'string' || !HEX.test(calldata)) {
    return { kind: 'unsupported', reason: 'The transaction data is not valid hex.' };
  }

  return { kind: 'transaction', address: from, tx: { to, value: wei, data: calldata } };
}

export function parseRequest(request: SessionRequest): ParsedRequest {
  switch (request.method) {
    case 'personal_sign':
      return parsePersonalSign(request.params);
    case 'eth_signTypedData_v4':
      return parseTypedData(request.params, request.chainId);
    case 'eth_sendTransaction':
      return parseSendTransaction(request.params, request.chainId);
    case 'solana_signMessage':
      return parseSolanaMessage(request.params);
    case 'solana_signTransaction':
      return parseSolanaTransaction(request.params, request);
    case 'tron_signMessage':
      return parseTronMessage(request.params);
    case 'tron_signTransaction':
      return parseTronTransaction(request.params);
    default:
      return { kind: 'unsupported', reason: `This wallet does not support ${request.method}.` };
  }
}

/**
 * A message signature in the form the request's method answers with. The
 * account returns hex on every chain.
 */
export function messageSignatureResult(method: string, signature: string): unknown {
  if (method === 'solana_signMessage') return { signature: base58Encode(hexDecode(signature)!) };
  if (method === 'tron_signMessage') return { signature };
  return signature;
}

/** The answer to tron_signTransaction: the dApp's transaction with the signature added. */
export function signedTronTransaction(tx: TronTransaction, signed: unknown): unknown {
  const result = signed as Partial<TronTransaction> & { signature?: unknown } | null;
  if (!result || !Array.isArray(result.signature) || result.signature.length === 0) {
    throw new Error('The transaction could not be signed.');
  }
  if (result.txID !== tx.txID || result.raw_data_hex !== tx.raw_data_hex) {
    throw new Error('The signed transaction is not the one the app asked for, so it was not returned.');
  }
  return result;
}

/** The `types` map as signers expect it: without the implicit EIP712Domain entry. */
export function signableTypes(typedData: TypedData): TypedData['types'] {
  const { EIP712Domain: _domain, ...types } = typedData.types;
  return types;
}

/** ERC-20 calls worth spelling out before the user sends them. */
type DecodedCall =
  | { kind: 'approve'; spender: string; amount: bigint; unlimited: boolean }
  | { kind: 'transfer'; recipient: string; amount: bigint };

const APPROVE = '0x095ea7b3';
const TRANSFER = '0xa9059cbb';

/**
 * Recognises ERC-20 `approve` and `transfer`. An approval is the one a
 * malicious dApp most often asks for, and with gas sponsored it costs the
 * user nothing to approve one by mistake, so it is called out on screen.
 */
export function decodeCall(data: string): DecodedCall | null {
  // selector (4 bytes) + an address word + an amount word (32 bytes each)
  if (data.length !== 2 + 8 + 64 + 64) return null;
  const selector = data.slice(0, 10).toLowerCase();
  if (selector !== APPROVE && selector !== TRANSFER) return null;
  if (!/^0{24}$/.test(data.slice(10, 34))) return null; // address word must be zero-padded
  const address = `0x${data.slice(34, 74)}`;
  const amount = BigInt(`0x${data.slice(74)}`);
  if (selector === TRANSFER) return { kind: 'transfer', recipient: address, amount };
  // Wallets and dApps treat anything near 2^256-1 as "unlimited".
  return { kind: 'approve', spender: address, amount, unlimited: amount >= 1n << 255n };
}

/** The same for a Tron transaction: TRC-20 calls are encoded like ERC-20 ones. */
export function decodeTronCall(tx: TronTransaction): DecodedCall | null {
  const contract = tx.raw_data.contract?.[0];
  const data = contract?.parameter?.value?.data;
  if (contract?.type !== 'TriggerSmartContract' || typeof data !== 'string') return null;
  const hex = `0x${data.replace(/^0x/, '')}`;
  return HEX.test(hex) ? decodeCall(hex) : null;
}
