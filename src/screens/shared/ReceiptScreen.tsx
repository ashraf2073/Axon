import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React from 'react';
import { useSession } from '../../state/session';
import { loadReceipt } from '../../lib/receipt';
import { useData } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { ReceiptView } from '../../ui/ReceiptView';
import { Header, Screen } from '../../ui/Screen';
import { ErrorState, Loading } from '../../ui/States';

type Props = NativeStackScreenProps<RootParams, 'Receipt'>;

export function ReceiptScreen({ route }: Props) {
  const { orderId, saleId } = route.params;
  const visitor = useSession((s) => !!s.profile?.walkin);
  const q = useData(() => loadReceipt({ orderId, saleId }, !visitor), [orderId, saleId]);
  return (
    <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
      <Header title="Receipt" />
      {q.data ? <ReceiptView receipt={q.data} /> : q.error ? <ErrorState message={q.error} onRetry={q.reload} /> : <Loading />}
    </Screen>
  );
}
