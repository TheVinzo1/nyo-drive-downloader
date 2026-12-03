# Chrome Web Store listing text (copy and paste)

Everything in the code blocks is meant to be pasted into the Developer Dashboard as is.

> Updated for v0.2 (cookie mode is the default, OAuth "API mode" is an optional backup). The permission blocks in
> section 5 match `manifest.json` exactly; `tests/manifest.test.ts` and `npm run package` check the host permissions.

## 1. Title (max 75 characters)

```
Nyo Drive Assistant - Google Drive folder downloader (no zip)
```

## 2. Short description / summary (max 132 characters)

```
Download a whole Google Drive folder file by file. No zips, folder structure kept, pause and resume.
```

## 3. Detailed description

```
Nyo Drive Assistant downloads a whole Google Drive folder file by file, without zip files, and keeps your folder structure.

Built for big folders (hundreds of GB or more) where Drive's own "download as zip" fails or takes forever.

NO SETUP: it uses the Google account you are already signed in to in Chrome. No extra sign-in, no Google Cloud project.

HOW IT WORKS
1. Open a Drive folder: a small Nyo Drive Assistant panel appears at the bottom right. Press "Scan folder" (or paste a folder link into the side panel).
2. Nyo Drive Assistant scans the folder and all its subfolders and shows the files with checkboxes and type tabs.
3. Untick what you do not need, check that your disk has enough space, press "Download selected".
4. Chrome saves every file into your normal download folder, in sub-folders that match your Drive folders.

FEATURES
- No zips: every file is downloaded on its own, so one problem file never ruins the rest
- Folder structure is kept (Windows-safe file names, duplicate names handled)
- Handles very large folders: the queue is saved, so you can close the panel and carry on
- Pause, resume, cancel and "Retry failed"
- Filters: videos only, images only, minimum size
- Skips files that are already on your disk
- Built-in diagnostics: if something does not work, it tells you which step failed
- Optional "API mode" (official Google Drive API with your own OAuth client) as a backup
- Google Docs, Sheets and Slides can be exported as Office files or PDF, or skipped
- CSV report of every file and its result
- Right-click a Drive folder link to download it
- No server, no analytics, no tracking: everything runs inside your browser

PRIVACY
Nyo Drive Assistant talks only to Google (Drive). It never reads or stores your Google cookies or password: Chrome attaches your existing Google session to the requests, exactly as for a Drive tab. Nothing is sent to the developer or to anyone else. Settings and the queue are kept on your computer only. It only reads: it cannot change or delete anything in your Drive.

NOTES
- Needs to be signed in to Google Drive in Chrome with an account that can see the folder.
- File sizes appear as each file starts downloading (Drive's folder page does not show them).
- Google limits very heavy downloads per file and per day. If a file is blocked, wait and press "Retry failed".
- Nyo Drive Assistant is an independent tool and is not affiliated with Google. "Google Drive" is a trademark of Google LLC.
```

## 4. Single purpose (Privacy practices tab)

```
Nyo Drive Assistant has one purpose: it downloads the files of a Google Drive folder (including subfolders) to the user's computer one file at a time, keeping the folder structure. Its two connection modes (the browser's existing Google Drive session by default, or the Google Drive API as an optional backup) serve only this purpose.
```

## 5. Permission justifications (Privacy practices tab)

One block per permission. Paste each into its own field. Names match `manifest.json`; delete blocks for permissions that
no longer exist and add blocks for new ones.

**identity**
```
Used only by the optional "API mode" (Settings > Connection), a backup for when the default mode cannot read a folder. In API mode the user signs in with chrome.identity.getAuthToken, read-only drive.readonly scope, and the token is used only for requests to Google's Drive API. It is never stored or logged by the extension. The default mode does not use this permission.
```

**downloads**
```
Core feature. The extension calls chrome.downloads.download for every file of the chosen Drive folder, with the sub-folder path as the file name so the folder structure is kept, and uses chrome.downloads events and search to show progress, pause, resume and retry.
```

**storage**
```
Stores the user's settings, the current download queue and the last folder scan in chrome.storage.local, so a download survives closing the side panel or restarting the browser. Nothing leaves the device.
```

**unlimitedStorage**
```
A folder can contain more than a hundred thousand files. The saved queue and scan result for such a folder are larger than the default 10 MB chrome.storage.local quota, so unlimitedStorage prevents the queue from failing on very large folders. The data stays on the user's device.
```

**sidePanel**
```
The user interface (folder link box, file tree, progress, settings) is shown in Chrome's side panel so it stays open next to the Drive page while files download.
```

**contextMenus**
```
Adds a right-click item, "Download folder with Nyo Drive Assistant (no zip)", on Google Drive folder links and folder pages, which opens the side panel with that folder.
```

**alarms**
```
A repeating alarm (every 30 seconds, only while a download is running) wakes the extension's background service worker so the queue keeps starting the next files and updating progress. The alarm is removed when the queue is idle.
```

**notifications**
```
Shows one desktop notification when a folder download finishes (or stops because of an error such as a full disk), with the number of files downloaded and failed. It is the only way to tell the user about a download that ran for an hour while they worked in another window. It shows only text the extension wrote itself, and the user can turn it off in Settings.
```

**Host permission: https://drive.google.com/\***
```
Default mode: reads the list of files in the folder the user chose from Drive's folder page (drive.google.com/embeddedfolderview) using the user's existing Drive session, and checks that the user is signed in. Also shows the Nyo Drive Assistant panel on Google Drive folder pages (content script, which only reads the page address) and recognises Drive folder links for the right-click menu. It does not change any Drive content.
```

**Host permission: https://drive.usercontent.google.com/\***
```
Default mode: Google Drive serves file downloads from this host (drive.usercontent.google.com/download). The extension checks the first byte of a download link to find out the file size or whether Google answered with a warning page (virus-scan warning for large files, quota, sign-in) instead of the file, so it can follow the warning's "Download anyway" link or report the problem.
```

**Host permission: https://docs.google.com/\***
```
Default mode: Google Docs, Sheets and Slides have no file to download; if the user enables it in Settings, the extension exports them as .docx/.xlsx/.pptx or PDF through docs.google.com/.../export.
```

**Host permission: https://\*.googleusercontent.com/\***
```
Google redirects Docs exports (and some downloads) to a googleusercontent.com address. The extension follows that redirect when it checks an export link, to tell a real file from an error page.
```

**Host permission: https://www.googleapis.com/\***
```
Optional API mode only: calls the Google Drive API on www.googleapis.com to list the files in the chosen folder and to download file contents. Not used in the default mode.
```

**Remote code**
```
No, I am not using remote code. All JavaScript is packaged inside the extension.
```

## 6. Data usage (Privacy practices tab)

- The extension handles Drive file metadata (names, types, folder structure) and, in the optional API mode, a Google sign-in token. In the default mode it makes requests to Google with the browser's existing Google session; it never reads, stores or transmits cookies itself (it has no `cookies` permission). Nothing is transmitted to the developer or any third party; all network traffic goes to Google.
- Suggested checkboxes: **Authentication information** (requests are authenticated with the user's Google session or, in API mode, an OAuth token) and **Website content** (it reads the file list from Drive's folder page). Leave the other data types unticked. This is a judgement call; declaring more is safer than declaring less.
- Tick all three certifications ("I do not sell...", "I do not use or transfer...", "I do not use or transfer... for creditworthiness or lending").
- Privacy policy URL: the hosted copy of `PRIVACY.md` (see STORE-PUBLISHING.md, "Host the privacy policy").

## 7. Test instructions (Distribution tab, "Test instructions")

```
No account or setup is needed beyond being signed in to Google in Chrome. To test:
1. Sign in to https://drive.google.com with any Google account.
2. Open a Drive folder that has a few files (any folder you own, or a public folder shared as "Anyone with the link").
3. The Nyo Drive Assistant panel appears at the bottom right of the Drive page. Press "Scan folder", then "Download selected". The files are saved one by one into the Chrome download folder, in a sub-folder named after the Drive folder.
4. The toolbar icon opens the side panel with the same scan, a Settings page, and Settings > Diagnostics, which checks each step and reports which one fails.
The optional "API mode" (Settings > Connection) needs the developer's own Google Cloud OAuth client and is not needed for testing. No data is collected, there is no server and no remote code.
```

## 8. Other listing fields

| Field | Value |
| --- | --- |
| Category | Productivity (Tools) |
| Language | English |
| Official URL / Homepage URL | leave empty (or your GitHub repo URL) |
| Support URL | your GitHub repo's Issues page, or leave empty |
| Contact email | your Gmail (must be verified in the dashboard) |
| Icon | `store-assets/icon-128.png` (128x128) |
| Screenshots | the five files in `store-assets/screenshots/` (1280x800). At least 1, up to 5 |
| Small promo tile | `store-assets/promo-small-440x280.png` (440x280) |
| Marquee promo tile (1400x560) | not needed |
| Promo video | none |

Note on the screenshots: they are real screenshots of the side panel, taken against the local fake Drive used by the
smoke tests (folder "Test Folder", files like `big.bin`), in API mode (exact sizes shown). That is fine for the Store.
In the default cookie mode sizes show as "?" until download; consider adding a cookie-mode screenshot. Re-create them
with `npm run build:e2e` then `npm run store-assets` if the interface changes.
