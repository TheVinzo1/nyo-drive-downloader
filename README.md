# NyoDriveDown

Chrome extension (Manifest V3) that downloads a whole Google Drive folder **file by file, no zip**, keeping the
folder structure. Built for very large folders: it scans recursively, queues every file, and lets Chrome stream
each one to disk, with pause, resume, retry and a progress panel.

- Beginner setup (Google Cloud, OAuth, load into Chrome): [SETUP.md](SETUP.md)
- Manual test plan: [TEST-PLAN.md](TEST-PLAN.md)
- Design and file structure: [PLAN.md](PLAN.md)
- How to test each build stage: [TESTING-STAGES.md](TESTING-STAGES.md)

```powershell
npm install
npm run typecheck
npm test
npm run build      # writes the extension to dist/
```

No access token is ever logged or stored. Everything runs locally in the browser; there is no server.
