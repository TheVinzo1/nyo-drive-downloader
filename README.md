# Nyo Drive Assistant

Chrome extension (Manifest V3) that downloads a whole Google Drive folder **file by file, no zip**, keeping the
folder structure. Built for very large folders: it scans recursively, queues every file, and lets Chrome stream
each one to disk, with pause, resume, retry and a progress panel.

**No setup needed:** by default Nyo Drive Assistant works in **cookie mode**. It uses the Google account you are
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

Smoke tests in a real Chromium (see TESTING-STAGES.md): `node scripts/smoke/cookie-mode.mjs` and
`node scripts/smoke/cookie-panel.mjs` after `npm run build`; the API-mode stages run against `dist-e2e/`.

No access token or cookie is ever logged or stored by the extension. Cookie mode never reads cookies itself
(no `cookies` permission); Chrome attaches them to Google requests as it does for a Drive tab. Everything runs
locally in the browser; there is no server.
