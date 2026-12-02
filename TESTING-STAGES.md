# NyoDriveDown - how to test each build stage

Each stage was committed on its own, so you can check out a stage's commit and test it.
For first-time setup (Google Cloud, loading the extension) see `SETUP.md`.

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
   `{ files: 120, blocked: 0, skipped: 3 }`. A line `[NyoDriveDown] scan done: ...` is also logged.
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
