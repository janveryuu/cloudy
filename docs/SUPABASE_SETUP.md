# Cloud sync setup (Supabase free tier, USD 0)

Accounts are optional. A build without these settings works fully offline and
the menu says cloud sync isn't available.

## 1. Project
1. Create a free project at supabase.com (any region near your users).
2. Apply `supabase/migrations/*` in order (SQL editor, or `supabase db push`).
3. Deploy `supabase/functions/delete-account` (`supabase functions deploy delete-account`).
4. Run `supabase/tests/rls.sql` in the SQL editor. It must print `RLS checks passed`.

## 2. Sign-in providers (both free)
- **GitHub**: Settings → Developer settings → OAuth Apps → New. Callback URL:
  `https://<project-ref>.supabase.co/auth/v1/callback`. Paste the client ID/secret into
  Supabase → Authentication → Providers → GitHub.
- **Google**: Google Cloud console → OAuth client (Web). Same callback URL. Paste into the Google provider.
- Authentication → URL Configuration → Redirect URLs, add:
  `http://127.0.0.1:47821/callback`, `http://127.0.0.1:47822/callback`, `http://127.0.0.1:47823/callback`

## 3. Build Cloudy with the project
Set before `tauri build` / `tauri dev` (only the **publishable/anon** key, never the service key):
```powershell
$env:CLOUDY_SUPABASE_URL = "https://<project-ref>.supabase.co"
$env:CLOUDY_SUPABASE_ANON_KEY = "<publishable key>"
```
In CI, store both as repository secrets.

## Notes
- Free projects pause after about a week with no traffic; un-pause from the dashboard.
- What syncs: game, wardrobe, farm, settings. Never: notes, clipboard, agent activity.
- The refresh token lives in Windows Credential Manager (`Cloudy / supabase-refresh`).
