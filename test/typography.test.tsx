jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { fonts, fs } from '../src/theme';
import { Splash } from '../src/ui/Splash';
import { fitLine, MIN_LINE, Text, type Variant } from '../src/ui/Text';
import { giveConsent, openApp, resetAll, SLOW } from './harness';

/** Line height as a share of the size; no line height at all means the font's own full line. */
const lineShare = (style: { fontSize?: number; lineHeight?: number }) =>
  style.lineHeight === undefined ? Infinity : style.lineHeight / (style.fontSize as number);

const variants: Variant[] = [
  'display', 'h1', 'h2', 'h3', 'label', 'body', 'bodyMed', 'bold', 'small', 'tiny', 'num', 'numSm',
];

test('every text style uses Inter, in the weights the app loads', async () => {
  await render(
    <>
      {variants.map((v) => (
        <Text key={v} v={v}>{`KSh 300 ${v}`}</Text>
      ))}
    </>,
  );
  for (const v of variants) {
    const style = StyleSheet.flatten(screen.getByText(`KSh 300 ${v}`).props.style);
    expect(Object.values(fonts)).toContain(style.fontFamily);
    expect(style.fontFamily).toMatch(/^Inter_(400Regular|500Medium|600SemiBold|700Bold)$/);
  }
  expect(Object.values(fonts).every((f) => /^Inter_/.test(f))).toBe(true);
});

test('lines are tall enough that the tails of g, y and p are not cut off', async () => {
  await render(
    <>
      {variants.map((v) => (
        <Text key={v} v={v}>{`gypq ${v}`}</Text>
      ))}
    </>,
  );
  for (const v of variants) {
    const style = StyleSheet.flatten(screen.getByText(`gypq ${v}`).props.style);
    if (style.lineHeight !== undefined) {
      // Inter's natural line is 1.21 times the size
      expect(style.lineHeight / (style.fontSize as number)).toBeGreaterThanOrEqual(1.21);
    }
  }
});

test('a bigger size set on one line brings its line height with it', async () => {
  await render(<Text style={{ fontSize: fs(38) }}>AXON big</Text>);
  const style = StyleSheet.flatten(screen.getByText('AXON big').props.style);
  expect(style.fontSize).toBe(38);
  // the body style's own 22 is not left behind: it would cut the letters off
  expect(style.lineHeight).toBeGreaterThanOrEqual(38 * MIN_LINE);
});

test('a line height written too tight is raised, and a roomy one is left alone', () => {
  expect(fitLine({ fontSize: 40, lineHeight: 30 }).lineHeight).toBe(50);
  expect(fitLine({ fontSize: 16, lineHeight: 23 }).lineHeight).toBe(23);
  expect(fitLine({ fontSize: 12, lineHeight: 23 }).lineHeight).toBe(23);
  expect(fitLine({ fontSize: 12 })).toEqual({ fontSize: 12 });
  expect(fitLine({ lineHeight: 10 })).toEqual({ lineHeight: 10 });
});

test('a small piece of text inside a big one does not bring its own line height', async () => {
  await render(
    <Text testID="price" style={{ fontSize: fs(30) }}>
      KSh 300
      <Text v="body">{' / kg'}</Text>
    </Text>,
  );
  const outer = StyleSheet.flatten(screen.getByTestId('price').props.style);
  expect(outer.lineHeight).toBeGreaterThanOrEqual((outer.fontSize as number) * MIN_LINE);
  // the body style's own 23 would shrink the big line, so the piece takes the line around it
  const inner = StyleSheet.flatten(screen.getByText('/ kg').props.style);
  expect(inner.lineHeight).toBeUndefined();
  expect(inner.fontFamily).toBe('Inter_400Regular');
});

test('the AXON name on the opening screen is not cut off', async () => {
  await render(<Splash />);
  const style = StyleSheet.flatten(screen.getByText('AXON').props.style);
  expect(lineShare(style)).toBeGreaterThanOrEqual(MIN_LINE);
});

test('the AXON name on the welcome screen is not cut off', async () => {
  await resetAll();
  await giveConsent();
  await openApp();
  await screen.findByText('How will you use AXON?', {}, SLOW);
  const style = StyleSheet.flatten(screen.getByText('AXON').props.style);
  expect(lineShare(style)).toBeGreaterThanOrEqual(MIN_LINE);
});

test('written sizes are used as they are, to the nearest half point', () => {
  expect(fs(14)).toBe(14);
  expect(fs(10.3)).toBe(10.5);
});
