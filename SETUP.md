# NyoDriveDown - setup for beginners

**Cookie mode (the default) needs no Google setup at all.** Build the extension, load it into Chrome, and be
signed in to Google Drive in that Chrome profile. NyoDriveDown then uses the same Google session that your
Drive tab uses: no Google Cloud project, no OAuth client, no sign-in window. Plan for about 5 minutes.

If cookie mode ever stops working (Google changes its web pages from time to time), there is an
[optional backup mode](#optional-backup-mode-api-mode-with-your-own-google-cloud-oauth-client) that uses
the official Drive API. It takes about 20 minutes of one-time setup in Google Cloud. You do not need it to start.

---

## Step 1 - Install the tools and build the extension

1. Install **Node.js** (the "LTS" version) from <https://nodejs.org>. Click through the installer with the
   default options.
2. Open the folder that contains this project (the one with `manifest.json` and `package.json`).
3. Click the address bar of the File Explorer window, type `powershell` and press Enter. A blue PowerShell
   window opens in this folder.
4. Type these two commands, pressing Enter after each. The first one takes a minute.

   ```powershell
   npm install
   npm run build
   ```

5. When it says `Built NyoDriveDown into dist/` there is a new folder called **`dist`**. That folder is the
   extension. You will load it into Chrome in step 2.

---

## Step 2 - Load the extension into Chrome

1. In Chrome open `chrome://extensions` (type it in the address bar).
2. Turn on **Developer mode** (switch at the top right).
3. Click **Load unpacked** and select the **`dist`** folder of this project (not the project folder itself).
4. NyoDriveDown appears in the list. Check that the **ID** shown under its name is
   `ejejfncihjliiopghgcnfopiopddefen`. (Cookie mode works with any ID; only the optional API mode needs this one.)
5. Click the puzzle-piece icon in the Chrome toolbar and the **pin** next to NyoDriveDown, so the icon is
   always visible.

After any later `npm run build`, go back to `chrome://extensions` and click the round **reload** arrow on the
NyoDriveDown card.


## Step 3 - Chrome download settings (do this once, it saves headaches)

NyoDriveDown saves into Chrome's normal download folder, using sub-folders that match your Drive folders.

1. Open Chrome **Settings** (three dots at the top right, then Settings), then **Downloads**.
2. **Location**: click **Change** and pick a folder on the drive with enough free space, for example
   `D:\Drive Downloads`. If your C: drive is small and your folder is 1 TB, this step is essential.
3. Turn **OFF** "Ask where to save each file before downloading". If it is on, Chrome opens a "Save as"
   window for every single file and a folder of 5,000 files becomes impossible.
4. Make sure the drive you picked has at least as much free space as the folder you want to download.
   (An extension cannot read free disk space, so NyoDriveDown shows the size and asks you to check.)


## Step 4 - Be signed in to Drive, then download

1. In the same Chrome profile, open <https://drive.google.com> and make sure you are signed in with the
   Google account that can open the folder. (If you are already signed in, there is nothing to do.)
2. Open a folder in Drive. A small dark NyoDriveDown panel floats at the bottom right. Press **Scan folder**,
   pick what you want (the tabs **All**, **Videos**, **Images** choose a type in one click; the list icon opens
   a file list with checkboxes), then press **Download selected**.
3. Or click the NyoDriveDown toolbar icon to use the full side panel and paste a folder link there. It says
   **"Cookie mode: uses the Google account you are signed in to in Chrome. No setup needed."** Both panels
   show the same scan and the same downloads.
4. In cookie mode Drive does not tell file sizes before downloading, so sizes show as **?** and fill in as
   each file downloads. Progress counts files until then.

**Several Google accounts in one Chrome profile?** Open the folder in Drive with the right account and copy
the address from the address bar. It contains `/u/1/` (second account), `/u/2/` and so on. NyoDriveDown uses
that account for the scan and for every download.

## Step 5 - If something does not work: Diagnostics

Open **Settings** in the panel and scroll to **Diagnostics**. Paste the folder link and press
**Run diagnostics**. It checks, one step at a time:

1. the folder link,
2. that Chrome lets the extension reach Drive, Drive downloads and Docs,
3. that you are signed in to Drive,
4. that the folder can be listed,
5. that a file in it can be downloaded,
6. that a Google Doc in it can be exported,
7. (optional, tick the box) one real Chrome download, which is deleted again right away.

It stops at the first step that fails and says what to do. **Copy report** copies a plain-text report (no
file or folder names) that you can send to the developer. The same lines also appear in the extension's
service-worker console, prefixed `[NyoDriveDown] diagnostics:`.

**Save listing page** (optional, below the steps) saves the Drive folder page that cookie mode reads as an
`.html` file in your Downloads folder. Cookies, e-mail addresses, tokens and scripts are removed and nothing is
sent anywhere, but the file **does contain the names of the files and folders** in that folder. Send it to the
developer only if you are fine with that; it shows exactly what Drive sent when listing fails.

When a cookie-mode scan fails, or downloads pause because Google asked to sign in, the panel shows
**Run diagnostics** and **Use API mode instead** buttons right there.

## Troubleshooting (cookie mode)

| What you see | What to do |
| --- | --- |
| "Google asked to sign in" | Open drive.google.com in this Chrome profile and sign in. With several accounts, use the folder address that contains `/u/<n>/` for the right account. Then press Scan again (or **Resume** if downloads paused). |
| "Drive's folder page came back without a file list" | Open the folder in Drive with the same account: the address must have the same `/u/<n>/` as the link you scanned. If Drive opens it there, press **Save listing page** (Diagnostics, or right under the error) and send the file with the diagnostics report, or switch to API mode (below). |
| "Drive changed its page, so cookie mode cannot read this folder. Switch to API mode in Settings." | Google changed the page cookie mode reads. Switch to API mode (below) and tell the developer, with the diagnostics report. |
| "Folder not found, or the signed-in Google account cannot open it" | Open the link in a normal Drive tab. If Drive cannot open it either, ask the owner to share it with you. Check the `/u/<n>/` account. |
| Diagnostics fail at "Site access for the extension" | `chrome://extensions` → NyoDriveDown → **Details** → **Site access**: allow the listed sites (or "On all sites"). |
| A file fails with "No access, or the owner turned off downloads for viewers" | The owner blocked downloading for viewers. API mode cannot get around this either. |
| A file says "Drive quota hit, retry later" | Google limits very heavy downloads per file and per day. Wait (often up to 24 hours), then press **Retry failed**. |
| Chrome asks where to save every file | Step 3, point 3. |
| A file fails with "Drive sent a web page instead of the file" | Run diagnostics with the box "Also try one real download" ticked and send the report. NyoDriveDown already deleted the web page it got instead of the file. |
| Downloads pause with "Cancelled in Chrome (possible FDM / download manager interception)" | Free Download Manager (FDM) or another download manager extension intercepted Chrome's download. See [Using NyoDriveDown with FDM 6](#using-nyodrivedown-with-free-download-manager-fdm-6) below. |

---

## Using NyoDriveDown with Free Download Manager (FDM 6)

Because FDM 6 cannot receive per-file subfolder paths from another extension, letting FDM's browser extension
intercept NyoDriveDown's downloads drops all subfolders into FDM's default folder and breaks API mode /
virus-scan handling. Pick whichever workflow fits your folder:

### Option A - Keep Chrome downloads automatic & faster (recommended for nested folders)

1. Keep **Settings → Download engine** on **Chrome (default, keeps folders)**.
2. To prevent FDM from grabbing NyoDriveDown's downloads and flattening your folders:
   - Open **Free Download Manager** → **Menu (☰)** → **Preferences** (or **Settings**) → **Browser Integration**.
   - Find **Don't catch downloads from these sites** (or the exclusion list) and add:
     ```
     drive.usercontent.google.com
     googleapis.com
     docs.google.com
     ```
   - Alternatively, right-click the FDM extension icon in Chrome and pause/disable monitoring while NyoDriveDown runs.
3. Want faster downloads in Chrome for folders with many files? In NyoDriveDown **Settings**, raise **Parallel
   downloads** from `3` to **`6`–`10`** (maximum `16`; going above `8` may trigger Drive rate-limit retries).

### Option B - Export per-folder URL lists for FDM (keeps full folder structure)

Use this when you have a few large files in a small number of folders and want FDM's multi-connection speed
without losing subfolders:

1. In NyoDriveDown **Settings**, set **Download engine** to **FDM (per-folder link export)**.
2. Make sure **Connection** is **Cookie mode** (API mode OAuth tokens cannot be saved into plain URL lists).
3. Scan your Drive folder as usual, then press **Start → Export for FDM**.
4. Chrome creates the exact subfolder tree inside your Chrome Downloads folder, placing `_fdm_urls.txt` in each
   non-empty subfolder and `_fdm_folders.txt` at the top.
5. In NyoDriveDown's side panel under **Per-folder FDM lists**, click **Copy URLs** on the first folder.
6. In **FDM**, click **Menu (☰) → Paste links from clipboard** (or import that folder's `_fdm_urls.txt`), set
   FDM's **Save to** folder to the matching subfolder on disk, and start. Repeat for each subfolder.

**Known FDM limits (check before relying on Option B for huge private folders):**
- Public / "Anyone with the link" files download directly in FDM. Private files require FDM to have your Google
  session cookies; if FDM saves an HTML login page instead of the file, use Option A (Chrome engine).
- Files over ~100 MB may trigger Google's virus-scan warning HTML page when fetched by standalone FDM.

---

## Optional backup mode: API mode with your own Google Cloud OAuth client

Use this only if cookie mode does not work for you. API mode uses the official Google Drive API. It shows
exact file sizes before downloading, but needs a free, one-time Google Cloud setup. Do these steps after
steps 1 to 3 above.

Your extension ID is fixed. It is:

```
ejejfncihjliiopghgcnfopiopddefen
```

You need this ID in B3b. It never changes, because the project has a fixed `"key"` in `manifest.json`.
(How the ID is calculated is explained at the end, in "Where does the extension ID come from?".)

### B1 - Create a Google Cloud project

1. Open <https://console.cloud.google.com> and sign in with your Gmail account. Accept the terms if asked.
2. At the top left, click the **project picker** (it shows a project name or "Select a project").
3. In the window that opens click **New project** (top right).
4. Project name: `NyoDriveDown`. Leave "Location" as it is. Click **Create**.
5. Wait a few seconds, then click the bell icon or the project picker and choose **NyoDriveDown** so it is the
   active project (its name is shown at the top).

### B2 - Turn on the Google Drive API

1. In the left menu click **APIs & Services**, then **Library**. (If you do not see the left menu, click the
   three-line "hamburger" icon at the top left.)
2. In the search box type `Google Drive API` and click the result named **Google Drive API**.
3. Click the blue **Enable** button. Wait until you land on the "API enabled" page.

### B3 - Set up the consent screen and the OAuth client

#### B3a. Consent screen (Google calls this "Google Auth Platform")

1. In the left menu click **APIs & Services**, then **OAuth consent screen**. If you see a **Get started**
   button, click it.
2. **App information**: App name `NyoDriveDown`, User support email: pick your Gmail. Click **Next**.
3. **Audience**: choose **External**. Click **Next**.
4. **Contact information**: type your Gmail again. Click **Next**.
5. Tick the box that agrees to the policy, click **Continue**, then **Create**.
6. In the left menu of that page click **Audience**. Under **Test users** click **Add users**, type your own
   Gmail address (the one that owns the Drive files, or has access to them) and click **Save**.
   Without this step Google blocks you with "Access blocked".
7. In the left menu click **Data Access**, then **Add or remove scopes**. Search for
   `.../auth/drive.readonly` ("See and download all your Google Drive files"), tick it, click **Update**,
   then **Save**. (If you cannot find it in the list, skip this: the extension asks for it anyway.)

The app stays in **Testing** mode. That is fine for personal use. In Testing mode Google asks you to sign in
again about every 7 days. Just click the extension again and approve.

#### B3b. OAuth client for a Chrome extension

1. In the left menu click **Clients** (older screens: **Credentials**).
2. Click **Create client** (older: **Create credentials**, then **OAuth client ID**).
3. **Application type**: choose **Chrome Extension**. (Not "Web application" and not "Chrome app".)
4. **Name**: `NyoDriveDown`.
5. **Item ID**: paste the extension ID:

   ```
   ejejfncihjliiopghgcnfopiopddefen
   ```

6. Click **Create**.
7. A window shows your **Client ID**. It looks like `123456789012-abcdefg.apps.googleusercontent.com`.
   Copy it. You do not need the "client secret" (extensions do not have one).

### B4 - Put the Client ID into the extension

1. Open `manifest.json` in Notepad (right-click, Open with, Notepad).
2. Find this line:

   ```json
   "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com",
   ```

3. Replace `YOUR_CLIENT_ID.apps.googleusercontent.com` with the Client ID you copied. Keep the quotes and the
   comma. Save the file.
4. Back in PowerShell run:

   ```powershell
   npm run build
   ```

Then click the round **reload** arrow on the NyoDriveDown card in `chrome://extensions`.

Do not change the `"key"` line. It is what keeps the extension ID the same.

### B5 - Switch NyoDriveDown to API mode

1. Open the panel, click **Settings**, and set **Connection** to **API mode (OAuth backup)**.
   (Or press **Use API mode instead** under a cookie-mode error.)
2. Press **Scan**. The first time, Google opens a sign-in window. Choose your account.
3. Because the app is in Testing mode you will see **"Google hasn't verified this app"**. This is normal for
   your own project. Click **Advanced**, then **Go to NyoDriveDown (unsafe)**, then **Continue / Allow**.

To go back, set **Connection** to **Cookie mode (no setup)**.

### API mode troubleshooting

| What you see | What to do |
| --- | --- |
| "Access blocked: NyoDriveDown has not completed the Google verification process" / error 403 `access_denied` | Add your Gmail as a **Test user** (B3a, point 6). |
| "bad client id" or "OAuth2 request failed" | The Client ID in `manifest.json` is wrong or you forgot `npm run build` and the reload arrow (B4). |
| "Invalid client" / "redirect_uri_mismatch" | The OAuth client must be type **Chrome Extension** and its Item ID must be exactly `ejejfncihjliiopghgcnfopiopddefen`. |
| The ID on `chrome://extensions` is different | You loaded the wrong folder or changed `"key"`. Remove the extension, load `dist` again. Run `npm run extension-id` to see what the ID should be. |
| "Drive API has not been used in project ... or it is disabled" | B2: enable the Google Drive API in the same project that owns the OAuth client. |

## Where does the extension ID come from?

Chrome builds the ID from the `"key"` in `manifest.json`: take the key (base64), decode it to bytes, compute
the SHA-256 of those bytes, keep the first 32 hexadecimal characters, then replace each hex digit
`0-9 a-f` with the letter `a-p` (`0` becomes `a`, `1` becomes `b`, ... `f` becomes `p`).

To print it for this project:

```powershell
npm run extension-id
```

It prints `ejejfncihjliiopghgcnfopiopddefen`. You do not need the matching private key; it was never kept.
