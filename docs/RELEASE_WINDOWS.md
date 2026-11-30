# Releasing Cloudy on Windows

## Microsoft Store (recommended first)
No code-signing certificate needed: the Store signs the MSIX for you.

1. Register at https://partner.microsoft.com/dashboard (individual developer account; free for individuals since 2025).
2. Reserve the name "Cloudy" (or a variant if taken).
3. Open Product identity and copy `Package/Identity/Name`, `Publisher` (CN=...), `PublisherDisplayName`.
4. Build:
   ```powershell
   cd apps\desktop; npx tauri build; cd ..\..
   ./packaging/msix/build-msix.ps1 -IdentityName "<Name>" -Publisher "<CN=...>" -PublisherDisplayName "<Display>"
   ```
5. Upload `dist\Cloudy_<ver>_x64.msix`. In the submission notes, justify the restricted capabilities:
   - `runFullTrust`: desktop app (Tauri/WebView2).
   - `unvirtualizedResources`: Cloudy writes hook entries to `~/.claude`, `~/.codex`, `~/.gemini` and a bridge file in `%APPDATA%\Cloudy` that the agent CLIs must read.

## Local MSIX test
`./packaging/msix/build-msix.ps1 -SelfSign`, trust `dist\cloudy-dev.pfx` once (command printed by the script, admin), then double-click the .msix.

## Direct download (.exe / .msi outside the Store)
Unsigned installers trigger SmartScreen. Options:
- Azure Artifact Signing (formerly Trusted Signing): about USD 10/month, no hardware token, works with `signtool`. Needs identity validation.
- OV certificate from Certum/Sectigo etc.: about USD 200–400/year, ships on a hardware token.
Wire whichever into `bundle.windows.signCommand` in `tauri.conf.json`.
