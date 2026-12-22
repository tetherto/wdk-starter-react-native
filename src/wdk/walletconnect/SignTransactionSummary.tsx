import React from 'react';
import { Card, Text } from '@/components';
import { decodeTronCall, type ParsedRequest } from './requests';
import { ApprovalWarning, Row, tokenAmount } from './TransactionSummary';

type SignTransactionRequest = Extract<ParsedRequest, { kind: 'solanaTransaction' | 'tronTransaction' }>;

/**
 * A Solana or Tron transaction the dApp wants signed, as far as the wallet
 * can tell without the chain's libraries (they live in the worklet): which
 * programs or contract it calls, not what they do with the funds.
 */
export function SignTransactionSummary({ parsed }: { parsed: SignTransactionRequest }) {
  if (parsed.kind === 'solanaTransaction') {
    const { programs } = parsed.tx;
    return (
      <Card style={{ marginTop: 18 }}>
        <Text variant="tokenName">Solana transaction</Text>
        <Row label="Programs called">
          {programs === null ? (
            <Text variant="small">Not listed in the transaction itself (it uses address lookup tables).</Text>
          ) : programs.length === 0 ? (
            <Text variant="small">None</Text>
          ) : (
            programs.map((program) => (
              <Text key={program} variant="mono" mono numberOfLines={1} ellipsizeMode="middle">{program}</Text>
            ))
          )}
        </Row>
      </Card>
    );
  }

  const { contract: contracts, fee_limit: feeLimit } = parsed.tx.raw_data;
  const contract = contracts?.[0];
  const call = decodeTronCall(parsed.tx);
  return (
    <>
      {call?.kind === 'approve' && <ApprovalWarning unlimited={call.unlimited} />}
      <Card style={{ marginTop: 18 }}>
        <Text variant="tokenName">{call ? `Token ${call.kind === 'approve' ? 'approval' : 'transfer'}` : 'Tron transaction'}</Text>
        <Row label="Type">
          <Text variant="body">{contract?.type ?? 'Unknown'}</Text>
        </Row>
        {typeof feeLimit === 'number' && (
          // The account pays for the energy the call uses, up to this limit (in sun).
          <Row label="Maximum fee">
            <Text variant="body">{feeLimit / 1_000_000} TRX</Text>
          </Row>
        )}
        {call && (
          <>
            <Row label={call.kind === 'approve' ? 'Spender' : 'To'}>
              <Text variant="mono" mono>41{(call.kind === 'approve' ? call.spender : call.recipient).slice(2)}</Text>
            </Row>
            <Row label="Amount">
              <Text variant="body">
                {call.kind === 'approve' && call.unlimited
                  ? 'Unlimited'
                  : tokenAmount(String(contract?.parameter?.value?.contract_address), 'tron', call.amount)}
              </Text>
            </Row>
          </>
        )}
        <Row label="Content">
          <Text variant="mono" mono>{JSON.stringify(contract?.parameter?.value ?? parsed.tx.raw_data, null, 2)}</Text>
        </Row>
      </Card>
    </>
  );
}
