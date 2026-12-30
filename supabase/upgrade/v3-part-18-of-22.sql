-- AXON database update (version 3), part 18 of 22. Only for a database that already has the earlier parts.
-- When this part says Success, open the next one. Do not skip any.


-- For visitors who walked away without logging out. Run by the email helper every hour.
create or replace function public.axon_visit_sweep() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v record;
  v_n int := 0;
begin
  -- shoppers who left without paying: their items go back on the shelf
  with gone as (
    update public.axon_orders set status = 'cancelled'
     where in_shop and status = 'placed' and payment_status = 'awaiting' and pay_ref = ''
       and created_at < now() - interval '24 hours'
    returning id)
  update public.axon_products p set stock = p.stock + x.qty
    from (select i.product_id, sum(i.qty) as qty from public.axon_order_items i join gone g on g.id = i.order_id
           where i.product_id is not null group by i.product_id) x
   where p.id = x.product_id and p.track_stock;
  for v in select user_id from public.axon_visits where created_at < now() - interval '12 hours' limit 500 loop
    if public.axon_visit_erase(v.user_id) then v_n := v_n + 1; end if;
  end loop;
  update public.axon_receipt_mail m set email = ''
   where m.email <> '' and (m.created_at < now() - interval '24 hours'
      or exists (select 1 from public.axon_orders o where o.id = m.order_id and o.status = 'cancelled'));
  return v_n;
end $$;

-- ---------------------------------------------------------------------
-- The receipt is emailed once the shop confirms the money. A claim is
-- taken before sending, so two askers never send two emails.
-- ---------------------------------------------------------------------
create or replace function public.axon_receipt_mail_claim(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o public.axon_orders;
  r public.axon_receipts;
  m public.axon_receipt_mail;
  p public.axon_profiles;
  v_email text;
begin
  select * into o from public.axon_orders where id = p_order for update;
  if not found or o.status = 'cancelled' or o.payment_status <> 'approved' then
    return jsonb_build_object('state', 'not_paid');
  end if;
  insert into public.axon_receipt_mail (order_id) values (o.id) on conflict (order_id) do nothing;
  select * into m from public.axon_receipt_mail where order_id = o.id for update;
  if m.sent_at is not null then return jsonb_build_object('state', 'sent'); end if;
  if m.claimed_at > now() - interval '2 minutes' then return jsonb_build_object('state', 'busy'); end if;
  select * into p from public.axon_profiles where id = o.customer_id;
  v_email := case when m.email <> '' then m.email when p.id is not null and not p.walkin then p.email else '' end;
  if coalesce(v_email, '') = '' or coalesce(o.payment_approved_at, o.created_at) < now() - interval '3 days' then
    return jsonb_build_object('state', 'no_email');
  end if;
  update public.axon_receipt_mail set claimed_at = now() where order_id = o.id;
  select * into r from public.axon_receipts where order_id = o.id;
  return jsonb_build_object('state', 'send', 'email', v_email, 'name', o.customer_name,
    'receipt', public.axon_receipt_json(r));
end $$;

create or replace function public.axon_receipt_mail_done(p_order uuid, p_sent boolean) returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.axon_receipt_mail
     set sent_at = case when p_sent then now() end, claimed_at = null,
         email = case when p_sent then '' else email end
   where order_id = p_order
$$;

-- Paid orders whose receipt has not gone out yet, for the hourly run.
create or replace function public.axon_receipt_mail_due(p_limit int default 20) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select o.id
    from public.axon_orders o
    left join public.axon_receipt_mail m on m.order_id = o.id
    left join public.axon_profiles p on p.id = o.customer_id
   where o.payment_status = 'approved' and o.status <> 'cancelled'
     and o.payment_approved_at > now() - interval '3 days'
     and m.sent_at is null
     and (coalesce(m.email, '') <> '' or (p.id is not null and not p.walkin and p.email <> ''))
   order by o.payment_approved_at
   limit least(greatest(coalesce(p_limit, 20), 1), 100)
$$;

revoke all on function
  public.axon_chat_no_walkins(), public.axon_visit_open(uuid, text), public.axon_receipt_mail_for_order(),
  public.axon_visit_erase(uuid), public.axon_visit_leave(), public.axon_visit_sweep(),
  public.axon_receipt_mail_claim(uuid), public.axon_receipt_mail_done(uuid, boolean), public.axon_receipt_mail_due(int)
  from public, anon, authenticated;
grant execute on function public.axon_visit_leave() to authenticated;
grant execute on function public.axon_visit_open(uuid, text), public.axon_visit_sweep(),
  public.axon_receipt_mail_claim(uuid), public.axon_receipt_mail_done(uuid, boolean), public.axon_receipt_mail_due(int)
  to service_role;
