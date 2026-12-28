import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { getOrderState } from '../../api/customer';
import { autoLogout, autoLogoutHeld, holdAutoLogout } from '../../lib/autoLogout';
import { friendly } from '../../lib/errors';
import { loadReceipt } from '../../lib/receipt';
import { payLabel } from '../../lib/content';
import { money } from '../../lib/format';
import { enablePush } from '../../lib/push';
import type { Order, Receipt } from '../../types';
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

type Props = NativeStackScreenProps<RootParams, 'OrderDone'>;

/** How often this screen asks whether the payment is in, in milliseconds. */
export const receiptTiming = { ms: 4000 };

export function OrderDoneScreen({ route, navigation }: Props) {
  const { code, total, currency, storeName, payMethod, fulfilment, deliveryFee, storeId, orderId } = route.params;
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
  const [state, setState] = useState<Pick<Order, 'status' | 'payment_status'> | null>(null);
  const [kept, setKept] = useState(false);
  const [again, setAgain] = useState(0);
  const picking = useRef<(() => void) | null>(null);
  const paid = state?.payment_status === 'approved';
  const cancelled = state?.status === 'cancelled';
  const wanted: Receipt['status'] = cancelled ? 'cancelled' : paid ? 'paid' : 'pending';
  const current = receipt?.status === wanted;
  // in the shop, whatever the way of paying: no countdown until the shop confirms the money and the
  // paid receipt is on the phone. A cancelled order owes nothing.
  const waiting = walkin && !!orderId && !cancelled && !(paid && kept);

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
      void loadReceipt({ orderId })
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
  useEffect(() => () => picking.current?.(), []);
  const onSaved = useCallback((status: Receipt['status']) => {
    if (status === 'paid') setKept(true);
  }, []);
  const onPicking = (busy: boolean) => {
    picking.current?.();
    picking.current = busy ? holdAutoLogout() : null;
  };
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
              : `${storeName} has your order. Your payment by ${payLabel(payMethod)} is now waiting for the store to approve it. The store will reply in the chat, where you can pay and tell them when you have.`}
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
            {payLabel(payMethod)}, {cancelled ? 'cancelled' : paid ? 'confirmed' : 'awaiting approval'}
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

      {receipt ? <ReceiptView receipt={receipt} onBusy={onPicking} onSaved={onSaved} /> : null}
      {receiptProblem && !current ? (
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            The receipt could not be made yet: {receiptProblem}
          </Text>
          <Button title="Try the receipt again" icon="refresh-cw" variant="outline" size="sm" onPress={() => setAgain((n) => n + 1)} />
        </Notice>
      ) : null}

      {storeId ? (
        <Button title="Open the chat to pay" icon="message-circle" onPress={openChat} style={{ marginBottom: 12 }} />
      ) : null}

      {walkin ? (
        <>
          <Notice tone="info" icon="lock">
            <Text v="body" color={colors.text}>
              {leaving
                ? 'Logging you out.'
                : waiting
                  ? paid
                    ? 'Payment confirmed. Saving your receipt. You stay logged in until it is saved.'
                    : payMethod === 'cash'
                      ? `Pay ${money(total, currency)} in cash at the counter. You stay logged in until ${storeName} confirms it, then your receipt is saved.`
                      : `Pay ${money(total, currency)} by ${payLabel(payMethod)}. You stay logged in until ${storeName} confirms it, then your receipt is saved.`
                  : `${cancelled ? 'This order was cancelled.' : 'Show your receipt at the exit.'} For your safety you will be logged out in ${left} seconds, so nobody else can use your account on this phone.`}
            </Text>
          </Notice>
          <Text v="small" center color={colors.muted} style={{ marginBottom: 12 }}>
            Next time, your name and number are filled in. You only type your password.
          </Text>
          <Button title="Log out now" icon="log-out" variant="outline" onPress={logOut} loading={leaving} />
        </>
      ) : (
        <>
          <Notice tone="info" icon="bell">
            <Text v="body" color={colors.text}>
              Your order is saved under Orders. The shop replies in the chat, and your phone tells you when it does.
            </Text>
          </Notice>
          <Button
            title="View my orders"
            icon="shopping-bag"
            variant="outline"
            onPress={() => navigation.navigate('CustomerTabs', { screen: 'Orders' })}
            style={{ marginTop: 12 }}
          />
        </>
      )}
    </Screen>
  );
}
