-- AXON database update (version 7), part 5 of 10. Only if version 6 is already in.
-- When this part says Success, open the next one.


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

-- ---------------------------------------------------------------------
-- A report about a chat ends with one of four answers: restrict, suspend,
-- ban, or drop the charges. The person who reported is told either way.
-- ---------------------------------------------------------------------
alter table public.axon_chat_reports add column if not exists outcome text;
alter table public.axon_chat_reports add column if not exists reply text not null default '';
alter table public.axon_chat_reports add column if not exists emailed_at timestamptz;

create or replace function public.axon_admin_report(p_code text, p_args jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_gate jsonb;
  v_res jsonb;
  v_id uuid;
  v_outcome text := p_args ->> 'outcome';
  v_reply text := left(trim(coalesce(p_args ->> 'reply', '')), 500);
  v_rep public.axon_chat_reports;
  v_reported uuid;
  v_status text;
begin
  v_gate := public.axon_admin(p_code, 'login', '{}'::jsonb);
  if not coalesce((v_gate ->> 'ok')::boolean, false) then return v_gate; end if;
  begin
    v_id := (p_args ->> 'id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end;
  if v_outcome is null or v_outcome not in ('restrict', 'suspend', 'ban', 'drop') then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;
  if char_length(v_reply) < 5 then return jsonb_build_object('ok', false, 'error', 'reply_needed'); end if;
  select * into v_rep from public.axon_chat_reports where id = v_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if v_rep.status not in ('open', 'authorized') then return jsonb_build_object('ok', false, 'error', 'already_decided'); end if;

  if v_outcome <> 'drop' then
    -- the action is against the other side of the chat from the person who reported it
    select case when v_rep.reporter_role = 'customer' then s.owner_id else c.customer_id end into v_reported
      from public.axon_conversations c join public.axon_stores s on s.id = c.store_id
     where c.id = v_rep.conversation_id;
    v_res := public.axon_admin_moderate(p_code, 'sanction', jsonb_build_object(
      'user_id', v_reported, 'kind', v_outcome, 'days', p_args ->> 'days', 'reason', p_args ->> 'reason'));
    if not coalesce((v_res ->> 'ok')::boolean, false) then return v_res; end if;
  end if;

  v_status := case when v_outcome = 'drop' then 'dismissed' else 'closed' end;
  update public.axon_chat_reports
     set status = v_status, outcome = v_outcome, reply = v_reply,
         decided_at = coalesce(decided_at, now()), closed_at = now()
   where id = v_id;
  insert into public.axon_chat_audit (report_id, action, detail)
  values (v_id, v_status, case when v_outcome = 'drop' then 'charges dropped' else 'action taken: ' || v_outcome end);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'id', v_id, 'status', v_status, 'outcome', v_outcome, 'sanction_id', v_res -> 'data' ->> 'id'));
end $$;
revoke all on function public.axon_admin_report(text, jsonb) from public;
grant execute on function public.axon_admin_report(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Visits: someone shopping inside a shop gives a full name, a phone
-- number and an email. When they leave, the account and the email are
-- erased. The shop keeps its copy of a paid receipt, with name and number.
-- ---------------------------------------------------------------------
create table if not exists public.axon_visits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (char_length(email) between 5 and 254),
  created_at timestamptz not null default now()
);
alter table public.axon_visits enable row level security;
revoke all on public.axon_visits from public, anon, authenticated;

-- Where the receipt of an order still has to go. The address is kept here only for a visitor,
-- only until the receipt is sent, and never longer than a day. Neither side of the app can read it.
create table if not exists public.axon_receipt_mail (
  order_id uuid primary key references public.axon_orders (id) on delete cascade,
  email text not null default '',
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.axon_receipt_mail enable row level security;
revoke all on public.axon_receipt_mail from public, anon, authenticated;

create or replace function public.axon_visit_open(p_user uuid, p_email text) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.axon_visits (user_id, email) values (p_user, lower(trim(p_email)))
$$;

create or replace function public.axon_receipt_mail_for_order() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.axon_receipt_mail (order_id, email)
  select new.id, v.email from public.axon_visits v where v.user_id = new.customer_id
  on conflict (order_id) do nothing;
  return new;
end $$;
drop trigger if exists axon_orders_receipt_mail on public.axon_orders;
create trigger axon_orders_receipt_mail after insert on public.axon_orders
  for each row execute function public.axon_receipt_mail_for_order();

-- A visitor's review stays with the business, no longer tied to anyone, when the visitor is erased.
-- (Someone who deletes a real account still takes their reviews with them.)
alter table public.axon_reviews alter column customer_id drop not null;

create or replace function public.axon_store_rating_refresh(p_store uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.axon_stores s
     set rating_avg = coalesce((select round(avg(l.rating)::numeric, 2) from (
                                  select distinct on (coalesce(r.customer_id, r.id)) r.rating, r.hidden_at
                                    from public.axon_reviews r where r.store_id = p_store
                                   order by coalesce(r.customer_id, r.id), r.updated_at desc) l where l.hidden_at is null), 0),
         rating_count = (select count(*) from (
                           select distinct on (coalesce(r.customer_id, r.id)) r.hidden_at
                             from public.axon_reviews r where r.store_id = p_store
                            order by coalesce(r.customer_id, r.id), r.updated_at desc) l where l.hidden_at is null)
   where s.id = p_store;
end $$;
