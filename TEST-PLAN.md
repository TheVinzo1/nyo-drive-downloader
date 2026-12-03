# Nyo Drive Assistant - manual test plan

Run this after finishing `SETUP.md` steps 1 to 4. Each test says what to prepare, what to click, and what you
should see. Tick the box when it passes. If one fails, write down the test number and what the panel said,
press **Copy report** in Settings → Diagnostics, and send both to the developer.

Cookie mode (the default) was built and tested against a local fake of Google's pages, because the developer
had no real Google account. The tests marked **(real-Google unknown)** check things that could only be
guessed. They matter most; please do them even if everything else works.

Before you start:

- Chrome download folder is set and "Ask where to save each file" is OFF (SETUP.md, step 3).
- You are signed in to <https://drive.google.com> in the same Chrome profile (SETUP.md, step 4).
- Settings → **Connection** shows **Cookie mode (no setup)**.
- Call the Chrome download folder `DL` below (for example `D:\Drive Downloads`).

Automated checks first (2 minutes): in PowerShell in the project folder run `npm run typecheck`,
`npm test`, `npm run build`. All three must finish without errors.

---

## Test 0 - Diagnostics on your own folder (real-Google unknown)

Prepare: a folder in **My Drive** with a few files, at least one Google Doc, and one subfolder.

1. Copy the folder address from Drive. Open the panel → **Settings** → **Diagnostics**, paste it, tick
   **Also try one real download**, press **Run diagnostics**.
2. Expected: "Every check passed", with seven PASS lines.
3. If any line says FAIL: press **Copy report** and send it. That line is exactly where cookie mode breaks.
   If it fails at "List the folder", also press **Save listing page** and send that file (it contains the file
   and folder names of this folder, nothing else private). Repeat once with a folder link copied while Drive
   shows the same `/u/<n>/` account, if you use several Google accounts.
4. Also open `chrome://extensions` → Nyo Drive Assistant → **service worker** → Console: the same steps appear
   as `[Nyo Drive Assistant] diagnostics:` lines.

- [ ] pass

## Test 1 - A folder with 5 files

Prepare: in Drive create a folder `T1 five files` with 5 small files of different kinds (a photo, a PDF,
a text file, a video of a few MB, a zip).

1. Open the folder in Drive. The Nyo Drive Assistant panel is at the bottom right (status READY).
2. Click **Scan folder**. Expected: status SCANNED.
3. Expected: the panel shows `5 files found` and the breakdown line. In cookie mode the size line says the size
   is unknown (sizes show as **?** in the file list) because Drive does not tell sizes before downloading.
4. Click **Download selected (5)**. (Same thing in the side panel: **Start**, then **Start download**.)
5. Expected: progress counts files and goes to 100 %, counters end at `5 Done`, `0 Failed`. While a file
   downloads, its real size appears in the side panel's "Downloading now" list.
6. Check `DL\T1 five files\`: 5 files, normal names, each opens, sizes equal the sizes in Drive.
   No `.zip` anywhere, and **no file is a small web page** (open the smallest one in Notepad: it must not
   start with `<!DOCTYPE html>`).
7. Click **Export report**: a CSV opens in Excel with 5 rows, status `done`, real sizes filled in.

- [ ] pass

## Test 2 - Nested folders, and skipping what is already there

Prepare: folder `T2 nested` containing `A\B\C\deep.txt`, `A\a.txt`, and `top.txt`, plus an empty folder `Empty`.

1. Paste the folder link into the panel and press **Scan**.
2. Expected: the tree shows `A` (with `B`, `C` inside) and `top.txt`. File count is 3.
3. Untick `A\a.txt`. The footer count goes from 3 to 2.
4. Start the download.
5. Expected on disk: `DL\T2 nested\top.txt` and `DL\T2 nested\A\B\C\deep.txt`. `a.txt` is not downloaded.
6. Scan the same folder again and press Start: files that are already on disk are **skipped** (the panel
   says how many). In cookie mode this matches by name and folder, because sizes are not known up front.

- [ ] pass

## Test 3 - Folder with Google Docs, Sheets and Slides (real-Google unknown)

Prepare: folder `T3 docs` with one Google Doc, one Sheet, one Slides file and one normal PDF. If you have
one, add a big Doc (many pages with pictures, over 10 MB as PDF).

1. Settings: set **Google Docs, Sheets and Slides** to **Skip them**. Go back and scan the folder.
2. Expected: the PDF is listed. The panel notes `3 not downloadable`; open that note and it names the three
   Google files. Nothing is silently lost.
3. Settings: set it to **Export as .docx / .xlsx / .pptx** and scan again.
4. Expected: the list now has `.docx`, `.xlsx`, `.pptx` and the PDF. Download them; they open in Word, Excel,
   PowerPoint (not a web page saved as .docx).
5. Settings: set it to **PDF**, scan, download: the Google files arrive as `.pdf`. In cookie mode the
   10 MB export limit of the Drive API should not apply, so the big Doc should work too. Tell the developer
   if it fails.

- [ ] pass

## Test 4 - A folder from "Shared with me" (real-Google unknown)

Prepare: ask a friend (or use a second Google account) to share a folder with you, with "Viewer" access. It
should contain a few files and one subfolder. If you can, also test a folder shared as "Anyone with the link".

1. In Drive open **Shared with me**, open the shared folder and click **Scan folder** in the Nyo Drive Assistant panel.
2. Expected: scan works, the tree shows the shared content.
3. Download it. Expected: files land in `DL\<shared folder name>\...`.
4. If the owner disabled downloading for viewers: cookie mode cannot see that during the scan (the Drive API
   could). Expected: those files fail during download with "No access, or the owner turned off downloads
   for viewers", **nothing is saved for them**, and all other files still download.
5. Paste the link of a *file* (not a folder) into the panel: expected message "That link is not a folder."

- [ ] pass

## Test 5 - A big file (over 5 GB) with Wi-Fi off in the middle (real-Google unknown)

Prepare: a folder `T5 big` with one file larger than 5 GB (a video or a disk image) and two small files.
You need that much free space on the DL drive.

1. Scan the folder and start the download.
2. Big files trigger Google's "can't scan this file for viruses" page. Expected: Nyo Drive Assistant handles it by
   itself. You may briefly see the file retry once; after that the real file downloads with speed and ETA.
3. Wait until the big file shows a few hundred MB, then switch Wi-Fi off (or unplug the cable) for about
   60 seconds.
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

## Test 6 - Many files in one folder (real-Google unknown, most important)

Cookie mode lists a folder with one page request and no "next page" link. Google returned up to 100 entries
in the developer's checks; nobody knows yet whether it cuts off bigger folders.

Prepare: one folder with **more than 100 files directly inside it** (not in subfolders). If you can, also
one with more than 1,000. (Quick way: upload a folder of many small photos.)

1. In Drive, open the folder, select all files (Ctrl+A) and note the count Drive shows.
2. Scan it in Nyo Drive Assistant. Expected: the file count matches Drive's count exactly.
3. Tell the developer both numbers either way (for example "Drive 1,234, Nyo Drive Assistant 1,234").
4. If Nyo Drive Assistant shows fewer: use API mode (SETUP.md, optional backup mode) for big folders until it is fixed.

- [ ] pass (count: Drive ______ / Nyo Drive Assistant ______)

## Test 7 - Several Google accounts (real-Google unknown)

Prepare: Chrome signed in to two Google accounts; a folder that only the **second** account can open.

1. In Drive switch to the second account (the address then contains `/u/1/`), open the folder, copy the
   address (or click the Nyo Drive Assistant button there).
2. Scan and download a few files. Expected: it works, and the files are the right ones.
3. Now remove `/u/1` from the address (so it points at the first account) and scan. Expected: a clear
   "Folder not found, or the signed-in Google account cannot open it" (or sign-in) message, not a crash.

- [ ] pass

## Test 8 - Shared drive, shortcuts and old links (real-Google unknown)

1. If you use a **shared drive** (Google Workspace): scan a folder inside it and download a few files.
2. Make a **shortcut** (right-click → Organize → Add shortcut) to a file and to a folder, inside a test
   folder. Scan the test folder. Expected: the shortcut to a file downloads the real file; the shortcut to
   a folder is scanned like a normal subfolder.
3. If you have an old shared link that contains `resourcekey=` (files shared before 2021): scan and
   download it.

- [ ] pass (write down which of the three you could test)

## Test 9 - Signed out, and the fallback buttons

1. Sign out of Google in Chrome (Drive → your picture → Sign out), then scan a folder that is not shared
   as "Anyone with the link". (Extensions do not run in incognito windows by default, so signing out is
   the easy way to test this.)
2. Expected: "Google asked to sign in ...", with **Run diagnostics** and **Use API mode instead** buttons.
   Press **Run diagnostics**: it fails at "Signed in to Drive".
3. Sign in again and press Scan: it works.
4. Optional: sign out while a large download is running. Expected: downloads pause with a message about
   signing in; sign in and press **Resume**.

- [ ] pass

## Test 10 - API mode still works (only if you did the optional backup setup)

1. Settings → **Connection** → **API mode (OAuth backup)**. Scan the `T1 five files` folder.
2. Expected: the Google sign-in window the first time, then real sizes in the tree (no `?`), and the download
   works like before.
3. Switch back to **Cookie mode (no setup)**.

- [ ] pass

---

## Extra checks (quick)

- [ ] Panel shows no `Bearer`/access token text anywhere, and `chrome://extensions` -> Nyo Drive Assistant ->
  service worker console shows no token either.
- [ ] A file named `a:b?.txt` in Drive is saved as `ab.txt` (Windows does not allow `: ?`, so those characters are dropped).
- [ ] Two files with the same name in one Drive folder are both downloaded (`x.txt` and `x (2).txt`).
- [ ] Right-click a Drive folder link (for example in an email) -> "Download folder with Nyo Drive Assistant
  (no zip)" opens the panel and scans it.
- [ ] **Cancel** stops everything; **New folder** returns to the start screen.
- [ ] Settings (including Connection) survive closing and reopening Chrome.
- [ ] With Chrome's "Block third-party cookies" setting ON (chrome://settings/cookies), Test 0 still passes.


## Test 11 - The floating panel on Drive (cookie mode)

1. Open a folder with videos, images and a few other files. Press **Scan folder**.
2. Expected: tabs `All (N)`, `Videos (n)` and so on. Click **Videos**: the headline says `n videos found`
   and only videos are ticked. Open the file list (list icon in the panel header): untick one file.
   The button count and the list footer (`x of N selected, 0 zip files`) follow.
3. Press **Download selected**. Expected: `x / N files`, speed and time left, one download per file, no zips.
4. Press **Pause**, then open the side panel with the icon in the panel header: it shows the same paused queue.
   Press **Resume** in the side panel: the page panel goes back to DOWNLOADING.
5. Press the minus icon: the panel shrinks to a pill showing `x / N files`. Click the pill to open it again.
6. Drag the panel by its title to move it. Reload the page: the position and the collapsed state are kept.
7. Cookie mode in this panel: the file list shows **?** for sizes, and the size line says the size is unknown.
   Sign out of Google and press **Scan folder**: the panel shows the sign-in error with **Run diagnostics** and
   **Use API mode** buttons (diagnostics open in the side panel).
8. Suggestions, never an automatic switch: scan a folder with more than 100 files in its top level. If cookie
   mode lists exactly 100 (or 200, 300...), the panel says so and offers **Use API mode**; compare with the count
   Drive shows. If three or more files fail with the same error, the panel offers **Run diagnostics** and
   **Use API mode**. The connection mode only changes when you press **Use API mode**.

- [ ] pass


## Test 12 - Download history, retry and clear

Prepare: a folder with a few files, one of which you cannot download (a file whose owner turned off downloads),
or any folder while you cut the Wi-Fi in the middle.

1. Download the folder. When it ends, open the side panel → **History** (top right).
2. Expected: a card with the folder name, date, `n of N files · x failed · size`, a status pill (`Finished` or
   `Finished with errors`) and the top reasons in red.
3. **Retry n failed** downloads only the failed files again. Download a second folder first, then retry the older
   one: the retry shows as a new card.
4. **Open in Chrome downloads** opens `chrome://downloads` searched for the folder name. (real-Chrome unknown:
   confirm the search box is filled in.)
5. In the page panel on Drive, press the clock icon in the panel header: the same list, without **Re-run**.
6. **Clear history** asks first. Files on disk stay. A download that is running keeps going.

- [ ] pass

## Test 13 - Close Chrome in the middle, then Resume

1. Start a folder with a few big files. After a few files are saved, close Chrome completely (all windows).
2. Open Chrome again, open the side panel. Expected: the batch is paused with the message "Chrome was restarted
   while this was downloading", and **History** shows it as `Interrupted` with **Resume**. Nothing downloads on
   its own.
3. Press **Resume**. Expected: finished files are skipped (they are not downloaded again), the file that was in
   progress starts again from the beginning, inside its folder, and the batch finishes.
4. Check `DL\<folder>\`: every file complete once, no `.crdownload`, no copy named `(1)`.

- [ ] pass

## Test 14 - Filters and folder selection on a big folder

Prepare: a folder with sub-folders, mixed file types, and ideally more than 1000 files in total.

1. After **Scan**, in the side panel use the type chips, the search box and **Size** (smallest/largest in MB).
   Expected: `n of N files match`, the footer count and the tree follow at once, no lag while typing.
2. Cookie mode: sizes show **?**. A size limit keeps files with an unknown size ticked (hint says so) until you
   tick **Leave out files with an unknown size**. The date filter is not shown. (real-Google unknown: API mode
   shows **Size and date**; the dates come from Drive.)
3. Tree: untick one file inside a folder: the folder box becomes a dash (indeterminate) and shows `x/y`. Press
   **Exclude** on a folder: it is tagged **Excluded**, its files are not downloaded, and changing a filter does
   not bring it back. Tick the folder again to include it.
4. In the page panel: open the list, **Files / Folders** switch, **More filters**, and **Exclude** per folder.

- [ ] pass

## Test 15 - Desktop notification

1. Start a small download and switch to another window. When it ends Windows shows one notification
   `Download finished: <folder>` (or `Download finished with errors: <folder>`) with the counts. A batch that
   stops by itself (for example the disk is full or you were signed out) shows `Download paused: <folder>`
   with the reason.
   (real-Chrome unknown: the look of the message and that it appears at all with your Windows focus settings.)
2. Clicking it opens the side panel, or `chrome://downloads` if Chrome does not allow that.
3. Settings → **Notify when a download finishes** off, run another download: no notification.
4. A batch you resume after a restart notifies once when it ends, not again for the same batch.

- [ ] pass

