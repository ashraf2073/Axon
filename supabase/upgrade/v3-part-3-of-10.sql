-- AXON database update (version 3), part 3 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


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
