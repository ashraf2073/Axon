import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { listWalkInCustomers, resetWalkInPassword } from '../../api/owner';
import { friendly } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { toast } from '../../lib/toast';
import { useData } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import type { WalkInCustomer, WalkInReset } from '../../types';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { Card, Row } from '../../ui/Layout';
import { Header, Screen } from '../../ui/Screen';
import { Sheet } from '../../ui/Sheet';
import { EmptyState, ErrorState, Loading } from '../../ui/States';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'WalkInCustomers'>;

/**
 * Customers who joined at the counter and ordered here lately. If one forgot their password the shop
 * can give a temporary one, in person. The customer types it and is made to choose a new password
 * straight away, so the shop never learns the real one.
 */
export function WalkInCustomersScreen({ navigation, route }: Props) {
  const { storeId, storeName } = route.params;
  const fmt = useSession((s) => s.profile?.date_format) ?? 'DD/MM/YYYY';
  const q = useData(() => listWalkInCustomers(storeId), [storeId]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [given, setGiven] = useState<WalkInReset | null>(null);

  const reset = (c: WalkInCustomer) => {
    Alert.alert(
      `Give ${c.name} a temporary password?`,
      'Do this only with the customer standing in front of you, and only if they forgot their password. You will see a temporary password once. Read it to them. It works for 24 hours, and they choose their own password when they sign in.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Give temporary password',
          onPress: async () => {
            setBusyId(c.id);
            try {
              setGiven(await resetWalkInPassword(storeId, c.id));
              q.reload();
            } catch (e) {
              toast.error(friendly(e));
            } finally {
              setBusyId(null);
            }
          },
        },
      ],
    );
  };

  return (
    <Screen>
      <Header title="In-shop customers" subtitle={storeName} onBack={() => navigation.goBack()} />
      <Notice tone="info">
        <Text v="body" color={colors.text}>
          These people joined at your counter and ordered from you in the last 90 days. Their phone number is their account.
        </Text>
      </Notice>

      {q.loading && !q.data ? <Loading /> : null}
      {q.error && !q.data ? <ErrorState message={q.error} onRetry={q.reload} /> : null}
      {q.data && q.data.length === 0 ? (
        <EmptyState icon="users" title="No in-shop customers yet" body="People who join at your counter and order from you will show here." />
      ) : null}

      {q.data?.map((c) => (
        <Card key={c.id} style={{ marginBottom: 10 }}>
          <Row justify="space-between">
            <Text v="h3" style={{ flex: 1 }} numberOfLines={1}>
              {c.name}
            </Text>
            {c.customer_code ? <Text v="small">{c.customer_code}</Text> : null}
          </Row>
          <Text v="small" style={{ marginTop: 2 }}>
            {c.phone}. Last order {formatDate(c.last_order_at, fmt)}.
          </Text>
          {c.waiting ? (
            <Text v="small" color={colors.amber} style={{ marginTop: 4 }}>
              A temporary password was given and has not been used yet.
            </Text>
          ) : null}
          <View style={{ height: 8 }} />
          <Button
            title="Forgot their password"
            icon="key"
            variant="outline"
            size="sm"
            loading={busyId === c.id}
            onPress={() => reset(c)}
          />
        </Card>
      ))}

      <Sheet visible={!!given} onClose={() => setGiven(null)} title="Temporary password">
        {given ? (
          <>
            <Text v="body">
              Read this to {given.name} now. It shows only once, works for 24 hours, and they will choose their own password when they sign in.
            </Text>
            <View style={{ alignItems: 'center', marginVertical: 18 }}>
              <Text v="h1" selectable accessibilityLabel={`Temporary password ${given.pin}`}>
                {given.pin}
              </Text>
              {given.customer_code ? (
                <Text v="small" style={{ marginTop: 6 }}>
                  Customer ID {given.customer_code}
                </Text>
              ) : null}
            </View>
            <Button title="Done" onPress={() => setGiven(null)} />
          </>
        ) : null}
      </Sheet>
    </Screen>
  );
}
