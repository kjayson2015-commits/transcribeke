-- Online Work / transcribeke.online — Supabase schema
-- Run once in Supabase → SQL Editor. Safe to re-run: it drops and recreates functions/policies, not data tables.

-------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '',
  email text not null default '',
  phone text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.purchases (
  user_id uuid not null references auth.users(id) on delete cascade,
  product text not null check (product in ('m1','m2','full')),
  via text not null default 'tutor',
  created_at timestamptz not null default now(),
  primary key (user_id, product)
);

create table if not exists public.progress (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_key text not null check (lesson_key ~ '^m[1-6](l[0-9]{1,2}|p|q)$'),
  completed_at timestamptz not null default now(),
  primary key (user_id, lesson_key)
);

create table if not exists public.quiz_scores (
  user_id uuid not null references auth.users(id) on delete cascade,
  module_id int not null,
  score int not null,
  total int not null,
  taken_at timestamptz not null default now(),
  primary key (user_id, module_id)
);

-- Paid content: lesson HTML and practice exercises per module (readable only with access)
create table if not exists public.modules_content (
  module_id int primary key check (module_id between 1 and 6),
  lessons jsonb not null default '[]',
  practice jsonb not null default '[]'
);

-- Quiz questions: never readable directly; served without answers by get_quiz(), graded by submit_quiz()
create table if not exists public.quiz_questions (
  module_id int not null,
  idx int not null,
  q text not null,
  options jsonb not null,
  answer int not null,
  why text not null default '',
  primary key (module_id, idx)
);

create table if not exists public.resources (
  id bigint generated always as identity primary key,
  module_id int not null check (module_id between 1 and 6),
  kind text not null check (kind in ('video','pdf','doc','audio')),
  title text not null check (char_length(title) between 1 and 160),
  file_path text,
  orig_name text,
  url text check (url is null or (url ~* '^https://' and char_length(url) <= 500)),
  size_bytes bigint,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  check (file_path is not null or url is not null)
);

create table if not exists public.payments (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  product text not null check (product in ('m1','m2','full')),
  method text not null default 'manual',
  phone text,
  amount int,
  status text not null default 'pending' check (status in ('pending','paid','rejected')),
  mpesa_receipt text unique check (mpesa_receipt ~ '^[A-Z0-9]{10}$'),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.certificates (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code text not null unique,
  issued_at timestamptz not null default now()
);

-- Settings the tutor edits in the Tutor panel → Settings
create table if not exists public.public_settings (   -- shown to everyone (footer, pay page)
  key text primary key,
  value text not null default ''
);
create table if not exists public.private_settings (  -- only for students who unlocked something
  key text primary key,
  value text not null default ''
);
insert into public.public_settings (key, value) values
  ('support_whatsapp',''), ('support_email',''),
  ('pay_method','Paybill'), ('pay_number',''), ('pay_account','ONLINEWORK'), ('pay_name','')
on conflict (key) do nothing;
insert into public.private_settings (key, value) values ('whatsapp_group','') on conflict (key) do nothing;

-------------------------------------------------------------------------------
-- Helper functions
-------------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from admins where user_id = auth.uid());
$$;

create or replace function public.product_price(p text) returns int
language sql immutable as $$
  select case p when 'm1' then 300 when 'm2' then 300 when 'full' then 1800 end;
$$;

create or replace function public.has_access(m int) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    is_admin() or exists (
      select 1 from purchases
      where user_id = auth.uid() and (product = 'full' or product = 'm' || m::text)
    ));
$$;

create or replace function public.has_any() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (is_admin() or exists (select 1 from purchases where user_id = auth.uid()));
$$;

-- New sign-up → profile row
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name, email, phone)
  values (new.id,
          left(coalesce(new.raw_user_meta_data->>'name', ''), 120),
          lower(coalesce(new.email, '')),
          left(coalesce(new.raw_user_meta_data->>'phone', ''), 20))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Student-submitted payment codes: the server sets price, status and phone, never the browser
create or replace function public.payments_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then
    new.user_id := auth.uid();
    new.status := 'pending';
    new.method := 'manual';
    new.note := null;
    if (select count(*) from payments where user_id = auth.uid() and status = 'pending') >= 5 then
      raise exception 'Too many codes waiting. Contact the tutor.';
    end if;
  end if;
  new.mpesa_receipt := upper(regexp_replace(coalesce(new.mpesa_receipt, ''), '\s', '', 'g'));
  new.amount := product_price(new.product);
  new.phone := (select phone from profiles where id = new.user_id);
  new.created_at := now(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists payments_bi on public.payments;
create trigger payments_bi before insert on public.payments
  for each row execute function public.payments_before_insert();

-------------------------------------------------------------------------------
-- RPCs
-------------------------------------------------------------------------------
create or replace function public.ping() returns timestamptz
language sql stable as $$ select now(); $$;

-- First account to call this becomes the tutor. Does nothing once a tutor exists.
create or replace function public.claim_admin() returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  if exists (select 1 from admins) then return is_admin(); end if;
  insert into admins (user_id) values (auth.uid());
  return true;
end $$;

create or replace function public.admin_exists() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins);
$$;

-- Counts shown on locked module cards (no content)
create or replace function public.resource_counts() returns table (module_id int, kind text, n bigint)
language sql stable security definer set search_path = public as $$
  select module_id, kind, count(*) from resources group by module_id, kind;
$$;

create or replace function public.get_quiz(m int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_access(m) then raise exception 'locked'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('q', q, 'o', options) order by idx)
                   from quiz_questions where module_id = m), '[]'::jsonb);
end $$;

create or replace function public.submit_quiz(m int, answers int[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record; sc int := 0; tot int := 0; res jsonb := '[]'::jsonb; a int;
begin
  if not has_access(m) then raise exception 'locked'; end if;
  for r in select * from quiz_questions where module_id = m order by idx loop
    tot := tot + 1;
    a := coalesce(answers[tot], -1);
    if a = r.answer then sc := sc + 1; end if;
    res := res || jsonb_build_object('given', a, 'answer', r.answer, 'why', r.why);
  end loop;
  insert into quiz_scores (user_id, module_id, score, total, taken_at)
  values (auth.uid(), m, sc, tot, now())
  on conflict (user_id, module_id) do update
    set score = excluded.score, total = excluded.total, taken_at = excluded.taken_at
    where quiz_scores.score < excluded.score;
  insert into progress (user_id, lesson_key) values (auth.uid(), 'm' || m || 'q')
  on conflict do nothing;
  return jsonb_build_object('score', sc, 'total', tot, 'results', res);
end $$;

create or replace function public.course_complete(uid uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare mc record; i int;
begin
  for mc in select * from modules_content order by module_id loop
    for i in 1 .. jsonb_array_length(mc.lessons) loop
      if not exists (select 1 from progress where user_id = uid and lesson_key = 'm' || mc.module_id || 'l' || i) then return false; end if;
    end loop;
    if jsonb_array_length(mc.practice) > 0 and not exists (select 1 from progress where user_id = uid and lesson_key = 'm' || mc.module_id || 'p') then return false; end if;
    if not exists (select 1 from quiz_scores where user_id = uid and module_id = mc.module_id and total > 0 and score * 100 >= total * 70) then return false; end if;
  end loop;
  return exists (select 1 from modules_content);
end $$;

create or replace function public.get_certificate() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c record; newcode text;
begin
  if auth.uid() is null then raise exception 'login'; end if;
  if not (is_admin() or exists (select 1 from purchases where user_id = auth.uid() and product = 'full')) or not course_complete(auth.uid()) then
    return null;
  end if;
  select * into c from certificates where user_id = auth.uid();
  if not found then
    loop
      newcode := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10));
      exit when not exists (select 1 from certificates where code = newcode);
    end loop;
    insert into certificates (user_id, code) values (auth.uid(), newcode);
    select * into c from certificates where user_id = auth.uid();
  end if;
  return jsonb_build_object('code', c.code, 'issued_at', c.issued_at, 'name', (select name from profiles where id = auth.uid()));
end $$;

-- Public: anyone can check a certificate code
create or replace function public.verify_certificate(cert_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', c.code, 'issued_at', c.issued_at, 'name', p.name)
  from certificates c join profiles p on p.id = c.user_id
  where c.code = upper(cert_code);
$$;

create or replace function public.decide_payment(pid bigint, approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if not is_admin() then raise exception 'not allowed'; end if;
  select * into p from payments where id = pid and status = 'pending';
  if not found then return; end if;
  update payments set status = case when approve then 'paid' else 'rejected' end,
                      note = 'By tutor', updated_at = now() where id = pid;
  if approve then
    insert into purchases (user_id, product, via) values (p.user_id, p.product, 'manual') on conflict do nothing;
  end if;
end $$;

create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'students', (select count(*) from profiles),
    'full', (select count(*) from purchases where product = 'full'),
    'm1', (select count(*) from purchases where product = 'm1'),
    'm2', (select count(*) from purchases where product = 'm2'),
    'revenue', (select coalesce(sum(amount), 0) from payments where status = 'paid'));
end $$;

-------------------------------------------------------------------------------
-- Row level security
-------------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.admins enable row level security;
alter table public.purchases enable row level security;
alter table public.progress enable row level security;
alter table public.quiz_scores enable row level security;
alter table public.modules_content enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.resources enable row level security;
alter table public.payments enable row level security;
alter table public.certificates enable row level security;
alter table public.public_settings enable row level security;
alter table public.private_settings enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy profiles_read on public.profiles for select using (id = auth.uid() or is_admin());
create policy profiles_update on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy purchases_read on public.purchases for select using (user_id = auth.uid() or is_admin());
create policy purchases_admin_ins on public.purchases for insert with check (is_admin());
create policy purchases_admin_del on public.purchases for delete using (is_admin());

create policy progress_read on public.progress for select using (user_id = auth.uid() or is_admin());
create policy progress_ins on public.progress for insert with check (user_id = auth.uid());

create policy scores_read on public.quiz_scores for select using (user_id = auth.uid() or is_admin());

create policy content_read on public.modules_content for select using (has_access(module_id));
create policy content_admin on public.modules_content for all using (is_admin()) with check (is_admin());

create policy resources_read on public.resources for select using (has_access(module_id));
create policy resources_admin on public.resources for all using (is_admin()) with check (is_admin());

create policy payments_read on public.payments for select using (user_id = auth.uid() or is_admin());
create policy payments_ins on public.payments for insert with check (auth.uid() is not null);
create policy payments_admin_upd on public.payments for update using (is_admin()) with check (is_admin());

create policy certs_read on public.certificates for select using (user_id = auth.uid() or is_admin());

create policy pubset_read on public.public_settings for select using (true);
create policy pubset_admin on public.public_settings for update using (is_admin()) with check (is_admin());
create policy privset_read on public.private_settings for select using (has_any());
create policy privset_admin on public.private_settings for update using (is_admin()) with check (is_admin());

-- admins and quiz_questions: no policies → no direct access (RPCs only)

-------------------------------------------------------------------------------
-- Storage: private bucket "materials", files stored as m<module>/<random>.<ext>
-------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('materials', 'materials', false, 52428800)
on conflict (id) do update set public = false;

drop policy if exists materials_read on storage.objects;
drop policy if exists materials_admin_ins on storage.objects;
drop policy if exists materials_admin_upd on storage.objects;
drop policy if exists materials_admin_del on storage.objects;
create policy materials_read on storage.objects for select
  using (bucket_id = 'materials' and has_access(nullif(substring(name from '^m([1-6])/'), '')::int));
create policy materials_admin_ins on storage.objects for insert with check (bucket_id = 'materials' and is_admin());
create policy materials_admin_upd on storage.objects for update using (bucket_id = 'materials' and is_admin());
create policy materials_admin_del on storage.objects for delete using (bucket_id = 'materials' and is_admin());

-------------------------------------------------------------------------------
-- API grants (RLS above decides what each user can actually see or change)
-------------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
grant execute on all functions in schema public to anon, authenticated;
