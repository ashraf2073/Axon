-- AXON database setup, part 6 of 8. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


-- ---------------------------------------------------------------------
-- Live updates: stores see new orders at once, customers see status changes
-- ---------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public'
                        and tablename = 'axon_orders') then
    alter publication supabase_realtime add table public.axon_orders;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Picture storage. Pictures live in folders named after the store id, so
-- only the store owner can add, replace or remove them. Anyone can view.
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('axon-images', 'axon-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists axon_images_select on storage.objects;
create policy axon_images_select on storage.objects
  for select to authenticated
  using (bucket_id = 'axon-images'
         and (storage.foldername(name))[1] in
             (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_images_insert on storage.objects;
create policy axon_images_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'axon-images'
              and (storage.foldername(name))[1] in
                  (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_images_update on storage.objects;
create policy axon_images_update on storage.objects
  for update to authenticated
  using (bucket_id = 'axon-images'
         and (storage.foldername(name))[1] in
             (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_images_delete on storage.objects;
create policy axon_images_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'axon-images'
         and (storage.foldername(name))[1] in
             (select id::text from public.axon_stores where owner_id = (select auth.uid())));

-- ---------------------------------------------------------------------
-- Admin passcode. This file does not contain it. It is stored only as a bcrypt
-- hash and is never sent to phones. Until you set one, nobody can open the admin
-- panel. Set it with GitHub > Actions > "Set admin passcode" (it reads the secret
-- ADMIN_PASSCODE). Running this file again never changes the passcode.
-- ---------------------------------------------------------------------

insert into public.axon_admin (id) values (true) on conflict (id) do nothing;

-- =====================================================================
-- Version 2 (December 2026): shops near me, the free verified badge, and
-- sign in with TriBridge or Google. Everything below is repeatable too.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Where a business is, so customers can find the nearest ones
-- ---------------------------------------------------------------------

alter table public.axon_stores add column if not exists lat double precision;
alter table public.axon_stores add column if not exists lng double precision;
alter table public.axon_stores add column if not exists located_at timestamptz;
alter table public.axon_stores add column if not exists verified boolean not null default false;
alter table public.axon_stores add column if not exists verified_at timestamptz;

-- Both numbers or neither, and on the globe. (A check that compares a missing number is not a failure
-- in SQL, so the "is not null" parts are written out.)
alter table public.axon_stores drop constraint if exists axon_stores_geo_check;
alter table public.axon_stores add constraint axon_stores_geo_check check (
  (lat is null and lng is null)
  or (lat is not null and lng is not null
      and lat between -90 and 90 and lng between -180 and 180));
create index if not exists axon_stores_geo_idx on public.axon_stores (lat, lng) where lat is not null;

-- The badge is never set by the owner. Owners may change only the details below.
revoke insert, update on public.axon_stores from authenticated;
grant insert (owner_id, name, kind, description, location, phone, currency, payment_info,
              logo_url, lat, lng, located_at)
  on public.axon_stores to authenticated;
grant update (name, kind, description, location, phone, currency, payment_info,
              logo_url, lat, lng, located_at)
  on public.axon_stores to authenticated;

-- Straight-line distance between two points on Earth, in kilometres.
create or replace function public.axon_distance_km(
  p_lat1 double precision, p_lng1 double precision,
  p_lat2 double precision, p_lng2 double precision
) returns double precision
language sql immutable parallel safe set search_path = public, pg_temp as $$
  select 12742 * asin(sqrt(least(1, greatest(0,
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)))))
$$;

-- Businesses near a point, nearest first. An empty search lists everything in range; a search such
-- as "water" or "supermarket" keeps the businesses whose name, place, kind or products match.
-- The customer's position is used for this one search and is never saved.
create or replace function public.axon_nearby_stores(
  p_lat double precision,
  p_lng double precision,
  p_query text default '',
  p_radius_km double precision default 50,
  p_limit int default 50
) returns jsonb
language plpgsql stable set search_path = public, pg_temp as $$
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

-- ---------------------------------------------------------------------
-- The free verified badge. An owner sends photos of the business and one
-- proof (a certificate, a permit, or an ID). The team decides within 30
-- days. No answer in 30 days counts as declined, and a new request is
-- refused until 30 days have passed since the last one.
-- ---------------------------------------------------------------------

create table if not exists public.axon_verifications (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  owner_id uuid not null references public.axon_profiles (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  doc_type text not null
    check (doc_type in ('business_certificate', 'business_permit', 'national_id', 'passport', 'other_proof')),
  note text not null default '' check (char_length(note) <= 300),
  photo_paths text[] not null check (cardinality(photo_paths) between 2 and 5),
  doc_paths text[] not null check (cardinality(doc_paths) between 1 and 3),
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 500),
  emailed_submitted_at timestamptz,
  emailed_decided_at timestamptz,
  files_removed_at timestamptz
);
