import React from 'react';
import { View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { code128, qrRuns } from '../lib/codes';

// Codes are always black on white, in both themes, so scanners can read them.

export function Barcode({ value, height = 70 }: { value: string; height?: number }) {
  const b = code128(value);
  return (
    <View style={{ backgroundColor: '#fff', width: '100%', paddingVertical: 8, borderRadius: 6 }} accessibilityLabel={`Barcode ${value}`}>
      <Svg width="100%" height={height} viewBox={`0 0 ${b.width} 1`} preserveAspectRatio="none">
        {b.bars.map((r) => (
          <Rect key={r.x} x={r.x} y={0} width={r.w} height={1} fill="#000" />
        ))}
      </Svg>
    </View>
  );
}

export function QrCode({ value, size = 210 }: { value: string; size?: number }) {
  const q = qrRuns(value);
  return (
    <View style={{ backgroundColor: '#fff', alignSelf: 'center', borderRadius: 8 }} accessibilityLabel="QR code">
      <Svg width={size} height={size} viewBox={`0 0 ${q.size} ${q.size}`}>
        {q.runs.map((r) => (
          <Rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={r.w} height={1.02} fill="#000" />
        ))}
      </Svg>
    </View>
  );
}
