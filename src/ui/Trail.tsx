import React from 'react';
import { View } from 'react-native';
import { formatDateTime } from '../lib/format';
import type { TrailStep } from '../lib/trail';
import { colors } from '../theme';
import type { DateFormat } from '../types';
import { Text } from './Text';

/** The steps of an order, top to bottom, with the ones already reached ticked off. */
export function Trail({ steps, fmt }: { steps: TrailStep[]; fmt: DateFormat }) {
  return (
    <View style={{ marginTop: 12 }}>
      {steps.map((s, i) => {
        const tone = s.key === 'cancelled' ? colors.red : s.done ? colors.green : colors.border2;
        return (
          <View key={s.key} style={{ flexDirection: 'row', gap: 10 }} accessibilityLabel={`${s.label}, ${s.done ? 'done' : 'not yet'}`}>
            <View style={{ alignItems: 'center', width: 12 }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 3, backgroundColor: s.done ? tone : 'transparent', borderWidth: 2, borderColor: tone }} />
              {i < steps.length - 1 ? <View style={{ width: 2, flex: 1, minHeight: 10, backgroundColor: steps[i + 1].done ? colors.green : colors.border2 }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: 8 }}>
              <Text v="small" color={s.done ? colors.text : colors.muted}>
                {s.label}
              </Text>
              {s.at ? <Text v="tiny">{formatDateTime(s.at, fmt)}</Text> : null}
              {s.note ? <Text v="tiny">{s.note}</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
