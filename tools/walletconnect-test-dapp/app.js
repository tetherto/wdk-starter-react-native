// WDK WalletConnect test dApp. Bundled and served by serve.mjs; see
// docs/WALLETCONNECT.md ("Testing with the test dApp").
import { SignClient } from '@walletconnect/sign-client'
import { createPublicClient, http, toHex, verifyMessage, verifyTypedData, parseEventLogs, erc20Abi, maxUint256, keccak256, sha256, recoverAddress, stringToBytes, hexToBytes, bytesToHex } from 'viem'
import { entryPoint08Abi, entryPoint08Address, getUserOperationTypedData } from 'viem/account-abstraction'
import { sepolia } from 'viem/chains'

/* global WC_PROJECT_ID */
// Every chain the wallet can offer. Transactions are only sent on Sepolia.
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
const TRON = 'tron:0x2b6653dc'
const CHAINS = { 'eip155:11155111': 'Sepolia', 'eip155:42161': 'Arbitrum', 'eip155:137': 'Polygon', [SOLANA]: 'Solana', [TRON]: 'Tron' }
const SEPOLIA = 'eip155:11155111'
const sepoliaClient = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') })
// The wallet's Sepolia test USDT (src/wdk/networks.ts).
const TEST_USDT = '0xd077A400968890Eacc75cdc901F0356c943e4fDb'
const SPENDER = '0x000000000000000000000000000000000000dEaD'
const METHODS = ['personal_sign', 'eth_signTypedData_v4', 'eth_sendTransaction']
const NAMESPACES = {
  eip155: { chains: Object.keys(CHAINS).filter((id) => id.startsWith('eip155:')), methods: METHODS, events: ['chainChanged', 'accountsChanged'] },
  solana: { chains: [SOLANA], methods: ['solana_signMessage', 'solana_signTransaction'], events: [] },
  tron: { chains: [TRON], methods: ['tron_signMessage', 'tron_signTransaction'], events: [] }
}

const $ = (id) => document.getElementById(id)
let client, session, address

// ── Log ───────────────────────────────────────────────────────────────────

function log (text, cls = '', link) {
  const row = document.createElement('div')
  row.className = 'row ' + cls
  const time = document.createElement('span')
  time.className = 'time'
  time.textContent = new Date().toLocaleTimeString()
  row.append(time, ' ', text)
  if (link) {
    const a = document.createElement('a')
    a.href = link
    a.target = '_blank'
    a.rel = 'noopener'
    a.textContent = ' view ↗'
    row.append(a)
  }
  $('log').prepend(row)
}

// WalletConnect errors are not always Errors, and an Error stringifies to {}.
const errorText = (e) => e?.message || (e?.code !== undefined ? `code ${e.code}` : String(e))

// ── Session ───────────────────────────────────────────────────────────────

// CAIP-10 accounts of every approved namespace, as [chain, address].
function approvedAccounts () {
  if (!session) return []
  return Object.values(session.namespaces).flatMap((ns) => ns.accounts).map((account) => {
    const [namespace, reference, ...rest] = account.split(':')
    return [`${namespace}:${reference}`, rest.join(':')]
  })
}

const approvedChains = () => [...new Set(approvedAccounts().map(([chain]) => chain))]

const activeChain = () => $('chain').value
const activeNamespace = () => activeChain().split(':')[0]

function render () {
  const connected = !!session
  $('connect').hidden = connected
  $('disconnect').hidden = !connected
  $('wallet').textContent = connected ? session.peer.metadata.name : 'Not connected'
  const select = $('chain')
  const previous = select.value
  const chains = approvedChains()
  select.replaceChildren(...chains.map((id) => new Option(CHAINS[id] ?? id, id)))
  if (chains.includes(previous)) select.value = previous
  select.hidden = !connected

  // The account follows the chain: one address on every EVM chain, another
  // on Solana, another on Tron.
  address = approvedAccounts().find(([chain]) => chain === activeChain())?.[1]
  $('address').textContent = connected ? address : 'Connect a wallet to run the tests.'
  $('methods').textContent = connected ? session.namespaces[activeNamespace()].methods.join(' · ') : ''

  for (const test of TESTS) {
    const button = $('run-' + test.id)
    const namespace = test.namespace ?? 'eip155'
    const blocked = !connected
      ? 'Connect first'
      : namespace !== activeNamespace()
          ? `Choose ${namespace === 'eip155' ? 'an EVM' : namespace === 'solana' ? 'the Solana' : 'the Tron'} chain`
          : test.sepoliaOnly && activeChain() !== SEPOLIA ? 'Sepolia only' : ''
    button.disabled = !!blocked
    button.title = blocked
  }
}

function setSession (s) {
  session = s
  if (s) $('pairing').hidden = true
  render()
}

async function connect () {
  try {
    const { uri, approval } = await client.connect({
      optionalNamespaces: NAMESPACES
    })
    $('uri').value = uri
    $('pairing').hidden = false
    log('Connection link created. Copy it and paste it in the wallet (link icon on the Wallet tab).')
    setSession(await approval())
    log(`Connected to ${session.peer.metadata.name} on ${approvedChains().map((c) => CHAINS[c] ?? c).join(', ')}`, 'ok')
  } catch (e) {
    $('pairing').hidden = true
    log('Connection refused: ' + errorText(e), 'bad')
  }
}

async function disconnect () {
  try {
    await client.disconnect({ topic: session.topic, reason: { code: 6000, message: 'User disconnected' } })
  } catch (e) {
    log('Disconnect error: ' + errorText(e), 'bad')
  }
  log('Disconnected from the dApp side')
  setSession(null)
}

const request = (method, params) =>
  client.request({ topic: session.topic, chainId: activeChain(), request: { method, params } })

// ── Checks ────────────────────────────────────────────────────────────────

async function signMessage (message) {
  const signature = await request('personal_sign', [toHex(message), address])
  if (!(await verifyMessage({ address, message, signature }))) throw new Error(`signature does not recover to ${address}`)
  return signature
}

function typedData (chainId) {
  return {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' }
      ],
      Mail: [
        { name: 'from', type: 'address' },
        { name: 'contents', type: 'string' }
      ]
    },
    primaryType: 'Mail',
    domain: { name: 'WDK test dApp', version: '1', chainId },
    message: { from: address, contents: 'Hello from the WDK test dApp' }
  }
}

/** An empty user operation of the session account. It could not run: it has no gas. */
function userOperation (chainId) {
  return getUserOperationTypedData({
    chainId,
    entryPointAddress: entryPoint08Address,
    userOperation: {
      sender: address,
      nonce: 0n,
      callData: '0x',
      callGasLimit: 0n,
      verificationGasLimit: 0n,
      preVerificationGas: 0n,
      maxFeePerGas: 0n,
      maxPriorityFeePerGas: 0n,
      signature: '0x'
    }
  })
}

/**
 * Sends a Sepolia transaction and checks the hash the wallet returns. It must
 * be a real transaction on chain (the wallet waits for the bundler to include
 * its user operation), and the account's own user operation in it must have
 * succeeded: the bundle transaction succeeds even when the call inside it
 * reverts, so its status alone proves nothing.
 */
async function sendAndCheck (tx, check) {
  const hash = await request('eth_sendTransaction', [{ from: address, ...tx }])
  log(`Wallet returned ${hash}. Fetching the receipt…`, '', `${sepolia.blockExplorers.default.url}/tx/${hash}`)
  const receipt = await sepoliaClient.waitForTransactionReceipt({ hash, timeout: 60_000 })
  const op = parseEventLogs({ abi: entryPoint08Abi, eventName: 'UserOperationEvent', logs: receipt.logs })
    .find((e) => e.args.sender.toLowerCase() === address.toLowerCase())
  if (!op) throw new Error(`no user operation from ${address} in ${hash}`)
  if (!op.args.success) throw new Error(`the account's call reverted inside ${hash}`)
  return (await check?.(receipt)) ?? `user operation succeeded in block ${receipt.blockNumber}, bundled by ${receipt.from}`
}

// ── Solana and Tron ───────────────────────────────────────────────────────
// Nothing here is sent on chain: the page only checks what the wallet signed.

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function base58 (bytes) {
  let value = bytes.reduce((n, byte) => (n << 8n) | BigInt(byte), 0n)
  let text = ''
  for (; value > 0n; value /= 58n) text = BASE58[Number(value % 58n)] + text
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) text = '1' + text
  return text
}

function unbase58 (text) {
  let value = 0n
  for (const char of text) value = value * 58n + BigInt(BASE58.indexOf(char))
  const bytes = []
  for (; value > 0n; value >>= 8n) bytes.unshift(Number(value & 0xffn))
  for (let i = 0; i < text.length && text[i] === '1'; i++) bytes.unshift(0)
  return Uint8Array.from(bytes)
}

const base64 = (bytes) => btoa(String.fromCharCode(...bytes))
const unbase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))

async function verifyEd25519 (publicKey, signature, message) {
  const key = await crypto.subtle.importKey('raw', publicKey, 'Ed25519', false, ['verify'])
  return crypto.subtle.verify('Ed25519', key, signature, message)
}

/**
 * A legacy Solana transaction that moves 1 lamport from the session account
 * to itself, with `feePayer` first among the accounts. Unsigned, and with an
 * all-zero blockhash: it could not be sent even by mistake.
 */
function solanaTransfer (feePayer) {
  const user = unbase58(address)
  const keys = feePayer === address ? [user] : [unbase58(feePayer), user]
  const source = keys.length - 1
  const message = [
    keys.length, 0, 1, // signers, read-only signers, read-only non-signers (the System program)
    keys.length + 1, ...keys.flatMap((key) => [...key]), ...new Uint8Array(32), // account keys
    ...new Uint8Array(32), // recent blockhash
    1, keys.length, 2, source, source, 12, 2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0 // System transfer, 1 lamport
  ]
  return Uint8Array.from([keys.length, ...new Uint8Array(64 * keys.length), ...message])
}

/** The Tron address (base58) of the key that signed `digest` (0x hex). */
async function tronSigner (digest, signature) {
  const evm = await recoverAddress({ hash: digest, signature: signature.startsWith('0x') ? signature : `0x${signature}` })
  const payload = hexToBytes(`0x41${evm.slice(2)}`)
  const checksum = hexToBytes(sha256(sha256(payload))).slice(0, 4)
  return base58(Uint8Array.from([...payload, ...checksum]))
}

/** An unsigned `approve(0x…dead, 0)` on Tron USDT from the session account, built by TronGrid. */
async function tronApproval () {
  const res = await fetch('https://api.trongrid.io/wallet/triggersmartcontract', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      owner_address: bytesToHex(unbase58(address).slice(0, 21)).slice(2),
      contract_address: '41a614f803b6fd780986a42c78ec9c7f77e6ded13c',
      function_selector: 'approve(address,uint256)',
      parameter: word(SPENDER) + word(0),
      fee_limit: 15_000_000
    })
  })
  const { transaction } = await res.json()
  if (!transaction?.txID) throw new Error('TronGrid did not build the transaction')
  return transaction
}

// ── Tests ─────────────────────────────────────────────────────────────────
// `run` returns a detail string on success and throws on failure. `expect`
// tells the tester what to do in the wallet.

const TESTS = [
  {
    group: 'Signing',
    id: 'personal',
    title: 'Sign a text message',
    expect: 'Tap Sign. The signature must recover to your address.',
    run: async () => { await signMessage(`WDK test ${Date.now()}`); return 'signature valid' }
  },
  {
    group: 'Signing',
    id: 'burst',
    title: 'Three messages at once',
    expect: 'Three requests arrive together. Sign each one. None may be lost.',
    run: async () => {
      await Promise.all([1, 2, 3].map((n) => signMessage(`WDK burst #${n} ${Date.now()}`)))
      return 'all three signatures valid'
    }
  },
  {
    group: 'Signing',
    id: 'typed',
    title: 'Sign typed data (EIP-712)',
    expect: 'Tap Sign. The signature must recover to your address.',
    run: async () => {
      const chainId = Number(activeChain().split(':')[1])
      const data = typedData(chainId)
      const signature = await request('eth_signTypedData_v4', [address, JSON.stringify(data)])
      const valid = await verifyTypedData({ address, ...data, signature })
      if (!valid) throw new Error('typed-data signature does not recover to the address')
      return 'signature valid'
    }
  },
  {
    group: 'Signing',
    id: 'reject',
    title: 'Reject a signature',
    expect: 'Tap Reject. The dApp must receive the rejection.',
    run: () => refused(request('personal_sign', [toHex('Please reject this one'), address]), /reject/i)
  },
  {
    group: 'Transactions · Sepolia',
    id: 'self',
    sepoliaOnly: true,
    title: 'Send 0 ETH to yourself',
    expect: 'Shows Send, your address, 0 ETH, Free · sponsored. Tap Send and wait for it to be included.',
    run: () => sendAndCheck({ to: address, value: '0x0' })
  },
  {
    group: 'Transactions · Sepolia',
    id: 'approve',
    sepoliaOnly: true,
    title: 'Approve 1 test USDT',
    expect: 'Shows "Token approval", 1 USDT, spender 0x0000…dead, and an approval warning. Tap Send.',
    run: () => sendAndCheck({ to: TEST_USDT, data: approveData(1_000_000n) }, expectApproval(1_000_000n))
  },
  {
    group: 'Transactions · Sepolia',
    id: 'revoke',
    sepoliaOnly: true,
    title: 'Revoke the approval (approve 0)',
    expect: 'Shows "Token approval" for 0 USDT. Tap Send.',
    run: () => sendAndCheck({ to: TEST_USDT, data: approveData(0n) }, expectApproval(0n))
  },
  {
    group: 'Should be refused or flagged',
    id: 'unlimited',
    sepoliaOnly: true,
    title: 'Unlimited approval warning',
    expect: 'The wallet must warn that this spends ALL of the token. Check the warning yourself (the page can only check that nothing was sent), then tap Reject.',
    run: () => refused(request('eth_sendTransaction', [{ from: address, to: TEST_USDT, data: approveData(maxUint256) }]), /reject/i)
  },
  {
    group: 'Should be refused or flagged',
    id: 'binary',
    title: 'Sign raw binary data',
    expect: 'The wallet explains it cannot sign binary data. Tap Reject.',
    run: () => refused(request('personal_sign', ['0xdeadbeef00ff', address]), /binary/i)
  },
  {
    group: 'Should be refused or flagged',
    id: 'wrongchain',
    title: 'Typed data for another chain',
    expect: 'The wallet says the typed data is for chain 1. Tap Reject.',
    run: () => refused(request('eth_signTypedData_v4', [address, JSON.stringify(typedData(1))]), /for chain 1,/i)
  },
  {
    group: 'Should be refused or flagged',
    id: 'userop',
    title: 'Typed data that is a user operation',
    expect: 'The wallet says this is a user operation and does not offer to sign it. Tap Reject.',
    run: () => {
      const data = userOperation(Number(activeChain().split(':')[1]))
      const json = JSON.stringify(data, (_, value) => typeof value === 'bigint' ? value.toString() : value)
      return refused(request('eth_signTypedData_v4', [address, json]), /user operation/i)
    }
  },
  {
    group: 'Should be refused or flagged',
    id: 'deploy',
    title: 'Deploy a contract',
    expect: 'The wallet says contract deployment is not supported. Tap Reject.',
    run: () => refused(request('eth_sendTransaction', [{ from: address, data: '0x6080604052' }]), /deployment/i)
  },
  {
    group: 'Solana',
    id: 'sol-message',
    namespace: 'solana',
    title: 'Sign a text message',
    expect: 'Tap Sign. The signature must verify against your Solana address.',
    run: async () => {
      const message = stringToBytes(`WDK test ${Date.now()}`)
      const { signature } = await request('solana_signMessage', { message: base58(message), pubkey: address })
      if (!(await verifyEd25519(unbase58(address), unbase58(signature), message))) throw new Error('signature does not verify')
      return 'signature valid'
    }
  },
  {
    group: 'Solana',
    id: 'sol-tx',
    namespace: 'solana',
    title: 'Sign a transaction (not sent)',
    expect: 'Shows a Solana transaction calling the System program (1111…1111). Tap Sign.',
    run: async () => {
      const tx = solanaTransfer(address)
      const result = await request('solana_signTransaction', { transaction: base64(tx) })
      const signed = unbase64(result.transaction)
      if (base64(signed.slice(65)) !== base64(tx.slice(65))) throw new Error('the wallet changed the transaction')
      if (base58(signed.slice(1, 65)) !== result.signature) throw new Error('the signature is not in the transaction')
      if (!(await verifyEd25519(unbase58(address), signed.slice(1, 65), signed.slice(65)))) throw new Error('signature does not verify')
      return 'transaction unchanged, signature valid'
    }
  },
  {
    group: 'Solana',
    id: 'sol-sponsored',
    namespace: 'solana',
    title: 'A transaction someone else pays for',
    expect: 'The wallet says another account pays the fee and that it cannot sign that kind yet. Tap Reject.',
    run: () => refused(request('solana_signTransaction', { transaction: base64(solanaTransfer('11111111111111111111111111111112')) }), /pays the fee/i)
  },
  {
    group: 'Tron',
    id: 'tron-message',
    namespace: 'tron',
    title: 'Sign a text message',
    expect: 'Tap Sign. The signature must recover to your Tron address.',
    run: async () => {
      const message = `WDK test ${Date.now()}`
      const { signature } = await request('tron_signMessage', { address, message })
      const digest = keccak256(stringToBytes(`\x19TRON Signed Message:\n${message.length}${message}`))
      const signer = await tronSigner(digest, signature)
      if (signer !== address) throw new Error(`signature recovers to ${signer}`)
      return 'signature valid'
    }
  },
  {
    group: 'Tron',
    id: 'tron-tx',
    namespace: 'tron',
    title: 'Sign a transaction (not sent)',
    expect: 'Shows a Tron transaction of type TriggerSmartContract (an approval of 0 USDT). Tap Sign.',
    run: async () => {
      const tx = await tronApproval()
      const signed = await request('tron_signTransaction', { address, transaction: tx })
      if (signed.txID !== tx.txID || signed.raw_data_hex !== tx.raw_data_hex) throw new Error('the wallet changed the transaction')
      const signer = await tronSigner(`0x${tx.txID}`, signed.signature[0])
      if (signer !== address) throw new Error(`signature recovers to ${signer}`)
      return 'transaction unchanged, signature valid'
    }
  },
  {
    group: 'Should be refused or flagged',
    id: 'failing',
    sepoliaOnly: true,
    title: 'A call that would revert',
    expect: 'Transfers more test USDT than exists. Tap Send: the wallet says it would fail and sends nothing. Then tap Reject.',
    run: () => refused(
      request('eth_sendTransaction', [{ from: address, to: TEST_USDT, data: transferData(address, maxUint256) }]),
      /would fail on chain/i
    )
  }
]

/** Checks the receipt carries the account's Approval of `amount` to SPENDER. */
const expectApproval = (amount) => (receipt) => {
  const event = parseEventLogs({ abi: erc20Abi, eventName: 'Approval', logs: receipt.logs })
    .find((e) => e.args.owner.toLowerCase() === address.toLowerCase())
  if (!event) throw new Error('no Approval event from the account in the receipt')
  if (event.args.spender.toLowerCase() !== SPENDER.toLowerCase() || event.args.value !== amount) {
    throw new Error(`Approval is ${event.args.value} to ${event.args.spender}, expected ${amount} to ${SPENDER}`)
  }
  return `Approval(${event.args.owner} → ${event.args.spender}, ${event.args.value}) emitted for the account`
}

function word (value) { return BigInt(value).toString(16).padStart(64, '0') }
function approveData (amount) { return '0x095ea7b3' + word(SPENDER) + word(amount) }
function transferData (to, amount) { return '0xa9059cbb' + word(to) + word(amount) }

async function refused (promise, pattern) {
  try {
    await promise
  } catch (e) {
    const text = errorText(e)
    if (!pattern.test(text)) throw new Error(`refused, but not for the expected reason: ${text}`)
    return `refused as expected: ${text}`
  }
  throw new Error('the wallet answered instead of refusing')
}

// A second click while a test waits would send the wallet a second request.
const running = new Set()

async function runTest (test) {
  if (running.has(test.id)) return
  running.add(test.id)
  $('chain').disabled = true // the tests read the selected chain's account when the wallet answers
  const status = $('status-' + test.id)
  status.className = 'status waiting'
  status.textContent = 'Waiting for the wallet…'
  log(`${test.title}: ${test.expect}`)
  try {
    const detail = await test.run()
    status.className = 'status pass'
    status.textContent = 'Pass'
    log(`${test.title}: pass. ${detail}`, 'ok')
  } catch (e) {
    status.className = 'status fail'
    status.textContent = 'Fail'
    log(`${test.title}: fail. ${errorText(e)}`, 'bad')
  } finally {
    running.delete(test.id)
    $('chain').disabled = running.size > 0
  }
}

// ── Page ──────────────────────────────────────────────────────────────────

function buildTests () {
  const groups = new Map()
  for (const test of TESTS) {
    if (!groups.has(test.group)) {
      const section = document.createElement('section')
      section.className = 'group'
      const h = document.createElement('h2')
      h.textContent = test.group
      section.append(h)
      $('tests').append(section)
      groups.set(test.group, section)
    }
    const card = document.createElement('div')
    card.className = 'test'
    card.innerHTML = `
      <div class="test-text">
        <div class="test-title"></div>
        <div class="test-expect"></div>
      </div>
      <div class="test-side">
        <span class="status" id="status-${test.id}">Not run</span>
        <button class="run" id="run-${test.id}">Run</button>
      </div>`
    card.querySelector('.test-title').textContent = test.title
    card.querySelector('.test-expect').textContent = test.expect
    card.querySelector('button').onclick = () => runTest(test)
    groups.get(test.group).append(card)
  }
}

async function init () {
  buildTests()
  $('connect').onclick = connect
  $('disconnect').onclick = disconnect
  $('copy').onclick = async () => { await navigator.clipboard.writeText($('uri').value); log('Link copied') }
  $('chain').onchange = render
  $('clear').onclick = () => $('log').replaceChildren()
  render()

  if (!WC_PROJECT_ID) {
    log('No WalletConnect project ID. Set EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID in .env and restart npm run test-dapp.', 'bad')
    $('connect').disabled = true
    return
  }
  log('Starting WalletConnect…')
  client = await SignClient.init({
    projectId: WC_PROJECT_ID,
    metadata: { name: 'WDK test dApp', description: 'WalletConnect test bench for the WDK starter wallet', url: location.origin, icons: [] }
  })
  client.on('session_delete', () => { log('The wallet disconnected the session'); setSession(null) })
  const existing = client.session.getAll().pop()
  setSession(existing ?? null)
  log(existing ? `Restored the session with ${existing.peer.metadata.name}` : 'Ready. Press Connect.')
}

init().catch((e) => log('Could not start WalletConnect: ' + errorText(e), 'bad'))
