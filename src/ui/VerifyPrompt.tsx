import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { getVerification } from '../api/owner';
import { VERIFY_DAYS } from '../config';
import { colors } from '../theme';
import type { Store, VerificationState } from '../types';
import { Button } from './Button';
import { Row, Card } from './Layout';
import { Text } from './Text';
import { VerifiedTick } from './Verified';

const SNOOZE_MS = 7 * 86400000;
const key = (storeId: string) => `axon.verifyPrompt.${storeId}`;

/**
 * A friendly nudge on the dashboard: "a tick looks good on you". It stays quiet for a week when the
 * owner taps "Maybe later", and it never shows for a verified business. If a request is already with the
 * team, it says so instead of asking again.
 */
export function VerifyPrompt({ store, onOpen }: { store: Store; onOpen: () => void }) {
  const [state, setState] = useState<VerificationState | null>(null);
  const [snoozed, setSnoozed] = useState(true);

  useEffect(() => {
    if (store.verified) return;
    let on = true;
    void (async () => {
      try {
        const until = await AsyncStorage.getItem(key(store.id)).catch(() => null);
        const quiet = !!until && Date.now() < Number(until);
        const v = await getVerification(store.id);
        if (on) {
          setState(v);
          setSnoozed(quiet);
        }
      } catch {
        // offline or not set up yet: stay quiet rather than show an error on the dashboard
      }
    })();
    return () => {
      on = false;
    };
  }, [store.id, store.verified]);

  if (store.verified || !state || state.verified) return null;

  if (state.request?.status === 'pending') {
    return (
      <Card accent={colors.amber} onPress={onOpen} style={{ marginBottom: 14 }}>
        <Text v="h3" color={colors.amber}>
          Verification: with the Axon group
        </Text>
        <Text v="small">We will reply within {VERIFY_DAYS} days. Tap to see where it stands.</Text>
      </Card>
    );
  }
  if (!state.can_apply || snoozed) return null;

  return (
    <Card accent={colors.blueLight} style={{ marginBottom: 14 }}>
      <Row gap={8}>
        <VerifiedTick size={22} />
        <Text v="h3">A tick looks good on you</Text>
      </Row>
      <Text v="small" style={{ marginTop: 6 }}>
        Customers trust a verified shop faster, and it is free. Send photos of your business and one proof, and the Axon
        group takes a look.
      </Text>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
        <View style={{ flex: 2 }}>
          <Button title="Get verified, free" size="sm" variant="blue" onPress={onOpen} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title="Maybe later"
            size="sm"
            variant="ghost"
            onPress={() => {
              setSnoozed(true);
              void AsyncStorage.setItem(key(store.id), String(Date.now() + SNOOZE_MS)).catch(() => undefined);
            }}
          />
        </View>
      </View>
    </Card>
  );
}
