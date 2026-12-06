/* Online Work — static site + Supabase. One script for every page; each page sets <body data-page="…">. */
(() => {
'use strict';

const CFG = window.OW_CONFIG;
const OUT = window.OW_OUTLINE;
const COURSE = OUT.modules;
const PASS = OUT.pass;
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
const page = document.body.dataset.page || '';

/* ---------------- helpers ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ksh = (n) => 'KSh ' + Number(n).toLocaleString('en-US');
const param = (k) => new URLSearchParams(location.search).get(k);
const go = (u) => { location.href = u; };
const price = (p) => CFG.prices[p];
const single = (m) => CFG.singleModules.includes(m);
const discount = () => (CFG.fullWas > price('full') ? Math.round((1 - price('full') / CFG.fullWas) * 100) : 0);
const label = (p) => (p === 'full' ? 'Full Course' : 'Module ' + p.slice(1));
const products = () => [...CFG.singleModules.map((m) => 'm' + m), 'full'];
const mod = (m) => COURSE.find((x) => x.n === m);
const main = () => $('#app');

function flash(msg, type = 'ok') {
  try { sessionStorage.setItem('ow_flash', JSON.stringify([type, msg])); } catch (_) { /* storage off */ }
}
function showFlash() {
  let f = null;
  try { f = JSON.parse(sessionStorage.getItem('ow_flash') || 'null'); sessionStorage.removeItem('ow_flash'); } catch (_) { f = null; }
  if (f) $('#main').insertAdjacentHTML('afterbegin', `<div class="flash flash-${e(f[0])}" role="status">${e(f[1])}</div>`);
}
function inlineAlert(el, msg) { el.innerHTML = msg ? `<div class="alert" role="alert"><p>${e(msg)}</p></div>` : ''; }
function normalizePhone(p) {
  p = String(p).replace(/\D+/g, '');
  let m;
  if ((m = p.match(/^0([17]\d{8})$/))) return '254' + m[1];
  if ((m = p.match(/^254([17]\d{8})$/))) return '254' + m[1];
  if ((m = p.match(/^([17]\d{8})$/))) return '254' + m[1];
  return null;
}
const safeNext = (n) => (n && /^\/[A-Za-z0-9_\-./?=&%]*$/.test(n) && !n.startsWith('//') ? n : '/dashboard.html');
const humanSize = (b) => { if (!b) return ''; const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (b >= 1024 && i < 3) { b /= 1024; i++; } return (i > 1 ? b.toFixed(1) : Math.round(b)) + ' ' + u[i]; };
const KINDS = { video: { label: 'Video', ext: ['mp4', 'webm', 'mov', 'm4v'] }, pdf: { label: 'PDF', ext: ['pdf'] }, doc: { label: 'Word', ext: ['doc', 'docx'] }, audio: { label: 'Audio', ext: ['mp3', 'wav', 'm4a', 'ogg'] } };

function logoSvg() {
  return '<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="10" fill="#E07A5F"/><g fill="#fff"><rect x="7" y="13" width="3" height="6" rx="1.5"/><rect x="12" y="8" width="3" height="16" rx="1.5"/><rect x="17" y="11" width="3" height="10" rx="1.5"/></g><rect x="22" y="6" width="3" height="20" rx="1.5" fill="#F2CC8F"/></svg>';
}
function fileIcon(kind) {
  const c = { video: '#E07A5F', pdf: '#e5402a', doc: '#5C8DB8', audio: '#2B2927', link: '#81B29A' }[kind] || '#0b0c10';
  const t = { video: 'MP4', pdf: 'PDF', doc: 'DOC', audio: 'MP3', link: 'LINK' }[kind] || 'FILE';
  return '<svg class="ficon" viewBox="0 0 36 44" aria-hidden="true"><path d="M3 1h22l10 10v30a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2z" fill="#fff" stroke="#d5d9e4"/>'
    + '<path d="M25 1v8a2 2 0 0 0 2 2h8" fill="#eef1f7" stroke="#d5d9e4"/><rect x="0" y="24" width="30" height="12" rx="2" fill="' + c + '"/>'
    + '<text x="15" y="33" text-anchor="middle" font-family="Inter,Arial" font-size="7.5" font-weight="700" fill="#fff">' + t + '</text></svg>';
}
function videoEmbed(url) {
  let m;
  if ((m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/))) return 'https://www.youtube-nocookie.com/embed/' + m[1] + '?rel=0';
  if ((m = url.match(/vimeo\.com\/(?:video\/)?(\d+)/))) return 'https://player.vimeo.com/video/' + m[1];
  if ((m = url.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/))) return 'https://drive.google.com/file/d/' + m[1] + '/preview';
  return null;
}
const waLink = (n) => { const d = String(n || '').replace(/\D/g, ''); return d.length >= 9 ? d : ''; };

/* ---------------- session & settings ---------------- */
const me = { user: null, profile: null, owned: new Set(), admin: false };
let pub = {};

async function loadMe() {
  const { data } = await sb.auth.getSession();
  me.user = data.session ? data.session.user : null;
  if (!me.user) return me;
  const [prof, pur, adm] = await Promise.all([
    sb.from('profiles').select('*').eq('id', me.user.id).maybeSingle(),
    sb.from('purchases').select('product').eq('user_id', me.user.id),
    sb.rpc('is_admin'),
  ]);
  me.profile = prof.data || { name: me.user.user_metadata?.name || '', phone: me.user.user_metadata?.phone || '', email: me.user.email };
  me.owned = new Set((pur.data || []).map((r) => r.product));
  me.admin = adm.data === true;
  return me;
}
async function loadPublic() {
  const { data } = await sb.from('public_settings').select('key,value');
  pub = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
}
const hasFull = () => me.admin || me.owned.has('full');
const isMember = () => !!me.user && (me.admin || me.owned.size > 0);
const canAccess = (m) => !!me.user && (me.admin || me.owned.has('full') || me.owned.has('m' + m));
function requireLogin() {
  if (me.user) return true;
  flash('Log in to continue.', 'info');
  go('/login.html?next=' + encodeURIComponent(location.pathname + location.search));
  return false;
}

/* ---------------- layout ---------------- */
function renderNav() {
  const nav = $('#site-nav');
  if (!nav) return;
  const links = me.user
    ? `<a href="/dashboard.html">My course</a>${isMember() ? '<a href="/space.html">Members\' space</a>' : ''}${me.admin ? '<a href="/admin.html">Tutor panel</a>' : ''}
       <button class="linkish" type="button" id="logout-btn">Log out</button>
       ${!hasFull() ? '<a class="btn btn-sm" href="/pay.html?for=full">Unlock Full Course</a>' : ''}`
    : `<a href="/#course">Course</a><a href="/#how">How it works</a><a href="/#pricing">Pricing</a><a href="/#faq">FAQ</a>
       <a href="/login.html">Log in</a><a class="btn btn-sm" href="/register.html">Start learning</a>`;
  nav.innerHTML = `<div class="nav-in">
    <a class="brand" href="/">${logoSvg()}<span>${e(CFG.siteName)}</span></a>
    <button class="nav-btn" type="button" aria-expanded="false" aria-controls="nav-links">Menu</button>
    <nav id="nav-links" class="nav-links">${links}</nav>
    <button class="theme-btn" type="button" id="theme-btn" aria-label="Switch between light and dark mode" title="Light / dark mode">
      <svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
      <svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
    </button></div>`;
  const tb = $('#theme-btn', nav);
  tb.addEventListener('click', () => {
    const root = document.documentElement;
    const cur = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('ow_theme', next); } catch (_) { /* storage off: still switches for this page */ }
  });
  const btn = $('.nav-btn', nav), list = $('#nav-links', nav);
  btn.addEventListener('click', () => { const o = list.classList.toggle('open'); btn.setAttribute('aria-expanded', o ? 'true' : 'false'); });
  const lo = $('#logout-btn', nav);
  if (lo) lo.addEventListener('click', async () => { await sb.auth.signOut(); go('/'); });
}
function renderFoot() {
  const f = $('#site-foot');
  if (!f) return;
  const wa = waLink(pub.support_whatsapp), mail = pub.support_email || '';
  f.innerHTML = `<div class="foot-in">
    <div><a class="brand brand-foot" href="/">${logoSvg()}<span>${e(CFG.siteName)}</span></a>
      <p>Practical transcription training for Kenya. We teach skills; we don't sell jobs or accounts.</p></div>
    <div><h4>Course</h4><a href="/#course">Modules</a><a href="/#pricing">Pricing</a><a href="/#faq">FAQ</a><a href="/register.html">Create account</a></div>
    <div><h4>Help</h4>${wa ? `<a href="https://wa.me/${e(wa)}" rel="noopener">WhatsApp 0${e(wa.slice(3))}</a>` : ''}${mail ? `<a href="mailto:${e(mail)}">${e(mail)}</a>` : ''}
      <a href="/legal.html?p=terms">Terms</a><a href="/legal.html?p=privacy">Privacy</a><a href="/legal.html?p=refunds">Refunds</a></div>
  </div>
  <p class="foot-note">© ${new Date().getFullYear()} ${e(CFG.siteName)}. Earnings depend on your skill, effort and the clients you work with. Nothing on this site is a job offer.</p>`;
  if (wa && !document.querySelector('.wa-float')) document.body.insertAdjacentHTML('beforeend', `<a class="wa-float" href="https://wa.me/${e(wa)}" rel="noopener" aria-label="Chat with us on WhatsApp">${waSvg}<span>WhatsApp</span></a>`);
}

function pricingCards(selected) {
  const perks = "<li>Tutor videos showing how it's done</li><li>PDF and Word notes to download</li><li>Members' space for updates, files and questions</li>";
  let out = '<div class="price-grid">';
  for (const m of CFG.singleModules) {
    const p = 'm' + m, own = hasFull() || me.owned.has(p);
    const href = own ? `/module.html?m=${m}` : me.user ? `/pay.html?for=${p}#checkout` : `/register.html?for=${p}`;
    out += `<article class="price-card${selected === p ? ' is-sel' : ''}"><h3>Module ${m}</h3><p class="pc-sub">${e(mod(m).title)}</p>
      <p class="pc-price"><span class="price">${ksh(price(p))}</span></p><ul class="ticks">${perks}</ul>
      <a class="btn ${own ? 'btn-ghost' : 'btn-dark'} btn-full" href="${href}">${own ? 'Open module' : 'Unlock Module ' + m}</a></article>`;
  }
  const href = hasFull() ? '/dashboard.html' : me.user ? '/pay.html?for=full#checkout' : '/register.html?for=full';
  out += `<article class="price-card pc-full${selected === 'full' ? ' is-sel' : ''}">${discount() ? `<span class="badge">Save ${discount()}%</span>` : ''}
    <h3>Full Course</h3><p class="pc-sub">All ${COURSE.length} modules of legal transcription, from basics to finding work</p>
    <p class="pc-price">${CFG.fullWas > price('full') ? `<s>${ksh(CFG.fullWas)}</s> ` : ''}<span class="price">${ksh(price('full'))}</span></p>
    <ul class="ticks"><li>Every module, including AI speech-to-text (transcribing audio and exporting a draft), formatting in specific job templates, audio tests, analysis and evaluation, and markups</li>${perks}</ul>
    <a class="btn btn-full" href="${href}">${hasFull() ? 'Go to my course' : 'Unlock Full Course'}</a></article>`;
  return out + '</div>';
}

/* ---------------- accuracy checker ---------------- */
const tokens = (s, loose) => {
  let t = s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').trim();
  if (loose) t = t.toLowerCase().replace(/[^\p{L}\p{N}'\s:[\]-]/gu, ' ').replace(/(^|\s)[-:]+(?=\s|$)/g, ' ');
  return t.split(/\s+/).filter(Boolean);
};
const align = (ref, hyp) => {
  const n = ref.length, m = hyp.length;
  const d = Array.from({ length: n + 1 }, (_, i) => { const r = new Array(m + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
  const ops = []; let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) { ops.push(ref[i - 1] === hyp[j - 1] ? ['ok', ref[i - 1]] : ['sub', ref[i - 1], hyp[j - 1]]); i--; j--; }
    else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { ops.push(['miss', ref[i - 1]]); i--; }
    else { ops.push(['extra', hyp[j - 1]]); j--; }
  }
  return { ops: ops.reverse(), errors: d[n][m] };
};
function initExercises(root = document) {
  root.querySelectorAll('.exercise').forEach((ex) => {
    const ta = $('textarea', ex), btn = $('.check-btn', ex), out = $('.result', ex), loose = $('.loose', ex), timerEl = $('.timer', ex);
    const key = ex.dataset.key || '';
    let t0 = null, tick = null;
    if (!ta || !btn || !out) return;
    if (ex.dataset.timed && timerEl) {
      timerEl.hidden = false;
      ta.addEventListener('input', () => {
        if (t0 === null && ta.value.length) {
          t0 = Date.now();
          tick = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); timerEl.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }, 250);
        }
      });
    }
    btn.addEventListener('click', () => {
      if (!ta.value.trim()) { out.innerHTML = '<p>Type your version first.</p>'; ta.focus(); return; }
      const isLoose = !!(loose && loose.checked);
      const ref = tokens(key, isLoose), hyp = tokens(ta.value, isLoose);
      const { ops, errors } = align(ref, hyp);
      const acc = Math.max(0, Math.round((1 - errors / Math.max(1, ref.length)) * 1000) / 10);
      const cls = acc >= 98 ? 'good' : acc >= 90 ? 'mid' : 'low';
      const html = ops.map((o) => (o[0] === 'ok' ? e(o[1]) : o[0] === 'miss' ? '<span class="miss" title="Missing">' + e(o[1]) + '</span>'
        : o[0] === 'extra' ? '<span class="extra" title="Extra">' + e(o[1]) + '</span>'
          : '<span class="extra" title="You typed">' + e(o[2]) + '</span> <span class="miss" title="Should be">' + e(o[1]) + '</span>')).join(' ');
      let speed = '';
      if (t0 !== null) {
        clearInterval(tick);
        const mins = (Date.now() - t0) / 60000;
        speed = ' · ' + Math.round(hyp.length / Math.max(mins, 1 / 60)) + ' words per minute';
        t0 = null; if (timerEl) timerEl.textContent = '0:00';
      }
      const verdict = acc === 100 ? 'Perfect.' : acc >= 98 ? 'Very close. Check the marked words.' : acc >= 90 ? 'Good start. Look at each marked word.' : 'Keep practising. Compare each marked word with the rules in the lesson.';
      out.innerHTML = `<div class="res-score ${cls}"><b>${acc}%</b><span>${errors} error${errors === 1 ? '' : 's'} in ${ref.length} words${speed}. ${verdict}</span></div>`
        + `<div class="diff">${html}</div><p class="legend"><span class="diff"><span class="miss">red</span></span> = missing or should be, <span class="diff"><span class="extra">blue</span></span> = extra or what you typed.</p>`;
    });
  });
}

function moduleItems(m) {
  const md = mod(m); if (!md) return [];
  const items = md.lessons.map((l, i) => ({ key: `m${m}l${i + 1}`, type: 'lesson', i: String(i + 1), t: l.t, min: l.min }));
  if (md.practice) items.push({ key: `m${m}p`, type: 'practice', i: 'p', t: 'Practice', min: 10 });
  items.push({ key: `m${m}q`, type: 'quiz', i: 'q', t: 'Module quiz', min: 5 });
  return items;
}
async function myDone() {
  const { data } = await sb.from('progress').select('lesson_key').eq('user_id', me.user.id);
  return new Set((data || []).map((r) => r.lesson_key));
}
const waSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>';

const spaceSvg = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14.5h4.5"/></svg>';

/* ================= pages ================= */
const PAGES = {};

/* ---------------- members' space: real-time chat + files ---------------- */
PAGES.space = async () => {
  if (!requireLogin()) return;
  if (!isMember()) {
    main().innerHTML = `<section class="band"><div class="wrap narrow"><div class="card form"><a class="side-back" href="/dashboard.html">← Back to my course</a><h1 class="pg-title">Members' space</h1>
      <p>The members' space is where the tutor shares updates, files and answers questions. It opens as soon as you unlock any module.</p>
      <div class="btn-row"><a class="btn" href="/pay.html?for=full#checkout">Unlock Full Course · ${ksh(price('full'))}</a><a class="btn btn-ghost" href="/pay.html?for=m1#checkout">Module 1 · ${ksh(price('m1'))}</a></div></div></div></section>`;
    return;
  }
  const linkify = (t) => e(t).replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>');
  const when = (d) => { const x = new Date(d); const today = new Date().toDateString() === x.toDateString(); return today ? x.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : x.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' + x.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
  const notifOk = () => 'Notification' in window && Notification.permission === 'granted';
  main().innerHTML = `<section class="band space-band"><div class="wrap space-wrap">
    <div class="space-head"><div><a class="side-back" href="/dashboard.html">← Back to my course</a><h1 class="pg-title">Members' space</h1><p class="small">Tutor updates, files and questions for enrolled students. Be kind; no adverts or job-fee offers.</p></div>
      <button class="btn btn-ghost btn-sm" type="button" id="notif-btn"${!('Notification' in window) ? ' hidden' : ''}>${notifOk() ? 'Notifications on' : 'Enable notifications'}</button></div>
    <div id="ann" class="ann-list" hidden></div>
    <div class="space-card card"><div id="msgs" class="msgs" aria-live="polite"><p class="empty">Loading messages…</p></div>
    <form id="composer" class="composer"><div id="cmp-err"></div>
      <label for="cmp-text" class="sr">Message</label><textarea id="cmp-text" rows="2" maxlength="4000" placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"></textarea>
      <div class="cmp-tools"><label class="btn btn-ghost btn-sm attach">Attach file<input type="file" id="cmp-file" hidden></label><span id="cmp-fname" class="small"></span>
        ${me.admin ? '<label class="chk"><input type="checkbox" id="cmp-ann"> Post as announcement</label>' : ''}
        <button class="btn btn-sm" type="submit" id="cmp-send">Send</button></div></form></div></div></section>`;
  const box = $('#msgs'), annBox = $('#ann'), form = $('#composer'), ta = $('#cmp-text'), fileIn = $('#cmp-file');
  let rows = [];
  const fileHtml = (r) => r.file_path ? `<div class="msg-file">${/^image\//.test(r.file_type || '') ? `<img alt="${e(r.file_name)}" data-img="${e(r.file_path)}">` : ''}
      <button class="btn btn-ghost btn-sm" type="button" data-file="${e(r.file_path)}" data-name="${e(r.file_name || '')}">⬇ ${e(r.file_name || 'File')}${r.file_size ? ' · ' + humanSize(r.file_size) : ''}</button></div>` : '';
  const msgHtml = (r) => `<article class="msg${r.user_id === me.user.id ? ' mine' : ''}${r.from_tutor ? ' tutor' : ''}" data-id="${r.id}">
      <header><strong>${e(r.author_name)}</strong>${r.from_tutor ? '<span class="tutor-tag">Tutor</span>' : ''}<time>${e(when(r.created_at))}</time>
      ${(r.user_id === me.user.id || me.admin) ? `<button class="linkish msg-del" type="button" data-del="${r.id}" aria-label="Delete message">Delete</button>` : ''}</header>
      ${r.body ? `<p>${linkify(r.body)}</p>` : ''}${fileHtml(r)}</article>`;
  const loadImages = (root) => root.querySelectorAll('img[data-img]').forEach(async (im) => {
    const { data } = await sb.storage.from('space').createSignedUrl(im.dataset.img, 3600); if (data) im.src = data.signedUrl; im.removeAttribute('data-img');
  });
  const render = () => {
    const anns = rows.filter((r) => r.announcement).slice(-3).reverse();
    annBox.hidden = !anns.length;
    annBox.innerHTML = anns.map((r) => `<div class="ann"><span class="ann-k">Announcement · ${e(when(r.created_at))}</span>${r.body ? `<p>${linkify(r.body)}</p>` : ''}${fileHtml(r)}</div>`).join('');
    box.innerHTML = rows.length ? rows.map(msgHtml).join('') : '<p class="empty">No messages yet. Say hello, or ask your first question.</p>';
    loadImages(main()); box.scrollTop = box.scrollHeight;
  };
  const { data, error } = await sb.from('space_messages').select('*').order('created_at', { ascending: false }).limit(200);
  if (error) { box.innerHTML = '<p class="empty">Could not load messages. Refresh to try again.</p>'; return; }
  rows = (data || []).reverse(); render();

  let unread = 0; const baseTitle = document.title;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { unread = 0; document.title = baseTitle; } });
  sb.channel('space-messages')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'space_messages' }, (pl) => {
      const r = pl.new; if (rows.some((x) => x.id === r.id)) return;
      rows.push(r); render();
      if (r.user_id !== me.user.id && document.hidden) {
        unread++; document.title = `(${unread}) ${baseTitle}`;
        if (notifOk()) { try { new Notification(r.from_tutor ? `${r.author_name} (Tutor)` : r.author_name, { body: r.body ? r.body.slice(0, 120) : (r.file_name || 'Sent a file'), icon: '/assets/favicon.svg' }); } catch (_) { /* some browsers block page notifications */ } }
      }
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'space_messages' }, (pl) => { rows = rows.filter((x) => x.id !== pl.old.id); render(); })
    .subscribe();

  const nb = $('#notif-btn');
  if (nb) nb.addEventListener('click', async () => { const p = await Notification.requestPermission(); nb.textContent = p === 'granted' ? 'Notifications on' : 'Notifications blocked'; });
  fileIn.addEventListener('change', () => { $('#cmp-fname').textContent = fileIn.files[0] ? fileIn.files[0].name : ''; });
  ta.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const body = ta.value.trim(), file = fileIn.files[0], err = $('#cmp-err'), send = $('#cmp-send');
    if (!body && !file) return;
    inlineAlert(err, '');
    send.disabled = true; send.textContent = file ? 'Uploading…' : 'Sending…';
    const row = { body: body || null };
    if (file) {
      if (file.size > 25 * 1024 * 1024) { send.disabled = false; send.textContent = 'Send'; return inlineAlert(err, 'Files can be up to 25 MB. For long videos, share a YouTube (Unlisted) link instead.'); }
      const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
      const rand = Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) => x.toString(16).padStart(2, '0')).join('');
      const path = `${me.user.id}/${rand}.${ext}`;
      const up = await sb.storage.from('space').upload(path, file, { contentType: file.type || undefined });
      if (up.error) { send.disabled = false; send.textContent = 'Send'; return inlineAlert(err, 'Upload failed: ' + up.error.message); }
      Object.assign(row, { file_path: path, file_name: file.name.slice(0, 190), file_size: file.size, file_type: file.type || null });
    }
    const annEl = $('#cmp-ann'); if (annEl && annEl.checked) row.announcement = true;
    const { data: ins, error: e2 } = await sb.from('space_messages').insert(row).select().single();
    send.disabled = false; send.textContent = 'Send';
    if (e2) return inlineAlert(err, e2.message);
    ta.value = ''; fileIn.value = ''; $('#cmp-fname').textContent = ''; if (annEl) annEl.checked = false;
    if (ins && !rows.some((x) => x.id === ins.id)) { rows.push(ins); render(); }
  });
  main().addEventListener('click', async (ev) => {
    const f = ev.target.closest('[data-file]'), d = ev.target.closest('[data-del]');
    if (f) {
      const { data: u } = await sb.storage.from('space').createSignedUrl(f.dataset.file, 600, { download: f.dataset.name || true });
      if (u) location.href = u.signedUrl; else alert('Could not open the file. Refresh and try again.');
    }
    if (d) {
      if (!confirm('Delete this message?')) return;
      const r = rows.find((x) => x.id === Number(d.dataset.del));
      const { error: e3 } = await sb.from('space_messages').delete().eq('id', Number(d.dataset.del));
      if (e3) return alert(e3.message);
      if (r && r.file_path) await sb.storage.from('space').remove([r.file_path]);
      rows = rows.filter((x) => x.id !== Number(d.dataset.del)); render();
    }
  });
};

PAGES.home = async () => {
  const cl = $('#curr-list');
  if (cl) cl.innerHTML = COURSE.map((md) => `<li class="curr-row"><div class="curr-n"><span>Module</span><b>${md.n}</b></div>
    <div class="curr-main"><h3>${e(md.title)}</h3><p>${e(md.blurb)}</p><ul class="curr-lessons">${md.lessons.map((l) => `<li>${e(l.t)}</li>`).join('')}</ul></div>
    <div class="curr-tag">${single(md.n) ? `<span class="tag tag-blue">${ksh(price('m' + md.n))} or in Full Course</span>` : '<span class="tag">Full Course</span>'}</div></li>`).join('');
  const pc = $('#pricing-cards'); if (pc) pc.innerHTML = pricingCards();
  if (me.user) {
    const full = hasFull() ? '/dashboard.html' : '/pay.html?for=full#checkout';
    const m1 = canAccess(1) ? '/module.html?m=1' : '/pay.html?for=m1#checkout';
    document.querySelectorAll('[data-cta="full"]').forEach((a) => { a.href = full; if (hasFull()) a.textContent = 'Go to my course'; });
    document.querySelectorAll('[data-cta="m1"]').forEach((a) => { a.href = m1; });
  }
  initExercises();
};

PAGES.register = async () => {
  if (me.user) return go('/dashboard.html');
  let forP = param('for') || 'full'; if (!price(forP)) forP = 'full';
  const f = $('#reg-form'), err = $('#reg-err');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = f.name.value.trim(), email = f.email.value.trim().toLowerCase(), phone = normalizePhone(f.phone.value), pass = f.password.value;
    const errs = [];
    if (name.length < 2 || name.length > 120) errs.push('Enter your full name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.push('Enter a valid email address.');
    if (!phone) errs.push('Enter a Safaricom number like 0712 345 678.');
    if (pass.length < 8) errs.push('Use a password of at least 8 characters.');
    if (errs.length) { err.innerHTML = `<div class="alert" role="alert">${errs.map((x) => `<p>${e(x)}</p>`).join('')}</div>`; return; }
    const b = $('button[type=submit]', f); b.disabled = true; b.textContent = 'Creating account…';
    const { data, error } = await sb.auth.signUp({ email, password: pass, options: { data: { name, phone }, emailRedirectTo: location.origin + '/login.html' } });
    b.disabled = false; b.textContent = 'Create account';
    if (error) { inlineAlert(err, /registered|exists/i.test(error.message) ? 'That email already has an account. Log in instead.' : error.message); return; }
    if (data.session) { flash('Account created. Next, unlock ' + label(forP) + '.'); go('/pay.html?for=' + forP + '#checkout'); }
    else { f.innerHTML = '<h2>Check your email</h2><p>We sent a link to <strong>' + e(email) + '</strong>. Click it to confirm your account, then log in.</p>'; }
  });
};

PAGES.login = async () => {
  const next = safeNext(param('next'));
  if (me.user && param('switch')) {
    const was = me.user.email;
    await sb.auth.signOut(); me.user = null; me.admin = false; me.owned = new Set(); renderNav();
    const f0 = $('#login-form');
    if (f0) f0.insertAdjacentHTML('afterbegin', `<div class="alert alert-info"><p>Logged out of <strong>${e(was)}</strong>. Log in with the tutor account to continue.</p></div>`);
  }
  if (me.user) return go(next);
  const f = $('#login-form'), err = $('#login-err');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = $('button[type=submit]', f); b.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: f.email.value.trim().toLowerCase(), password: f.password.value });
    b.disabled = false;
    if (error) { inlineAlert(err, /confirm/i.test(error.message) ? 'Confirm your email first: open the link we sent you.' : /rate|too many/i.test(error.message) || error.status === 429 ? 'Too many tries. Wait a few minutes, then try again.' : /invalid|credentials/i.test(error.message) ? 'Wrong email or password.' : 'Could not log in: ' + error.message); return; }
    go(next);
  });
};

PAGES.reset = async () => {
  const box = $('#reset-box');
  const showNew = () => {
    box.innerHTML = `<h2>Choose a new password</h2><div id="rs-err"></div>
      <label for="np">New password</label><input id="np" type="password" minlength="8" autocomplete="new-password" required>
      <p class="hint">At least 8 characters.</p><button class="btn btn-full" type="submit">Save password</button>`;
    box.onsubmit = async (ev) => {
      ev.preventDefault();
      const pw = $('#np').value; if (pw.length < 8) return inlineAlert($('#rs-err'), 'Use at least 8 characters.');
      const { error } = await sb.auth.updateUser({ password: pw });
      if (error) return inlineAlert($('#rs-err'), error.message);
      flash('Password saved. You are logged in.'); go('/dashboard.html');
    };
  };
  sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') showNew(); });
  if (/type=recovery/.test(location.hash)) { showNew(); return; }
  box.onsubmit = async (ev) => {
    ev.preventDefault();
    const email = $('#re').value.trim().toLowerCase();
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/reset.html' });
    if (error) return inlineAlert($('#rs-err'), error.message);
    box.innerHTML = '<h2>Check your email</h2><p>If an account exists for <strong>' + e(email) + '</strong>, a reset link is on its way. It can take a few minutes.</p>';
  };
};

PAGES.dashboard = async () => {
  if (!requireLogin()) return;
  const [done, scoresR, countsR] = await Promise.all([
    myDone(),
    sb.from('quiz_scores').select('module_id,score,total').eq('user_id', me.user.id),
    sb.rpc('resource_counts'),
  ]);
  const scores = Object.fromEntries((scoresR.data || []).map((r) => [r.module_id, r]));
  const counts = {}; (countsR.data || []).forEach((r) => { (counts[r.module_id] = counts[r.module_id] || {})[r.kind] = r.n; });
  const open = COURSE.map((x) => x.n).filter(canAccess);
  const keys = open.flatMap((m) => moduleItems(m).map((it) => it.key));
  const doneCount = keys.filter((k) => done.has(k)).length;
  const pct = keys.length ? Math.round(doneCount * 100 / keys.length) : 0;
  let next = null;
  outer: for (const m of open) for (const it of moduleItems(m)) if (!done.has(it.key)) { next = [m, it]; break outer; }
  const allDone = hasFull() && keys.length && doneCount === keys.length && COURSE.every((x) => { const s = scores[x.n]; return s && s.total && s.score * 100 / s.total >= PASS; });
  const first = (me.profile.name || '').trim().split(' ')[0] || 'there';

  let lead;
  if (!open.length) {
    lead = `<p class="lead">Your account is ready. Unlock Module 1 to start, or the Full Course to get everything.</p>
      <div class="btn-row"><a class="btn" href="/pay.html?for=full#checkout">Unlock Full Course · ${ksh(price('full'))}</a>
      <a class="btn btn-ghost" href="/pay.html?for=m1#checkout">Module 1 · ${ksh(price('m1'))}</a></div>`;
  } else {
    lead = `<p class="lead">${doneCount ? `You've finished ${doneCount} of ${keys.length} steps in your unlocked modules.` : (open.length === 1 ? `Module ${open[0]} is unlocked.` : `${open.length} modules are unlocked.`) + ' Start with the first lesson.'}</p>`;
    if (next) lead += `<a class="btn" href="/module.html?m=${next[0]}&i=${e(next[1].i)}">${doneCount ? 'Continue' : 'Start'}: ${e(next[1].t)}</a>`;
    else if (allDone) lead += '<p>You have finished every module. Well done. Keep practising with the exercises and watch the members\' space for new material.</p>';
    else if (!hasFull()) lead += '<a class="btn" href="/pay.html?for=full#checkout">Unlock Full Course to continue</a>';
    else lead += `<p>All steps done. Aim for at least ${PASS}% on every quiz; you can retake them any time.</p>`;
  }
  const cards = COURSE.map((md) => {
    const m = md.n, items = moduleItems(m), acc = canAccess(m), d = items.filter((it) => done.has(it.key)).length, s = scores[m], c = counts[m] || {};
    const parts = [['video', 'video'], ['pdf', 'PDF'], ['doc', 'Word file'], ['audio', 'audio file']].filter(([k]) => c[k]).map(([k, l]) => c[k] + ' ' + l + (c[k] > 1 ? 's' : ''));
    return `<article class="mod-card${acc ? '' : ' is-locked'}"><span class="mod-n">Module ${m}${acc ? '' : ' · locked'}</span>
      <h3>${e(md.title)}</h3><p>${e(md.blurb)}</p><p class="mod-res">${e(parts.length ? parts.join(' · ') : md.lessons.length + ' lessons')}</p>
      ${acc ? `<div class="meter meter-sm"><span style="width:${Math.round(d * 100 / Math.max(1, items.length))}%"></span></div>
        <span class="mod-meta">${d}/${items.length} steps${s ? ` · quiz ${s.score}/${s.total}` : ''}</span>
        <a class="btn btn-ghost btn-full" href="/module.html?m=${m}">Open module</a>`
        : single(m) ? `<a class="btn btn-dark btn-full" href="/pay.html?for=m${m}#checkout">Unlock Module ${m} · ${ksh(price('m' + m))}</a>`
          : `<a class="btn btn-full" href="/pay.html?for=full#checkout">Unlock Full Course · ${ksh(price('full'))}</a>`}</article>`;
  }).join('');
  main().innerHTML = `<section class="band dash-top"><div class="wrap dash-grid"><div><h1>Habari, ${e(first)}</h1>${lead}</div>
    <div class="dash-side">${open.length ? `<div class="meter-card" aria-label="Progress"><div class="meter-num">${pct}%</div><div class="meter"><span style="width:${pct}%"></span></div><p>of your unlocked lessons done</p></div>` : ''}
    ${isMember() ? `<a class="wa-card" href="/space.html">${spaceSvg}<span><strong>Open the members' space</strong><br>Tutor updates, files and questions in one place</span></a>` : ''}</div></div></section>
    <section class="band"><div class="wrap mod-grid">${cards}</div></section>`;
};

PAGES.module = async () => {
  if (!requireLogin()) return;
  const m = parseInt(param('m') || '1', 10), md = mod(m);
  if (!md) { main().innerHTML = '<section class="band"><div class="wrap"><h1 class="pg-title">Module not found</h1></div></section>'; return; }
  if (!canAccess(m)) return go('/pay.html?for=' + (single(m) ? 'm' + m : 'full'));
  const items = moduleItems(m), i = param('i') || '';
  const pos = items.findIndex((it) => it.i === i), cur = pos >= 0 ? items[pos] : null;
  const nextUrl = items[pos + 1] ? `/module.html?m=${m}&i=${items[pos + 1].i}` : '/dashboard.html';
  const [contentR, done, resR] = await Promise.all([
    sb.from('modules_content').select('lessons,practice').eq('module_id', m).maybeSingle(),
    myDone(),
    cur ? Promise.resolve({ data: [] }) : sb.from('resources').select('*').eq('module_id', m).order('sort').order('id'),
  ]);
  const content = contentR.data || { lessons: [], practice: [] };
  document.title = (cur ? cur.t : md.title) + ' · Module ' + m + ' · ' + CFG.siteName;

  const side = `<aside class="side"><a class="side-back" href="/dashboard.html">← My course</a><p class="mod-n">Module ${m}</p>
    <h2 class="side-title"><a href="/module.html?m=${m}">${e(md.title)}</a></h2><ol class="side-list">
    <li class="${cur ? '' : 'is-cur'}"><a href="/module.html?m=${m}"><span class="dot"></span>Tutor videos and notes</a></li>
    ${items.map((it) => `<li class="${done.has(it.key) ? 'is-done' : ''}${cur && cur.key === it.key ? ' is-cur' : ''}"><a href="/module.html?m=${m}&i=${e(it.i)}"><span class="dot"></span>${e(it.t)}<small>${it.min} min</small></a></li>`).join('')}
    </ol><a class="side-wa" href="/space.html">Members' space</a></aside>`;

  const markDone = async () => {
    if (!done.has(cur.key)) await sb.from('progress').insert({ lesson_key: cur.key });
    go(nextUrl);
  };
  let body = '';
  if (!cur) {
    const res = resR.data || [];
    const videos = res.filter((r) => r.kind === 'video'), files = res.filter((r) => r.kind !== 'video');
    const vids = videos.length ? videos.map((v) => {
      const emb = v.url ? videoEmbed(v.url) : null;
      const inner = v.file_path ? `<video controls preload="metadata" playsinline controlsList="nodownload" data-path="${e(v.file_path)}"></video>`
        : emb ? `<div class="embed"><iframe src="${e(emb)}" title="${e(v.title)}" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`
          : `<a class="btn btn-ghost" href="${e(v.url)}" rel="noopener" target="_blank">Watch video</a>`;
      return `<figure class="video">${inner}<figcaption>${e(v.title)}</figcaption></figure>`;
    }).join('') : '<p class="empty">The tutor hasn\'t posted videos for this module yet. They\'ll appear here, and you\'ll be told in the members\' space.</p>';
    const fl = files.length ? '<ul class="files">' + files.map((f) => `<li>${fileIcon(f.kind)}<span class="f-name">${e(f.title)}<small>${e(KINDS[f.kind] ? KINDS[f.kind].label : 'Link')}${f.size_bytes ? ' · ' + humanSize(f.size_bytes) : ''}</small></span>
      ${f.file_path ? `${f.kind === 'pdf' ? `<button class="btn btn-ghost btn-sm" type="button" data-open="${e(f.file_path)}">Open</button>` : ''}<button class="btn btn-sm" type="button" data-dl="${e(f.file_path)}" data-name="${e(f.orig_name || '')}">Download</button>`
        : `<a class="btn btn-sm" href="${e(f.url)}" rel="noopener" target="_blank">Open</a>`}</li>`).join('') + '</ul>'
      : '<p class="empty">PDF and Word notes for this module will appear here once the tutor uploads them.</p>';
    body = `<h1>${e(md.title)}</h1><p class="lead">${e(md.blurb)}</p><h2 class="sec-h">Tutor videos</h2>${vids}<h2 class="sec-h">Notes and files</h2>${fl}
      <h2 class="sec-h">Lessons</h2><ol class="lesson-index">${items.map((it) => `<li class="${done.has(it.key) ? 'is-done' : ''}"><a href="/module.html?m=${m}&i=${e(it.i)}">${e(it.t)}</a><span>${it.min} min</span></li>`).join('')}</ol>
      <a class="btn" href="/module.html?m=${m}&i=${e(items[0].i)}">Start lesson 1</a>`;
  } else if (cur.type === 'lesson') {
    const L = content.lessons[parseInt(cur.i, 10) - 1] || { t: cur.t, min: cur.min, html: '<p>This lesson is not available yet.</p>' };
    body = `<p class="mod-n">Lesson ${cur.i} of ${md.lessons.length} · ${L.min} min read</p><h1>${e(L.t)}</h1><div class="prose">${L.html}</div>
      <div class="lesson-foot">${pos > 0 ? `<a class="btn btn-ghost" href="/module.html?m=${m}&i=${e(items[pos - 1].i)}">Back</a>` : ''}
      <button class="btn" type="button" id="done-btn">${done.has(cur.key) ? 'Next' : 'Mark done and continue'}</button></div>`;
  } else if (cur.type === 'practice') {
    body = `<p class="mod-n">Practice</p><h1>Practice with the accuracy checker</h1><p class="lead">Type your answer, then check it. Missing words show in red, extra words in blue, and you get an accuracy score.</p>
      ${content.practice.map((ex, pi) => `<section class="exercise" data-key="${e(ex.key)}"${ex.timed ? ' data-timed="1"' : ''}><h2>${e(ex.t)}</h2><p>${e(ex.prompt)}</p>
        ${ex.source ? `<pre class="sheet">${e(ex.source)}</pre>` : ''}<label for="ans-${m}-${pi}">Your version</label><textarea id="ans-${m}-${pi}" rows="4" spellcheck="false"></textarea>
        <div class="ex-tools"><button class="btn btn-dark check-btn" type="button">Check accuracy</button><label class="chk"><input type="checkbox" class="loose"> Ignore capitals and punctuation</label><span class="timer" hidden>0:00</span></div>
        <div class="result" aria-live="polite"></div></section>`).join('')}
      <div class="lesson-foot"><a class="btn btn-ghost" href="/module.html?m=${m}&i=${e(items[pos - 1].i)}">Back</a><button class="btn" type="button" id="done-btn">${done.has(cur.key) ? 'Next' : 'Mark practice done'}</button></div>`;
  } else {
    body = `<p class="mod-n">Module ${m} quiz · pass mark ${PASS}%</p><h1>Check what you learned</h1><div id="quiz-box"><p class="empty">Loading quiz…</p></div>`;
  }
  main().innerHTML = `<div class="wrap lesson-layout">${side}<article class="lesson">${body}</article></div>`;
  const db = $('#done-btn'); if (db) db.addEventListener('click', () => { db.disabled = true; markDone(); });
  initExercises(main());

  // signed URLs for private files
  main().querySelectorAll('video[data-path]').forEach(async (v) => {
    const { data } = await sb.storage.from('materials').createSignedUrl(v.dataset.path, 3 * 3600);
    if (data) v.src = data.signedUrl;
  });
  main().addEventListener('click', async (ev) => {
    const o = ev.target.closest('[data-open],[data-dl]'); if (!o) return;
    const path = o.dataset.open || o.dataset.dl;
    const w = o.dataset.open ? window.open('about:blank', '_blank') : null;
    const { data, error } = await sb.storage.from('materials').createSignedUrl(path, 600, o.dataset.dl ? { download: o.dataset.name || true } : undefined);
    if (error || !data) { if (w) w.close(); alert('Could not open the file. Refresh and try again.'); return; }
    if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
  });

  if (cur && cur.type === 'quiz') {
    const box = $('#quiz-box');
    const { data: qs, error } = await sb.rpc('get_quiz', { m });
    if (error || !qs) { box.innerHTML = '<p class="empty">Could not load the quiz. Refresh to try again.</p>'; return; }
    const renderQuiz = (result) => {
      const pct = result ? Math.round(result.score * 100 / Math.max(1, result.total)) : 0;
      box.innerHTML = (result ? `<div class="score ${pct >= PASS ? 'pass' : 'fail'}"><strong>${result.score}/${result.total}</strong><span>${pct >= PASS ? 'Passed. Well done.' : 'Not yet. Read the explanations and try again; your best score counts.'}</span></div>` : '')
        + `<form class="quiz">${qs.map((q, qi) => { const r = result ? result.results[qi] : null;
          return `<fieldset class="qq${r ? (r.given === r.answer ? ' right' : ' wrong') : ''}"><legend>${qi + 1}. ${e(q.q)}</legend>
          ${q.o.map((opt, oi) => `<label class="opt${r && oi === r.answer ? ' is-key' : ''}"><input type="radio" name="q${qi}" value="${oi}" required${r && r.given === oi ? ' checked' : ''}> ${e(opt)}</label>`).join('')}
          ${r ? `<p class="why">${e(r.why)}</p>` : ''}</fieldset>`; }).join('')}
          <div class="lesson-foot"><button class="btn" type="submit">${result ? 'Try again' : 'Submit answers'}</button>${result ? `<a class="btn btn-ghost" href="${nextUrl}">Continue</a>` : ''}</div></form>`;
      $('form.quiz', box).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const answers = qs.map((_, qi) => parseInt(fd.get('q' + qi) ?? '-1', 10));
        const b = $('button[type=submit]', ev.target); b.disabled = true;
        const { data: res, error: err2 } = await sb.rpc('submit_quiz', { m, answers });
        if (err2) { b.disabled = false; alert('Could not submit. Check your connection and try again.'); return; }
        renderQuiz(res); window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    };
    renderQuiz(null);
  }
};

PAGES.pay = async () => {
  if (!requireLogin()) return;
  if (hasFull()) return go('/dashboard.html');
  let forP = param('for') || 'full'; if (!price(forP)) forP = 'full';
  if (me.owned.has(forP)) return go('/dashboard.html');
  const pr = price(forP), lbl = label(forP);
  const manualOn = !!(pub.pay_number || '').trim();
  const till = pub.pay_method === 'Till', send = pub.pay_method === 'Send Money';
  const wa = waLink(pub.support_whatsapp);
  const { data: lastR } = await sb.from('payments').select('*').eq('user_id', me.user.id).eq('product', forP).eq('method', 'manual').order('id', { ascending: false }).limit(1);
  const last = lastR && lastR[0];
  main().innerHTML = `<section class="band"><div class="wrap"><h1 class="pg-title">Choose what to unlock</h1>
    <p class="lead">Start with Module 1 or 2 for ${ksh(price('m1'))} each, or unlock the whole course for ${ksh(price('full'))}.</p>${pricingCards(forP)}</div></section>
    <section class="band band-soft" id="checkout"><div class="wrap pay-wrap">
      <div class="pay-sum card"><p class="small">You're unlocking</p><h2>${e(lbl)}</h2>
        <p class="pc-price">${forP === 'full' && CFG.fullWas > pr ? `<s>${ksh(CFG.fullWas)}</s> ` : ''}<span class="price">${ksh(pr)}</span></p><p class="small">One payment. Access stays on your account.</p></div>
      <div class="pay-col">
      ${manualOn ? `<div class="card form"><h2>Pay with M-Pesa</h2><ol class="mpesa-steps">
          <li>${send ? 'M-Pesa → Send Money' : 'M-Pesa → Lipa na M-Pesa → ' + (till ? 'Buy Goods and Services' : 'Pay Bill')}</li>
          ${send ? `<li>Phone number <strong class="mono">${e(pub.pay_number)}</strong></li>` : till ? `<li>Till number <strong class="mono">${e(pub.pay_number)}</strong></li>` : `<li>Business number <strong class="mono">${e(pub.pay_number)}</strong></li><li>Account number <strong class="mono">${e(pub.pay_account || 'ONLINEWORK')}</strong></li>`}
          <li>Amount <strong class="mono">${ksh(pr)}</strong>${pub.pay_name ? ` to <strong>${e(pub.pay_name)}</strong>` : ''}</li><li>Enter the code from the confirmation SMS</li></ol>
          ${last && last.status === 'pending' ? `<div class="alert alert-info"><p>We received code <strong class="mono">${e(last.mpesa_receipt)}</strong> and are checking it. The tutor usually confirms within a few hours.</p></div>`
            : last && last.status === 'rejected' ? `<div class="alert"><p>We couldn't match code <strong class="mono">${e(last.mpesa_receipt)}</strong> to a payment. Check the SMS and try again.</p></div>` : ''}
          <form id="code-form"><div id="code-err"></div><label for="code">M-Pesa confirmation code</label>
            <input id="code" name="code" class="mono up" maxlength="12" autocomplete="off" placeholder="SLK4H7XQ2P" required>
            <button class="btn btn-ghost btn-full" type="submit">Submit code</button></form></div>`
        : `<div class="card form pay-soon"><h2>Pay the tutor directly</h2><p>Message the tutor on WhatsApp to pay for <strong>${e(lbl)}</strong> and get access unlocked on your account.</p>
          ${wa ? `<a class="btn btn-full" href="https://wa.me/${e(wa)}?text=${encodeURIComponent('Hello, I want to unlock ' + lbl + ' (' + ksh(pr) + '). My account email: ' + me.user.email)}">Message the tutor on WhatsApp</a>` : '<p class="small">Contact details will appear here soon.</p>'}</div>`}
      ${manualOn && wa ? `<p class="small">Questions about paying? <a href="https://wa.me/${e(wa)}?text=${encodeURIComponent('Hello, I have a question about paying for ' + lbl + '. My account email: ' + me.user.email)}" rel="noopener">Message us on WhatsApp</a>.</p>` : ''}
      <p class="small">Paying means you accept the <a href="/legal.html?p=terms">terms</a> and <a href="/legal.html?p=refunds">refund policy</a>.</p></div></div></section>`;
  const cf = $('#code-form');
  if (cf) cf.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = cf.code.value.replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(code)) return inlineAlert($('#code-err'), 'An M-Pesa code has 10 letters and numbers, like SLK4H7XQ2P.');
    const { error } = await sb.from('payments').insert({ product: forP, mpesa_receipt: code });
    if (error) return inlineAlert($('#code-err'), error.code === '23505' ? 'That code has already been submitted.' : (error.message || 'Could not submit. Try again.'));
    flash('Thanks. The tutor will confirm your code and unlock ' + lbl + ', usually within a few hours.');
    location.reload();
  });
  if (location.hash === '#checkout') setTimeout(() => $('#checkout').scrollIntoView(), 50);
  if (last && last.status === 'pending') {
    const dest = forP === 'full' ? '/dashboard.html' : '/module.html?m=' + forP.slice(1);
    const note = $('.alert-info p');
    if (note) note.insertAdjacentHTML('beforeend', ' <span class="small">Keep this page open: it opens ' + e(lbl) + ' as soon as you\'re added.</span>');
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const [{ data: own }, { data: pay }] = await Promise.all([
        sb.from('purchases').select('product').eq('user_id', me.user.id),
        sb.from('payments').select('status').eq('id', last.id).maybeSingle(),
      ]);
      const got = (own || []).some((r) => r.product === forP || r.product === 'full');
      if (got) { clearInterval(timer); flash('You\'re in! ' + lbl + ' is unlocked, and you can join the members\' space.'); go(dest); }
      else if (pay && pay.status === 'rejected') { clearInterval(timer); location.reload(); }
    }, 5000);
  }
};

PAGES.legal = async () => {
  const p = ['terms', 'privacy', 'refunds'].includes(param('p')) ? param('p') : 'terms';
  const site = e(CFG.siteName), mail = e(pub.support_email || '');
  const byMail = mail ? ` by writing to ${mail}` : '', atMail = mail ? ` at ${mail}` : '';
  const pages = {
    terms: ['Terms of use', `<p>These terms apply to everyone who creates an account on ${site}.</p>
      <h2>What you get</h2><p>Paying unlocks the module(s) you chose: lessons, tutor videos, PDF and Word notes, practice exercises and quizzes, plus access to the members' space. The Full Course unlocks every module.</p>
      <h2>What we don't promise</h2><p>${site} teaches transcription skills. We do not offer jobs, guarantee that any platform will accept you, or guarantee any income. Your results depend on your practice, your test results and the platforms or clients you work with.</p>
      <h2>Your account</h2><p>Accounts are for one person. Don't share your login or re-share course videos and files; accounts that do may be closed without a refund.</p>
      <h2>Behaviour in the members' space</h2><p>Be respectful. No advertising, no selling or renting platform accounts, and no "registration fee" job offers. The tutor may remove anyone who breaks these rules.</p>
      <h2>Changes</h2><p>We may update lessons and materials to keep them current. We'll tell students about important changes in the members' space.</p>`],
    privacy: ['Privacy', `<p>We collect only what we need to run the course: your name, email, phone number, your password (stored securely by our login provider, Supabase), your payments and your course progress.</p>
      <ul><li>We use your phone number to match M-Pesa payments and to contact you about the course.</li><li>We don't sell your data or share it with advertisers.</li>
      <li>Payments are made through Safaricom M-Pesa; we never see your M-Pesa PIN.</li><li>You can ask us to correct or delete your data at any time${byMail}.</li></ul>
      <p>We handle personal data in line with Kenya's Data Protection Act, 2019.</p>`],
    refunds: ['Refunds', `<p>Because course materials can be viewed and downloaded as soon as a module is unlocked, payments are generally not refundable.</p><p>We will refund you in full if:</p>
      <ul><li>you were charged twice for the same thing, or</li><li>you paid but we could not unlock your access and could not fix it within 3 days.</li></ul>
      <p>To ask for a refund, contact us within 7 days of paying with your M-Pesa code${atMail}.</p>`],
  };
  const [t, html] = pages[p];
  document.title = t + ' · ' + CFG.siteName;
  main().innerHTML = `<section class="band"><div class="wrap narrow prose"><h1 class="pg-title">${e(t)}</h1>${html}</div></section>`;
};

/* ---------------- confirm a payment from the tutor's email link (needs the admin key) ---------------- */
PAGES.approve = async () => {
  const pid = Number(param('id')), tok = param('t') || '';
  let akey = '';
  const box = (inner) => { main().innerHTML = `<section class="band"><div class="wrap narrow"><div class="card form">${inner}</div></div></section>`; };
  const errText = (c) => (c === 'nokey' ? 'No admin key is set yet. Log in as the tutor to add them, and set a key in Tutor panel → Settings for next time.'
    : c === 'locked' ? 'Too many wrong keys for this link, so it is locked. Confirm this payment from the Tutor panel instead.'
    : c && c.startsWith('badkey:') ? `Wrong admin key. ${c.split(':')[1]} ${c.split(':')[1] === '1' ? 'try' : 'tries'} left for this link.`
    : 'This link doesn\'t match a payment. Open the "Add to Space" button from the payment email again, or use the Tutor panel.');
  if (!pid || tok.length < 32) return box('<h1 class="pg-title">Link not valid</h1><p>Open the "Add to Space" button from the payment email again.</p>');
  const askKey = (msg) => {
    box(`<h1 class="pg-title">Enter your admin key</h1><p>Enter your admin key to see this payment and add the student to the Space.</p>
      <form id="key-form"><div id="key-err"></div><label for="akey">Admin key</label>
      <input id="akey" name="akey" type="password" autocomplete="off" required>
      <button class="btn btn-full" type="submit">Continue</button></form>
      ${me.user && !me.admin ? `<div class="alert"><p>This browser is logged in as <strong>${e(me.user.email)}</strong>, which isn't the tutor account.</p></div>` : ''}
      <p class="small">Or <a href="/login.html?switch=1&next=${encodeURIComponent(location.pathname + location.search)}">log in as the tutor</a> to add them without the key. Forgot the key? Set a new one in <a href="/admin.html?tab=settings">Tutor panel → Settings</a>.</p>`);
    if (msg) inlineAlert($('#key-err'), msg);
    $('#akey').focus();
    $('#key-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      akey = $('#akey').value;
      const btn = ev.target.querySelector('button'); btn.disabled = true;
      const { data: p, error } = await sb.rpc('payment_by_token', { pid, tok, akey });
      if (error || !p) { btn.disabled = false; return inlineAlert($('#key-err'), 'Could not check the key. Try again.'); }
      if (p.error) return p.error.startsWith('badkey') ? askKey(errText(p.error)) : box(`<h1 class="pg-title">Can't open this payment</h1><p>${e(errText(p.error))}</p><p><a class="btn" href="/login.html?switch=1&next=${encodeURIComponent(location.pathname + location.search)}">Log in as the tutor</a></p>`);
      show(p);
    });
  };
  const show = (p) => {
    const who = p.email || 'This student';
    const ph = p.phone && p.phone.startsWith('254') ? '0' + p.phone.slice(3) : (p.phone || '-');
    const details = `<table class="tbl-a"><tbody>
      <tr><td>Name</td><td>${e(p.name || '-')}</td></tr><tr><td>Email</td><td>${e(p.email || '-')}</td></tr><tr><td>Phone</td><td class="mono">${e(ph)}</td></tr>
      <tr><td>Paid for</td><td>${e(label(p.product))}</td></tr><tr><td>Amount</td><td>${ksh(p.amount)}</td></tr>
      <tr><td>M-Pesa code</td><td class="mono"><strong>${e(p.code)}</strong></td></tr><tr><td>Sent</td><td>${e(new Date(p.created_at).toLocaleString('en-GB'))}</td></tr></tbody></table>`;
    const done = (st) => box(st === 'paid'
      ? `<h1 class="pg-title">Added to the Space</h1><p><strong>${e(who)}</strong> now has ${e(label(p.product))} and the members' space. They'll see it next time they open the site.</p>${details}<p><a class="btn" href="/space.html">Open the members' space</a></p>`
      : `<h1 class="pg-title">Payment rejected</h1><p>The code from <strong>${e(who)}</strong> was rejected. They'll be asked to check the SMS and try again.</p>${details}`);
    if (p.status !== 'pending') return done(p.status);
    box(`<h1 class="pg-title ap-title"><span class="ap-who">${e(who)}</span> subscribes to ${e(label(p.product))}</h1>
      <div class="alert alert-info"><p>Check code <strong class="mono">${e(p.code)}</strong> for ${ksh(p.amount)} in your M-Pesa messages before you confirm.</p></div>
      ${details}<div id="ap-err"></div>
      <p class="acts"><button class="btn" type="button" data-ok="1">Add to Space</button> <button class="btn btn-ghost" type="button" data-ok="0">Reject</button></p>`);
    main().querySelectorAll('[data-ok]').forEach((b) => b.addEventListener('click', async () => {
      const ok = b.dataset.ok === '1';
      if (!ok && !confirm('Reject the code from ' + who + '?')) return;
      main().querySelectorAll('[data-ok]').forEach((x) => { x.disabled = true; });
      const { data: r, error: err } = await sb.rpc('decide_by_token', { pid, tok, akey, approve: ok });
      if (err || !r || r.error) { inlineAlert($('#ap-err'), r && r.error ? errText(r.error) : 'Could not save. Try again.'); main().querySelectorAll('[data-ok]').forEach((x) => { x.disabled = false; }); return; }
      done(r.status);
    }));
  };
  if (me.admin) {
    const { data: p } = await sb.rpc('payment_by_token', { pid, tok, akey: '' });
    if (p && !p.error) return show(p);
    if (p && p.error === 'badlink') return box(`<h1 class="pg-title">Link not valid</h1><p>${e(errText('badlink'))}</p>`);
  }
  askKey('');
};

/* ---------------- tutor panel ---------------- */
PAGES.admin = async () => {
  if (!requireLogin()) return;
  if (!me.admin) {
    const { data: exists } = await sb.rpc('admin_exists');
    if (exists) { main().innerHTML = '<section class="band"><div class="wrap"><h1 class="pg-title">Not allowed</h1><p>This page is for the tutor only.</p></div></section>'; return; }
    main().innerHTML = `<section class="band"><div class="wrap narrow"><div class="card form"><h1 class="pg-title">Set up the tutor account</h1>
      <p>No tutor has been set yet. Make <strong>${e(me.user.email)}</strong> the tutor? This can only be done once.</p>
      <button class="btn" type="button" id="claim">Make me the tutor</button></div></div></section>`;
    $('#claim').addEventListener('click', async () => {
      const { data } = await sb.rpc('claim_admin');
      if (data) { flash('You are now the tutor. Welcome to the tutor panel.'); location.reload(); } else alert('Someone else is already the tutor.');
    });
    return;
  }
  const tabs = { overview: 'Overview', materials: 'Videos and notes', students: 'Students', payments: 'Payments', settings: 'Settings' };
  let tab = param('tab'); if (!tabs[tab]) tab = 'overview';
  const { data: pendingR } = await sb.from('payments').select('*').eq('status', 'pending').eq('method', 'manual').order('id');
  const pending = pendingR || [];
  const nameMap = async (ids) => {
    if (!ids.length) return {};
    const { data } = await sb.from('profiles').select('id,name,email,phone').in('id', [...new Set(ids)]);
    return Object.fromEntries((data || []).map((p) => [p.id, p]));
  };
  const phone0 = (p) => (p && p.startsWith('254') ? '0' + p.slice(3) : p || '');
  const shell = (inner) => {
    main().innerHTML = `<section class="band"><div class="wrap"><h1 class="pg-title">Tutor panel</h1>
      <nav class="tabs scroll">${Object.entries(tabs).map(([k, l]) => `<a href="/admin.html?tab=${k}" class="${k === tab ? 'on' : ''}">${e(l)}${k === 'overview' && pending.length ? ` (${pending.length})` : ''}</a>`).join('')}</nav>${inner}</div></section>`;
    document.querySelectorAll('table.stack').forEach((t) => {
      const heads = [...(t.tHead ? t.tHead.rows[0].cells : [])].map((c) => c.textContent.trim());
      t.querySelectorAll('tbody tr').forEach((r) => [...r.cells].forEach((c, i) => { if (!c.dataset.l && heads[i]) c.dataset.l = heads[i]; }));
    });
  };

  if (tab === 'overview') {
    const [{ data: st }, names] = await Promise.all([sb.rpc('admin_stats'), nameMap(pending.map((p) => p.user_id))]);
    const s = st || {};
    shell(`<div class="stats"><div><span>${s.students || 0}</span>accounts</div><div><span>${s.full || 0}</span>Full Course</div>
      ${CFG.singleModules.map((m) => `<div><span>${s['m' + m] || 0}</span>Module ${m} only</div>`).join('')}<div><span class="nowrap">${ksh(s.revenue || 0)}</span>confirmed payments</div></div>
      <h2 class="sec-h">Codes waiting for you to check</h2>
      ${!pending.length ? '<p class="empty">No M-Pesa codes waiting. When students submit a code it shows here: check it against your M-Pesa messages, then press Add to Space. You also get an email for each new code.</p>'
        : `<div class="scroll"><table class="tbl-a stack"><thead><tr><th>Student</th><th>For</th><th>Amount</th><th>M-Pesa code</th><th>Sent</th><th></th></tr></thead><tbody>
        ${pending.map((p) => { const n = names[p.user_id] || {}; return `<tr><td>${e(n.name)}<br><small>${e(n.email)} · ${e(phone0(p.phone))}</small></td><td>${e(label(p.product))}</td><td class="num">${ksh(p.amount)}</td>
          <td class="mono">${e(p.mpesa_receipt)}</td><td>${e(new Date(p.created_at).toLocaleString('en-GB'))}</td>
          <td class="acts"><button class="btn btn-sm" data-decide="${p.id}" data-ok="1">Add to Space</button> <button class="btn btn-sm btn-ghost" data-decide="${p.id}" data-ok="0">Reject</button></td></tr>`; }).join('')}</tbody></table></div>`}
      <p class="small">When a student pays you directly, open <a href="/admin.html?tab=students">Students</a>, find them and press + to unlock.</p>`);
    main().addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-decide]'); if (!b) return;
      b.disabled = true;
      const ok = b.dataset.ok === '1';
      const { error } = await sb.rpc('decide_payment', { pid: Number(b.dataset.decide), approve: ok });
      if (error) { alert(error.message); b.disabled = false; return; }
      flash(ok ? 'Added: the module is unlocked and they can use the members\' space.' : 'Payment rejected.'); location.reload();
    });
  }

  if (tab === 'materials') {
    const { data: all } = await sb.from('resources').select('*').order('module_id').order('sort').order('id');
    const list = all || [];
    shell(`<form class="card form up-form" id="res-form"><h2>Add a video, PDF or Word file</h2><div id="res-err"></div>
      <div class="grid2"><div><label for="r-mod">Module</label><select id="r-mod" name="module">${COURSE.map((x) => `<option value="${x.n}">Module ${x.n}: ${e(x.title)}</option>`).join('')}</select></div>
      <div><label for="r-title">Title students will see</label><input id="r-title" name="title" maxlength="160" required placeholder="How to set up oTranscribe"></div></div>
      <div class="grid2"><div><label for="r-file">Upload a file</label><input id="r-file" name="file" type="file" accept=".mp4,.webm,.mov,.m4v,.pdf,.doc,.docx,.mp3,.wav,.m4a,.ogg"><p class="hint">Files up to 50 MB. Free storage is 1 GB in total.</p></div>
      <div><label for="r-url">…or paste a link</label><input id="r-url" name="url" type="url" placeholder="https://youtu.be/…"><label for="r-kind" class="sr">Link type</label>
        <select id="r-kind" name="kind"><option value="video">Video link (YouTube, Vimeo, Google Drive)</option><option value="pdf">PDF link</option><option value="doc">Word file link</option></select></div></div>
      <p class="hint">Tip: put long videos on YouTube as <em>Unlisted</em> and paste the link. They load faster on mobile data and don't use your storage.</p>
      <button class="btn" type="submit">Add to module</button></form>
      ${COURSE.map((x) => { const l = list.filter((r) => r.module_id === x.n); return `<h2 class="sec-h" id="m${x.n}">Module ${x.n}: ${e(x.title)} <small>(${l.length})</small></h2>
        ${!l.length ? '<p class="empty">Nothing uploaded yet.</p>' : `<ul class="files files-admin">${l.map((r, n) => `<li>${fileIcon(r.file_path ? r.kind : r.kind === 'video' ? 'video' : 'link')}
          <span class="f-name">${e(r.title)}<small>${e(KINDS[r.kind] ? KINDS[r.kind].label : r.kind)} · ${r.file_path ? e(r.orig_name || '') + ' · ' + humanSize(r.size_bytes) : e((r.url || '').slice(0, 60))}</small></span>
          <span class="acts"><button class="btn btn-sm btn-ghost" data-move="${r.id}" data-dir="up"${n === 0 ? ' disabled' : ''} aria-label="Move up">↑</button>
          <button class="btn btn-sm btn-ghost" data-move="${r.id}" data-dir="down"${n === l.length - 1 ? ' disabled' : ''} aria-label="Move down">↓</button>
          <button class="btn btn-sm btn-danger" data-del="${r.id}">Delete</button></span></li>`).join('')}</ul>`}`; }).join('')}`);
    const f = $('#res-form');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errEl = $('#res-err'), m = parseInt(f.module.value, 10), title = f.title.value.trim(), url = f.url.value.trim(), file = f.file.files[0];
      if (!title) return inlineAlert(errEl, 'Give the item a title.');
      const sort = list.filter((r) => r.module_id === m).reduce((a, r) => Math.max(a, r.sort), 0) + 1;
      const b = $('button[type=submit]', f); b.disabled = true; b.textContent = file ? 'Uploading…' : 'Saving…';
      let row;
      if (file) {
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        const kind = Object.keys(KINDS).find((k) => KINDS[k].ext.includes(ext));
        if (!kind) { b.disabled = false; b.textContent = 'Add to module'; return inlineAlert(errEl, 'Allowed files: MP4/WebM/MOV video, PDF, Word (.doc/.docx), MP3/WAV audio.'); }
        if (file.size > 50 * 1024 * 1024) { b.disabled = false; b.textContent = 'Add to module'; return inlineAlert(errEl, 'That file is over 50 MB. Upload the video to YouTube as Unlisted and paste the link instead.'); }
        const rand = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
        const path = `m${m}/${rand}.${ext}`;
        const up = await sb.storage.from('materials').upload(path, file, { contentType: file.type || undefined, upsert: false });
        if (up.error) { b.disabled = false; b.textContent = 'Add to module'; return inlineAlert(errEl, 'Upload failed: ' + up.error.message); }
        row = { module_id: m, kind, title, file_path: path, orig_name: file.name.slice(0, 190), size_bytes: file.size, sort };
      } else if (url) {
        if (!/^https:\/\//i.test(url)) { b.disabled = false; b.textContent = 'Add to module'; return inlineAlert(errEl, 'Paste a full https:// link.'); }
        row = { module_id: m, kind: f.kind.value, title, url, sort };
      } else { b.disabled = false; b.textContent = 'Add to module'; return inlineAlert(errEl, 'Choose a file or paste a link.'); }
      const { error } = await sb.from('resources').insert(row);
      if (error) { b.disabled = false; b.textContent = 'Add to module'; return inlineAlert(errEl, error.message); }
      flash(file ? `Uploaded. Students with access to Module ${m} can see it now.` : 'Link saved.');
      location.href = '/admin.html?tab=materials#m' + m; location.reload();
    });
    main().addEventListener('click', async (ev) => {
      const del = ev.target.closest('[data-del]'), mv = ev.target.closest('[data-move]');
      if (del) {
        const r = list.find((x) => x.id === Number(del.dataset.del));
        if (!r || !confirm(`Delete “${r.title}”?`)) return;
        if (r.file_path) await sb.storage.from('materials').remove([r.file_path]);
        await sb.from('resources').delete().eq('id', r.id);
        flash('Deleted.'); location.reload();
      }
      if (mv) {
        const r = list.find((x) => x.id === Number(mv.dataset.move)); if (!r) return;
        const l = list.filter((x) => x.module_id === r.module_id), k = l.indexOf(r), j = mv.dataset.dir === 'up' ? k - 1 : k + 1;
        if (!l[j]) return;
        [l[k], l[j]] = [l[j], l[k]];
        await Promise.all(l.map((x, n) => sb.from('resources').update({ sort: n + 1 }).eq('id', x.id)));
        location.reload();
      }
    });
  }

  if (tab === 'students') {
    const qv = (param('q') || '').trim();
    let qry = sb.from('profiles').select('*').order('created_at', { ascending: false }).limit(qv ? 100 : 50);
    if (qv) { const safe = qv.replace(/[%,()]/g, ' ').trim(); const digits = qv.replace(/\D/g, '').replace(/^0/, ''); qry = qry.or(`name.ilike.%${safe}%,email.ilike.%${safe}%${digits ? `,phone.ilike.%${digits}%` : ''}`); }
    const { data: rows } = await qry;
    const ids = (rows || []).map((r) => r.id);
    const { data: purs } = ids.length ? await sb.from('purchases').select('user_id,product').in('user_id', ids) : { data: [] };
    const own = {}; (purs || []).forEach((p) => { (own[p.user_id] = own[p.user_id] || new Set()).add(p.product); });
    shell(`<form class="search" method="get"><input type="hidden" name="tab" value="students"><label for="sq" class="sr">Search students</label>
      <input id="sq" name="q" value="${e(qv)}" placeholder="Name, email or phone"><button class="btn btn-dark">Search</button></form>
      <div class="scroll"><table class="tbl-a stack"><thead><tr><th>Student</th><th>Phone</th><th>Joined</th><th>Has</th><th>Unlock / remove</th><th></th></tr></thead><tbody>
      ${(rows || []).map((r) => { const o = own[r.id] || new Set(); return `<tr><td>${e(r.name)}<br><small>${e(r.email)}</small></td><td class="nowrap">${e(phone0(r.phone))}</td>
        <td>${e((r.created_at || '').slice(0, 10))}</td><td>${o.size ? e([...o].map(label).join(', ')) : '<span class="muted">Nothing yet</span>'}</td>
        <td class="acts">${products().map((p) => `<button class="btn btn-sm ${o.has(p) ? 'btn-ghost' : ''}" data-uid="${r.id}" data-prod="${p}" data-has="${o.has(p) ? 1 : 0}">${o.has(p) ? '✓ ' : '+ '}${e(label(p))}</button>`).join(' ')}</td>
        <td><button class="btn btn-sm btn-ghost" data-reset="${e(r.email)}">Send password reset</button></td></tr>`; }).join('') || '<tr><td colspan="6" class="empty">No students found.</td></tr>'}
      </tbody></table></div>`);
    main().addEventListener('click', async (ev) => {
      const g = ev.target.closest('[data-prod]'), rs = ev.target.closest('[data-reset]');
      if (g) {
        const has = g.dataset.has === '1', p = g.dataset.prod;
        if (has && !confirm(`Remove ${label(p)} from this student?`)) return;
        g.disabled = true;
        const { error } = has ? await sb.from('purchases').delete().eq('user_id', g.dataset.uid).eq('product', p)
          : await sb.from('purchases').insert({ user_id: g.dataset.uid, product: p, via: 'tutor' });
        if (error) { alert(error.message); g.disabled = false; return; }
        flash((has ? 'Removed ' : 'Unlocked ') + label(p) + '.'); location.reload();
      }
      if (rs) {
        if (!confirm(`Email a password reset link to ${rs.dataset.reset}?`)) return;
        const { error } = await sb.auth.resetPasswordForEmail(rs.dataset.reset, { redirectTo: location.origin + '/reset.html' });
        alert(error ? 'Could not send: ' + error.message : 'Reset link sent. It can take a few minutes to arrive.');
      }
    });
  }

  if (tab === 'payments') {
    const { data: rows } = await sb.from('payments').select('*').order('id', { ascending: false }).limit(200);
    const names = await nameMap((rows || []).map((p) => p.user_id));
    shell(`<div class="scroll"><table class="tbl-a stack"><thead><tr><th>Date</th><th>Student</th><th>For</th><th>Method</th><th>Amount</th><th>Status</th><th>Receipt</th></tr></thead><tbody>
      ${(rows || []).map((p) => `<tr><td class="nowrap">${e(new Date(p.created_at).toLocaleString('en-GB'))}</td><td>${e((names[p.user_id] || {}).name)}</td><td>${e(label(p.product))}</td>
        <td>Code</td><td class="num">${ksh(p.amount)}</td><td><span class="pill pill-${e(p.status)}">${e(p.status)}</span></td><td class="mono">${e(p.mpesa_receipt)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No payments yet.</td></tr>'}
      </tbody></table></div>`);
  }

  if (tab === 'settings') {
    shell(`<form class="card form" id="set-form"><h2>Payments and contacts</h2><div id="set-err"></div>
      <div class="grid2"><div><label for="s-method">M-Pesa type</label><select id="s-method" name="pay_method">${['Send Money', 'Paybill', 'Till'].map((o) => `<option${(pub.pay_method || 'Send Money') === o ? ' selected' : ''}>${o}</option>`).join('')}</select></div>
      <div><label for="s-number">Phone, Paybill or Till number</label><input id="s-number" name="pay_number" class="mono" value="${e(pub.pay_number || '')}" placeholder="Leave empty to use WhatsApp only"></div></div>
      <div class="grid2"><div><label for="s-account">Paybill account number</label><input id="s-account" name="pay_account" class="mono" value="${e(pub.pay_account || 'ONLINEWORK')}"></div>
      <div><label for="s-name">Business name students see on M-Pesa</label><input id="s-name" name="pay_name" value="${e(pub.pay_name || '')}"></div></div>
      <div class="grid2"><div><label for="s-wa">Support WhatsApp number</label><input id="s-wa" name="support_whatsapp" value="${e(pub.support_whatsapp || '')}" placeholder="2547XXXXXXXX"></div>
      <div><label for="s-mail">Support email</label><input id="s-mail" name="support_email" type="email" value="${e(pub.support_email || '')}"></div></div>
      <button class="btn" type="submit">Save settings</button></form>
      <form class="card form" id="key-form"><h2>Admin key for email links</h2><div id="key-err"></div>
      <p class="small" id="key-status">Checking…</p>
      <p>Each payment email has an "Add to Space" button. The page it opens asks for this key, so a forwarded email can't approve anyone. It's stored scrambled: nobody can read it back, so keep it somewhere safe.</p>
      <div class="grid2"><div><label for="k1">New admin key</label><input id="k1" type="password" autocomplete="new-password" minlength="8" required></div>
      <div><label for="k2">Type it again</label><input id="k2" type="password" autocomplete="new-password" minlength="8" required></div></div>
      <button class="btn" type="submit">Save admin key</button></form>`);
    sb.rpc('admin_key_status').then(({ data }) => { $('#key-status').textContent = data ? 'An admin key is set (last changed ' + new Date(data).toLocaleString('en-GB') + ').' : 'No admin key set yet. Email links won\'t work until you set one.'; });
    $('#key-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const k1 = $('#k1').value, k2 = $('#k2').value;
      if (k1.length < 8) return inlineAlert($('#key-err'), 'Use at least 8 characters.');
      if (k1 !== k2) return inlineAlert($('#key-err'), 'The two keys don\'t match.');
      const { error } = await sb.rpc('set_admin_key', { new_key: k1 });
      if (error) return inlineAlert($('#key-err'), error.message);
      flash('Admin key saved.'); location.reload();
    });
    const f = $('#set-form');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const keys = ['pay_method', 'pay_number', 'pay_account', 'pay_name', 'support_whatsapp', 'support_email'];
      const res = await Promise.all(keys.map((k) => sb.from('public_settings').update({ value: f[k].value.trim() }).eq('key', k)));
      const bad = res.find((r) => r.error);
      if (bad) return inlineAlert($('#set-err'), bad.error.message);
      flash('Settings saved.'); location.reload();
    });
  }
};

/* ---------------- boot ---------------- */
(async () => {
  try { await Promise.all([loadMe(), loadPublic()]); } catch (_) { /* offline: render logged-out */ }
  renderNav(); renderFoot(); showFlash();
  if (PAGES[page]) {
    try { await PAGES[page](); }
    catch (err) { console.error(err); if (main()) main().insertAdjacentHTML('afterbegin', '<div class="flash flash-err" role="alert">Something went wrong loading this page. Refresh to try again.</div>'); }
  }
})();
})();
