/**
 * Shapes exchanged with the WalletConnect worklet module
 * (`modules/walletconnect/index.js`). Keep the two in sync by hand.
 */

export interface PeerMetadata {
  name: string;
  url: string;
}

/** WalletConnect's Verify API result for the dApp's domain. */
export interface VerifySummary {
  origin: string | null;
  validation: 'VALID' | 'INVALID' | 'UNKNOWN';
  isScam: boolean;
}

export interface SessionProposal {
  id: number;
  proposer: PeerMetadata | null;
  verify: VerifySummary | null;
}

export interface SessionRequest {
  id: number;
  topic: string;
  /** CAIP-2, e.g. `eip155:11155111` or `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`. */
  chainId: string;
  method: string;
  params: unknown;
  peer: PeerMetadata | null;
  verify: VerifySummary | null;
  /** CAIP-10 accounts the session was approved for. */
  accounts: string[];
}

export interface Session {
  topic: string;
  peer: PeerMetadata | null;
}

export interface SupportedNamespace {
  chains: string[];
  methods: string[];
  events: string[];
  accounts: string[];
}

/** The module's callable surface (each call is one IPC round trip). */
export interface WalletConnectApi {
  pair(uri: string): Promise<void>;
  approveSession(args: {
    id: number;
    supportedNamespaces: Record<string, SupportedNamespace>;
    sessionProperties?: Record<string, string>;
  }): Promise<Session>;
  rejectSession(args: { id: number }): Promise<void>;
  respondRequest(args: { topic: string; id: number; result: unknown }): Promise<void>;
  rejectRequest(args: { topic: string; id: number; message?: string }): Promise<void>;
  /** A sent transaction that then failed. */
  failTransaction(args: { topic: string; id: number; message: string }): Promise<void>;
  disconnect(args: { topic: string }): Promise<void>;
  getSessions(): Promise<Session[]>;
  getPendingProposals(): Promise<SessionProposal[]>;
  getPendingRequests(): Promise<SessionRequest[]>;
}
