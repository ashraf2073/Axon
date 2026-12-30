-- AXON database update (version 3), part 21 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.

create policy axon_returns_select on public.axon_returns for select to authenticated using (
  exists (select 1 from public.axon_orders o
           where o.id = order_id and (o.customer_id = auth.uid() or public.axon_is_owner(o.store_id))));

alter table public.axon_expenses drop constraint if exists axon_expenses_category_check;
alter table public.axon_expenses add constraint axon_expenses_category_check check (category in (
  'Rent', 'Wages', 'Stock', 'Utilities', 'Transport', 'Maintenance',
  'Insurance', 'Taxes', 'Marketing', 'Equipment', 'Refunds', 'Other'));

create or replace function public.axon_return_request(p_order uuid, p_items jsonb, p_reason text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  i public.axon_order_items;
  v_item jsonb;
  v_qty numeric;
  v_back numeric;
  v_list jsonb := '[]'::jsonb;
  v_amount numeric := 0;
  v_done timestamptz;
  v_reason text := trim(coalesce(p_reason, ''));
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found or o.customer_id is distinct from auth.uid() then raise exception 'Order not found'; end if;
  if o.status <> 'complete' then raise exception 'You can ask for a return once you have the items'; end if;
  if o.return_days <= 0 then raise exception 'This shop did not offer returns when you bought this'; end if;
  select at into v_done from public.axon_order_events where order_id = o.id and step = 'done';
  if coalesce(v_done, o.updated_at) + make_interval(days => o.return_days) < now() then
    raise exception 'The % days for returning this order have passed', o.return_days;
  end if;
  if char_length(v_reason) < 5 then raise exception 'Say why you are returning it'; end if;
  if exists (select 1 from public.axon_returns where order_id = o.id and status in ('requested', 'approved')) then
    raise exception 'A return for this order is already open';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Choose what to return';
  end if;
  for v_item in select jsonb_build_object('item_id', x ->> 'item_id', 'qty', sum((x ->> 'qty')::numeric))
                  from jsonb_array_elements(p_items) x group by x ->> 'item_id' loop
    v_qty := (v_item ->> 'qty')::numeric;
    select * into i from public.axon_order_items where id = (v_item ->> 'item_id')::uuid and order_id = o.id;
    if not found or v_qty is null or v_qty <= 0 then raise exception 'Choose what to return'; end if;
    select coalesce(sum((y ->> 'qty')::numeric), 0) into v_back
      from public.axon_returns r, jsonb_array_elements(r.items) y
     where r.order_id = o.id and r.status = 'refunded' and y ->> 'item_id' = i.id::text;
    if v_qty + v_back > i.qty then raise exception 'You cannot return more % than you bought', i.name; end if;
    v_list := v_list || jsonb_build_array(jsonb_build_object('item_id', i.id, 'name', i.name, 'qty', v_qty, 'price', i.price));
    v_amount := v_amount + round(i.price * v_qty, 2);
  end loop;
  insert into public.axon_returns (order_id, items, amount, reason)
  values (o.id, v_list, v_amount, left(v_reason, 500)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.axon_return_decide(p_return uuid, p_approve boolean, p_answer text default '') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.axon_returns;
  v_store uuid;
  v_answer text := left(trim(coalesce(p_answer, '')), 500);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into r from public.axon_returns where id = p_return for update;
  if not found then raise exception 'Return not found'; end if;
  select store_id into v_store from public.axon_orders where id = r.order_id;
  if not public.axon_is_owner(v_store) then raise exception 'Not allowed'; end if;
  if r.status <> 'requested' then raise exception 'This return was already answered'; end if;
  if not coalesce(p_approve, false) and char_length(v_answer) < 5 then
    raise exception 'Tell the customer why you cannot take it back';
  end if;
  update public.axon_returns set status = case when p_approve then 'approved' else 'rejected' end,
         answer = v_answer, decided_at = now() where id = r.id;
end $$;

-- The goods are back and the shop has given the money back (AXON only records it).
create or replace function public.axon_return_refund(p_return uuid, p_restock boolean default true) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.axon_returns;
  o public.axon_orders;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into r from public.axon_returns where id = p_return for update;
  if not found then raise exception 'Return not found'; end if;
  select * into o from public.axon_orders where id = r.order_id;
  if not public.axon_is_owner(o.store_id) then raise exception 'Not allowed'; end if;
  if r.status <> 'approved' then raise exception 'Approve the return first'; end if;
  if coalesce(p_restock, false) then
    update public.axon_products p set stock = p.stock + x.qty
      from (select i.product_id, sum((y ->> 'qty')::numeric) as qty
              from jsonb_array_elements(r.items) y
              join public.axon_order_items i on i.id = (y ->> 'item_id')::uuid
             where i.product_id is not null group by i.product_id) x
     where p.id = x.product_id and p.track_stock;
  end if;
  if r.amount > 0 then
    insert into public.axon_expenses (store_id, category, description, payee, amount, spent_on)
    values (o.store_id, 'Refunds', 'Return on order ' || o.code, o.customer_name, r.amount, current_date);
  end if;
  -- a refunded receipt must not walk goods out of the door
  update public.axon_receipts set passed_at = coalesce(passed_at, now()) where order_id = o.id;
  update public.axon_returns set status = 'refunded', restocked = coalesce(p_restock, false), refunded_at = now()
   where id = r.id;
end $$;

-- Who to nudge about an order: the other side, once for each new state.
create table if not exists public.axon_order_pushes (
  order_id uuid not null references public.axon_orders (id) on delete cascade,
  key text not null,
  primary key (order_id, key)
);
alter table public.axon_order_pushes enable row level security;
revoke all on public.axon_order_pushes from public, anon, authenticated;

create or replace function public.axon_order_push_targets(p_order uuid, p_caller uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  s public.axon_stores;
  r public.axon_returns;
  v_key text;
  v_body text;
  v_to uuid;
  v_role text;
  v_tokens text[];
begin
  select * into o from public.axon_orders where id = p_order;
  if not found then return null; end if;
  select * into s from public.axon_stores where id = o.store_id;
  select * into r from public.axon_returns where order_id = o.id order by created_at desc limit 1;
  if p_caller is not distinct from o.customer_id then
    v_to := s.owner_id; v_role := 'owner';
    if r.id is not null and r.status = 'requested' then
      v_key := 'return:' || r.id; v_body := 'A return was requested on order ' || o.code;
    elsif o.status = 'cancelled' then
      v_key := 'cancelled'; v_body := 'Order ' || o.code || ' was cancelled by the customer';
    elsif o.pay_ref <> '' and o.payment_status <> 'approved' then
      v_key := 'ref:' || (select count(*) from public.axon_order_events where order_id = o.id and step = 'payment_sent');
      v_body := 'Check a payment for order ' || o.code;
    else
      v_key := 'new'; v_body := 'New order ' || o.code;
    end if;
  elsif p_caller = s.owner_id and o.customer_id is not null then
    v_to := o.customer_id; v_role := 'customer';
    if r.id is not null then
      v_key := 'return:' || r.id || ':' || r.status;
      v_body := 'Your return on order ' || o.code || case r.status
        when 'approved' then ' was approved' when 'rejected' then ' was declined'
        when 'refunded' then ' was refunded' else ' was received' end;
    elsif o.pay_note <> '' and o.payment_status <> 'approved' and o.status = 'placed' then
      v_key := 'rejected:' || (select count(*) from public.axon_order_events where order_id = o.id and step = 'payment_rejected');
      v_body := 'Order ' || o.code || ': the shop could not confirm your payment';
    else
      v_key := o.status || ':' || o.stage || ':' || o.payment_status;
      v_body := 'Order ' || o.code || case
        when o.status = 'cancelled' then ' was cancelled by the shop'
        when o.status = 'complete' then case when o.fulfilment = 'delivery' then ' was delivered' else ' was collected' end
        when o.stage = 'out' then ' is on its way'
        when o.stage = 'ready' then ' is ready for pickup'
        when o.stage = 'preparing' then ' is being prepared'
        when o.payment_status = 'approved' then ': payment confirmed'
        else ' was updated' end;
    end if;
  else
    return null;
  end if;
  insert into public.axon_order_pushes (order_id, key) values (o.id, v_key) on conflict do nothing;
  if not found then return null; end if;
  select coalesce(array_agg(token), '{}') into v_tokens from public.axon_push_tokens where user_id = v_to;
  return jsonb_build_object('tokens', to_jsonb(v_tokens), 'title', left(s.name, 80), 'body', v_body,
    'order_id', o.id, 'store_id', s.id, 'role', v_role);
end $$;
