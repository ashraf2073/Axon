-- =====================================================================
-- AXON backend for Supabase (Postgres 15 or newer)
--
-- HOW TO RUN: Supabase dashboard > SQL Editor > New query > paste this
-- whole file > Run. It is repeatable, so you can run it again after
-- updates without losing data.
--
-- Nothing needs editing: paste the whole file and run it. The admin passcode
-- is set in the admin section near the end. Anyone who can read this file
-- can read the passcode, so keep your GitHub repository private, or change
-- the passcode inside the app after the first run (Admin > Change passcode).
--
-- Every object is prefixed axon_ so it never clashes with other apps
-- that share the same Supabase project.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------

create or replace function public.axon_touch() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Random readable code such as TXN-7K2M9QXA (no look-alike characters).
create or replace function public.axon_code(p_prefix text, p_len int default 8) returns text
language plpgsql volatile set search_path = public, pg_temp as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v text := '';
  i int;
begin
  for i in 1..p_len loop
    v := v || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  end loop;
  return case when p_prefix = '' then v else p_prefix || '-' || v end;
end $$;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists public.axon_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'customer')),
  full_name text not null default '',
  phone text not null default '',
  email text not null default '',
  date_format text not null default 'DD/MM/YYYY'
    check (date_format in ('DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD')),
  consent_at timestamptz,
  consent_contact boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists axon_profiles_email_key on public.axon_profiles (email);

create or replace function public.axon_store_code() returns text
language plpgsql volatile set search_path = public, pg_temp as $$
declare v text;
begin
  loop
    v := public.axon_code('', 6);
    exit when not exists (select 1 from public.axon_stores where code = v);
  end loop;
  return v;
end $$;

create table if not exists public.axon_stores (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.axon_profiles (id) on delete cascade,
  code text not null unique default public.axon_store_code(),
  name text not null check (char_length(trim(name)) between 2 and 80),
  kind text not null default 'shop'
    check (kind in ('shop', 'farm', 'company', 'supermarket', 'service', 'other')),
  description text not null default '',
  location text not null default '',
  phone text not null default '',
  currency text not null default 'KES'
    check (currency in ('KES', 'USD', 'EUR', 'GBP', 'TZS', 'UGX', 'NGN')),
  payment_info text not null default '',
  logo_url text,
  created_at timestamptz not null default now()
);
create index if not exists axon_stores_owner_idx on public.axon_stores (owner_id);

create table if not exists public.axon_products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  category text not null default 'General',
  kind text not null default 'good' check (kind in ('good', 'farm', 'animal', 'service')),
  description text not null default '',
  unit text not null default 'piece',
  price numeric(14, 2) not null check (price >= 0),
  cost numeric(14, 2) not null default 0 check (cost >= 0),
  stock numeric(14, 3) not null default 0 check (stock >= 0),
  track_stock boolean not null default true,
  low_alert numeric(14, 3) not null default 0 check (low_alert >= 0),
  image_url text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists axon_products_store_idx on public.axon_products (store_id);

create table if not exists public.axon_orders (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  customer_id uuid references public.axon_profiles (id) on delete set null,
  customer_name text not null,
  customer_phone text not null default '',
  pay_method text not null check (pay_method in ('mpesa', 'cash', 'bank', 'card', 'airtel')),
  notes text not null default '',
  total numeric(14, 2) not null default 0,
  currency text not null default 'KES',
  status text not null default 'placed'
    check (status in ('placed', 'processing', 'complete', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists axon_orders_store_idx on public.axon_orders (store_id, created_at desc);
create index if not exists axon_orders_customer_idx on public.axon_orders (customer_id, created_at desc);

-- The store approves the payment by hand. AXON never touches the money.
alter table public.axon_orders add column if not exists payment_status text not null default 'awaiting';
alter table public.axon_orders drop constraint if exists axon_orders_payment_status_check;
alter table public.axon_orders add constraint axon_orders_payment_status_check
  check (payment_status in ('awaiting', 'approved'));
alter table public.axon_orders add column if not exists payment_approved_at timestamptz;
update public.axon_orders set payment_status = 'approved', payment_approved_at = coalesce(updated_at, created_at)
 where status = 'complete' and payment_status = 'awaiting';

create table if not exists public.axon_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.axon_orders (id) on delete cascade,
  product_id uuid references public.axon_products (id) on delete set null,
  name text not null,
  unit text not null default 'piece',
  image_url text,
  price numeric(14, 2) not null,
  qty numeric(14, 3) not null check (qty > 0)
);
create index if not exists axon_order_items_order_idx on public.axon_order_items (order_id);

create table if not exists public.axon_sales (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  product_id uuid references public.axon_products (id) on delete set null,
  order_id uuid references public.axon_orders (id) on delete set null,
  product_name text not null,
  unit text not null default 'piece',
  txn_id text not null,
  qty numeric(14, 3) not null check (qty > 0),
  unit_price numeric(14, 2) not null check (unit_price >= 0),
  total numeric(14, 2) generated always as (round(qty * unit_price, 2)) stored,
  customer text not null default '',
  note text not null default '',
  sold_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists axon_sales_store_idx on public.axon_sales (store_id, sold_at desc);
create index if not exists axon_sales_order_idx on public.axon_sales (order_id);

create table if not exists public.axon_expenses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  category text not null check (category in (
    'Rent', 'Wages', 'Stock', 'Utilities', 'Transport', 'Maintenance',
    'Insurance', 'Taxes', 'Marketing', 'Equipment', 'Other')),
  description text not null default '',
  payee text not null default '',
  amount numeric(14, 2) not null check (amount > 0),
  spent_on date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists axon_expenses_store_idx on public.axon_expenses (store_id, spent_on desc);

-- A phone that was offline makes up an id for each sale and expense it saves.
-- If the same one arrives twice (a bad signal can hide a reply), it counts once.
alter table public.axon_sales add column if not exists client_id uuid;
create unique index if not exists axon_sales_client_idx
  on public.axon_sales (store_id, client_id) where client_id is not null;
alter table public.axon_expenses add column if not exists client_id uuid;
create unique index if not exists axon_expenses_client_idx
  on public.axon_expenses (store_id, client_id) where client_id is not null;

create table if not exists public.axon_wishlists (
  user_id uuid not null references public.axon_profiles (id) on delete cascade,
  product_id uuid not null references public.axon_products (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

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

-- ---------------------------------------------------------------------
-- Functions the app calls (all check who the caller is)
-- ---------------------------------------------------------------------

-- Record a sale by hand and reduce stock. p_client makes it safe to send twice.
drop function if exists public.axon_record_sale(uuid, uuid, numeric, numeric, text, text, timestamptz);
create or replace function public.axon_record_sale(
  p_store uuid, p_product uuid, p_qty numeric,
  p_price numeric default null, p_customer text default '',
  p_note text default '', p_sold_at timestamptz default null,
  p_client uuid default null
) returns public.axon_sales
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_prod public.axon_products;
  v_price numeric;
  v_sale public.axon_sales;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.axon_is_owner(p_store) then raise exception 'You do not own this business'; end if;

  if p_client is not null then
    select * into v_sale from public.axon_sales where store_id = p_store and client_id = p_client;
    if found then return v_sale; end if;
  end if;

  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than zero'; end if;

  select * into v_prod from public.axon_products
   where id = p_product and store_id = p_store for update;
  if not found then raise exception 'Item not found'; end if;

  -- a second copy of the same sale may have finished while this one waited for the item
  if p_client is not null then
    select * into v_sale from public.axon_sales where store_id = p_store and client_id = p_client;
    if found then return v_sale; end if;
  end if;

  v_price := coalesce(p_price, v_prod.price);
  if v_price < 0 then raise exception 'Price cannot be negative'; end if;

  if v_prod.track_stock then
    if v_prod.stock < p_qty then
      raise exception 'Only % % in stock', trim_scale(v_prod.stock)::text, v_prod.unit;
    end if;
    update public.axon_products set stock = stock - p_qty where id = v_prod.id;
  end if;

  insert into public.axon_sales
    (store_id, product_id, product_name, unit, txn_id, qty, unit_price, customer, note, sold_at, client_id)
  values
    (p_store, v_prod.id, v_prod.name, v_prod.unit, public.axon_code('TXN'), p_qty, v_price,
     left(trim(coalesce(p_customer, '')), 80), left(trim(coalesce(p_note, '')), 300),
     coalesce(p_sold_at, now()), p_client)
  returning * into v_sale;
  return v_sale;
end $$;

-- Add an expense. p_client makes it safe to send twice.
create or replace function public.axon_add_expense(
  p_store uuid, p_client uuid, p_category text, p_description text default '',
  p_payee text default '', p_amount numeric default null, p_spent_on date default null
) returns public.axon_expenses
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_row public.axon_expenses;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.axon_is_owner(p_store) then raise exception 'You do not own this business'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount you paid'; end if;

  insert into public.axon_expenses (store_id, category, description, payee, amount, spent_on, client_id)
  values (p_store, p_category, left(trim(coalesce(p_description, '')), 200),
          left(trim(coalesce(p_payee, '')), 120), p_amount, coalesce(p_spent_on, current_date), p_client)
  on conflict (store_id, client_id) where client_id is not null do nothing
  returning * into v_row;

  if not found then
    select * into v_row from public.axon_expenses where store_id = p_store and client_id = p_client;
  end if;
  return v_row;
end $$;

-- Delete a manual sale and put the stock back.
create or replace function public.axon_delete_sale(p_sale uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_sale public.axon_sales;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_sale from public.axon_sales where id = p_sale for update;
  if not found then raise exception 'Sale not found'; end if;
  if not public.axon_is_owner(v_sale.store_id) then raise exception 'You do not own this business'; end if;
  if v_sale.order_id is not null then
    raise exception 'This sale came from a customer order. Cancel the order instead.';
  end if;
  update public.axon_products set stock = stock + v_sale.qty
   where id = v_sale.product_id and track_stock;
  delete from public.axon_sales where id = v_sale.id;
end $$;

-- Customer checkout. Prices and totals come from the database, never the phone.
create or replace function public.axon_place_order(
  p_store uuid, p_items jsonb, p_pay_method text,
  p_name text, p_phone text, p_notes text default ''
) returns public.axon_orders
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_store public.axon_stores;
  v_order public.axon_orders;
  v_item jsonb;
  v_prod public.axon_products;
  v_qty numeric;
  v_total numeric := 0;
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := trim(coalesce(p_phone, ''));
begin
  if auth.uid() is null then raise exception 'Sign in to place an order'; end if;
  if not exists (select 1 from public.axon_profiles where id = auth.uid() and role = 'customer') then
    raise exception 'Only customer accounts can place orders';
  end if;
  select * into v_store from public.axon_stores where id = p_store;
  if not found then raise exception 'Store not found'; end if;
  if p_pay_method is null or p_pay_method not in ('mpesa', 'cash', 'bank', 'card', 'airtel') then
    raise exception 'Choose a payment method';
  end if;
  if char_length(v_name) < 2 then raise exception 'Enter your name'; end if;
  if char_length(v_phone) < 7 then raise exception 'Enter a valid phone number'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty';
  end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'Too many items in one order'; end if;

  insert into public.axon_orders
    (code, store_id, customer_id, customer_name, customer_phone, pay_method, notes, currency)
  values
    (public.axon_code('ORD'), p_store, auth.uid(), left(v_name, 80), left(v_phone, 30),
     p_pay_method, left(trim(coalesce(p_notes, '')), 500), v_store.currency)
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Invalid quantity'; end if;

    select * into v_prod from public.axon_products
     where id = (v_item ->> 'product_id')::uuid and store_id = p_store and active
     for update;
    if not found then raise exception 'An item in your cart is no longer available'; end if;

    if v_prod.track_stock then
      if v_prod.stock < v_qty then
        raise exception '% has only % % left', v_prod.name, trim_scale(v_prod.stock)::text, v_prod.unit;
      end if;
      update public.axon_products set stock = stock - v_qty where id = v_prod.id;
    end if;

    insert into public.axon_order_items (order_id, product_id, name, unit, image_url, price, qty)
    values (v_order.id, v_prod.id, v_prod.name, v_prod.unit, v_prod.image_url, v_prod.price, v_qty);
    v_total := v_total + round(v_prod.price * v_qty, 2);
  end loop;

  update public.axon_orders set total = v_total where id = v_order.id returning * into v_order;
  return v_order;
end $$;

-- Move an order along. The store owner can do any valid step; the customer
-- can only cancel an order that has not been accepted yet.
-- Stock is held from the moment of ordering and returned on cancel.
-- Revenue (sales rows) is created only when the order is marked complete.
create or replace function public.axon_set_order_status(p_order uuid, p_status text)
returns public.axon_orders
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_order public.axon_orders;
  v_is_owner boolean;
  v_is_customer boolean;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_status is null or p_status not in ('processing', 'complete', 'cancelled') then
    raise exception 'Unknown status';
  end if;
  select * into v_order from public.axon_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;

  v_is_owner := public.axon_is_owner(v_order.store_id);
  v_is_customer := v_order.customer_id = auth.uid();
  if not (v_is_owner or v_is_customer) then raise exception 'Not allowed'; end if;
  if not v_is_owner and not (v_order.status = 'placed' and p_status = 'cancelled') then
    raise exception 'You can only cancel an order the store has not accepted yet';
  end if;

  if not (
    (v_order.status = 'placed' and p_status in ('processing', 'complete', 'cancelled')) or
    (v_order.status = 'processing' and p_status in ('complete', 'cancelled')) or
    (v_order.status = 'complete' and p_status = 'cancelled')
  ) then
    raise exception 'An order that is % cannot be set to %', v_order.status, p_status;
  end if;

  if p_status = 'complete' then
    insert into public.axon_sales
      (store_id, product_id, order_id, product_name, unit, txn_id, qty, unit_price, customer, note, sold_at)
    select v_order.store_id, oi.product_id, v_order.id, oi.name, oi.unit, v_order.code,
           oi.qty, oi.price, v_order.customer_name, 'Store order - ' || v_order.pay_method, now()
      from public.axon_order_items oi where oi.order_id = v_order.id;
  elsif p_status = 'cancelled' then
    if v_order.status = 'complete' then
      delete from public.axon_sales where order_id = v_order.id;
    end if;
    update public.axon_products p set stock = p.stock + x.qty
      from (select product_id, sum(qty) as qty from public.axon_order_items
             where order_id = v_order.id and product_id is not null group by product_id) x
     where p.id = x.product_id and p.track_stock;
  end if;

  update public.axon_orders
     set status = p_status,
         payment_approved_at = case when p_status = 'complete' and payment_status <> 'approved' then now() else payment_approved_at end,
         payment_status = case when p_status = 'complete' then 'approved' else payment_status end
   where id = v_order.id returning * into v_order;
  return v_order;
end $$;

-- The store confirms it has the payment (cash, M-Pesa, card, bank, mobile money). The order moves on.
create or replace function public.axon_approve_payment(p_order uuid)
returns public.axon_orders
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_order public.axon_orders;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_order from public.axon_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if not public.axon_is_owner(v_order.store_id) then raise exception 'Not allowed'; end if;
  if v_order.status not in ('placed', 'processing') then
    raise exception 'An order that is % cannot have its payment approved', v_order.status;
  end if;
  if v_order.payment_status = 'approved' then return v_order; end if;
  update public.axon_orders
     set payment_status = 'approved', payment_approved_at = now(),
         status = case when status = 'placed' then 'processing' else status end
   where id = v_order.id returning * into v_order;
  return v_order;
end $$;

-- All dashboard and profit/loss numbers in one call, computed in the database
-- so they stay correct no matter how many sales a business has.
create or replace function public.axon_analytics(
  p_store uuid, p_from timestamptz default null,
  p_to timestamptz default null, p_tz text default 'UTC'
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_tz text := 'UTC';
  v_from timestamptz := coalesce(p_from, '-infinity'::timestamptz);
  v_to timestamptz := coalesce(p_to, 'infinity'::timestamptz);
  v_from_d date;
  v_to_d date;
  v_rev numeric; v_units numeric; v_cnt int; v_exp numeric;
  v_monthly jsonb; v_top jsonb; v_cats jsonb; v_low jsonb;
  v_new int; v_open int; v_pc int;
begin
  if not public.axon_is_owner(p_store) then raise exception 'You do not own this business'; end if;
  begin
    perform now() at time zone p_tz;
    v_tz := p_tz;
  exception when others then
    v_tz := 'UTC';
  end;
  v_from_d := case when p_from is null then '-infinity'::date else (p_from at time zone v_tz)::date end;
  v_to_d := case when p_to is null then 'infinity'::date else (p_to at time zone v_tz)::date end;

  select coalesce(sum(total), 0), coalesce(sum(qty), 0), count(*)
    into v_rev, v_units, v_cnt
    from public.axon_sales
   where store_id = p_store and sold_at >= v_from and sold_at < v_to;

  select coalesce(sum(amount), 0) into v_exp
    from public.axon_expenses
   where store_id = p_store and spent_on >= v_from_d and spent_on < v_to_d;

  select coalesce(jsonb_agg(jsonb_build_object(
           'month', to_char(m.m, 'YYYY-MM'),
           'revenue', coalesce(r.rev, 0),
           'expenses', coalesce(e.exp, 0)) order by m.m), '[]'::jsonb)
    into v_monthly
    from (select (date_trunc('month', now() at time zone v_tz) - make_interval(months => g))::date as m
            from generate_series(5, 0, -1) g) m
    left join (select date_trunc('month', sold_at at time zone v_tz)::date as m, sum(total) as rev
                 from public.axon_sales where store_id = p_store group by 1) r on r.m = m.m
    left join (select date_trunc('month', spent_on)::date as m, sum(amount) as exp
                 from public.axon_expenses where store_id = p_store group by 1) e on e.m = m.m;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.revenue desc), '[]'::jsonb) into v_top
    from (select max(product_name) as name, sum(qty) as units, sum(total) as revenue
            from public.axon_sales
           where store_id = p_store and sold_at >= v_from and sold_at < v_to
           group by coalesce(product_id::text, lower(product_name))
           order by sum(total) desc limit 5) t;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.amount desc), '[]'::jsonb) into v_cats
    from (select category, sum(amount) as amount
            from public.axon_expenses
           where store_id = p_store and spent_on >= v_from_d and spent_on < v_to_d
           group by category) t;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.name), '[]'::jsonb) into v_low
    from (select id, name, stock, low_alert, unit
            from public.axon_products
           where store_id = p_store and track_stock and low_alert > 0 and stock <= low_alert
           order by name limit 20) t;

  select count(*) filter (where status = 'placed'),
         count(*) filter (where status in ('placed', 'processing'))
    into v_new, v_open
    from public.axon_orders where store_id = p_store;

  select count(*) into v_pc from public.axon_products where store_id = p_store;

  return jsonb_build_object(
    'revenue', v_rev, 'expenses', v_exp, 'units', v_units, 'sales_count', v_cnt,
    'monthly', v_monthly, 'top_products', v_top, 'expense_breakdown', v_cats,
    'low_stock', v_low, 'new_orders', v_new, 'open_orders', v_open, 'product_count', v_pc);
end $$;

-- Feedback and suggestions to the AXON team.
create or replace function public.axon_submit_feedback(
  p_type text, p_priority text, p_message text,
  p_include_contact boolean default false, p_store uuid default null
) returns public.axon_feedback
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_prof public.axon_profiles;
  v_store_name text := '';
  v_row public.axon_feedback;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_prof from public.axon_profiles where id = auth.uid();
  if not found then raise exception 'Profile not found'; end if;
  if p_type is null or p_type not in ('feature', 'bug', 'improvement', 'praise', 'other') then
    raise exception 'Choose a type';
  end if;
  if p_priority is null or p_priority not in ('low', 'medium', 'high') then
    raise exception 'Choose a priority';
  end if;
  if char_length(trim(coalesce(p_message, ''))) < 5 then raise exception 'Please write a little more'; end if;
  if p_store is not null and public.axon_is_owner(p_store) then
    select name into v_store_name from public.axon_stores where id = p_store;
  end if;
  insert into public.axon_feedback
    (user_id, role, store_name, type, priority, message, contact_name, contact_email)
  values
    (auth.uid(), v_prof.role, coalesce(v_store_name, ''), p_type, p_priority,
     left(trim(p_message), 2000),
     case when p_include_contact then v_prof.full_name else '' end,
     case when p_include_contact then v_prof.email else '' end)
  returning * into v_row;
  return v_row;
end $$;

-- Permanently delete the caller's account and everything that belongs to it.
create or replace function public.axon_delete_account() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  delete from auth.users where id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- Admin area. One entry point: every call re-checks the passcode on the
-- server, and repeated wrong guesses are locked out.
-- ---------------------------------------------------------------------

create or replace function public.axon_admin(p_code text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_headers jsonb;
  v_key text;
  v_hash text;
  v_fail_key int;
  v_fail_all int;
  v_id uuid;
  v_status text;
  v_new text;
  v_data jsonb;
begin
  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  exception when others then
    v_headers := '{}'::jsonb;
  end;
  v_key := coalesce(nullif(v_headers ->> 'cf-connecting-ip', ''),
                    nullif(trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
                    'unknown');

  delete from public.axon_attempts where at < now() - interval '1 day';
  select count(*) filter (where key = v_key), count(*) into v_fail_key, v_fail_all
    from public.axon_attempts
   where kind = 'admin' and not ok and at > now() - interval '15 minutes';
  if v_fail_key >= 5 or v_fail_all >= 40 then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;

  select code_hash into v_hash from public.axon_admin where id;
  if v_hash is null or extensions.crypt(coalesce(p_code, ''), v_hash) <> v_hash then
    insert into public.axon_attempts (kind, key, ok) values ('admin', v_key, false);
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  delete from public.axon_attempts where kind = 'admin' and key = v_key;

  if p_action = 'login' then
    return jsonb_build_object('ok', true);

  elsif p_action = 'stats' then
    select jsonb_build_object(
      'owners', (select count(*) from public.axon_profiles where role = 'owner'),
      'customers', (select count(*) from public.axon_profiles where role = 'customer'),
      'stores', (select count(*) from public.axon_stores),
      'products', (select count(*) from public.axon_products),
      'orders', (select count(*) from public.axon_orders),
      'feedback', (select coalesce(jsonb_object_agg(status, c), '{}'::jsonb)
                     from (select status, count(*) as c from public.axon_feedback group by status) s))
      into v_data;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'list_feedback' then
    select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at desc), '[]'::jsonb) into v_data
      from (select id, type, priority, message, status, role, store_name,
                   contact_name, contact_email, created_at
              from public.axon_feedback order by created_at desc limit 500) f;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'set_status' then
    begin
      v_id := (p_args ->> 'id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end;
    v_status := p_args ->> 'status';
    if v_status is null or v_status not in ('new', 'reviewing', 'planned', 'done', 'dismissed') then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end if;
    update public.axon_feedback set status = v_status where id = v_id;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'not_found' end);

  elsif p_action = 'delete_feedback' then
    begin
      v_id := (p_args ->> 'id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end;
    delete from public.axon_feedback where id = v_id;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'not_found' end);

  elsif p_action = 'change_code' then
    v_new := coalesce(p_args ->> 'new_code', '');
    if char_length(v_new) < 8 or char_length(v_new) > 64 then
      return jsonb_build_object('ok', false, 'error', 'weak_code');
    end if;
    update public.axon_admin set code_hash = extensions.crypt(v_new, extensions.gen_salt('bf', 10)) where id;
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');
end $$;

-- ---------------------------------------------------------------------
-- Tidy-up for projects that ran an older version of this file: password
-- reset now uses a code sent by email, so the security-question parts go.
-- ---------------------------------------------------------------------

drop function if exists public.axon_has_security();
drop function if exists public.axon_set_security(text, text, text, text, text, text);
drop function if exists public.axon_get_questions(text);
drop function if exists public.axon_reset_password(text, text[], text);
drop function if exists public.axon_norm(text);
drop table if exists public.axon_security;

-- ---------------------------------------------------------------------
-- Who may call which function
-- ---------------------------------------------------------------------

revoke all on function
  public.axon_record_sale(uuid, uuid, numeric, numeric, text, text, timestamptz, uuid),
  public.axon_add_expense(uuid, uuid, text, text, text, numeric, date),
  public.axon_delete_sale(uuid),
  public.axon_place_order(uuid, jsonb, text, text, text, text),
  public.axon_set_order_status(uuid, text),
  public.axon_approve_payment(uuid),
  public.axon_analytics(uuid, timestamptz, timestamptz, text),
  public.axon_submit_feedback(text, text, text, boolean, uuid),
  public.axon_delete_account(),
  public.axon_admin(text, text, jsonb),
  public.axon_is_owner(uuid)
from public, anon, authenticated;

grant execute on function
  public.axon_record_sale(uuid, uuid, numeric, numeric, text, text, timestamptz, uuid),
  public.axon_add_expense(uuid, uuid, text, text, text, numeric, date),
  public.axon_delete_sale(uuid),
  public.axon_place_order(uuid, jsonb, text, text, text, text),
  public.axon_set_order_status(uuid, text),
  public.axon_approve_payment(uuid),
  public.axon_analytics(uuid, timestamptz, timestamptz, text),
  public.axon_submit_feedback(text, text, text, boolean, uuid),
  public.axon_delete_account(),
  public.axon_is_owner(uuid)
to authenticated;

-- Signed-out screens: the admin door (it checks the passcode itself).
grant execute on function
  public.axon_admin(text, text, jsonb)
to anon, authenticated;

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
-- sign in with TriBridge. Everything below is repeatable too.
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
create index if not exists axon_verifications_store_idx
  on public.axon_verifications (store_id, submitted_at desc);
create unique index if not exists axon_verifications_one_pending
  on public.axon_verifications (store_id) where status = 'pending';

-- Closed table: nobody reads or writes it directly. Owners use the functions below, the admin uses
-- axon_admin_verify, and the email function uses the service key.
alter table public.axon_verifications enable row level security;
revoke all on public.axon_verifications from anon, authenticated;

-- Private storage for the photos and papers. Files live in folders named
-- <owner id>/<business id>/, and only that owner can add or remove them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('axon-verification', 'axon-verification', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists axon_verify_files_select on storage.objects;
create policy axon_verify_files_select on storage.objects
  for select to authenticated
  using (bucket_id = 'axon-verification'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists axon_verify_files_insert on storage.objects;
create policy axon_verify_files_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'axon-verification'
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and (storage.foldername(name))[2] in
                  (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_verify_files_delete on storage.objects;
create policy axon_verify_files_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'axon-verification'
         and (storage.foldername(name))[1] = (select auth.uid())::text);

-- A request nobody answered in 30 days is declined.
create or replace function public.axon_expire_verifications() returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.axon_verifications
     set status = 'expired', decided_at = submitted_at + interval '30 days'
   where status = 'pending' and submitted_at <= now() - interval '30 days'
$$;

-- Send a verification request. The server, not the app, enforces every rule.
create or replace function public.axon_request_verification(
  p_store uuid, p_doc_type text, p_note text, p_photos text[], p_docs text[]
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_store public.axon_stores;
  v_last public.axon_verifications;
  v_prefix text;
  v_files text[];
  v_row public.axon_verifications;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into v_store from public.axon_stores where id = p_store and owner_id = v_uid;
  if not found then raise exception 'That business is not yours'; end if;
  if v_store.verified then raise exception 'This business is already verified'; end if;

  perform public.axon_expire_verifications();
  select * into v_last from public.axon_verifications
   where store_id = p_store order by submitted_at desc limit 1;
  if found and v_last.submitted_at > now() - interval '30 days' then
    if v_last.status = 'pending' then
      raise exception 'Your request is still being considered. If you hear nothing, you can ask again on %.',
        to_char(v_last.submitted_at + interval '30 days', 'DD Mon YYYY');
    end if;
    raise exception 'You asked recently. You can ask again on %.',
      to_char(v_last.submitted_at + interval '30 days', 'DD Mon YYYY');
  end if;

  if p_doc_type is null
     or p_doc_type not in ('business_certificate', 'business_permit', 'national_id', 'passport', 'other_proof') then
    raise exception 'Choose which document you are sending';
  end if;
  if coalesce(cardinality(p_photos), 0) < 2 then
    raise exception 'Add at least 2 clear photos of your business';
  end if;
  if cardinality(p_photos) > 5 then raise exception 'Send at most 5 photos of your business'; end if;
  if coalesce(cardinality(p_docs), 0) < 1 then
    raise exception 'Add a photo of your business document or your ID';
  end if;
  if cardinality(p_docs) > 3 then raise exception 'Send at most 3 pages of proof'; end if;

  v_prefix := v_uid::text || '/' || p_store::text || '/';
  v_files := p_photos || p_docs;
  if exists (select 1 from unnest(v_files) as f(x) where x is null or left(x, length(v_prefix)) <> v_prefix) then
    raise exception 'Those files do not belong to this business';
  end if;
  if (select count(distinct x) from unnest(v_files) as f(x)) <> cardinality(v_files) then
    raise exception 'The same file was added twice';
  end if;
  -- the files must really be in the private bucket
  if (select count(*) from storage.objects o
       where o.bucket_id = 'axon-verification' and o.name = any(v_files)) <> cardinality(v_files) then
    raise exception 'Some of your photos did not upload. Please try again.';
  end if;

  insert into public.axon_verifications (store_id, owner_id, doc_type, note, photo_paths, doc_paths)
  values (p_store, v_uid, p_doc_type, left(coalesce(p_note, ''), 300), p_photos, p_docs)
  returning * into v_row;
  return jsonb_build_object(
    'id', v_row.id, 'status', v_row.status, 'submitted_at', v_row.submitted_at,
    'next_try_at', v_row.submitted_at + interval '30 days');
end $$;

-- Where a business stands: verified, waiting, declined, and when it may ask again.
create or replace function public.axon_my_verification(p_store uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_store public.axon_stores;
  v_last public.axon_verifications;
  v_found boolean;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into v_store from public.axon_stores where id = p_store and owner_id = v_uid;
  if not found then raise exception 'That business is not yours'; end if;
  perform public.axon_expire_verifications();
  select * into v_last from public.axon_verifications
   where store_id = p_store order by submitted_at desc limit 1;
  v_found := found;
  return jsonb_build_object(
    'verified', v_store.verified,
    'verified_at', v_store.verified_at,
    'can_apply', not v_store.verified and (not v_found or v_last.submitted_at <= now() - interval '30 days'),
    'next_try_at', case when v_found then v_last.submitted_at + interval '30 days' end,
    'server_now', now(),
    'request', case when v_found then jsonb_build_object(
        'id', v_last.id,
        'status', v_last.status,
        'submitted_at', v_last.submitted_at,
        'decided_at', v_last.decided_at,
        'decision_note', v_last.decision_note,
        'submitted_email_sent', v_last.emailed_submitted_at is not null,
        'files_removed', v_last.files_removed_at is not null) end);
end $$;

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

create or replace function public.axon_walkin_check(p_phone text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r public.axon_walkins;
begin
  select * into r from public.axon_walkins where phone = p_phone for update;
  if not found then return jsonb_build_object('status', 'new'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('status', 'locked',
      'minutes', greatest(1, ceil(extract(epoch from (r.locked_until - now())) / 60)::int));
  end if;
  if r.pin_hash = extensions.crypt(coalesce(p_pin, ''), r.pin_hash) then
    update public.axon_walkins set failed = 0, locked_until = null, last_seen_at = now() where phone = p_phone;
    return jsonb_build_object('status', 'ok', 'user_id', r.user_id);
  end if;
  update public.axon_walkins
     set failed = case when r.failed + 1 >= 5 then 0 else r.failed + 1 end,
         locked_until = case when r.failed + 1 >= 5 then now() + interval '15 minutes' else null end
   where phone = p_phone;
  return jsonb_build_object('status', case when r.failed + 1 >= 5 then 'locked' else 'wrong' end,
                            'left', greatest(0, 4 - r.failed), 'minutes', 15);
end $$;

create or replace function public.axon_walkin_register(p_phone text, p_pin text, p_user uuid) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if char_length(coalesce(p_pin, '')) < 6 then raise exception 'The password needs at least 6 characters'; end if;
  insert into public.axon_walkins (phone, user_id, pin_hash, last_seen_at)
  values (p_phone, p_user, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), now());
end $$;

revoke all on function public.axon_walkin_check(text, text), public.axon_walkin_register(text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.axon_walkin_check(text, text), public.axon_walkin_register(text, text, uuid)
  to service_role;

-- The list of businesses on the "which shop are you in?" screen. It works before anyone has signed
-- in, so it gives out only what the shop's own front door shows: name, kind, place, code, picture
-- and tick. No phone number, no payment details.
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
             'distance_km', case when p_lat is not null and p_lng is not null and s.lat is not null and s.lng is not null
                                 then round(public.axon_distance_km(p_lat, p_lng, s.lat, s.lng)::numeric, 2) end
           ) as j
      from public.axon_stores s
     where not exists (
       select 1 from unnest(v_words) as w(x)
        where not (strpos(lower(s.name), w.x) > 0 or strpos(lower(s.location), w.x) > 0 or lower(s.code) = w.x))
     order by 2 nulls last, s.name
     limit v_limit
  ) r;
  return v_out;
end $$;
revoke all on function public.axon_shop_picker(text, double precision, double precision, int) from public;
grant execute on function public.axon_shop_picker(text, double precision, double precision, int) to anon, authenticated;

-- How a business gets orders to people who are far away. The owner chooses:
--   none     customers collect in the shop (no delivery)
--   free     delivery is free
--   paid     the customer pays a fixed delivery fee (free above delivery_free_over, if that is set)
--   arrange  the shop and the customer agree the cost in the chat
alter table public.axon_stores add column if not exists delivery_mode text not null default 'none';
alter table public.axon_stores drop constraint if exists axon_stores_delivery_mode_check;
alter table public.axon_stores add constraint axon_stores_delivery_mode_check
  check (delivery_mode in ('none', 'free', 'paid', 'arrange'));
alter table public.axon_stores add column if not exists delivery_fee numeric(14, 2) not null default 0;
alter table public.axon_stores drop constraint if exists axon_stores_delivery_fee_check;
alter table public.axon_stores add constraint axon_stores_delivery_fee_check check (delivery_fee >= 0);
alter table public.axon_stores add column if not exists delivery_free_over numeric(14, 2) not null default 0;
alter table public.axon_stores drop constraint if exists axon_stores_delivery_free_over_check;
alter table public.axon_stores add constraint axon_stores_delivery_free_over_check check (delivery_free_over >= 0);
alter table public.axon_stores add column if not exists delivery_note text not null default '';
alter table public.axon_stores drop constraint if exists axon_stores_delivery_note_check;
alter table public.axon_stores add constraint axon_stores_delivery_note_check check (char_length(delivery_note) <= 300);

grant insert (delivery_mode, delivery_fee, delivery_free_over, delivery_note) on public.axon_stores to authenticated;
grant update (delivery_mode, delivery_fee, delivery_free_over, delivery_note) on public.axon_stores to authenticated;

-- What an order records about where it goes and who sent it.
alter table public.axon_orders add column if not exists fulfilment text not null default 'pickup';
alter table public.axon_orders drop constraint if exists axon_orders_fulfilment_check;
alter table public.axon_orders add constraint axon_orders_fulfilment_check check (fulfilment in ('pickup', 'delivery'));
alter table public.axon_orders add column if not exists delivery_address text not null default '';
alter table public.axon_orders add column if not exists delivery_fee numeric(14, 2) not null default 0;
alter table public.axon_orders add column if not exists customer_code text not null default '';
alter table public.axon_orders add column if not exists in_shop boolean not null default false;

-- Checkout again, with delivery. Prices, the delivery fee and the total all come from the database.
drop function if exists public.axon_place_order(uuid, jsonb, text, text, text, text);
create or replace function public.axon_place_order(
  p_store uuid, p_items jsonb, p_pay_method text,
  p_name text, p_phone text, p_notes text default '',
  p_fulfilment text default 'pickup', p_address text default ''
) returns public.axon_orders
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_store public.axon_stores;
  v_profile public.axon_profiles;
  v_order public.axon_orders;
  v_item jsonb;
  v_prod public.axon_products;
  v_qty numeric;
  v_total numeric := 0;
  v_fee numeric := 0;
  v_fulfilment text;
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := trim(coalesce(p_phone, ''));
  v_address text := trim(coalesce(p_address, ''));
begin
  if auth.uid() is null then raise exception 'Sign in to place an order'; end if;
  select * into v_profile from public.axon_profiles where id = auth.uid() and role = 'customer';
  if not found then raise exception 'Only customer accounts can place orders'; end if;
  select * into v_store from public.axon_stores where id = p_store;
  if not found then raise exception 'Store not found'; end if;
  if p_pay_method is null or p_pay_method not in ('mpesa', 'cash', 'bank', 'card', 'airtel') then
    raise exception 'Choose a payment method';
  end if;
  if char_length(v_name) < 2 then raise exception 'Enter your name'; end if;
  if char_length(v_phone) < 7 then raise exception 'Enter a valid phone number'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty';
  end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'Too many items in one order'; end if;

  -- People who joined in the shop collect their order there.
  v_fulfilment := case when v_profile.walkin then 'pickup' else coalesce(nullif(p_fulfilment, ''), 'pickup') end;
  if v_fulfilment not in ('pickup', 'delivery') then raise exception 'Choose pickup or delivery'; end if;
  if v_fulfilment = 'delivery' then
    if v_store.delivery_mode = 'none' then
      raise exception 'This business does not deliver. Please collect your order from the shop.';
    end if;
    if char_length(v_address) < 5 then raise exception 'Enter the place to deliver to'; end if;
  else
    v_address := '';
  end if;

  insert into public.axon_orders
    (code, store_id, customer_id, customer_name, customer_phone, pay_method, notes, currency,
     fulfilment, delivery_address, customer_code, in_shop)
  values
    (public.axon_code('ORD'), p_store, auth.uid(), left(v_name, 80), left(v_phone, 30),
     p_pay_method, left(trim(coalesce(p_notes, '')), 500), v_store.currency,
     v_fulfilment, left(v_address, 300), coalesce(v_profile.customer_code, ''), v_profile.walkin)
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Invalid quantity'; end if;

    select * into v_prod from public.axon_products
     where id = (v_item ->> 'product_id')::uuid and store_id = p_store and active
     for update;
    if not found then raise exception 'An item in your cart is no longer available'; end if;

    if v_prod.track_stock then
      if v_prod.stock < v_qty then
        raise exception '% does not have enough in stock. Please lower the amount or remove it.', v_prod.name;
      end if;
      update public.axon_products set stock = stock - v_qty where id = v_prod.id;
    end if;

    insert into public.axon_order_items (order_id, product_id, name, unit, image_url, price, qty)
    values (v_order.id, v_prod.id, v_prod.name, v_prod.unit, v_prod.image_url, v_prod.price, v_qty);
    v_total := v_total + round(v_prod.price * v_qty, 2);
  end loop;

  if v_fulfilment = 'delivery' then
    v_fee := case v_store.delivery_mode
      when 'paid' then case when v_store.delivery_free_over > 0 and v_total >= v_store.delivery_free_over
                            then 0 else v_store.delivery_fee end
      else 0 end;
  end if;

  update public.axon_orders set total = v_total + v_fee, delivery_fee = v_fee
   where id = v_order.id returning * into v_order;
  -- the order opens the chat with the business and puts the ways to pay at the top of it
  perform public.axon_chat_order_note(v_order.id);
  return v_order;
end $$;

revoke all on function public.axon_place_order(uuid, jsonb, text, text, text, text, text, text) from public, anon;
grant execute on function public.axon_place_order(uuid, jsonb, text, text, text, text, text, text) to authenticated;

-- A cap on how often one internet address may use the in-shop sign-in (it is open to anyone, so it
-- needs one). The axon-walkin function calls this with the caller's address.
create table if not exists public.axon_walkin_hits (
  id bigint generated always as identity primary key,
  ip text not null,
  kind text not null check (kind in ('enter', 'new')),
  at timestamptz not null default now()
);
create index if not exists axon_walkin_hits_idx on public.axon_walkin_hits (ip, kind, at desc);
alter table public.axon_walkin_hits enable row level security;
revoke all on public.axon_walkin_hits from public, anon, authenticated;

create or replace function public.axon_walkin_hit(p_ip text, p_kind text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_limit int := case p_kind when 'new' then 15 else 60 end;
  v_n int;
begin
  delete from public.axon_walkin_hits where at < now() - interval '1 day';
  select count(*) into v_n from public.axon_walkin_hits
   where ip = coalesce(p_ip, '') and kind = p_kind and at > now() - interval '1 hour';
  if v_n >= v_limit then return false; end if;
  insert into public.axon_walkin_hits (ip, kind) values (coalesce(p_ip, ''), p_kind);
  return true;
end $$;
revoke all on function public.axon_walkin_hit(text, text) from public, anon, authenticated;
grant execute on function public.axon_walkin_hit(text, text) to service_role;

-- =====================================================================
-- Version 4: chat between customers and businesses, push notifications,
-- reports, and what the AXON administrators can read after a report.
--
-- Chats are NOT end-to-end encrypted, on purpose. Customers and businesses
-- read their own chats. The AXON administrators can read a chat (deleted
-- messages included) only after a report about it was filed and they
-- authorized it, and every read is written to an audit log.
-- =====================================================================

-- One conversation for each customer and business pair. Nobody reads these tables directly: the
-- app goes through the functions below, which check who is asking.
create table if not exists public.axon_conversations (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  customer_id uuid not null references public.axon_profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  customer_read_at timestamptz not null default now(),
  store_read_at timestamptz not null default now(),
  unique (store_id, customer_id)
);
create index if not exists axon_conversations_customer_idx on public.axon_conversations (customer_id, last_message_at desc);
create index if not exists axon_conversations_store_idx on public.axon_conversations (store_id, last_message_at desc);

-- A message that is deleted is only hidden from the two people in the chat. The text stays, so a
-- report can still be looked into.
create table if not exists public.axon_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.axon_conversations (id) on delete cascade,
  sender_id uuid references auth.users (id) on delete set null,
  sender_role text not null check (sender_role in ('customer', 'owner', 'system')),
  kind text not null default 'text' check (kind in ('text', 'payment', 'order', 'system')),
  body text not null check (char_length(body) between 1 and 2000),
  order_id uuid references public.axon_orders (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  push_sent_at timestamptz
);
create index if not exists axon_messages_conv_idx on public.axon_messages (conversation_id, created_at desc);
create index if not exists axon_messages_sender_idx on public.axon_messages (sender_id, created_at desc);

create table if not exists public.axon_chat_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.axon_conversations (id) on delete cascade,
  reporter_id uuid references auth.users (id) on delete set null,
  reporter_role text not null check (reporter_role in ('customer', 'owner')),
  message_id uuid references public.axon_messages (id) on delete set null,
  reason text not null check (char_length(reason) between 5 and 1000),
  status text not null default 'open' check (status in ('open', 'authorized', 'dismissed', 'closed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decision_note text not null default '',
  closed_at timestamptz
);
-- one live report per person per chat, so a report cannot be used to flood the admins
create unique index if not exists axon_chat_reports_one_live
  on public.axon_chat_reports (conversation_id, reporter_id) where status in ('open', 'authorized');
create index if not exists axon_chat_reports_status_idx on public.axon_chat_reports (status, created_at desc);

create table if not exists public.axon_chat_audit (
  id bigint generated always as identity primary key,
  report_id uuid references public.axon_chat_reports (id) on delete cascade,
  action text not null check (action in ('report_filed', 'authorized', 'dismissed', 'read', 'closed')),
  detail text not null default '',
  at timestamptz not null default now()
);

create table if not exists public.axon_push_tokens (
  token text primary key check (char_length(token) between 20 and 4096),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null default 'android' check (platform in ('android', 'ios')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists axon_push_tokens_user_idx on public.axon_push_tokens (user_id);

alter table public.axon_conversations enable row level security;
alter table public.axon_messages enable row level security;
alter table public.axon_chat_reports enable row level security;
alter table public.axon_chat_audit enable row level security;
alter table public.axon_push_tokens enable row level security;
revoke all on public.axon_conversations, public.axon_messages, public.axon_chat_reports,
  public.axon_chat_audit, public.axon_push_tokens from public, anon, authenticated;

-- Which side of a conversation the caller is on: 'customer', 'owner', or null (nobody).
create or replace function public.axon_chat_party(p_conversation uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case
           when c.customer_id = auth.uid() then 'customer'
           when exists (select 1 from public.axon_stores s where s.id = c.store_id and s.owner_id = auth.uid()) then 'owner'
         end
    from public.axon_conversations c where c.id = p_conversation
$$;

create or replace function public.axon_chat_ensure(p_store uuid, p_customer uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  insert into public.axon_conversations (store_id, customer_id) values (p_store, p_customer)
  on conflict (store_id, customer_id) do nothing;
  select id into v_id from public.axon_conversations where store_id = p_store and customer_id = p_customer;
  return v_id;
end $$;

-- Every order opens (or continues) the chat with that business and puts the order and the ways to
-- pay at the top of it, so the customer can pay and then say so right there.
create or replace function public.axon_chat_order_note(p_order uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  s public.axon_stores;
  v_conv uuid;
  v_items int;
  v_body text;
begin
  select * into o from public.axon_orders where id = p_order;
  if not found then return; end if;
  select * into s from public.axon_stores where id = o.store_id;
  select count(*) into v_items from public.axon_order_items where order_id = o.id;
  v_conv := public.axon_chat_ensure(o.store_id, o.customer_id);
  v_body := 'Order ' || o.code || ' placed: ' || v_items || case when v_items = 1 then ' item, ' else ' items, ' end
    || case when o.fulfilment = 'delivery' then 'delivery to ' || o.delivery_address else 'collect from the business' end
    || '. Total ' || o.currency || ' ' || to_char(o.total, 'FM999,999,999,990.00') || '.'
    || case when s.delivery_mode = 'arrange' and o.fulfilment = 'delivery'
            then E'\nThe delivery price is agreed here in the chat.' else '' end
    || case when coalesce(trim(s.payment_info), '') <> ''
            then E'\nHow to pay: ' || trim(s.payment_info)
            else E'\nThe business will tell you how to pay here.' end
    || E'\nAfter you pay, tell the business here, with the payment code if you have one.';
  insert into public.axon_messages (conversation_id, sender_id, sender_role, kind, body, order_id)
  values (v_conv, null, 'system', 'order', left(v_body, 2000), o.id);
  update public.axon_conversations set last_message_at = clock_timestamp() where id = v_conv;
end $$;

-- A customer opens the chat with a business (there is one chat for each pair). The owner of a
-- business can open one with a customer who has ordered from them, for orders placed before chat existed.
create or replace function public.axon_chat_open(p_store uuid, p_customer uuid default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.axon_stores where id = p_store) then raise exception 'Store not found'; end if;
  if p_customer is not null and p_customer <> auth.uid() then
    if not public.axon_is_owner(p_store) then raise exception 'Only customers can start a chat with a business'; end if;
    if not exists (select 1 from public.axon_orders where store_id = p_store and customer_id = p_customer) then
      raise exception 'This customer has not ordered from you yet';
    end if;
    return public.axon_chat_ensure(p_store, p_customer);
  end if;
  if not exists (select 1 from public.axon_profiles where id = auth.uid() and role = 'customer') then
    raise exception 'Only customers can start a chat with a business';
  end if;
  return public.axon_chat_ensure(p_store, auth.uid());
end $$;

-- The list of chats: a customer's own, or those of one business (or all of an owner's businesses).
create or replace function public.axon_chat_list(p_store uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_store is not null and not public.axon_is_owner(p_store) then raise exception 'You do not own this business'; end if;
  select coalesce(jsonb_agg(x.j order by x.last desc), '[]'::jsonb) into v_out
  from (
    select c.last_message_at as last,
      jsonb_build_object(
        'id', c.id, 'store_id', c.store_id, 'store_name', s.name, 'store_logo_url', s.logo_url,
        'store_verified', s.verified, 'customer_id', c.customer_id, 'customer_name', p.full_name, 'customer_code', p.customer_code,
        'last_at', c.last_message_at,
        'last_body', case when m.id is null then '' when m.deleted_at is not null then 'Message deleted' else left(m.body, 120) end,
        'last_sender', m.sender_role,
        'unread', (select count(*) from public.axon_messages u
                    where u.conversation_id = c.id and u.deleted_at is null
                      and case when c.customer_id = auth.uid()
                               then u.sender_role = 'owner' and u.created_at > c.customer_read_at
                               else u.sender_role in ('customer', 'system') and u.created_at > c.store_read_at end)
      ) as j
      from public.axon_conversations c
      join public.axon_stores s on s.id = c.store_id
      join public.axon_profiles p on p.id = c.customer_id
      left join lateral (select mm.id, mm.body, mm.sender_role, mm.deleted_at from public.axon_messages mm
                          where mm.conversation_id = c.id order by mm.created_at desc limit 1) m on true
     where case when p_store is not null then c.store_id = p_store
                else c.customer_id = auth.uid() or s.owner_id = auth.uid() end
     order by c.last_message_at desc
     limit 100
  ) x;
  return v_out;
end $$;

-- How many messages are waiting for the caller, for the badge.
create or replace function public.axon_chat_unread() returns int
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_n int;
begin
  if auth.uid() is null then return 0; end if;
  select count(*)::int into v_n
    from public.axon_conversations c
    join public.axon_stores s on s.id = c.store_id
    join public.axon_messages u on u.conversation_id = c.id
   where u.deleted_at is null
     and ((c.customer_id = auth.uid() and u.sender_role = 'owner' and u.created_at > c.customer_read_at)
       or (s.owner_id = auth.uid() and u.sender_role in ('customer', 'system') and u.created_at > c.store_read_at));
  return v_n;
end $$;

-- The latest messages of one chat (oldest first), with what the screen needs to show it.
create or replace function public.axon_chat_messages(p_conversation uuid, p_before timestamptz default null, p_limit int default 100)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_party text := public.axon_chat_party(p_conversation);
  v_limit int := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_conv jsonb;
  v_msgs jsonb;
  v_min timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if v_party is null then raise exception 'You are not part of this chat'; end if;
  select jsonb_build_object(
           'id', c.id, 'role', v_party, 'store_id', s.id, 'store_name', s.name, 'store_logo_url', s.logo_url,
           'store_verified', s.verified, 'store_payment_info', s.payment_info, 'store_phone', s.phone,
           'customer_name', p.full_name, 'customer_code', p.customer_code)
    into v_conv
    from public.axon_conversations c
    join public.axon_stores s on s.id = c.store_id
    join public.axon_profiles p on p.id = c.customer_id
   where c.id = p_conversation;
  select coalesce(jsonb_agg(t.j order by t.at), '[]'::jsonb), min(t.at) into v_msgs, v_min
  from (
    select m.created_at as at,
           jsonb_build_object(
             'id', m.id, 'sender_role', m.sender_role, 'kind', m.kind,
             'body', case when m.deleted_at is null then m.body end,
             'deleted', m.deleted_at is not null, 'mine', coalesce(m.sender_id = auth.uid(), false),
             'order_id', m.order_id, 'order_code', o.code, 'created_at', m.created_at) as j
      from public.axon_messages m
      left join public.axon_orders o on o.id = m.order_id
     where m.conversation_id = p_conversation and m.created_at < coalesce(p_before, 'infinity'::timestamptz)
     order by m.created_at desc
     limit v_limit
  ) t;
  return jsonb_build_object(
    'conversation', v_conv, 'messages', v_msgs,
    'has_more', v_min is not null and exists (
      select 1 from public.axon_messages m where m.conversation_id = p_conversation and m.created_at < v_min));
end $$;

create or replace function public.axon_chat_send(p_conversation uuid, p_body text, p_kind text default 'text', p_order uuid default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_party text := public.axon_chat_party(p_conversation);
  v_body text := trim(coalesce(p_body, ''));
  v_conv public.axon_conversations;
  v_msg public.axon_messages;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if v_party is null then raise exception 'You are not part of this chat'; end if;
  if p_kind is null or p_kind not in ('text', 'payment') then raise exception 'Unknown message type'; end if;
  if p_kind = 'payment' and v_party <> 'customer' then raise exception 'Only the customer can send a payment message'; end if;
  if v_body = '' then raise exception 'Write a message first'; end if;
  if char_length(v_body) > 2000 then raise exception 'That message is too long'; end if;
  if (select count(*) from public.axon_messages where sender_id = auth.uid() and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You are sending messages too fast. Wait a moment and try again.';
  end if;
  select * into v_conv from public.axon_conversations where id = p_conversation;
  if p_order is not null and not exists (
    select 1 from public.axon_orders o where o.id = p_order and o.store_id = v_conv.store_id and o.customer_id = v_conv.customer_id
  ) then raise exception 'That order does not belong to this chat'; end if;
  insert into public.axon_messages (conversation_id, sender_id, sender_role, kind, body, order_id)
  values (p_conversation, auth.uid(), v_party, p_kind, v_body, p_order)
  returning * into v_msg;
  update public.axon_conversations
     set last_message_at = v_msg.created_at,
         customer_read_at = case when v_party = 'customer' then v_msg.created_at else customer_read_at end,
         store_read_at = case when v_party = 'owner' then v_msg.created_at else store_read_at end
   where id = p_conversation;
  return jsonb_build_object('id', v_msg.id, 'created_at', v_msg.created_at);
end $$;

create or replace function public.axon_chat_mark_read(p_conversation uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_party text := public.axon_chat_party(p_conversation);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if v_party is null then raise exception 'You are not part of this chat'; end if;
  update public.axon_conversations
     set customer_read_at = case when v_party = 'customer' then clock_timestamp() else customer_read_at end,
         store_read_at = case when v_party = 'owner' then clock_timestamp() else store_read_at end
   where id = p_conversation;
end $$;

-- Deleting hides a message from both people. The text is kept for a report.
create or replace function public.axon_chat_delete_message(p_message uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_msg public.axon_messages;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into v_msg from public.axon_messages where id = p_message for update;
  if not found or v_msg.sender_id is distinct from auth.uid() then raise exception 'You can only delete your own messages'; end if;
  if v_msg.kind not in ('text', 'payment') then raise exception 'This message cannot be deleted'; end if;
  if v_msg.deleted_at is not null then return; end if;
  update public.axon_messages set deleted_at = now(), deleted_by = auth.uid() where id = p_message;
end $$;

create or replace function public.axon_chat_report(p_conversation uuid, p_reason text, p_message uuid default null)
returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_party text := public.axon_chat_party(p_conversation);
  v_reason text := trim(coalesce(p_reason, ''));
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if v_party is null then raise exception 'You are not part of this chat'; end if;
  if char_length(v_reason) < 5 then raise exception 'Tell us what went wrong, in a few words'; end if;
  if char_length(v_reason) > 1000 then raise exception 'That is too long. Keep it under 1000 characters'; end if;
  if p_message is not null and not exists (
    select 1 from public.axon_messages where id = p_message and conversation_id = p_conversation
  ) then p_message := null; end if;
  if exists (select 1 from public.axon_chat_reports
              where conversation_id = p_conversation and reporter_id = auth.uid() and status in ('open', 'authorized')) then
    raise exception 'You already reported this chat. The AXON team is looking at it.';
  end if;
  insert into public.axon_chat_reports (conversation_id, reporter_id, reporter_role, message_id, reason)
  values (p_conversation, auth.uid(), v_party, p_message, v_reason) returning id into v_id;
  insert into public.axon_chat_audit (report_id, action, detail) values (v_id, 'report_filed', 'by the ' || v_party);
  return v_id;
end $$;

-- Phones that should be told about new messages.
create or replace function public.axon_push_register(p_token text, p_platform text default 'android') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into public.axon_push_tokens (token, user_id, platform)
  values (p_token, auth.uid(), case when p_platform = 'ios' then 'ios' else 'android' end)
  on conflict (token) do update set user_id = auth.uid(), updated_at = now();
  -- one person keeps at most their five newest phones
  delete from public.axon_push_tokens t
   where t.user_id = auth.uid()
     and t.token in (select token from public.axon_push_tokens where user_id = auth.uid()
                      order by updated_at desc offset 5);
end $$;

create or replace function public.axon_push_unregister(p_token text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return; end if;
  delete from public.axon_push_tokens where token = p_token and user_id = auth.uid();
end $$;

-- Used only by the axon-push function (service key). The caller is the person who sent the message;
-- it works once per message, only for a recent message, and only for the sender's own message.
create or replace function public.axon_push_targets(p_message uuid, p_caller uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m public.axon_messages;
  c public.axon_conversations;
  s public.axon_stores;
  v_name text;
  v_to uuid;
  v_to_role text;
  v_tokens text[];
begin
  select * into m from public.axon_messages where id = p_message for update;
  if not found or m.sender_id is distinct from p_caller then return null; end if;
  if m.deleted_at is not null or m.push_sent_at is not null or m.kind not in ('text', 'payment') then return null; end if;
  if m.created_at < now() - interval '5 minutes' then return null; end if;
  select * into c from public.axon_conversations where id = m.conversation_id;
  select * into s from public.axon_stores where id = c.store_id;
  if m.sender_role = 'customer' then
    v_to := s.owner_id; v_to_role := 'owner';
    select full_name into v_name from public.axon_profiles where id = c.customer_id;
    v_name := coalesce(nullif(v_name, ''), 'A customer') || ' (' || s.name || ')';
  else
    v_to := c.customer_id; v_to_role := 'customer';
    v_name := s.name;
  end if;
  update public.axon_messages set push_sent_at = now() where id = m.id;
  select coalesce(array_agg(token), '{}') into v_tokens from public.axon_push_tokens where user_id = v_to;
  return jsonb_build_object(
    'tokens', to_jsonb(v_tokens), 'title', left(v_name, 80),
    'body', case when m.kind = 'payment' then 'Payment: ' || left(m.body, 120) else left(m.body, 140) end,
    'conversation_id', c.id, 'store_id', s.id, 'role', v_to_role);
end $$;

create or replace function public.axon_push_forget(p_tokens text[]) returns void
language sql security definer set search_path = public, pg_temp as $$
  delete from public.axon_push_tokens where token = any (coalesce(p_tokens, '{}'));
$$;

-- Admin side: reports, the decision to authorize, and reading an authorized chat. The passcode is
-- checked (and wrong guesses are locked out) by axon_admin itself.
create or replace function public.axon_admin_chat(p_code text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb;
  v_id uuid;
  v_rep public.axon_chat_reports;
  v_note text := left(coalesce(p_args ->> 'note', ''), 500);
  v_decision text := p_args ->> 'decision';
  v_data jsonb;
  v_n int;
begin
  v_gate := public.axon_admin(p_code, 'login', '{}'::jsonb);
  if not coalesce((v_gate ->> 'ok')::boolean, false) then return v_gate; end if;

  if p_action = 'list_chat_reports' then
    select coalesce(jsonb_agg(to_jsonb(r) order by (r.status = 'open') desc, r.created_at desc), '[]'::jsonb) into v_data
      from (select x.id, x.status, x.reason, x.reporter_role, x.created_at, x.decided_at, x.decision_note,
                   x.conversation_id, s.name as store_name, s.code as store_code,
                   p.full_name as customer_name, p.customer_code,
                   (select count(*) from public.axon_messages m where m.conversation_id = x.conversation_id) as message_count
              from public.axon_chat_reports x
              join public.axon_conversations c on c.id = x.conversation_id
              join public.axon_stores s on s.id = c.store_id
              join public.axon_profiles p on p.id = c.customer_id
             where x.status in ('open', 'authorized') or x.decided_at > now() - interval '60 days'
             order by x.created_at desc limit 200) r;
    return jsonb_build_object('ok', true, 'data', v_data);
  end if;

  begin
    v_id := (p_args ->> 'id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end;
  select * into v_rep from public.axon_chat_reports where id = v_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  if p_action = 'decide_chat_report' then
    if v_decision is null or v_decision not in ('authorize', 'dismiss') then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end if;
    if v_rep.status <> 'open' then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;
    update public.axon_chat_reports
       set status = case when v_decision = 'authorize' then 'authorized' else 'dismissed' end,
           decided_at = now(), decision_note = v_note
     where id = v_id;
    insert into public.axon_chat_audit (report_id, action, detail)
    values (v_id, case when v_decision = 'authorize' then 'authorized' else 'dismissed' end, v_note);
    if v_decision = 'authorize' then
      insert into public.axon_messages (conversation_id, sender_id, sender_role, kind, body)
      values (v_rep.conversation_id, null, 'system', 'system',
              'A report was filed about this chat. The AXON administrators may now read it, including deleted messages.');
    end if;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id,
      'status', case when v_decision = 'authorize' then 'authorized' else 'dismissed' end));

  elsif p_action = 'read_chat' then
    -- the one place an administrator can read a chat, and only while its report is authorized
    if v_rep.status <> 'authorized' then return jsonb_build_object('ok', false, 'error', 'not_authorized'); end if;
    select count(*) into v_n from public.axon_messages where conversation_id = v_rep.conversation_id;
    insert into public.axon_chat_audit (report_id, action, detail) values (v_id, 'read', v_n || ' messages');
    select jsonb_build_object(
             'report', jsonb_build_object('id', v_rep.id, 'reason', v_rep.reason, 'reporter_role', v_rep.reporter_role,
                                          'message_id', v_rep.message_id, 'created_at', v_rep.created_at),
             'store_name', s.name, 'customer_name', p.full_name, 'customer_code', p.customer_code,
             'messages', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', m.id, 'sender_role', m.sender_role, 'kind', m.kind, 'body', m.body,
                        'order_code', o.code, 'created_at', m.created_at, 'deleted_at', m.deleted_at) order by m.created_at)
                 from (select * from public.axon_messages where conversation_id = v_rep.conversation_id
                        order by created_at limit 2000) m
                 left join public.axon_orders o on o.id = m.order_id), '[]'::jsonb))
      into v_data
      from public.axon_conversations c
      join public.axon_stores s on s.id = c.store_id
      join public.axon_profiles p on p.id = c.customer_id
     where c.id = v_rep.conversation_id;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'close_chat_report' then
    if v_rep.status <> 'authorized' then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;
    update public.axon_chat_reports set status = 'closed', closed_at = now(), decision_note = v_note where id = v_id;
    insert into public.axon_chat_audit (report_id, action, detail) values (v_id, 'closed', v_note);
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id, 'status', 'closed'));

  elsif p_action = 'chat_audit' then
    select coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'detail', a.detail, 'at', a.at) order by a.at, a.id), '[]'::jsonb)
      into v_data from public.axon_chat_audit a where a.report_id = v_id;
    return jsonb_build_object('ok', true, 'data', v_data);
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');
end $$;

revoke all on function
  public.axon_chat_party(uuid), public.axon_chat_ensure(uuid, uuid), public.axon_chat_order_note(uuid),
  public.axon_chat_open(uuid, uuid), public.axon_chat_list(uuid), public.axon_chat_unread(),
  public.axon_chat_messages(uuid, timestamptz, int), public.axon_chat_send(uuid, text, text, uuid),
  public.axon_chat_mark_read(uuid), public.axon_chat_delete_message(uuid), public.axon_chat_report(uuid, text, uuid),
  public.axon_push_register(text, text), public.axon_push_unregister(text),
  public.axon_push_targets(uuid, uuid), public.axon_push_forget(text[]),
  public.axon_admin_chat(text, text, jsonb)
  from public, anon, authenticated;
grant execute on function
  public.axon_chat_open(uuid, uuid), public.axon_chat_list(uuid), public.axon_chat_unread(),
  public.axon_chat_messages(uuid, timestamptz, int), public.axon_chat_send(uuid, text, text, uuid),
  public.axon_chat_mark_read(uuid), public.axon_chat_delete_message(uuid), public.axon_chat_report(uuid, text, uuid),
  public.axon_push_register(text, text), public.axon_push_unregister(text)
  to authenticated;
grant execute on function public.axon_push_targets(uuid, uuid), public.axon_push_forget(text[]) to service_role;
-- Signed-out screens: the admin door (it checks the passcode itself).
grant execute on function public.axon_admin_chat(text, text, jsonb) to anon, authenticated;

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
grant execute on function
  public.axon_my_standing(), public.axon_appeal_request(uuid, text),
  public.axon_review_submit(uuid, int, text), public.axon_review_skip(uuid), public.axon_reviewable_orders(),
  public.axon_my_reviews(), public.axon_store_reviews(uuid, int, timestamptz)
  to authenticated;
-- Signed-out screens: the admin door (it checks the passcode itself).
grant execute on function public.axon_admin_moderate(text, text, jsonb) to anon, authenticated;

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

-- =========================================================================================
-- Version 6: customers never receive stock numbers or cost prices
-- Customers used to read the products table directly, so the exact stock, the low-stock threshold
-- and the cost price of every item were in the reply even though the screens hid them. Now only the
-- owner reads that table. Customers get items from the functions below, which say "available",
-- "low" or "out" and never include stock, cost or the threshold.
-- =========================================================================================

-- One item as a customer sees it. Not callable from the app: only the functions below use it.
create or replace function public.axon_shop_item(p public.axon_products) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', p.id, 'store_id', p.store_id, 'name', p.name, 'category', p.category, 'kind', p.kind,
    'description', p.description, 'unit', p.unit, 'price', p.price,
    'stock_state', case when not p.track_stock then 'available'
                        when p.stock <= 0 then 'out'
                        when p.low_alert > 0 and p.stock <= p.low_alert then 'low'
                        else 'available' end,
    'image_url', p.image_url, 'active', p.active, 'created_at', p.created_at)
$$;
revoke all on function public.axon_shop_item(public.axon_products) from public, anon, authenticated;

create or replace function public.axon_shop_store_card(s public.axon_stores) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'currency', s.currency, 'phone', s.phone,
    'payment_info', s.payment_info, 'logo_url', s.logo_url, 'verified', s.verified)
$$;
revoke all on function public.axon_shop_store_card(public.axon_stores) from public, anon, authenticated;

-- Only the owner reads the products table now.
drop policy if exists axon_products_select on public.axon_products;
create policy axon_products_select on public.axon_products
  for select to authenticated
  using (public.axon_is_owner(store_id));

-- The items of one business.
create or replace function public.axon_shop_products(p_store uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  if not (public.axon_store_visible(p_store) or public.axon_is_owner(p_store)) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(public.axon_shop_item(p) order by p.name), '[]'::jsonb) into v_out
    from public.axon_products p where p.store_id = p_store and p.active;
  return v_out;
end $$;

-- Items from every business, newest first, optionally narrowed by what the shopper typed.
create or replace function public.axon_shop_search(p_query text, p_limit int default 60) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := lower(trim(coalesce(p_query, '')));
  v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select coalesce(jsonb_agg(r.j order by r.at desc), '[]'::jsonb) into v_out
  from (
    select p.created_at as at,
           public.axon_shop_item(p) || jsonb_build_object('store', public.axon_shop_store_card(s)) as j
      from public.axon_products p
      join public.axon_stores s on s.id = p.store_id
     where p.active and (public.axon_owner_visible(s.owner_id) or s.owner_id = auth.uid())
       and (v_q = '' or strpos(lower(p.name), v_q) > 0 or strpos(lower(p.category), v_q) > 0
            or strpos(lower(p.description), v_q) > 0)
     order by p.created_at desc
     limit least(greatest(coalesce(p_limit, 60), 1), 100)
  ) r;
  return v_out;
end $$;

-- One item with its business.
create or replace function public.axon_shop_product(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_p public.axon_products;
  v_s public.axon_stores;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select * into v_p from public.axon_products where id = p_id and active;
  if not found then raise exception 'Item not found'; end if;
  select * into v_s from public.axon_stores where id = v_p.store_id;
  if not (public.axon_owner_visible(v_s.owner_id) or v_s.owner_id = auth.uid()) then raise exception 'Item not found'; end if;
  return public.axon_shop_item(v_p) || jsonb_build_object('store', public.axon_shop_store_card(v_s));
end $$;

-- The items a customer saved, newest first.
create or replace function public.axon_shop_wishlist() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select coalesce(jsonb_agg(r.j order by r.at desc), '[]'::jsonb) into v_out
  from (
    select w.created_at as at,
           public.axon_shop_item(p) || jsonb_build_object('store', public.axon_shop_store_card(s)) as j
      from public.axon_wishlists w
      join public.axon_products p on p.id = w.product_id
      join public.axon_stores s on s.id = p.store_id
     where w.user_id = auth.uid() and p.active
       and (public.axon_owner_visible(s.owner_id) or s.owner_id = auth.uid())
  ) r;
  return v_out;
end $$;

-- Businesses by name, place, description or code, with how many items each sells.
create or replace function public.axon_shop_stores(p_query text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := lower(trim(coalesce(p_query, '')));
  v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  select coalesce(jsonb_agg(r.j order by r.nm), '[]'::jsonb) into v_out
  from (
    select s.name as nm,
           to_jsonb(s) || jsonb_build_object('products', jsonb_build_array(jsonb_build_object(
             'count', (select count(*) from public.axon_products p where p.store_id = s.id and p.active)))) as j
      from public.axon_stores s
     where (public.axon_owner_visible(s.owner_id) or s.owner_id = auth.uid())
       and (v_q = '' or strpos(lower(s.name), v_q) > 0 or strpos(lower(s.location), v_q) > 0
            or strpos(lower(s.description), v_q) > 0 or lower(s.code) = v_q)
     order by s.name
     limit 100
  ) r;
  return v_out;
end $$;

revoke all on function public.axon_shop_products(uuid), public.axon_shop_search(text, int),
  public.axon_shop_product(uuid), public.axon_shop_wishlist(), public.axon_shop_stores(text) from public, anon;
grant execute on function public.axon_shop_products(uuid), public.axon_shop_search(text, int),
  public.axon_shop_product(uuid), public.axon_shop_wishlist(), public.axon_shop_stores(text) to authenticated;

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

-- Same as before, and it tells the helper when the password is a temporary one.
create or replace function public.axon_walkin_check(p_phone text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r public.axon_walkins;
begin
  select * into r from public.axon_walkins where phone = p_phone for update;
  if not found then return jsonb_build_object('status', 'new'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('status', 'locked',
      'minutes', greatest(1, ceil(extract(epoch from (r.locked_until - now())) / 60)::int));
  end if;
  if r.pin_hash = extensions.crypt(coalesce(p_pin, ''), r.pin_hash) then
    if r.must_change and r.reset_at < now() - interval '24 hours' then
      return jsonb_build_object('status', 'expired');
    end if;
    update public.axon_walkins set failed = 0, locked_until = null, last_seen_at = now() where phone = p_phone;
    return jsonb_build_object('status', 'ok', 'user_id', r.user_id, 'must_change', r.must_change);
  end if;
  update public.axon_walkins
     set failed = case when r.failed + 1 >= 5 then 0 else r.failed + 1 end,
         locked_until = case when r.failed + 1 >= 5 then now() + interval '15 minutes' else null end
   where phone = p_phone;
  return jsonb_build_object('status', case when r.failed + 1 >= 5 then 'locked' else 'wrong' end,
                            'left', greatest(0, 4 - r.failed), 'minutes', 15);
end $$;

-- The customer chooses their own password after a temporary one.
create or replace function public.axon_walkin_set_pin(p_phone text, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if char_length(coalesce(p_pin, '')) < 6 then raise exception 'The password needs at least 6 characters'; end if;
  update public.axon_walkins
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), must_change = false, reset_at = null,
         failed = 0, locked_until = null
   where phone = p_phone;
end $$;
revoke all on function public.axon_walkin_set_pin(text, text) from public, anon, authenticated;
grant execute on function public.axon_walkin_set_pin(text, text) to service_role;

-- The people who joined in the shop and ordered from this business in the last 90 days.
create or replace function public.axon_shop_walkins(p_store uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  select coalesce(jsonb_agg(t.j order by t.at desc), '[]'::jsonb) into v_out
  from (
    select o.last_at as at,
           jsonb_build_object(
             'id', p.id, 'name', p.full_name, 'phone', p.phone, 'customer_code', p.customer_code,
             'last_order_at', o.last_at,
             'waiting', coalesce(w.must_change and w.reset_at > now() - interval '24 hours', false),
             'last_reset_at', (select max(x.created_at) from public.axon_walkin_resets x where x.user_id = p.id and x.store_id = p_store)) as j
      from (select customer_id, max(created_at) as last_at from public.axon_orders
             where store_id = p_store and customer_id is not null and created_at > now() - interval '90 days'
             group by customer_id) o
      join public.axon_profiles p on p.id = o.customer_id and p.walkin
      left join public.axon_walkins w on w.user_id = p.id
     order by o.last_at desc limit 100
  ) t;
  return v_out;
end $$;

-- Gives the customer a temporary password. The shop reads it to them, in person.
create or replace function public.axon_walkin_reset(p_store uuid, p_customer uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  p public.axon_profiles;
  w public.axon_walkins;
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_pin text := '';
  v_bytes bytea;
  i int;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into p from public.axon_profiles where id = p_customer and walkin;
  if not found then raise exception 'That customer joined online, so they reset their own password by email.'; end if;
  if not exists (select 1 from public.axon_orders o
                  where o.store_id = p_store and o.customer_id = p.id and o.created_at > now() - interval '90 days') then
    raise exception 'This customer has not ordered from your business in the last 90 days.';
  end if;
  if (select count(*) from public.axon_walkin_resets where user_id = p.id and created_at > now() - interval '1 day') >= 3 then
    raise exception 'This password was already reset 3 times today. Try again tomorrow.';
  end if;
  select * into w from public.axon_walkins where user_id = p.id for update;
  if not found then raise exception 'This customer has no in-shop password to reset.'; end if;

  v_bytes := extensions.gen_random_bytes(8);
  for i in 0..7 loop
    v_pin := v_pin || substr(v_alphabet, 1 + (get_byte(v_bytes, i) % char_length(v_alphabet)), 1);
  end loop;
  update public.axon_walkins
     set pin_hash = extensions.crypt(v_pin, extensions.gen_salt('bf', 10)), must_change = true, reset_at = now(),
         failed = 0, locked_until = null
   where user_id = p.id;
  insert into public.axon_walkin_resets (user_id, store_id, owner_id) values (p.id, p_store, auth.uid());
  return jsonb_build_object('pin', v_pin, 'name', p.full_name, 'customer_code', p.customer_code,
                            'expires_at', now() + interval '24 hours');
end $$;

revoke all on function public.axon_shop_walkins(uuid), public.axon_walkin_reset(uuid, uuid) from public, anon;
grant execute on function public.axon_shop_walkins(uuid), public.axon_walkin_reset(uuid, uuid) to authenticated;

-- =====================================================================
-- Version 7: receipts with a unique ID, barcodes on items, message
-- status (sent, delivered, seen) and "download my data".
-- =====================================================================

-- ---------------------------------------------------------------------
-- Receipts. Every order gets one the moment it is placed. The code on it
-- is long and random, so a receipt cannot be guessed or made up. What a
-- scan shows (paid or not) is always read live from the order.
-- ---------------------------------------------------------------------
create table if not exists public.axon_receipts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{12}$'),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  order_id uuid unique references public.axon_orders (id) on delete cascade,
  sale_id uuid unique references public.axon_sales (id) on delete cascade,
  created_at timestamptz not null default now(),
  passed_at timestamptz,
  check (num_nonnulls(order_id, sale_id) = 1)
);
alter table public.axon_receipts enable row level security;
revoke all on public.axon_receipts from public, anon, authenticated;

create or replace function public.axon_receipt_code() returns text
language plpgsql volatile set search_path = public, extensions, pg_temp as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(12);
  v text := '';
  i int;
begin
  for i in 0..11 loop
    v := v || substr(alphabet, 1 + (get_byte(v_bytes, i) % 32), 1);
  end loop;
  return v;
end $$;

create or replace function public.axon_receipt_for_order() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.axon_receipts (code, store_id, order_id)
  values (public.axon_receipt_code(), new.store_id, new.id)
  on conflict (order_id) do nothing;
  return new;
end $$;
drop trigger if exists axon_orders_receipt on public.axon_orders;
create trigger axon_orders_receipt after insert on public.axon_orders
  for each row execute function public.axon_receipt_for_order();

insert into public.axon_receipts (code, store_id, order_id, created_at)
select public.axon_receipt_code(), o.store_id, o.id, o.created_at from public.axon_orders o
 where not exists (select 1 from public.axon_receipts r where r.order_id = o.id);

-- What is printed on a receipt. Not callable from the app.
create or replace function public.axon_receipt_json(r public.axon_receipts) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s public.axon_stores;
  o public.axon_orders;
  x public.axon_sales;
  v jsonb;
begin
  select * into s from public.axon_stores where id = r.store_id;
  v := jsonb_build_object('code', r.code, 'issued_at', r.created_at, 'passed_at', r.passed_at,
    'store_id', s.id, 'store_name', s.name, 'store_phone', s.phone, 'store_location', s.location);
  if r.order_id is not null then
    select * into o from public.axon_orders where id = r.order_id;
    return v || jsonb_build_object(
      'order_id', o.id, 'reference', o.code, 'customer_name', o.customer_name, 'customer_code', o.customer_code,
      'pay_method', o.pay_method, 'currency', o.currency, 'total', o.total, 'delivery_fee', o.delivery_fee,
      'status', case when o.status = 'cancelled' then 'cancelled' when o.payment_status = 'approved' then 'paid' else 'pending' end,
      'paid_at', o.payment_approved_at,
      'pay_ref', case when o.payment_status = 'approved' then o.pay_ref else '' end,
      'pay_name', case when o.payment_status = 'approved' then o.pay_name else '' end,
      'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'qty', i.qty, 'price', i.price) order by i.name)
                           from public.axon_order_items i where i.order_id = o.id), '[]'::jsonb));
  end if;
  select * into x from public.axon_sales where id = r.sale_id;
  return v || jsonb_build_object(
    'order_id', null, 'reference', x.txn_id, 'customer_name', x.customer, 'customer_code', '',
    'pay_method', null, 'currency', s.currency, 'total', x.total, 'delivery_fee', 0, 'status', 'paid', 'paid_at', x.sold_at,
    'items', jsonb_build_array(jsonb_build_object('name', x.product_name, 'unit', x.unit, 'qty', x.qty, 'price', x.unit_price)));
end $$;
revoke all on function public.axon_receipt_json(public.axon_receipts), public.axon_receipt_code(),
  public.axon_receipt_for_order() from public, anon, authenticated;

-- The receipt of an order (the buyer or the shop) or of a counter sale (the shop).
create or replace function public.axon_receipt_get(p_order uuid default null, p_sale uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.axon_receipts;
  o public.axon_orders;
  x public.axon_sales;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_order is not null then
    select * into o from public.axon_orders where id = p_order;
    if not found or not (coalesce(o.customer_id = auth.uid(), false) or public.axon_is_owner(o.store_id)) then
      raise exception 'Receipt not found';
    end if;
    select * into r from public.axon_receipts where order_id = o.id;
  else
    select * into x from public.axon_sales where id = p_sale;
    if not found or not public.axon_is_owner(x.store_id) then raise exception 'Receipt not found'; end if;
    -- a sale made from an order shares that order's receipt
    if x.order_id is not null then
      select * into r from public.axon_receipts where order_id = x.order_id;
    else
      insert into public.axon_receipts (code, store_id, sale_id)
      values (public.axon_receipt_code(), x.store_id, x.id)
      on conflict (sale_id) do nothing;
      select * into r from public.axon_receipts where sale_id = x.id;
    end if;
  end if;
  if r.id is null then raise exception 'Receipt not found'; end if;
  return public.axon_receipt_json(r);
end $$;

-- Anyone holding a receipt code can check it: this is what security at the door does.
create or replace function public.axon_receipt_verify(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r public.axon_receipts;
  v jsonb;
  v_owner boolean;
begin
  select * into r from public.axon_receipts where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then return jsonb_build_object('found', false); end if;
  v_owner := auth.uid() is not null and public.axon_is_owner(r.store_id);
  v := public.axon_receipt_json(r);
  if not v_owner then
    v := v || jsonb_build_object('customer_name', split_part(v ->> 'customer_name', ' ', 1), 'customer_code', '', 'order_id', null, 'pay_ref', '', 'pay_name', '');
  end if;
  return jsonb_build_object('found', true, 'can_pass', v_owner and public.axon_standing(auth.uid()) = 'good', 'receipt', v);
end $$;

-- The shop may give its security a gate PIN, so they can mark a receipt as used without the owner's login.
create table if not exists public.axon_gate_pins (
  store_id uuid primary key references public.axon_stores (id) on delete cascade,
  pin_hash text not null,
  failed int not null default 0,
  locked_until timestamptz
);
alter table public.axon_gate_pins enable row level security;
revoke all on public.axon_gate_pins from public, anon, authenticated;

create or replace function public.axon_gate_set_pin(p_store uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if auth.uid() is null or not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  if coalesce(p_pin, '') = '' then
    delete from public.axon_gate_pins where store_id = p_store;
    return;
  end if;
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'Use 4 to 8 digits for the gate PIN'; end if;
  insert into public.axon_gate_pins (store_id, pin_hash) values (p_store, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)))
  on conflict (store_id) do update set pin_hash = excluded.pin_hash, failed = 0, locked_until = null;
end $$;

create or replace function public.axon_gate_has_pin(p_store uuid) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not public.axon_is_owner(p_store) then raise exception 'This is not your business.'; end if;
  return exists (select 1 from public.axon_gate_pins where store_id = p_store);
end $$;

-- Marks a paid receipt as used at the exit, so the same one cannot walk goods out twice.
-- Wrong PINs are answered, not raised, so that the count of wrong tries is kept.
create or replace function public.axon_receipt_pass(p_code text, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  r public.axon_receipts;
  g public.axon_gate_pins;
  v_status text;
begin
  select * into r from public.axon_receipts
   where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if not (auth.uid() is not null and public.axon_is_owner(r.store_id) and public.axon_standing(auth.uid()) = 'good') then
    select * into g from public.axon_gate_pins where store_id = r.store_id for update;
    if not found then return jsonb_build_object('status', 'no_pin'); end if;
    if g.locked_until is not null and g.locked_until > now() then return jsonb_build_object('status', 'locked'); end if;
    if g.pin_hash <> extensions.crypt(coalesce(p_pin, ''), g.pin_hash) then
      update public.axon_gate_pins
         set failed = case when failed >= 4 then 0 else failed + 1 end,
             locked_until = case when failed >= 4 then now() + interval '15 minutes' end
       where store_id = r.store_id;
      return jsonb_build_object('status', 'bad_pin');
    end if;
    update public.axon_gate_pins set failed = 0, locked_until = null where store_id = r.store_id;
  end if;
  v_status := public.axon_receipt_json(r) ->> 'status';
  if v_status = 'cancelled' then return jsonb_build_object('status', 'cancelled'); end if;
  if v_status <> 'paid' then return jsonb_build_object('status', 'unpaid'); end if;
  if r.passed_at is not null then return jsonb_build_object('status', 'already', 'passed_at', r.passed_at); end if;
  update public.axon_receipts set passed_at = now() where id = r.id returning * into r;
  return jsonb_build_object('status', 'passed', 'passed_at', r.passed_at);
end $$;

revoke all on function public.axon_receipt_get(uuid, uuid), public.axon_gate_set_pin(uuid, text),
  public.axon_gate_has_pin(uuid) from public, anon;
grant execute on function public.axon_receipt_get(uuid, uuid), public.axon_gate_set_pin(uuid, text),
  public.axon_gate_has_pin(uuid) to authenticated;
grant execute on function public.axon_receipt_verify(text), public.axon_receipt_pass(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Barcodes on items, and adding scanned stock.
-- ---------------------------------------------------------------------
alter table public.axon_products add column if not exists barcode text;
alter table public.axon_products drop constraint if exists axon_products_barcode_check;
alter table public.axon_products add constraint axon_products_barcode_check
  check (barcode is null or barcode ~ '^[A-Za-z0-9._-]{3,64}$');
create unique index if not exists axon_products_barcode_key
  on public.axon_products (store_id, barcode) where barcode is not null;

-- A customer scanning an item in a shop gets the same view of it as anywhere else (no stock number).
create or replace function public.axon_shop_barcode(p_store uuid, p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p public.axon_products;
begin
  if auth.uid() is null then raise exception 'Sign in to continue'; end if;
  if not (public.axon_store_visible(p_store) or public.axon_is_owner(p_store)) then return null; end if;
  select * into p from public.axon_products where store_id = p_store and barcode = trim(p_code) and active;
  if not found then return null; end if;
  return public.axon_shop_item(p);
end $$;

-- Adds what was scanned to the stock, all or nothing.
create or replace function public.axon_add_stock(p_store uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_item jsonb;
  v_qty numeric;
  v_n int := 0;
begin
  if auth.uid() is null or not public.axon_is_owner(p_store) then raise exception 'You do not own this business'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'Scan at least one item';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
    update public.axon_products set stock = stock + v_qty
     where id = (v_item ->> 'product_id')::uuid and store_id = p_store and track_stock;
    if not found then raise exception 'One item is missing or does not keep count of stock'; end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

revoke all on function public.axon_shop_barcode(uuid, text), public.axon_add_stock(uuid, jsonb) from public, anon;
grant execute on function public.axon_shop_barcode(uuid, text), public.axon_add_stock(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Message status. "Delivered" means the other person's app has fetched it.
-- ---------------------------------------------------------------------
alter table public.axon_conversations add column if not exists customer_delivered_at timestamptz;
alter table public.axon_conversations add column if not exists store_delivered_at timestamptz;

create or replace function public.axon_chat_unread() returns int
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_n int;
begin
  if auth.uid() is null then return 0; end if;
  update public.axon_conversations c set customer_delivered_at = clock_timestamp()
   where c.customer_id = auth.uid() and c.last_message_at > coalesce(c.customer_delivered_at, '-infinity');
  update public.axon_conversations c set store_delivered_at = clock_timestamp()
    from public.axon_stores s
   where s.id = c.store_id and s.owner_id = auth.uid()
     and c.last_message_at > coalesce(c.store_delivered_at, '-infinity');
  select count(*)::int into v_n
    from public.axon_conversations c
    join public.axon_stores s on s.id = c.store_id
    join public.axon_messages u on u.conversation_id = c.id
    join public.axon_profiles p on p.id = c.customer_id and not p.walkin
   where u.deleted_at is null and u.kind <> 'order'
     and ((c.customer_id = auth.uid() and u.sender_role = 'owner' and u.created_at > c.customer_read_at)
       or (s.owner_id = auth.uid() and u.sender_role in ('customer', 'system') and u.created_at > c.store_read_at));
  return v_n;
end $$;

create or replace function public.axon_chat_messages(p_conversation uuid, p_before timestamptz default null, p_limit int default 100)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_party text := public.axon_chat_party(p_conversation);
  v_limit int := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_conv jsonb;
  v_msgs jsonb;
  v_min timestamptz;
  v_read timestamptz;
  v_delivered timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if v_party is null then raise exception 'You are not part of this chat'; end if;
  update public.axon_conversations set
         customer_delivered_at = case when v_party = 'customer' then clock_timestamp() else customer_delivered_at end,
         store_delivered_at = case when v_party = 'owner' then clock_timestamp() else store_delivered_at end
   where id = p_conversation;
  -- how far the other side has got
  select case when v_party = 'customer' then store_read_at else customer_read_at end,
         case when v_party = 'customer' then store_delivered_at else customer_delivered_at end
    into v_read, v_delivered from public.axon_conversations where id = p_conversation;
  select jsonb_build_object(
           'id', c.id, 'role', v_party, 'store_id', s.id, 'store_name', s.name, 'store_logo_url', s.logo_url,
           'store_verified', s.verified, 'store_payment_info', s.payment_info, 'store_phone', s.phone,
           'customer_name', p.full_name, 'customer_code', p.customer_code)
    into v_conv
    from public.axon_conversations c
    join public.axon_stores s on s.id = c.store_id
    join public.axon_profiles p on p.id = c.customer_id
   where c.id = p_conversation;
  select coalesce(jsonb_agg(t.j order by t.at), '[]'::jsonb), min(t.at) into v_msgs, v_min
  from (
    select m.created_at as at,
           jsonb_build_object(
             'id', m.id, 'sender_role', m.sender_role, 'kind', m.kind,
             'body', case when m.deleted_at is null then m.body end,
             'deleted', m.deleted_at is not null, 'mine', coalesce(m.sender_id = auth.uid(), false),
             'order_id', m.order_id, 'order_code', o.code, 'created_at', m.created_at,
             'status', case when coalesce(m.sender_id = auth.uid(), false) then
                         case when v_read >= m.created_at then 'seen'
                              when v_delivered >= m.created_at then 'delivered'
                              else 'sent' end
                       end) as j
      from public.axon_messages m
      left join public.axon_orders o on o.id = m.order_id
     where m.conversation_id = p_conversation and m.kind <> 'order'
       and m.created_at < coalesce(p_before, 'infinity'::timestamptz)
     order by m.created_at desc
     limit v_limit
  ) t;
  return jsonb_build_object(
    'conversation', v_conv, 'messages', v_msgs,
    -- the team's answer to a report, shown to the person who filed it and to nobody else
    'report', (select jsonb_build_object('outcome', x.outcome, 'reply', x.reply, 'decided_at', x.decided_at)
                 from public.axon_chat_reports x
                where x.conversation_id = p_conversation and x.reporter_id = auth.uid() and x.outcome is not null
                order by x.decided_at desc limit 1),
    'has_more', v_min is not null and exists (
      select 1 from public.axon_messages m
       where m.conversation_id = p_conversation and m.kind <> 'order' and m.created_at < v_min));
end $$;

-- ---------------------------------------------------------------------
-- Download my data. It works for a banned or suspended account too: this
-- only reads, and only what belongs to the person asking.
-- ---------------------------------------------------------------------
create or replace function public.axon_my_export() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  me uuid := auth.uid();
  v_private text[] := '{}';
begin
  if me is null then raise exception 'Sign in first'; end if;
  -- a locked business keeps its records, but not the way to reach its customers
  if public.axon_standing(me) <> 'good' then
    v_private := array['customer_phone', 'delivery_address', 'notes'];
  end if;
  return jsonb_build_object(
    'exported_at', now(),
    'profile', (select to_jsonb(p) from public.axon_profiles p where p.id = me),
    'account_actions', coalesce((select jsonb_agg(jsonb_build_object('kind', s.kind, 'reason', s.reason, 'from', s.created_at,
        'until', s.ends_at, 'lifted', s.lifted_at) order by s.created_at) from public.axon_sanctions s where s.user_id = me), '[]'::jsonb),
    'review_requests', coalesce((select jsonb_agg(jsonb_build_object('message', a.message, 'status', a.status,
        'answer', a.decision_note, 'sent', a.created_at) order by a.created_at)
        from public.axon_appeals a join public.axon_sanctions s on s.id = a.sanction_id where s.user_id = me), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg((to_jsonb(o) - 'customer_id') || jsonb_build_object(
        'store_name', s.name,
        'receipt_code', (select r.code from public.axon_receipts r where r.order_id = o.id),
        'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'qty', i.qty, 'price', i.price))
                    from public.axon_order_items i where i.order_id = o.id)) order by o.created_at)
        from public.axon_orders o join public.axon_stores s on s.id = o.store_id where o.customer_id = me), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('store', s.name, 'stars', v.rating, 'words', v.comment, 'date', v.created_at))
        from public.axon_reviews v join public.axon_stores s on s.id = v.store_id where v.customer_id = me), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(jsonb_build_object('item', p.name, 'price', p.price))
        from public.axon_wishlists w join public.axon_products p on p.id = w.product_id where w.user_id = me), '[]'::jsonb),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('with_business', s.name, 'from', m.sender_role,
        'text', m.body, 'date', m.created_at) order by m.created_at)
        from public.axon_messages m
        join public.axon_conversations c on c.id = m.conversation_id
        join public.axon_stores s on s.id = c.store_id
        where (c.customer_id = me or s.owner_id = me) and m.deleted_at is null), '[]'::jsonb),
    'suggestions', coalesce((select jsonb_agg(to_jsonb(f) - 'user_id' order by f.created_at)
        from public.axon_feedback f where f.user_id = me), '[]'::jsonb),
    'businesses', coalesce((select jsonb_agg(to_jsonb(s) - 'owner_id' || jsonb_build_object(
        'items', coalesce((select jsonb_agg(to_jsonb(p) - 'store_id' order by p.name) from public.axon_products p where p.store_id = s.id), '[]'::jsonb),
        'sales', coalesce((select jsonb_agg(to_jsonb(x) - 'store_id' order by x.sold_at) from public.axon_sales x where x.store_id = s.id), '[]'::jsonb),
        'expenses', coalesce((select jsonb_agg(to_jsonb(e) - 'store_id' order by e.spent_on) from public.axon_expenses e where e.store_id = s.id), '[]'::jsonb),
        'customer_orders', coalesce((select jsonb_agg(to_jsonb(o) - 'store_id' - 'customer_id' - v_private order by o.created_at)
            from public.axon_orders o where o.store_id = s.id), '[]'::jsonb)) order by s.created_at)
        from public.axon_stores s where s.owner_id = me), '[]'::jsonb)
  );
end $$;
revoke all on function public.axon_my_export() from public, anon;
grant execute on function public.axon_my_export() to authenticated;

-- ---------------------------------------------------------------------
-- A restricted account is locked like a suspended or banned one: the app
-- shows it only the notice, its data and the request for a review.
-- ---------------------------------------------------------------------
create or replace function public.axon_guard_write() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_standing text;
begin
  if auth.uid() is not null and not (tg_op = 'DELETE' and pg_trigger_depth() > 1) then
    v_standing := public.axon_standing(auth.uid());
    if v_standing <> 'good' then
      raise exception '%', case v_standing
        when 'restricted' then 'Your account is restricted. You can only download your data and ask for a review.'
        when 'suspended' then 'Your account is suspended. You can ask for a review.'
        else 'Your account is banned. You can ask for a review.' end;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- ---------------------------------------------------------------------
-- A business under any action (restricted, suspended or banned) is
-- hidden from customers until the action ends or is lifted.
-- ---------------------------------------------------------------------
create or replace function public.axon_owner_visible(p_owner uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (
    select 1 from public.axon_sanctions s
     where s.user_id = p_owner
       and s.lifted_at is null and (s.ends_at is null or s.ends_at > now()))
$$;

-- The stars travel with the business on the item page.
create or replace function public.axon_shop_store_card(s public.axon_stores) returns jsonb
language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', s.id, 'name', s.name, 'currency', s.currency, 'phone', s.phone,
    'payment_info', s.payment_info, 'logo_url', s.logo_url, 'verified', s.verified,
    'rating_avg', s.rating_avg, 'rating_count', s.rating_count)
$$;

-- ---------------------------------------------------------------------
-- The admin passcode works on one phone only. The admin app gives that
-- phone a random key the first time it unlocks; from then on a request
-- without the key is turned away. "Set admin passcode" frees it again.
-- ---------------------------------------------------------------------
alter table public.axon_admin add column if not exists device_hash text;
alter table public.axon_admin add column if not exists device_next text;

create or replace function public.axon_admin(p_code text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_headers jsonb;
  v_key text;
  v_hash text;
  v_fail_key int;
  v_fail_all int;
  v_id uuid;
  v_status text;
  v_new text;
  v_data jsonb;
  v_device text;
  v_next text;
  v_phone text;
  v_token text;
begin
  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  exception when others then
    v_headers := '{}'::jsonb;
  end;
  v_key := coalesce(nullif(v_headers ->> 'cf-connecting-ip', ''),
                    nullif(trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
                    'unknown');

  select code_hash, device_hash, device_next into v_hash, v_device, v_next from public.axon_admin where id;
  -- the phone's key, as a fingerprint; the key itself is never stored
  v_phone := encode(sha256(convert_to(nullif(v_headers ->> 'x-axon-device', ''), 'UTF8')), 'hex');
  -- any other phone learns nothing about the passcode and cannot use up the tries
  if v_device is not null and v_phone is distinct from v_device then
    return jsonb_build_object('ok', false, 'error', 'other_phone');
  end if;

  delete from public.axon_attempts where at < now() - interval '1 day';
  select count(*) filter (where key = v_key), count(*) into v_fail_key, v_fail_all
    from public.axon_attempts
   where kind = 'admin' and not ok and at > now() - interval '15 minutes';
  if v_fail_key >= 5 or v_fail_all >= 40 then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;

  if v_hash is null or extensions.crypt(coalesce(p_code, ''), v_hash) <> v_hash then
    insert into public.axon_attempts (kind, key, ok) values ('admin', v_key, false);
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  delete from public.axon_attempts where kind = 'admin' and key = v_key;

  -- a key is kept only once the phone has shown that it received it
  if v_device is null and v_phone = v_next then
    update public.axon_admin set device_hash = v_next, device_next = null where id;
    v_device := v_next;
  end if;

  if p_action = 'login' then
    return jsonb_build_object('ok', true);

  elsif p_action = 'pair' then
    if v_device is not null then
      return jsonb_build_object('ok', true);
    end if;
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    update public.axon_admin set device_next = encode(sha256(convert_to(v_token, 'UTF8')), 'hex') where id;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('device', v_token));

  elsif p_action = 'stats' then
    select jsonb_build_object(
      'owners', (select count(*) from public.axon_profiles where role = 'owner'),
      'customers', (select count(*) from public.axon_profiles where role = 'customer'),
      'stores', (select count(*) from public.axon_stores),
      'products', (select count(*) from public.axon_products),
      'orders', (select count(*) from public.axon_orders),
      'feedback', (select coalesce(jsonb_object_agg(status, c), '{}'::jsonb)
                     from (select status, count(*) as c from public.axon_feedback group by status) s))
      into v_data;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'list_feedback' then
    select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at desc), '[]'::jsonb) into v_data
      from (select id, type, priority, message, status, role, store_name,
                   contact_name, contact_email, created_at
              from public.axon_feedback order by created_at desc limit 500) f;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'set_status' then
    begin
      v_id := (p_args ->> 'id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end;
    v_status := p_args ->> 'status';
    if v_status is null or v_status not in ('new', 'reviewing', 'planned', 'done', 'dismissed') then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end if;
    update public.axon_feedback set status = v_status where id = v_id;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'not_found' end);

  elsif p_action = 'delete_feedback' then
    begin
      v_id := (p_args ->> 'id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end;
    delete from public.axon_feedback where id = v_id;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'not_found' end);

  elsif p_action = 'change_code' then
    v_new := coalesce(p_args ->> 'new_code', '');
    if char_length(v_new) < 8 or char_length(v_new) > 64 then
      return jsonb_build_object('ok', false, 'error', 'weak_code');
    end if;
    update public.axon_admin set code_hash = extensions.crypt(v_new, extensions.gen_salt('bf', 10)) where id;
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');
end $$;

-- ---------------------------------------------------------------------
-- A chat holds only what people write: placing an order writes nothing
-- in it. Someone shopping inside a shop has no chat at all.
-- ---------------------------------------------------------------------
create or replace function public.axon_chat_open(p_store uuid, p_customer uuid default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.axon_stores where id = p_store) then raise exception 'Store not found'; end if;
  if exists (select 1 from public.axon_profiles where id = coalesce(p_customer, auth.uid()) and walkin) then
    raise exception 'Shopping inside a shop has no chat. Speak to the staff at the counter.';
  end if;
  if p_customer is not null and p_customer <> auth.uid() then
    if not public.axon_is_owner(p_store) then raise exception 'Only customers can start a chat with a business'; end if;
    if not exists (select 1 from public.axon_orders where store_id = p_store and customer_id = p_customer) then
      raise exception 'This customer has not ordered from you yet';
    end if;
    return public.axon_chat_ensure(p_store, p_customer);
  end if;
  if not exists (select 1 from public.axon_profiles where id = auth.uid() and role = 'customer') then
    raise exception 'Only customers can start a chat with a business';
  end if;
  return public.axon_chat_ensure(p_store, auth.uid());
end $$;

create or replace function public.axon_chat_no_walkins() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.sender_role <> 'system' and exists (
    select 1 from public.axon_conversations c join public.axon_profiles p on p.id = c.customer_id
     where c.id = new.conversation_id and p.walkin) then
    raise exception 'Shopping inside a shop has no chat. Speak to the staff at the counter.';
  end if;
  return new;
end $$;
drop trigger if exists axon_messages_no_walkins on public.axon_messages;
create trigger axon_messages_no_walkins before insert on public.axon_messages
  for each row execute function public.axon_chat_no_walkins();

-- A chat shows in the lists once a person has written in it.
create or replace function public.axon_chat_list(p_store uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_out jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_store is not null and not public.axon_is_owner(p_store) then raise exception 'You do not own this business'; end if;
  select coalesce(jsonb_agg(x.j order by x.last desc), '[]'::jsonb) into v_out
  from (
    select c.last_message_at as last,
      jsonb_build_object(
        'id', c.id, 'store_id', c.store_id, 'store_name', s.name, 'store_logo_url', s.logo_url,
        'store_verified', s.verified, 'customer_id', c.customer_id, 'customer_name', p.full_name, 'customer_code', p.customer_code,
        'last_at', c.last_message_at,
        'last_body', case when m.id is null then '' when m.deleted_at is not null then 'Message deleted' else left(m.body, 120) end,
        'last_sender', m.sender_role,
        'unread', (select count(*) from public.axon_messages u
                    where u.conversation_id = c.id and u.deleted_at is null and u.kind <> 'order'
                      and case when c.customer_id = auth.uid()
                               then u.sender_role = 'owner' and u.created_at > c.customer_read_at
                               else u.sender_role in ('customer', 'system') and u.created_at > c.store_read_at end)
      ) as j
      from public.axon_conversations c
      join public.axon_stores s on s.id = c.store_id
      join public.axon_profiles p on p.id = c.customer_id and not p.walkin
      left join lateral (select mm.id, mm.body, mm.sender_role, mm.deleted_at from public.axon_messages mm
                          where mm.conversation_id = c.id and mm.kind <> 'order'
                          order by mm.created_at desc limit 1) m on true
     where case when p_store is not null then c.store_id = p_store
                else c.customer_id = auth.uid() or s.owner_id = auth.uid() end
       and exists (select 1 from public.axon_messages w
                    where w.conversation_id = c.id and w.sender_role in ('customer', 'owner'))
     order by c.last_message_at desc
     limit 100
  ) x;
  return v_out;
end $$;

-- ---------------------------------------------------------------------
-- A report about a chat ends with one of four answers: restrict, suspend,
-- ban, or drop the charges. The person who reported is told either way.
-- ---------------------------------------------------------------------
alter table public.axon_chat_reports add column if not exists outcome text;
alter table public.axon_chat_reports add column if not exists reply text not null default '';
alter table public.axon_chat_reports add column if not exists emailed_at timestamptz;

create or replace function public.axon_admin_report(p_code text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb;
  v_res jsonb;
  v_id uuid;
  v_outcome text := p_args ->> 'outcome';
  v_reply text := left(trim(coalesce(p_args ->> 'reply', '')), 500);
  v_rep public.axon_chat_reports;
  v_reported uuid;
  v_status text;
begin
  v_gate := public.axon_admin(p_code, 'login', '{}'::jsonb);
  if not coalesce((v_gate ->> 'ok')::boolean, false) then return v_gate; end if;
  begin
    v_id := (p_args ->> 'id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end;
  if v_outcome is null or v_outcome not in ('restrict', 'suspend', 'ban', 'drop') then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;
  if char_length(v_reply) < 5 then return jsonb_build_object('ok', false, 'error', 'reply_needed'); end if;
  select * into v_rep from public.axon_chat_reports where id = v_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if v_rep.status not in ('open', 'authorized') then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;

  if v_outcome <> 'drop' then
    -- the action is against the other side of the chat from the person who reported it
    select case when v_rep.reporter_role = 'customer' then s.owner_id else c.customer_id end into v_reported
      from public.axon_conversations c join public.axon_stores s on s.id = c.store_id
     where c.id = v_rep.conversation_id;
    v_res := public.axon_admin_moderate(p_code, 'sanction', jsonb_build_object(
      'user_id', v_reported, 'kind', v_outcome, 'days', p_args ->> 'days', 'reason', p_args ->> 'reason'));
    if not coalesce((v_res ->> 'ok')::boolean, false) then return v_res; end if;
  end if;

  v_status := case when v_outcome = 'drop' then 'dismissed' else 'closed' end;
  update public.axon_chat_reports
     set status = v_status, outcome = v_outcome, reply = v_reply,
         decided_at = coalesce(decided_at, now()), closed_at = now()
   where id = v_id;
  insert into public.axon_chat_audit (report_id, action, detail)
  values (v_id, v_status, case when v_outcome = 'drop' then 'charges dropped' else 'action taken: ' || v_outcome end);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'id', v_id, 'status', v_status, 'outcome', v_outcome, 'sanction_id', v_res -> 'data' ->> 'id'));
end $$;
revoke all on function public.axon_admin_report(text, jsonb) from public;
grant execute on function public.axon_admin_report(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Visits: someone shopping inside a shop gives a full name, a phone
-- number and an email. When they leave, the account and the email are
-- erased. The shop keeps its copy of a paid receipt, with name and number.
-- ---------------------------------------------------------------------
create table if not exists public.axon_visits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (char_length(email) between 5 and 254),
  created_at timestamptz not null default now()
);
alter table public.axon_visits enable row level security;
revoke all on public.axon_visits from public, anon, authenticated;

-- Where the receipt of an order still has to go. The address is kept here only for a visitor,
-- only until the receipt is sent, and never longer than a day. Neither side of the app can read it.
create table if not exists public.axon_receipt_mail (
  order_id uuid primary key references public.axon_orders (id) on delete cascade,
  email text not null default '',
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.axon_receipt_mail enable row level security;
revoke all on public.axon_receipt_mail from public, anon, authenticated;

create or replace function public.axon_visit_open(p_user uuid, p_email text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.axon_visits (user_id, email) values (p_user, lower(trim(p_email)))
$$;

create or replace function public.axon_receipt_mail_for_order() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.axon_receipt_mail (order_id, email)
  select new.id, v.email from public.axon_visits v where v.user_id = new.customer_id
  on conflict (order_id) do nothing;
  return new;
end $$;
drop trigger if exists axon_orders_receipt_mail on public.axon_orders;
create trigger axon_orders_receipt_mail after insert on public.axon_orders
  for each row execute function public.axon_receipt_mail_for_order();

-- A visitor's review stays with the business, no longer tied to anyone, when the visitor is erased.
-- (Someone who deletes a real account still takes their reviews with them.)
alter table public.axon_reviews alter column customer_id drop not null;

create or replace function public.axon_store_rating_refresh(p_store uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.axon_stores s
     set rating_avg = coalesce((select round(avg(l.rating)::numeric, 2) from (
                                  select distinct on (coalesce(r.customer_id, r.id)) r.rating, r.hidden_at
                                    from public.axon_reviews r where r.store_id = p_store
                                   order by coalesce(r.customer_id, r.id), r.updated_at desc) l where l.hidden_at is null), 0),
         rating_count = (select count(*) from (
                           select distinct on (coalesce(r.customer_id, r.id)) r.hidden_at
                             from public.axon_reviews r where r.store_id = p_store
                            order by coalesce(r.customer_id, r.id), r.updated_at desc) l where l.hidden_at is null)
   where s.id = p_store;
end $$;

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
                 select distinct on (coalesce(r.customer_id, r.id)) r.rating, r.hidden_at from public.axon_reviews r
                  where r.store_id = p_store order by coalesce(r.customer_id, r.id), r.updated_at desc) l
                where l.hidden_at is null
                group by l.rating) c on c.rating = g.n;
  select coalesce(jsonb_agg(t.j order by t.at desc), '[]'::jsonb) into v_list
  from (
    select r.created_at as at,
           jsonb_build_object('id', r.id, 'rating', r.rating, 'comment', r.comment, 'created_at', r.created_at,
                              'name', coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), 'A customer')) as j
      from (select distinct on (coalesce(x.customer_id, x.id)) x.* from public.axon_reviews x
             where x.store_id = p_store order by coalesce(x.customer_id, x.id), x.updated_at desc) r
      left join public.axon_profiles p on p.id = r.customer_id
     where r.hidden_at is null and r.created_at < coalesce(p_before, 'infinity'::timestamptz)
     order by r.created_at desc limit v_limit
  ) t;
  return jsonb_build_object('rating_avg', s.rating_avg, 'rating_count', s.rating_count, 'stars', v_stars, 'reviews', v_list);
end $$;

-- Erases one visitor: the account, the name and the email. Only ever a visitor's account.
create or replace function public.axon_visit_erase(p_user uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.axon_visits where user_id = p_user) then return false; end if;
  update public.axon_orders
     set delivery_address = '', notes = '', customer_code = '',
         customer_name = case when payment_status = 'approved' or pay_ref <> '' then customer_name else 'Walk-in customer' end,
         customer_phone = case when payment_status = 'approved' or pay_ref <> '' then customer_phone else '' end
   where customer_id = p_user;
  update public.axon_reviews set customer_id = null where customer_id = p_user;
  update public.axon_feedback set contact_name = '', contact_email = '', user_id = null where user_id = p_user;
  delete from auth.users where id = p_user;
  return true;
end $$;

-- "Log out" for a visitor.
create or replace function public.axon_visit_leave() returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return false; end if;
  return public.axon_visit_erase(auth.uid());
end $$;

-- For visitors who walked away without logging out. Run by the email helper every hour.
create or replace function public.axon_visit_sweep() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v record;
  v_n int := 0;
begin
  -- shoppers who left without paying: their items go back on the shelf
  with gone as (
    update public.axon_orders set status = 'cancelled'
     where in_shop and status = 'placed' and payment_status = 'awaiting' and pay_ref = ''
       and created_at < now() - interval '24 hours'
    returning id)
  update public.axon_products p set stock = p.stock + x.qty
    from (select i.product_id, sum(i.qty) as qty from public.axon_order_items i join gone g on g.id = i.order_id
           where i.product_id is not null group by i.product_id) x
   where p.id = x.product_id and p.track_stock;
  for v in select user_id from public.axon_visits where created_at < now() - interval '12 hours' limit 500 loop
    if public.axon_visit_erase(v.user_id) then v_n := v_n + 1; end if;
  end loop;
  update public.axon_receipt_mail m set email = ''
   where m.email <> '' and (m.created_at < now() - interval '24 hours'
      or exists (select 1 from public.axon_orders o where o.id = m.order_id and o.status = 'cancelled'));
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- The receipt is emailed once the shop confirms the money. A claim is
-- taken before sending, so two askers never send two emails.
-- ---------------------------------------------------------------------
create or replace function public.axon_receipt_mail_claim(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  r public.axon_receipts;
  m public.axon_receipt_mail;
  p public.axon_profiles;
  v_email text;
begin
  select * into o from public.axon_orders where id = p_order for update;
  if not found or o.status = 'cancelled' or o.payment_status <> 'approved' then
    return jsonb_build_object('state', 'not_paid');
  end if;
  insert into public.axon_receipt_mail (order_id) values (o.id) on conflict (order_id) do nothing;
  select * into m from public.axon_receipt_mail where order_id = o.id for update;
  if m.sent_at is not null then return jsonb_build_object('state', 'sent'); end if;
  if m.claimed_at > now() - interval '2 minutes' then return jsonb_build_object('state', 'busy'); end if;
  select * into p from public.axon_profiles where id = o.customer_id;
  v_email := case when m.email <> '' then m.email when p.id is not null and not p.walkin then p.email else '' end;
  if coalesce(v_email, '') = '' or coalesce(o.payment_approved_at, o.created_at) < now() - interval '3 days' then
    return jsonb_build_object('state', 'no_email');
  end if;
  update public.axon_receipt_mail set claimed_at = now() where order_id = o.id;
  select * into r from public.axon_receipts where order_id = o.id;
  return jsonb_build_object('state', 'send', 'email', v_email, 'name', o.customer_name,
    'receipt', public.axon_receipt_json(r));
end $$;

create or replace function public.axon_receipt_mail_done(p_order uuid, p_sent boolean) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.axon_receipt_mail
     set sent_at = case when p_sent then now() end, claimed_at = null,
         email = case when p_sent then '' else email end
   where order_id = p_order
$$;

-- Paid orders whose receipt has not gone out yet, for the hourly run.
create or replace function public.axon_receipt_mail_due(p_limit int default 20) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select o.id
    from public.axon_orders o
    left join public.axon_receipt_mail m on m.order_id = o.id
    left join public.axon_profiles p on p.id = o.customer_id
   where o.payment_status = 'approved' and o.status <> 'cancelled'
     and o.payment_approved_at > now() - interval '3 days'
     and m.sent_at is null
     and (coalesce(m.email, '') <> '' or (p.id is not null and not p.walkin and p.email <> ''))
   order by o.payment_approved_at
   limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;

revoke all on function
  public.axon_chat_no_walkins(), public.axon_visit_open(uuid, text), public.axon_receipt_mail_for_order(),
  public.axon_visit_erase(uuid), public.axon_visit_leave(), public.axon_visit_sweep(),
  public.axon_receipt_mail_claim(uuid), public.axon_receipt_mail_done(uuid, boolean), public.axon_receipt_mail_due(int)
  from public, anon, authenticated;
grant execute on function public.axon_visit_leave() to authenticated;
grant execute on function public.axon_visit_open(uuid, text), public.axon_visit_sweep(),
  public.axon_receipt_mail_claim(uuid), public.axon_receipt_mail_done(uuid, boolean), public.axon_receipt_mail_due(int)
  to service_role;

-- ---------------------------------------------------------------------
-- Placing an order: a visitor is asked for no phone number, and nothing
-- is written in any chat.
-- ---------------------------------------------------------------------
create or replace function public.axon_place_order(
  p_store uuid, p_items jsonb, p_pay_method text,
  p_name text, p_phone text, p_notes text default '',
  p_fulfilment text default 'pickup', p_address text default ''
) returns public.axon_orders
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_store public.axon_stores;
  v_profile public.axon_profiles;
  v_order public.axon_orders;
  v_item jsonb;
  v_prod public.axon_products;
  v_qty numeric;
  v_total numeric := 0;
  v_fee numeric := 0;
  v_fulfilment text;
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := trim(coalesce(p_phone, ''));
  v_address text := trim(coalesce(p_address, ''));
begin
  if auth.uid() is null then raise exception 'Sign in to place an order'; end if;
  select * into v_profile from public.axon_profiles where id = auth.uid() and role = 'customer';
  if not found then raise exception 'Only customer accounts can place orders'; end if;
  select * into v_store from public.axon_stores where id = p_store;
  if not found then raise exception 'Store not found'; end if;
  if p_pay_method is null or p_pay_method not in ('mpesa', 'cash', 'bank', 'card', 'airtel') then
    raise exception 'Choose a payment method';
  end if;
  if char_length(v_name) < 2 then raise exception 'Enter your name'; end if;
  if not v_profile.walkin and char_length(v_phone) < 7 then raise exception 'Enter a valid phone number'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty';
  end if;
  if jsonb_array_length(p_items) > 50 then raise exception 'Too many items in one order'; end if;
  -- stock is held from the moment of ordering, so one person cannot keep piling up orders nobody pays for
  if (select count(*) from public.axon_orders
       where customer_id = auth.uid() and store_id = p_store and status = 'placed' and payment_status = 'awaiting') >= 10 then
    raise exception 'You already have 10 orders here waiting for payment. Pay for one or cancel one first.';
  end if;

  -- People who joined in the shop collect their order there.
  v_fulfilment := case when v_profile.walkin then 'pickup' else coalesce(nullif(p_fulfilment, ''), 'pickup') end;
  if v_fulfilment not in ('pickup', 'delivery') then raise exception 'Choose pickup or delivery'; end if;
  if v_fulfilment = 'delivery' then
    if v_store.delivery_mode = 'none' then
      raise exception 'This business does not deliver. Please collect your order from the shop.';
    end if;
    if char_length(v_address) < 5 then raise exception 'Enter the place to deliver to'; end if;
    if v_store.delivery_pay = 'before' and p_pay_method = 'cash' then
      raise exception 'This shop asks for payment before delivery. Choose a way to pay now.';
    end if;
    if v_store.delivery_pay = 'on_delivery' and p_pay_method <> 'cash' then
      raise exception 'This shop is paid when the goods arrive. Choose pay on delivery.';
    end if;
  else
    v_address := '';
  end if;

  insert into public.axon_orders
    (code, store_id, customer_id, customer_name, customer_phone, pay_method, notes, currency,
     fulfilment, delivery_address, customer_code, in_shop)
  values
    (public.axon_code('ORD'), p_store, auth.uid(), left(v_name, 80), left(v_phone, 30),
     p_pay_method, left(trim(coalesce(p_notes, '')), 500), v_store.currency,
     v_fulfilment, left(v_address, 300), coalesce(v_profile.customer_code, ''), v_profile.walkin)
  returning * into v_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Invalid quantity'; end if;

    select * into v_prod from public.axon_products
     where id = (v_item ->> 'product_id')::uuid and store_id = p_store and active
     for update;
    if not found then raise exception 'An item in your cart is no longer available'; end if;

    if v_prod.track_stock then
      if v_prod.stock < v_qty then
        raise exception '% does not have enough in stock. Please lower the amount or remove it.', v_prod.name;
      end if;
      update public.axon_products set stock = stock - v_qty where id = v_prod.id;
    end if;

    insert into public.axon_order_items (order_id, product_id, name, unit, image_url, price, qty)
    values (v_order.id, v_prod.id, v_prod.name, v_prod.unit, v_prod.image_url, v_prod.price, v_qty);
    v_total := v_total + round(v_prod.price * v_qty, 2);
  end loop;

  if v_fulfilment = 'delivery' then
    v_fee := case v_store.delivery_mode
      when 'paid' then case when v_store.delivery_free_over > 0 and v_total >= v_store.delivery_free_over
                            then 0 else v_store.delivery_fee end
      else 0 end;
  end if;

  update public.axon_orders set total = v_total + v_fee, delivery_fee = v_fee
   where id = v_order.id returning * into v_order;
  return v_order;
end $$;
drop function if exists public.axon_chat_order_note(uuid);

-- ---------------------------------------------------------------------
-- Following an order: the steps it goes through, proof of delivery,
-- payment codes and returns.
-- ---------------------------------------------------------------------
alter table public.axon_stores add column if not exists return_days int not null default 0;
alter table public.axon_stores add column if not exists return_note text not null default '';
alter table public.axon_stores drop constraint if exists axon_stores_return_check;
alter table public.axon_stores add constraint axon_stores_return_check
  check (return_days between 0 and 90 and char_length(return_note) <= 300);
grant insert (return_days, return_note) on public.axon_stores to authenticated;
grant update (return_days, return_note) on public.axon_stores to authenticated;

alter table public.axon_orders add column if not exists stage text not null default 'placed';
alter table public.axon_orders drop constraint if exists axon_orders_stage_check;
alter table public.axon_orders add constraint axon_orders_stage_check
  check (stage in ('placed', 'preparing', 'ready', 'out', 'done'));
alter table public.axon_orders add column if not exists pay_ref text not null default '';
-- the shop's return policy as it was on the day of the purchase
alter table public.axon_orders add column if not exists return_days int not null default 0;
-- what the buyer says they paid, for the shop to check against its own statement
alter table public.axon_orders add column if not exists pay_name text not null default '';
alter table public.axon_orders add column if not exists pay_amount numeric(14, 2);
alter table public.axon_orders add column if not exists pay_note text not null default '';
-- each shop says when deliveries are paid: before they leave, on arrival, or either
alter table public.axon_stores add column if not exists delivery_pay text not null default 'either';
alter table public.axon_stores drop constraint if exists axon_stores_delivery_pay_check;
alter table public.axon_stores add constraint axon_stores_delivery_pay_check
  check (delivery_pay in ('before', 'on_delivery', 'either'));
grant insert (delivery_pay) on public.axon_stores to authenticated;
grant update (delivery_pay) on public.axon_stores to authenticated;
-- true when this order had to be paid before it could be sent out
alter table public.axon_orders add column if not exists pay_first boolean not null default false;
-- one transaction message cannot pay for two orders
create unique index if not exists axon_orders_payref_idx
  on public.axon_orders (pay_method, pay_ref) where pay_ref <> '' and status <> 'cancelled';

create table if not exists public.axon_order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.axon_orders (id) on delete cascade,
  step text not null,
  note text not null default '',
  at timestamptz not null default now()
);
create unique index if not exists axon_order_events_once
  on public.axon_order_events (order_id, step) where step not in ('payment_sent', 'payment_rejected');
alter table public.axon_order_events enable row level security;
revoke all on public.axon_order_events from public, anon, authenticated;
grant select on public.axon_order_events to authenticated;
drop policy if exists axon_order_events_select on public.axon_order_events;
create policy axon_order_events_select on public.axon_order_events for select to authenticated using (
  exists (select 1 from public.axon_orders o
           where o.id = order_id and (o.customer_id = auth.uid() or public.axon_is_owner(o.store_id))));

-- Only the buyer can read the delivery code: the shop learns it at the door.
create table if not exists public.axon_delivery_codes (
  order_id uuid primary key references public.axon_orders (id) on delete cascade,
  code text not null,
  failed int not null default 0
);
alter table public.axon_delivery_codes enable row level security;
revoke all on public.axon_delivery_codes from public, anon, authenticated;
grant select (order_id, code) on public.axon_delivery_codes to authenticated;
drop policy if exists axon_delivery_codes_select on public.axon_delivery_codes;
create policy axon_delivery_codes_select on public.axon_delivery_codes for select to authenticated using (
  exists (select 1 from public.axon_orders o where o.id = order_id and o.customer_id = auth.uid()));

create or replace function public.axon_order_stage() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    select return_days, delivery_pay = 'before' and new.fulfilment = 'delivery'
      into new.return_days, new.pay_first from public.axon_stores where id = new.store_id;
    new.return_days := coalesce(new.return_days, 0);
    new.pay_first := coalesce(new.pay_first, false);
  end if;
  if new.status = 'complete' then new.stage := 'done'; end if;
  if tg_op = 'UPDATE' then
    if new.pay_first and old.payment_status <> 'approved' and new.status <> 'cancelled'
       and ((new.stage in ('out', 'done') and old.stage not in ('out', 'done'))
            or (new.status = 'complete' and old.status <> 'complete')) then
      raise exception 'Confirm the payment first. This order is paid before delivery.';
    end if;
    if new.payment_status = 'approved' then new.pay_note := ''; end if;
  end if;
  return new;
end $$;
drop trigger if exists axon_orders_stage on public.axon_orders;
create trigger axon_orders_stage before insert or update on public.axon_orders
  for each row execute function public.axon_order_stage();

-- Every step is written down as it happens, whichever screen caused it.
create or replace function public.axon_order_trail() returns trigger
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    insert into public.axon_order_events (order_id, step, at) values (new.id, 'placed', new.created_at) on conflict do nothing;
    if new.fulfilment = 'delivery' then
      insert into public.axon_delivery_codes (order_id, code)
      values (new.id, lpad((('x' || encode(extensions.gen_random_bytes(3), 'hex'))::bit(24)::int % 1000000)::text, 6, '0'))
      on conflict do nothing;
    end if;
    return new;
  end if;
  if new.payment_status = 'approved' and old.payment_status is distinct from 'approved' then
    insert into public.axon_order_events (order_id, step) values (new.id, 'paid') on conflict do nothing;
  end if;
  if new.stage <> 'placed' and new.stage <> old.stage then
    insert into public.axon_order_events (order_id, step) values (new.id, new.stage) on conflict do nothing;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    insert into public.axon_order_events (order_id, step) values (new.id, 'cancelled') on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists axon_orders_trail on public.axon_orders;
create trigger axon_orders_trail after insert or update on public.axon_orders
  for each row execute function public.axon_order_trail();

-- Orders made before this version get the steps we know about.
insert into public.axon_order_events (order_id, step, at)
select id, 'placed', created_at from public.axon_orders on conflict do nothing;
insert into public.axon_order_events (order_id, step, at)
select id, 'paid', payment_approved_at from public.axon_orders where payment_approved_at is not null on conflict do nothing;
insert into public.axon_order_events (order_id, step, at)
select id, 'done', updated_at from public.axon_orders where status = 'complete' on conflict do nothing;
update public.axon_orders set stage = 'done' where status = 'complete' and stage <> 'done';

-- The shop moves an order forward. Steps may be skipped, never undone.
-- A wrong delivery code is answered, not raised, so that wrong tries are counted.
create or replace function public.axon_order_advance(p_order uuid, p_stage text, p_delivery_code text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  d public.axon_delivery_codes;
  v_code text := regexp_replace(coalesce(p_delivery_code, ''), '[^0-9]', '', 'g');
  v_note text := '';
  v_order_of constant text[] := array['placed', 'preparing', 'ready', 'out', 'done'];
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if not public.axon_is_owner(o.store_id) then raise exception 'Not allowed'; end if;
  if o.status in ('complete', 'cancelled') then raise exception 'This order is already closed'; end if;
  if p_stage is null or p_stage not in ('preparing', 'ready', 'out', 'done') then raise exception 'Unknown step'; end if;
  if (p_stage = 'ready' and o.fulfilment = 'delivery') or (p_stage = 'out' and o.fulfilment <> 'delivery') then
    raise exception 'That step does not fit this order';
  end if;
  if array_position(v_order_of, p_stage) <= array_position(v_order_of, o.stage) then
    raise exception 'This order is already past that step';
  end if;

  if p_stage <> 'done' then
    update public.axon_orders set stage = p_stage, status = 'processing' where id = o.id;
    return jsonb_build_object('status', 'ok');
  end if;

  if o.fulfilment = 'delivery' then
    select * into d from public.axon_delivery_codes where order_id = o.id for update;
    if found and v_code <> '' then
      if d.failed >= 5 then return jsonb_build_object('status', 'locked'); end if;
      if d.code <> v_code then
        update public.axon_delivery_codes set failed = failed + 1 where order_id = o.id;
        return jsonb_build_object('status', 'bad_code');
      end if;
      v_note := 'Confirmed with the delivery code';
    else
      v_note := 'Marked by the shop without the delivery code';
    end if;
  end if;
  perform public.axon_set_order_status(o.id, 'complete');
  update public.axon_order_events set note = v_note where order_id = o.id and step = 'done';
  return jsonb_build_object('status', 'ok');
end $$;

-- The buyer types in the code, amount and name from their payment, so the shop can match it.
create or replace function public.axon_order_payment_ref(p_order uuid, p_ref text, p_amount numeric, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '[^A-Za-z0-9]', '', 'g'));
  v_name text := left(trim(coalesce(p_name, '')), 80);
  v_amount numeric := round(p_amount, 2);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found or o.customer_id is distinct from auth.uid() then raise exception 'Order not found'; end if;
  if o.status = 'cancelled' or o.payment_status = 'approved' then
    raise exception 'This order does not need a payment code';
  end if;
  -- "cash" on a delivery means pay on arrival, which may still be by phone at the door
  if o.pay_method = 'cash' and o.fulfilment <> 'delivery' then raise exception 'Cash payments have no transaction code'; end if;
  if char_length(v_ref) < 8 or char_length(v_ref) > 30 or v_ref !~ '[0-9]' then
    raise exception 'Enter the transaction code from your payment message';
  end if;
  if v_amount is null or v_amount <= 0 or v_amount >= 1000000000000 then raise exception 'Enter the amount you paid'; end if;
  if char_length(v_name) < 2 then raise exception 'Enter the name you paid with'; end if;
  begin
    update public.axon_orders set pay_ref = v_ref, pay_amount = v_amount, pay_name = v_name, pay_note = '' where id = o.id;
  exception when unique_violation then
    return jsonb_build_object('status', 'used');
  end;
  insert into public.axon_order_events (order_id, step, note) values (o.id, 'payment_sent', v_ref || ', ' || v_amount);
  return jsonb_build_object('status', 'ok');
end $$;

-- The shop looked and could not find that money. The buyer is told why and can send it again.
create or replace function public.axon_order_payment_reject(p_order uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  v_note text := left(trim(coalesce(p_note, '')), 300);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if not public.axon_is_owner(o.store_id) then raise exception 'Not allowed'; end if;
  if o.status = 'cancelled' or o.payment_status = 'approved' or o.pay_ref = '' then
    raise exception 'There is no payment waiting to be checked';
  end if;
  if char_length(v_note) < 5 then raise exception 'Tell the customer what is wrong'; end if;
  update public.axon_orders set pay_ref = '', pay_amount = null, pay_note = v_note where id = o.id;
  insert into public.axon_order_events (order_id, step, note) values (o.id, 'payment_rejected', o.pay_ref || ': ' || v_note);
end $$;

create table if not exists public.axon_returns (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.axon_orders (id) on delete cascade,
  items jsonb not null,
  amount numeric(14, 2) not null,
  reason text not null,
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'refunded')),
  answer text not null default '',
  restocked boolean not null default false,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  refunded_at timestamptz
);
create unique index if not exists axon_returns_open on public.axon_returns (order_id) where status in ('requested', 'approved');
alter table public.axon_returns enable row level security;
revoke all on public.axon_returns from public, anon, authenticated;
grant select on public.axon_returns to authenticated;
drop policy if exists axon_returns_select on public.axon_returns;
create policy axon_returns_select on public.axon_returns for select to authenticated using (
  exists (select 1 from public.axon_orders o
           where o.id = order_id and (o.customer_id = auth.uid() or public.axon_is_owner(o.store_id))));

alter table public.axon_expenses drop constraint if exists axon_expenses_category_check;
alter table public.axon_expenses add constraint axon_expenses_category_check check (category in (
  'Rent', 'Wages', 'Stock', 'Utilities', 'Transport', 'Maintenance',
  'Insurance', 'Taxes', 'Marketing', 'Equipment', 'Refunds', 'Other'));

create or replace function public.axon_return_request(p_order uuid, p_items jsonb, p_reason text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  i public.axon_order_items;
  v_item jsonb;
  v_qty numeric;
  v_back numeric;
  v_list jsonb := '[]'::jsonb;
  v_amount numeric := 0;
  v_done timestamptz;
  v_reason text := trim(coalesce(p_reason, ''));
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into o from public.axon_orders where id = p_order for update;
  if not found or o.customer_id is distinct from auth.uid() then raise exception 'Order not found'; end if;
  if o.status <> 'complete' then raise exception 'You can ask for a return once you have the items'; end if;
  if o.return_days <= 0 then raise exception 'This shop did not offer returns when you bought this'; end if;
  select at into v_done from public.axon_order_events where order_id = o.id and step = 'done';
  if coalesce(v_done, o.updated_at) + make_interval(days => o.return_days) < now() then
    raise exception 'The % days for returning this order have passed', o.return_days;
  end if;
  if char_length(v_reason) < 5 then raise exception 'Say why you are returning it'; end if;
  if exists (select 1 from public.axon_returns where order_id = o.id and status in ('requested', 'approved')) then
    raise exception 'A return for this order is already open';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Choose what to return';
  end if;
  for v_item in select jsonb_build_object('item_id', x ->> 'item_id', 'qty', sum((x ->> 'qty')::numeric))
                  from jsonb_array_elements(p_items) x group by x ->> 'item_id' loop
    v_qty := (v_item ->> 'qty')::numeric;
    select * into i from public.axon_order_items where id = (v_item ->> 'item_id')::uuid and order_id = o.id;
    if not found or v_qty is null or v_qty <= 0 then raise exception 'Choose what to return'; end if;
    select coalesce(sum((y ->> 'qty')::numeric), 0) into v_back
      from public.axon_returns r, jsonb_array_elements(r.items) y
     where r.order_id = o.id and r.status = 'refunded' and y ->> 'item_id' = i.id::text;
    if v_qty + v_back > i.qty then raise exception 'You cannot return more % than you bought', i.name; end if;
    v_list := v_list || jsonb_build_array(jsonb_build_object('item_id', i.id, 'name', i.name, 'qty', v_qty, 'price', i.price));
    v_amount := v_amount + round(i.price * v_qty, 2);
  end loop;
  insert into public.axon_returns (order_id, items, amount, reason)
  values (o.id, v_list, v_amount, left(v_reason, 500)) returning id into v_id;
  return v_id;
end $$;

create or replace function public.axon_return_decide(p_return uuid, p_approve boolean, p_answer text default '') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.axon_returns;
  v_store uuid;
  v_answer text := left(trim(coalesce(p_answer, '')), 500);
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if public.axon_standing(auth.uid()) <> 'good' then raise exception 'Your account cannot do this right now.'; end if;
  select * into r from public.axon_returns where id = p_return for update;
  if not found then raise exception 'Return not found'; end if;
  select store_id into v_store from public.axon_orders where id = r.order_id;
  if not public.axon_is_owner(v_store) then raise exception 'Not allowed'; end if;
  if r.status <> 'requested' then raise exception 'This return was already answered'; end if;
  if not coalesce(p_approve, false) and char_length(v_answer) < 5 then
    raise exception 'Tell the customer why you cannot take it back';
  end if;
  update public.axon_returns set status = case when p_approve then 'approved' else 'rejected' end,
         answer = v_answer, decided_at = now() where id = r.id;
end $$;

-- The goods are back and the shop has given the money back (AXON only records it).
create or replace function public.axon_return_refund(p_return uuid, p_restock boolean default true) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.axon_returns;
  o public.axon_orders;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into r from public.axon_returns where id = p_return for update;
  if not found then raise exception 'Return not found'; end if;
  select * into o from public.axon_orders where id = r.order_id;
  if not public.axon_is_owner(o.store_id) then raise exception 'Not allowed'; end if;
  if r.status <> 'approved' then raise exception 'Approve the return first'; end if;
  if coalesce(p_restock, false) then
    update public.axon_products p set stock = p.stock + x.qty
      from (select i.product_id, sum((y ->> 'qty')::numeric) as qty
              from jsonb_array_elements(r.items) y
              join public.axon_order_items i on i.id = (y ->> 'item_id')::uuid
             where i.product_id is not null group by i.product_id) x
     where p.id = x.product_id and p.track_stock;
  end if;
  if r.amount > 0 then
    insert into public.axon_expenses (store_id, category, description, payee, amount, spent_on)
    values (o.store_id, 'Refunds', 'Return on order ' || o.code, o.customer_name, r.amount, current_date);
  end if;
  -- a refunded receipt must not walk goods out of the door
  update public.axon_receipts set passed_at = coalesce(passed_at, now()) where order_id = o.id;
  update public.axon_returns set status = 'refunded', restocked = coalesce(p_restock, false), refunded_at = now()
   where id = r.id;
end $$;

-- Who to nudge about an order: the other side, once for each new state.
create table if not exists public.axon_order_pushes (
  order_id uuid not null references public.axon_orders (id) on delete cascade,
  key text not null,
  primary key (order_id, key)
);
alter table public.axon_order_pushes enable row level security;
revoke all on public.axon_order_pushes from public, anon, authenticated;

create or replace function public.axon_order_push_targets(p_order uuid, p_caller uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  s public.axon_stores;
  r public.axon_returns;
  v_key text;
  v_body text;
  v_to uuid;
  v_role text;
  v_tokens text[];
begin
  select * into o from public.axon_orders where id = p_order;
  if not found then return null; end if;
  select * into s from public.axon_stores where id = o.store_id;
  select * into r from public.axon_returns where order_id = o.id order by created_at desc limit 1;
  if p_caller is not distinct from o.customer_id then
    v_to := s.owner_id; v_role := 'owner';
    if r.id is not null and r.status = 'requested' then
      v_key := 'return:' || r.id; v_body := 'A return was requested on order ' || o.code;
    elsif o.status = 'cancelled' then
      v_key := 'cancelled'; v_body := 'Order ' || o.code || ' was cancelled by the customer';
    elsif o.pay_ref <> '' and o.payment_status <> 'approved' then
      v_key := 'ref:' || (select count(*) from public.axon_order_events where order_id = o.id and step = 'payment_sent');
      v_body := 'Check a payment for order ' || o.code;
    else
      v_key := 'new'; v_body := 'New order ' || o.code;
    end if;
  elsif p_caller = s.owner_id and o.customer_id is not null then
    v_to := o.customer_id; v_role := 'customer';
    if r.id is not null then
      v_key := 'return:' || r.id || ':' || r.status;
      v_body := 'Your return on order ' || o.code || case r.status
        when 'approved' then ' was approved' when 'rejected' then ' was declined'
        when 'refunded' then ' was refunded' else ' was received' end;
    elsif o.pay_note <> '' and o.payment_status <> 'approved' and o.status = 'placed' then
      v_key := 'rejected:' || (select count(*) from public.axon_order_events where order_id = o.id and step = 'payment_rejected');
      v_body := 'Order ' || o.code || ': the shop could not confirm your payment';
    else
      v_key := o.status || ':' || o.stage || ':' || o.payment_status;
      v_body := 'Order ' || o.code || case
        when o.status = 'cancelled' then ' was cancelled by the shop'
        when o.status = 'complete' then case when o.fulfilment = 'delivery' then ' was delivered' else ' was collected' end
        when o.stage = 'out' then ' is on its way'
        when o.stage = 'ready' then ' is ready for pickup'
        when o.stage = 'preparing' then ' is being prepared'
        when o.payment_status = 'approved' then ': payment confirmed'
        else ' was updated' end;
    end if;
  else
    return null;
  end if;
  insert into public.axon_order_pushes (order_id, key) values (o.id, v_key) on conflict do nothing;
  if not found then return null; end if;
  select coalesce(array_agg(token), '{}') into v_tokens from public.axon_push_tokens where user_id = v_to;
  return jsonb_build_object('tokens', to_jsonb(v_tokens), 'title', left(s.name, 80), 'body', v_body,
    'order_id', o.id, 'store_id', s.id, 'role', v_role);
end $$;

revoke all on function public.axon_order_stage(), public.axon_order_trail(),
  public.axon_order_push_targets(uuid, uuid) from public, anon, authenticated;
grant execute on function public.axon_order_push_targets(uuid, uuid) to service_role;
revoke all on function public.axon_order_advance(uuid, text, text), public.axon_order_payment_ref(uuid, text, numeric, text),
  public.axon_order_payment_reject(uuid, text),
  public.axon_return_request(uuid, jsonb, text), public.axon_return_decide(uuid, boolean, text),
  public.axon_return_refund(uuid, boolean) from public, anon;
grant execute on function public.axon_order_advance(uuid, text, text), public.axon_order_payment_ref(uuid, text, numeric, text),
  public.axon_order_payment_reject(uuid, text),
  public.axon_return_request(uuid, jsonb, text), public.axon_return_decide(uuid, boolean, text),
  public.axon_return_refund(uuid, boolean) to authenticated;

-- A busy shop shares one internet connection, so visits have their own, higher limit.
alter table public.axon_walkin_hits drop constraint if exists axon_walkin_hits_kind_check;
alter table public.axon_walkin_hits add constraint axon_walkin_hits_kind_check check (kind in ('enter', 'new', 'visit'));
create or replace function public.axon_walkin_hit(p_ip text, p_kind text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_limit int := case p_kind when 'new' then 15 when 'visit' then 200 else 60 end;
  v_n int;
begin
  delete from public.axon_walkin_hits where at < now() - interval '1 day';
  select count(*) into v_n from public.axon_walkin_hits
   where ip = coalesce(p_ip, '') and kind = p_kind and at > now() - interval '1 hour';
  if v_n >= v_limit then return false; end if;
  insert into public.axon_walkin_hits (ip, kind) values (coalesce(p_ip, ''), p_kind);
  return true;
end $$;
