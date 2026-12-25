import { useNavigation } from '@react-navigation/native';
import React from 'react';
import { Pressable } from 'react-native';
import { formatDate } from '../lib/format';
import { mainSanction, useStanding } from '../state/standing';
import { colors } from '../theme';
import { Notice } from './Fields';
import { Text } from './Text';

/**
 * Shown at the top of the main screens while the account is restricted: look around, change nothing.
 * Draws nothing for everybody else.
 */
export function RestrictedNotice() {
  const standing = useStanding((s) => s.standing);
  const sanctions = useStanding((s) => s.sanctions);
  const nav = useNavigation<{ navigate: (name: 'AccountNotice') => void }>();
  if (standing !== 'restricted') return null;
  const s = mainSanction(sanctions);
  return (
    <Pressable onPress={() => nav.navigate('AccountNotice')} accessibilityRole="button" accessibilityLabel="Account restricted. Open the notice">
      <Notice tone="warn" icon="lock">
        <Text v="body" color={colors.text}>
          Your account is restricted{s?.ends_at ? ` until ${formatDate(s.ends_at)}` : ''}. You can look around but not make changes. Tap to see why and to ask for a review.
        </Text>
      </Notice>
    </Pressable>
  );
}
