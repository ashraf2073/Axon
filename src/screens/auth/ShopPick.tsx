import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { pickShops } from '../../api/customer';
import { friendly } from '../../lib/errors';
import { formatDistance } from '../../lib/format';
import { locationAccess, openLocationSettings, requestLocation, type LocationAccess } from '../../lib/location';
import { useData } from '../../lib/useData';
import { useDebounced } from '../../lib/useDebounced';
import type { RootParams } from '../../nav/types';
import { colors } from '../../theme';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Fields';
import { Icon } from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { Card, Row } from '../../ui/Layout';
import { Header, Screen } from '../../ui/Screen';
import { ShopAvatar } from '../../ui/ShopAvatar';
import { EmptyState, ErrorState, Loading } from '../../ui/States';
import { Text } from '../../ui/Text';
import { VerifiedTick } from '../../ui/Verified';
import { RatingLine } from '../../ui/Stars';

type Props = NativeStackScreenProps<RootParams, 'ShopPick'>;

/** "Which shop are you in?" It comes before any sign-in, so a shop is picked first and the person is asked their details after. */
export function ShopPickScreen({ navigation }: Props) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 300);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [access, setAccess] = useState<LocationAccess>('ask');
  const shops = useData(() => pickShops(dq, pos), [dq, pos?.lat, pos?.lng]);

  const locate = async () => {
    setLocating(true);
    setLocError(null);
    try {
      const fix = await requestLocation();
      setPos({ lat: fix.lat, lng: fix.lng });
    } catch (e) {
      setLocError(friendly(e));
      setAccess(await locationAccess());
    } finally {
      setLocating(false);
    }
  };

  return (
    <Screen>
      <Header title="Which shop are you in?" onBack={() => navigation.goBack()} />
      <Input
        label="Shop name or shop code"
        icon="search"
        value={q}
        onChangeText={setQ}
        autoCapitalize="none"
        placeholder="Type the name, or the code on the till"
      />
      {pos ? (
        <Text v="small" color={colors.green} style={{ marginBottom: 10 }}>
          Nearest shops first.
        </Text>
      ) : (
        <Button
          title="Find shops near me"
          icon="map-pin"
          variant="outline"
          size="sm"
          onPress={() => void locate()}
          loading={locating}
          style={{ marginBottom: 12 }}
        />
      )}
      {locError ? (
        <Notice tone="warn">
          <Text v="body" color={colors.text}>
            {locError}
          </Text>
          {access === 'blocked' ? (
            <Button title="Open phone settings" variant="ghost" size="sm" onPress={openLocationSettings} />
          ) : null}
        </Notice>
      ) : null}

      {shops.loading && !shops.data ? (
        <Loading />
      ) : shops.error && !shops.data ? (
        <ErrorState message={friendly(shops.error)} onRetry={shops.reload} />
      ) : !shops.data || shops.data.length === 0 ? (
        <EmptyState icon="search" title="No shop found" body="Check the spelling, or ask the shop for its code." />
      ) : (
        shops.data.map((s) => (
          <Pressable
            key={s.id}
            onPress={() => navigation.navigate('WalkIn', { storeId: s.id, storeName: s.name })}
            accessibilityRole="button"
            accessibilityLabel={`I am in ${s.name}`}
          >
            <Card style={{ marginBottom: 10 }}>
              <Row gap={12}>
                <ShopAvatar name={s.name} uri={s.logo_url} size={46} />
                <View style={{ flex: 1 }}>
                  <Row gap={6}>
                    <Text v="bodyMed" numberOfLines={1} style={{ flexShrink: 1 }}>
                      {s.name}
                    </Text>
                    {s.verified ? <VerifiedTick size={16} /> : null}
                  </Row>
                  <RatingLine avg={s.rating_avg} count={s.rating_count} />
                  <Text v="small" numberOfLines={1}>
                    {[s.location, s.distance_km !== null ? `${formatDistance(s.distance_km)} away` : ''].filter(Boolean).join(' - ')}
                  </Text>
                </View>
                <Icon name="chevron-right" size={20} color={colors.muted} />
              </Row>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}
