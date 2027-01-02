// Run with `npm test` (Node 22.6+: it loads parse.ts with --experimental-strip-types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScanPayload, toIntegerString } from './parse.ts';

const EVM = '0x1111111111111111111111111111111111111111';
const TOKEN = '0xd077A400968890Eacc75cdc901F0356c943e4fDb';
const BECH32 = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';

test('WalletConnect links are passed through whole', () => {
  const uri = 'wc:7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9@2?relay-protocol=irn&symKey=587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303';
  assert.deepEqual(parseScanPayload(uri), { kind: 'walletconnect', uri });
  assert.deepEqual(parseScanPayload(`  ${uri}\n`), { kind: 'walletconnect', uri });
});

test('bare addresses', () => {
  assert.deepEqual(parseScanPayload(EVM), { kind: 'evm', address: EVM });
  assert.deepEqual(parseScanPayload(BECH32), { kind: 'bitcoin', address: BECH32 });
  assert.deepEqual(parseScanPayload('mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn'), {
    kind: 'bitcoin',
    address: 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn',
  });
  // Upper-case bech32, as QR codes often carry it, is lower-cased.
  assert.deepEqual(parseScanPayload(BECH32.toUpperCase()), { kind: 'bitcoin', address: BECH32 });
});

test('BIP 21 payment links', () => {
  assert.deepEqual(parseScanPayload(`bitcoin:${BECH32}`), { kind: 'bitcoin', address: BECH32 });
  assert.deepEqual(parseScanPayload(`BITCOIN:${BECH32.toUpperCase()}?AMOUNT=1`), {
    kind: 'bitcoin',
    address: BECH32,
  });
  assert.deepEqual(parseScanPayload(`bitcoin:${BECH32}?amount=0.0015&label=Coffee%20shop`), {
    kind: 'bitcoin',
    address: BECH32,
    amount: '0.0015',
  });
  assert.deepEqual(parseScanPayload(`bitcoin:${BECH32}?amount=1e-3`), { kind: 'unsupported', reason: 'malformed' });
  assert.deepEqual(parseScanPayload(`bitcoin:${BECH32}?req-somethingnew=1`), {
    kind: 'unsupported',
    reason: 'required-parameter',
  });
  assert.deepEqual(parseScanPayload('bitcoin:not-an-address'), { kind: 'unsupported', reason: 'malformed' });
});

test('EIP 681 native payment links', () => {
  assert.deepEqual(parseScanPayload(`ethereum:${EVM}`), { kind: 'evm', address: EVM, chainId: undefined });
  assert.deepEqual(parseScanPayload(`ethereum:pay-${EVM}@137`), { kind: 'evm', address: EVM, chainId: 137 });
  assert.deepEqual(parseScanPayload(`ethereum:${EVM}@11155111?value=2.014e18`), {
    kind: 'evm',
    address: EVM,
    chainId: 11155111,
    nativeValue: '2014000000000000000',
  });
});

test('EIP 681 ERC-20 transfer links', () => {
  assert.deepEqual(parseScanPayload(`ethereum:${TOKEN}@11155111/transfer?address=${EVM}&uint256=2500000`), {
    kind: 'evm',
    address: EVM,
    chainId: 11155111,
    tokenAddress: TOKEN,
    tokenAmount: '2500000',
  });
  assert.deepEqual(parseScanPayload(`ethereum:${TOKEN}@137/transfer?address=${EVM}&uint256=2.5e6`), {
    kind: 'evm',
    address: EVM,
    chainId: 137,
    tokenAddress: TOKEN,
    tokenAmount: '2500000',
  });
  assert.deepEqual(parseScanPayload(`ethereum:${TOKEN}/transfer?address=${EVM}`), {
    kind: 'evm',
    address: EVM,
    chainId: undefined,
    tokenAddress: TOKEN,
  });
});

test('EIP 681 links the app cannot act on', () => {
  assert.deepEqual(parseScanPayload('ethereum:vitalik.eth'), { kind: 'unsupported', reason: 'ens-name' });
  assert.deepEqual(parseScanPayload(`ethereum:${TOKEN}/approve?address=${EVM}&uint256=1`), {
    kind: 'unsupported',
    reason: 'unsupported-function',
  });
  assert.deepEqual(parseScanPayload(`ethereum:${TOKEN}/transfer?uint256=1`), { kind: 'unsupported', reason: 'malformed' });
  assert.deepEqual(parseScanPayload(`ethereum:${EVM}@mainnet`), { kind: 'unsupported', reason: 'malformed' });
  assert.deepEqual(parseScanPayload(`ethereum:${EVM}?value=1.5`), { kind: 'unsupported', reason: 'malformed' });
});

test('anything else is not a payment', () => {
  assert.deepEqual(parseScanPayload(''), { kind: 'unsupported', reason: 'empty' });
  assert.deepEqual(parseScanPayload('https://example.com'), { kind: 'unsupported', reason: 'not-a-payment' });
  assert.deepEqual(parseScanPayload('hello world'), { kind: 'unsupported', reason: 'not-a-payment' });
  assert.deepEqual(parseScanPayload(`litecoin:${BECH32}`), { kind: 'unsupported', reason: 'not-a-payment' });
});

test('toIntegerString expands scientific notation exactly', () => {
  assert.equal(toIntegerString('0'), '0');
  assert.equal(toIntegerString('007'), '7');
  assert.equal(toIntegerString('1e18'), '1000000000000000000');
  assert.equal(toIntegerString('1.50e1'), '15');
  assert.equal(toIntegerString('1.5e0'), null);
  assert.equal(toIntegerString('1.5'), null);
  assert.equal(toIntegerString('-1'), null);
  assert.equal(toIntegerString('0x10'), null);
});
