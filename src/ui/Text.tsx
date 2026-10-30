import React from 'react';
import { Text as RNText, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import { colors, fonts } from '../theme';

export type Variant =
  | 'display'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'label'
  | 'body'
  | 'bodyMed'
  | 'bold'
  | 'small'
  | 'tiny'
  | 'num'
  | 'numSm';

/**
 * Every style uses Patrick Hand (see theme.ts). It has one weight, so the styles differ by size
 * and colour. Line heights stay at 1.4 times the size or more: this font's tails (g, y, p) reach
 * the very bottom of its line, and a tighter line would cut them off.
 */
const base: Record<Variant, TextStyle> = {
  display: { fontFamily: fonts.head, fontSize: 36, letterSpacing: 0.6, color: colors.text },
  h1: { fontFamily: fonts.head, fontSize: 29, letterSpacing: 0.3, color: colors.text },
  h2: { fontFamily: fonts.headBold, fontSize: 22, letterSpacing: 0.2, color: colors.text },
  h3: { fontFamily: fonts.headBold, fontSize: 18, color: colors.text },
  label: {
    fontFamily: fonts.ui,
    fontSize: 13,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: colors.muted,
  },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23, color: colors.off },
  bodyMed: { fontFamily: fonts.bodyMed, fontSize: 16, lineHeight: 23, color: colors.text },
  bold: { fontFamily: fonts.bodyBold, fontSize: 16, color: colors.text },
  small: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: colors.off },
  tiny: { fontFamily: fonts.ui, fontSize: 12, letterSpacing: 0.3, color: colors.muted },
  num: { fontFamily: fonts.head, fontSize: 27, letterSpacing: 0.4, color: colors.text },
  numSm: { fontFamily: fonts.headBold, fontSize: 19, letterSpacing: 0.2, color: colors.text },
};

interface Props extends TextProps {
  v?: Variant;
  color?: string;
  center?: boolean;
  style?: StyleProp<TextStyle>;
}

export function Text({ v = 'body', color, center, style, ...rest }: Props) {
  return (
    <RNText
      maxFontSizeMultiplier={1.25}
      {...rest}
      style={[base[v], color ? { color } : null, center ? { textAlign: 'center' } : null, style]}
    />
  );
}
