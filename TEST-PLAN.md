# NyoDriveDown - manual test plan

Run this after finishing `SETUP.md`. Each test says what to prepare, what to click, and what you should see.
Tick the box when it passes. If one fails, write down the test number and what the panel said, then tell the
developer.

Before you start:

- Chrome download folder is set and "Ask where to save each file" is OFF (SETUP.md, step 7).
- NyoDriveDown is loaded and you can sign in (SETUP.md, step 8).
- Call the Chrome download folder `DL` below (for example `D:\Drive Downloads`).

Automated checks first (2 minutes): in PowerShell in the project folder run `npm run typecheck`,
`npm test`, `npm run build`. All three must finish without errors.

---

## Test 1 - A folder with 5 files

Prepare: in Drive create a folder `T1 five files` with 5 small files of different kinds (a photo, a PDF,
a text file, a video of a few MB, a zip).

1. Open the folder in Drive. The NyoDriveDown panel is at the bottom right (status READY).
2. Click **Scan folder**. Expected: status SCANNED.
3. Expected: the panel shows `5 files found`, the breakdown line, and **Needs ... free** matching the size Drive shows.
4. Click **Download selected (5)**. (Same thing in the side panel: **Start**, then **Start download**.)
5. Expected: progress goes to 100 %, counters end at `5 Done`, `0 Failed`.
6. Check `DL\T1 five files\`: 5 files, normal names, each opens, sizes equal the sizes in Drive.
   No `.zip` anywhere.
7. Click **Export report**: a CSV opens in Excel with 5 rows, status `done`.

- [ ] pass

## Test 2 - Nested folders

Prepare: folder `T2 nested` containing `A\B\C\deep.txt`, `A\a.txt`, and `top.txt`, plus an empty folder `Empty`.

1. Paste the folder link into the panel and press **Scan**.
2. Expected: the tree shows `A` (with `B`, `C` inside) and `top.txt`. File count is 3.
3. Untick `A\a.txt`. The footer count goes from 3 to 2.
4. Start the download.
5. Expected on disk: `DL\T2 nested\top.txt` and `DL\T2 nested\A\B\C\deep.txt`. `a.txt` is not downloaded.
6. Repeat the same folder and press Start again: files that already exist with the same size are
   **skipped** (the panel says how many).

- [ ] pass

## Test 3 - Folder with Google Docs, Sheets and Slides

Prepare: folder `T3 docs` with one Google Doc, one Sheet, one Slides file and one normal PDF.

1. Settings: set **Google Docs, Sheets and Slides** to **Skip them**. Go back and scan the folder.
2. Expected: the PDF is listed. The panel notes `3 not downloadable`; open that note and it names the three
   Google files ("has no file to download (export is off in settings)"). Nothing is silently lost.
3. Settings: set it to **Export as Office files** and scan again.
4. Expected: the list now has `.docx`, `.xlsx`, `.pptx` and the PDF. Download them; they open in Word, Excel,
   PowerPoint.
5. Settings: set it to **PDF**, scan, download: the three Google files arrive as `.pdf`.

- [ ] pass

## Test 4 - A folder from "Shared with me"

Prepare: ask a friend (or use a second Google account) to share a folder with you, with "Viewer" access. It
should contain a few files and one subfolder. If you can, also test a folder shared as "Anyone with the link".

1. In Drive open **Shared with me**, open the shared folder and click **Scan folder** in the NyoDriveDown panel.
2. Expected: scan works, the tree shows the shared content.
3. Download it. Expected: files land in `DL\<shared folder name>\...`.
4. If the owner disabled downloading for viewers on a file: it appears under **blocked by owner** in the
   panel notes and is not attempted. All other files still download.
5. Paste the link of a *file* (not a folder) into the panel: expected message "That link is not a folder."

- [ ] pass

## Test 5 - A big file (over 5 GB) with Wi-Fi off in the middle

Prepare: a folder `T5 big` with one file larger than 5 GB (a video or a disk image) and two small files.
You need that much free space on the DL drive.

1. Scan the folder and start the download.
2. Wait until the big file shows a few hundred MB, with speed and ETA.
3. Switch Wi-Fi off (or unplug the cable) for about 60 seconds.
4. Expected while offline: the speed drops to 0. The file turns into a retry (`retrying (1/3)`) or stays
   waiting; the panel does not crash and nothing is marked done.
5. Switch Wi-Fi on again. Expected: within a minute or so the file starts again (possibly from zero if Chrome
   cannot resume; the panel does that automatically) and finishes. You did not have to press anything.
6. Check `DL\T5 big\`: the big file has exactly the size shown in Drive (Properties, in bytes). Open it to
   check it is not corrupted (a video plays to the end).
7. Optional: press **Pause** during the download, wait 30 seconds, press **Resume**. It continues.
8. Optional: close Chrome completely during the download, open it again, wait up to 30 seconds, open the
   panel. The batch continues by itself.

If the connection stays off longer than the retries allow (3 retries with 5, 10, 20 second waits), the file is
listed under **Failed**. Press **Retry failed** once the network is back.

- [ ] pass

---

## Extra checks (quick)

- [ ] Panel shows no `Bearer`/access token text anywhere, and `chrome://extensions` -> NyoDriveDown ->
  service worker console shows no token either.
- [ ] A file named `a:b?.txt` in Drive is saved as `ab.txt` (Windows does not allow `: ?`, so those characters are dropped).
- [ ] Two files with the same name in one Drive folder are both downloaded (`x.txt` and `x (2).txt`).
- [ ] Right-click a Drive folder link (for example in an email) -> "Download folder with NyoDriveDown
  (no zip)" opens the panel and scans it.
- [ ] **Cancel** stops everything; **New folder** returns to the start screen.
- [ ] Settings survive closing and reopening Chrome.


## Test 7 - The floating panel on Drive

1. Open a folder with videos, images and a few other files. Press **Scan folder**.
2. Expected: tabs `All (N)`, `Videos (n)` and so on. Click **Videos**: the headline says `n videos found`
   and only videos are ticked. Open the file list (list icon in the panel header): untick one file.
   The button count and the list footer (`x of N selected, 0 zip files`) follow.
3. Press **Download selected**. Expected: `x / N files`, speed and time left, one download per file, no zips.
4. Press **Pause**, then open the side panel with the icon in the panel header: it shows the same paused queue.
   Press **Resume** in the side panel: the page panel goes back to DOWNLOADING.
5. Press the minus icon: the panel shrinks to a pill showing `x / N files`. Click the pill to open it again.
6. Drag the panel by its title to move it. Reload the page: the position and the collapsed state are kept.
