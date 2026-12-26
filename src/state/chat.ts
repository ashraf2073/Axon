import { create } from 'zustand';
import { chatUnread } from '../api/chat';

/** How many chat messages are waiting for the person, for the badges. */
interface ChatBadge {
  unread: number;
  refresh: () => Promise<void>;
  clear: () => void;
}

export const useChatBadge = create<ChatBadge>((set) => ({
  unread: 0,
  refresh: async () => {
    try {
      set({ unread: await chatUnread() });
    } catch {
      // offline or not set up yet: keep the number that is showing
    }
  },
  clear: () => set({ unread: 0 }),
}));
