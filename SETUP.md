# NyoDriveDown - setup for beginners

This guide takes you from "nothing installed" to "NyoDriveDown downloads my Drive folder". Follow the steps
in order. Nothing here costs money. Plan for about 20 minutes, most of it clicking through Google's pages.

Your extension ID is fixed. It is:

```
ejejfncihjliiopghgcnfopiopddefen
```

You need this ID in step 4. It never changes, because the project has a fixed `"key"` in `manifest.json`.
(How the ID is calculated is explained at the end, in "Where does the extension ID come from?".)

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
   extension. You will load it into Chrome in step 6.

You will run `npm run build` again after step 5, so leave the PowerShell window open.

---

## Step 2 - Create a Google Cloud project

1. Open <https://console.cloud.google.com> and sign in with your Gmail account. Accept the terms if asked.
2. At the top left, click the **project picker** (it shows a project name or "Select a project").
3. In the window that opens click **New project** (top right).
4. Project name: `NyoDriveDown`. Leave "Location" as it is. Click **Create**.
5. Wait a few seconds, then click the bell icon or the project picker and choose **NyoDriveDown** so it is the
   active project (its name is shown at the top).

## Step 3 - Turn on the Google Drive API

1. In the left menu click **APIs & Services**, then **Library**. (If you do not see the left menu, click the
   three-line "hamburger" icon at the top left.)
2. In the search box type `Google Drive API` and click the result named **Google Drive API**.
3. Click the blue **Enable** button. Wait until you land on the "API enabled" page.

## Step 4 - Set up the consent screen and the OAuth client

### 4a. Consent screen (Google calls this "Google Auth Platform")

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

### 4b. OAuth client for a Chrome extension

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

## Step 5 - Put the Client ID into the extension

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

Do not change the `"key"` line. It is what keeps the extension ID the same.

## Step 6 - Load the extension into Chrome

1. In Chrome open `chrome://extensions` (type it in the address bar).
2. Turn on **Developer mode** (switch at the top right).
3. Click **Load unpacked** and select the **`dist`** folder of this project (not the project folder itself).
4. NyoDriveDown appears in the list. Check that the **ID** shown under its name is
   `ejejfncihjliiopghgcnfopiopddefen`. If it is different, the Client ID will not work. See "Troubleshooting".
5. Click the puzzle-piece icon in the Chrome toolbar and the **pin** next to NyoDriveDown, so the icon is
   always visible.

After any later `npm run build`, go back to `chrome://extensions` and click the round **reload** arrow on the
NyoDriveDown card.

## Step 7 - Chrome download settings (do this once, it saves headaches)

NyoDriveDown saves into Chrome's normal download folder, using sub-folders that match your Drive folders.

1. Open Chrome **Settings** (three dots at the top right, then Settings), then **Downloads**.
2. **Location**: click **Change** and pick a folder on the drive with enough free space, for example
   `D:\Drive Downloads`. If your C: drive is small and your folder is 1 TB, this step is essential.
3. Turn **OFF** "Ask where to save each file before downloading". If it is on, Chrome opens a "Save as"
   window for every single file and a folder of 5,000 files becomes impossible.
4. Make sure the drive you picked has at least as much free space as the folder you want to download.
   (An extension cannot read free disk space, so NyoDriveDown shows the size and asks you to check.)

## Step 8 - First download

1. Open a folder in Drive. A small dark NyoDriveDown panel floats at the bottom right. Press **Scan folder**,
   pick what you want (the tabs **All**, **Videos**, **Images** choose a type in one click; the list icon opens
   a file list with checkboxes), then press **Download selected**. Or click the NyoDriveDown toolbar icon to use
   the full side panel and paste a folder link there. Both show the same scan and the same downloads.
2. (Side panel route) Paste a Google Drive folder link.
3. The first time, Google opens a sign-in window. Choose your account.
4. Because the app is in Testing mode you will see **"Google hasn't verified this app"**. This is normal for
   your own project. Click **Advanced**, then **Go to NyoDriveDown (unsafe)**, then **Continue / Allow**.
5. The panel scans the folder, shows the size and a file tree. Untick what you do not want, press **Start**,
   and confirm.

---

## Troubleshooting

| What you see | What to do |
| --- | --- |
| "Access blocked: NyoDriveDown has not completed the Google verification process" / error 403 `access_denied` | Add your Gmail as a **Test user** (step 4a, point 6). |
| "bad client id" or "OAuth2 request failed" | The Client ID in `manifest.json` is wrong or you forgot `npm run build` and the reload arrow (step 5). |
| "Invalid client" / "redirect_uri_mismatch" | The OAuth client must be type **Chrome Extension** and its Item ID must be exactly `ejejfncihjliiopghgcnfopiopddefen`. |
| The ID on `chrome://extensions` is different | You loaded the wrong folder or changed `"key"`. Remove the extension, load `dist` again. Run `npm run extension-id` to see what the ID should be. |
| "Drive API has not been used in project ... or it is disabled" | Step 3: enable the Google Drive API in the same project that owns the OAuth client. |
| Chrome asks where to save every file | Step 7, point 3. |
| A file says "Drive quota hit, retry later" | Google limits very heavy downloads per file and per day. Wait (often up to 24 hours), then press **Retry failed**. |

## Where does the extension ID come from?

Chrome builds the ID from the `"key"` in `manifest.json`: take the key (base64), decode it to bytes, compute
the SHA-256 of those bytes, keep the first 32 hexadecimal characters, then replace each hex digit
`0-9 a-f` with the letter `a-p` (`0` becomes `a`, `1` becomes `b`, ... `f` becomes `p`).

To print it for this project:

```powershell
npm run extension-id
```

It prints `ejejfncihjliiopghgcnfopiopddefen`. You do not need the matching private key; it was never kept.
