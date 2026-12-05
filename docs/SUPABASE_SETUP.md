# Cloud sync setup (Supabase free tier, USD 0)

**Status (2026-12-05):** project `jdnyrulszbymzeocsrgc` (Seoul, free). Migrations applied, RLS
checks pass, `delete-account` deployed, security advisor clean. URL and publishable key are baked
in via `apps/desktop/src-tauri/.cargo/config.toml` and set as GitHub variables.
**Left for the owner:** steps 2 below (GitHub/Google OAuth apps and redirect URLs), which need
the owner's own accounts. Until a provider is on, the app hides its sign-in button and offers
folder sync.

Accounts are optional. A build without these settings works fully offline and
the menu says cloud sync isn't available.

## 1. Project
1. Create a free project at supabase.com (any region near your users).
2. Apply `supabase/migrations/*` in order (SQL editor, or `supabase db push`).
3. Deploy `supabase/functions/delete-account` (`supabase functions deploy delete-account`).
4. Run `supabase/tests/rls.sql` in the SQL editor. It must print `RLS checks passed`.

## 2. Sign-in providers (both free)
- **GitHub**: Settings → Developer settings → OAuth Apps → New. Callback URL:
  `https://jdnyrulszbymzeocsrgc.supabase.co/auth/v1/callback`. Paste the client ID/secret into
  Supabase → Authentication → Providers → GitHub.
- **Google**: Google Cloud console → OAuth client (Web). Same callback URL. Paste into the Google provider.
- Authentication → URL Configuration → Redirect URLs, add:
  `http://127.0.0.1:47821/callback`, `http://127.0.0.1:47822/callback`, `http://127.0.0.1:47823/callback`

## 3. Build Cloudy with the project
Already done in `.cargo/config.toml`. To point a build elsewhere, set before `tauri build` / `tauri dev` (only the **publishable/anon** key, never the service key):
```powershell
$env:CLOUDY_SUPABASE_URL = "https://<project-ref>.supabase.co"
$env:CLOUDY_SUPABASE_ANON_KEY = "<publishable key>"
```
In CI, store both as repository secrets.

## Notes
- Free projects pause after about a week with no traffic; un-pause from the dashboard.
- What syncs: game, wardrobe, farm, settings. Never: notes, clipboard, agent activity.
- The refresh token lives in Windows Credential Manager (`Cloudy / supabase-refresh`).
