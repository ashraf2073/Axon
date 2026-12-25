-- AXON database update (version 3), part 4 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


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
