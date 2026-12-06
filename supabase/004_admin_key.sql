-- 004: Admin key for the "Add to Space" email links.
-- Run in Supabase -> SQL Editor after 003. Safe to re-run.
-- The tutor sets the key in Tutor panel -> Settings. Only a bcrypt hash is stored, never the key itself.
-- Each email link allows 5 wrong keys, then it locks (the payment can still be confirmed in the Tutor panel).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.admin_secret (
  id int primary key default 1 check (id = 1),
  key_hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.admin_secret enable row level security;
revoke all on public.admin_secret from anon, authenticated;

alter table public.payment_tokens add column if not exists fails int not null default 0;

create or replace function public.set_admin_key(new_key text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not is_admin() then raise exception 'not allowed'; end if;
  if char_length(coalesce(new_key, '')) < 8 then raise exception 'Use at least 8 characters.'; end if;
  insert into admin_secret (id, key_hash, updated_at) values (1, crypt(new_key, gen_salt('bf', 10)), now())
  on conflict (id) do update set key_hash = excluded.key_hash, updated_at = now();
  update payment_tokens set fails = 0 where fails > 0;
end $$;

create or replace function public.admin_key_status() returns timestamptz
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not allowed'; end if;
  return (select updated_at from admin_secret where id = 1);
end $$;

-- Checks link + key. Returns null when fine, otherwise an error code. Counts wrong keys per link.
create or replace function public.check_link_key(pid bigint, tok text, akey text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare t record; h text;
begin
  select * into t from payment_tokens where payment_id = pid and length(coalesce(tok, '')) >= 32 and token = tok;
  if not found then return 'badlink'; end if;
  if t.fails >= 5 then return 'locked'; end if;
  select key_hash into h from admin_secret where id = 1;
  if h is null then return 'nokey'; end if;
  if crypt(coalesce(akey, ''), h) <> h then
    update payment_tokens set fails = fails + 1 where payment_id = pid;
    return case when t.fails + 1 >= 5 then 'locked' else 'badkey:' || (4 - t.fails) end;
  end if;
  return null;
end $$;

drop function if exists public.payment_by_token(bigint, text);
drop function if exists public.decide_by_token(bigint, text, boolean);

create or replace function public.payment_by_token(pid bigint, tok text, akey text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare err text;
begin
  err := check_link_key(pid, tok, akey);
  if err is not null then return jsonb_build_object('error', err); end if;
  return (select jsonb_build_object('id', p.id, 'product', p.product, 'amount', p.amount, 'code', p.mpesa_receipt,
    'status', p.status, 'created_at', p.created_at, 'phone', p.phone, 'name', pf.name, 'email', pf.email)
    from payments p left join profiles pf on pf.id = p.user_id where p.id = pid);
end $$;

create or replace function public.decide_by_token(pid bigint, tok text, akey text, approve boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare err text; p record;
begin
  err := check_link_key(pid, tok, akey);
  if err is not null then return jsonb_build_object('error', err); end if;
  select * into p from payments where id = pid;
  if p.status <> 'pending' then return jsonb_build_object('status', p.status); end if;
  update payments set status = case when approve then 'paid' else 'rejected' end,
                      note = 'By tutor (email link)', updated_at = now() where id = pid;
  if approve then
    insert into purchases (user_id, product, via) values (p.user_id, p.product, 'manual') on conflict do nothing;
  end if;
  return jsonb_build_object('status', case when approve then 'paid' else 'rejected' end);
end $$;

-- Email footer now mentions the admin key
create or replace function public.payments_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tok text; k text; s_to text; s_from text; site text; link text;
  pf record; who text; ph text; subj text; msg_html text;
begin
  if new.status <> 'pending' then return new; end if;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into payment_tokens (payment_id, token) values (new.id, tok) on conflict (payment_id) do nothing;

  begin
    select decrypted_secret into k from vault.decrypted_secrets where name = 'resend_api_key' limit 1;
    if coalesce(k, '') = '' then return new; end if;
    select value into s_to from alert_settings where key = 'alert_to';
    select value into s_from from alert_settings where key = 'alert_from';
    select value into site from alert_settings where key = 'site_url';
    select name, email into pf from profiles where id = new.user_id;
    who := coalesce(nullif(pf.email, ''), 'A student');
    ph := coalesce(new.phone, '');
    if ph like '254%' then ph := '0' || substr(ph, 4); end if;
    link := site || '/approve.html?id=' || new.id || '&t=' || tok;
    subj := who || ' subscribes to ' || product_label(new.product) || ' (KSh ' || new.amount || ')';
    msg_html := '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#2B2927;max-width:520px">'
      || '<p style="font-size:18px;margin:0 0 12px"><strong>' || html_esc(who) || '</strong> subscribes to <strong>' || html_esc(product_label(new.product)) || '</strong>.</p>'
      || '<table style="border-collapse:collapse;margin:0 0 16px">'
      || '<tr><td style="padding:4px 16px 4px 0;color:#6b6560">Name</td><td>' || html_esc(coalesce(nullif(pf.name, ''), '-')) || '</td></tr>'
      || '<tr><td style="padding:4px 16px 4px 0;color:#6b6560">Email</td><td>' || html_esc(coalesce(pf.email, '-')) || '</td></tr>'
      || '<tr><td style="padding:4px 16px 4px 0;color:#6b6560">Phone</td><td>' || html_esc(coalesce(nullif(ph, ''), '-')) || '</td></tr>'
      || '<tr><td style="padding:4px 16px 4px 0;color:#6b6560">Amount</td><td>KSh ' || new.amount || '</td></tr>'
      || '<tr><td style="padding:4px 16px 4px 0;color:#6b6560">M-Pesa code</td><td style="font-family:monospace;font-size:16px"><strong>' || html_esc(new.mpesa_receipt) || '</strong></td></tr>'
      || '</table>'
      || '<p>Check this code in your M-Pesa messages first, then confirm.</p>'
      || '<p style="margin:20px 0"><a href="' || html_esc(link) || '" style="background:#E07A5F;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold;display:inline-block">Add to Space</a></p>'
      || '<p style="font-size:13px;color:#6b6560">The button opens a page that asks for your admin key before you can confirm or reject.</p></div>';
    perform net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object('from', s_from, 'to', jsonb_build_array(s_to), 'subject', subj, 'html', msg_html),
      headers := jsonb_build_object('Authorization', 'Bearer ' || k, 'Content-Type', 'application/json')
    );
  exception when others then
    raise warning 'payment alert email failed: %', sqlerrm;
  end;
  return new;
end $$;

revoke execute on function public.check_link_key(bigint, text, text) from anon, authenticated, public;
revoke execute on function public.payments_after_insert() from anon, authenticated, public;
grant execute on function public.payment_by_token(bigint, text, text) to anon, authenticated;
grant execute on function public.decide_by_token(bigint, text, text, boolean) to anon, authenticated;
grant execute on function public.set_admin_key(text) to authenticated;
grant execute on function public.admin_key_status() to authenticated;
