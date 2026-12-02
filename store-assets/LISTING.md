# Chrome Web Store listing text (copy and paste)

Everything in the code blocks is meant to be pasted into the Developer Dashboard as is.

> RE-CHECK after the "Cookie mode" change merges: sections 4 (single purpose), 5 (permissions), 6 (data usage) and the
> description lines about Google sign-in may change. Each permission is its own small block so it is easy to edit,
> add or delete. See STORE-PUBLISHING.md, "Re-check after Cookie mode".

## 1. Title (max 75 characters)

```
NyoDriveDown - Google Drive folder downloader (no zip)
```

## 2. Short description / summary (max 132 characters)

```
Download a whole Google Drive folder file by file. No zips, folder structure kept, pause and resume.
```

## 3. Detailed description

```
NyoDriveDown downloads a whole Google Drive folder file by file, without zip files, and keeps your folder structure.

Built for big folders (hundreds of GB or more) where Drive's own "download as zip" fails or takes forever.

HOW IT WORKS
1. Open a Drive folder and click the "Download folder (no zip)" button, or paste a folder link into the side panel.
2. NyoDriveDown scans the folder and all its subfolders and shows the total size and a tree with checkboxes.
3. Untick what you do not need, check that your disk has enough space, press Start.
4. Chrome saves every file into your normal download folder, in sub-folders that match your Drive folders.

FEATURES
- No zips: every file is downloaded on its own, so one problem file never ruins the rest
- Folder structure is kept (Windows-safe file names, duplicate names handled)
- Handles very large folders: the queue is saved, so you can close the panel and carry on
- Pause, resume, cancel and "Retry failed"
- Filters: videos only, images only, minimum size
- Skips files that are already on your disk with the same name and size
- Google Docs, Sheets and Slides can be exported as Office files or PDF, or skipped
- CSV report of every file and its result
- Right-click a Drive folder link to download it
- No server, no analytics, no tracking: everything runs inside your browser

PRIVACY
NyoDriveDown talks only to Google's Drive API. Your files and your sign-in token are never sent to the developer or to anyone else. Settings and the queue are kept on your computer only. Read-only access: the extension cannot change or delete anything in your Drive.

NOTES
- Needs a Google account that can see the folder.
- Google limits very heavy downloads per file and per day. If a file is blocked, wait and press "Retry failed".
- NyoDriveDown is an independent tool and is not affiliated with Google. "Google Drive" is a trademark of Google LLC.
```

## 4. Single purpose (Privacy practices tab)

```
NyoDriveDown has one purpose: it downloads the files of a Google Drive folder (including subfolders) to the user's computer one file at a time, keeping the folder structure.
```

## 5. Permission justifications (Privacy practices tab)

One block per permission. Paste each into its own field. Names match `manifest.json`; delete blocks for permissions that
no longer exist and add blocks for new ones.

**identity**
```
Lets the user sign in with their Google account (chrome.identity.getAuthToken) so the extension can read the Drive folder they ask to download, using the read-only drive.readonly scope. The token is used only for requests to Google's Drive API and is never stored or logged by the extension.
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
Adds a right-click item, "Download folder with NyoDriveDown (no zip)", on Google Drive folder links and folder pages, which opens the side panel with that folder.
```

**alarms**
```
A repeating alarm (every 30 seconds, only while a download is running) wakes the extension's background service worker so the queue keeps starting the next files and updating progress. The alarm is removed when the queue is idle.
```

**Host permission: https://www.googleapis.com/\***
```
The extension calls the Google Drive API on www.googleapis.com to list the files in the chosen folder and to download file contents. It contacts no other server.
```

**Host permission: https://drive.google.com/\***
```
Used to add the "Download folder (no zip)" button on Google Drive folder pages (content script) and to recognise Drive folder links for the right-click menu. The script only reads the page address and adds one button; it does not read or change any Drive content.
```

**Remote code**
```
No, I am not using remote code. All JavaScript is packaged inside the extension.
```

## 6. Data usage (Privacy practices tab)

- The extension handles the user's Google sign-in token and Drive file metadata, but it does not transmit them to the developer or to any third party. The only network traffic is to Google's own Drive API.
- Suggested checkbox: tick **Authentication information** (the OAuth token). Leave the other data types unticked.
- Tick all three certifications ("I do not sell...", "I do not use or transfer...", "I do not use or transfer... for creditworthiness or lending").
- Privacy policy URL: the hosted copy of `PRIVACY.md` (see STORE-PUBLISHING.md, "Host the privacy policy").

## 7. Test instructions (Distribution tab, "Test instructions")

```
NyoDriveDown reads the user's own Google Drive using Google sign-in (read-only scope). It is published as an unlisted, personal-use extension and its Google OAuth consent screen is in Testing mode, so sign-in only works for the developer's own approved test account. A reviewer can still check that the extension installs and works as described: click the toolbar icon to open the side panel (folder link box, settings page), and open any https://drive.google.com/drive/folders/<id> page to see the "Download folder (no zip)" button and the right-click menu item. No data is collected, there is no server and no remote code.
```

(Update this text if sign-in or the permissions change after the Cookie mode merge.)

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
smoke tests (folder "Test Folder", files like `big.bin`). That is fine for the Store. Re-create them with
`npm run build:e2e` then `npm run store-assets` if the interface changes.
