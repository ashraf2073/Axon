/**
 * Stand-ins for expo-device and expo-notifications. A test decides what the phone allows and what
 * token Firebase would hand out, and afterwards looks at what the app asked for.
 */
type Listener = (r: unknown) => void;

export const phone = {
  isDevice: true,
  /** what the permission dialog would answer */
  permission: 'undetermined' as 'granted' | 'denied' | 'undetermined',
  canAskAgain: true,
  /** the token Firebase hands out; null means Firebase is not set up in this build */
  token: 'fcm-token-1234567890-abcdefghij' as string | null,
  channels: {} as Record<string, Record<string, unknown>>,
  asked: 0,
  handler: null as null | { handleNotification: (n: unknown) => Promise<Record<string, boolean>> },
  tapListeners: new Set<Listener>(),
  arrivalListeners: new Set<Listener>(),
  /** the notification that opened the app, if any */
  launchedBy: null as unknown,
};

export function resetPhone() {
  phone.isDevice = true;
  phone.permission = 'undetermined';
  phone.canAskAgain = true;
  phone.token = 'fcm-token-1234567890-abcdefghij';
  phone.channels = {};
  phone.asked = 0;
  phone.tapListeners.clear();
  phone.arrivalListeners.clear();
  phone.launchedBy = null;
}

/** A notification the person taps, or one that arrives while the app is open. */
export const notification = (data: Record<string, unknown>) => ({ request: { content: { title: 'Shop', body: 'Hello', data } } });
export const tap = (data: Record<string, unknown>) => phone.tapListeners.forEach((l) => l({ notification: notification(data) }));
export const arrive = (data: Record<string, unknown>) => phone.arrivalListeners.forEach((l) => l(notification(data)));

export const deviceModule = {
  get isDevice() {
    return phone.isDevice;
  },
};

const perms = () => ({ granted: phone.permission === 'granted', canAskAgain: phone.canAskAgain, status: phone.permission });

export const notificationsModule = {
  AndroidImportance: { MAX: 5, HIGH: 4, DEFAULT: 3 },
  AndroidNotificationVisibility: { PUBLIC: 1, PRIVATE: 0, SECRET: -1 },
  setNotificationHandler: (h: typeof phone.handler) => {
    phone.handler = h;
  },
  setNotificationChannelAsync: async (id: string, config: Record<string, unknown>) => {
    phone.channels[id] = config;
  },
  getPermissionsAsync: async () => perms(),
  requestPermissionsAsync: async () => {
    phone.asked += 1;
    if (phone.permission === 'undetermined') phone.permission = 'granted';
    return perms();
  },
  getDevicePushTokenAsync: async () => {
    if (!phone.token) throw new Error('Default FirebaseApp is not initialized in this process');
    return { type: 'android', data: phone.token };
  },
  getLastNotificationResponseAsync: async () => (phone.launchedBy ? { notification: phone.launchedBy } : null),
  addNotificationResponseReceivedListener: (l: Listener) => {
    phone.tapListeners.add(l);
    return { remove: () => phone.tapListeners.delete(l) };
  },
  addNotificationReceivedListener: (l: Listener) => {
    phone.arrivalListeners.add(l);
    return { remove: () => phone.arrivalListeners.delete(l) };
  },
};
