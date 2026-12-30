-- AXON database update (version 7), part 3 of 10. Only if version 6 is already in.
-- When this part says Success, open the next one.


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
