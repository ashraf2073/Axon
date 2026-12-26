-- AXON database update (version 3), part 5 of 10. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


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
