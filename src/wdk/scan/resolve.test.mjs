// Run with `npm test` (Node 22.6+: it loads the .ts files with --experimental-strip-types).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScanPayload } from './parse.ts';
import { fromBaseUnits, resolveScan } from './resolve.ts';

// The same shape src/wdk/scan/assets.ts builds from src/wdk/networks.ts.
const ASSETS = [
  { id: 'bitcoin-native', kind: 'bitcoin', address: null, decimals: 8, label: 'BTC on Bitcoin' },
  {
    id: 'usdt-ethereum',
    kind: 'evm',
    chainId: 11155111,
    address: '0xd077A400968890Eacc75cdc901F0356c943e4fDb',
    decimals: 6,
    label: 'USDT on Ethereum',
  },
  {
    id: 'usdt0-arbitrum',
    kind: 'evm',
    chainId: 42161,
    address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
    decimals: 6,
    label: 'USDT0 on Arbitrum',
  },
  {
    id: 'usdt-polygon',
    kind: 'evm',
    chainId: 137,
    address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
    decimals: 6,
    label: 'USDT on Polygon',
  },
];
const EVM = '0x1111111111111111111111111111111111111111';
const BTC = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';

const resolve = (text, only) => resolveScan(parseScanPayload(text), ASSETS, only);

test('a Bitcoin code goes to the Bitcoin account, with its amount', () => {
  assert.deepEqual(resolve(`bitcoin:${BTC}?amount=0.0015`), {
    ok: true,
    assetIds: ['bitcoin-native'],
    recipient: BTC,
    amount: '0.0015',
  });
});

test('a bare EVM address could be any EVM asset', () => {
  assert.deepEqual(resolve(EVM), {
    ok: true,
    assetIds: ['usdt-ethereum', 'usdt0-arbitrum', 'usdt-polygon'],
    recipient: EVM,
  });
});

test('a chain ID narrows an EVM address to that network', () => {
  assert.deepEqual(resolve(`ethereum:${EVM}@137`), { ok: true, assetIds: ['usdt-polygon'], recipient: EVM });
  assert.deepEqual(resolve(`ethereum:${EVM}@1`), {
    ok: false,
    message: "This code is for a network this wallet doesn't support (chain 1).",
  });
});

test('a USDT transfer link picks the token and converts the amount', () => {
  const link = `ethereum:0xc2132d05d31c914a87c6611c10748aeb04b58e8f@137/transfer?address=${EVM}&uint256=2500000`;
  assert.deepEqual(resolve(link), { ok: true, assetIds: ['usdt-polygon'], recipient: EVM, amount: '2.5' });
});

test('a transfer link for a token the wallet does not hold is refused', () => {
  const link = `ethereum:0x2222222222222222222222222222222222222222@137/transfer?address=${EVM}&uint256=1`;
  assert.deepEqual(resolve(link), { ok: false, message: "This code asks for a token this wallet doesn't hold." });
});

test("a request for the network's own coin is refused", () => {
  assert.equal(resolve(`ethereum:${EVM}@137?value=1e18`).ok, false);
});

test('from a send screen, the code must match that asset', () => {
  assert.deepEqual(resolve(EVM, 'usdt-polygon'), { ok: true, assetIds: ['usdt-polygon'], recipient: EVM });
  assert.deepEqual(resolve(`ethereum:${EVM}@42161`, 'usdt-polygon'), {
    ok: false,
    message: 'This code is for USDT0 on Arbitrum, not USDT on Polygon.',
  });
  assert.deepEqual(resolve(BTC, 'usdt-polygon'), {
    ok: false,
    message: 'This code is for BTC on Bitcoin, not USDT on Polygon.',
  });
  assert.deepEqual(resolve(EVM, 'bitcoin-native'), {
    ok: false,
    message: 'This code is for another token or network, not BTC on Bitcoin.',
  });
});

test('a zero amount is dropped rather than pre-filled', () => {
  assert.deepEqual(resolve(`bitcoin:${BTC}?amount=0`), { ok: true, assetIds: ['bitcoin-native'], recipient: BTC });
  assert.deepEqual(resolve(`bitcoin:${BTC}?amount=0.00`), { ok: true, assetIds: ['bitcoin-native'], recipient: BTC });
  const link = `ethereum:0xc2132d05d31c914a87c6611c10748aeb04b58e8f@137/transfer?address=${EVM}&uint256=0`;
  assert.deepEqual(resolve(link), { ok: true, assetIds: ['usdt-polygon'], recipient: EVM });
});

test('fromBaseUnits', () => {
  assert.equal(fromBaseUnits('2500000', 6), '2.5');
  assert.equal(fromBaseUnits('1', 6), '0.000001');
  assert.equal(fromBaseUnits('1000000', 6), '1');
  assert.equal(fromBaseUnits('0', 6), '0');
  assert.equal(fromBaseUnits('123456789012345678901', 18), '123.456789012345678901');
});
