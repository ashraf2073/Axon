-- AXON database setup, part 2 of 13. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


create table if not exists public.axon_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.axon_profiles (id) on delete set null,
  role text not null default '',
  store_name text not null default '',
  type text not null check (type in ('feature', 'bug', 'improvement', 'praise', 'other')),
  priority text not null default 'low' check (priority in ('low', 'medium', 'high')),
  message text not null check (char_length(message) between 5 and 2000),
  contact_name text not null default '',
  contact_email text not null default '',
  status text not null default 'new'
    check (status in ('new', 'reviewing', 'planned', 'done', 'dismissed')),
  created_at timestamptz not null default now()
);
create index if not exists axon_feedback_user_idx on public.axon_feedback (user_id, created_at desc);

-- Admin passcode (hashed) and a log of failed attempts used for lock-outs.
create table if not exists public.axon_admin (
  id boolean primary key default true check (id),
  code_hash text
);
-- Older copies of this file made the hash mandatory (and filled it with a sample passcode).
alter table public.axon_admin alter column code_hash drop not null;
create table if not exists public.axon_attempts (
  id bigint generated always as identity primary key,
  kind text not null,
  key text not null,
  ok boolean not null default false,
  at timestamptz not null default now()
);
create index if not exists axon_attempts_lookup on public.axon_attempts (kind, key, at);

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------

drop trigger if exists axon_products_touch on public.axon_products;
create trigger axon_products_touch before update on public.axon_products
  for each row execute function public.axon_touch();

drop trigger if exists axon_orders_touch on public.axon_orders;
create trigger axon_orders_touch before update on public.axon_orders
  for each row execute function public.axon_touch();

create or replace function public.axon_limit_stores() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if (select count(*) from public.axon_stores where owner_id = new.owner_id) >= 10 then
    raise exception 'You can have up to 10 businesses';
  end if;
  return new;
end $$;
drop trigger if exists axon_stores_limit on public.axon_stores;
create trigger axon_stores_limit before insert on public.axon_stores
  for each row execute function public.axon_limit_stores();

-- Create the profile row whenever someone signs up (owner or customer).
create or replace function public.axon_new_user() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.axon_profiles (id, role, full_name, phone, email)
  values (
    new.id,
    case when new.raw_user_meta_data ->> 'axon_role' = 'owner' then 'owner' else 'customer' end,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 80),
    left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 30),
    lower(coalesce(new.email, ''))
  )
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists axon_on_auth_user_created on auth.users;
create trigger axon_on_auth_user_created after insert on auth.users
  for each row execute function public.axon_new_user();

-- ---------------------------------------------------------------------
-- Ownership helper (used by the security policies)
-- ---------------------------------------------------------------------

create or replace function public.axon_is_owner(p_store uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.axon_stores s
    where s.id = p_store and s.owner_id = auth.uid()
  )
$$;

-- ---------------------------------------------------------------------
-- Row Level Security: who can see and change what
-- ---------------------------------------------------------------------

alter table public.axon_profiles enable row level security;
alter table public.axon_stores enable row level security;
alter table public.axon_products enable row level security;
alter table public.axon_orders enable row level security;
alter table public.axon_order_items enable row level security;
alter table public.axon_sales enable row level security;
alter table public.axon_expenses enable row level security;
alter table public.axon_wishlists enable row level security;
alter table public.axon_feedback enable row level security;
alter table public.axon_admin enable row level security;
alter table public.axon_attempts enable row level security;

-- Signed-out visitors never touch tables directly.
revoke all on public.axon_profiles, public.axon_stores, public.axon_products,
  public.axon_orders, public.axon_order_items, public.axon_sales,
  public.axon_expenses, public.axon_wishlists, public.axon_feedback,
  public.axon_admin, public.axon_attempts from anon;
-- Secret tables are not reachable by signed-in users either.
revoke all on public.axon_admin, public.axon_attempts from authenticated;

-- Profiles: read own, change only harmless fields (never role or email).
drop policy if exists axon_profiles_select on public.axon_profiles;
create policy axon_profiles_select on public.axon_profiles
  for select to authenticated using (id = (select auth.uid()));
drop policy if exists axon_profiles_update on public.axon_profiles;
create policy axon_profiles_update on public.axon_profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke insert, update, delete on public.axon_profiles from authenticated;
grant select on public.axon_profiles to authenticated;
grant update (full_name, phone, date_format, consent_at, consent_contact)
  on public.axon_profiles to authenticated;

-- Stores: every signed-in user can browse; only the owner changes.
drop policy if exists axon_stores_select on public.axon_stores;
create policy axon_stores_select on public.axon_stores
  for select to authenticated using (true);
drop policy if exists axon_stores_insert on public.axon_stores;
create policy axon_stores_insert on public.axon_stores
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (select 1 from public.axon_profiles p
                where p.id = (select auth.uid()) and p.role = 'owner')
  );
drop policy if exists axon_stores_update on public.axon_stores;
create policy axon_stores_update on public.axon_stores
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists axon_stores_delete on public.axon_stores;
create policy axon_stores_delete on public.axon_stores
  for delete to authenticated using (owner_id = (select auth.uid()));

-- Products: customers see active items; the owner sees and edits everything.
drop policy if exists axon_products_select on public.axon_products;
create policy axon_products_select on public.axon_products
  for select to authenticated using (active or public.axon_is_owner(store_id));
drop policy if exists axon_products_write on public.axon_products;
create policy axon_products_write on public.axon_products
  for all to authenticated
  using (public.axon_is_owner(store_id)) with check (public.axon_is_owner(store_id));

-- Expenses: the owner only.
drop policy if exists axon_expenses_all on public.axon_expenses;
create policy axon_expenses_all on public.axon_expenses
  for all to authenticated
  using (public.axon_is_owner(store_id)) with check (public.axon_is_owner(store_id));

-- Sales, orders and order lines are written only by the functions below,
-- so stock and totals can never be faked from the client.
drop policy if exists axon_sales_select on public.axon_sales;
create policy axon_sales_select on public.axon_sales
  for select to authenticated using (public.axon_is_owner(store_id));
drop policy if exists axon_orders_select on public.axon_orders;
create policy axon_orders_select on public.axon_orders
  for select to authenticated
  using (customer_id = (select auth.uid()) or public.axon_is_owner(store_id));
drop policy if exists axon_order_items_select on public.axon_order_items;
create policy axon_order_items_select on public.axon_order_items
  for select to authenticated
  using (exists (
    select 1 from public.axon_orders o
    where o.id = order_id
      and (o.customer_id = (select auth.uid()) or public.axon_is_owner(o.store_id))
  ));
revoke insert, update, delete on public.axon_sales, public.axon_orders,
  public.axon_order_items from authenticated;

-- Wishlist: private to each customer.
drop policy if exists axon_wishlists_all on public.axon_wishlists;
create policy axon_wishlists_all on public.axon_wishlists
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Feedback: people read their own; submitting goes through a function.
drop policy if exists axon_feedback_select on public.axon_feedback;
create policy axon_feedback_select on public.axon_feedback
  for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.axon_feedback from authenticated;
