import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { CompositeNavigationProp, NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { Currency, Fulfilment, PayMethod, Role } from '../types';

export type RootParams = {
  // signed out
  Welcome: undefined;
  Login: { role: Role };
  Signup: { role: Role };
  Entry: undefined;
  ShopPick: undefined;
  WalkIn: { storeId: string; storeName: string };
  ConfirmEmail: { role: Role; email: string };
  Reset: undefined;
  AdminGate: undefined;
  AdminPanel: { code: string };
  // signed in but not finished
  StoreSetup: undefined;
  // store owner
  OwnerTabs: NavigatorScreenParams<OwnerTabParams> | undefined;
  ProductForm: { id?: string; barcode?: string } | undefined;
  ScanStock: undefined;
  ScanShop: { storeId: string; storeName: string; currency: Currency };
  Receipt: { orderId?: string; saleId?: string };
  VerifyReceipt: undefined;
  StoreForm: { id?: string } | undefined;
  Businesses: undefined;
  Verification: { storeId: string };
  More: undefined;
  Outbox: undefined;
  // customer
  CustomerTabs: NavigatorScreenParams<CustomerTabParams> | undefined;
  Storefront: { storeId: string };
  ProductDetail: { productId: string };
  Checkout: undefined;
  OrderDone: {
    code: string;
    total: number;
    currency: Currency;
    storeName: string;
    payMethod: PayMethod;
    fulfilment?: Fulfilment;
    deliveryFee?: number;
    storeId?: string;
    orderId?: string;
  };
  // both
  Chats: undefined;
  AccountNotice: undefined;
  Reviews: { storeId: string; storeName: string };
  WalkInCustomers: { storeId: string; storeName: string };
  Chat: { conversationId?: string; storeId?: string; customerId?: string; orderCode?: string; title?: string };
  Settings: undefined;
  ChangePassword: undefined;
  Suggestions: undefined;
  About: undefined;
  Contact: undefined;
  Privacy: undefined;
};

export type OwnerTabParams = {
  Dash: undefined;
  Stock: undefined;
  Sales: { segment?: 'log' | 'orders' } | undefined;
  Costs: undefined;
  Analysis: undefined;
};

export type CustomerTabParams = {
  Shop: undefined;
  Wishlist: undefined;
  Cart: undefined;
  Orders: undefined;
  Me: undefined;
};

/** Navigation inside the business tabs, which can also open any root screen. */
export type OwnerNav = CompositeNavigationProp<
  BottomTabNavigationProp<OwnerTabParams>,
  NativeStackNavigationProp<RootParams>
>;

/** Navigation inside the customer tabs, which can also open any root screen. */
export type CustomerNav = CompositeNavigationProp<
  BottomTabNavigationProp<CustomerTabParams>,
  NativeStackNavigationProp<RootParams>
>;
