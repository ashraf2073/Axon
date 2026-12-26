-- AXON database update (version 3), part 1 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.

-- =====================================================================
-- Version 3: customers who are in the shop, how delivery works, and
-- the order details that go with both.
-- =====================================================================

-- Every customer gets a short ID of their own (C-7K2M9Q). It is shown on their dashboard and on
-- their orders so the shop can tell two people with the same name apart. It never repeats.
alter table public.axon_profiles add column if not exists customer_code text;
alter table public.axon_profiles add column if not exists walkin boolean not null default false;
create unique index if not exists axon_profiles_customer_code_key
  on public.axon_profiles (customer_code) where customer_code is not null;

create or replace function public.axon_customer_code() returns text
language plpgsql volatile set search_path = public, pg_temp as $$
declare v text;
begin
  loop
    v := public.axon_code('C', 6);
    exit when not exists (select 1 from public.axon_profiles where customer_code = v);
  end loop;
  return v;
end $$;

-- The profile row made at sign-up: now with the customer ID, and a flag for people who joined in
-- the shop (they only gave a name, a phone number and a password).
create or replace function public.axon_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_role text := case when new.raw_user_meta_data ->> 'axon_role' = 'owner' then 'owner' else 'customer' end;
begin
  insert into public.axon_profiles (id, role, full_name, phone, email, walkin, customer_code)
  values (
    new.id,
    v_role,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), new.raw_user_meta_data ->> 'name', ''), 80),
    left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 30),
    lower(coalesce(new.email, '')),
    v_role = 'customer' and coalesce(new.raw_user_meta_data ->> 'axon_walkin', '') = 'true',
    case when v_role = 'customer' then public.axon_customer_code() end
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- Customers who were here before this update get their ID too.
update public.axon_profiles set customer_code = public.axon_customer_code()
 where role = 'customer' and customer_code is null;

-- People who joined in the shop. The phone number (digits only, with the country code) is who they
-- are, and the table is closed to the app: only the axon-walkin function reads or writes it. The
-- password is stored as a hash. Five wrong tries lock that number for 15 minutes.
create table if not exists public.axon_walkins (
  phone text primary key check (phone ~ '^[0-9]{9,15}$'),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  pin_hash text not null,
  failed int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
alter table public.axon_walkins enable row level security;
revoke all on public.axon_walkins from public, anon, authenticated;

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
    update public.axon_walkins set failed = 0, locked_until = null, last_seen_at = now() where phone = p_phone;
    return jsonb_build_object('status', 'ok', 'user_id', r.user_id);
  end if;
  update public.axon_walkins
     set failed = case when r.failed + 1 >= 5 then 0 else r.failed + 1 end,
         locked_until = case when r.failed + 1 >= 5 then now() + interval '15 minutes' else null end
   where phone = p_phone;
  return jsonb_build_object('status', case when r.failed + 1 >= 5 then 'locked' else 'wrong' end,
                            'left', greatest(0, 4 - r.failed), 'minutes', 15);
end $$;

create or replace function public.axon_walkin_register(p_phone text, p_pin text, p_user uuid) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if char_length(coalesce(p_pin, '')) < 6 then raise exception 'The password needs at least 6 characters'; end if;
  insert into public.axon_walkins (phone, user_id, pin_hash, last_seen_at)
  values (p_phone, p_user, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), now());
end $$;

revoke all on function public.axon_walkin_check(text, text), public.axon_walkin_register(text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.axon_walkin_check(text, text), public.axon_walkin_register(text, text, uuid)
  to service_role;

-- The list of businesses on the "which shop are you in?" screen. It works before anyone has signed
-- in, so it gives out only what the shop's own front door shows: name, kind, place, code, picture
-- and tick. No phone number, no payment details.
create or replace function public.axon_shop_picker(
  p_query text default '',
  p_lat double precision default null,
  p_lng double precision default null,
  p_limit int default 30
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_words text[];
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 50);
  v_out jsonb;
begin
  v_words := array(
    select t.w from unnest(regexp_split_to_array(lower(trim(coalesce(p_query, ''))), '\s+')) as t(w)
     where t.w <> '' limit 5);
  select coalesce(jsonb_agg(r.j order by r.km nulls last, r.nm), '[]'::jsonb) into v_out
  from (
    select s.name as nm,
           case when p_lat is not null and p_lng is not null and s.lat is not null and s.lng is not null
                then public.axon_distance_km(p_lat, p_lng, s.lat, s.lng) end as km,
           jsonb_build_object(
             'id', s.id, 'name', s.name, 'kind', s.kind, 'code', s.code, 'location', s.location,
             'logo_url', s.logo_url, 'verified', s.verified,
             'distance_km', case when p_lat is not null and p_lng is not null and s.lat is not null and s.lng is not null
                                 then round(public.axon_distance_km(p_lat, p_lng, s.lat, s.lng)::numeric, 2) end
           ) as j
      from public.axon_stores s
     where not exists (
       select 1 from unnest(v_words) as w(x)
        where not (strpos(lower(s.name), w.x) > 0 or strpos(lower(s.location), w.x) > 0 or lower(s.code) = w.x))
     order by 2 nulls last, s.name
     limit v_limit
  ) r;
  return v_out;
end $$;
revoke all on function public.axon_shop_picker(text, double precision, double precision, int) from public;
grant execute on function public.axon_shop_picker(text, double precision, double precision, int) to anon, authenticated;

-- How a business gets orders to people who are far away. The owner chooses:
--   none     customers collect in the shop (no delivery)
--   free     delivery is free
--   paid     the customer pays a fixed delivery fee (free above delivery_free_over, if that is set)
--   arrange  the shop and the customer agree the cost in the chat
alter table public.axon_stores add column if not exists delivery_mode text not null default 'none';
alter table public.axon_stores drop constraint if exists axon_stores_delivery_mode_check;
alter table public.axon_stores add constraint axon_stores_delivery_mode_check
  check (delivery_mode in ('none', 'free', 'paid', 'arrange'));
alter table public.axon_stores add column if not exists delivery_fee numeric(14, 2) not null default 0;
alter table public.axon_stores drop constraint if exists axon_stores_delivery_fee_check;
alter table public.axon_stores add constraint axon_stores_delivery_fee_check check (delivery_fee >= 0);
alter table public.axon_stores add column if not exists delivery_free_over numeric(14, 2) not null default 0;
alter table public.axon_stores drop constraint if exists axon_stores_delivery_free_over_check;
alter table public.axon_stores add constraint axon_stores_delivery_free_over_check check (delivery_free_over >= 0);
alter table public.axon_stores add column if not exists delivery_note text not null default '';
alter table public.axon_stores drop constraint if exists axon_stores_delivery_note_check;
alter table public.axon_stores add constraint axon_stores_delivery_note_check check (char_length(delivery_note) <= 300);

grant insert (delivery_mode, delivery_fee, delivery_free_over, delivery_note) on public.axon_stores to authenticated;
grant update (delivery_mode, delivery_fee, delivery_free_over, delivery_note) on public.axon_stores to authenticated;

-- What an order records about where it goes and who sent it.
alter table public.axon_orders add column if not exists fulfilment text not null default 'pickup';
alter table public.axon_orders drop constraint if exists axon_orders_fulfilment_check;
alter table public.axon_orders add constraint axon_orders_fulfilment_check check (fulfilment in ('pickup', 'delivery'));
alter table public.axon_orders add column if not exists delivery_address text not null default '';
alter table public.axon_orders add column if not exists delivery_fee numeric(14, 2) not null default 0;
alter table public.axon_orders add column if not exists customer_code text not null default '';
alter table public.axon_orders add column if not exists in_shop boolean not null default false;

-- Checkout again, with delivery. Prices, the delivery fee and the total all come from the database.
drop function if exists public.axon_place_order(uuid, jsonb, text, text, text, text);
