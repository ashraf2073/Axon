-- AXON database update (version 3), part 16 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


create or replace function public.axon_admin(p_code text, p_action text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  v_headers jsonb;
  v_key text;
  v_hash text;
  v_fail_key int;
  v_fail_all int;
  v_id uuid;
  v_status text;
  v_new text;
  v_data jsonb;
  v_device text;
  v_next text;
  v_phone text;
  v_token text;
begin
  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  exception when others then
    v_headers := '{}'::jsonb;
  end;
  v_key := coalesce(nullif(v_headers ->> 'cf-connecting-ip', ''),
                    nullif(trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
                    'unknown');

  select code_hash, device_hash, device_next into v_hash, v_device, v_next from public.axon_admin where id;
  -- the phone's key, as a fingerprint; the key itself is never stored
  v_phone := encode(sha256(convert_to(nullif(v_headers ->> 'x-axon-device', ''), 'UTF8')), 'hex');
  -- any other phone learns nothing about the passcode and cannot use up the tries
  if v_device is not null and v_phone is distinct from v_device then
    return jsonb_build_object('ok', false, 'error', 'other_phone');
  end if;

  delete from public.axon_attempts where at < now() - interval '1 day';
  select count(*) filter (where key = v_key), count(*) into v_fail_key, v_fail_all
    from public.axon_attempts
   where kind = 'admin' and not ok and at > now() - interval '15 minutes';
  if v_fail_key >= 5 or v_fail_all >= 40 then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;

  if v_hash is null or extensions.crypt(coalesce(p_code, ''), v_hash) <> v_hash then
    insert into public.axon_attempts (kind, key, ok) values ('admin', v_key, false);
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  delete from public.axon_attempts where kind = 'admin' and key = v_key;

  -- a key is kept only once the phone has shown that it received it
  if v_device is null and v_phone = v_next then
    update public.axon_admin set device_hash = v_next, device_next = null where id;
    v_device := v_next;
  end if;

  if p_action = 'login' then
    return jsonb_build_object('ok', true);

  elsif p_action = 'pair' then
    if v_device is not null then
      return jsonb_build_object('ok', true);
    end if;
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    update public.axon_admin set device_next = encode(sha256(convert_to(v_token, 'UTF8')), 'hex') where id;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object('device', v_token));

  elsif p_action = 'stats' then
    select jsonb_build_object(
      'owners', (select count(*) from public.axon_profiles where role = 'owner'),
      'customers', (select count(*) from public.axon_profiles where role = 'customer'),
      'stores', (select count(*) from public.axon_stores),
      'products', (select count(*) from public.axon_products),
      'orders', (select count(*) from public.axon_orders),
      'feedback', (select coalesce(jsonb_object_agg(status, c), '{}'::jsonb)
                     from (select status, count(*) as c from public.axon_feedback group by status) s))
      into v_data;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'list_feedback' then
    select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at desc), '[]'::jsonb) into v_data
      from (select id, type, priority, message, status, role, store_name,
                   contact_name, contact_email, created_at
              from public.axon_feedback order by created_at desc limit 500) f;
    return jsonb_build_object('ok', true, 'data', v_data);

  elsif p_action = 'set_status' then
    begin
      v_id := (p_args ->> 'id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end;
    v_status := p_args ->> 'status';
    if v_status is null or v_status not in ('new', 'reviewing', 'planned', 'done', 'dismissed') then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end if;
    update public.axon_feedback set status = v_status where id = v_id;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'not_found' end);

  elsif p_action = 'delete_feedback' then
    begin
      v_id := (p_args ->> 'id')::uuid;
    exception when others then
      return jsonb_build_object('ok', false, 'error', 'bad_request');
    end;
    delete from public.axon_feedback where id = v_id;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'not_found' end);

  elsif p_action = 'change_code' then
    v_new := coalesce(p_args ->> 'new_code', '');
    if char_length(v_new) < 8 or char_length(v_new) > 64 then
      return jsonb_build_object('ok', false, 'error', 'weak_code');
    end if;
    update public.axon_admin set code_hash = extensions.crypt(v_new, extensions.gen_salt('bf', 10)) where id;
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');
end $$;

-- ---------------------------------------------------------------------
-- A chat holds only what people write: placing an order writes nothing
-- in it. Someone shopping inside a shop has no chat at all.
-- ---------------------------------------------------------------------
create or replace function public.axon_chat_open(p_store uuid, p_customer uuid default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from public.axon_stores where id = p_store) then raise exception 'Store not found'; end if;
  if exists (select 1 from public.axon_profiles where id = coalesce(p_customer, auth.uid()) and walkin) then
    raise exception 'Shopping inside a shop has no chat. Speak to the staff at the counter.';
  end if;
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

create or replace function public.axon_chat_no_walkins() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.sender_role <> 'system' and exists (
    select 1 from public.axon_conversations c join public.axon_profiles p on p.id = c.customer_id
     where c.id = new.conversation_id and p.walkin) then
    raise exception 'Shopping inside a shop has no chat. Speak to the staff at the counter.';
  end if;
  return new;
end $$;
drop trigger if exists axon_messages_no_walkins on public.axon_messages;
create trigger axon_messages_no_walkins before insert on public.axon_messages
  for each row execute function public.axon_chat_no_walkins();

-- A chat shows in the lists once a person has written in it.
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
                    where u.conversation_id = c.id and u.deleted_at is null and u.kind <> 'order'
                      and case when c.customer_id = auth.uid()
                               then u.sender_role = 'owner' and u.created_at > c.customer_read_at
                               else u.sender_role in ('customer', 'system') and u.created_at > c.store_read_at end)
      ) as j
      from public.axon_conversations c
      join public.axon_stores s on s.id = c.store_id
      join public.axon_profiles p on p.id = c.customer_id and not p.walkin
      left join lateral (select mm.id, mm.body, mm.sender_role, mm.deleted_at from public.axon_messages mm
                          where mm.conversation_id = c.id and mm.kind <> 'order'
                          order by mm.created_at desc limit 1) m on true
     where case when p_store is not null then c.store_id = p_store
                else c.customer_id = auth.uid() or s.owner_id = auth.uid() end
       and exists (select 1 from public.axon_messages w
                    where w.conversation_id = c.id and w.sender_role in ('customer', 'owner'))
     order by c.last_message_at desc
     limit 100
  ) x;
  return v_out;
end $$;
