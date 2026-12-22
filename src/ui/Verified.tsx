import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { colors } from '../theme';

/** The free verified tick that sits next to a business name. */
export function VerifiedTick({ size = 16 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityLabel="Verified business">
      <Circle cx="12" cy="12" r="11" fill={colors.blueLight} />
      <Path d="M7 12.5l3.4 3.4L17 9" stroke="#ffffff" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}
