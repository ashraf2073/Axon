-- AXON database update (version 3), part 10 of 15. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.

grant execute on function
  public.axon_my_standing(), public.axon_appeal_request(uuid, text),
  public.axon_review_submit(uuid, int, text), public.axon_review_skip(uuid), public.axon_reviewable_orders(),
  public.axon_my_reviews(), public.axon_store_reviews(uuid, int, timestamptz)
  to authenticated;
-- Signed-out screens: the admin door (it checks the passcode itself).
grant execute on function public.axon_admin_moderate(text, text, jsonb) to anon, authenticated;

-- The "which shop are you in?" list leaves out businesses whose owner is suspended or banned, and
-- shows the stars.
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
             'rating_avg', s.rating_avg, 'rating_count', s.rating_count,
             'distance_km', case when p_lat is not null and p_lng is not null and s.lat is not null and s.lng is not null
                                 then round(public.axon_distance_km(p_lat, p_lng, s.lat, s.lng)::numeric, 2) end
           ) as j
      from public.axon_stores s
     where public.axon_owner_visible(s.owner_id)
       and not exists (
       select 1 from unnest(v_words) as w(x)
        where not (strpos(lower(s.name), w.x) > 0 or strpos(lower(s.location), w.x) > 0 or lower(s.code) = w.x))
     order by 2 nulls last, s.name
     limit v_limit
  ) r;
  return v_out;
end $$;
revoke all on function public.axon_shop_picker(text, double precision, double precision, int) from public;
grant execute on function public.axon_shop_picker(text, double precision, double precision, int) to anon, authenticated;

-- =========================================================================================
-- Version 6: customers never receive stock numbers or cost prices
-- Customers used to read the products table directly, so the exact stock, the low-stock threshold
-- and the cost price of every item were in the reply even though the screens hid them. Now only the
-- owner reads that table. Customers get items from the functions below, which say "available",
-- "low" or "out" and never include stock, cost or the threshold.
-- =========================================================================================

-- One item as a customer sees it. Not callable from the app: only the functions below use it.
create or replace function public.axon_shop_item(p public.axon_products) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', p.id, 'store_id', p.store_id, 'name', p.name, 'category', p.category, 'kind', p.kind,
    'description', p.description, 'unit', p.unit, 'price', p.price,
    'stock_state', case when not p.track_stock then 'available'
                        when p.stock <= 0 then 'out'
                        when p.low_alert > 0 and p.stock <= p.low_alert then 'low'
                        else 'available' end,
    'image_url', p.image_url, 'active', p.active, 'created_at', p.created_at)
$$;
revoke all on function public.axon_shop_item(public.axon_products) from public, anon, authenticated;

create or replace function public.axon_shop_store_card(s public.axon_stores) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'currency', s.currency, 'phone', s.phone,
    'payment_info', s.payment_info, 'logo_url', s.logo_url, 'verified', s.verified)
$$;
revoke all on function public.axon_shop_store_card(public.axon_stores) from public, anon, authenticated;

-- Only the owner reads the products table now.
drop policy if exists axon_products_select on public.axon_products;
create policy axon_products_select on public.axon_products
  for select to authenticated
  using (public.axon_is_owner(store_id));

-- The items of one business.
create or replace function public.axon_shop_products(p_store uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  if not (public.axon_store_visible(p_store) or public.axon_is_owner(p_store)) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(public.axon_shop_item(p) order by p.name), '[]'::jsonb) into v_out
    from public.axon_products p where p.store_id = p_store and p.active;
  return v_out;
end $$;

-- Items from every business, newest first, optionally narrowed by what the shopper typed.
create or replace function public.axon_shop_search(p_query text, p_limit int default 60) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := lower(trim(coalesce(p_query, '')));
  v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select coalesce(jsonb_agg(r.j order by r.at desc), '[]'::jsonb) into v_out
  from (
    select p.created_at as at,
           public.axon_shop_item(p) || jsonb_build_object('store', public.axon_shop_store_card(s)) as j
      from public.axon_products p
      join public.axon_stores s on s.id = p.store_id
     where p.active and (public.axon_owner_visible(s.owner_id) or s.owner_id = auth.uid())
       and (v_q = '' or strpos(lower(p.name), v_q) > 0 or strpos(lower(p.category), v_q) > 0
            or strpos(lower(p.description), v_q) > 0)
     order by p.created_at desc
     limit least(greatest(coalesce(p_limit, 60), 1), 100)
  ) r;
  return v_out;
end $$;

-- One item with its business.
create or replace function public.axon_shop_product(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_p public.axon_products;
  v_s public.axon_stores;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select * into v_p from public.axon_products where id = p_id and active;
  if not found then raise exception 'Item not found'; end if;
  select * into v_s from public.axon_stores where id = v_p.store_id;
  if not (public.axon_owner_visible(v_s.owner_id) or v_s.owner_id = auth.uid()) then raise exception 'Item not found'; end if;
  return public.axon_shop_item(v_p) || jsonb_build_object('store', public.axon_shop_store_card(v_s));
end $$;

-- The items a customer saved, newest first.
create or replace function public.axon_shop_wishlist() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select coalesce(jsonb_agg(r.j order by r.at desc), '[]'::jsonb) into v_out
  from (
    select w.created_at as at,
           public.axon_shop_item(p) || jsonb_build_object('store', public.axon_shop_store_card(s)) as j
      from public.axon_wishlists w
      join public.axon_products p on p.id = w.product_id
      join public.axon_stores s on s.id = p.store_id
     where w.user_id = auth.uid() and p.active
       and (public.axon_owner_visible(s.owner_id) or s.owner_id = auth.uid())
  ) r;
  return v_out;
end $$;

-- Businesses by name, place, description or code, with how many items each sells.
create or replace function public.axon_shop_stores(p_query text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := lower(trim(coalesce(p_query, '')));
  v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select coalesce(jsonb_agg(r.j order by r.nm), '[]'::jsonb) into v_out
  from (
    select s.name as nm,
           to_jsonb(s) || jsonb_build_object('products', jsonb_build_array(jsonb_build_object(
             'count', (select count(*) from public.axon_products p where p.store_id = s.id and p.active)))) as j
      from public.axon_stores s
     where (public.axon_owner_visible(s.owner_id) or s.owner_id = auth.uid())
       and (v_q = '' or strpos(lower(s.name), v_q) > 0 or strpos(lower(s.location), v_q) > 0
            or strpos(lower(s.description), v_q) > 0 or lower(s.code) = v_q)
     order by s.name
     limit 100
  ) r;
  return v_out;
end $$;

revoke all on function public.axon_shop_products(uuid), public.axon_shop_search(text, int),
  public.axon_shop_product(uuid), public.axon_shop_wishlist(), public.axon_shop_stores(text) from public, anon;
grant execute on function public.axon_shop_products(uuid), public.axon_shop_search(text, int),
  public.axon_shop_product(uuid), public.axon_shop_wishlist(), public.axon_shop_stores(text) to authenticated;
