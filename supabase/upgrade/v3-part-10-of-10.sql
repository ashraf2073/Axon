-- AXON database update (version 3), part 10 of 10. Only for a database that already has the earlier parts.
-- When this last part says Success, the update is done.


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
