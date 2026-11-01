import React from 'react';
import { StyleSheet, Text as RNText, type StyleProp, type TextProps, type TextStyle } from 'react-native';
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

/**
 * The shortest line, as a share of the font size, that keeps the whole letter. Patrick Hand's own
 * line is 1.354 times the size, and the tails of g, y and p reach the bottom of it.
 */
export const MIN_LINE = 1.4;

/**
 * A line height is written in points, not as a share of the size. A style such as body (size 16,
 * line 23) leaves its 23 behind when a screen makes the size bigger, and the letters are then cut
 * off by a line that is too short for them (the AXON name on the first screen was). This raises
 * the line height to fit the size that is finally used, and changes nothing else.
 */
export function fitLine(style: TextStyle): TextStyle {
  const size = style.fontSize;
  const line = style.lineHeight;
  if (typeof size !== 'number' || typeof line !== 'number') return style;
  const need = Math.ceil(size * MIN_LINE);
  return line >= need ? style : { ...style, lineHeight: need };
}

interface Props extends TextProps {
  v?: Variant;
  color?: string;
  center?: boolean;
  style?: StyleProp<TextStyle>;
}

/**
 * True inside another Text. A piece of text that sits inside a line must not bring its own line
 * height: it would shrink the line it shares with the bigger text around it (the price and its
 * "/ kg"), so it takes the line height of the text around it instead.
 */
const InsideText = React.createContext(false);

export function Text({ v = 'body', color, center, style, ...rest }: Props) {
  const nested = React.useContext(InsideText);
  const parts: StyleProp<TextStyle> = [
    base[v],
    color ? { color } : null,
    center ? { textAlign: 'center' } : null,
    style,
  ];
  const own = (StyleSheet.flatten(parts) ?? {}) as TextStyle;
  const inherits = nested && StyleSheet.flatten(style)?.lineHeight === undefined;
  const flat: TextStyle = inherits ? { ...own, lineHeight: undefined } : own;
  return (
    <InsideText.Provider value>
      <RNText maxFontSizeMultiplier={1.25} {...rest} style={fitLine(flat)} />
    </InsideText.Provider>
  );
}
