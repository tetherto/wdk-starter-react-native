import { base58Encode, base64Decode, base64Encode, bytesFromJson, sameBytes } from './encoding';

/**
 * Reads the parts of a serialized Solana transaction the wallet needs: who
 * signs it, who pays for it and which programs it calls. Legacy and
 * versioned (v0) transactions share this layout:
 *
 *   signatures:  count, then 64 bytes each
 *   message:     [version byte, v0 only] header (3 bytes), account keys,
 *                recent blockhash (32 bytes), instructions, [lookups, v0 only]
 *
 * The first `signers` account keys are the required signers, in the same
 * order as the signatures; the first of them pays the fee.
 */
export interface SolanaTransactionInfo {
  /** The whole transaction, as received. */
  bytes: Uint8Array;
  /** Where the signatures start in `bytes`. */
  signaturesAt: number;
  /** Where the message (what gets signed) starts in `bytes`. */
  messageAt: number;
  /** Required signers, in signature order. The first one pays the fee. */
  signers: string[];
  /** The programs the instructions call. Empty if any could not be named. */
  programs: string[];
}

const SIGNATURE_LENGTH = 64;
const KEY_LENGTH = 32;

/** Null if `base64` is not a well-formed serialized transaction. */
export function readSolanaTransaction(base64: string): SolanaTransactionInfo | null {
  const bytes = base64Decode(base64);
  if (!bytes) return null;

  let at = 0;
  let valid = true;
  const byte = () => {
    if (at >= bytes.length) valid = false;
    return bytes[at++] ?? 0;
  };
  // Solana's "compact-u16": 7 bits per byte, low bits first.
  const count = () => {
    let value = 0;
    for (let shift = 0; shift <= 14; shift += 7) {
      const next = byte();
      value |= (next & 0x7f) << shift;
      if (!(next & 0x80)) break;
    }
    return value;
  };
  const skip = (length: number) => {
    at += length;
    if (at > bytes.length) valid = false;
  };

  const signatureCount = count();
  const signaturesAt = at;
  skip(signatureCount * SIGNATURE_LENGTH);
  const messageAt = at;

  // A versioned message starts with a byte whose high bit is set.
  if (bytes[at] & 0x80) skip(1);
  const signerCount = byte();
  skip(2); // read-only signed and read-only unsigned counts
  const keyCount = count();
  if (!valid || signerCount !== signatureCount || signerCount === 0 || keyCount < signerCount) return null;

  const keys: string[] = [];
  for (let i = 0; i < keyCount && valid; i++) {
    keys.push(base58Encode(bytes.subarray(at, at + KEY_LENGTH)));
    skip(KEY_LENGTH);
  }
  skip(32); // recent blockhash

  // A program at an index past the static keys comes from a lookup table,
  // which only the chain can resolve. Rather than show part of the list,
  // show none.
  const programs = new Set<string>();
  let allNamed = true;
  const instructionCount = count();
  for (let i = 0; i < instructionCount && valid; i++) {
    const program = keys[byte()];
    if (program) programs.add(program);
    else allNamed = false;
    skip(count()); // account indexes
    skip(count()); // data
  }
  if (!valid) return null;

  return {
    bytes,
    signaturesAt,
    messageAt,
    signers: keys.slice(0, signerCount),
    programs: allNamed ? Array.from(programs) : [],
  };
}

/**
 * Turns what the account's `signTransaction` returned into the answer a
 * dApp expects: the account's signature, and the dApp's own transaction
 * with that signature in its slot.
 *
 * `signed` is the worklet's result after its trip through JSON. The
 * signature is copied into the bytes the dApp sent instead of re-encoding
 * the result, so the dApp gets back exactly its transaction; and the
 * message that was signed is compared with the one the dApp sent, so a
 * signature for anything else is never handed out.
 */
export function signedSolanaTransaction(
  tx: SolanaTransactionInfo,
  address: string,
  signed: unknown,
): { signature: string; transaction: string } {
  const result = signed as { messageBytes?: unknown; signatures?: Record<string, unknown> } | null;
  const message = bytesFromJson(result?.messageBytes);
  const signature = bytesFromJson(result?.signatures?.[address]);
  const slot = tx.signers.indexOf(address);
  if (!message || !signature || signature.length !== SIGNATURE_LENGTH || slot < 0) {
    throw new Error('The transaction could not be signed.');
  }
  if (!sameBytes(message, tx.bytes.subarray(tx.messageAt))) {
    throw new Error('The signed transaction is not the one the app asked for, so it was not returned.');
  }
  const bytes = Uint8Array.from(tx.bytes);
  bytes.set(signature, tx.signaturesAt + slot * SIGNATURE_LENGTH);
  return { signature: base58Encode(signature), transaction: base64Encode(bytes) };
}
