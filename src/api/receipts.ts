import { check } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { MyExport, PassResult, Receipt, ReceiptCheck, ShopProduct } from '../types';

/** The receipt of an order (buyer or shop) or of a counter sale (shop). */
export async function getReceipt(of: { orderId?: string | null; saleId?: string | null }): Promise<Receipt> {
  const res = await supabase.rpc('axon_receipt_get', { p_order: of.orderId ?? null, p_sale: of.saleId ?? null });
  return check(res) as Receipt;
}

export async function verifyReceipt(code: string): Promise<ReceiptCheck> {
  return check(await supabase.rpc('axon_receipt_verify', { p_code: code })) as ReceiptCheck;
}

export async function passReceipt(code: string, pin?: string): Promise<PassResult> {
  return check(await supabase.rpc('axon_receipt_pass', { p_code: code, p_pin: pin ?? null })) as PassResult;
}

export async function setGatePin(storeId: string, pin: string): Promise<void> {
  check(await supabase.rpc('axon_gate_set_pin', { p_store: storeId, p_pin: pin }));
}

export async function hasGatePin(storeId: string): Promise<boolean> {
  return check(await supabase.rpc('axon_gate_has_pin', { p_store: storeId })) === true;
}

export async function findByBarcode(storeId: string, code: string): Promise<ShopProduct | null> {
  return (check(await supabase.rpc('axon_shop_barcode', { p_store: storeId, p_code: code })) as ShopProduct | null) ?? null;
}

export async function addStock(storeId: string, items: { productId: string; qty: number }[]): Promise<void> {
  check(await supabase.rpc('axon_add_stock', { p_store: storeId, p_items: items.map((i) => ({ product_id: i.productId, qty: i.qty })) }));
}

export async function myExport(): Promise<MyExport> {
  return check(await supabase.rpc('axon_my_export')) as MyExport;
}
