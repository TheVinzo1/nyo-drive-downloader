# Nyo Drive Assistant - how to test each build stage

Each stage was committed on its own, so you can check out a stage's commit and test it.
For first-time setup (loading the extension, optional Google Cloud) see `SETUP.md`.

Stages 1 to 7 were built in API mode. Since v0.2 the default is cookie mode (stage 9), so to repeat those
stages exactly, first switch to API mode in the service worker console: `await nyo.setMode("api")`
(back with `await nyo.setMode("cookie")`). The console helpers below work in both modes.

Automated checks that apply to every stage:

```powershell
npm install
npm run typecheck
npm run build
npm test
```

## Stage 1 - Auth + scan (results are logged)

What exists: sign-in with Google, and a recursive folder scan. There is no UI yet.

How to test:

1. `npm run build`, then load `dist/` at `chrome://extensions` (Developer mode -> Load unpacked).
2. On the extension's card click the blue **service worker** link. A DevTools window opens on the Console tab.
3. Paste this (use your own folder link) and press Enter:
   ```js
   await nyo.scan("https://drive.google.com/drive/folders/YOUR_FOLDER_ID")
   ```
4. The first time, Google's sign-in window opens. Pick your account and allow access.
5. You should see a table of the first 50 files (path, size, kind) and a summary such as
   `{ files: 120, blocked: 0, skipped: 3 }`. A line `[Nyo Drive Assistant] scan done: ...` is also logged.
6. Check: file count matches Drive, subfolders are included, no access token appears anywhere in the console.
7. Try a bad link: `await nyo.scan("hello")` -> "That does not look like a Google Drive folder link."

## Stage 2 - Single-file download

What exists: one Chrome download per file, with the Drive token in an `Authorization` header and the
file saved to `<Chrome download folder>/<Root>/<sub>/<file>`. Still no UI.

How to test:

1. `npm run build`, reload the extension at `chrome://extensions` (circular arrow on its card).
2. Open the service worker console again and scan a small folder: `await nyo.scan("<folder link>")`.
3. Download one file. Match on the end of its path, e.g. a file called `photo.jpg` in a subfolder `Day 1`:
   ```js
   await nyo.downloadOne("Day 1/photo.jpg")
   ```
4. The console prints `{ downloadId: .., state: "complete" }`.
5. Open your Chrome download folder: the file is at `<Root folder name>/Day 1/photo.jpg`, same size as in Drive,
   and it opens normally (not a zip, not renamed).
6. Run the same command again: Chrome saves `photo (1).jpg` (conflictAction "uniquify").
7. Try a big file (a few GB): it streams to disk and does not load into memory.

## Stage 3 - Queue and progress

What exists: a persistent download queue (3 parallel by default), progress from `chrome.downloads`,
Pause / Resume / Cancel / Retry failed, retries with a new token, Drive quota detection.
Still driven from the console; the side panel comes in stage 4.

How to test (service worker console, after `await nyo.scan("<folder link>")`):

1. `await nyo.queue("start")` -> `{ ok: true, queued: N, skipped: 0 }`. Files start downloading, 3 at a time.
2. `await nyo.queue("status")` shows counts, speed, ETA and the active files. Run it a few times.
3. `await nyo.queue("pause")`: running downloads pause and no new file starts. `status` shows `runState: "paused"`.
4. `await nyo.queue("resume")`: they continue.
5. Switch Wi-Fi off for ~20 seconds and on again: affected files are retried (status text says
   `retrying (1/3)`), each with a new token, and finish.
6. `await nyo.queue("cancel")`: everything stops; `counts.cancelled` shows the rest.
7. Failed files: `await nyo.queue("retry-failed")` puts them back.
8. Close the browser while a batch runs, open it again, wait up to 30 seconds: the queue carries on
   (open the service worker console and run `await nyo.queue("status")`).

## Stage 4 - Side panel

What exists: the real interface. Click the Nyo Drive Assistant toolbar icon and the side panel opens on the right.

How to test:

1. Click the toolbar icon. The panel opens (title "Nyo Drive Assistant").
2. Paste a link that is not a folder (for example `hello`) and press Scan: a plain error appears.
3. Paste a Drive folder link, press Scan. You see the folder name, total size, file and folder counts, a
   coloured bar per type (videos, images, documents, other) and notes (blocked by owner, not downloadable,
   renamed because of duplicate names).
4. Use the filters (All / Videos only / Images only / Min size) and the checkboxes in the tree (a folder
   checkbox selects everything inside). The footer shows how many files and how much space they need.
5. Press Start, read the confirmation, press Start download. Progress shows percent, bytes, speed, ETA,
   Done / Active / Waiting / Failed counters, the files running now and the failed ones with a reason.
6. Pause, Resume, Cancel, Retry failed, Export report (CSV) all work. Close and reopen the panel while a
   batch runs: progress is still there.
7. Settings (top right) shows parallel downloads, keep structure, Google Docs handling, skip downloaded,
   top folder name.

Automated check: `npm run build:e2e && node scripts/smoke/stage4-panel.mjs` drives the panel in a real
Chromium against a fake Drive server and saves screenshots to `/tmp/nyo-shots`.

## Stage 5 - Drive page panel entry and right-click menu

What exists: the Nyo Drive Assistant panel on every Drive folder page (see Stage 8), and a right-click menu entry
"Download folder with Nyo Drive Assistant (no zip)" on folder links.

How to test:

1. Open `https://drive.google.com/drive/my-drive`: no panel (you are not inside a folder).
2. Open any folder: the panel appears. Click into another folder, then back out to My Drive: the panel
   follows (it shows only inside folders, also with `/drive/u/1/folders/...` account paths).
3. Right-click a folder link (for example in an email or a Doc) and choose the Nyo Drive Assistant entry, or
   right-click on the page of an open folder: the side panel opens and scans.

Automated check: `npm run build:e2e && NYO_E2E=1 node scripts/smoke/stage5-button.mjs`.

## Stage 8 - Floating panel on the Drive page

What exists: a collapsible dark panel (Shadow DOM, so Drive's CSS cannot reach it) with Scan folder, type tabs,
a checklist window, Download selected, `x / N files` progress with speed and ETA, Pause/Resume/Cancel and a
link that opens the side panel. It talks to the same background queue as the side panel, so both stay in sync.

How to test: follow Test 11 in `TEST-PLAN.md`.

Automated check: `npm run build:e2e && NYO_E2E=1 node scripts/smoke/stage8-floating-panel.mjs`
(needs a display; on a server use `xvfb-run -a`). Logic is covered by `tests/panel-model.test.ts`.
The same panel in cookie mode is checked by `scripts/smoke/cookie-floating-panel.mjs` (stage 9).

## Stage 6 - Settings

What exists: Settings screen (top right of the panel): parallel downloads (1-8), keep folder structure,
Google Docs/Sheets/Slides handling (skip / export as Office / export as PDF), skip already downloaded,
top download folder name. Settings are kept in `chrome.storage.local`.

How to test:

1. Open Settings, change a value, close and reopen the panel (or restart Chrome): the value is still there.
2. Parallel downloads is applied immediately, even in the middle of a batch (watch "Downloading now").
3. Turn "Keep folder structure" off, scan again: every file lands directly in the top folder, duplicate names
   get ` (2)`.
4. Set "Google Docs" to Office, scan a folder that has a Doc: it is saved as `.docx`.
5. Type a "Top download folder name" such as `MyBackup`, scan, start: files land in `Downloads/MyBackup/...`.
6. Download a folder, then download it again with "Skip already downloaded" on: the second run says the files
   are skipped (same name and size already on disk).

Structure, Docs and top-folder settings apply on the next scan. Parallel downloads applies right away.

Automated check: `NYO_E2E=1 node scripts/smoke/stage6-settings.mjs` (after `npm run build:e2e`).

## Stage 7 - Edge cases

What exists and where it is checked:

| Case | Behaviour | Checked by |
| --- | --- | --- |
| File the owner blocked from downloading | API mode: listed under "blocked by owner", never attempted. Cookie mode cannot see this before downloading: the file fails with "No access, or the owner turned off downloads" and nothing is saved | scanner test, stage 4 script, cookie-mode script |
| Shortcuts | Resolved to the target once, loops are cut | scanner test |
| Duplicate names in one folder | Second file becomes `name (2).ext` | sanitize/scanner tests, stage 6 script |
| Illegal characters, very long paths | Cleaned / shortened (extension kept, 240 chars max) | sanitize tests |
| Google Docs bigger than 10 MB | API mode: reported as "too large to export", others go on. Cookie mode exports through docs.google.com, which has no documented 10 MB limit | queue test |
| Web page instead of the file (cookie mode) | Detected when the download completes, deleted, classified (virus-scan → retry with "Download anyway" link, sign-in → queue pauses, quota, no access) | queue tests, cookie-mode script |
| Unknown sizes (cookie mode) | Shown as `?`, min-size filter keeps them, progress counts files, size filled from Chrome | tree/queue tests, cookie-panel script |
| Daily download quota | Marked "quota", panel explains to wait and press Retry failed | queue test, stage 3 script |
| Network drops | Retried 3 times with growing delay and a fresh token | queue tests, stage 3 script |
| Token expires mid batch | New token on every file start, forced refresh after a 401 | queue test |
| Disk full | Whole queue pauses with a message, Resume continues | queue test |
| Chrome or the service worker restarts | Queue is restored and matched against `chrome.downloads` | queue reconcile tests |
| Re-running a folder | Files already on disk with the same size are skipped (cookie mode: same name and folder) | already-downloaded tests, stage 6 and cookie-mode scripts |
| Huge folders (100k files) | Scanner pages 1000 at a time, queue keeps a cursor instead of rescanning | scanner/queue tests |

How to test by hand: follow `TEST-PLAN.md`.

## Stage 9 - Cookie mode (default) and diagnostics

What exists: no-setup cookie mode (scan through `embeddedfolderview`, downloads through
`drive.usercontent.google.com` with Chrome's own cookies), API mode as a backup under Settings → Connection,
a Diagnostics section in Settings, and "Run diagnostics" / "Use API mode" buttons when cookie mode fails, in the
side panel and in the floating panel on the Drive page. Two non-silent suggestions (never an automatic switch,
because API mode needs setup):

- a folder lists a cap-like count (exactly 50, or 100, 200, ...): Drive's folder page may have stopped there,
  so the panel suggests API mode for that folder;
- three or more files fail with the same error in cookie mode (not quota, not "file not found"): the panel
  suggests diagnostics and API mode.

How to test:

1. Be signed in to drive.google.com in the Chrome profile. Reload the extension.
2. Service worker console: `await nyo.diagnose("<folder link>", true)` prints the step-by-step report
   (the `true` also tries one real Chrome download and deletes it again).
3. `await nyo.scan("<folder link>")`: sizes are `0` with `sizeUnknown: true` in cookie mode; then
   `await nyo.queue("start")` and `await nyo.queue("status")` as in stage 3.
4. In the side panel and the floating panel: sizes show as `?`, progress counts files, Settings → Diagnostics
   shows PASS/FAIL per step.
5. Sign out of Google and scan: the error offers Run diagnostics and Use API mode (both panels).
6. With a `/drive/u/<n>/` link, the listing asks `embeddedfolderview?...&authuser=<n>` first; if that page has
   no file list it also tries `/u/<n>/embeddedfolderview` before failing. A failure names, without file names,
   what each page was (HTTP status, content type, size, a generic title, markers such as a sign-in link).
7. Settings → Diagnostics → **Save listing page** (also under a "without a file list" scan error) saves
   `nyo-drive-assistant-listing-page-<time>.html`: the raw page(s) with scripts, cookies, e-mail addresses, tokens and
   hidden form values removed. It still contains file names, and the panel says so.

Automated checks (production build, real Google URLs resolved to a local HTTPS fake with
`--host-resolver-rules`, a SameSite=Lax session cookie, third-party cookies blocked):

```bash
npm run build
node scripts/smoke/cookie-mode.mjs     # diagnostics, scan, queue, virus-scan page, quota, no access, pause/resume, re-run skip,
                                       # a folder only account /u/2/ sees (both link forms, /u/2/ fallback)
node scripts/smoke/cookie-panel.mjs    # side panel walkthrough incl. Save listing page, records a video (OUT=...) and screenshots (SHOTS=...)
node scripts/smoke/cookie-floating-panel.mjs  # floating panel on a Drive page: "?" sizes, download, the 100-item
                                              # and repeated-failure suggestions, signed out, Use API mode (video)
```

History, filters, folder selection and notifications (stage 10), same fake Google:

```bash
npm run build
node scripts/smoke/history-filters-panel.mjs    # side panel: type chips, name search (regex characters are literal), size limits and
                                                # "leave out unknown sizes", folder Exclude and indeterminate boxes, history card,
                                                # Retry failed (same batch / new linked batch), Open in Chrome downloads, Clear history,
                                                # one notification per batch and none with the setting off (video, screenshots)
node scripts/smoke/history-filters-floating.mjs # the same in the page panel: More filters, Files/Folders view, Exclude, history window
node scripts/smoke/history-restart.mjs          # kills Chrome while a big file downloads, restarts the same profile: batch is
                                                # Interrupted, Resume finishes it, finished files are not requested again
node scripts/smoke/date-filter.mjs              # modified-date filter (only when dates are known: API mode) in both panels
node scripts/smoke/perf-100k.mjs                # 100,000 files: filter, search, folder exclude and list views stay under ~0.2 s
```

The notification smoke records what the service worker asks Chrome to show (`chrome.notifications.create`);
headless Chrome draws nothing, so how the message looks and what clicking it does is only in `TEST-PLAN.md`
(tests 12 to 15).

What these cannot prove: how real Google answers (folder size limits, shared drives, quota pages,
multi-account). Those are the "real-Google unknown" tests in `TEST-PLAN.md`.
