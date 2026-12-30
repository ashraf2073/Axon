-- AXON database setup, part 22 of 30. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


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
