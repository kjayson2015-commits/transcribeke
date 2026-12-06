-- 003: Email the tutor when a student submits an M-Pesa code, with an "Add to Space" link.
-- Run in Supabase → SQL Editor after 002. Safe to re-run.
--
-- How it works
--   1. A student submits a code on /pay.html → a row is added to payments.
--   2. The trigger below makes a secret one-off link for that payment and emails the tutor
--      (via Resend) the student's name, email and phone from their account, what they paid for and the code.
--   3. The tutor opens the link (/approve.html), checks the code in M-Pesa and presses "Add to Space":
--      the payment is marked paid, the module unlocks and the student gets the members' space.
--
-- The Resend API key is kept in Supabase Vault under the name resend_api_key (added by the tutor,
-- never stored in this repo). Without it, no email is sent and codes still show in the Tutor panel.

create extension if not exists pg_net;

-- Secret approve-link tokens. No policies: browsers can never read this table.
create table if not exists public.payment_tokens (
  payment_id bigint primary key references public.payments(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table public.payment_tokens enable row level security;
revoke all on public.payment_tokens from anon, authenticated;

-- Where alerts go. No policies: only the database itself reads this.
create table if not exists public.alert_settings (
  key text primary key,
  value text not null default ''
);
alter table public.alert_settings enable row level security;
revoke all on public.alert_settings from anon, authenticated;
insert into public.alert_settings (key, value) values
  ('alert_to', 'kjayson2015@gmail.com'),
  ('alert_from', 'Online Work <onboarding@resend.dev>'),
  ('site_url', 'https://transcribeke.online')
on conflict (key) do nothing;

create or replace function public.html_esc(t text) returns text
language sql immutable as $$
  select replace(replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;');
$$;

create or replace function public.product_label(p text) returns text
language sql immutable as $$
  select case p when 'full' then 'the Full Course' when 'm1' then 'Module 1' when 'm2' then 'Module 2' else p end;
$$;

-- After a code is submitted: make the link and send the email. Never blocks the student's submission.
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
      || '<p style="font-size:13px;color:#6b6560">The button opens a page where you confirm or reject. Don''t forward this email: anyone with the link can approve this payment.</p></div>';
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
drop trigger if exists payments_ai on public.payments;
create trigger payments_ai after insert on public.payments
  for each row execute function public.payments_after_insert();

-- Used by /approve.html: the secret link is the permission, no login needed.
create or replace function public.payment_by_token(pid bigint, tok text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'product', p.product, 'amount', p.amount, 'code', p.mpesa_receipt,
    'status', p.status, 'created_at', p.created_at, 'phone', p.phone, 'name', pf.name, 'email', pf.email)
  from payments p
  join payment_tokens t on t.payment_id = p.id
  left join profiles pf on pf.id = p.user_id
  where p.id = pid and length(coalesce(tok, '')) >= 32 and t.token = tok;
$$;

create or replace function public.decide_by_token(pid bigint, tok text, approve boolean) returns text
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  select pm.* into p from payments pm join payment_tokens t on t.payment_id = pm.id
  where pm.id = pid and length(coalesce(tok, '')) >= 32 and t.token = tok;
  if not found then raise exception 'This link is not valid.'; end if;
  if p.status <> 'pending' then return p.status; end if;
  update payments set status = case when approve then 'paid' else 'rejected' end,
                      note = 'By tutor (email link)', updated_at = now() where id = pid;
  if approve then
    insert into purchases (user_id, product, via) values (p.user_id, p.product, 'manual') on conflict do nothing;
  end if;
  return case when approve then 'paid' else 'rejected' end;
end $$;

revoke execute on function public.payments_after_insert() from anon, authenticated, public;
grant execute on function public.payment_by_token(bigint, text) to anon, authenticated;
grant execute on function public.decide_by_token(bigint, text, boolean) to anon, authenticated;
