import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import React from 'react';
import { Pressable, View } from 'react-native';
import { colors } from '../theme';
import { Text } from './Text';

/** Five stars, filled to the nearest half. */
export function StarRow({ value, size = 14 }: { value: number; size?: number }) {
  const halves = Math.round(Math.min(5, Math.max(0, value)) * 2);
  return (
    <View style={{ flexDirection: 'row' }} accessibilityLabel={`${(halves / 2).toString()} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <MaterialCommunityIcons
          key={i}
          name={halves >= i * 2 ? 'star' : halves === i * 2 - 1 ? 'star-half-full' : 'star-outline'}
          size={size}
          color={colors.amber}
        />
      ))}
    </View>
  );
}

/** "4.6 (12)" with one star, for lists and headers. Draws nothing until somebody has rated. */
export function RatingLine({ avg, count, size = 13, empty }: { avg?: number | null; count?: number | null; size?: number; empty?: string }) {
  if (!count) return empty ? <Text v="tiny">{empty}</Text> : null;
  const a = Number(avg ?? 0);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }} accessibilityLabel={`Rated ${a.toFixed(1)} out of 5 by ${count} ${count === 1 ? 'customer' : 'customers'}`}>
      <MaterialCommunityIcons name="star" size={size + 1} color={colors.amber} />
      <Text v="tiny" color={colors.text}>
        {a.toFixed(1)}
      </Text>
      <Text v="tiny">({count})</Text>
    </View>
  );
}

/** Five stars to tap. */
export function StarPicker({ value, onChange, size = 38 }: { value: number; onChange: (n: number) => void; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Pressable
          key={i}
          onPress={() => onChange(i)}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={`${i} ${i === 1 ? 'star' : 'stars'}`}
          accessibilityState={{ selected: value === i }}
        >
          <MaterialCommunityIcons name={value >= i ? 'star' : 'star-outline'} size={size} color={value >= i ? colors.amber : colors.muted} />
        </Pressable>
      ))}
    </View>
  );
}
