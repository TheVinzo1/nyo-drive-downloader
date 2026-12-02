# NyoDriveDown - plan

Chrome (Manifest V3) extension that scans a Google Drive folder, including every
subfolder, and downloads each file on its own, as-is, with the folder structure
kept. No zips, no server. Built for folders of 1-2 TB and up.

Product name: **NyoDriveDown**.

## Core design (fixed by the brief)

| Area | Decision |
|---|---|
| Auth | `chrome.identity.getAuthToken`, OAuth client type "Chrome Extension", scope `drive.readonly`. Fixed `"key"` in the manifest so the extension ID never changes. Fresh token before every file. Tokens are never logged or stored. |
| Scan | Drive v3 `files.list`, recursive, `pageSize=1000`, pagination, `supportsAllDrives`, `includeItemsFromAllDrives`, exact `fields` list from the brief. Shortcuts resolved. `X-Goog-Drive-Resource-Keys` for old link-shared files. |
| Download | One `chrome.downloads.download` per file: `alt=media` URL, `Authorization` header, `filename = Root/sub/file`, `conflictAction: "uniquify"`, `saveAs: false`. Chrome streams to disk, so size does not matter. |
| Queue | Persistent in `chrome.storage.local`. 3 parallel by default (1-8). Progress from `chrome.downloads.onChanged` plus `downloads.search` polling for bytes. `chrome.alarms` keeps the queue moving. Retry interrupted files 3 times with backoff and a new token. |
| UI | Side panel (scan, tree with checkboxes, filters, controls, progress, failed list, CSV report), Drive page button + right-click menu, settings. Dark UI, one accent. |

## Build order and commits

1. Scaffold + auth + scan (results logged to the service-worker console)
2. Single-file download
3. Queue + progress (pause / resume / retry / cancel)
4. Side panel UI
5. Drive page button + context menu
6. Settings
7. Edge cases (Windows-safe names, duplicates, Google Docs export, blocked files, quota, resume a batch)
8. Tests, TEST-PLAN.md, SETUP.md, final verification

Each stage gets a "How to test this stage" entry in `TESTING-STAGES.md`.

## File structure

```
nyo-drive-downloader/
  manifest.json              MV3 manifest (placeholder client_id, real "key")
  package.json  tsconfig.json  vitest.config.ts
  scripts/
    build.mjs                Vite JS API: background (ES), content (IIFE), side panel (HTML) + copy manifest/icons
    make-icons.mjs           SVG -> PNG icons (16/32/48/128)
    extension-id.mjs         manifest "key" -> extension ID
  assets/logo.svg            Logo source
  public/icons/*.png         Generated icons
  src/
    background/
      service-worker.ts      Wires messages, alarms, downloads events, context menu, side panel
      auth.ts                getToken / invalidate token (never logs it)
      drive-api.ts           Binds the Drive client to chrome.identity
      scan-runner.ts         Runs a scan, stores the result, reports progress
      queue-runtime.ts       Binds the queue to chrome.downloads / chrome.storage
      messages.ts            Message handlers (scan, start, pause, ...)
    content/
      content.ts             Mounts the floating panel on folder pages (watches SPA URL changes)
      panel.ts  panel-model.ts  panel.css   Shadow DOM panel, its logic (tabs, selection, status), its styles
    sidepanel/
      index.html  main.ts  dom.ts  style.css
    lib/
      types.ts               Shared types and message protocol
      drive-client.ts        files.list / files.get, paging, shortcuts, resource keys, backoff
      scanner.ts             Recursive scan with injected client
      sanitize.ts            Windows-safe names + path-length shortening + uniquify
      tree.ts                Selection tree, folder totals, filters (panel logic, unit tested)
      queue.ts               Queue state machine (injected storage/downloads/token)
      already-downloaded.ts  Match scan items against downloads.search results
      folder-link.ts         Parse folder IDs from Drive URLs
      settings.ts            Defaults + validation
      format.ts              Bytes, speed, ETA
      report.ts              CSV export
  tests/                     Vitest unit tests (sanitizer, scanner, queue, helpers)
  SETUP.md  TEST-PLAN.md  TESTING-STAGES.md  PLAN.md
```

## Decisions that stay inside the brief

- Scan runs in the service worker; the side panel polls it once a second, which keeps the worker awake while the panel is open.
- Pause stops starting new files and pauses running downloads; Resume resumes them, and any that cannot resume are restarted with a new token.
- `SERVER_FORBIDDEN` from Chrome carries no reason, so on that error the queue probes the URL once to read the Drive error reason (`downloadQuotaExceeded`, `exportSizeLimitExceeded`).

## Small additions to flag

- `unlimitedStorage` permission, so a queue of 100k+ files does not hit the 10 MB `storage.local` limit.
- "Top download folder" setting: empty means use the Drive folder's own name (exactly as the brief's `RootFolderName`).
