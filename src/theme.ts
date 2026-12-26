import { create } from 'zustand';

export type ThemeMode = 'dark' | 'light';

const dark = {
  bg: '#06060f',
  dk: '#0c0c18',
  card: '#11111c',
  card2: '#171724',
  border: '#1e1e2e',
  border2: '#28283c',
  blue: '#0057b8',
  blueLight: '#3390ff',
  blueDark: '#003d8a',
  pink: '#ff1f6e',
  pinkLight: '#ff6fa3',
  pinkDark: '#b5004d',
  text: '#f0f0fa',
  off: '#9898b8',
  muted: '#52526e',
  green: '#00cc88',
  amber: '#ffab00',
  red: '#ff3a52',
  purple: '#7c5cf6',
  white: '#ffffff',
};

export type Palette = Record<keyof typeof dark, string>;

const light: Palette = {
  bg: '#f3f4fa',
  dk: '#ffffff',
  card: '#ffffff',
  card2: '#eceef6',
  border: '#e1e4ef',
  border2: '#cdd2e2',
  blue: '#0057b8',
  blueLight: '#1a64d6',
  blueDark: '#003d8a',
  pink: '#e0115c',
  pinkLight: '#f0508a',
  pinkDark: '#a8003f',
  text: '#14141f',
  off: '#4a4a66',
  muted: '#6a6a84',
  green: '#0b8f63',
  amber: '#b86e00',
  red: '#d1233b',
  purple: '#6544e6',
  white: '#ffffff',
};

const PALETTES: Record<ThemeMode, Palette> = { dark, light };

let currentMode: ThemeMode = 'dark';

/**
 * The colours of the screen the person is looking at. Each one is read when it is used, so it
 * follows the dark/light switch. Styles that are built once (StyleSheet.create) must be written
 * with themed() below so they are built again after a switch.
 */
export const colors = {} as Readonly<Palette>;
for (const key of Object.keys(dark) as (keyof Palette)[]) {
  Object.defineProperty(colors, key, { get: () => PALETTES[currentMode][key], enumerable: true });
}

interface ThemeState {
  mode: ThemeMode;
}

/** Screens read this to know when to start again with the new colours. */
export const useThemeStore = create<ThemeState>(() => ({ mode: 'dark' }));

export function getThemeMode(): ThemeMode {
  return currentMode;
}

export function setThemeMode(mode: ThemeMode): void {
  if (mode !== 'dark' && mode !== 'light') return;
  currentMode = mode;
  useThemeStore.setState({ mode });
}

/** The current mode, as a hook (the screen redraws when it changes). */
export function useThemeMode(): ThemeMode {
  return useThemeStore((s) => s.mode);
}

/**
 * A set of styles (or any object that holds colours) that is built the first time it is used and
 * built again when the mode changes. Use it in place of a bare StyleSheet.create at the top of a file.
 */
export function themed<T extends object>(make: () => T): T {
  let cache: T | undefined;
  let builtFor: ThemeMode | undefined;
  const live = (): T => {
    if (!cache || builtFor !== currentMode) {
      cache = make();
      builtFor = currentMode;
    }
    return cache;
  };
  return new Proxy({} as T, {
    get: (_t, key) => (live() as Record<PropertyKey, unknown>)[key],
    has: (_t, key) => key in live(),
    ownKeys: () => Reflect.ownKeys(live()),
    getOwnPropertyDescriptor: (_t, key) => {
      const d = Reflect.getOwnPropertyDescriptor(live(), key);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}

/** Soft tinted backgrounds for badges and banners. */
export function tint(hex: string, alpha = 0.12): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * AXON uses Inter, a clean typeface made for business and screen use. It comes in four weights, so
 * headings are bold and body text is regular. Change the names here (and in App.tsx) to switch the
 * whole app to another typeface.
 */
export const fonts = {
  head: 'Inter_700Bold',
  headBold: 'Inter_700Bold',
  ui: 'Inter_500Medium',
  body: 'Inter_400Regular',
  bodyMed: 'Inter_500Medium',
  bodyBold: 'Inter_600SemiBold',
} as const;

/** Inter is drawn at a normal size, so the sizes written in the code are used as they are. */
export const FONT_SCALE = 1;
export const fs = (n: number): number => Math.round(n * FONT_SCALE * 2) / 2;

export const radius = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 } as const;

export const EXPENSE_CATEGORIES = [
  { key: 'Rent', label: 'Rent / Premises', color: '#7c5cf6' },
  { key: 'Wages', label: 'Wages / Salaries', color: '#3390ff' },
  { key: 'Stock', label: 'Stock / Goods Purchase', color: '#ff9f1c' },
  { key: 'Utilities', label: 'Utilities (water, electricity)', color: '#06d6a0' },
  { key: 'Transport', label: 'Transport / Delivery', color: '#ffd166' },
  { key: 'Maintenance', label: 'Maintenance / Repairs', color: '#ef476f' },
  { key: 'Insurance', label: 'Insurance', color: '#118ab2' },
  { key: 'Taxes', label: 'Taxes / Levies', color: '#e63946' },
  { key: 'Marketing', label: 'Marketing / Advertising', color: '#ff1f6e' },
  { key: 'Equipment', label: 'Equipment / Tools', color: '#8338ec' },
  { key: 'Other', label: 'Other', color: '#aaaaaa' },
] as const;

export function expenseColor(key: string): string {
  return EXPENSE_CATEGORIES.find((c) => c.key === key)?.color ?? '#aaaaaa';
}

export function expenseLabel(key: string): string {
  return EXPENSE_CATEGORIES.find((c) => c.key === key)?.label ?? key;
}
