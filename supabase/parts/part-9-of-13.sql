-- AXON database setup, part 9 of 13. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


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
