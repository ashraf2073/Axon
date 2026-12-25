-- AXON database update (version 3), part 7 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- A new account that matches a banned or suspended one (same mailbox or same phone number, within
-- 30 days) is banned from the start. It can still sign in to see why and to ask for a review.
create or replace function public.axon_check_evasion(p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p public.axon_profiles;
  v_email text;
  v_phone text;
  v_hit public.axon_sanctions;
begin
  select * into p from public.axon_profiles where id = p_user;
  if not found then return; end if;
  -- people who joined in a shop have a private address made from the phone number: only the phone counts
  v_email := case when p.walkin then '' else public.axon_email_key(p.email) end;
  v_phone := public.axon_phone_key(p.phone);
  if v_email = '' and v_phone = '' then return; end if;
  select * into v_hit from public.axon_sanctions s
   where s.kind in ('ban', 'suspend') and s.lifted_at is null and s.evade_until > now()
     and s.user_id is distinct from p_user
     and ((v_email <> '' and s.email_key = v_email) or (v_phone <> '' and s.phone_key = v_phone))
   order by s.created_at desc limit 1;
  if not found then return; end if;
  insert into public.axon_sanctions (user_id, kind, reason, email_key, phone_key, evade_until, evasion_of)
  values (p_user, 'ban',
          'This account uses an email address or phone number from an account that was banned or suspended in the last 30 days.',
          v_email, v_phone, now() + interval '30 days', coalesce(v_hit.evasion_of, v_hit.id));
end $$;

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
  perform public.axon_check_evasion(new.id);
  return new;
end $$;

-- What the signed-in person sees about their own account: how it stands, why, until when, and
-- where their request for a review is.
create or replace function public.axon_my_standing() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_list jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('standing', 'good', 'sanctions', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(x.j order by x.lvl desc, x.created desc), '[]'::jsonb) into v_list
  from (
    select s.created_at as created,
           case s.kind when 'ban' then 3 when 'suspend' then 2 else 1 end as lvl,
           jsonb_build_object(
             'id', s.id, 'kind', s.kind, 'reason', s.reason, 'created_at', s.created_at, 'ends_at', s.ends_at,
             'evasion', s.evasion_of is not null,
             'appeal', (select jsonb_build_object('id', a.id, 'status', a.status, 'message', a.message,
                                                  'created_at', a.created_at, 'decided_at', a.decided_at,
                                                  'decision_note', a.decision_note)
                          from public.axon_appeals a where a.sanction_id = s.id
                         order by a.created_at desc limit 1),
             'next_appeal_at', (select a.decided_at + interval '7 days' from public.axon_appeals a
                                 where a.sanction_id = s.id and a.status = 'denied'
                                 order by a.created_at desc limit 1),
             'can_appeal', not exists (select 1 from public.axon_appeals a where a.sanction_id = s.id and a.status = 'open')
                           and not exists (select 1 from public.axon_appeals a
                                            where a.sanction_id = s.id and a.status = 'denied'
                                              and a.decided_at > now() - interval '7 days')
                           and (select count(*) from public.axon_appeals a where a.sanction_id = s.id) < 5
           ) as j
      from public.axon_sanctions s
     where s.user_id = v_uid and s.lifted_at is null and (s.ends_at is null or s.ends_at > now())
  ) x;
  return jsonb_build_object('standing', public.axon_standing(v_uid), 'sanctions', v_list);
end $$;

-- "I think this is a mistake": a request for a review of one action.
create or replace function public.axon_appeal_request(p_sanction uuid, p_message text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.axon_sanctions;
  v_msg text := trim(coalesce(p_message, ''));
  v_last public.axon_appeals;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into s from public.axon_sanctions
   where id = p_sanction and user_id = auth.uid() and lifted_at is null and (ends_at is null or ends_at > now());
  if not found then raise exception 'There is nothing to review here.'; end if;
  if char_length(v_msg) < 10 then raise exception 'Tell us why, in a few words (at least 10 characters).'; end if;
  if char_length(v_msg) > 1000 then raise exception 'Keep it under 1000 characters.'; end if;
  if exists (select 1 from public.axon_appeals where sanction_id = s.id and status = 'open') then
    raise exception 'You already asked for a review. We will answer here.';
  end if;
  if (select count(*) from public.axon_appeals where sanction_id = s.id) >= 5 then
    raise exception 'You have used all the review requests for this action. Please contact us.';
  end if;
  select * into v_last from public.axon_appeals
   where sanction_id = s.id and status = 'denied' order by created_at desc limit 1;
  if found and v_last.decided_at > now() - interval '7 days' then
    raise exception 'You can ask again after %.', to_char(v_last.decided_at + interval '7 days', 'DD Mon YYYY');
  end if;
  insert into public.axon_appeals (sanction_id, user_id, message) values (s.id, auth.uid(), v_msg) returning id into v_id;
  return v_id;
end $$;
