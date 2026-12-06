-- 002: Members' space (real-time chat + files for paid students), payment settings, certificate removed.
-- Run in Supabase → SQL Editor after schema.sql. Safe to re-run.

create table if not exists public.space_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_name text not null default '',
  from_tutor boolean not null default false,
  announcement boolean not null default false,
  body text check (body is null or char_length(body) <= 4000),
  file_path text,
  file_name text,
  file_size bigint,
  file_type text,
  created_at timestamptz not null default now(),
  check (coalesce(body, '') <> '' or file_path is not null)
);
create index if not exists space_messages_created on public.space_messages (created_at desc);

-- The server fills in who wrote it; only the tutor can post announcements.
create or replace function public.space_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  new.from_tutor := is_admin();
  if not new.from_tutor then new.announcement := false; end if;
  new.author_name := coalesce(nullif((select name from profiles where id = auth.uid()), ''), 'Student');
  new.created_at := now();
  return new;
end $$;
drop trigger if exists space_bi on public.space_messages;
create trigger space_bi before insert on public.space_messages
  for each row execute function public.space_before_insert();

alter table public.space_messages enable row level security;
drop policy if exists space_read on public.space_messages;
drop policy if exists space_ins on public.space_messages;
drop policy if exists space_del on public.space_messages;
create policy space_read on public.space_messages for select using (has_any());
create policy space_ins on public.space_messages for insert with check (has_any() and user_id = auth.uid());
create policy space_del on public.space_messages for delete using (user_id = auth.uid() or is_admin());
grant select, insert, delete on public.space_messages to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Live updates
do $$ begin
  alter publication supabase_realtime add table public.space_messages;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- Private file bucket for the space: files stored as <user id>/<random>.<ext>, 25 MB max
insert into storage.buckets (id, name, public, file_size_limit)
values ('space', 'space', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = 26214400;
drop policy if exists space_files_read on storage.objects;
drop policy if exists space_files_ins on storage.objects;
drop policy if exists space_files_del on storage.objects;
create policy space_files_read on storage.objects for select
  using (bucket_id = 'space' and has_any());
create policy space_files_ins on storage.objects for insert
  with check (bucket_id = 'space' and has_any() and split_part(name, '/', 1) = auth.uid()::text);
create policy space_files_del on storage.objects for delete
  using (bucket_id = 'space' and (split_part(name, '/', 1) = auth.uid()::text or is_admin()));

-- Certificate removed from the course
drop function if exists public.get_certificate();
drop function if exists public.verify_certificate(text);

-- Payments by M-Pesa Send Money; WhatsApp contact
update public.public_settings set value = 'Send Money' where key = 'pay_method';
update public.public_settings set value = '0111378630' where key = 'pay_number';
update public.public_settings set value = '254112070612' where key = 'support_whatsapp';
