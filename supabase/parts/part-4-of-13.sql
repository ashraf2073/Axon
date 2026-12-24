-- AXON database setup, part 4 of 13. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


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
