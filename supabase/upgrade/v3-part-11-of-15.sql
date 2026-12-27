-- AXON database update (version 3), part 11 of 15. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- The near-me search looks at item names, which customers can no longer read from the table, so it
-- reads them itself. It still shows only businesses that are open to customers, and only active items.
create or replace function public.axon_nearby_stores(
  p_lat double precision,
  p_lng double precision,
  p_query text default '',
  p_radius_km double precision default 50,
  p_limit int default 50
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_words text[];
  v_radius double precision;
  v_limit int;
  v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Your location is not valid';
  end if;
  v_radius := least(greatest(coalesce(p_radius_km, 50), 0.1), 20000);
  v_limit := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_words := array(
    select t.w from unnest(regexp_split_to_array(lower(trim(coalesce(p_query, ''))), '\s+')) as t(w)
     where t.w <> '' limit 6);

  select coalesce(jsonb_agg(r.j order by r.km, r.nm), '[]'::jsonb) into v_out
  from (
    select s.name as nm, d.km as km,
           to_jsonb(s) || jsonb_build_object(
             'distance_km', round(d.km::numeric, 2),
             'item_count', (select count(*) from public.axon_products p
                             where p.store_id = s.id and p.active),
             'matches', (select coalesce(jsonb_agg(m.name), '[]'::jsonb) from (
                           select p.name from public.axon_products p
                            where p.store_id = s.id and p.active and cardinality(v_words) > 0
                              and exists (select 1 from unnest(v_words) as w(x)
                                           where strpos(lower(p.name), w.x) > 0
                                              or strpos(lower(p.category), w.x) > 0)
                            order by p.name limit 3) m)
           ) as j
      from public.axon_stores s
     cross join lateral (select public.axon_distance_km(p_lat, p_lng, s.lat, s.lng) as km) d
     where s.lat is not null and s.lng is not null
       and (public.axon_owner_visible(s.owner_id) or s.owner_id = auth.uid())
       and d.km <= v_radius
       and not exists (
         select 1 from unnest(v_words) as w(x)
          where not (
            strpos(lower(s.name), w.x) > 0
            or strpos(lower(s.location), w.x) > 0
            or strpos(lower(s.description), w.x) > 0
            or lower(s.code) = w.x
            or (s.kind <> 'other' and strpos(w.x, s.kind) > 0)
            or exists (select 1 from public.axon_products p
                        where p.store_id = s.id and p.active
                          and (strpos(lower(p.name), w.x) > 0 or strpos(lower(p.category), w.x) > 0))))
     order by d.km, s.name
     limit v_limit
  ) r;
  return v_out;
end $$;

-- =========================================================================================
-- Version 6: emails about actions against accounts
-- The axon-verify function sends them (through Gmail) after the admin acts, once each. These columns
-- remember what was sent so a double tap never sends twice. axon_sanctions.emailed_at is the email
-- about the action itself.
-- =========================================================================================
alter table public.axon_sanctions add column if not exists emailed_lifted_at timestamptz;
alter table public.axon_appeals add column if not exists emailed_at timestamptz;

-- =========================================================================================
-- Version 6: the admin can hide a review
-- A hidden review is out of the score, the star spread and the list, for everyone. Its writer still
-- sees it in their own orders, marked as removed, and cannot change it. Each customer's newest review
-- is the one that counts, so hiding it takes that customer out of the score rather than bringing an
-- older one back. The admin can show it again.
-- =========================================================================================
alter table public.axon_reviews add column if not exists hidden_at timestamptz;
alter table public.axon_reviews add column if not exists hidden_reason text not null default '';

create or replace function public.axon_admin_reviews(p_code text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb;
  v_q text := lower(trim(coalesce(p_args ->> 'q', '')));
  v_reason text := trim(coalesce(p_args ->> 'reason', ''));
  v_id uuid;
  v_data jsonb;
  r public.axon_reviews;
begin
  v_gate := public.axon_admin(p_code, 'login', '{}'::jsonb);
  if not coalesce((v_gate ->> 'ok')::boolean, false) then return v_gate; end if;

  if p_action = 'list_reviews' then
    select coalesce(jsonb_agg(t.j order by t.at desc), '[]'::jsonb) into v_data
      from (select x.created_at as at,
                   jsonb_build_object(
                     'id', x.id, 'rating', x.rating, 'comment', x.comment, 'created_at', x.created_at,
                     'store_id', s.id, 'store_name', s.name,
                     'reviewer', coalesce(p.full_name, ''), 'reviewer_email', coalesce(p.email, ''),
                     'hidden', x.hidden_at is not null, 'hidden_reason', x.hidden_reason) as j
              from public.axon_reviews x
              join public.axon_stores s on s.id = x.store_id
              left join public.axon_profiles p on p.id = x.customer_id
             where v_q = ''
                or strpos(lower(s.name), v_q) > 0 or strpos(lower(x.comment), v_q) > 0
                or strpos(lower(coalesce(p.full_name, '')), v_q) > 0 or strpos(lower(coalesce(p.email, '')), v_q) > 0
             order by x.created_at desc limit 40) t;
    return jsonb_build_object('ok', true, 'data', v_data);
  end if;

  begin
    v_id := (p_args ->> 'id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end;
  select * into r from public.axon_reviews where id = v_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  if p_action = 'hide_review' then
    if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
      return jsonb_build_object('ok', false, 'error', 'reason_needed');
    end if;
    if r.hidden_at is not null then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;
    update public.axon_reviews set hidden_at = now(), hidden_reason = v_reason, updated_at = r.updated_at where id = r.id;
  elsif p_action = 'show_review' then
    if r.hidden_at is null then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;
    update public.axon_reviews set hidden_at = null, hidden_reason = '', updated_at = r.updated_at where id = r.id;
  else
    return jsonb_build_object('ok', false, 'error', 'unknown_action');
  end if;
  perform public.axon_store_rating_refresh(r.store_id);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', r.id));
end $$;
revoke all on function public.axon_admin_reviews(text, text, jsonb) from public;
grant execute on function public.axon_admin_reviews(text, text, jsonb) to anon, authenticated;

-- =========================================================================================
-- Version 6: a shop helps a customer who forgot their in-shop password
-- A person who joined at a shop counter signs in with their phone number and a password. If they
-- forget it, the shop where they ordered gives them a temporary password, once, in person. They
-- type it, and the app makes them choose a new password straight away, so the shop never knows the
-- real one. Limits: only people who joined in a shop (never online accounts), only a shop they ordered
-- from in the last 90 days, only while the shop's own account is in good standing, three times a day
-- at most, and the temporary password stops working after 24 hours. Every reset is written to a log.
-- =========================================================================================
alter table public.axon_walkins add column if not exists must_change boolean not null default false;
alter table public.axon_walkins add column if not exists reset_at timestamptz;

create table if not exists public.axon_walkin_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  store_id uuid references public.axon_stores (id) on delete set null,
  owner_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists axon_walkin_resets_user_idx on public.axon_walkin_resets (user_id, created_at desc);
alter table public.axon_walkin_resets enable row level security;
revoke all on public.axon_walkin_resets from public, anon, authenticated;
