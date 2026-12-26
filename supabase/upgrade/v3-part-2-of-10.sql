-- AXON database update (version 3), part 2 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.

create or replace function public.axon_place_order(
  p_store uuid, p_items jsonb, p_pay_method text,
  p_name text, p_phone text, p_notes text default '',
  p_fulfilment text default 'pickup', p_address text default ''
) returns public.axon_orders
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_store public.axon_stores;
  v_profile public.axon_profiles;
  v_order public.axon_orders;
  v_item jsonb;
  v_prod public.axon_products;
  v_qty numeric;
  v_total numeric := 0;
  v_fee numeric := 0;
  v_fulfilment text;
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := trim(coalesce(p_phone, ''));
  v_address text := trim(coalesce(p_address, ''));
begin
  if auth.uid() is null then raise exception 'Sign in to place an order'; end if;
  select * into v_profile from public.axon_profiles where id = auth.uid() and role = 'customer';
  if not found then raise exception 'Only customer accounts can place orders'; end if;
  select * into v_store from public.axon_stores where id = p_store;
  if not found then raise exception 'Store not found'; end if;
  if p_pay_method is null or p_pay_method not in ('mpesa', 'cash', 'bank', 'card', 'airtel') then
    raise exception 'Choose a payment method';
  end if;
  if char_length(v_name) < 2 then raise exception 'Enter your name'; end if;
  if char_length(v_phone) < 7 then raise exception 'Enter a valid phone number'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty';
  end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'Too many items in one order'; end if;

  -- People who joined in the shop collect their order there.
  v_fulfilment := case when v_profile.walkin then 'pickup' else coalesce(nullif(p_fulfilment, ''), 'pickup') end;
  if v_fulfilment not in ('pickup', 'delivery') then raise exception 'Choose pickup or delivery'; end if;
  if v_fulfilment = 'delivery' then
    if v_store.delivery_mode = 'none' then
      raise exception 'This business does not deliver. Please collect your order from the shop.';
    end if;
    if char_length(v_address) < 5 then raise exception 'Enter the place to deliver to'; end if;
  else
    v_address := '';
  end if;

  insert into public.axon_orders
    (code, store_id, customer_id, customer_name, customer_phone, pay_method, notes, currency,
     fulfilment, delivery_address, customer_code, in_shop)
  values
    (public.axon_code('ORD'), p_store, auth.uid(), left(v_name, 80), left(v_phone, 30),
     p_pay_method, left(trim(coalesce(p_notes, '')), 500), v_store.currency,
     v_fulfilment, left(v_address, 300), coalesce(v_profile.customer_code, ''), v_profile.walkin)
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Invalid quantity'; end if;

    select * into v_prod from public.axon_products
     where id = (v_item ->> 'product_id')::uuid and store_id = p_store and active
     for update;
    if not found then raise exception 'An item in your cart is no longer available'; end if;

    if v_prod.track_stock then
      if v_prod.stock < v_qty then
        raise exception '% does not have enough in stock. Please lower the amount or remove it.', v_prod.name;
      end if;
      update public.axon_products set stock = stock - v_qty where id = v_prod.id;
    end if;

    insert into public.axon_order_items (order_id, product_id, name, unit, image_url, price, qty)
    values (v_order.id, v_prod.id, v_prod.name, v_prod.unit, v_prod.image_url, v_prod.price, v_qty);
    v_total := v_total + round(v_prod.price * v_qty, 2);
  end loop;

  if v_fulfilment = 'delivery' then
    v_fee := case v_store.delivery_mode
      when 'paid' then case when v_store.delivery_free_over > 0 and v_total >= v_store.delivery_free_over
                            then 0 else v_store.delivery_fee end
      else 0 end;
  end if;

  update public.axon_orders set total = v_total + v_fee, delivery_fee = v_fee
   where id = v_order.id returning * into v_order;
  -- the order opens the chat with the business and puts the ways to pay at the top of it
  perform public.axon_chat_order_note(v_order.id);
  return v_order;
end $$;

revoke all on function public.axon_place_order(uuid, jsonb, text, text, text, text, text, text) from public, anon;
grant execute on function public.axon_place_order(uuid, jsonb, text, text, text, text, text, text) to authenticated;

-- A cap on how often one internet address may use the in-shop sign-in (it is open to anyone, so it
-- needs one). The axon-walkin function calls this with the caller's address.
create table if not exists public.axon_walkin_hits (
  id bigint generated always as identity primary key,
  ip text not null,
  kind text not null check (kind in ('enter', 'new')),
  at timestamptz not null default now()
);
create index if not exists axon_walkin_hits_idx on public.axon_walkin_hits (ip, kind, at desc);
alter table public.axon_walkin_hits enable row level security;
revoke all on public.axon_walkin_hits from public, anon, authenticated;

create or replace function public.axon_walkin_hit(p_ip text, p_kind text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_limit int := case p_kind when 'new' then 15 else 60 end;
  v_n int;
begin
  delete from public.axon_walkin_hits where at < now() - interval '1 day';
  select count(*) into v_n from public.axon_walkin_hits
   where ip = coalesce(p_ip, '') and kind = p_kind and at > now() - interval '1 hour';
  if v_n >= v_limit then return false; end if;
  insert into public.axon_walkin_hits (ip, kind) values (coalesce(p_ip, ''), p_kind);
  return true;
end $$;
revoke all on function public.axon_walkin_hit(text, text) from public, anon, authenticated;
grant execute on function public.axon_walkin_hit(text, text) to service_role;

-- =====================================================================
-- Version 4: chat between customers and businesses, push notifications,
-- reports, and what the AXON administrators can read after a report.
--
-- Chats are NOT end-to-end encrypted, on purpose. Customers and businesses
-- read their own chats. The AXON administrators can read a chat (deleted
-- messages included) only after a report about it was filed and they
-- authorized it, and every read is written to an audit log.
-- =====================================================================

-- One conversation for each customer and business pair. Nobody reads these tables directly: the
-- app goes through the functions below, which check who is asking.
create table if not exists public.axon_conversations (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  customer_id uuid not null references public.axon_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  customer_read_at timestamptz not null default now(),
  store_read_at timestamptz not null default now(),
  unique (store_id, customer_id)
);
create index if not exists axon_conversations_customer_idx on public.axon_conversations (customer_id, last_message_at desc);
create index if not exists axon_conversations_store_idx on public.axon_conversations (store_id, last_message_at desc);

-- A message that is deleted is only hidden from the two people in the chat. The text stays, so a
-- report can still be looked into.
create table if not exists public.axon_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.axon_conversations (id) on delete cascade,
  sender_id uuid references auth.users (id) on delete set null,
  sender_role text not null check (sender_role in ('customer', 'owner', 'system')),
  kind text not null default 'text' check (kind in ('text', 'payment', 'order', 'system')),
  body text not null check (char_length(body) between 1 and 2000),
  order_id uuid references public.axon_orders (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  push_sent_at timestamptz
);
create index if not exists axon_messages_conv_idx on public.axon_messages (conversation_id, created_at desc);
create index if not exists axon_messages_sender_idx on public.axon_messages (sender_id, created_at desc);

create table if not exists public.axon_chat_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.axon_conversations (id) on delete cascade,
  reporter_id uuid references auth.users (id) on delete set null,
  reporter_role text not null check (reporter_role in ('customer', 'owner')),
  message_id uuid references public.axon_messages (id) on delete set null,
  reason text not null check (char_length(reason) between 5 and 1000),
  status text not null default 'open' check (status in ('open', 'authorized', 'dismissed', 'closed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decision_note text not null default '',
  closed_at timestamptz
);
-- one live report per person per chat, so a report cannot be used to flood the admins
create unique index if not exists axon_chat_reports_one_live
  on public.axon_chat_reports (conversation_id, reporter_id) where status in ('open', 'authorized');
create index if not exists axon_chat_reports_status_idx on public.axon_chat_reports (status, created_at desc);
