import { create } from 'zustand';
import { chatUnread } from '../api/chat';

/** How often an open chat and the chat list look for new messages, in milliseconds. Tests change these. */
export const chatTiming = { chatMs: 4000, listMs: 8000 };

/** How many chat messages are waiting for the person, for the badges. */
interface ChatBadge {
  unread: number;
  /** Counts up each time a chat notification arrives, with the chat it was for, so open screens refresh at once. */
  nudge: { conversationId: string | null; n: number };
  refresh: () => Promise<void>;
  ping: (conversationId: string | null) => void;
  clear: () => void;
}

export const useChatBadge = create<ChatBadge>((set) => ({
  unread: 0,
  nudge: { conversationId: null, n: 0 },
  ping: (conversationId) => set((s) => ({ nudge: { conversationId, n: s.nudge.n + 1 } })),
  refresh: async () => {
    try {
      set({ unread: await chatUnread() });
    } catch {
      // offline or not set up yet: keep the number that is showing
    }
  },
  clear: () => set({ unread: 0 }),
}));
