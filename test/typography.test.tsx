import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { Text, type Variant } from '../src/ui/Text';

const variants: Variant[] = [
  'display', 'h1', 'h2', 'h3', 'label', 'body', 'bodyMed', 'bold', 'small', 'tiny', 'num', 'numSm',
];

test('numbers are drawn with full-height (lining) figures in every text style', async () => {
  await render(
    <>
      {variants.map((v) => (
        <Text key={v} v={v}>{`KSh 300 ${v}`}</Text>
      ))}
    </>,
  );
  for (const v of variants) {
    const style = StyleSheet.flatten(screen.getByText(`KSh 300 ${v}`).props.style);
    expect(style.fontVariant).toEqual(['lining-nums']);
  }
});
