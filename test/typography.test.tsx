import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { fonts, fs } from '../src/theme';
import { Text, type Variant } from '../src/ui/Text';

const variants: Variant[] = [
  'display', 'h1', 'h2', 'h3', 'label', 'body', 'bodyMed', 'bold', 'small', 'tiny', 'num', 'numSm',
];

test('every text style uses Patrick Hand', async () => {
  await render(
    <>
      {variants.map((v) => (
        <Text key={v} v={v}>{`KSh 300 ${v}`}</Text>
      ))}
    </>,
  );
  for (const v of variants) {
    const style = StyleSheet.flatten(screen.getByText(`KSh 300 ${v}`).props.style);
    expect(style.fontFamily).toBe('PatrickHand_400Regular');
  }
  expect(new Set(Object.values(fonts))).toEqual(new Set(['PatrickHand_400Regular']));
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
      // Patrick Hand's natural line is 1.354 times the size
      expect(style.lineHeight / (style.fontSize as number)).toBeGreaterThanOrEqual(1.35);
    }
  }
});

test('written sizes are scaled up for this font', () => {
  expect(fs(14)).toBe(16);
  expect(fs(10)).toBe(11.5);
});
