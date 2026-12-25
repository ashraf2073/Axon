-- AXON database update (version 3), part 6 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- =====================================================================
-- Version 5: ban, suspend and restrict accounts, review requests, and star
-- ratings for businesses.
--
-- restrict = the person can sign in and look around but cannot change anything
--            (no orders, messages, products, sales or reviews).
-- suspend  = the account is closed for a number of days, then opens again by itself.
-- ban      = the account is closed until the AXON team lifts it.
-- A new account that uses the email address or phone number of an account that was banned or
-- suspended in the last 30 days is created banned. Everybody can ask for a review.
-- =====================================================================

-- A phone number as digits with the country code, the same way the app and the axon-walkin
-- function write it (Kenya is the default). Empty when it cannot be a phone number.
create or replace function public.axon_phone_key(p text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_raw text := trim(coalesce(p, ''));
  v_d text := regexp_replace(trim(coalesce(p, '')), '[^0-9]', '', 'g');
begin
  if v_d = '' then return ''; end if;
  if left(v_raw, 1) = '+' then
    null;
  elsif left(v_raw, 2) = '00' then
    v_d := substr(v_d, 3);
  elsif left(v_d, 1) = '0' and length(v_d) = 10 then
    v_d := '254' || substr(v_d, 2);
  elsif length(v_d) = 9 and left(v_d, 1) in ('1', '7') then
    v_d := '254' || v_d;
  end if;
  return case when v_d ~ '^[0-9]{9,15}$' then v_d else '' end;
end $$;

-- An email address as the mailbox it really is: lower case, without a "+tag", and for Gmail
-- without dots, so name+shop@gmail.com and n.ame@gmail.com are the same mailbox as name@gmail.com.
create or replace function public.axon_email_key(p text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  v_e text := lower(trim(coalesce(p, '')));
  v_at int := position('@' in v_e);
  v_local text;
  v_domain text;
begin
  if v_at < 2 then return ''; end if;
  v_local := split_part(substr(v_e, 1, v_at - 1), '+', 1);
  v_domain := substr(v_e, v_at + 1);
  if v_domain in ('gmail.com', 'googlemail.com') then
    v_local := replace(v_local, '.', '');
    v_domain := 'gmail.com';
  end if;
  return case when v_local = '' then '' else v_local || '@' || v_domain end;
end $$;

-- Every action taken against an account. The row stays when the account is deleted, because the
-- 30 day rule for the same email or phone number must still work.
create table if not exists public.axon_sanctions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('restrict', 'suspend', 'ban')),
  reason text not null check (char_length(reason) between 5 and 500),
  email_key text not null default '',
  phone_key text not null default '',
  created_at timestamptz not null default now(),
  ends_at timestamptz,
  -- until when a new account with the same email or phone number is banned too (ban and suspend only)
  evade_until timestamptz,
  lifted_at timestamptz,
  lifted_note text not null default '',
  -- set when the action was made automatically because a new account matched an earlier one
  evasion_of uuid references public.axon_sanctions (id) on delete set null,
  emailed_at timestamptz,
  check (kind <> 'suspend' or ends_at is not null),
  check (kind <> 'ban' or ends_at is null)
);
create index if not exists axon_sanctions_user_idx on public.axon_sanctions (user_id) where lifted_at is null;
create index if not exists axon_sanctions_email_idx on public.axon_sanctions (email_key) where email_key <> '';
create index if not exists axon_sanctions_phone_idx on public.axon_sanctions (phone_key) where phone_key <> '';

create table if not exists public.axon_appeals (
  id uuid primary key default gen_random_uuid(),
  sanction_id uuid not null references public.axon_sanctions (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  message text not null check (char_length(message) between 10 and 1000),
  status text not null default 'open' check (status in ('open', 'granted', 'denied')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decision_note text not null default ''
);
create unique index if not exists axon_appeals_one_open on public.axon_appeals (sanction_id) where status = 'open';
create index if not exists axon_appeals_status_idx on public.axon_appeals (status, created_at desc);

alter table public.axon_sanctions enable row level security;
alter table public.axon_appeals enable row level security;
revoke all on public.axon_sanctions, public.axon_appeals from public, anon, authenticated;

-- How an account stands right now: good, restricted, suspended or banned (the strongest live action).
create or replace function public.axon_standing(p_user uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select case max(case s.kind when 'ban' then 3 when 'suspend' then 2 else 1 end)
             when 3 then 'banned' when 2 then 'suspended' when 1 then 'restricted' end
      from public.axon_sanctions s
     where s.user_id = p_user and s.lifted_at is null and (s.ends_at is null or s.ends_at > now())
  ), 'good')
$$;

-- A business is hidden from customers while its owner is suspended or banned.
create or replace function public.axon_owner_visible(p_owner uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (
    select 1 from public.axon_sanctions s
     where s.user_id = p_owner and s.kind in ('suspend', 'ban')
       and s.lifted_at is null and (s.ends_at is null or s.ends_at > now()))
$$;
create or replace function public.axon_store_visible(p_store uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select public.axon_owner_visible(s.owner_id) from public.axon_stores s where s.id = p_store), false)
$$;

drop policy if exists axon_stores_select on public.axon_stores;
create policy axon_stores_select on public.axon_stores
  for select to authenticated
  using (owner_id = (select auth.uid()) or public.axon_owner_visible(owner_id));
drop policy if exists axon_products_select on public.axon_products;
create policy axon_products_select on public.axon_products
  for select to authenticated
  using ((active and public.axon_store_visible(store_id)) or public.axon_is_owner(store_id));

-- The gate on every change a person can make. It looks at who is asking (auth.uid()), so it also
-- holds for the functions the app calls. Work done by the server itself (no signed-in person) and
-- the clean-up when an account is deleted are not stopped.
create or replace function public.axon_guard_write() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_standing text;
begin
  if auth.uid() is not null and not (tg_op = 'DELETE' and pg_trigger_depth() > 1) then
    v_standing := public.axon_standing(auth.uid());
    if v_standing <> 'good' then
      raise exception '%', case v_standing
        when 'restricted' then 'Your account is restricted, so you cannot make changes right now. You can still look around and ask for a review.'
        when 'suspended' then 'Your account is suspended. You can ask for a review.'
        else 'Your account is banned. You can ask for a review.' end;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- Nobody can order from a business whose owner is under any action.
create or replace function public.axon_guard_order_target() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid;
begin
  select owner_id into v_owner from public.axon_stores where id = new.store_id;
  if v_owner is not null and public.axon_standing(v_owner) <> 'good' then
    raise exception 'This business cannot take orders right now.';
  end if;
  return new;
end $$;

drop trigger if exists axon_guard_stores on public.axon_stores;
create trigger axon_guard_stores before insert or update or delete on public.axon_stores
  for each row execute function public.axon_guard_write();
drop trigger if exists axon_guard_products on public.axon_products;
create trigger axon_guard_products before insert or update or delete on public.axon_products
  for each row execute function public.axon_guard_write();
drop trigger if exists axon_guard_expenses on public.axon_expenses;
create trigger axon_guard_expenses before insert or update or delete on public.axon_expenses
  for each row execute function public.axon_guard_write();
drop trigger if exists axon_guard_sales on public.axon_sales;
create trigger axon_guard_sales before insert or update on public.axon_sales
  for each row execute function public.axon_guard_write();
drop trigger if exists axon_guard_orders on public.axon_orders;
create trigger axon_guard_orders before insert or update on public.axon_orders
  for each row execute function public.axon_guard_write();
drop trigger if exists axon_guard_order_target on public.axon_orders;
create trigger axon_guard_order_target before insert on public.axon_orders
  for each row execute function public.axon_guard_order_target();
drop trigger if exists axon_guard_messages on public.axon_messages;
create trigger axon_guard_messages before insert on public.axon_messages
  for each row execute function public.axon_guard_write();
drop trigger if exists axon_guard_verifications on public.axon_verifications;
create trigger axon_guard_verifications before insert on public.axon_verifications
  for each row execute function public.axon_guard_write();
