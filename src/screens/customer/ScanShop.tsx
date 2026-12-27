import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useRef, useState } from 'react';
import { findByBarcode } from '../../api/receipts';
import { friendly } from '../../lib/errors';
import { money, num } from '../../lib/format';
import { toast } from '../../lib/toast';
import type { RootParams } from '../../nav/types';
import { cartTotal, useCart } from '../../state/cart';
import { addToCart } from '../../state/cartActions';
import { colors } from '../../theme';
import { Button } from '../../ui/Button';
import { Card, Row } from '../../ui/Layout';
import { QtyStepper } from '../../ui/Product';
import { Scanner } from '../../ui/Scanner';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'ScanShop'>;

/** Scan things off the shelf: each scan puts one in the basket and counts it. */
export function ScanShopScreen({ navigation, route }: Props) {
  const { storeId, storeName, currency } = route.params;
  const mine = useCart((s) => s.store?.id === storeId);
  const items = useCart((s) => s.items);
  const total = useCart(cartTotal);
  const setQty = useCart((s) => s.setQty);
  const remove = useCart((s) => s.remove);
  const [last, setLast] = useState<string | null>(null);
  const busy = useRef(false);

  const onCode = async (code: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const p = await findByBarcode(storeId, code);
      if (!p) setLast(`No item here has the barcode ${code}.`);
      else addToCart({ id: storeId, name: storeName, currency }, p, 1, () => setLast(`${p.name} is in your basket.`));
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      busy.current = false;
    }
  };

  const shown = mine ? items : [];
  return (
    <Screen
      footer={
        shown.length ? (
          <Button
            title={`Check out  ${money(total, currency)}`}
            icon="shopping-cart"
            onPress={() => navigation.navigate('Checkout')}
          />
        ) : undefined
      }
    >
      <Header title="Scan items" subtitle={storeName} />
      <Scanner onCode={(c) => void onCode(c)} label="Or type the barcode" />
      {last ? (
        <Text v="bodyMed" color={colors.text} style={{ marginVertical: 10 }}>
          {last}
        </Text>
      ) : null}
      {shown.length ? (
        <Text v="h3" style={{ marginBottom: 8 }}>
          Your basket: {num(shown.reduce((t, i) => t + i.qty, 0), 3)} items
        </Text>
      ) : null}
      {shown.map((i) => (
        <Card key={i.productId} style={{ marginBottom: 8 }}>
          <Row justify="space-between">
            <Text v="bodyMed" style={{ flex: 1 }} numberOfLines={2}>
              {i.name}
            </Text>
            <Text v="bold">{money(i.price * i.qty, currency)}</Text>
          </Row>
          <Row justify="space-between" style={{ marginTop: 6 }}>
            <QtyStepper value={i.qty} onChange={(n) => setQty(i.productId, n)} min={0.001} />
            <Button title="Remove" variant="ghost" size="sm" full={false} onPress={() => remove(i.productId)} />
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
