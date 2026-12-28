-- AXON database update (version 3), part 15 of 15. Only for a database that already has the earlier parts.
-- When this last part says Success, the update is done.

grant execute on function public.axon_my_export() to authenticated;

-- ---------------------------------------------------------------------
-- A restricted account is locked like a suspended or banned one: the app
-- shows it only the notice, its data and the request for a review.
-- ---------------------------------------------------------------------
create or replace function public.axon_guard_write() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_standing text;
begin
  if auth.uid() is not null and not (tg_op = 'DELETE' and pg_trigger_depth() > 1) then
    v_standing := public.axon_standing(auth.uid());
    if v_standing <> 'good' then
      raise exception '%', case v_standing
        when 'restricted' then 'Your account is restricted. You can only download your data and ask for a review.'
        when 'suspended' then 'Your account is suspended. You can ask for a review.'
        else 'Your account is banned. You can ask for a review.' end;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
