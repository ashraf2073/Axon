-- AXON database update (version 3), part 20 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


create or replace function public.axon_order_stage() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    select return_days, delivery_pay = 'before' and new.fulfilment = 'delivery'
      into new.return_days, new.pay_first from public.axon_stores where id = new.store_id;
    new.return_days := coalesce(new.return_days, 0);
    new.pay_first := coalesce(new.pay_first, false);
  end if;
  if new.status = 'complete' then new.stage := 'done'; end if;
  if tg_op = 'UPDATE' then
    if new.pay_first and old.payment_status <> 'approved' and new.status <> 'cancelled'
       and ((new.stage in ('out', 'done') and old.stage not in ('out', 'done'))
            or (new.status = 'complete' and old.status <> 'complete')) then
      raise exception 'Confirm the payment first. This order is paid before delivery.';
    end if;
    if new.payment_status = 'approved' then new.pay_note := ''; end if;
  end if;
  return new;
end $$;
drop trigger if exists axon_orders_stage on public.axon_orders;
create trigger axon_orders_stage before insert or update on public.axon_orders
  for each row execute function public.axon_order_stage();

-- Every step is written down as it happens, whichever screen caused it.
create or replace function public.axon_order_trail() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into public.axon_order_events (order_id, step, at) values (new.id, 'placed', new.created_at) on conflict do nothing;
    if new.fulfilment = 'delivery' then
      insert into public.axon_delivery_codes (order_id, code)
      values (new.id, lpad((('x' || encode(extensions.gen_random_bytes(3), 'hex'))::bit(24)::int % 1000000)::text, 6, '0'))
      on conflict do nothing;
    end if;
    return new;
  end if;
  if new.payment_status = 'approved' and old.payment_status is distinct from 'approved' then
    insert into public.axon_order_events (order_id, step) values (new.id, 'paid') on conflict do nothing;
  end if;
  if new.stage <> 'placed' and new.stage <> old.stage then
    insert into public.axon_order_events (order_id, step) values (new.id, new.stage) on conflict do nothing;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    insert into public.axon_order_events (order_id, step) values (new.id, 'cancelled') on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists axon_orders_trail on public.axon_orders;
create trigger axon_orders_trail after insert or update on public.axon_orders
  for each row execute function public.axon_order_trail();

-- Orders made before this version get the steps we know about.
insert into public.axon_order_events (order_id, step, at)
select id, 'placed', created_at from public.axon_orders on conflict do nothing;
insert into public.axon_order_events (order_id, step, at)
select id, 'paid', payment_approved_at from public.axon_orders where payment_approved_at is not null on conflict do nothing;
insert into public.axon_order_events (order_id, step, at)
select id, 'done', updated_at from public.axon_orders where status = 'complete' on conflict do nothing;
update public.axon_orders set stage = 'done' where status = 'complete' and stage <> 'done';

-- The shop moves an order forward. Steps may be skipped, never undone.
-- A wrong delivery code is answered, not raised, so that wrong tries are counted.
create or replace function public.axon_order_advance(p_order uuid, p_stage text, p_delivery_code text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  d public.axon_delivery_codes;
  v_code text := regexp_replace(coalesce(p_delivery_code, ''), '[^0-9]', '', 'g');
  v_note text := '';
  v_order_of constant text[] := array['placed', 'preparing', 'ready', 'out', 'done'];
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if not public.axon_is_owner(o.store_id) then raise exception 'Not allowed'; end if;
  if o.status in ('complete', 'cancelled') then raise exception 'This order is already closed'; end if;
  if p_stage is null or p_stage not in ('preparing', 'ready', 'out', 'done') then raise exception 'Unknown step'; end if;
  if (p_stage = 'ready' and o.fulfilment = 'delivery') or (p_stage = 'out' and o.fulfilment <> 'delivery') then
    raise exception 'That step does not fit this order';
  end if;
  if array_position(v_order_of, p_stage) <= array_position(v_order_of, o.stage) then
    raise exception 'This order is already past that step';
  end if;

  if p_stage <> 'done' then
    update public.axon_orders set stage = p_stage, status = 'processing' where id = o.id;
    return jsonb_build_object('status', 'ok');
  end if;

  if o.fulfilment = 'delivery' then
    select * into d from public.axon_delivery_codes where order_id = o.id for update;
    if found and v_code <> '' then
      if d.failed >= 5 then return jsonb_build_object('status', 'locked'); end if;
      if d.code <> v_code then
        update public.axon_delivery_codes set failed = failed + 1 where order_id = o.id;
        return jsonb_build_object('status', 'bad_code');
      end if;
      v_note := 'Confirmed with the delivery code';
    else
      v_note := 'Marked by the shop without the delivery code';
    end if;
  end if;
  perform public.axon_set_order_status(o.id, 'complete');
  update public.axon_order_events set note = v_note where order_id = o.id and step = 'done';
  return jsonb_build_object('status', 'ok');
end $$;

-- The buyer types in the code, amount and name from their payment, so the shop can match it.
create or replace function public.axon_order_payment_ref(p_order uuid, p_ref text, p_amount numeric, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '[^A-Za-z0-9]', '', 'g'));
  v_name text := left(trim(coalesce(p_name, '')), 80);
  v_amount numeric := round(p_amount, 2);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found or o.customer_id is distinct from auth.uid() then raise exception 'Order not found'; end if;
  if o.status = 'cancelled' or o.payment_status = 'approved' then
    raise exception 'This order does not need a payment code';
  end if;
  -- "cash" on a delivery means pay on arrival, which may still be by phone at the door
  if o.pay_method = 'cash' and o.fulfilment <> 'delivery' then raise exception 'Cash payments have no transaction code'; end if;
  if char_length(v_ref) < 8 or char_length(v_ref) > 30 or v_ref !~ '[0-9]' then
    raise exception 'Enter the transaction code from your payment message';
  end if;
  if v_amount is null or v_amount <= 0 or v_amount >= 1000000000000 then raise exception 'Enter the amount you paid'; end if;
  if char_length(v_name) < 2 then raise exception 'Enter the name you paid with'; end if;
  begin
    update public.axon_orders set pay_ref = v_ref, pay_amount = v_amount, pay_name = v_name, pay_note = '' where id = o.id;
  exception when unique_violation then
    return jsonb_build_object('status', 'used');
  end;
  insert into public.axon_order_events (order_id, step, note) values (o.id, 'payment_sent', v_ref || ', ' || v_amount);
  return jsonb_build_object('status', 'ok');
end $$;

-- The shop looked and could not find that money. The buyer is told why and can send it again.
create or replace function public.axon_order_payment_reject(p_order uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  v_note text := left(trim(coalesce(p_note, '')), 300);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if not public.axon_is_owner(o.store_id) then raise exception 'Not allowed'; end if;
  if o.status = 'cancelled' or o.payment_status = 'approved' or o.pay_ref = '' then
    raise exception 'There is no payment waiting to be checked';
  end if;
  if char_length(v_note) < 5 then raise exception 'Tell the customer what is wrong'; end if;
  update public.axon_orders set pay_ref = '', pay_amount = null, pay_note = v_note where id = o.id;
  insert into public.axon_order_events (order_id, step, note) values (o.id, 'payment_rejected', o.pay_ref || ': ' || v_note);
end $$;

create table if not exists public.axon_returns (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.axon_orders (id) on delete cascade,
  items jsonb not null,
  amount numeric(14, 2) not null,
  reason text not null,
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'refunded')),
  answer text not null default '',
  restocked boolean not null default false,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  refunded_at timestamptz
);
create unique index if not exists axon_returns_open on public.axon_returns (order_id) where status in ('requested', 'approved');
alter table public.axon_returns enable row level security;
revoke all on public.axon_returns from public, anon, authenticated;
grant select on public.axon_returns to authenticated;
drop policy if exists axon_returns_select on public.axon_returns;
