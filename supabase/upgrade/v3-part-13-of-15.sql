-- AXON database update (version 3), part 13 of 15. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- What is printed on a receipt. Not callable from the app.
create or replace function public.axon_receipt_json(r public.axon_receipts) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s public.axon_stores;
  o public.axon_orders;
  x public.axon_sales;
  v jsonb;
begin
  select * into s from public.axon_stores where id = r.store_id;
  v := jsonb_build_object('code', r.code, 'issued_at', r.created_at, 'passed_at', r.passed_at,
    'store_id', s.id, 'store_name', s.name, 'store_phone', s.phone, 'store_location', s.location);
  if r.order_id is not null then
    select * into o from public.axon_orders where id = r.order_id;
    return v || jsonb_build_object(
      'order_id', o.id, 'reference', o.code, 'customer_name', o.customer_name, 'customer_code', o.customer_code,
      'pay_method', o.pay_method, 'currency', o.currency, 'total', o.total, 'delivery_fee', o.delivery_fee,
      'status', case when o.status = 'cancelled' then 'cancelled' when o.payment_status = 'approved' then 'paid' else 'pending' end,
      'paid_at', o.payment_approved_at,
      'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'qty', i.qty, 'price', i.price) order by i.name)
                           from public.axon_order_items i where i.order_id = o.id), '[]'::jsonb));
  end if;
  select * into x from public.axon_sales where id = r.sale_id;
  return v || jsonb_build_object(
    'order_id', null, 'reference', x.txn_id, 'customer_name', x.customer, 'customer_code', '',
    'pay_method', null, 'currency', s.currency, 'total', x.total, 'delivery_fee', 0, 'status', 'paid', 'paid_at', x.sold_at,
    'items', jsonb_build_array(jsonb_build_object('name', x.product_name, 'unit', x.unit, 'qty', x.qty, 'price', x.unit_price)));
end $$;
revoke all on function public.axon_receipt_json(public.axon_receipts), public.axon_receipt_code(),
  public.axon_receipt_for_order() from public, anon, authenticated;

-- The receipt of an order (the buyer or the shop) or of a counter sale (the shop).
create or replace function public.axon_receipt_get(p_order uuid default null, p_sale uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.axon_receipts;
  o public.axon_orders;
  x public.axon_sales;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_order is not null then
    select * into o from public.axon_orders where id = p_order;
    if not found or not (coalesce(o.customer_id = auth.uid(), false) or public.axon_is_owner(o.store_id)) then
      raise exception 'Receipt not found';
    end if;
    select * into r from public.axon_receipts where order_id = o.id;
  else
    select * into x from public.axon_sales where id = p_sale;
    if not found or not public.axon_is_owner(x.store_id) then raise exception 'Receipt not found'; end if;
    -- a sale made from an order shares that order's receipt
    if x.order_id is not null then
      select * into r from public.axon_receipts where order_id = x.order_id;
    else
      insert into public.axon_receipts (code, store_id, sale_id)
      values (public.axon_receipt_code(), x.store_id, x.id)
      on conflict (sale_id) do nothing;
      select * into r from public.axon_receipts where sale_id = x.id;
    end if;
  end if;
  if r.id is null then raise exception 'Receipt not found'; end if;
  return public.axon_receipt_json(r);
end $$;

-- Anyone holding a receipt code can check it: this is what security at the door does.
create or replace function public.axon_receipt_verify(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r public.axon_receipts;
  v jsonb;
  v_owner boolean;
begin
  select * into r from public.axon_receipts where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then return jsonb_build_object('found', false); end if;
  v_owner := auth.uid() is not null and public.axon_is_owner(r.store_id);
  v := public.axon_receipt_json(r);
  if not v_owner then
    v := v || jsonb_build_object('customer_name', split_part(v ->> 'customer_name', ' ', 1), 'customer_code', '', 'order_id', null);
  end if;
  return jsonb_build_object('found', true, 'can_pass', v_owner and public.axon_standing(auth.uid()) = 'good', 'receipt', v);
end $$;

-- The shop may give its security a gate PIN, so they can mark a receipt as used without the owner's login.
create table if not exists public.axon_gate_pins (
  store_id uuid primary key references public.axon_stores (id) on delete cascade,
  pin_hash text not null,
  failed int not null default 0,
  locked_until timestamptz
);
alter table public.axon_gate_pins enable row level security;
revoke all on public.axon_gate_pins from public, anon, authenticated;

create or replace function public.axon_gate_set_pin(p_store uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if auth.uid() is null or not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  if coalesce(p_pin, '') = '' then
    delete from public.axon_gate_pins where store_id = p_store;
    return;
  end if;
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'Use 4 to 8 digits for the gate PIN'; end if;
  insert into public.axon_gate_pins (store_id, pin_hash) values (p_store, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)))
  on conflict (store_id) do update set pin_hash = excluded.pin_hash, failed = 0, locked_until = null;
end $$;

create or replace function public.axon_gate_has_pin(p_store uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  return exists (select 1 from public.axon_gate_pins where store_id = p_store);
end $$;

-- Marks a paid receipt as used at the exit, so the same one cannot walk goods out twice.
-- Wrong PINs are answered, not raised, so that the count of wrong tries is kept.
create or replace function public.axon_receipt_pass(p_code text, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.axon_receipts;
  g public.axon_gate_pins;
  v_status text;
begin
  select * into r from public.axon_receipts
   where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if not (auth.uid() is not null and public.axon_is_owner(r.store_id) and public.axon_standing(auth.uid()) = 'good') then
    select * into g from public.axon_gate_pins where store_id = r.store_id for update;
    if not found then return jsonb_build_object('status', 'no_pin'); end if;
    if g.locked_until is not null and g.locked_until > now() then return jsonb_build_object('status', 'locked'); end if;
    if g.pin_hash <> extensions.crypt(coalesce(p_pin, ''), g.pin_hash) then
      update public.axon_gate_pins
         set failed = case when failed >= 4 then 0 else failed + 1 end,
             locked_until = case when failed >= 4 then now() + interval '15 minutes' end
       where store_id = r.store_id;
      return jsonb_build_object('status', 'bad_pin');
    end if;
    update public.axon_gate_pins set failed = 0, locked_until = null where store_id = r.store_id;
  end if;
  v_status := public.axon_receipt_json(r) ->> 'status';
  if v_status = 'cancelled' then return jsonb_build_object('status', 'cancelled'); end if;
  if v_status <> 'paid' then return jsonb_build_object('status', 'unpaid'); end if;
  if r.passed_at is not null then return jsonb_build_object('status', 'already', 'passed_at', r.passed_at); end if;
  update public.axon_receipts set passed_at = now() where id = r.id returning * into r;
  return jsonb_build_object('status', 'passed', 'passed_at', r.passed_at);
end $$;

revoke all on function public.axon_receipt_get(uuid, uuid), public.axon_gate_set_pin(uuid, text),
  public.axon_gate_has_pin(uuid) from public, anon;
grant execute on function public.axon_receipt_get(uuid, uuid), public.axon_gate_set_pin(uuid, text),
  public.axon_gate_has_pin(uuid) to authenticated;
grant execute on function public.axon_receipt_verify(text), public.axon_receipt_pass(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Barcodes on items, and adding scanned stock.
-- ---------------------------------------------------------------------
alter table public.axon_products add column if not exists barcode text;
alter table public.axon_products drop constraint if exists axon_products_barcode_check;
alter table public.axon_products add constraint axon_products_barcode_check
  check (barcode is null or barcode ~ '^[A-Za-z0-9._-]{3,64}$');
create unique index if not exists axon_products_barcode_key
  on public.axon_products (store_id, barcode) where barcode is not null;

-- A customer scanning an item in a shop gets the same view of it as anywhere else (no stock number).
create or replace function public.axon_shop_barcode(p_store uuid, p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p public.axon_products;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  if not (public.axon_store_visible(p_store) or public.axon_is_owner(p_store)) then return null; end if;
  select * into p from public.axon_products where store_id = p_store and barcode = trim(p_code) and active;
  if not found then return null; end if;
  return public.axon_shop_item(p);
end $$;
