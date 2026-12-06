# Online Work — transcribeke.online

Transcription course site for Kenya. Static pages on GitHub Pages, with logins, progress, payments and course content in Supabase.

- `index.html` … page shells; `assets/app.js` holds all the page logic
- `assets/config.js` — Supabase URL and publishable key (safe to be public: Row Level Security protects the data)
- `supabase/schema.sql` — tables, access rules and functions (run in the Supabase SQL editor)
- Lesson text and quizzes live only in the database, not in this repo.
- `.github/workflows/keepalive.yml` pings the free Supabase project daily so it doesn't pause.

Tutor setup: register on the site, open `/admin.html` and press **Make me the tutor** (works once). Then use **Settings** for M-Pesa and WhatsApp details.
