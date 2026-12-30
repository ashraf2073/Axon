import { PUSH_FUNCTION, VERIFY_FUNCTION } from '../config';
import { callFunction } from '../lib/edge';
import { check } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { OrderStage } from '../types';

export type AdvanceResult = { status: 'ok' | 'bad_code' | 'locked' };

/** The shop moves an order forward. `code` is the delivery code the customer gives at the door. */
export async function advanceOrder(id: string, stage: Exclude<OrderStage, 'placed'>, code?: string): Promise<AdvanceResult> {
  return check(await supabase.rpc('axon_order_advance', { p_order: id, p_stage: stage, p_delivery_code: code || null })) as AdvanceResult;
}

export async function sendPaymentRef(orderId: string, ref: string, amount: number, name: string): Promise<{ status: 'ok' | 'used' }> {
  const res = await supabase.rpc('axon_order_payment_ref', { p_order: orderId, p_ref: ref, p_amount: amount, p_name: name });
  return check(res) as { status: 'ok' | 'used' };
}

/** The shop could not find the money: the buyer is told why and can send it again. */
export async function rejectPayment(orderId: string, note: string): Promise<void> {
  check(await supabase.rpc('axon_order_payment_reject', { p_order: orderId, p_note: note }));
}

export async function requestReturn(orderId: string, items: { itemId: string; qty: number }[], reason: string): Promise<void> {
  check(await supabase.rpc('axon_return_request', { p_order: orderId, p_items: items.map((i) => ({ item_id: i.itemId, qty: i.qty })), p_reason: reason }));
}

export async function decideReturn(id: string, approve: boolean, answer: string): Promise<void> {
  check(await supabase.rpc('axon_return_decide', { p_return: id, p_approve: approve, p_answer: answer }));
}

export async function refundReturn(id: string, restock: boolean): Promise<void> {
  check(await supabase.rpc('axon_return_refund', { p_return: id, p_restock: restock }));
}

/** Tells the other side's phone about an order. Never stops the work: the order is already saved. */
export async function nudgeOrder(orderId: string): Promise<void> {
  try {
    await callFunction(PUSH_FUNCTION, { action: 'order', order_id: orderId });
  } catch {
    // notifications are not set up, or there is no connection
  }
}

/**
 * Asks for the receipt of a paid order to be emailed. The server sends it once only. Returns whether it
 * has gone; when it has not, the hourly run tries again.
 */
export async function emailReceipt(orderId: string): Promise<boolean> {
  try {
    const out = await callFunction<{ sent?: boolean }>(VERIFY_FUNCTION, { action: 'receipt', order_id: orderId });
    return out?.sent === true;
  } catch {
    return false;
  }
}
