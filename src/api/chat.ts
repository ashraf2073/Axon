import { PUSH_FUNCTION } from '../config';
import { callFunction } from '../lib/edge';
import { check } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { ChatDetail, ChatSummary } from '../types';

/**
 * A customer opens the chat with a business (one chat for each customer and business). The owner of a
 * business passes the customer too, to reach someone who ordered before chat existed.
 */
export async function openChat(storeId: string, customerId?: string | null): Promise<string> {
  return check(await supabase.rpc('axon_chat_open', { p_store: storeId, p_customer: customerId ?? null })) as string;
}

/** A customer's own chats, or the chats of one business (an owner passes the business). */
export async function listChats(storeId?: string | null): Promise<ChatSummary[]> {
  const res = await supabase.rpc('axon_chat_list', { p_store: storeId ?? null });
  return (check(res) ?? []) as ChatSummary[];
}

export async function chatUnread(): Promise<number> {
  const res = await supabase.rpc('axon_chat_unread');
  return Number(check(res) ?? 0);
}

/** The latest messages (oldest first). Pass `before` to get the ones before an earlier page. */
export async function loadChat(conversationId: string, before?: string | null, limit = 100): Promise<ChatDetail> {
  const res = await supabase.rpc('axon_chat_messages', {
    p_conversation: conversationId,
    p_before: before ?? null,
    p_limit: limit,
  });
  return check(res) as ChatDetail;
}

export async function sendChat(
  conversationId: string,
  body: string,
  opts: { kind?: 'text' | 'payment'; orderId?: string | null } = {},
): Promise<{ id: string; created_at: string }> {
  const res = await supabase.rpc('axon_chat_send', {
    p_conversation: conversationId,
    p_body: body,
    p_kind: opts.kind ?? 'text',
    p_order: opts.orderId ?? null,
  });
  return check(res) as { id: string; created_at: string };
}

/**
 * Tells the other person's phone about a message just sent. A failure here never stops the message:
 * it is already saved, and they will see it the next time they open the chat.
 */
export async function pushMessage(messageId: string): Promise<void> {
  try {
    await callFunction(PUSH_FUNCTION, { action: 'message', message_id: messageId });
  } catch {
    // not set up yet, or no connection: nothing to tell the sender
  }
}

export async function markChatRead(conversationId: string): Promise<void> {
  check(await supabase.rpc('axon_chat_mark_read', { p_conversation: conversationId }));
}

export async function deleteChatMessage(messageId: string): Promise<void> {
  check(await supabase.rpc('axon_chat_delete_message', { p_message: messageId }));
}

export async function reportChat(conversationId: string, reason: string, messageId?: string | null): Promise<void> {
  check(await supabase.rpc('axon_chat_report', { p_conversation: conversationId, p_reason: reason, p_message: messageId ?? null }));
}

export async function registerPushToken(token: string, platform: 'android' | 'ios'): Promise<void> {
  check(await supabase.rpc('axon_push_register', { p_token: token, p_platform: platform }));
}

export async function unregisterPushToken(token: string): Promise<void> {
  check(await supabase.rpc('axon_push_unregister', { p_token: token }));
}
