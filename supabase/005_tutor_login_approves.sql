-- 005: On /approve.html, the logged-in tutor doesn't need the admin key (being logged in already proves it).
-- Anyone else still needs the key. The secret link is always required. Run after 004. Safe to re-run.
create or replace function public.check_link_key(pid bigint, tok text, akey text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare t record; h text;
begin
  select * into t from payment_tokens where payment_id = pid and length(coalesce(tok, '')) >= 32 and token = tok;
  if not found then return 'badlink'; end if;
  if is_admin() then return null; end if;
  if t.fails >= 5 then return 'locked'; end if;
  select key_hash into h from admin_secret where id = 1;
  if h is null then return 'nokey'; end if;
  if crypt(coalesce(akey, ''), h) <> h then
    update payment_tokens set fails = fails + 1 where payment_id = pid;
    return case when t.fails + 1 >= 5 then 'locked' else 'badkey:' || (4 - t.fails) end;
  end if;
  return null;
end $$;
revoke execute on function public.check_link_key(bigint, text, text) from anon, authenticated, public;
