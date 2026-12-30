-- AXON database update (version 3), part 22 of 22. Only for a database that already has the earlier parts.
-- When this last part says Success, the update is done.


revoke all on function public.axon_order_stage(), public.axon_order_trail(),
  public.axon_order_push_targets(uuid, uuid) from public, anon, authenticated;
grant execute on function public.axon_order_push_targets(uuid, uuid) to service_role;
revoke all on function public.axon_order_advance(uuid, text, text), public.axon_order_payment_ref(uuid, text, numeric, text),
  public.axon_order_payment_reject(uuid, text),
  public.axon_return_request(uuid, jsonb, text), public.axon_return_decide(uuid, boolean, text),
  public.axon_return_refund(uuid, boolean) from public, anon;
grant execute on function public.axon_order_advance(uuid, text, text), public.axon_order_payment_ref(uuid, text, numeric, text),
  public.axon_order_payment_reject(uuid, text),
  public.axon_return_request(uuid, jsonb, text), public.axon_return_decide(uuid, boolean, text),
  public.axon_return_refund(uuid, boolean) to authenticated;

-- A busy shop shares one internet connection, so visits have their own, higher limit.
alter table public.axon_walkin_hits drop constraint if exists axon_walkin_hits_kind_check;
alter table public.axon_walkin_hits add constraint axon_walkin_hits_kind_check check (kind in ('enter', 'new', 'visit'));
create or replace function public.axon_walkin_hit(p_ip text, p_kind text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_limit int := case p_kind when 'new' then 15 when 'visit' then 200 else 60 end;
  v_n int;
begin
  delete from public.axon_walkin_hits where at < now() - interval '1 day';
  select count(*) into v_n from public.axon_walkin_hits
   where ip = coalesce(p_ip, '') and kind = p_kind and at > now() - interval '1 hour';
  if v_n >= v_limit then return false; end if;
  insert into public.axon_walkin_hits (ip, kind) values (coalesce(p_ip, ''), p_kind);
  return true;
end $$;
