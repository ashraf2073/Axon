import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { autoLogout, autoLogoutHeld, holdAutoLogout, setCashWaiting } from '../../lib/autoLogout';
import { loadReceipt } from '../../lib/receipt';
import { payLabel } from '../../lib/content';
import { money } from '../../lib/format';
import { enablePush } from '../../lib/push';
import type { Receipt } from '../../types';
import type { RootParams } from '../../nav/types';
import { useSession } from '../../state/session';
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

/** How often the waiting screen asks whether the payment is in, in milliseconds. */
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
  const picking = useRef<(() => void) | null>(null);
  // cash in the shop: no countdown until the shop has the money and the receipt says so
  const waitingCash = walkin && payMethod === 'cash' && !!orderId && receipt?.status !== 'paid' && receipt?.status !== 'cancelled';
  const settled = receipt?.status === 'paid' || receipt?.status === 'cancelled';

  useEffect(() => {
    if (!orderId || settled) return;
    let on = true;
    const load = () =>
      void loadReceipt({ orderId })
        .then((r) => on && setReceipt(r))
        .catch(() => undefined);
    load();
    const t = setInterval(load, receiptTiming.ms);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [orderId, settled]);

  useEffect(() => {
    setCashWaiting(waitingCash);
  }, [waitingCash]);
  useEffect(
    () => () => {
      setCashWaiting(false);
      picking.current?.();
    },
    [],
  );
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
    if (!walkin || waitingCash) return;
    if (left <= 0) {
      logOut();
      return;
    }
    // the countdown waits while the person is in the chat with the shop
    const t = setTimeout(() => (autoLogoutHeld() ? setTick((n) => n + 1) : setLeft((n) => n - 1)), 1000);
    return () => clearTimeout(t);
  }, [walkin, waitingCash, left, tick, logOut]);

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
          {storeName} has your order. Your payment by {payLabel(payMethod)} is now waiting for the store to approve it. The store will
          reply in the chat, where you can pay and tell them when you have.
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
          <Text v="bodyMed">{payLabel(payMethod)}, awaiting approval</Text>
        </Row>
        <Row justify="space-between" style={{ marginBottom: 8 }}>
          <Text v="body">{fulfilment === 'delivery' ? 'Delivery' : 'Collection'}</Text>
          <Text v="bodyMed">
            {fulfilment === 'delivery' ? (deliveryFee && deliveryFee > 0 ? `Delivery fee ${money(deliveryFee, currency)}` : 'To your address') : 'From the shop'}
          </Text>
        </Row>
        <Row justify="space-between">
          <Text v="body">Total to pay</Text>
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

      {receipt ? <ReceiptView receipt={receipt} onBusy={onPicking} /> : null}

      {storeId ? (
        <Button title="Open the chat to pay" icon="message-circle" onPress={openChat} style={{ marginBottom: 12 }} />
      ) : null}

      {walkin ? (
        <>
          <Notice tone="info" icon="lock">
            <Text v="body" color={colors.text}>
              {leaving
                ? 'Logging you out.'
                : waitingCash
                  ? `Pay ${money(total, currency)} in cash at the counter. You stay logged in until ${storeName} confirms it, then your receipt is saved.`
                : `Write down your order number. For your safety you will be logged out in ${left} seconds, so nobody else can use your account on this phone.`}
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
