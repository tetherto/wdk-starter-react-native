# WalletConnect

Lets a dApp connect to the wallet over WalletConnect, ask it to sign
messages and send transactions. The user approves the connection, every
signature and every transaction in the app.

## Setup

1. Create a free project at <https://dashboard.walletconnect.com> and copy
   its project ID.
2. Set `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` in `.env`.
3. Restart Metro with a clean cache (`npx expo start -c`) so the value is
   inlined.

## Using it

Open the link icon at the top right of the Wallet tab.

- **Connect:** in the dApp, choose WalletConnect. Either scan its QR code
  with the scan button at the top of the Wallet tab (it connects straight
  away), or copy the connection link (`wc:…`), paste it in the wallet and
  press Connect. The dApp's connection request opens on its own.
- **Sign or send:** when a connected dApp asks for a signature or a
  transaction, the request opens on its own. Anything left undecided is
  listed under "Waiting for you".
- **Disconnect:** from the "Connected apps" list.

## What is supported

| | Networks | Methods |
|---|---|---|
| EVM | Every EVM network in `src/wdk/networks.ts` that has its provider and bundler URL set | `personal_sign`, `eth_signTypedData_v4`, `eth_sendTransaction` |
| Solana | Mainnet | `solana_signMessage`, `solana_signTransaction` |
| Tron | Mainnet | `tron_signMessage`, `tron_signTransaction` |

A dApp gets one address per row: the EVM address, the Solana address and
the Tron address of the active account.

Not supported yet: `wc:` deep links, contract deployment
through `eth_sendTransaction` (no `to`), batched calls
(`wallet_sendCalls`), messages that are raw binary data (WDK's `sign()`
takes text), `solana_signAndSendTransaction` and
`solana_signAllTransactions`. A dApp that *requires* an unsupported method
or network cannot connect; one that lists it as optional can.

## How it works

```
dApp ⇄ WalletConnect relay ⇄ worklet module ⇄ (events / calls) ⇄ app UI
                              modules/walletconnect        src/wdk/walletconnect
```

- **`modules/walletconnect`** is a WDK *worklet module*: it runs Reown
  WalletKit inside the Bare worklet, next to the wallets. It is bundled by
  the `modules` entry in `wdk.config.js` and configured at unlock through
  `wdkConfigs.modules` (`src/wdk/walletconnect/moduleConfig.ts`). It owns the
  relay socket, pairings, sessions and their storage. It never signs and
  never touches the seed.
- **`WalletConnectBridge`** (mounted in the root layout) subscribes to the
  module's events with `useModule('walletconnect')`, mirrors them into
  `src/state/walletConnect.ts`, and opens the approval screens.
- **Signing** goes through the normal WDK account path
  (`useAccount().sign` / `extension().signTypedData`), then the signature is
  handed back to the module with `respondRequest`.
- **Sending** (`eth_sendTransaction`) goes through the same EIP-7702
  account as the app's own sends: see below.

### How `eth_sendTransaction` works

Every EVM account here is an EOA delegated with EIP-7702 to a smart account
implementation (`@tetherto/wdk-wallet-evm-7702-gasless`). The address the
dApp sees is the user's own EOA; the delegation is signed into the first
transaction that needs it.

The dApp's `to`, `value` and `data` are sent from that account through the
bundler, with gas sponsored by the paymaster. The bundler returns a user
operation hash, so the wallet waits for it to be included and answers with
the real transaction hash. A call that would revert is refused before
anything is sent (the bundler's gas estimate fails and an `eth_call`
confirms it), and one that reverts once included is answered with an
error. Failures after the bundler accepts the operation use JSON-RPC error
-32003, not 5000 (user rejected). Details in
`src/wdk/walletconnect/requests.ts` and `sendTransaction.ts`.

What a dApp may notice: the receipt of the returned hash has the bundler as
`from` and the EntryPoint as `to`. The dApp's own contract events are in its
logs as usual, emitted for the user's address.

Sponsorship is paid by whoever owns the paymaster key in `.env`, on every
network, including Arbitrum and Polygon mainnet. A paymaster sponsorship
policy is the place to limit what dApps can spend.

### Typed data that is a user operation

An `eth_signTypedData_v4` request is refused when its `types` contain
`PackedUserOperation`, or when its `verifyingContract` is the EntryPoint v0.8
or v0.9. The 7702 account signs typed data as the user's own address, so that
signature would authorize the operation: whoever holds it could run it from
the account. A dApp that wants a transaction has to ask with
`eth_sendTransaction`.

EntryPoint v0.6 and v0.7 are not in the list because they do not hash user
operations as typed data. When adding support for a newer EntryPoint, add its
address to `ENTRY_POINTS` in `requests.ts`.

### Solana and Tron

On these two chains the wallet signs and hands the result back; the dApp
sends the transaction. The transaction is signed exactly as the dApp built
it, and the answer is checked against the request before it leaves the app.

Both use the plain accounts, `@tetherto/wdk-wallet-solana` and
`@tetherto/wdk-wallet-tron`, not the gasless ones. That is on purpose:

- `@tetherto/wdk-wallet-solana-gasless` makes its paymaster the fee payer
  and adds a payment instruction to everything it signs, so it cannot sign
  a dApp's transaction unchanged.
- `@tetherto/wdk-wallet-tron-gasfree` has no `signTransaction` at all, and
  its address is the GasFree contract account, which no key can sign for.
  It signs messages with the owner key, so the signature does not match the
  address a dApp was given.

The plain and the gasless account of a chain derive the same key from the
seed. An app that keeps the gasless package for its own transfers can
register the plain one under a second key in `wdk.config.js` and send dApp
requests there: on Solana the address is the same; on Tron the dApp sees
the owner address, not the GasFree address.

What follows from signing unchanged:

- **The account pays the fee**, in SOL or TRX. Nothing is sponsored.
- **Solana:** the account must be the fee payer, and every other signature
  must already be on the transaction. A transaction that a dApp pays for,
  or one that is still waiting for another signer, is refused with a reason
  (`@tetherto/wdk-wallet-solana` refuses to sign those).
- **Tron:** the transaction must be built with hex addresses (TronWeb's
  default), and must be the account's own. Contract types and fields not in
  `TRON_FIELDS` (`requests.ts`) are refused: they could not be shown faithfully.
  So is a transaction that already carries a signature.
- **The request screen shows little.** Solana: which programs are
  called. Tron: the contract type, its fee limit and its parameters, with
  token approvals and transfers spelled out. The app has no Solana or Tron
  library outside the worklet to decode more.

### Things worth knowing before changing it

- **The module only exists while the wallet is unlocked.** The worklet
  builds modules on unlock and closes them on lock, and this app locks when
  it goes to the background. Requests sent meanwhile wait on the relay and
  arrive after the next unlock; the bridge re-reads pending items from the
  module each time.
- **Bare needs shims, and WalletConnect's request queue is turned off**
  (`signConfig.disableRequestQueue`). The comments in
  `modules/walletconnect/index.js` explain why.
- **Sessions are stored on disk** under the app's document directory
  (`walletconnect/`). They are not tied to a particular seed: after
  restoring a *different* wallet, disconnect old sessions by hand.

## Testing with the test dApp

`tools/walletconnect-test-dapp` is a local web page that plays
the dApp side and checks every answer the wallet gives: signatures are
verified, transaction hashes are looked up on Sepolia, and each case the
wallet should refuse is expected to be refused.

```sh
npm run test-dapp     # builds the page and serves it on http://localhost:8765
```

It uses the same `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID` as the wallet, read
from `.env`. Press Connect, paste the link in the wallet, then run each test
and follow what it says to do in the wallet. Transactions are sent on
Sepolia only; Solana and Tron transactions are signed and checked, never
sent.
