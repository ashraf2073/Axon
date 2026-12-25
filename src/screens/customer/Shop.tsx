import { useNavigation } from '@react-navigation/native';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { searchNearby, searchProducts, searchStores } from '../../api/customer';
import { PRODUCT_KINDS, storeKindLabel } from '../../lib/content';
import { friendly } from '../../lib/errors';
import { firstName, formatDistance } from '../../lib/format';
import { locationAccess, openLocationSettings, requestLocation, type Fix, type LocationAccess } from '../../lib/location';
import { useData } from '../../lib/useData';
import { useDebounced } from '../../lib/useDebounced';
import type { CustomerNav } from '../../nav/types';
import { useSession } from '../../state/session';
import { colors } from '../../theme';
import type { ProductKind } from '../../types';
import { Button } from '../../ui/Button';
import { Chip, ChipRow, Segmented } from '../../ui/Chips';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { Card, Row } from '../../ui/Layout';
import { ProductGrid } from '../../ui/ProductGrid';
import { ShopAvatar } from '../../ui/ShopAvatar';
import { Screen } from '../../ui/Screen';
import { EmptyState, ErrorState, Loading } from '../../ui/States';
import { Text } from '../../ui/Text';
import { VerifiedTick } from '../../ui/Verified';
import { RestrictedNotice } from '../../ui/RestrictedNotice';
import { RatingLine } from '../../ui/Stars';

type Tab = 'near' | 'stores' | 'items';

const RADII = [
  { km: 5, label: '5 km' },
  { km: 20, label: '20 km' },
  { km: 50, label: '50 km' },
  { km: 200, label: 'Any' },
];

export function ShopScreen() {
  const nav = useNavigation<CustomerNav>();
  const profile = useSession((s) => s.profile);
  const [tab, setTab] = useState<Tab>('stores');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<'all' | ProductKind>('all');
  const dq = useDebounced(search.trim(), 350);

  // near me: where the phone is, and how far to look
  const [fix, setFix] = useState<Fix | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [access, setAccess] = useState<LocationAccess>('ask');
  const [radius, setRadius] = useState(20);
  const touchedTab = useRef(false);

  const locate = async () => {
    setLocating(true);
    setLocError(null);
    try {
      setFix(await requestLocation());
    } catch (e) {
      setLocError(friendly(e));
      setAccess(await locationAccess());
    } finally {
      setLocating(false);
    }
  };

  // A customer who already allowed location lands on "Near me" and sees the closest shops at once.
  useEffect(() => {
    let on = true;
    void locationAccess().then((a) => {
      if (!on) return;
      setAccess(a);
      if (a === 'granted' && !touchedTab.current) {
        setTab('near');
        void locate();
      }
    });
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickTab = (t: Tab) => {
    touchedTab.current = true;
    setTab(t);
  };

  const stores = useData(() => searchStores(dq), [dq], tab === 'stores');
  const items = useData(() => searchProducts(dq), [dq], tab === 'items');
  const near = useData(() => searchNearby(dq, fix!.lat, fix!.lng, radius), [dq, fix, radius], tab === 'near' && !!fix);

  const visible = useMemo(
    () => (items.data ?? []).filter((p) => p.store && (kind === 'all' || p.kind === kind)),
    [items.data, kind],
  );
  const q = tab === 'near' ? near : tab === 'stores' ? stores : items;

  return (
    <Screen bottom={false} onRefresh={q.refresh} refreshing={q.refreshing}>
      <RestrictedNotice />
      <View style={{ marginTop: 10, marginBottom: 14 }}>
        <Text v="label">Welcome, {firstName(profile?.full_name ?? '') || 'friend'}</Text>
        <Text v="h1">What are you looking for?</Text>
      </View>

      <Input
        icon="search"
        value={search}
        onChangeText={setSearch}
        placeholder={
          tab === 'near'
            ? 'Search near you, like water or supermarket'
            : tab === 'stores'
              ? 'Search stores by name, place or code'
              : 'Search items'
        }
        returnKeyType="search"
        containerStyle={{ marginBottom: 10 }}
      />
      <Segmented<Tab>
        value={tab}
        onChange={pickTab}
        options={[
          { key: 'near', label: 'Near me' },
          { key: 'stores', label: 'Stores' },
          { key: 'items', label: 'All items' },
        ]}
        style={{ marginBottom: 12 }}
      />

      {tab === 'near' ? (
        <>
          {fix ? (
            <>
              <Row gap={6} style={{ marginBottom: 8 }}>
                <Icon name="navigation" size={14} color={colors.blueLight} />
                <Text v="small" style={{ flex: 1 }} numberOfLines={1}>
                  Shops near {fix.label || 'you'}, nearest first
                </Text>
                <Text v="small" color={colors.blueLight} onPress={() => void locate()} accessibilityRole="button">
                  {locating ? 'Updating' : 'Update'}
                </Text>
              </Row>
              <ChipRow>
                {RADII.map((r) => (
                  <Chip key={r.km} label={r.label} selected={radius === r.km} onPress={() => setRadius(r.km)} />
                ))}
              </ChipRow>
              <View style={{ height: 10 }} />
            </>
          ) : (
            <Card style={{ marginBottom: 12 }}>
              <Row gap={8} style={{ marginBottom: 6 }}>
                <Icon name="map-pin" size={18} color={colors.pink} />
                <Text v="h3">Find shops close to you</Text>
              </Row>
              <Text v="body" style={{ marginBottom: 12 }}>
                Allow location and AXON lists the shops around you, nearest first. Looking for water, or a
                supermarket? Type it above. Your position is used for the search only and is never saved.
              </Text>
              {locError ? (
                <Text v="small" color={colors.amber} style={{ marginBottom: 10 }}>
                  {locError}
                </Text>
              ) : null}
              <Button title="Use my location" icon="crosshair" onPress={() => void locate()} loading={locating} />
              {locError && access === 'blocked' ? (
                <Button title="Open phone settings" variant="ghost" size="sm" onPress={openLocationSettings} style={{ marginTop: 6 }} />
              ) : null}
              <Button
                title="Browse all stores instead"
                variant="ghost"
                size="sm"
                onPress={() => pickTab('stores')}
                style={{ marginTop: 6 }}
              />
            </Card>
          )}
        </>
      ) : null}

      {tab === 'items' ? (
        <>
          <ChipRow>
            <Chip label="All" selected={kind === 'all'} onPress={() => setKind('all')} />
            {PRODUCT_KINDS.map((k) => (
              <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
            ))}
          </ChipRow>
          <View style={{ height: 10 }} />
        </>
      ) : null}

      {tab === 'near' && !fix ? null : q.loading && !q.data ? (
        <Loading label="Looking around" />
      ) : q.error && !q.data ? (
        <ErrorState message={q.error} onRetry={q.reload} />
      ) : tab === 'near' ? (
        (near.data ?? []).length === 0 ? (
          <EmptyState
            icon="map-pin"
            title={dq ? `Nothing for "${dq}" nearby` : 'No shops pinned nearby yet'}
            body={
              radius < 200
                ? 'Try a wider distance. Shops appear here once their owners pin their location.'
                : 'Shops appear here once their owners pin their location. You can also browse all stores.'
            }
          />
        ) : (
          near.data!.map((s) => (
            <Card key={s.id} onPress={() => nav.navigate('Storefront', { storeId: s.id })} style={{ marginBottom: 10 }}>
              <Row gap={12}>
                <ShopAvatar uri={s.logo_url} name={s.name} size={62} />
                <View style={{ flex: 1 }}>
                  <Row gap={6}>
                    <Text v="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
                      {s.name}
                    </Text>
                    {s.verified ? <VerifiedTick size={16} /> : null}
                  </Row>
                  <Text v="small" numberOfLines={1}>
                    {storeKindLabel(s.kind)}
                    {s.location ? ` / ${s.location}` : ''}
                  </Text>
                  <RatingLine avg={s.rating_avg} count={s.rating_count} />
                  {s.matches.length ? (
                    <Text v="tiny" color={colors.green} numberOfLines={1}>
                      Sells {s.matches.join(', ')}
                    </Text>
                  ) : (
                    <Text v="tiny">{s.item_count} items</Text>
                  )}
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text v="label" color={colors.pinkLight}>
                    {formatDistance(s.distance_km)}
                  </Text>
                  <Icon name="chevron-right" size={18} color={colors.muted} />
                </View>
              </Row>
            </Card>
          ))
        )
      ) : tab === 'stores' ? (
        (stores.data ?? []).length === 0 ? (
          <EmptyState
            icon="shopping-bag"
            title={dq ? 'No stores match' : 'No stores yet'}
            body={dq ? 'Try another name, place or store code.' : 'Stores that join AXON will show up here.'}
          />
        ) : (
          stores.data!.map((s) => (
            <Card key={s.id} onPress={() => nav.navigate('Storefront', { storeId: s.id })} style={{ marginBottom: 10 }}>
              <Row gap={12}>
                <ShopAvatar uri={s.logo_url} name={s.name} size={62} />
                <View style={{ flex: 1 }}>
                  <Row gap={6}>
                    <Text v="h3" numberOfLines={1} style={{ flexShrink: 1 }}>
                      {s.name}
                    </Text>
                    {s.verified ? <VerifiedTick size={16} /> : null}
                  </Row>
                  <Text v="small" numberOfLines={1}>
                    {storeKindLabel(s.kind)}
                    {s.location ? ` / ${s.location}` : ''}
                  </Text>
                  <RatingLine avg={s.rating_avg} count={s.rating_count} />
                  <Text v="tiny">
                    {s.products?.[0]?.count ?? 0} items / code {s.code}
                  </Text>
                </View>
                <Icon name="chevron-right" size={18} color={colors.muted} />
              </Row>
            </Card>
          ))
        )
      ) : visible.length === 0 ? (
        <EmptyState
          icon="package"
          title={dq ? 'No items match' : 'No items yet'}
          body={dq ? 'Try a different word.' : 'Items that stores publish will show up here.'}
        />
      ) : (
        <ProductGrid
          items={visible.map((p) => ({
            product: p,
            store: { id: p.store!.id, name: p.store!.name, currency: p.store!.currency },
            showStore: true,
          }))}
          onOpen={(p) => nav.navigate('ProductDetail', { productId: p.id })}
        />
      )}
    </Screen>
  );
}
