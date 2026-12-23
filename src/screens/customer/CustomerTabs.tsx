import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import React, { useEffect } from 'react';
import type { CustomerTabParams } from '../../nav/types';
import { useCart } from '../../state/cart';
import { useCustomerOrdersRealtime } from '../../state/realtime';
import { useSession } from '../../state/session';
import { colors, fonts, fs } from '../../theme';
import { Icon, type IconName } from '../../ui/Icon';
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

  const cartCount = useCart((s) => s.items.length);
  useCustomerOrdersRealtime(uid);

  return (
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
  );
}
