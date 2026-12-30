import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { nudgeOrder, requestReturn, sendPaymentRef } from '../../api/orders';
import { friendly } from '../../lib/errors';
import { formatDateTime, money, num } from '../../lib/format';
import { claimAmount, claimCode, claimProblem, type Claim } from '../../lib/mpesa';
import { toast } from '../../lib/toast';
import { deliveryCodeOf, openReturn, returnable, returnDeadline } from '../../lib/trail';
import { colors, tint } from '../../theme';
import type { DateFormat, Order } from '../../types';
import { Button } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { PaymentFields } from '../../ui/PaymentFields';
import { Row } from '../../ui/Layout';
import { Sheet } from '../../ui/Sheet';
import { Text } from '../../ui/Text';

const RETURN_WORDS = {
  requested: 'Return requested. Waiting for the shop.',
  approved: 'Return approved. Take or send the items back to the shop.',
  rejected: 'The shop declined the return.',
  refunded: 'Returned and refunded.',
} as const;

const box = (tone: string) => ({ marginTop: 10, padding: 10, borderRadius: 8, backgroundColor: tint(tone, 0.08) });

/** How to pay, and the boxes for the code, amount and name from the payment. */
export function PayCode({
  orderId, total, payer, payInfo, sent, note, onSent,
}: {
  orderId: string;
  total: number;
  payer: string;
  payInfo?: string;
  sent?: string;
  /** why the shop could not confirm the last one */
  note?: string;
  onSent?: () => void;
}) {
  const [claim, setClaim] = useState<Claim>({ code: '', amount: String(total), name: payer });
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState('');
  const shown = sent || mine;
  const refused = !mine && note ? note : '';
  // the shop answered: what was sent before no longer stands
  useEffect(() => {
    if (note) setMine('');
  }, [note]);

  const pay = async () => {
    const wrong = claimProblem(claim);
    if (wrong) return toast.error(wrong);
    setBusy(true);
    try {
      const out = await sendPaymentRef(orderId, claimCode(claim), claimAmount(claim), claim.name.trim());
      if (out.status === 'used') {
        toast.error('That transaction code was already used on another order. Check your message and try again.');
        return;
      }
      void nudgeOrder(orderId);
      toast.success('Sent. The shop will check it against their account.');
      setMine(claimCode(claim));
      setClaim({ ...claim, code: '' });
      onSent?.();
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={box(colors.amber)}>
      {payInfo ? <Text v="bodyMed">How to pay: {payInfo}</Text> : null}
      {refused ? (
        <Text v="bodyMed" color={colors.red}>
          The shop could not confirm your payment: {refused}
        </Text>
      ) : null}
      {shown && !refused ? <Text v="small">You sent code {shown}. Waiting for the shop to confirm.</Text> : null}
      <Text v="small" style={{ marginTop: 6, marginBottom: 6 }}>
        {shown && !refused ? 'Wrong code? Send it again.' : 'After paying, send the details.'}
      </Text>
      <PaymentFields value={claim} onChange={setClaim} />
      <Button title="I have paid" size="sm" variant="blue" onPress={() => void pay()} loading={busy} />
    </View>
  );
}

/** What the buyer needs to do, or know, about an order: how to pay, the delivery code, and returns. */
export function OrderExtras({ o, fmt, onChanged }: { o: Order; fmt: DateFormat; onChanged: () => void }) {
  const [returning, setReturning] = useState(false);
  const code = deliveryCodeOf(o);
  const open = o.status === 'placed' || o.status === 'processing';
  // paying on arrival: the boxes appear once the goods are on their way
  const toPay = open && o.payment_status === 'awaiting' && (o.pay_method !== 'cash' || (o.fulfilment === 'delivery' && o.stage === 'out'));
  const deadline = returnDeadline(o);
  const canReturn = !!deadline && deadline.getTime() > Date.now() && !openReturn(o) && returnable(o).length > 0;

  return (
    <View>
      {toPay ? (
        <PayCode orderId={o.id} total={o.total} payer={o.customer_name} payInfo={o.store?.payment_info} sent={o.pay_ref} note={o.pay_note} onSent={onChanged} />
      ) : null}

      {code && open ? (
        <View style={box(colors.blueLight)}>
          <Text v="small">Delivery code</Text>
          <Text v="num" accessibilityLabel={`Delivery code ${code}`}>
            {code}
          </Text>
          <Text v="tiny">Give it to the person delivering only when your items are in your hands.</Text>
        </View>
      ) : null}

      {(o.returns ?? []).map((r) => (
        <View key={r.id} style={box(r.status === 'rejected' ? colors.red : colors.green)}>
          <Text v="bodyMed">{RETURN_WORDS[r.status]}</Text>
          <Text v="tiny">
            {r.items.map((i) => `${num(i.qty, 3)} ${i.name}`).join(', ')} ({money(r.amount, o.currency)})
          </Text>
          {r.answer ? <Text v="small">Shop: {r.answer}</Text> : null}
        </View>
      ))}

      {canReturn ? (
        <View style={{ marginTop: 10 }}>
          <Button title="Return items" icon="rotate-ccw" variant="outline" size="sm" onPress={() => setReturning(true)} />
          <Text v="tiny" style={{ marginTop: 4 }}>
            Open until {formatDateTime(deadline!.toISOString(), fmt)}
            {o.store?.return_note ? `. ${o.store.return_note}` : ''}
          </Text>
        </View>
      ) : null}

      {returning ? <ReturnSheet o={o} onClose={() => setReturning(false)} onSent={onChanged} /> : null}
    </View>
  );
}

function ReturnSheet({ o, onClose, onSent }: { o: Order; onClose: () => void; onSent: () => void }) {
  const items = returnable(o);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = items.filter((i) => (qty[i.itemId] ?? 0) > 0);

  const send = async () => {
    setBusy(true);
    try {
      await requestReturn(o.id, chosen.map((i) => ({ itemId: i.itemId, qty: qty[i.itemId] })), reason);
      void nudgeOrder(o.id);
      toast.success('Return requested. The shop will answer here.');
      onSent();
      onClose();
    } catch (e) {
      toast.error(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible onClose={onClose} title={`Return from ${o.code}`}>
      {items.map((i) => {
        const n = qty[i.itemId] ?? 0;
        return (
          <Row key={i.itemId} gap={8} style={{ marginBottom: 8 }}>
            <View style={{ flex: 1 }}>
              <Text v="bodyMed">{i.name}</Text>
              <Text v="tiny">
                Up to {num(i.max, 3)} at {money(i.price, o.currency)}
              </Text>
            </View>
            <Button title="-" size="sm" variant="ghost" label={`One less ${i.name}`} onPress={() => setQty({ ...qty, [i.itemId]: Math.max(0, n - 1) })} />
            <Text v="bold">{num(n, 3)}</Text>
            <Button title="+" size="sm" variant="ghost" label={`One more ${i.name}`} onPress={() => setQty({ ...qty, [i.itemId]: Math.min(i.max, n + 1) })} />
          </Row>
        );
      })}
      <Input label="Why are you returning it?" value={reason} onChangeText={setReason} multiline />
      <Text v="tiny" style={{ marginBottom: 8 }}>
        The delivery fee is not included in the refund.
      </Text>
      <Button title="Ask to return" onPress={() => void send()} loading={busy} disabled={!chosen.length || reason.trim().length < 5} />
    </Sheet>
  );
}
