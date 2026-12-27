import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { addStock } from '../../api/receipts';
import { isBarcode } from '../../lib/codes';
import { friendly } from '../../lib/errors';
import { num } from '../../lib/format';
import { listProducts } from '../../lib/ownerData';
import { toast } from '../../lib/toast';
import { useData, useRefetchOnFocus } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { useBiz } from '../../state/biz';
import { useActiveStore } from '../../state/session';
import { colors } from '../../theme';
import { Button } from '../../ui/Button';
import { Card, Row } from '../../ui/Layout';
import { QtyStepper } from '../../ui/Product';
import { Scanner } from '../../ui/Scanner';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'ScanStock'>;

/** Scan a delivery: known items are counted, unknown barcodes can be made into new items. */
export function ScanStockScreen({ navigation }: Props) {
  const store = useActiveStore();
  const version = useBiz((s) => s.version);
  const bump = useBiz((s) => s.bump);
  const q = useData(() => listProducts(store!.id), [store?.id, version], !!store);
  useRefetchOnFocus(q.reload);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [unknown, setUnknown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!store) return null;

  const items = q.data ?? [];
  const onCode = (code: string) => {
    if (!q.data) return toast.error('Still loading your items. Scan again in a moment.');
    const p = items.find((x) => x.barcode === code);
    if (!p) return setUnknown(code);
    setUnknown(null);
    if (!p.track_stock) return toast.error(`${p.name} does not keep count of stock.`);
    setCounts((c) => ({ ...c, [p.id]: (c[p.id] ?? 0) + 1 }));
  };

  const scanned = items.filter((p) => counts[p.id] > 0);
  const save = async () => {
    setBusy(true);
    try {
      await addStock(store.id, scanned.map((p) => ({ productId: p.id, qty: counts[p.id] })));
      setCounts({});
      bump();
      toast.success('Stock added.');
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen footer={scanned.length ? <Button title="Add to stock" icon="check" onPress={() => void save()} loading={busy} /> : undefined}>
      <Header title="Scan stock" subtitle={store.name} />
      <Scanner onCode={onCode} label="Or type the barcode" />
      {unknown ? (
        <Card style={{ marginTop: 10, gap: 8 }} accent={colors.amber}>
          <Text v="body" color={colors.text}>
            No item has the barcode {unknown} yet.
          </Text>
          {isBarcode(unknown) ? (
            <Button
              title="Add it as a new item"
              icon="plus"
              size="sm"
              onPress={() => {
                setUnknown(null);
                navigation.navigate('ProductForm', { barcode: unknown });
              }}
            />
          ) : null}
        </Card>
      ) : null}
      {scanned.map((p) => (
        <Card key={p.id} style={{ marginTop: 8 }}>
          <Row justify="space-between">
            <Text v="bodyMed" style={{ flex: 1 }}>
              {p.name}
            </Text>
            <Text v="small">
              {num(p.stock, 3)} now, {num(p.stock + counts[p.id], 3)} after
            </Text>
          </Row>
          <Row justify="space-between" style={{ marginTop: 6 }}>
            <QtyStepper value={counts[p.id]} onChange={(n) => setCounts((c) => ({ ...c, [p.id]: n }))} min={0.001} />
            <Button title="Remove" variant="ghost" size="sm" full={false} onPress={() => setCounts(({ [p.id]: _gone, ...rest }) => rest)} />
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
