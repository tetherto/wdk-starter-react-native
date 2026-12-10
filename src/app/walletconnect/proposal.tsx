import React, { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAddresses, useModule } from '@tetherto/wdk-react-native-core';
import { Button, Card, Screen, ScreenHeader, Text } from '@/components';
import { useAccounts } from '@/state/accounts';
import { useToast } from '@/state/toast';
import { useWalletConnect } from '@/state/walletConnect';
import { useWdkAccount } from '@/wdk/hooks/useWalletData';
import { networkDisplayName, type NetworkId } from '@/wdk/networks';
import { DappSummary } from '@/wdk/walletconnect/DappSummary';
import { DAPP_NETWORKS, supportedNamespacesFor } from '@/wdk/walletconnect/chains';
import { WALLETCONNECT_MODULE } from '@/wdk/walletconnect/moduleConfig';
import type { WalletConnectApi } from '@/wdk/walletconnect/types';

export default function Proposal() {
  const router = useRouter();
  const showToast = useToast((s) => s.show);
  const wc = useModule<WalletConnectApi>(WALLETCONNECT_MODULE);

  // Pin to one proposal (the one tapped, else the first in line) so resolving
  // it doesn't swap another one in mid-transition.
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [proposalId] = useState(() => (id ? Number(id) : useWalletConnect.getState().proposals[0]?.id));
  const proposal = useWalletConnect((s) => s.proposals.find((p) => p.id === proposalId));

  const account = useWdkAccount();
  // The active account's address on every network a dApp can use. A network
  // whose address fails to load is left out of the connection.
  const activeIndex = useAccounts((s) => s.activeIndex);
  const { data, loadAddresses } = useAddresses();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let current = true;
    setLoaded(false);
    loadAddresses([activeIndex], DAPP_NETWORKS)
      .catch(() => {})
      .finally(() => current && setLoaded(true));
    return () => {
      current = false;
    };
  }, [activeIndex, loadAddresses]);
  const addresses = useMemo(() => {
    const byNetwork: Partial<Record<NetworkId, string>> = {};
    for (const network of DAPP_NETWORKS) {
      const found = data?.find((a) => a.network === network && a.accountIndex === activeIndex);
      if (found) byNetwork[network] = found.address;
    }
    return byNetwork;
  }, [data, activeIndex]);
  // EVM networks share one address; Solana and Tron each have their own.
  const byAddress = useMemo(() => {
    const networks = new Map<string, NetworkId[]>();
    for (const network of DAPP_NETWORKS) {
      const address = addresses[network];
      if (address) networks.set(address, [...(networks.get(address) ?? []), network]);
    }
    return Array.from(networks);
  }, [addresses]);
  const ready = loaded && byAddress.length > 0;
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!proposal) {
    return (
      <Screen>
        <ScreenHeader title="Connection request" onBack={() => router.back()} />
        <Text color="textSecondary">This connection request is no longer available. It may have expired.</Text>
      </Screen>
    );
  }

  const finish = (message: string) => {
    useWalletConnect.getState().removeProposal(proposal.id);
    showToast(message);
    router.back();
  };

  const onApprove = async () => {
    setBusy('approve');
    setError(null);
    try {
      const session = await wc.approveSession({
        id: proposal.id,
        supportedNamespaces: supportedNamespacesFor(addresses),
        // Asks Tron dApps for the current request format. The older one is
        // accepted too (see parseTronTransaction).
        ...(addresses.tron ? { sessionProperties: { tron_method_version: 'v1' } } : {}),
      });
      useWalletConnect.setState((s) => ({ sessions: [...s.sessions.filter((x) => x.topic !== session.topic), session] }));
      finish(`Connected to ${proposal.proposer?.name || 'the app'}`);
    } catch (e: any) {
      setError(e?.message ?? 'Could not approve the connection.');
      setBusy(null);
    }
  };

  const onReject = async () => {
    setBusy('reject');
    try {
      await wc.rejectSession({ id: proposal.id });
    } catch {
      // Already expired or gone on the dApp's side — nothing left to reject.
    }
    finish('Connection rejected');
  };

  return (
    <Screen scroll>
      <ScreenHeader title="Connection request" />

      <DappSummary peer={proposal.proposer} verify={proposal.verify} />

      <Text variant="label" style={{ marginTop: 18, marginBottom: 6 }}>It will be able to</Text>
      <Card>
        <Text variant="body">See your addresses and ask you to sign messages and transactions.</Text>
        <Text variant="small" color="textSecondary" style={{ marginTop: 6 }}>
          It cannot move funds or sign anything without your approval each time.
        </Text>
      </Card>

      <Text variant="label" style={{ marginTop: 18, marginBottom: 6 }}>Account</Text>
      <Card>
        <Text variant="tokenName">{account.data?.name ?? 'Account'}</Text>
        {byAddress.length === 0 && (
          <Text variant="small" color="textSecondary" style={{ marginTop: 3 }}>
            {loaded ? 'No address could be loaded.' : 'Loading…'}
          </Text>
        )}
        {byAddress.map(([address, networks]) => (
          <View key={address} style={{ marginTop: 8 }}>
            <Text variant="mono" mono numberOfLines={1} ellipsizeMode="middle">{address}</Text>
            <Text variant="small" color="textSecondary" style={{ marginTop: 2 }}>
              On {networks.map(networkDisplayName).join(', ')}
            </Text>
          </View>
        ))}
      </Card>

      {error && (
        <Text variant="small" color="error" style={{ marginTop: 14 }}>{error}</Text>
      )}

      <View style={{ flex: 1 }} />
      <Button label="Connect" onPress={onApprove} loading={busy === 'approve'} disabled={!ready || busy === 'reject'} />
      <Button label="Reject" variant="secondary" onPress={onReject} loading={busy === 'reject'} disabled={busy === 'approve'} />
    </Screen>
  );
}
