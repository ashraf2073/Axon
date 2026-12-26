import AsyncStorage from '@react-native-async-storage/async-storage';
import { getThemeMode, setThemeMode, type ThemeMode } from '../theme';

const KEY = 'axon.theme.v1';

/** Reads the saved dark/light choice (dark when nothing was saved) and applies it. */
export async function loadThemePref(): Promise<ThemeMode> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw === 'light' || raw === 'dark') {
      setThemeMode(raw);
      return raw;
    }
  } catch {
    // keep the default
  }
  return getThemeMode();
}

/** Switches the whole app and remembers the choice for next time. */
export async function chooseTheme(mode: ThemeMode): Promise<void> {
  setThemeMode(mode);
  try {
    await AsyncStorage.setItem(KEY, mode);
  } catch {
    // the choice still applies until the app is closed
  }
}

export function flipTheme(): Promise<void> {
  return chooseTheme(getThemeMode() === 'dark' ? 'light' : 'dark');
}
