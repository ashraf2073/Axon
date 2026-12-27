import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { registerPushToken, unregisterPushToken } from '../api/chat';

/** The notification channel for chat. It is made with the highest importance so Android shows it as a pop-up with sound. */
export const CHAT_CHANNEL = 'chat';
const TOKEN_KEY = 'axon.push.token.v1';

export type PushState = 'on' | 'denied' | 'unavailable';

let activeChat: string | null = null;
let registered: string | null = null;
let configured = false;

/** The chat on screen right now: its messages are not shown again as notifications. */
export function setActiveChat(id: string | null): void {
  activeChat = id;
}

/** What a tapped notification should open, or null when it is not a chat message. */
export function chatFromNotification(data: Record<string, unknown> | null | undefined): { conversationId: string; title: string } | null {
  if (!data || data.type !== 'chat' || typeof data.conversation_id !== 'string') return null;
  return { conversationId: data.conversation_id, title: typeof data.title === 'string' ? data.title : '' };
}

/** Call once when the app starts: tells Android how to show a message that arrives while AXON is open. */
export function configureNotifications(): void {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const same = activeChat !== null && n.request.content.data?.conversation_id === activeChat;
      return { shouldShowAlert: !same, shouldShowBanner: !same, shouldShowList: !same, shouldPlaySound: !same, shouldSetBadge: false };
    },
  });
}

async function makeChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHAT_CHANNEL, {
    name: 'Chat messages',
    description: 'Messages between customers and businesses',
    importance: Notifications.AndroidImportance.MAX,
    sound: 'default',
    enableVibrate: true,
    vibrationPattern: [0, 250, 250, 250],
    enableLights: true,
    lightColor: '#FF2D78',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    showBadge: true,
  });
}

/**
 * Asks for permission (once), makes the loud chat channel, and tells the database which phone to
 * nudge. Never throws: without Firebase set up the app simply works without notifications.
 */
export async function enablePush(): Promise<PushState> {
  try {
    if (Platform.OS !== 'android' || !Device.isDevice) return 'unavailable';
    await makeChannel();
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return 'denied';
    const token = (await Notifications.getDevicePushTokenAsync()).data;
    if (typeof token !== 'string' || token.length < 20) return 'unavailable';
    // every time: the same phone can be used by another account after a login that ended on its own
    await registerPushToken(token, 'android');
    registered = token;
    await AsyncStorage.setItem(TOKEN_KEY, token).catch(() => undefined);
    return 'on';
  } catch {
    // Firebase is not set up in this build, or there is no connection right now
    return 'unavailable';
  }
}

/** Stops this phone being told about the account that is about to log out. Never throws. */
export async function disablePush(): Promise<void> {
  try {
    const token = registered ?? (await AsyncStorage.getItem(TOKEN_KEY));
    registered = null;
    await AsyncStorage.removeItem(TOKEN_KEY).catch(() => undefined);
    if (token) await unregisterPushToken(token);
  } catch {
    // offline: the phone is told about nothing it cannot show anyway, and a dead token is cleaned up later
  }
}

/** Runs `onChat` when a notification is tapped, also when it is the one that opened the app. Returns a stop function. */
export function listenForTaps(onChat: (c: { conversationId: string; title: string }) => void): () => void {
  const handle = (r: Notifications.NotificationResponse | null) => {
    const c = chatFromNotification(r?.notification.request.content.data as Record<string, unknown> | undefined);
    if (c) onChat(c);
  };
  void Notifications.getLastNotificationResponseAsync().then(handle).catch(() => undefined);
  const sub = Notifications.addNotificationResponseReceivedListener(handle);
  return () => sub.remove();
}

/**
 * Runs `onMessage` with the notification's data when one arrives while the app is open, so the badge
 * and the open chat can refresh at once. It also fires for a message the handler chose not to show.
 */
export function listenForArrivals(onMessage: (data: Record<string, unknown>) => void): () => void {
  const sub = Notifications.addNotificationReceivedListener((n) => {
    onMessage((n?.request?.content?.data as Record<string, unknown> | undefined) ?? {});
  });
  return () => sub.remove();
}
