import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { getOrderState, type OrderState } from '../../api/customer';
import { emailReceipt } from '../../api/orders';
import { autoLogout, autoLogoutHeld, holdAutoLogout } from '../../lib/autoLogout';
import { friendly } from '../../lib/errors';
import { loadReceipt } from '../../lib/receipt';
import { onArrival, payLabel, payText } from '../../lib/content';
import { money } from '../../lib/format';
import { enablePush } from '../../lib/push';
import type { Receipt } from '../../types';
import type { RootParams } from '../../nav/types';
import { useSession } from '../../state/session';
import { useVisit } from '../../state/visit';
import { colors, tint } from '../../theme';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { RateForm } from '../../ui/RateForm';
import { Icon } from '../../ui/Icon';
import { Card, Row } from '../../ui/Layout';
import { ReceiptView } from '../../ui/ReceiptView';
import { Screen } from '../../ui/Screen';
import { Text } from '../../ui/Text';
import { PayCode } from './OrderExtras';

type Props = NativeStackScreenProps<RootParams, 'OrderDone'>;

/** How often this screen asks whether the payment is in, in milliseconds. */
export const receiptTiming = { ms: 4000 };

export function OrderDoneScreen({ route, navigation }: Props) {
  const { code, total, currency, storeName, payMethod, fulfilment, deliveryFee, storeId, orderId, paymentInfo, payRef } = route.params;
  const payer = useSession((s) => s.profile?.full_name ?? '');
  const later = onArrival(payMethod, fulfilment);
  const signOut = useSession((s) => s.signOut);
  // someone who joined in the shop is on a shared phone: they are logged out after ordering
  const walkin = useSession((s) => !!s.profile?.walkin);
  const [left, setLeft] = useState(autoLogout.seconds);
  const [tick, setTick] = useState(0);
  const [leaving, setLeaving] = useState(false);
  // a person in the shop is asked for stars right away, because they are logged out in a moment
  const [rated, setRated] = useState<'no' | 'sent' | 'skipped'>('no');
  const release = useRef<(() => void) | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [receiptProblem, setReceiptProblem] = useState<string | null>(null);
  const [state, setState] = useState<OrderState | null>(null);
  // whether the receipt email has been asked for, and whether it has left
  const [mail, setMail] = useState<'no' | 'sent' | 'later'>('no');
  const [again, setAgain] = useState(0);
  const email = useVisit((s) => s.email);
  const paid = state?.payment_status === 'approved';
  const cancelled = state?.status === 'cancelled';
  const wanted: Receipt['status'] = cancelled ? 'cancelled' : paid ? 'paid' : 'pending';
  const current = receipt?.status === wanted;
  // in the shop, whatever the way of paying: no countdown until the shop confirms the money and the
  // receipt has been asked for. A cancelled order owes nothing.
  const waiting = walkin && !!orderId && !cancelled && !(paid && mail !== 'no');

  useEffect(() => {
    if (!orderId || paid || cancelled) return;
    let on = true;
    const ask = () =>
      void getOrderState(orderId)
        .then((o) => on && setState(o))
        .catch(() => undefined);
    ask();
    const t = setInterval(ask, receiptTiming.ms);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [orderId, paid, cancelled]);

  useEffect(() => {
    if (!orderId || current) return;
    let on = true;
    const load = () =>
      void loadReceipt({ orderId }, !walkin)
        .then((r) => {
          if (!on) return;
          setReceipt(r);
          setReceiptProblem(null);
        })
        .catch((e) => on && setReceiptProblem(friendly(e)));
    load();
    const t = setInterval(load, receiptTiming.ms);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [orderId, current, wanted, again]);

  useEffect(() => {
    if (walkin && !waiting) useVisit.getState().settle();
  }, [walkin, waiting]);
  useEffect(() => {
    if (!orderId || !paid) return;
    let on = true;
    void emailReceipt(orderId).then((sent) => on && setMail(sent ? 'sent' : 'later'));
    return () => {
      on = false;
    };
  }, [orderId, paid]);
  const holdWhileRating = () => {
    if (!release.current) release.current = holdAutoLogout();
  };
  const letGo = () => {
    release.current?.();
    release.current = null;
  };
  useEffect(() => letGo, []);

  // on a shared phone the back button must not slip past this screen and its log-out
  useFocusEffect(
    useCallback(() => {
      if (!walkin) return;
      const back = BackHandler.addEventListener('hardwareBackPress', () => true);
      return () => back.remove();
    }, [walkin]),
  );

  const logOut = useCallback(() => {
    setLeaving(true);
    // this phone only: the customer's other devices stay signed in
    void signOut('local');
  }, [signOut]);

  useEffect(() => {
    if (!walkin || waiting) return;
    if (left <= 0) {
      logOut();
      return;
    }
    // the countdown waits while the person is in the chat with the shop
    const t = setTimeout(() => (autoLogoutHeld() ? setTick((n) => n + 1) : setLeft((n) => n - 1)), 1000);
    return () => clearTimeout(t);
  }, [walkin, waiting, left, tick, logOut]);

  // an online customer is asked, once, to allow notifications so the shop's replies reach them
  useEffect(() => {
    if (!walkin) void enablePush();
  }, [walkin]);

  const openChat = () => navigation.navigate('Chat', { storeId, orderCode: code, title: storeName });
  const mailLine =
    mail === 'later'
      ? `Your receipt will be emailed${email ? ` to ${email}` : ''} shortly.`
      : `Your receipt has been emailed${email ? ` to ${email}` : ''}.`;

  return (
    <Screen>
      <View style={{ alignItems: 'center', marginTop: 36, marginBottom: 20 }}>
        <View
          style={{
            width: 84,
            height: 84,
            borderRadius: 42,
            backgroundColor: tint(colors.green, 0.14),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="check" size={42} color={colors.green} />
        </View>
        <Text v="h1" center style={{ marginTop: 18 }}>
          Submitted
        </Text>
        <Text v="body" center style={{ marginTop: 6, maxWidth: 320 }}>
          {cancelled
            ? `${storeName} cancelled this order. Nothing is owed for it.`
            : paid
              ? `${storeName} confirmed your payment by ${payLabel(payMethod)}. Your receipt is below.`
              : later
                ? `${storeName} has your order. You pay when it arrives.`
                : `${storeName} has your order. Your payment by ${payLabel(payMethod)} is now waiting for the store to approve it.`}
        </Text>
      </View>

      <Card style={{ marginBottom: 14 }}>
        <Row justify="space-between" style={{ marginBottom: 8 }}>
          <Text v="body">Order number</Text>
          <Text v="h3" color={colors.pinkLight}>
            {code}
          </Text>
        </Row>
        <Row justify="space-between" style={{ marginBottom: 8 }}>
          <Text v="body">Store</Text>
          <Text v="bodyMed">{storeName}</Text>
        </Row>
        <Row justify="space-between" style={{ marginBottom: 8 }}>
          <Text v="body">Payment</Text>
          <Text v="bodyMed">
            {payText(payMethod, fulfilment)}, {cancelled ? 'cancelled' : paid ? 'confirmed' : later ? 'not paid yet' : 'awaiting approval'}
          </Text>
        </Row>
        <Row justify="space-between" style={{ marginBottom: 8 }}>
          <Text v="body">{fulfilment === 'delivery' ? 'Delivery' : 'Collection'}</Text>
          <Text v="bodyMed">
            {fulfilment === 'delivery' ? (deliveryFee && deliveryFee > 0 ? `Delivery fee ${money(deliveryFee, currency)}` : 'To your address') : 'From the shop'}
          </Text>
        </Row>
        <Row justify="space-between">
          <Text v="body">{paid ? 'Total paid' : 'Total to pay'}</Text>
          <Text v="numSm" color={colors.pinkLight}>
            {money(total, currency)}
          </Text>
        </Row>
      </Card>

      {walkin && orderId && rated === 'no' ? (
        <Card style={{ marginBottom: 14 }}>
          <Text v="h3" center style={{ marginBottom: 10 }}>
            How was {storeName} today?
          </Text>
          <RateForm
            orderId={orderId}
            storeName={storeName}
            onTouch={holdWhileRating}
            onDone={(result) => {
              letGo();
              setRated(result);
            }}
          />
        </Card>
      ) : null}
      {walkin && rated === 'sent' ? (
        <Text v="small" center color={colors.green} style={{ marginBottom: 12 }}>
          Thank you. Your rating is saved.
        </Text>
      ) : null}

      {orderId && !paid && !cancelled && payMethod !== 'cash' ? (
        <PayCode orderId={orderId} total={total} payer={payer} payInfo={paymentInfo} sent={state ? state.pay_ref : payRef} note={state?.pay_note} />
      ) : null}
      {paid ? (
        <Notice tone="good" icon="mail">
          <Text v="body" color={colors.text}>
            {mail === 'no' ? 'Sending your receipt to your email.' : mailLine} Check your spam folder too. You need the receipt to check
            out.
          </Text>
        </Notice>
      ) : null}

      {receipt ? <ReceiptView receipt={receipt} /> : null}
      {receiptProblem && !current ? (
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            The receipt could not be made yet: {receiptProblem}
          </Text>
          <Button title="Try the receipt again" icon="refresh-cw" variant="outline" size="sm" onPress={() => setAgain((n) => n + 1)} />
        </Notice>
      ) : null}

      {storeId && !walkin ? (
        <Button title="Message the shop" icon="message-circle" variant="outline" onPress={openChat} style={{ marginBottom: 12 }} />
      ) : null}

      {walkin ? (
        <>
          <Notice tone="info" icon="lock">
            <Text v="body" color={colors.text}>
              {leaving
                ? 'Logging you out.'
                : waiting
                  ? paid
                    ? 'Payment confirmed. Sending your receipt.'
                    : payMethod === 'cash'
                      ? `Pay ${money(total, currency)} in cash at the counter. Stay on this screen until ${storeName} confirms it. Your receipt is then emailed to ${email || 'you'}.`
                      : `Pay ${money(total, currency)} by ${payLabel(payMethod)}. Stay on this screen until ${storeName} confirms it. Your receipt is then emailed to ${email || 'you'}.`
                  : `${cancelled ? 'This order was cancelled.' : 'Show the receipt from your email at the exit.'} You will be logged out in ${left} seconds, and your details are erased from this phone.`}
            </Text>
          </Notice>
          <Text v="small" center color={colors.muted} style={{ marginBottom: 12 }}>
            Before you leave: your receipt is in your email. Look in Spam or Junk if you cannot see it.
          </Text>
          <Button title="Log out now" icon="log-out" variant="outline" onPress={logOut} loading={leaving} />
        </>
      ) : (
        <>
          <Notice tone="info" icon="bell">
            <Text v="body" color={colors.text}>
              Follow your order under Orders: every step the shop takes shows there. Your receipt is emailed once the payment is
              confirmed, so check your spam folder too. You need it to check out.
            </Text>
          </Notice>
          <Button
            title="View my orders"
            icon="shopping-bag"
            variant="outline"
            onPress={() => navigation.popTo('CustomerTabs', { screen: 'Orders' })}
            style={{ marginTop: 12 }}
          />
        </>
      )}
    </Screen>
  );
}
