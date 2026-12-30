-- AXON database update (version 3), part 15 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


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
