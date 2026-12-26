import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootParams } from './types';

export const navigationRef = createNavigationContainerRef<RootParams>();

let waiting: { conversationId: string; title: string } | null = null;

/** Opens a chat from outside any screen (a tapped notification). Waits if the app is still starting. */
export function openChatFromOutside(c: { conversationId: string; title: string }): void {
  if (navigationRef.isReady()) {
    waiting = null;
    navigationRef.navigate('Chat', { conversationId: c.conversationId, title: c.title });
  } else {
    waiting = c;
  }
}

/** Called when the navigation tree is ready, and again when someone signs in: opens a chat that was waiting. */
export function flushWaitingChat(): void {
  if (waiting && navigationRef.isReady()) openChatFromOutside(waiting);
}
