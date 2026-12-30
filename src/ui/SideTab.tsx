import { useNavigation, useRoute } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { totals } from '../lib/analytics';
import { money } from '../lib/format';
import { getAnalytics } from '../lib/ownerData';
import { useData } from '../lib/useData';
import { useBiz } from '../state/biz';
import { useChatBadge } from '../state/chat';
import { useActiveStore, useSession } from '../state/session';
import { colors, fonts, fs, radius, themed, tint } from '../theme';
import { Chip } from './Chips';
import { Glass } from './Glass';
import { Icon, type IconName } from './Icon';
import { ShopAvatar } from './ShopAvatar';
import { Text } from './Text';
import { ThemeToggle } from './ThemeToggle';
import { VerifiedTick } from './Verified';

type Dest = { name: string; params?: object };
interface Item {
  label: string;
  icon: IconName;
  to: Dest;
  /** the screen name that makes this item the active one */
  active?: string;
}

const MAIN: Item[] = [
  { label: 'Home', icon: 'grid', to: { name: 'Dash' }, active: 'Dash' },
  { label: 'Stock', icon: 'package', to: { name: 'Stock' }, active: 'Stock' },
  { label: 'Sales', icon: 'shopping-bag', to: { name: 'Sales' }, active: 'Sales' },
  { label: 'Costs', icon: 'credit-card', to: { name: 'Costs' }, active: 'Costs' },
  { label: 'Profit', icon: 'bar-chart-2', to: { name: 'Analysis' }, active: 'Analysis' },
];

const PANEL_W = 252;
const HANDLE_W = 20;
const HANDLE_H = 84;

/**
 * The business menu: a small frosted-glass handle that rests on the left edge of the screen and
 * stays out of the way. Tap it and a glass panel slides out with the business, today's totals and
 * the other places to go. It replaces the old pill at the top.
 */
export function SideTab() {
  const nav = useNavigation<{ navigate: (name: string, params?: object) => void }>();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const store = useActiveStore();
  const stores = useSession((s) => s.stores);
  const setActiveStore = useSession((s) => s.setActiveStore);
  const version = useBiz((s) => s.version);
  const { data } = useData(() => getAnalytics(store!.id), [store?.id, version], !!store);
  const unread = useChatBadge((s) => s.unread);
  const visitor = useSession((s) => !!s.profile?.walkin);
  const [open, setOpen] = useState(false);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(anim, { toValue: open ? 1 : 0, useNativeDriver: true, friction: 9, tension: 80 }).start();
  }, [open, anim]);

  if (!store) return null;
  const t = data ? totals(data) : null;
  const cur = store.currency;
  const orders = data?.new_orders ?? 0;
  const go = (d: Dest) => {
    setOpen(false);
    nav.navigate(d.name, d.params);
  };
  const slide = anim.interpolate({ inputRange: [0, 1], outputRange: [-PANEL_W - 24, 0] });
  const handleTop = Math.max(insets.top + 80, height * 0.34);

  return (
    <>
      {open ? (
        <Animated.View pointerEvents="auto" style={[styles.backdrop, { opacity: anim }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessibilityLabel="Close menu" />
        </Animated.View>
      ) : null}

      {!open ? (
        <Pressable
          onPress={() => setOpen(true)}
          hitSlop={{ top: 14, bottom: 14, right: 14, left: 0 }}
          accessibilityRole="button"
          accessibilityLabel={`Open business menu for ${store.name}`}
          style={[styles.handleWrap, { top: handleTop }]}
        >
          <Glass radius={HANDLE_W / 2} intensity={30} style={styles.handle}>
            <View style={styles.handleInner}>
              <Icon name="chevron-right" size={14} color={colors.off} />
              {orders > 0 || unread > 0 ? <View style={styles.handleDot} /> : null}
            </View>
          </Glass>
        </Pressable>
      ) : null}

      {open ? (
        <Animated.View
          style={[styles.panelWrap, { top: insets.top + 12, bottom: insets.bottom + 12, transform: [{ translateX: slide }] }]}
        >
          <Glass style={{ flex: 1 }} radius={28}>
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 20 }} showsVerticalScrollIndicator={false}>
              <View style={styles.head}>
                <ShopAvatar name={store.name} uri={store.logo_url} size={42} />
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text v="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
                      {store.name}
                    </Text>
                    {store.verified ? <VerifiedTick size={16} /> : null}
                  </View>
                  <Text v="tiny">Store code {store.code}</Text>
                </View>
                <Pressable onPress={() => setOpen(false)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
                  <Icon name="chevron-left" size={22} color={colors.off} />
                </Pressable>
              </View>

              <View style={styles.stats}>
                <Stat label="Revenue" value={t ? money(t.revenue, cur, true) : '-'} color={colors.green} />
                <Stat
                  label={t && t.profit < 0 ? 'Loss' : 'Profit'}
                  value={t ? money(t.profit, cur, true) : '-'}
                  color={t && t.profit < 0 ? colors.red : colors.green}
                />
              </View>

              {MAIN.map((n) => (
                <Row key={n.label} item={n} active={route.name === n.active} onPress={() => go(n.to)} />
              ))}

              <View style={styles.rule} />

              <Row
                item={{ label: 'Orders', icon: 'inbox', to: { name: 'Sales', params: { segment: 'orders' } } }}
                badge={orders}
                onPress={() => go({ name: 'Sales', params: { segment: 'orders' } })}
              />
              {visitor ? null : (
                <Row
                  item={{ label: 'Chats', icon: 'message-circle', to: { name: 'Chats' } }}
                  badge={unread}
                  onPress={() => go({ name: 'Chats' })}
                />
              )}
              <Row item={{ label: 'Businesses', icon: 'briefcase', to: { name: 'Businesses' } }} onPress={() => go({ name: 'Businesses' })} />
              <Row item={{ label: 'More', icon: 'menu', to: { name: 'More' } }} onPress={() => go({ name: 'More' })} />

              {stores.length > 1 ? (
                <View style={styles.switcher}>
                  <Text v="label" style={{ marginBottom: 8 }}>
                    Switch business
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {stores.map((s) => (
                      <Chip
                        key={s.id}
                        label={s.name}
                        selected={s.id === store.id}
                        onPress={() => {
                          setActiveStore(s.id);
                          setOpen(false);
                        }}
                      />
                    ))}
                  </View>
                </View>
              ) : null}

              <View style={styles.foot}>
                <ThemeToggle />
              </View>
            </ScrollView>
          </Glass>
        </Animated.View>
      ) : null}
    </>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={[styles.stat, { backgroundColor: tint(color, 0.1), borderColor: tint(color, 0.26) }]}>
      <Text v="tiny">{label}</Text>
      <Text v="numSm" color={color} numberOfLines={1} style={{ marginTop: 2 }}>
        {value}
      </Text>
    </View>
  );
}

function Row({ item, active, badge, onPress }: { item: Item; active?: boolean; badge?: number; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item.label}
      style={[styles.row, active ? styles.rowActive : null]}
    >
      {active ? <View style={styles.glowBar} /> : null}
      <Icon name={item.icon} size={19} color={active ? colors.purple : colors.off} />
      <Text style={{ fontFamily: active ? fonts.bodyBold : fonts.bodyMed, fontSize: fs(15), color: active ? colors.text : colors.off, flex: 1 }}>
        {badge && badge > 0 ? `${item.label} (${badge})` : item.label}
      </Text>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.45)', zIndex: 90, elevation: 18 },
    handleWrap: { position: 'absolute', left: 0, zIndex: 100, elevation: 20 },
    handle: { width: HANDLE_W, height: HANDLE_H, borderTopLeftRadius: 0, borderBottomLeftRadius: 0, opacity: 0.8 },
    handleInner: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    handleDot: { position: 'absolute', top: 10, right: 4, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.pink },
    panelWrap: { position: 'absolute', left: 10, width: PANEL_W, zIndex: 100, elevation: 20 },
    head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
    stats: { flexDirection: 'row', gap: 8, marginBottom: 12 },
    stat: { flex: 1, borderRadius: radius.md, borderWidth: 1, paddingVertical: 8, paddingHorizontal: 10 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      height: 46,
      paddingHorizontal: 12,
      borderRadius: radius.md,
      marginBottom: 2,
    },
    rowActive: {
      backgroundColor: tint(colors.purple, 0.16),
      shadowColor: colors.purple,
      shadowOpacity: 0.55,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 0 },
      elevation: 4,
    },
    glowBar: { position: 'absolute', left: 0, top: 10, bottom: 10, width: 3, borderRadius: 2, backgroundColor: colors.purple },
    rule: { height: 1, backgroundColor: colors.border2, marginVertical: 8 },
    switcher: { marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border2 },
    foot: { marginTop: 16, alignItems: 'flex-start' },
  }),
);
