-- AXON database update (version 7), part 1 of 10. Only if version 6 is already in.
-- When this part says Success, open the next one.

-- =====================================================================
-- Version 7: receipts with a unique ID, barcodes on items, message
-- status (sent, delivered, seen) and "download my data".
-- =====================================================================

-- ---------------------------------------------------------------------
-- Receipts. Every order gets one the moment it is placed. The code on it
-- is long and random, so a receipt cannot be guessed or made up. What a
-- scan shows (paid or not) is always read live from the order.
-- ---------------------------------------------------------------------
create table if not exists public.axon_receipts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{12}$'),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  order_id uuid unique references public.axon_orders (id) on delete cascade,
  sale_id uuid unique references public.axon_sales (id) on delete cascade,
  created_at timestamptz not null default now(),
  passed_at timestamptz,
  check (num_nonnulls(order_id, sale_id) = 1)
);
alter table public.axon_receipts enable row level security;
revoke all on public.axon_receipts from public, anon, authenticated;

create or replace function public.axon_receipt_code() returns text
language plpgsql volatile set search_path = public, extensions, pg_temp as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(12);
  v text := '';
  i int;
begin
  for i in 0..11 loop
    v := v || substr(alphabet, 1 + (get_byte(v_bytes, i) % 32), 1);
  end loop;
  return v;
end $$;

create or replace function public.axon_receipt_for_order() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.axon_receipts (code, store_id, order_id)
  values (public.axon_receipt_code(), new.store_id, new.id)
  on conflict (order_id) do nothing;
  return new;
end $$;
drop trigger if exists axon_orders_receipt on public.axon_orders;
create trigger axon_orders_receipt after insert on public.axon_orders
  for each row execute function public.axon_receipt_for_order();

insert into public.axon_receipts (code, store_id, order_id, created_at)
select public.axon_receipt_code(), o.store_id, o.id, o.created_at from public.axon_orders o
 where not exists (select 1 from public.axon_receipts r where r.order_id = o.id);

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
      'pay_ref', case when o.payment_status = 'approved' then o.pay_ref else '' end,
      'pay_name', case when o.payment_status = 'approved' then o.pay_name else '' end,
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
    v := v || jsonb_build_object('customer_name', split_part(v ->> 'customer_name', ' ', 1), 'customer_code', '', 'order_id', null, 'pay_ref', '', 'pay_name', '');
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
