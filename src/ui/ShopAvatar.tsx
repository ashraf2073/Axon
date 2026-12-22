import { Image } from 'expo-image';
import React from 'react';
import { View } from 'react-native';
import { colors, fonts, tint } from '../theme';
import { Text } from './Text';

const tones = () => [colors.pink, colors.blueLight, colors.green, colors.amber, colors.purple];

/** Up to two capital letters from a business name: "Mama Njeri Farm" gives "MN". */
export function shopInitials(name: string | null | undefined): string {
  const words = (name ?? '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join('').toUpperCase();
  return (Array.from(words[0])[0] + Array.from(words[1])[0]).toUpperCase();
}

/** The same name always gets the same colour, so a shop looks the same on every screen. */
export function shopTone(name: string | null | undefined): string {
  let h = 0;
  for (const ch of name ?? '') h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const t = tones();
  return t[h % t.length];
}

/**
 * The shop's round profile picture. The picture is optional: with none set, the shop's initials sit
 * in a coloured circle instead.
 */
export function ShopAvatar({
  uri,
  name,
  size = 56,
}: {
  uri: string | null | undefined;
  name: string;
  size?: number;
}) {
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (uri) {
    return (
      <Image
        source={{ uri }}
        style={round}
        contentFit="cover"
        transition={150}
        cachePolicy="disk"
        accessibilityLabel={`${name} profile picture`}
      />
    );
  }
  const tone = shopTone(name);
  return (
    <View
      accessibilityLabel={`${name} has no profile picture yet`}
      style={[round, { backgroundColor: tint(tone, 0.16), borderWidth: 1.5, borderColor: tint(tone, 0.55), alignItems: 'center', justifyContent: 'center' }]}
    >
      <Text style={{ fontFamily: fonts.headBold, fontSize: Math.round(size * 0.38), color: tone, letterSpacing: 0.5 }}>
        {shopInitials(name)}
      </Text>
    </View>
  );
}
