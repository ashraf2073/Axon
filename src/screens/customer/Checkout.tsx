import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { getStore, placeOrder } from '../../api/customer';
import { PAY_METHODS } from '../../lib/content';
import { claimAmount, claimCode, claimProblem, type Claim } from '../../lib/mpesa';
import { deliveryFee, deliverySummary, deliversAtAll } from '../../lib/delivery';
import { friendly } from '../../lib/errors';
import { money, num } from '../../lib/format';
import { openLink } from '../../lib/links';
import { useData } from '../../lib/useData';
import type { RootParams } from '../../nav/types';
import { useBiz } from '../../state/biz';
import { cartTotal, useCart } from '../../state/cart';
import { useSession } from '../../state/session';
import { useVisit } from '../../state/visit';
import { nudgeOrder, sendPaymentRef } from '../../api/orders';
import { toast } from '../../lib/toast';
import { PaymentFields } from '../../ui/PaymentFields';
import { colors, radius, tint } from '../../theme';
import type { Fulfilment, PayMethod } from '../../types';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { Card, Row, SectionTitle } from '../../ui/Layout';
import { ProductImage } from '../../ui/Product';
import { Header, Screen } from '../../ui/Screen';
import { EmptyState } from '../../ui/States';
import { Text } from '../../ui/Text';

type Props = NativeStackScreenProps<RootParams, 'Checkout'>;

export function CheckoutScreen({ navigation }: Props) {
  const profile = useSession((s) => s.profile);
  const cartStore = useCart((s) => s.store);
  const items = useCart((s) => s.items);
  const total = useCart(cartTotal);
  const clear = useCart((s) => s.clear);
  const bump = useBiz((s) => s.bump);
  const store = useData(() => getStore(cartStore!.id), [cartStore?.id], !!cartStore);

  const [name, setName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [picked, setMethod] = useState<PayMethod>('mpesa');
  const [claim, setClaim] = useState<Claim>({ code: '', amount: '', name: profile?.full_name ?? '' });
  const visitEmail = useVisit((s) => s.email);
  const [notes, setNotes] = useState('');
  const [fulfilment, setFulfilment] = useState<Fulfilment>('pickup');
  const [address, setAddress] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!cartStore || items.length === 0) {
    return (
      <Screen>
        <Header title="Checkout" />
        <EmptyState icon="shopping-cart" title="Your cart is empty" actionLabel="Back to shopping" onAction={() => navigation.popToTop()} />
      </Screen>
    );
  }

  const cur = cartStore.currency;
  // a customer standing in the shop always collects; delivery is for online customers of a business that delivers
  const walkin = !!profile?.walkin;
  const shop = store.data;
  const canDeliver = !walkin && deliversAtAll(shop);
  const delivering = canDeliver && fulfilment === 'delivery';
  const fee = delivering && shop ? deliveryFee(shop, total) : 0;
  const payable = Math.round((total + fee) * 100) / 100;
  // when the shop wants deliveries paid decides which ways of paying are offered
  const policy = delivering ? (shop?.delivery_pay ?? 'either') : 'either';
  const methods = PAY_METHODS.filter((m) => (policy === 'before' ? m.key !== 'cash' : policy === 'on_delivery' ? m.key === 'cash' : true));
  const method = methods.some((m) => m.key === picked) ? picked : methods[0].key;
  // paying now is possible only once the total is known
  const canSendNow = method !== 'cash' && !(delivering && shop?.delivery_mode === 'arrange');
  const sending = canSendNow && claim.code.trim() !== '';
  const paidClaim = { ...claim, amount: claim.amount || String(payable) };

  const errs = {
    payment: sending ? claimProblem(paidClaim) : null,
    address: delivering && address.trim().length < 5 ? 'Enter where the order should be delivered.' : null,
    name: name.trim().length < 2 ? 'Enter your name.' : null,
    phone: !walkin && phone.replace(/\D/g, '').length < 7 ? 'Enter a phone number the store can reach.' : null,
  };
  const bad = Object.values(errs).some(Boolean);

  const submit = async () => {
    setTouched(true);
    setError(null);
    if (bad) return;
    setBusy(true);
    try {
      const order = await placeOrder({
        storeId: cartStore.id,
        items: items.map((i) => ({ productId: i.productId, qty: i.qty })),
        payMethod: method,
        name: name.trim(),
        phone: phone.trim(),
        notes: notes.trim(),
        fulfilment: delivering ? 'delivery' : 'pickup',
        address: delivering ? address.trim() : '',
      });
      clear();
      bump();
      let sent = false;
      if (sending) {
        try {
          const out = await sendPaymentRef(order.id, claimCode(paidClaim), claimAmount(paidClaim), paidClaim.name.trim());
          sent = out.status === 'ok';
          if (!sent) toast.error('That transaction code was already used on another order. Enter the right one below.');
        } catch (e) {
          toast.error(`Your order is placed, but the payment details were not sent: ${friendly(e)}`);
        }
      }
      const done = {
        code: order.code,
        total: Number(order.total),
        currency: order.currency,
        storeName: cartStore.name,
        payMethod: method,
        fulfilment: order.fulfilment,
        deliveryFee: Number(order.delivery_fee) || 0,
        storeId: order.store_id,
        orderId: order.id,
        paymentInfo: shop?.payment_info ?? '',
        payRef: sent ? claimCode(paidClaim) : '',
      };
      void nudgeOrder(order.id);
      // in the shop: remembered on the phone until the shop confirms the payment
      if (walkin && profile) await useVisit.getState().start(profile.id, done);
      navigation.replace('OrderDone', done);
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      footer={
        <View>
          <Row justify="space-between" style={{ marginBottom: 10 }}>
            <View>
              <Text v="body">Total to pay</Text>
              <Text v="tiny" color={colors.green}>
                {!delivering
                  ? 'No extra fees'
                  : shop?.delivery_mode === 'paid'
                    ? fee > 0
                      ? `Includes ${money(fee, cur)} delivery`
                      : 'Delivery is free on this order'
                    : shop?.delivery_mode === 'arrange'
                      ? 'Delivery price is agreed after you order'
                      : 'Free delivery'}
              </Text>
            </View>
            <Text v="num" color={colors.pinkLight}>
              {money(payable, cur)}
            </Text>
          </Row>
          <Button title="Place order" icon="check" onPress={submit} loading={busy} />
        </View>
      }
    >
      <Header title="Checkout" subtitle={cartStore.name} />

      {error ? (
        <Notice tone="bad">
          <Text v="body" color={colors.text}>
            {error}
          </Text>
        </Notice>
      ) : null}

      <SectionTitle title="Your details" style={{ marginTop: 4 }} />
      <Input label="Your name" icon="user" value={name} onChangeText={setName} autoCapitalize="words" error={touched ? errs.name : null} />
      {walkin ? (
        <Notice tone="info" icon="mail">
          <Text v="body" color={colors.text}>
            Your receipt is emailed{visitEmail ? ` to ${visitEmail}` : ''} once the shop confirms your payment.
          </Text>
        </Notice>
      ) : (
        <Input
          label="Phone number"
          icon="phone"
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          error={touched ? errs.phone : null}
          hint="The store calls or messages this number about your order."
        />
      )}

      {canDeliver && shop ? (
        <>
          <SectionTitle title="Pickup or delivery" />
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
            {(['pickup', 'delivery'] as const).map((f) => {
              const on = fulfilment === f;
              return (
                <Pressable
                  key={f}
                  onPress={() => setFulfilment(f)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={f === 'pickup' ? 'I will collect' : 'Deliver to me'}
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    height: 46,
                    borderRadius: radius.md,
                    borderWidth: 1.5,
                    borderColor: on ? colors.pink : colors.border2,
                    backgroundColor: on ? tint(colors.pink, 0.12) : colors.dk,
                  }}
                >
                  <Icon name={f === 'pickup' ? 'shopping-bag' : 'truck'} size={17} color={on ? colors.pink : colors.muted} />
                  <Text v="bodyMed" color={on ? colors.text : colors.off}>
                    {f === 'pickup' ? 'I will collect' : 'Deliver to me'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text v="small" style={{ marginBottom: 10 }}>
            {deliverySummary(shop, cur)}
            {shop.delivery_note ? ` ${shop.delivery_note}` : ''}
          </Text>
          {delivering ? (
            <Input
              label="Delivery address"
              icon="map-pin"
              value={address}
              onChangeText={setAddress}
              multiline
              maxLength={300}
              placeholder="Town, estate, street, house, and a landmark"
              error={touched ? errs.address : null}
            />
          ) : null}
        </>
      ) : null}

      <SectionTitle title="Payment method" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {methods.map((m) => {
          const on = m.key === method;
          return (
            <Pressable
              key={m.key}
              onPress={() => setMethod(m.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 14,
                height: 46,
                borderRadius: radius.md,
                borderWidth: 1.5,
                borderColor: on ? colors.pink : colors.border2,
                backgroundColor: on ? tint(colors.pink, 0.12) : colors.dk,
              }}
            >
              <Icon name={on ? 'check-circle' : 'circle'} size={17} color={on ? colors.pink : colors.muted} />
              <Text v="bodyMed" color={on ? colors.text : colors.off}>
                {m.key === 'cash' && delivering ? 'Pay on delivery' : m.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={{ height: 12 }} />
      <Notice tone="info">
        <Text v="body" color={colors.text}>
          {store.data?.payment_info
            ? store.data.payment_info
            : 'The store will tell you how to pay when it contacts you.'}
        </Text>
        <Text v="small" style={{ marginTop: 6 }}>
          You pay the store directly. AXON never handles your money and adds no fees.
        </Text>
      </Notice>
      {canSendNow ? (
        <>
          <SectionTitle title="Already paid?" />
          <Text v="small" style={{ marginBottom: 8 }}>
            Enter the details here, or place the order first and send them on the next screen.
          </Text>
          <PaymentFields value={paidClaim} onChange={setClaim} />
          {touched && errs.payment ? (
            <Text v="small" color={colors.red} style={{ marginBottom: 8 }}>
              {errs.payment}
            </Text>
          ) : null}
        </>
      ) : null}
      {store.data?.phone ? (
        <Pressable onPress={() => void openLink(`tel:${store.data!.phone}`)} accessibilityRole="link" hitSlop={6} style={{ marginBottom: 10 }}>
          <Row gap={6}>
            <Icon name="phone" size={14} color={colors.blueLight} />
            <Text v="small" color={colors.blueLight}>
              Call the store: {store.data.phone}
            </Text>
          </Row>
        </Pressable>
      ) : null}

      <Input
        label="Note for the store (optional)"
        value={notes}
        onChangeText={setNotes}
        multiline
        maxLength={500}
        placeholder="Pickup time, anything the store should know"
      />

      <SectionTitle title="Order summary" />
      <Card>
        {items.map((i) => (
          <Row key={i.productId} gap={10} style={{ marginBottom: 10 }}>
            <ProductImage uri={i.imageUrl} style={{ width: 44, height: 44, borderRadius: 10 }} />
            <View style={{ flex: 1 }}>
              <Text v="bodyMed" numberOfLines={1}>
                {i.name}
              </Text>
              <Text v="tiny">
                {num(i.qty, 3)} {i.unit} at {money(i.price, cur)}
              </Text>
            </View>
            <Text v="bold">{money(Math.round(i.price * i.qty * 100) / 100, cur)}</Text>
          </Row>
        ))}
        {delivering ? (
          <Row justify="space-between" style={{ paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Text v="body">Delivery</Text>
            <Text v="bold">
              {shop?.delivery_mode === 'arrange' ? 'Agreed in chat' : fee > 0 ? money(fee, cur) : 'Free'}
            </Text>
          </Row>
        ) : null}
        <Row justify="space-between" style={{ paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
          <Text v="h3">Total</Text>
          <Text v="num" color={colors.pinkLight}>
            {money(payable, cur)}
          </Text>
        </Row>
      </Card>
      <View style={{ height: 8 }} />
    </Screen>
  );
}
