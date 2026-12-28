import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import React, { useEffect } from 'react';
import { AppState } from 'react-native';
import { skipReview } from '../../api/reviews';
import type { CustomerTabParams } from '../../nav/types';
import { useCart } from '../../state/cart';
import { useCustomerOrdersRealtime } from '../../state/realtime';
import { useReviews } from '../../state/reviews';
import { useReceiptSaver } from '../../state/receiptSaver';
import { useSession } from '../../state/session';
import { useVisit } from '../../state/visit';
import { colors, fonts, fs } from '../../theme';
import { Icon, type IconName } from '../../ui/Icon';
import { RateSheet } from '../../ui/RateSheet';
import { CartScreen } from './Cart';
import { MeScreen } from './Me';
import { OrdersScreen } from './Orders';
import { ShopScreen } from './Shop';
import { WishlistScreen } from './Wishlist';

const Tab = createBottomTabNavigator<CustomerTabParams>();

const TABS: { name: keyof CustomerTabParams; title: string; icon: IconName }[] = [
  { name: 'Shop', title: 'Shop', icon: 'shopping-bag' },
  { name: 'Wishlist', title: 'Wishlist', icon: 'heart' },
  { name: 'Cart', title: 'Cart', icon: 'shopping-cart' },
  { name: 'Orders', title: 'Orders', icon: 'package' },
  { name: 'Me', title: 'Me', icon: 'user' },
];

const SCREENS = {
  Shop: ShopScreen,
  Wishlist: WishlistScreen,
  Cart: CartScreen,
  Orders: OrdersScreen,
  Me: MeScreen,
} as const;

/**
 * After shopping, asks "How was this business?" for a finished order that has no rating yet. It waits
 * until the customer is on the main screens (not in the middle of a checkout) and asks about one order at a time.
 */
function ReviewPromptHost() {
  const focused = useIsFocused();
  const first = useReviews((s) => s.pending[0]);
  const check = useReviews((s) => s.check);
  const settle = useReviews((s) => s.settle);

  useEffect(() => {
    if (!focused) return;
    void check();
    const poll = setInterval(() => void check(), 60000);
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') void check();
    });
    return () => {
      clearInterval(poll);
      app.remove();
    };
  }, [focused, check]);

  return (
    <RateSheet
      target={focused && first ? { order_id: first.order_id, store_name: first.store_name, order_code: first.order_code } : null}
      onClose={() => {
        // closing the sheet counts as "not now": it does not come back for this order
        if (!first) return;
        void skipReview(first.order_id).catch(() => undefined);
        settle(first.order_id);
      }}
      onDone={(result, rating) => first && settle(first.order_id, result === 'sent' && rating ? { order_id: first.order_id, store_id: first.store_id, rating, comment: '', created_at: new Date().toISOString() } : undefined)}
    />
  );
}

export function CustomerTabs() {
  const nav = useNavigation<{ navigate: (name: string, params?: object) => void }>();
  const uid = useSession((s) => s.profile?.id);
  const entryStoreId = useSession((s) => s.entryStoreId);
  const clearEntryStore = useSession((s) => s.clearEntryStore);

  // a customer who said which shop they are in lands on that shop's page, once
  useEffect(() => {
    if (!entryStoreId) return;
    clearEntryStore();
    nav.navigate('Storefront', { storeId: entryStoreId });
  }, [entryStoreId, clearEntryStore, nav]);

  // the app was closed while a person in the shop still had to pay: back to the waiting screen
  useEffect(() => {
    const { order } = useVisit.getState();
    if (order) nav.navigate('OrderDone', order);
  }, [nav]);

  const cartCount = useCart((s) => s.items.length);
  useCustomerOrdersRealtime(uid);
  useReceiptSaver(uid);

  return (
    <>
    <ReviewPromptHost />
    <Tab.Navigator
      initialRouteName="Shop"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.pink,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.dk, borderTopColor: colors.border, borderTopWidth: 1 },
        tabBarLabelStyle: { fontFamily: fonts.ui, fontSize: fs(10) },
        tabBarBadgeStyle: { backgroundColor: colors.pink, color: colors.white, fontFamily: fonts.bodyBold, fontSize: fs(10) },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      {TABS.map((t) => (
        <Tab.Screen
          key={t.name}
          name={t.name}
          component={SCREENS[t.name]}
          options={{
            title: t.title,
            tabBarBadge: t.name === 'Cart' && cartCount > 0 ? cartCount : undefined,
            tabBarIcon: ({ color, size }) => <Icon name={t.icon} size={size} color={color} />,
          }}
        />
      ))}
    </Tab.Navigator>
    </>
  );
}
