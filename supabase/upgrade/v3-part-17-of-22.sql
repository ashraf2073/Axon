-- AXON database update (version 3), part 17 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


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

create or replace function public.axon_store_reviews(p_store uuid, p_limit int default 30, p_before timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 100);
  s public.axon_stores;
  v_list jsonb;
  v_stars jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into s from public.axon_stores where id = p_store;
  if not found or not (s.owner_id = auth.uid() or public.axon_owner_visible(s.owner_id)) then
    raise exception 'Store not found';
  end if;
  select coalesce(jsonb_object_agg(g.n::text, coalesce(c.k, 0)), '{}'::jsonb) into v_stars
    from generate_series(1, 5) g(n)
    left join (select l.rating, count(*) as k from (
                 select distinct on (coalesce(r.customer_id, r.id)) r.rating, r.hidden_at from public.axon_reviews r
                  where r.store_id = p_store order by coalesce(r.customer_id, r.id), r.updated_at desc) l
                where l.hidden_at is null
                group by l.rating) c on c.rating = g.n;
  select coalesce(jsonb_agg(t.j order by t.at desc), '[]'::jsonb) into v_list
  from (
    select r.created_at as at,
           jsonb_build_object('id', r.id, 'rating', r.rating, 'comment', r.comment, 'created_at', r.created_at,
                              'name', coalesce(nullif(split_part(trim(p.full_name), ' ', 1), ''), 'A customer')) as j
      from (select distinct on (coalesce(x.customer_id, x.id)) x.* from public.axon_reviews x
             where x.store_id = p_store order by coalesce(x.customer_id, x.id), x.updated_at desc) r
      left join public.axon_profiles p on p.id = r.customer_id
     where r.hidden_at is null and r.created_at < coalesce(p_before, 'infinity'::timestamptz)
     order by r.created_at desc limit v_limit
  ) t;
  return jsonb_build_object('rating_avg', s.rating_avg, 'rating_count', s.rating_count, 'stars', v_stars, 'reviews', v_list);
end $$;

-- Erases one visitor: the account, the name and the email. Only ever a visitor's account.
create or replace function public.axon_visit_erase(p_user uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.axon_visits where user_id = p_user) then return false; end if;
  update public.axon_orders
     set delivery_address = '', notes = '', customer_code = '',
         customer_name = case when payment_status = 'approved' or pay_ref <> '' then customer_name else 'Walk-in customer' end,
         customer_phone = case when payment_status = 'approved' or pay_ref <> '' then customer_phone else '' end
   where customer_id = p_user;
  update public.axon_reviews set customer_id = null where customer_id = p_user;
  update public.axon_feedback set contact_name = '', contact_email = '', user_id = null where user_id = p_user;
  delete from auth.users where id = p_user;
  return true;
end $$;

-- "Log out" for a visitor.
create or replace function public.axon_visit_leave() returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return false; end if;
  return public.axon_visit_erase(auth.uid());
end $$;
