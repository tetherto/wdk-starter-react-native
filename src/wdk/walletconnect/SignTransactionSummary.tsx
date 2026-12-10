import React from 'react';
import { View } from 'react-native';
import { Card, Text } from '@/components';
import type { ParsedRequest } from './requests';

type SignTransactionRequest = Extract<ParsedRequest, { kind: 'solanaTransaction' | 'tronTransaction' }>;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ marginTop: 10 }}>
      <Text variant="small" color="textSecondary">{label}</Text>
      {children}
    </View>
  );
}

/**
 * A Solana or Tron transaction the dApp wants signed, as far as the wallet
 * can tell without the chain's libraries (they live in the worklet): which
 * programs or contract it calls, not what they do with the funds.
 */
export function SignTransactionSummary({ parsed }: { parsed: SignTransactionRequest }) {
  if (parsed.kind === 'solanaTransaction') {
    const { programs, signers } = parsed.tx;
    return (
      <Card style={{ marginTop: 18 }}>
        <Text variant="tokenName">Solana transaction</Text>
        <Row label="Fee paid by">
          <Text variant="mono" mono numberOfLines={1} ellipsizeMode="middle">{signers[0]}</Text>
        </Row>
        <Row label="Programs called">
          {programs.length > 0 ? (
            programs.map((program) => (
              <Text key={program} variant="mono" mono numberOfLines={1} ellipsizeMode="middle">{program}</Text>
            ))
          ) : (
            <Text variant="small">Not listed in the transaction itself (it uses address lookup tables).</Text>
          )}
        </Row>
      </Card>
    );
  }

  const contract = parsed.tx.raw_data.contract?.[0];
  return (
    <Card style={{ marginTop: 18 }}>
      <Text variant="tokenName">Tron transaction</Text>
      <Row label="Type">
        <Text variant="body">{contract?.type ?? 'Unknown'}</Text>
      </Row>
      <Row label="Content">
        <Text variant="mono" mono>{JSON.stringify(contract?.parameter?.value ?? parsed.tx.raw_data, null, 2)}</Text>
      </Row>
    </Card>
  );
}
