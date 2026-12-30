-- AXON database update (version 3), part 12 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- Same as before, and it tells the helper when the password is a temporary one.
create or replace function public.axon_walkin_check(p_phone text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r public.axon_walkins;
begin
  select * into r from public.axon_walkins where phone = p_phone for update;
  if not found then return jsonb_build_object('status', 'new'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('status', 'locked',
      'minutes', greatest(1, ceil(extract(epoch from (r.locked_until - now())) / 60)::int));
  end if;
  if r.pin_hash = extensions.crypt(coalesce(p_pin, ''), r.pin_hash) then
    if r.must_change and r.reset_at < now() - interval '24 hours' then
      return jsonb_build_object('status', 'expired');
    end if;
    update public.axon_walkins set failed = 0, locked_until = null, last_seen_at = now() where phone = p_phone;
    return jsonb_build_object('status', 'ok', 'user_id', r.user_id, 'must_change', r.must_change);
  end if;
  update public.axon_walkins
     set failed = case when r.failed + 1 >= 5 then 0 else r.failed + 1 end,
         locked_until = case when r.failed + 1 >= 5 then now() + interval '15 minutes' else null end
   where phone = p_phone;
  return jsonb_build_object('status', case when r.failed + 1 >= 5 then 'locked' else 'wrong' end,
                            'left', greatest(0, 4 - r.failed), 'minutes', 15);
end $$;

-- The customer chooses their own password after a temporary one.
create or replace function public.axon_walkin_set_pin(p_phone text, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if char_length(coalesce(p_pin, '')) < 6 then raise exception 'The password needs at least 6 characters'; end if;
  update public.axon_walkins
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), must_change = false, reset_at = null,
         failed = 0, locked_until = null
   where phone = p_phone;
end $$;
revoke all on function public.axon_walkin_set_pin(text, text) from public, anon, authenticated;
grant execute on function public.axon_walkin_set_pin(text, text) to service_role;

-- The people who joined in the shop and ordered from this business in the last 90 days.
create or replace function public.axon_shop_walkins(p_store uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  select coalesce(jsonb_agg(t.j order by t.at desc), '[]'::jsonb) into v_out
  from (
    select o.last_at as at,
           jsonb_build_object(
             'id', p.id, 'name', p.full_name, 'phone', p.phone, 'customer_code', p.customer_code,
             'last_order_at', o.last_at,
             'waiting', coalesce(w.must_change and w.reset_at > now() - interval '24 hours', false),
             'last_reset_at', (select max(x.created_at) from public.axon_walkin_resets x where x.user_id = p.id and x.store_id = p_store)) as j
      from (select customer_id, max(created_at) as last_at from public.axon_orders
             where store_id = p_store and customer_id is not null and created_at > now() - interval '90 days'
             group by customer_id) o
      join public.axon_profiles p on p.id = o.customer_id and p.walkin
      left join public.axon_walkins w on w.user_id = p.id
     order by o.last_at desc limit 100
  ) t;
  return v_out;
end $$;

-- Gives the customer a temporary password. The shop reads it to them, in person.
create or replace function public.axon_walkin_reset(p_store uuid, p_customer uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  p public.axon_profiles;
  w public.axon_walkins;
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_pin text := '';
  v_bytes bytea;
  i int;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into p from public.axon_profiles where id = p_customer and walkin;
  if not found then raise exception 'That customer joined online, so they reset their own password by email.'; end if;
  if not exists (select 1 from public.axon_orders o
                  where o.store_id = p_store and o.customer_id = p.id and o.created_at > now() - interval '90 days') then
    raise exception 'This customer has not ordered from your business in the last 90 days.';
  end if;
  if (select count(*) from public.axon_walkin_resets where user_id = p.id and created_at > now() - interval '1 day') >= 3 then
    raise exception 'This password was already reset 3 times today. Try again tomorrow.';
  end if;
  select * into w from public.axon_walkins where user_id = p.id for update;
  if not found then raise exception 'This customer has no in-shop password to reset.'; end if;

  v_bytes := extensions.gen_random_bytes(8);
  for i in 0..7 loop
    v_pin := v_pin || substr(v_alphabet, 1 + (get_byte(v_bytes, i) % char_length(v_alphabet)), 1);
  end loop;
  update public.axon_walkins
     set pin_hash = extensions.crypt(v_pin, extensions.gen_salt('bf', 10)), must_change = true, reset_at = now(),
         failed = 0, locked_until = null
   where user_id = p.id;
  insert into public.axon_walkin_resets (user_id, store_id, owner_id) values (p.id, p_store, auth.uid());
  return jsonb_build_object('pin', v_pin, 'name', p.full_name, 'customer_code', p.customer_code,
                            'expires_at', now() + interval '24 hours');
end $$;

revoke all on function public.axon_shop_walkins(uuid), public.axon_walkin_reset(uuid, uuid) from public, anon;
grant execute on function public.axon_shop_walkins(uuid), public.axon_walkin_reset(uuid, uuid) to authenticated;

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
