import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { View } from 'react-native';
import { hasGatePin, passReceipt, setGatePin, verifyReceipt } from '../../api/receipts';
import { receiptCodeFrom, spacedCode } from '../../lib/codes';
import { friendly } from '../../lib/errors';
import { formatDateTime, money, num } from '../../lib/format';
import { toast } from '../../lib/toast';
import { useData } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { useActiveStore, useSession } from '../../state/session';
import { colors } from '../../theme';
import type { PassResult, ReceiptCheck } from '../../types';
import { Button } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { Card, Row } from '../../ui/Layout';
import { Scanner } from '../../ui/Scanner';
import { Header, Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'VerifyReceipt'>;

const PASS_WORDS: Record<PassResult['status'], string> = {
  passed: 'Passed. This receipt is now marked as used.',
  already: 'STOP. This receipt was already used.',
  unpaid: 'STOP. This is not paid yet.',
  cancelled: 'STOP. This order was cancelled.',
  bad_pin: 'Wrong gate PIN.',
  locked: 'Too many wrong PINs. Wait 15 minutes.',
  no_pin: 'This business has not set a gate PIN. The owner can mark it used from their own login.',
  not_found: 'This receipt no longer exists.',
};

/** What security at the door sees: is the receipt real, is it paid, and has it been used already. */
export function VerifyReceiptScreen(_: Props) {
  const owner = useSession((s) => s.profile?.role === 'owner');
  const [code, setCode] = useState<string | null>(null);
  const [result, setResult] = useState<ReceiptCheck | null>(null);
  const [outcome, setOutcome] = useState<PassResult | null>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  const check = async (raw: string) => {
    const c = receiptCodeFrom(raw);
    setOutcome(null);
    if (!c) {
      setCode(null);
      setResult({ found: false });
      return;
    }
    setBusy(true);
    try {
      setResult(await verifyReceipt(c));
      setCode(c);
    } catch (e) {
      setResult(null);
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const pass = async () => {
    if (!code) return;
    setBusy(true);
    try {
      setOutcome(await passReceipt(code, pin || undefined));
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const r = result?.found ? result.receipt : null;
  const used = r?.passed_at ?? null;
  const verdict = !result
    ? null
    : !r
      ? { text: 'NOT A REAL AXON RECEIPT', color: colors.red }
      : r.status === 'cancelled'
        ? { text: 'CANCELLED ORDER', color: colors.red }
        : r.status === 'pending'
          ? { text: 'GENUINE, BUT NOT PAID', color: colors.amber }
          : used
            ? { text: 'ALREADY USED', color: colors.red }
            : { text: 'GENUINE AND PAID', color: colors.green };

  return (
    <Screen>
      <Header title="Check a receipt" subtitle="Scan the QR code or barcode" />
      {result ? (
        <>
          <Card accent={verdict!.color} style={{ marginBottom: 12 }}>
            <Text v="h2" color={verdict!.color}>
              {verdict!.text}
            </Text>
            {r ? (
              <View style={{ marginTop: 8, gap: 4 }}>
                <Text v="h3">{r.store_name}</Text>
                <Text v="small">
                  {r.reference}, {formatDateTime(r.issued_at)}
                  {r.customer_name ? `, ${r.customer_name}` : ''}
                </Text>
                {used ? <Text v="small">Used {formatDateTime(used)}</Text> : null}
                {r.items.map((i, n) => (
                  <Row key={n} justify="space-between">
                    <Text v="body" style={{ flex: 1 }}>
                      {num(i.qty, 3)} {i.unit} {i.name}
                    </Text>
                  </Row>
                ))}
                <Text v="num" color={colors.pinkLight}>
                  {money(r.total, r.currency)}
                </Text>
                <Text v="tiny">{spacedCode(r.code)}</Text>
              </View>
            ) : null}
          </Card>
          {outcome ? (
            <Card accent={outcome.status === 'passed' ? colors.green : colors.red} style={{ marginBottom: 12 }}>
              <Text v="h3">{PASS_WORDS[outcome.status]}</Text>
              {outcome.passed_at && outcome.status === 'already' ? <Text v="small">Used {formatDateTime(outcome.passed_at)}</Text> : null}
            </Card>
          ) : null}
          {r && r.status === 'paid' && !used && outcome?.status !== 'passed' ? (
            <View style={{ marginBottom: 12 }}>
              {result.found && !result.can_pass ? (
                <Input label="Gate PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" secure />
              ) : null}
              {/* an empty PIN would count as a wrong try and lock the gate */}
              <Button
                title="Let them pass"
                icon="check"
                onPress={() => void pass()}
                loading={busy}
                disabled={result.found && !result.can_pass && !/^\d{4,8}$/.test(pin)}
              />
            </View>
          ) : null}
          <Button
            title="Check another"
            variant="outline"
            icon="maximize"
            onPress={() => {
              setResult(null);
              setOutcome(null);
              setCode(null);
            }}
          />
        </>
      ) : (
        <Scanner onCode={(c) => void check(c)} label="Or type the authentication ID" />
      )}
      {owner ? <GatePin /> : null}
    </Screen>
  );
}

/** The owner's PIN for the person at the door, who then needs no login. */
function GatePin() {
  const store = useActiveStore();
  const q = useData(() => hasGatePin(store!.id), [store?.id], !!store);
  const [pin, setPin] = useState('');
  if (!store) return null;
  const save = async (value: string) => {
    try {
      await setGatePin(store.id, value);
      setPin('');
      q.reload();
      toast.success(value ? 'Gate PIN saved.' : 'Gate PIN removed.');
    } catch (e) {
      toast.error(friendly(e));
    }
  };
  return (
    <Card style={{ marginTop: 16, gap: 8 }}>
      <Text v="h3">Gate PIN for your security</Text>
      <Text v="small">
        Your security opens AXON, taps Security check on the first screen, scans, and enters this PIN to let a customer out. They need no
        login. {q.data ? 'A PIN is set.' : 'No PIN is set yet.'}
      </Text>
      <Input label="New PIN (4 to 8 digits)" value={pin} onChangeText={setPin} keyboardType="number-pad" secure containerStyle={{ marginBottom: 0 }} />
      <Button title="Save PIN" size="sm" disabled={!/^\d{4,8}$/.test(pin)} onPress={() => void save(pin)} />
      {q.data ? <Button title="Remove PIN" size="sm" variant="ghost" onPress={() => void save('')} /> : null}
    </Card>
  );
}
