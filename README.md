# NyoDriveDown

Chrome extension (Manifest V3) that downloads a whole Google Drive folder **file by file, no zip**, keeping the
folder structure. Built for very large folders: it scans recursively, queues every file, and lets Chrome stream
each one to disk, with pause, resume, retry and a progress panel.

**No setup needed:** by default NyoDriveDown works in **cookie mode**. It uses the Google account you are
already signed in to in Chrome, so there is no Google Cloud project and no sign-in window. If cookie mode ever
breaks (Google changes its pages), switch to **API mode** in Settings; that backup uses the official Drive
API and needs a one-time OAuth setup. Settings → **Diagnostics** shows which step fails.

- Setup (cookie mode: install and go; optional API mode): [SETUP.md](SETUP.md)
- Publish on the Chrome Web Store as an unlisted item (one-click install): [STORE-PUBLISHING.md](STORE-PUBLISHING.md)
- Manual test plan, including the checks that need a real Google account: [TEST-PLAN.md](TEST-PLAN.md)
- Design and file structure: [PLAN.md](PLAN.md)
- How to test each build stage: [TESTING-STAGES.md](TESTING-STAGES.md)

```powershell
npm install
npm run typecheck
npm test
npm run build      # writes the extension to dist/
```

Smoke tests in a real Chromium (see TESTING-STAGES.md): `node scripts/smoke/cookie-mode.mjs`,
`node scripts/smoke/cookie-panel.mjs`, and `node scripts/smoke/fdm-mode.mjs` after `npm run build`; the API-mode
stages run against `dist-e2e/`.

No access token or cookie is ever logged or stored by the extension. Cookie mode never reads cookies itself
(no `cookies` permission); Chrome attaches them to Google requests as it does for a Drive tab. Everything runs
locally in the browser; there is no server.

## Using alongside Free Download Manager (FDM 6)

FDM 6 does not support setting a different target subfolder per URL from a browser extension, CLI flag, `fdm://`
link, or single batch import. To keep your Drive folder structure intact:

- **Default (`Chrome` engine, recommended):** Preserves full subfolder structure, Cookie/API authentication, and
  resume/history tracking. You can raise **Parallel downloads** (`1–16`, default `3`) in Settings for faster
  multi-file batches. If FDM's Chrome extension intercepts and cancels Chrome downloads, NyoDriveDown detects the
  burst cancellation, pauses the queue to avoid double downloads or flattened folders, and reminds you to exclude
  `drive.usercontent.google.com`, `googleapis.com`, and `docs.google.com` in FDM's browser integration settings.
- **Optional (`FDM (per-folder link export)` engine in Settings):** Creates each matching local subfolder with a
  `_fdm_urls.txt` file inside (plus `_fdm_folders.txt` at the root) and shows one-click **Copy URLs** buttons per
  folder so you can paste each folder's links into FDM (**Menu → Paste links from clipboard**) into its matching
  subfolder. See [SETUP.md](SETUP.md#using-nyodrivedown-with-free-download-manager-fdm-6) for step-by-step setup.
