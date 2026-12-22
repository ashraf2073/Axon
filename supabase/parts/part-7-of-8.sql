-- AXON database setup, part 7 of 8. Run the parts in order, one at a time.
-- When this part says Success, open the next one. Do not skip any.


-- ---------------------------------------------------------------------
-- The free verified badge. An owner sends photos of the business and one
-- proof (a certificate, a permit, or an ID). The team decides within 30
-- days. No answer in 30 days counts as declined, and a new request is
-- refused until 30 days have passed since the last one.
-- ---------------------------------------------------------------------

create table if not exists public.axon_verifications (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.axon_stores (id) on delete cascade,
  owner_id uuid not null references public.axon_profiles (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired')),
  doc_type text not null
    check (doc_type in ('business_certificate', 'business_permit', 'national_id', 'passport', 'other_proof')),
  note text not null default '' check (char_length(note) <= 300),
  photo_paths text[] not null check (cardinality(photo_paths) between 2 and 5),
  doc_paths text[] not null check (cardinality(doc_paths) between 1 and 3),
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 500),
  emailed_submitted_at timestamptz,
  emailed_decided_at timestamptz,
  files_removed_at timestamptz
);
create index if not exists axon_verifications_store_idx
  on public.axon_verifications (store_id, submitted_at desc);
create unique index if not exists axon_verifications_one_pending
  on public.axon_verifications (store_id) where status = 'pending';

-- Closed table: nobody reads or writes it directly. Owners use the functions below, the admin uses
-- axon_admin_verify, and the email function uses the service key.
alter table public.axon_verifications enable row level security;
revoke all on public.axon_verifications from anon, authenticated;

-- Private storage for the photos and papers. Files live in folders named
-- <owner id>/<business id>/, and only that owner can add or remove them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('axon-verification', 'axon-verification', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists axon_verify_files_select on storage.objects;
create policy axon_verify_files_select on storage.objects
  for select to authenticated
  using (bucket_id = 'axon-verification'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists axon_verify_files_insert on storage.objects;
create policy axon_verify_files_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'axon-verification'
              and (storage.foldername(name))[1] = (select auth.uid())::text
              and (storage.foldername(name))[2] in
                  (select id::text from public.axon_stores where owner_id = (select auth.uid())));
drop policy if exists axon_verify_files_delete on storage.objects;
create policy axon_verify_files_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'axon-verification'
         and (storage.foldername(name))[1] = (select auth.uid())::text);

-- A request nobody answered in 30 days is declined.
create or replace function public.axon_expire_verifications() returns void
language sql security definer set search_path = public, pg_temp as $$
  update public.axon_verifications
     set status = 'expired', decided_at = submitted_at + interval '30 days'
   where status = 'pending' and submitted_at <= now() - interval '30 days'
$$;

-- Send a verification request. The server, not the app, enforces every rule.
create or replace function public.axon_request_verification(
  p_store uuid, p_doc_type text, p_note text, p_photos text[], p_docs text[]
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_store public.axon_stores;
  v_last public.axon_verifications;
  v_prefix text;
  v_files text[];
  v_row public.axon_verifications;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into v_store from public.axon_stores where id = p_store and owner_id = v_uid;
  if not found then raise exception 'That business is not yours'; end if;
  if v_store.verified then raise exception 'This business is already verified'; end if;

  perform public.axon_expire_verifications();
  select * into v_last from public.axon_verifications
   where store_id = p_store order by submitted_at desc limit 1;
  if found and v_last.submitted_at > now() - interval '30 days' then
    if v_last.status = 'pending' then
      raise exception 'Your request is still being considered. If you hear nothing, you can ask again on %.',
        to_char(v_last.submitted_at + interval '30 days', 'DD Mon YYYY');
    end if;
    raise exception 'You asked recently. You can ask again on %.',
      to_char(v_last.submitted_at + interval '30 days', 'DD Mon YYYY');
  end if;

  if p_doc_type is null
     or p_doc_type not in ('business_certificate', 'business_permit', 'national_id', 'passport', 'other_proof') then
    raise exception 'Choose which document you are sending';
  end if;
  if coalesce(cardinality(p_photos), 0) < 2 then
    raise exception 'Add at least 2 clear photos of your business';
  end if;
  if cardinality(p_photos) > 5 then raise exception 'Send at most 5 photos of your business'; end if;
  if coalesce(cardinality(p_docs), 0) < 1 then
    raise exception 'Add a photo of your business document or your ID';
  end if;
  if cardinality(p_docs) > 3 then raise exception 'Send at most 3 pages of proof'; end if;

  v_prefix := v_uid::text || '/' || p_store::text || '/';
  v_files := p_photos || p_docs;
  if exists (select 1 from unnest(v_files) as f(x) where x is null or left(x, length(v_prefix)) <> v_prefix) then
    raise exception 'Those files do not belong to this business';
  end if;
  if (select count(distinct x) from unnest(v_files) as f(x)) <> cardinality(v_files) then
    raise exception 'The same file was added twice';
  end if;
  -- the files must really be in the private bucket
  if (select count(*) from storage.objects o
       where o.bucket_id = 'axon-verification' and o.name = any(v_files)) <> cardinality(v_files) then
    raise exception 'Some of your photos did not upload. Please try again.';
  end if;

  insert into public.axon_verifications (store_id, owner_id, doc_type, note, photo_paths, doc_paths)
  values (p_store, v_uid, p_doc_type, left(coalesce(p_note, ''), 300), p_photos, p_docs)
  returning * into v_row;
  return jsonb_build_object(
    'id', v_row.id, 'status', v_row.status, 'submitted_at', v_row.submitted_at,
    'next_try_at', v_row.submitted_at + interval '30 days');
end $$;

-- Where a business stands: verified, waiting, declined, and when it may ask again.
create or replace function public.axon_my_verification(p_store uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_store public.axon_stores;
  v_last public.axon_verifications;
  v_found boolean;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  select * into v_store from public.axon_stores where id = p_store and owner_id = v_uid;
  if not found then raise exception 'That business is not yours'; end if;
  perform public.axon_expire_verifications();
  select * into v_last from public.axon_verifications
   where store_id = p_store order by submitted_at desc limit 1;
  v_found := found;
  return jsonb_build_object(
    'verified', v_store.verified,
    'verified_at', v_store.verified_at,
    'can_apply', not v_store.verified and (not v_found or v_last.submitted_at <= now() - interval '30 days'),
    'next_try_at', case when v_found then v_last.submitted_at + interval '30 days' end,
    'server_now', now(),
    'request', case when v_found then jsonb_build_object(
        'id', v_last.id,
        'status', v_last.status,
        'submitted_at', v_last.submitted_at,
        'decided_at', v_last.decided_at,
        'decision_note', v_last.decision_note,
        'submitted_email_sent', v_last.emailed_submitted_at is not null,
        'files_removed', v_last.files_removed_at is not null) end);
end $$;
