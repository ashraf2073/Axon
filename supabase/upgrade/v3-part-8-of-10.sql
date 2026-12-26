-- AXON database update (version 3), part 8 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- Admin side. The passcode is checked (and wrong guesses locked out) by axon_admin itself.
create or replace function public.axon_admin_moderate(p_code text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb;
  v_data jsonb;
  v_q text := lower(trim(coalesce(p_args ->> 'q', '')));
  v_digits text;
  v_phone text;
  v_user uuid;
  v_id uuid;
  v_kind text := p_args ->> 'kind';
  v_days int;
  v_reason text := trim(coalesce(p_args ->> 'reason', ''));
  v_note text := left(trim(coalesce(p_args ->> 'note', '')), 500);
  v_level int;
  v_prof public.axon_profiles;
  v_sanc public.axon_sanctions;
  v_app public.axon_appeals;
  v_row public.axon_sanctions;
begin
  v_gate := public.axon_admin(p_code, 'login', '{}'::jsonb);
  if not coalesce((v_gate ->> 'ok')::boolean, false) then return v_gate; end if;

  if p_action = 'find_accounts' then
    if char_length(v_q) < 3 then return jsonb_build_object('ok', false, 'error', 'bad_request'); end if;
    v_digits := regexp_replace(v_q, '[^0-9]', '', 'g');
    v_phone := public.axon_phone_key(v_q);
    select coalesce(jsonb_agg(r.j order by r.at desc), '[]'::jsonb) into v_data
      from (select p.created_at as at,
                   jsonb_build_object(
                     'id', p.id, 'role', p.role, 'full_name', p.full_name, 'email', p.email, 'phone', p.phone,
                     'customer_code', p.customer_code, 'walkin', p.walkin, 'created_at', p.created_at,
                     'standing', public.axon_standing(p.id),
                     'stores', coalesce((select jsonb_agg(s.name order by s.name) from public.axon_stores s where s.owner_id = p.id), '[]'::jsonb),
                     'actions', (select count(*) from public.axon_sanctions x where x.user_id = p.id)) as j
              from public.axon_profiles p
             where lower(p.full_name) like '%' || v_q || '%'
                or lower(p.email) like '%' || v_q || '%'
                or (v_phone <> '' and public.axon_phone_key(p.phone) = v_phone)
                or (length(v_digits) >= 6 and regexp_replace(p.phone, '[^0-9]', '', 'g') like '%' || v_digits || '%')
                or lower(coalesce(p.customer_code, '')) = v_q
                or exists (select 1 from public.axon_stores s
                            where s.owner_id = p.id and (lower(s.name) like '%' || v_q || '%' or lower(s.code) = v_q))
             order by p.created_at desc limit 20) r;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'list_sanctions' then
    select coalesce(jsonb_agg(r.j order by r.live desc, r.at desc), '[]'::jsonb) into v_data
      from (select s.created_at as at,
                   (s.lifted_at is null and (s.ends_at is null or s.ends_at > now())) as live,
                   jsonb_build_object(
                     'id', s.id, 'kind', s.kind, 'reason', s.reason, 'created_at', s.created_at, 'ends_at', s.ends_at,
                     'lifted_at', s.lifted_at, 'lifted_note', s.lifted_note, 'evade_until', s.evade_until,
                     'evasion', s.evasion_of is not null,
                     'live', (s.lifted_at is null and (s.ends_at is null or s.ends_at > now())),
                     'user_id', s.user_id, 'full_name', coalesce(p.full_name, ''), 'role', p.role,
                     'email', coalesce(nullif(p.email, ''), s.email_key), 'phone', coalesce(nullif(p.phone, ''), s.phone_key),
                     'account_deleted', s.user_id is null,
                     'open_appeals', (select count(*) from public.axon_appeals a where a.sanction_id = s.id and a.status = 'open')) as j
              from public.axon_sanctions s
              left join public.axon_profiles p on p.id = s.user_id
             where (s.lifted_at is null and (s.ends_at is null or s.ends_at > now()))
                or greatest(s.created_at, coalesce(s.lifted_at, s.ends_at, s.created_at)) > now() - interval '30 days'
             order by s.created_at desc limit 200) r;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'list_appeals' then
    select coalesce(jsonb_agg(r.j order by (r.j ->> 'status') = 'open' desc, r.at desc), '[]'::jsonb) into v_data
      from (select a.created_at as at,
                   jsonb_build_object(
                     'id', a.id, 'status', a.status, 'message', a.message, 'created_at', a.created_at,
                     'decided_at', a.decided_at, 'decision_note', a.decision_note,
                     'sanction_id', s.id, 'kind', s.kind, 'reason', s.reason, 'sanction_at', s.created_at, 'ends_at', s.ends_at,
                     'evasion', s.evasion_of is not null,
                     'full_name', coalesce(p.full_name, ''), 'role', p.role,
                     'email', coalesce(nullif(p.email, ''), s.email_key), 'phone', coalesce(nullif(p.phone, ''), s.phone_key)) as j
              from public.axon_appeals a
              join public.axon_sanctions s on s.id = a.sanction_id
              left join public.axon_profiles p on p.id = s.user_id
             where a.status = 'open' or a.decided_at > now() - interval '60 days'
             order by a.created_at desc limit 200) r;
    return jsonb_build_object('ok', true, 'data', v_data);
  end if;

  begin
    v_id := (p_args ->> 'id')::uuid;
    v_user := (p_args ->> 'user_id')::uuid;
    v_days := nullif(p_args ->> 'days', '')::int;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end;

  if p_action = 'sanction' then
    if v_kind is null or v_kind not in ('restrict', 'suspend', 'ban') or v_user is null then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end if;
    if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
      return jsonb_build_object('ok', false, 'error', 'reason_needed');
    end if;
    if v_days is not null and v_days not between 1 and 365 then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end if;
    if v_kind = 'suspend' and v_days is null then
      return jsonb_build_object('ok', false, 'error', 'days_needed');
    end if;
    select * into v_prof from public.axon_profiles where id = v_user;
    if not found then return jsonb_build_object('ok', false, 'error', 'no_account'); end if;
    v_level := case v_kind when 'ban' then 3 when 'suspend' then 2 else 1 end;
    if exists (select 1 from public.axon_sanctions s
                where s.user_id = v_user and s.lifted_at is null and (s.ends_at is null or s.ends_at > now())
                  and (case s.kind when 'ban' then 3 when 'suspend' then 2 else 1 end) >= v_level) then
      return jsonb_build_object('ok', false, 'error', 'already_sanctioned');
    end if;
    -- a stronger action replaces the weaker ones that are still running
    update public.axon_sanctions s
       set lifted_at = now(), lifted_note = 'Replaced by a ' || v_kind
     where s.user_id = v_user and s.lifted_at is null and (s.ends_at is null or s.ends_at > now());
    insert into public.axon_sanctions (user_id, kind, reason, email_key, phone_key, ends_at, evade_until)
    values (v_user, v_kind, v_reason,
            case when v_prof.walkin then '' else public.axon_email_key(v_prof.email) end,
            public.axon_phone_key(v_prof.phone),
            case when v_kind = 'ban' then null when v_days is not null then now() + make_interval(days => v_days) end,
            case when v_kind in ('ban', 'suspend') then now() + interval '30 days' end)
    returning * into v_row;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'ends_at', v_row.ends_at));

  elsif p_action = 'lift_sanction' then
    select * into v_sanc from public.axon_sanctions where id = v_id for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    if v_sanc.lifted_at is not null or (v_sanc.ends_at is not null and v_sanc.ends_at <= now()) then
      return jsonb_build_object('ok', false, 'error', 'already_decided');
    end if;
    update public.axon_sanctions set lifted_at = now(), lifted_note = v_note where id = v_id;
    update public.axon_appeals set status = 'granted', decided_at = now(), decision_note = v_note
     where sanction_id = v_id and status = 'open';
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id));

  elsif p_action = 'decide_appeal' then
    select * into v_app from public.axon_appeals where id = v_id for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    if v_app.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;
    if p_args ->> 'decision' not in ('grant', 'deny') then return jsonb_build_object('ok', false, 'error', 'bad_request'); end if;
    update public.axon_appeals
       set status = case when p_args ->> 'decision' = 'grant' then 'granted' else 'denied' end,
           decided_at = now(), decision_note = v_note
     where id = v_id;
    if p_args ->> 'decision' = 'grant' then
      update public.axon_sanctions set lifted_at = now(), lifted_note = 'Review granted' || case when v_note <> '' then ': ' || v_note else '' end
       where id = v_app.sanction_id and lifted_at is null;
    end if;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id,
      'status', case when p_args ->> 'decision' = 'grant' then 'granted' else 'denied' end));
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');
end $$;

-- ---- star ratings ----------------------------------------------------------------------

alter table public.axon_stores add column if not exists rating_avg numeric(3, 2) not null default 0;
alter table public.axon_stores add column if not exists rating_count int not null default 0;
alter table public.axon_orders add column if not exists review_skipped_at timestamptz;
