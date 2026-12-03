<p align="center">
  <img src="assets/logo.svg" alt="NyoDriveDown logo" width="96">
</p>

<h1 align="center">NyoDriveDown</h1>

<p align="center">
  A Chrome extension that downloads a Google Drive folder file by file.<br>
  No zip files. Your folder structure stays the same.
</p>

<p align="center">
  <a href="https://github.com/TheVinzo1/nyo-drive-downloader/releases/latest"><b>Download the latest version</b></a>
  &nbsp;|&nbsp;
  <a href="#install-in-2-minutes">Install guide</a>
  &nbsp;|&nbsp;
  <a href="#troubleshooting">Troubleshooting</a>
</p>

<p align="center">
  <img src="store-assets/screenshots/1-scan-and-choose.png" alt="NyoDriveDown side panel after scanning a Drive folder: total size, file types, and a list of files with checkboxes" width="860">
</p>

## What it does

When you download a folder from Google Drive, Drive packs it into zip files. Big folders turn into many
zips, some fail halfway, and you have to unzip everything afterwards.

NyoDriveDown skips that. It scans the folder (including every subfolder), then downloads each file by
itself into a matching folder on your computer. Chrome saves the files, so downloads of very large files
work like any other Chrome download. You can pause, resume, and retry only the files that failed.

It was built for very large folders with thousands of files.

## Features

- **No zips.** Every file arrives as itself, in the same folders as in Drive.
- **Pick what you need.** Tick files one by one, or use the **All**, **Videos** and **Images** tabs. You can
  also set a minimum file size.
- **See the size first.** It shows the total size and how much free disk space you need before anything starts.
- **Pause, resume, retry.** Pause a download and carry on later. The queue is saved in Chrome. **Retry failed**
  tries only the files that did not work.
- **Skips files you already have.** Run the same folder twice and it only fetches what is missing.
- **Google Docs, Sheets and Slides.** They have no file to download, so by default they are skipped. You can
  switch on export in Settings.
- **Report.** **Export report** saves a CSV list of every file and what happened to it.
- **Works with your Google account.** It uses the account you are already signed in to in Chrome. There is
  nothing to set up and no extra sign-in window.
- **Built-in checker.** Settings has a **Diagnostics** button that tests each step and tells you which one
  fails.

<table>
  <tr>
    <td width="50%"><img src="store-assets/screenshots/2-confirm-size.png" alt="Confirmation before download showing the size and the free disk space needed"></td>
    <td width="50%"><img src="store-assets/screenshots/3-file-by-file.png" alt="Downloads running file by file with progress, speed and a retry button for failed files"></td>
  </tr>
  <tr>
    <td align="center">Check the size, then start</td>
    <td align="center">Files, one by one</td>
  </tr>
  <tr>
    <td width="50%"><img src="store-assets/screenshots/4-retry-and-report.png" alt="Finished download with one failed file and a Retry failed button"></td>
    <td width="50%"><img src="store-assets/screenshots/5-settings.png" alt="Settings: connection mode, parallel downloads, keep folder structure, Google Docs handling, Diagnostics"></td>
  </tr>
  <tr>
    <td align="center">Retry only what failed</td>
    <td align="center">Simple settings</td>
  </tr>
</table>

<sub>The screenshots use a small demo folder, not real data.</sub>

## Install in 2 minutes

You do not need Node.js, a terminal, or any build step. You need Google Chrome (Windows, Mac or Linux).

1. **Download the zip.** Open the [latest release](https://github.com/TheVinzo1/nyo-drive-downloader/releases/latest) and, under **Assets**, click
   **`nyodrivedown-<version>-load-unpacked.zip`**. (Ignore "Source code" files. You do not need them.)
2. **Unzip it.** Right-click the zip and choose **Extract All**. Move the folder named **`NyoDriveDown`**
   somewhere it can stay, for example your Documents folder. Chrome reads the extension from that folder every
   time it starts, so do not delete or move it later. (You will reuse this same folder when you update.)
3. **Open Chrome's extension page.** Type `chrome://extensions` in the address bar and press Enter.
4. **Turn on Developer mode.** The switch is at the top right.
5. **Click Load unpacked.** Pick the folder named **`NyoDriveDown`**. It is the one that has
   `manifest.json` directly inside it. If you open your pick and only see another folder, go one level
   deeper.
6. **Pin it.** Click the puzzle-piece icon in the Chrome toolbar, then the pin next to NyoDriveDown.

NyoDriveDown now shows up in the list. Open a Drive folder to try it.

> **Chrome may show a pop-up on start-up** saying "Disable developer mode extensions". That is normal for
> any extension loaded this way. Close the pop-up (do not click **Disable**) and the extension keeps working.

## Before your first big download

Set up Chrome once. It takes a minute and saves a lot of trouble.

1. Open Chrome **Settings**, then **Downloads**.
2. **Location:** click **Change** and pick a folder on a drive with enough free space, for example
   `D:\Drive Downloads`. If your C: drive is small and the Drive folder is 1 TB, this step is a must.
3. Turn **off** "Ask where to save each file before downloading". If it stays on, Chrome opens a "Save as"
   window for every file. A folder with 5,000 files becomes impossible.

NyoDriveDown cannot read your free disk space. It shows the folder size and asks you to check.

## How to use it

Be signed in to [Google Drive](https://drive.google.com) in the same Chrome profile, with the Google account
that can open the folder.

**Option 1: the floating panel**

1. Open a folder in Drive. A small dark NyoDriveDown panel floats at the bottom right.
2. Press **Scan folder** and wait for the total size to appear.
3. Choose what you want: **All**, **Videos**, **Images**, or open the file list and tick files yourself.
4. Press **Download selected** and confirm.

**Option 2: the side panel**

1. Click the NyoDriveDown icon in the Chrome toolbar. A panel opens next to the page.
2. Paste a folder link (copy it from the address bar or from Drive's **Share** button).
3. Press **Scan**, choose files, then **Start**.

Both panels show the same scan and the same downloads, so you can use either one.

**Good to know**

- In cookie mode Drive does not tell the file size before downloading, so sizes can show as **?** and fill in
  while each file downloads.
- Files go to Chrome's download folder, inside a folder named after the Drive folder. You can change that name
  in Settings.
- If you use several Google accounts in Chrome, open the folder with the right account first and copy the
  link from the address bar. The link has `/u/1/`, `/u/2/` and so on in it. NyoDriveDown uses that same
  account for the scan and for every download.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Nothing works, or a scan fails | Open the panel, go to **Settings**, scroll to **Diagnostics**, paste the folder link and press **Run diagnostics**. It stops at the first step that fails and says what to do. **Copy report** gives you plain text you can send to the developer. It contains no file or folder names. |
| The message says **"Switch to API mode in Settings"** or **"Drive changed its page"** | Google changed a page the extension reads. Press **Use API mode instead** (or set **Connection** to API mode in Settings). API mode is the backup that uses Google's official Drive API. It needs a one-time Google Cloud setup, explained in [SETUP.md](SETUP.md#optional-backup-mode-api-mode-with-your-own-google-cloud-oauth-client). Tell the developer and send the Diagnostics report. |
| "Google asked to sign in" | Open drive.google.com in this Chrome profile and sign in. Then press **Scan** again, or **Resume** if downloads paused. |
| The scan says the folder page came back without a file list | You probably have several accounts. Open the folder in Drive and copy the address from the address bar. The `/u/N/` number in it (`/u/0/`, `/u/1/` and so on) must match the account that can open the folder. Paste that link into NyoDriveDown. |
| "Folder not found, or the signed-in account cannot open it" | Open the link in a normal Drive tab. If Drive cannot open it either, ask the owner to share it with you. |
| A file fails with "Drive sent a web page instead of the file" | For big files Google sometimes shows a virus-scan page ("can't scan this file for viruses") instead of the file. NyoDriveDown follows that page's download link for you, and deletes any web page it saved by mistake. If a file still fails, press **Retry failed**. If it keeps failing, run Diagnostics with **Also try one real download** ticked and send the report. |
| "No access, or the owner turned off downloads for viewers" | The owner blocked downloading. Neither mode can get around that. Ask the owner. |
| "Drive quota hit, retry later" | Google limits very heavy downloads per file and per day. Wait (often up to 24 hours), then press **Retry failed**. |
| Chrome asks where to save every file | Turn off "Ask where to save each file before downloading" in Chrome Settings, Downloads. |
| NyoDriveDown looks greyed out or says it is turned off | Developer mode is off. On `chrome://extensions`, turn on the **Developer mode** switch at the top right. |
| The extension is gone after restarting Chrome | You moved or deleted the unzipped folder. Put it back, or unzip again and use **Load unpacked** once more. |
| Diagnostics fail at "Site access for the extension" | On `chrome://extensions`, open NyoDriveDown **Details**, then **Site access**, and allow the listed sites. |

More detail on every message is in [SETUP.md](SETUP.md).

## Update to a new version

1. Download the new `nyodrivedown-<version>-load-unpacked.zip` from the [latest release](https://github.com/TheVinzo1/nyo-drive-downloader/releases/latest)
   and unzip it anywhere (for example your Downloads folder).
2. Make sure no download is running.
3. Open the new **`NyoDriveDown`** folder and select everything inside it (press Ctrl+A), then copy.
4. Open the **`NyoDriveDown`** folder you installed before (the one you picked with **Load unpacked**). Paste,
   and choose **Replace the files in the destination** when Windows asks.
5. Open `chrome://extensions` and click the round **Reload** arrow on the NyoDriveDown card.
6. Press F5 on any open Google Drive tab, so the tab picks up the new version.

That is all. Your settings, download history and the list of files you already downloaded are kept, because
the extension keeps the same ID and stays in the same folder.

**If that does not work** (for example you lost the old folder), remove and add it again: on
`chrome://extensions` click **Remove** on the NyoDriveDown card, then **Load unpacked** and pick the new
`NyoDriveDown` folder. Removing the extension clears its saved settings and download history, so you will
need to set your options again.

Chrome does not update extensions loaded this way on its own. Check the releases page now and then, or ask
whoever sent you this link.

## Privacy

- There is **no server**. Everything runs inside your browser. The developer cannot see your files, folder
  names, or account.
- There is **no analytics**, tracking, ads or crash reporting.
- NyoDriveDown only talks to Google (`drive.google.com`, `drive.usercontent.google.com`, `docs.google.com`,
  `googleusercontent.com`, and `www.googleapis.com` in API mode).
- In cookie mode the extension never reads, copies or stores your Google cookies or password. Chrome attaches
  your normal sign-in to the requests, the same way it does when you open Drive. The extension does not even
  have permission to read cookies.
- In API mode, Google gives Chrome a short-lived sign-in token. The extension never saves it, never logs it,
  and only sends it to Google.
- Settings, the download queue and the list of finished files are stored on your computer only. Removing the
  extension deletes them.

The full text is in [store-assets/PRIVACY.md](store-assets/PRIVACY.md).

## For developers

You need Node.js 22 or newer.

```bash
npm install
npm run typecheck   # TypeScript check
npm test            # unit tests
npm run build       # writes the extension to dist/ (load that folder with "Load unpacked")
```

Packaging:

```bash
npm run package:unpacked   # release/nyodrivedown-<version>-load-unpacked.zip  (GitHub Releases, for "Load unpacked")
npm run package            # release/nyodrivedown-<version>.zip                (Chrome Web Store upload)
npm run verify:unpacked    # loads the unpacked zip in Chromium and checks it
```

Browser smoke tests that run against a local fake Drive are described in [TESTING-STAGES.md](TESTING-STAGES.md).

| File | What is in it |
| --- | --- |
| [SETUP.md](SETUP.md) | Building from source, Chrome settings, Diagnostics, optional API mode setup |
| [TEST-PLAN.md](TEST-PLAN.md) | Manual test plan, including checks that need a real Google account |
| [TESTING-STAGES.md](TESTING-STAGES.md) | How to test each build stage |
| [RELEASING.md](RELEASING.md) | How to publish a new version on GitHub |
| [STORE-PUBLISHING.md](STORE-PUBLISHING.md) | Publishing on the Chrome Web Store |
| [PLAN.md](PLAN.md) | Design and file structure |
