import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { advanceOrder, decideReturn, emailReceipt, nudgeOrder, refundReturn, rejectPayment } from '../../api/orders';
import { friendly } from '../../lib/errors';
import { money, num } from '../../lib/format';
import { toast } from '../../lib/toast';
import { nextStage, openReturn } from '../../lib/trail';
import { colors, tint } from '../../theme';
import type { Order } from '../../types';
import { Button } from '../../ui/Button';
import { SwitchRow } from '../../ui/Fields';
import { Input } from '../../ui/Input';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';

/** The shop's side of the trail: the next step, the payment code to check, and returns. */
export function OwnerOrderSteps({ o, onChanged }: { o: Order; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState('');
  const [answer, setAnswer] = useState('');
  const [restock, setRestock] = useState(true);
  const [refusing, setRefusing] = useState(false);
  const [why, setWhy] = useState('');
  const short = o.pay_amount == null ? 0 : Math.round((Number(o.total) - Number(o.pay_amount)) * 100) / 100;
  const next = o.in_shop ? null : nextStage(o);
  const ret = openReturn(o);
  const unpaid = o.payment_status === 'awaiting';

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      void nudgeOrder(o.id);
      toast.success(done);
      onChanged();
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  const advance = async (deliveryCode?: string) => {
    if (!next) return;
    setBusy(true);
    try {
      const out = await advanceOrder(o.id, next.stage, deliveryCode);
      if (out.status === 'bad_code') {
        toast.error('That delivery code is not right. Ask the customer to read it again.');
        return;
      }
      if (out.status === 'locked') {
        toast.error('Too many wrong codes. Mark it delivered without the code if you are sure.');
        return;
      }
      setAsking(false);
      if (next.stage === 'done') void emailReceipt(o.id);
      void nudgeOrder(o.id);
      toast.success(`Order ${o.code}: ${next.stage === 'done' ? 'finished' : 'updated'}. The customer can see it.`);
      onChanged();
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  /** Sending out or finishing an unpaid order is allowed (pay on delivery), but never by accident. */
  const press = () => {
    if (!next) return;
    const go = () => (next.stage === 'done' && o.fulfilment === 'delivery' ? setAsking(true) : void advance());
    if (unpaid && next.stage !== 'preparing') {
      Alert.alert(
        next.stage === 'done' ? 'Have you been paid?' : 'This order is not paid yet',
        next.stage === 'done'
          ? `Finishing it records ${money(o.total, o.currency)} as paid.`
          : 'Carry on only if you agreed the customer pays on delivery or pickup.',
        [
          { text: 'Not yet', style: 'cancel' },
          { text: next.stage === 'done' ? 'Yes, paid' : 'Carry on', onPress: go },
        ],
      );
      return;
    }
    go();
  };

  return (
    <View>
      {o.pay_ref && unpaid && o.status !== 'cancelled' ? (
        <View style={{ marginTop: 10, padding: 10, borderRadius: 8, backgroundColor: tint(colors.amber, 0.1) }}>
          <Text v="bodyMed">Customer says they paid</Text>
          <Text v="small" selectable>
            Code: {o.pay_ref}
          </Text>
          {o.pay_amount != null ? <Text v="small">Amount: {money(o.pay_amount, o.currency)}</Text> : null}
          {o.pay_name ? <Text v="small">Name: {o.pay_name}</Text> : null}
          {short !== 0 ? (
            <Text v="small" color={colors.red}>
              {short > 0 ? `That is ${money(short, o.currency)} less than the total.` : `That is ${money(-short, o.currency)} more than the total.`}
            </Text>
          ) : null}
          <Text v="tiny" style={{ marginTop: 4, marginBottom: 6 }}>
            Find this code in your own M-Pesa messages or statement before approving. A forwarded or edited message can be fake.
          </Text>
          {refusing ? (
            <>
              <Input label="What is wrong? The customer sees this" value={why} onChangeText={setWhy} maxLength={300} containerStyle={{ marginBottom: 6 }} />
              <Button title="Tell the customer" size="sm" variant="danger" loading={busy} disabled={why.trim().length < 5} onPress={() => void run(() => rejectPayment(o.id, why.trim()), 'The customer was told.').then(() => setRefusing(false))} />
            </>
          ) : (
            <Button title="Payment not found" size="sm" variant="outline" onPress={() => { setWhy('We could not find this code in our account.'); setRefusing(true); }} />
          )}
        </View>
      ) : null}

      {next ? (
        <View style={{ marginTop: 10 }}>
          <Button title={next.label} size="sm" variant="blue" icon="arrow-right" onPress={press} loading={busy} />
        </View>
      ) : null}

      {ret ? (
        <View style={{ marginTop: 12, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.amber, gap: 6 }}>
          <Text v="bodyMed" color={colors.amber}>
            {ret.status === 'requested' ? 'Return requested' : 'Return approved, waiting for the items'}
          </Text>
          <Text v="small">
            {ret.items.map((i) => `${num(i.qty, 3)} ${i.name}`).join(', ')} ({money(ret.amount, o.currency)})
          </Text>
          <Text v="small">Reason: {ret.reason}</Text>
          {ret.status === 'requested' ? (
            <>
              <Input label="Your answer (needed to decline)" value={answer} onChangeText={setAnswer} containerStyle={{ marginBottom: 4 }} />
              <Button title="Approve return" size="sm" variant="success" loading={busy} onPress={() => void run(() => decideReturn(ret.id, true, answer), 'Return approved.')} />
              <Button title="Decline return" size="sm" variant="danger" disabled={busy || answer.trim().length < 5} onPress={() => void run(() => decideReturn(ret.id, false, answer), 'Return declined.')} />
            </>
          ) : (
            <>
              <SwitchRow label="Put the items back in stock" value={restock} onChange={setRestock} />
              <Text v="tiny">Press only after the items are back and you have returned the money. AXON records the refund; it does not send money.</Text>
              <Button title="Items back and money refunded" size="sm" variant="blue" loading={busy} onPress={() => void run(() => refundReturn(ret.id, restock), 'Refund recorded.')} />
            </>
          )}
        </View>
      ) : null}

      {asking ? (
        <Sheet visible onClose={() => setAsking(false)} title="Delivery code">
          <Text v="small" style={{ marginBottom: 8 }}>
            Ask the customer for the 6 digit code shown on their order. It proves they received it.
          </Text>
          <Input label="Code from the customer" value={code} onChangeText={setCode} keyboardType="number-pad" />
          <Button title="Confirm delivery" loading={busy} disabled={code.replace(/\D/g, '').length !== 6} onPress={() => void advance(code)} />
          <View style={{ height: 8 }} />
          <Button title="No code, mark delivered anyway" variant="ghost" size="sm" onPress={() => void advance()} />
          <Text v="tiny">The customer will see it was marked without their code.</Text>
        </Sheet>
      ) : null}
    </View>
  );
}
