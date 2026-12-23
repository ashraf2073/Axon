-- AXON database setup, part 8 of 10. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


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
-- sign in with TriBridge. A new person who arrives this way has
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
