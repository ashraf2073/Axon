-- AXON database setup, part 6 of 6. Run the parts in order, one at a time.
-- When this last part says Success, the database is ready.


-- ---------------------------------------------------------------------
-- Live updates: stores see new orders at once, customers see status changes
-- ---------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public'
                        and tablename = 'axon_orders') then
    alter publication supabase_realtime add table public.axon_orders;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Picture storage. Pictures live in folders named after the store id, so
-- only the store owner can add, replace or remove them. Anyone can view.
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('axon-images', 'axon-images', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists axon_images_select on storage.objects;
create policy axon_images_select on storage.objects
  for select to authenticated
  using (bucket_id = 'axon-images'
         and (storage.foldername(name))[1] in
             (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_images_insert on storage.objects;
create policy axon_images_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'axon-images'
              and (storage.foldername(name))[1] in
                  (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_images_update on storage.objects;
create policy axon_images_update on storage.objects
  for update to authenticated
  using (bucket_id = 'axon-images'
         and (storage.foldername(name))[1] in
             (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_images_delete on storage.objects;
create policy axon_images_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'axon-images'
         and (storage.foldername(name))[1] in
             (select id::text from public.axon_stores where owner_id = (select auth.uid())));

-- ---------------------------------------------------------------------
-- Admin passcode. It is stored only as a bcrypt hash and is never sent to
-- phones. Running this file again keeps a passcode you changed inside the app.
-- ---------------------------------------------------------------------

insert into public.axon_admin (id, code_hash)
values (true, extensions.crypt('ALM$@cell15', extensions.gen_salt('bf', 10)))
on conflict (id) do nothing;

-- A project that still has the original sample passcode is moved to the one above, so nothing has
-- to be edited by hand. A passcode that was changed inside the app is left alone.
update public.axon_admin
   set code_hash = extensions.crypt('ALM$@cell15', extensions.gen_salt('bf', 10))
 where id and code_hash = extensions.crypt('axon2026', code_hash);
