-- AXON database update (version 3), part 14 of 15. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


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
   where u.deleted_at is null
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
     where m.conversation_id = p_conversation and m.created_at < coalesce(p_before, 'infinity'::timestamptz)
     order by m.created_at desc
     limit v_limit
  ) t;
  return jsonb_build_object(
    'conversation', v_conv, 'messages', v_msgs,
    'has_more', v_min is not null and exists (
      select 1 from public.axon_messages m where m.conversation_id = p_conversation and m.created_at < v_min));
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
  -- a closed business keeps its records, but not the way to reach its customers
  if public.axon_standing(me) in ('suspended', 'banned') then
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
