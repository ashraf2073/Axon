-- AXON database setup, part 5 of 13. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


-- ---------------------------------------------------------------------
-- Admin area. One entry point: every call re-checks the passcode on the
-- server, and repeated wrong guesses are locked out.
-- ---------------------------------------------------------------------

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
begin
  begin
    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  exception when others then
    v_headers := '{}'::jsonb;
  end;
  v_key := coalesce(nullif(v_headers ->> 'cf-connecting-ip', ''),
                    nullif(trim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), ''),
                    'unknown');

  delete from public.axon_attempts where at < now() - interval '1 day';
  select count(*) filter (where key = v_key), count(*) into v_fail_key, v_fail_all
    from public.axon_attempts
   where kind = 'admin' and not ok and at > now() - interval '15 minutes';
  if v_fail_key >= 5 or v_fail_all >= 40 then
    return jsonb_build_object('ok', false, 'error', 'locked');
  end if;

  select code_hash into v_hash from public.axon_admin where id;
  if v_hash is null or extensions.crypt(coalesce(p_code, ''), v_hash) <> v_hash then
    insert into public.axon_attempts (kind, key, ok) values ('admin', v_key, false);
    return jsonb_build_object('ok', false, 'error', 'bad_code');
  end if;
  delete from public.axon_attempts where kind = 'admin' and key = v_key;

  if p_action = 'login' then
    return jsonb_build_object('ok', true);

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
-- Tidy-up for projects that ran an older version of this file: password
-- reset now uses a code sent by email, so the security-question parts go.
-- ---------------------------------------------------------------------

drop function if exists public.axon_has_security();
drop function if exists public.axon_set_security(text, text, text, text, text, text);
drop function if exists public.axon_get_questions(text);
drop function if exists public.axon_reset_password(text, text[], text);
drop function if exists public.axon_norm(text);
drop table if exists public.axon_security;

-- ---------------------------------------------------------------------
-- Who may call which function
-- ---------------------------------------------------------------------

revoke all on function
  public.axon_record_sale(uuid, uuid, numeric, numeric, text, text, timestamptz, uuid),
  public.axon_add_expense(uuid, uuid, text, text, text, numeric, date),
  public.axon_delete_sale(uuid),
  public.axon_place_order(uuid, jsonb, text, text, text, text),
  public.axon_set_order_status(uuid, text),
  public.axon_approve_payment(uuid),
  public.axon_analytics(uuid, timestamptz, timestamptz, text),
  public.axon_submit_feedback(text, text, text, boolean, uuid),
  public.axon_delete_account(),
  public.axon_admin(text, text, jsonb),
  public.axon_is_owner(uuid)
from public, anon, authenticated;

grant execute on function
  public.axon_record_sale(uuid, uuid, numeric, numeric, text, text, timestamptz, uuid),
  public.axon_add_expense(uuid, uuid, text, text, text, numeric, date),
  public.axon_delete_sale(uuid),
  public.axon_place_order(uuid, jsonb, text, text, text, text),
  public.axon_set_order_status(uuid, text),
  public.axon_approve_payment(uuid),
  public.axon_analytics(uuid, timestamptz, timestamptz, text),
  public.axon_submit_feedback(text, text, text, boolean, uuid),
  public.axon_delete_account(),
  public.axon_is_owner(uuid)
to authenticated;

-- Signed-out screens: the admin door (it checks the passcode itself).
grant execute on function
  public.axon_admin(text, text, jsonb)
to anon, authenticated;
