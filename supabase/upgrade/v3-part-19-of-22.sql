-- AXON database update (version 3), part 19 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- ---------------------------------------------------------------------
-- Placing an order: a visitor is asked for no phone number, and nothing
-- is written in any chat.
-- ---------------------------------------------------------------------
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
  if not v_profile.walkin and char_length(v_phone) < 7 then raise exception 'Enter a valid phone number'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty';
  end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'Too many items in one order'; end if;
  -- stock is held from the moment of ordering, so one person cannot keep piling up orders nobody pays for
  if (select count(*) from public.axon_orders
       where customer_id = auth.uid() and store_id = p_store and status = 'placed' and payment_status = 'awaiting') >= 10 then
    raise exception 'You already have 10 orders here waiting for payment. Pay for one or cancel one first.';
  end if;

  -- People who joined in the shop collect their order there.
  v_fulfilment := case when v_profile.walkin then 'pickup' else coalesce(nullif(p_fulfilment, ''), 'pickup') end;
  if v_fulfilment not in ('pickup', 'delivery') then raise exception 'Choose pickup or delivery'; end if;
  if v_fulfilment = 'delivery' then
    if v_store.delivery_mode = 'none' then
      raise exception 'This business does not deliver. Please collect your order from the shop.';
    end if;
    if char_length(v_address) < 5 then raise exception 'Enter the place to deliver to'; end if;
    if v_store.delivery_pay = 'before' and p_pay_method = 'cash' then
      raise exception 'This shop asks for payment before delivery. Choose a way to pay now.';
    end if;
    if v_store.delivery_pay = 'on_delivery' and p_pay_method <> 'cash' then
      raise exception 'This shop is paid when the goods arrive. Choose pay on delivery.';
    end if;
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
  return v_order;
end $$;
drop function if exists public.axon_chat_order_note(uuid);

-- ---------------------------------------------------------------------
-- Following an order: the steps it goes through, proof of delivery,
-- payment codes and returns.
-- ---------------------------------------------------------------------
alter table public.axon_stores add column if not exists return_days int not null default 0;
alter table public.axon_stores add column if not exists return_note text not null default '';
alter table public.axon_stores drop constraint if exists axon_stores_return_check;
alter table public.axon_stores add constraint axon_stores_return_check
  check (return_days between 0 and 90 and char_length(return_note) <= 300);
grant insert (return_days, return_note) on public.axon_stores to authenticated;
grant update (return_days, return_note) on public.axon_stores to authenticated;

alter table public.axon_orders add column if not exists stage text not null default 'placed';
alter table public.axon_orders drop constraint if exists axon_orders_stage_check;
alter table public.axon_orders add constraint axon_orders_stage_check
  check (stage in ('placed', 'preparing', 'ready', 'out', 'done'));
alter table public.axon_orders add column if not exists pay_ref text not null default '';
-- the shop's return policy as it was on the day of the purchase
alter table public.axon_orders add column if not exists return_days int not null default 0;
-- what the buyer says they paid, for the shop to check against its own statement
alter table public.axon_orders add column if not exists pay_name text not null default '';
alter table public.axon_orders add column if not exists pay_amount numeric(14, 2);
alter table public.axon_orders add column if not exists pay_note text not null default '';
-- each shop says when deliveries are paid: before they leave, on arrival, or either
alter table public.axon_stores add column if not exists delivery_pay text not null default 'either';
alter table public.axon_stores drop constraint if exists axon_stores_delivery_pay_check;
alter table public.axon_stores add constraint axon_stores_delivery_pay_check
  check (delivery_pay in ('before', 'on_delivery', 'either'));
grant insert (delivery_pay) on public.axon_stores to authenticated;
grant update (delivery_pay) on public.axon_stores to authenticated;
-- true when this order had to be paid before it could be sent out
alter table public.axon_orders add column if not exists pay_first boolean not null default false;
-- one transaction message cannot pay for two orders
create unique index if not exists axon_orders_payref_idx
  on public.axon_orders (pay_method, pay_ref) where pay_ref <> '' and status <> 'cancelled';

create table if not exists public.axon_order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.axon_orders (id) on delete cascade,
  step text not null,
  note text not null default '',
  at timestamptz not null default now()
);
create unique index if not exists axon_order_events_once
  on public.axon_order_events (order_id, step) where step not in ('payment_sent', 'payment_rejected');
alter table public.axon_order_events enable row level security;
revoke all on public.axon_order_events from public, anon, authenticated;
grant select on public.axon_order_events to authenticated;
drop policy if exists axon_order_events_select on public.axon_order_events;
create policy axon_order_events_select on public.axon_order_events for select to authenticated using (
  exists (select 1 from public.axon_orders o
           where o.id = order_id and (o.customer_id = auth.uid() or public.axon_is_owner(o.store_id))));

-- Only the buyer can read the delivery code: the shop learns it at the door.
create table if not exists public.axon_delivery_codes (
  order_id uuid primary key references public.axon_orders (id) on delete cascade,
  code text not null,
  failed int not null default 0
);
alter table public.axon_delivery_codes enable row level security;
revoke all on public.axon_delivery_codes from public, anon, authenticated;
grant select (order_id, code) on public.axon_delivery_codes to authenticated;
drop policy if exists axon_delivery_codes_select on public.axon_delivery_codes;
create policy axon_delivery_codes_select on public.axon_delivery_codes for select to authenticated using (
  exists (select 1 from public.axon_orders o where o.id = order_id and o.customer_id = auth.uid()));
