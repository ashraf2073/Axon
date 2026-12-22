-- AXON database setup, part 3 of 8. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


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
        raise exception '% does not have enough in stock. Please lower the amount or remove it.', v_prod.name;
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
