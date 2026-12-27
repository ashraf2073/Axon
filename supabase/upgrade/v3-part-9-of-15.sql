-- AXON database update (version 3), part 9 of 15. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- One review for each order, so only people who really ordered can rate a business.
create table if not exists public.axon_reviews (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  customer_id uuid not null references public.axon_profiles (id) on delete cascade,
  order_id uuid not null unique references public.axon_orders (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists axon_reviews_store_idx on public.axon_reviews (store_id, created_at desc);
create index if not exists axon_reviews_customer_idx on public.axon_reviews (customer_id);
alter table public.axon_reviews enable row level security;
revoke all on public.axon_reviews from public, anon, authenticated;

drop trigger if exists axon_guard_reviews on public.axon_reviews;
create trigger axon_guard_reviews before insert or update on public.axon_reviews
  for each row execute function public.axon_guard_write();

-- The score of a business: each customer counts once (their newest review), so ordering again and
-- again cannot push the number up or down.
create or replace function public.axon_store_rating_refresh(p_store uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.axon_stores s
     set rating_avg = coalesce((select round(avg(l.rating)::numeric, 2) from (
                                  select distinct on (r.customer_id) r.rating, r.hidden_at
                                    from public.axon_reviews r where r.store_id = p_store
                                   order by r.customer_id, r.updated_at desc) l where l.hidden_at is null), 0),
         rating_count = (select count(*) from (
                           select distinct on (r.customer_id) r.hidden_at
                             from public.axon_reviews r where r.store_id = p_store
                            order by r.customer_id, r.updated_at desc) l where l.hidden_at is null)
   where s.id = p_store;
end $$;

create or replace function public.axon_review_deleted() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.axon_store_rating_refresh(old.store_id);
  return old;
end $$;
drop trigger if exists axon_reviews_after_delete on public.axon_reviews;
create trigger axon_reviews_after_delete after delete on public.axon_reviews
  for each row execute function public.axon_review_deleted();

-- Rate a business for an order. Allowed once the order is complete, or at once for an order made in
-- the shop. Sending again changes the review.
create or replace function public.axon_review_submit(p_order uuid, p_rating int, p_comment text default '')
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  v_comment text := trim(coalesce(p_comment, ''));
  v_id uuid;
  v_avg numeric;
  v_n int;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into o from public.axon_orders where id = p_order;
  if not found or o.customer_id is distinct from auth.uid() then
    raise exception 'You can only rate a business you ordered from.';
  end if;
  if o.status = 'cancelled' or not (o.status = 'complete' or o.in_shop) then
    raise exception 'You can rate this business once your order is complete.';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'Choose from 1 to 5 stars.'; end if;
  if char_length(v_comment) > 500 then raise exception 'Keep your comment under 500 characters.'; end if;
  if exists (select 1 from public.axon_reviews where order_id = o.id and hidden_at is not null) then
    raise exception 'The AXON team removed this review, so it cannot be changed.';
  end if;
  insert into public.axon_reviews (store_id, customer_id, order_id, rating, comment)
  values (o.store_id, o.customer_id, o.id, p_rating, v_comment)
  on conflict (order_id) do update
    set rating = excluded.rating, comment = excluded.comment, updated_at = now()
  returning id into v_id;
  perform public.axon_store_rating_refresh(o.store_id);
  select rating_avg, rating_count into v_avg, v_n from public.axon_stores where id = o.store_id;
  return jsonb_build_object('id', v_id, 'rating_avg', v_avg, 'rating_count', v_n);
end $$;

-- "Not now": the prompt for this order does not come back (the customer can still rate it from Orders).
create or replace function public.axon_review_skip(p_order uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  update public.axon_orders set review_skipped_at = now() where id = p_order and customer_id = auth.uid();
end $$;

-- Orders the customer has not rated yet and has not put off: the app asks about these.
create or replace function public.axon_reviewable_orders() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(x.j order by x.at desc), '[]'::jsonb) into v_out
  from (
    select o.updated_at as at,
           jsonb_build_object('order_id', o.id, 'order_code', o.code, 'store_id', s.id, 'store_name', s.name,
                              'store_logo_url', s.logo_url, 'store_verified', s.verified) as j
      from public.axon_orders o
      join public.axon_stores s on s.id = o.store_id
     where o.customer_id = auth.uid() and o.status = 'complete' and o.review_skipped_at is null
       and o.updated_at > now() - interval '60 days'
       and not exists (select 1 from public.axon_reviews r where r.order_id = o.id)
     order by o.updated_at desc limit 5
  ) x;
  return v_out;
end $$;

-- The caller's own reviews, to show "You rated 4 stars" next to an order.
create or replace function public.axon_my_reviews() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('order_id', r.order_id, 'store_id', r.store_id, 'rating', r.rating,
                                        'comment', r.comment, 'created_at', r.created_at,
                                        'hidden', r.hidden_at is not null) order by r.created_at desc)
      from (select * from public.axon_reviews where customer_id = auth.uid() order by created_at desc limit 200) r
  ), '[]'::jsonb);
end $$;

-- What people say about a business: the score, how many gave each number of stars, and the newest
-- review of each customer.
create or replace function public.axon_store_reviews(p_store uuid, p_limit int default 30, p_before timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 100);
  s public.axon_stores;
  v_list jsonb;
  v_stars jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into s from public.axon_stores where id = p_store;
  if not found or not (s.owner_id = auth.uid() or public.axon_owner_visible(s.owner_id)) then
    raise exception 'Store not found';
  end if;
  select coalesce(jsonb_object_agg(g.n::text, coalesce(c.k, 0)), '{}'::jsonb) into v_stars
    from generate_series(1, 5) g(n)
    left join (select l.rating, count(*) as k from (
                 select distinct on (r.customer_id) r.rating, r.hidden_at from public.axon_reviews r
                  where r.store_id = p_store order by r.customer_id, r.updated_at desc) l
                where l.hidden_at is null
                group by l.rating) c on c.rating = g.n;
  select coalesce(jsonb_agg(t.j order by t.at desc), '[]'::jsonb) into v_list
  from (
    select r.created_at as at,
           jsonb_build_object('id', r.id, 'rating', r.rating, 'comment', r.comment, 'created_at', r.created_at,
                              'name', coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), 'A customer')) as j
      from (select distinct on (x.customer_id) x.* from public.axon_reviews x
             where x.store_id = p_store order by x.customer_id, x.updated_at desc) r
      join public.axon_profiles p on p.id = r.customer_id
     where r.hidden_at is null and r.created_at < coalesce(p_before, 'infinity'::timestamptz)
     order by r.created_at desc limit v_limit
  ) t;
  return jsonb_build_object('rating_avg', s.rating_avg, 'rating_count', s.rating_count, 'stars', v_stars, 'reviews', v_list);
end $$;

revoke all on function
  public.axon_phone_key(text), public.axon_email_key(text), public.axon_standing(uuid), public.axon_owner_visible(uuid),
  public.axon_store_visible(uuid), public.axon_guard_write(), public.axon_guard_order_target(),
  public.axon_check_evasion(uuid), public.axon_my_standing(), public.axon_appeal_request(uuid, text),
  public.axon_admin_moderate(text, text, jsonb), public.axon_store_rating_refresh(uuid), public.axon_review_deleted(),
  public.axon_review_submit(uuid, int, text), public.axon_review_skip(uuid), public.axon_reviewable_orders(),
  public.axon_my_reviews(), public.axon_store_reviews(uuid, int, timestamptz)
  from public, anon, authenticated;
-- the policies above call these as the signed-in person, so they must be allowed to run them
grant execute on function public.axon_owner_visible(uuid), public.axon_store_visible(uuid), public.axon_is_owner(uuid)
  to authenticated;
