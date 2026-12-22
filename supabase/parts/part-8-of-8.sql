-- AXON database setup, part 8 of 8. Run the parts in order, one at a time.
-- When this last part says Success, the database is ready.


-- Admin side. The passcode is checked (and wrong guesses are locked out) by axon_admin itself.
create or replace function public.axon_admin_verify(p_code text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb;
  v_id uuid;
  v_row public.axon_verifications;
  v_note text;
  v_decision text;
  v_data jsonb;
begin
  v_gate := public.axon_admin(p_code, 'login', '{}'::jsonb);
  if not coalesce((v_gate ->> 'ok')::boolean, false) then return v_gate; end if;
  perform public.axon_expire_verifications();

  if p_action = 'list_verifications' then
    select coalesce(jsonb_agg(to_jsonb(v) order by v.submitted_at), '[]'::jsonb) into v_data
      from (select r.id, r.status, r.doc_type, r.note, r.photo_paths, r.doc_paths, r.submitted_at,
                   r.decided_at, r.decision_note, r.emailed_submitted_at, r.emailed_decided_at,
                   r.submitted_at + interval '30 days' as expires_at,
                   s.id as store_id, s.name as store_name, s.kind as store_kind, s.code as store_code,
                   s.location as store_location, s.phone as store_phone, s.lat, s.lng,
                   p.full_name as owner_name, p.email as owner_email, p.phone as owner_phone
              from public.axon_verifications r
              join public.axon_stores s on s.id = r.store_id
              join public.axon_profiles p on p.id = r.owner_id
             where r.status = 'pending' or r.decided_at > now() - interval '60 days'
             order by r.submitted_at limit 300) v;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'decide_verification' then
    begin
      v_id := (p_args ->> 'id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end;
    v_decision := p_args ->> 'decision';
    v_note := left(coalesce(p_args ->> 'note', ''), 500);
    if v_decision is null or v_decision not in ('approve', 'reject') then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end if;
    select * into v_row from public.axon_verifications where id = v_id for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    if v_row.status = 'expired' then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
    if v_row.status <> 'pending' then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;
    if v_decision = 'approve' then
      update public.axon_verifications
         set status = 'approved', decided_at = now(), decision_note = v_note where id = v_id;
      update public.axon_stores set verified = true, verified_at = now() where id = v_row.store_id;
    else
      update public.axon_verifications
         set status = 'rejected', decided_at = now(), decision_note = v_note where id = v_id;
    end if;
    return jsonb_build_object('ok', true, 'data',
      jsonb_build_object('id', v_id, 'status', case when v_decision = 'approve' then 'approved' else 'rejected' end));
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');
end $$;

-- ---------------------------------------------------------------------
-- Sign in with TriBridge or Google. A new person who arrives this way has
-- no role yet, so they start as a customer. Within 15 minutes of creating
-- the account they may choose "owner" once, but only if they have not
-- created a business or placed an order. Email accounts never use this.
-- ---------------------------------------------------------------------

create or replace function public.axon_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.axon_profiles (id, role, full_name, phone, email)
  values (
    new.id,
    case when new.raw_user_meta_data ->> 'axon_role' = 'owner' then 'owner' else 'customer' end,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), new.raw_user_meta_data ->> 'name', ''), 80),
    left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 30),
    lower(coalesce(new.email, ''))
  )
  on conflict (id) do nothing;
  return new;
end $$;

create or replace function public.axon_claim_role(p_role text) returns jsonb
language plpgsql security definer set search_path = public, auth, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.axon_profiles;
  v_provider text;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if p_role is null or p_role not in ('owner', 'customer') then raise exception 'Choose owner or customer'; end if;
  select * into v_profile from public.axon_profiles where id = v_uid;
  if not found then return jsonb_build_object('ok', false); end if;
  if v_profile.role = p_role then return jsonb_build_object('ok', true, 'role', p_role); end if;
  select coalesce(raw_app_meta_data ->> 'provider', 'email') into v_provider from auth.users where id = v_uid;
  if v_provider = 'email'
     or v_profile.created_at < now() - interval '15 minutes'
     or exists (select 1 from public.axon_stores where owner_id = v_uid)
     or exists (select 1 from public.axon_orders where customer_id = v_uid) then
    return jsonb_build_object('ok', false);
  end if;
  update public.axon_profiles set role = p_role where id = v_uid;
  return jsonb_build_object('ok', true, 'role', p_role);
end $$;

-- ---------------------------------------------------------------------
-- Who may call the version 2 functions
-- ---------------------------------------------------------------------

revoke all on function
  public.axon_distance_km(double precision, double precision, double precision, double precision),
  public.axon_nearby_stores(double precision, double precision, text, double precision, int),
  public.axon_expire_verifications(),
  public.axon_request_verification(uuid, text, text, text[], text[]),
  public.axon_my_verification(uuid),
  public.axon_admin_verify(text, text, jsonb),
  public.axon_claim_role(text)
from public, anon, authenticated;

grant execute on function
  public.axon_distance_km(double precision, double precision, double precision, double precision),
  public.axon_nearby_stores(double precision, double precision, text, double precision, int),
  public.axon_request_verification(uuid, text, text, text[], text[]),
  public.axon_my_verification(uuid),
  public.axon_claim_role(text)
to authenticated;

-- Signed-out screens: the admin door again (it checks the passcode itself).
grant execute on function public.axon_admin_verify(text, text, jsonb) to anon, authenticated;
