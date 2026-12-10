/**
 * Byte encodings the Solana and Tron requests use. Written out here because
 * the app bundle has no Buffer and no Solana or Tron library: those live in
 * the worklet.
 */

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Null if `text` is not base58. */
export function base58Decode(text: string): Uint8Array | null {
  let value = 0n;
  for (const char of text) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  for (; value > 0n; value >>= 8n) bytes.unshift(Number(value & 0xffn));
  // Each leading '1' stands for one leading zero byte.
  for (let i = 0; i < text.length && text[i] === '1'; i++) bytes.unshift(0);
  return Uint8Array.from(bytes);
}

export function base58Encode(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  let text = '';
  for (; value > 0n; value /= 58n) text = BASE58[Number(value % 58n)] + text;
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) text = '1' + text;
  return text;
}

/** Null if `text` is not standard, padded base64. */
export function base64Decode(text: string): Uint8Array | null {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return null;
  const data = text.replace(/=+$/, '');
  const bytes = new Uint8Array(Math.floor((data.length * 3) / 4));
  let bits = 0;
  let held = 0;
  let at = 0;
  for (const char of data) {
    held = (held << 6) | BASE64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (held >> bits) & 0xff;
    }
  }
  return bytes;
}

export function base64Encode(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    text += BASE64[chunk >> 18] + BASE64[(chunk >> 12) & 63];
    text += i + 1 < bytes.length ? BASE64[(chunk >> 6) & 63] : '=';
    text += i + 2 < bytes.length ? BASE64[chunk & 63] : '=';
  }
  return text;
}

/** Null if `hex` (with or without 0x) is not whole bytes of hex. */
export function hexDecode(hex: string): Uint8Array | null {
  const digits = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (!/^([0-9a-fA-F]{2})*$/.test(digits)) return null;
  const bytes = new Uint8Array(digits.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/**
 * Strict UTF-8 decode; null if the bytes aren't valid UTF-8, or start with a
 * byte order mark: decoding drops it, so the text would no longer stand for
 * the bytes the dApp asked to have signed.
 */
export function utf8Decode(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * A byte array as it arrives from the worklet. Results cross that boundary
 * as JSON, which turns a Uint8Array into an object keyed by index and a
 * Buffer into `{ type: 'Buffer', data: [...] }`.
 */
export function bytesFromJson(value: unknown): Uint8Array | null {
  if (!value || typeof value !== 'object') return null;
  const data = (value as { data?: unknown }).data;
  const list = Array.isArray(data) ? data : Object.values(value);
  if (!list.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return null;
  return Uint8Array.from(list as number[]);
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}
