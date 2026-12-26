jest.mock('../src/config', () => ({ ...jest.requireActual('../src/config'), IS_CONFIGURED: true }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { loadThemePref } from '../src/state/themePref';
import { colors, getThemeMode, setThemeMode, themed } from '../src/theme';
import { Text } from '../src/ui/Text';
import { ThemeToggle } from '../src/ui/ThemeToggle';
import { seedWorld } from './fakeBackend';
import { act, giveConsent, loginAs, openApp, resetAll, screen, SLOW, waitFor } from './harness';

beforeEach(resetAll);

/** WCAG contrast ratio between two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('the colours follow the mode, and styles built from them are built again after a switch', () => {
  const styles = themed(() => StyleSheet.create({ box: { backgroundColor: colors.bg, borderColor: colors.border } }));
  expect(getThemeMode()).toBe('dark');
  const darkBg = colors.bg;
  expect(styles.box.backgroundColor).toBe(darkBg);
  setThemeMode('light');
  expect(colors.bg).not.toBe(darkBg);
  expect(styles.box.backgroundColor).toBe(colors.bg);
  setThemeMode('dark');
  expect(styles.box.backgroundColor).toBe(darkBg);
  // anything else is ignored
  setThemeMode('sepia' as never);
  expect(getThemeMode()).toBe('dark');
});

test('text is easy to read in both modes', () => {
  for (const mode of ['dark', 'light'] as const) {
    setThemeMode(mode);
    for (const surface of [colors.bg, colors.card]) {
      expect(contrast(colors.text, surface)).toBeGreaterThanOrEqual(7);
      expect(contrast(colors.off, surface)).toBeGreaterThanOrEqual(4.5);
      for (const accent of [colors.blueLight, colors.pink, colors.green, colors.red, colors.amber]) {
        expect(contrast(accent, surface)).toBeGreaterThanOrEqual(3);
      }
    }
  }
  setThemeMode('light');
  expect(contrast(colors.muted, colors.bg)).toBeGreaterThanOrEqual(4);
});

test('the same text shows in the new colour after a switch', async () => {
  await render(<Text testID="t">Hello</Text>);
  const darkText = StyleSheet.flatten(screen.getByTestId('t').props.style).color;
  setThemeMode('light');
  await render(<Text testID="t2">Hello</Text>);
  expect(StyleSheet.flatten(screen.getByTestId('t2').props.style).color).not.toBe(darkText);
});

test('the toggle switches the mode and remembers it', async () => {
  await render(<ThemeToggle />);
  expect(screen.getByText('Dark')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Dark mode'));
  expect(getThemeMode()).toBe('light');
  await waitFor(async () => expect(await AsyncStorage.getItem('axon.theme.v1')).toBe('light'));
  expect(await screen.findByText('Light')).toBeTruthy();

  await act(async () => setThemeMode('dark'));
  await act(async () => {
    expect(await loadThemePref()).toBe('light');
  });
  expect(getThemeMode()).toBe('light');
});

test('a business owner opens the glass side tab, sees the business, and switches to light without losing the screen', async () => {
  const w = seedWorld();
  await giveConsent();
  loginAs(w.owner.id);
  await openApp();
  await screen.findByText('Profit, all time', {}, SLOW);

  await fireEvent.press(screen.getAllByLabelText('Open business menu for Mama Njeri Farm')[0]);
  await screen.findByLabelText('Close menu', {}, SLOW);
  for (const label of ['Home', 'Stock', 'Sales', 'Costs', 'Profit', 'Orders', 'Businesses', 'More']) {
    expect(screen.getAllByLabelText(label).length).toBeGreaterThan(0);
  }

  await fireEvent.press(screen.getByLabelText('Dark mode'));
  expect(getThemeMode()).toBe('light');
  // the same screen is still there
  await screen.findByText('Profit, all time', {}, SLOW);
  expect(screen.queryByText('How will you use AXON?')).toBeNull();
});
