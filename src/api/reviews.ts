import { check } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { MyReview, ReviewableOrder, StoreReviews } from '../types';

/** Rates a business for an order (1 to 5 stars, and a few words if the customer wants). Sending again changes the review. */
export async function submitReview(
  orderId: string,
  rating: number,
  comment = '',
): Promise<{ id: string; rating_avg: number; rating_count: number }> {
  const res = await supabase.rpc('axon_review_submit', { p_order: orderId, p_rating: rating, p_comment: comment });
  return check(res) as { id: string; rating_avg: number; rating_count: number };
}

/** "Not now": the prompt for this order does not come back. */
export async function skipReview(orderId: string): Promise<void> {
  check(await supabase.rpc('axon_review_skip', { p_order: orderId }));
}

/** Completed orders the customer has not rated or put off yet. */
export async function reviewableOrders(): Promise<ReviewableOrder[]> {
  return (check(await supabase.rpc('axon_reviewable_orders')) ?? []) as ReviewableOrder[];
}

export async function myReviews(): Promise<MyReview[]> {
  return (check(await supabase.rpc('axon_my_reviews')) ?? []) as MyReview[];
}

export async function storeReviews(storeId: string, before?: string | null, limit = 30): Promise<StoreReviews> {
  const res = await supabase.rpc('axon_store_reviews', { p_store: storeId, p_limit: limit, p_before: before ?? null });
  return check(res) as StoreReviews;
}
