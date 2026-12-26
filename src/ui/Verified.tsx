import React from 'react';
import { Image } from 'react-native';

// The blue scalloped badge supplied by the Axon team (assets/verified-badge.png).
const BADGE = require('../../assets/verified-badge.png');

/** The free verified tick that sits next to a business name. Owners and customers both see it. */
export function VerifiedTick({ size = 16 }: { size?: number }) {
  return (
    <Image
      source={BADGE}
      style={{ width: size, height: size }}
      resizeMode="contain"
      accessibilityLabel="Verified business"
    />
  );
}
