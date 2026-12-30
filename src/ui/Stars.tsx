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

/** Five stars, the average and how many rated. It sits right under a business name. */
export function RatingLine({ avg, count, size = 13, empty = 'No ratings yet' }: { avg?: number | null; count?: number | null; size?: number; empty?: string }) {
  const n = Number(count ?? 0);
  const a = n ? Number(avg ?? 0) : 0;
  const label = n ? `Rated ${a.toFixed(1)} out of 5 by ${n} ${n === 1 ? 'customer' : 'customers'}` : empty;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' }} accessible accessibilityLabel={label}>
      <StarRow value={a} size={size + 2} />
      {n ? (
        <>
          <Text v="tiny" color={colors.text}>
            {a.toFixed(1)}
          </Text>
          <Text v="tiny">({n} {n === 1 ? 'rating' : 'ratings'})</Text>
        </>
      ) : (
        <Text v="tiny">{empty}</Text>
      )}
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
