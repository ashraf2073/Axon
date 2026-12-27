import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { DarkTheme, DefaultTheme, NavigationContainer, type NavigationState, type PartialState, type Theme } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IS_CONFIGURED } from './src/config';
import { configureNotifications, enablePush, listenForArrivals, listenForTaps } from './src/lib/push';
import { flushWaitingChat, navigationRef, openChatFromOutside } from './src/nav/ref';
import { RootNavigator } from './src/nav/RootNavigator';
import { useChatBadge } from './src/state/chat';
import { useStanding } from './src/state/standing';
import { usePrefs } from './src/state/prefs';
import { useSession } from './src/state/session';
import { useOfflineSync } from './src/state/sync';
import { loadThemePref } from './src/state/themePref';
import { useUpdate } from './src/state/update';
import { colors, useThemeMode, type ThemeMode } from './src/theme';
import { Splash } from './src/ui/Splash';
import { ToastHost } from './src/ui/Toast';
import { UpdateNotice } from './src/ui/UpdateNotice';

// Keep the native splash up until the fonts are ready, so there is no flash of plain text.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

// How a chat message is shown when it arrives while AXON is open.
configureNotifications();

/**
 * Keeps the unread-chat number fresh, nudges owners to allow notifications, and opens the right chat
 * when a notification is tapped. Draws nothing.
 */
function ChatWatcher() {
  const uid = useSession((s) => s.profile?.id);
  const owner = useSession((s) => s.profile?.role === 'owner');
  const offline = useSession((s) => s.fromCache);
  const refresh = useChatBadge((s) => s.refresh);

  useEffect(() => listenForTaps(openChatFromOutside), []);

  useEffect(() => {
    if (!uid || offline) return;
    void refresh();
    const poll = setInterval(() => void refresh(), 20000);
    const stop = listenForArrivals((data) => {
      void refresh();
      // a screen that shows chats reloads now instead of waiting for its next check
      if (data.type === 'chat') useChatBadge.getState().ping(typeof data.conversation_id === 'string' ? data.conversation_id : null);
    });
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') void refresh();
    });
    // a tapped notification that arrived before sign-in opens now
    const open = setTimeout(flushWaitingChat, 400);
    return () => {
      clearInterval(poll);
      clearTimeout(open);
      stop();
      app.remove();
    };
  }, [uid, offline, refresh]);

  // a business owner always wants to hear from customers; customers are asked when they order or open a chat
  useEffect(() => {
    if (uid && owner && !offline) void enablePush();
  }, [uid, owner, offline]);

  return null;
}

/** Asks again how the account stands: when the app comes back, and every minute, so a new action shows soon. */
function StandingWatcher() {
  const uid = useSession((s) => s.profile?.id);
  const offline = useSession((s) => s.fromCache);
  const refresh = useStanding((s) => s.refresh);
  useEffect(() => {
    if (!uid || offline) return;
    const poll = setInterval(() => void refresh(), 60000);
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active') void refresh();
    });
    return () => {
      clearInterval(poll);
      app.remove();
    };
  }, [uid, offline, refresh]);
  return null;
}

/** The navigation colours for the mode on screen (read when the mode changes, not at start-up). */
function navThemeFor(mode: ThemeMode): Theme {
  const base = mode === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      background: colors.bg,
      card: colors.dk,
      border: colors.border,
      text: colors.text,
      primary: colors.pink,
      notification: colors.pink,
    },
  };
}

/** The AXON splash always shows for at least this long when the app opens. */
const MIN_SPLASH_MS = 1600;

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const [minElapsed, setMinElapsed] = useState(false);
  const [themeLoaded, setThemeLoaded] = useState(false);
  const mode = useThemeMode();
  // where the person was, so switching dark/light puts them back on the same screen
  const navState = useRef<NavigationState | PartialState<NavigationState> | undefined>(undefined);
  const prefsLoaded = usePrefs((s) => s.loaded);
  const sessionReady = useSession((s) => s.ready);

  useEffect(() => {
    const t = setTimeout(() => setMinElapsed(true), MIN_SPLASH_MS);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    void usePrefs.getState().load();
    void loadThemePref().finally(() => setThemeLoaded(true));
  }, []);

  useEffect(() => {
    if (!IS_CONFIGURED) return;
    return useSession.getState().init();
  }, []);

  useOfflineSync(IS_CONFIGURED);

  // tell people when a newer build is ready: once the app is open, and when they come back to it
  useEffect(() => {
    void useUpdate.getState().check();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') void useUpdate.getState().check();
    });
    return () => sub.remove();
  }, []);

  const fontsDone = fontsLoaded || !!fontError;
  useEffect(() => {
    if (fontsDone) void SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsDone]);

  if (!fontsDone) return null;

  const booting = !minElapsed || !prefsLoaded || !themeLoaded || (IS_CONFIGURED && !sessionReady);

  return (
    <SafeAreaProvider key={mode}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      {booting ? (
        <Splash />
      ) : (
        <NavigationContainer
          ref={navigationRef}
          onReady={flushWaitingChat}
          theme={navThemeFor(mode)}
          initialState={navState.current}
          onStateChange={(st) => {
            navState.current = st;
          }}
        >
          <RootNavigator />
        </NavigationContainer>
      )}
      <ToastHost />
      {booting ? null : <ChatWatcher />}
      {booting ? null : <StandingWatcher />}
      {booting ? null : <UpdateNotice />}
    </SafeAreaProvider>
  );
}
