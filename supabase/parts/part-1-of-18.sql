-- AXON database setup, part 1 of 18. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.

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
