# Publishing Nyo Drive Assistant on the Chrome Web Store (unlisted, for yourself)

Goal: install Nyo Drive Assistant with one click on "Add to Chrome", like any Store extension, instead of "Load unpacked".

Why the Store? Chrome on normal Windows and Mac refuses extensions that are loaded from a `.crx` file or an unpacked
folder in a "normal" way (it nags you, or disables them after a restart). The only one-click route is the Chrome Web
Store. We publish as **Unlisted**: it does not show up in Store search, and only people who have the link can install it.

Everything the Store needs is already in this repository:

| What | Where |
| --- | --- |
| The upload zip | `npm run package` creates `release/nyodrivedown-<version>.zip` |
| Listing texts, permission justifications | [`store-assets/LISTING.md`](store-assets/LISTING.md) |
| Privacy policy | [`store-assets/PRIVACY.md`](store-assets/PRIVACY.md) and [`store-assets/privacy.html`](store-assets/privacy.html) |
| Images | `store-assets/icon-128.png`, `store-assets/promo-small-440x280.png`, `store-assets/screenshots/*.png` (1280x800) |

> **Cookie mode is the default (v0.2).** Nyo Drive Assistant works with the Google account you are already signed in to in
> Chrome, so the Store version needs **no OAuth client**. Parts 5 and 6 (OAuth) are optional: only do them if you also
> want the backup "API mode" to work in the Store version. What was checked for cookie mode is listed in
> [Cookie mode: what was re-checked](#cookie-mode-what-was-re-checked) at the end of this file.

---

## Part 1 - Make the zip

1. Open PowerShell in the project folder (click the File Explorer address bar, type `powershell`, press Enter).
2. Run `npm install` once.
3. Run:

   ```powershell
   npm run package
   ```

   This builds the extension and writes `release/nyodrivedown-0.2.0.zip` (the number is the `version` in
   `manifest.json`). It also checks the manifest (including the four Google host permissions cookie mode needs) and
   stops with a clear message if something is wrong.

   `manifest.json` has the placeholder `YOUR_CLIENT_ID...` until you do part 5. That is fine: the command prints a note
   that the optional API mode will not work in this zip, and still builds it. You can submit this zip; cookie mode (the
   default) works. If you want the command to refuse a zip without a real client ID (because you rely on API mode), run
   `npm run package -- --require-client-id`. (The old `--allow-placeholder` flag is still accepted and does nothing now.)

What is inside the zip: `manifest.json` at the top, `background.js`, `content.js`, `content.css`, `icons/`,
`sidepanel/`. Not inside: source maps, TypeScript sources, test code, the local fake-Drive test build, `.pem` files.

### The `"key"` field in `manifest.json`: removed from the zip, kept in the repo

`manifest.json` has a `"key"` that makes the unpacked ID stable (`ejejfncihjliiopghgcnfopiopddefen`). The Web Store
does not want it: the Store creates its own key and gives the item its own permanent ID. So `npm run package`
**removes `"key"` from the zip only** and leaves your `manifest.json` alone. (If you ever need to keep it, run
`npm run package -- --keep-key`; not recommended.)

Result: **the Store ID is different from `ejejfncihjliiopghgcnfopiopddefen`**, and it is fixed forever once the item
exists. Cookie mode does not care about the ID. Only an OAuth client for API mode needs the Store ID (part 5).

### How the ID stays stable

- The Store ID never changes for this item, however many updates you publish. Always update the **same** item
  (never create a second one) and the ID stays.
- To make a local `npm run build` / "Load unpacked" copy have the **same** ID as the Store version (so one OAuth client
  works for both), copy the Store item's public key into `manifest.json`:
  1. In the dashboard open your item, then **Package** in the left menu.
  2. Find the item's public key (look for **View public key** or a similar label), copy it.
  3. In `manifest.json` replace the value of `"key"` with it (one long line, no line breaks, no `-----BEGIN` lines).
  4. Run `npm run extension-id`. It must print the Store ID. `npm run package` still removes the key from the zip.

---

## Part 2 - Register a Chrome Web Store developer account ($5, one time)

1. Sign in to Chrome with the Gmail you want to publish with.
2. Turn on **2-Step Verification** for that Google account if it is not on (Google account, then Security, then 2-Step
   Verification). The Store requires it.
3. Open <https://chrome.google.com/webstore/devconsole>.
4. Accept the **Developer Agreement**.
5. Pay the **US$5 registration fee** (one time, any amount of extensions) with a card, when asked.
6. In the dashboard open **Account** (left menu) and fill in the contact email. Click the verification link that
   Google emails you. (If asked whether you are a "trader": as a private person publishing for yourself you are a
   **non-trader**.)

## Part 3 - Create the item and upload the zip

1. In the dashboard click **Add new item** (top right).
2. Click **Browse my files** (or drag the file in) and pick `release/nyodrivedown-0.2.0.zip`. Click **Upload**.
3. The item page opens. On the left you now have: **Package**, **Store listing**, **Privacy practices**,
   **Distribution**, **Test instructions**.
4. **Write down the item ID** (a 32-letter string of a-p letters, shown in the item page header or under
   **Package**). This is the extension ID. You only need it for part 5 (optional API mode).

## Part 4 - Fill in the listing

Use the texts in [`store-assets/LISTING.md`](store-assets/LISTING.md). Click **Save draft** after every tab.

**Store listing tab**

1. **Description**: paste the detailed description (LISTING.md section 3).
2. **Category**: Productivity. **Language**: English.
3. **Store icon**: upload `store-assets/icon-128.png`.
4. **Screenshots**: upload the five files from `store-assets/screenshots/` (1280x800).
5. **Small promo tile**: upload `store-assets/promo-small-440x280.png`.
6. Leave marquee tile, video and URLs empty.

(The title and short summary come from `manifest.json`: `name` and `description`. They are already set.)

**Privacy practices tab**

1. **Single purpose**: paste LISTING.md section 4.
2. **Permission justification**: one box per permission, paste the matching block from section 5.
3. **Remote code**: choose **No**.
4. **Data usage**: tick **Authentication information** and **Website content**, and the three certification boxes
   (section 6 explains why).
5. **Privacy policy URL**: the address of your hosted policy, see below.

**Distribution tab**

1. **Visibility**: choose **Unlisted** (not "Public", not "Private").
2. **Regions**: All regions (or just yours).
3. **Pricing**: Free.

**Test instructions tab**: paste LISTING.md section 7.

### Host the privacy policy (GitHub Pages, free)

The Store needs a web address for the policy. The repository is public, so GitHub Pages works:

1. Push this repository to GitHub (merge the pull request).
2. On GitHub open the repository, then **Settings**, then **Pages** (left menu).
3. **Source**: Deploy from a branch. **Branch**: `main`, folder `/ (root)`. Click **Save**.
4. Wait a minute. The policy is then at:
   `https://thevinzo1.github.io/nyo-drive-downloader/store-assets/privacy.html`
5. Open that address once to check it loads, and use it as the **Privacy policy URL**.

Before that, replace `[YOUR EMAIL ADDRESS]` in **both** `store-assets/privacy.html` and `store-assets/PRIVACY.md`
(they have the same text), commit and push. If you change the policy text later, change both files.

Quick alternative without Pages: use the GitHub link of `store-assets/PRIVACY.md`
(`https://github.com/TheVinzo1/nyo-drive-downloader/blob/main/store-assets/PRIVACY.md`). It works, but a real page is nicer.

## Part 5 (optional) - Connect an OAuth client to the Store ID, for API mode

**Skip this part unless you want the backup API mode in the Store version.** Cookie mode (the default) needs nothing
here. If you do want API mode: the Store ID (part 3, step 4) is not the old `ejejfncihjliiopghgcnfopiopddefen`, so
Google sign-in needs a client for the new ID.

1. Open <https://console.cloud.google.com> and pick the **Nyo Drive Assistant** project (see `SETUP.md`, "Optional backup
   mode", if you have not created it yet).
2. **APIs & Services**, then **Credentials** (or **Clients**).
3. Click **Create credentials**, then **OAuth client ID**.
4. **Application type**: **Chrome Extension**. **Name**: `Nyo Drive Assistant (Web Store)`.
5. **Item ID**: paste the Store ID. Click **Create**.
6. Copy the new **Client ID** (`123...apps.googleusercontent.com`).
7. In `manifest.json` replace the `client_id` value with it. Keep `"key"` as is, or replace it with the Store key from
   part 1 so local builds get the same ID.
8. Run `npm run package -- --require-client-id`. It now builds without the placeholder note.
9. In the dashboard open **Package**, click **Upload new package** and upload the new zip. (A draft that has not been
   submitted can have its package replaced; the version number may stay the same.)

You can keep the old client for unpacked testing, or delete it. A manifest can only name one `client_id`.

## Part 6 (API mode only) - Google OAuth: what "Testing" mode means

Everything in this part applies **only to API mode**. Cookie mode has no consent screen, no test users and no 7-day
sign-out: anyone who installs the extension and is signed in to Google in Chrome can use it.

In API mode Nyo Drive Assistant asks Google for the scope `drive.readonly` ("See and download all your Google Drive files"). Google classes
this as a **restricted scope**. That has consequences:

- **For you only (personal use, what this guide sets up):** keep the consent screen in **Testing** mode and add your
  Gmail as a **Test user** (Google Cloud Console, **Google Auth Platform** or **OAuth consent screen**, then
  **Audience**, then **Test users**, then **Add users**). This needs no review by Google and costs nothing. Limits:
  - Only the test users you list (up to 100) can sign in.
  - Google shows "Google hasn't verified this app". Click **Advanced**, then **Go to Nyo Drive Assistant (unsafe)**. That is
    expected for your own app.
  - **About every 7 days Google signs you out** in Testing mode. Click the extension, sign in again, approve. Your
    queue is kept.
- **For other people or the public:** anyone who is not a test user gets "Access blocked". To open it up you must
  press **Publish app** on the consent screen and pass Google's **OAuth verification** for a restricted scope. That
  needs a public privacy policy, a demo video, a verified domain and a yearly third-party **security assessment
  (CASA)** that usually costs money. Not worth it for a personal tool. Do not do this unless you really want to share
  Nyo Drive Assistant widely.
- Being an **Unlisted** Store item does not change any of this for API mode: only test users can *sign in* with it.
  Friends you share the link with can simply use cookie mode instead.

The Chrome Web Store review does not check your OAuth verification status. Reviewers test cookie mode, which needs no
setup (LISTING.md section 7).

## Part 7 - Submit for review and get the install link

1. In the dashboard open the item, check that **Store listing**, **Privacy practices** and **Distribution** show no red
   warnings. Fix anything it lists.
2. Click **Submit for review** (top right, or at the bottom of the page). Confirm. If it asks about **publishing type**,
   choose **Defer publishing** if you want to press the final button yourself, or leave the default (publish
   automatically after approval).
3. Wait. The status is shown on the item page. A first review commonly takes from a few days to about two weeks.
   Broad host permissions (several Google hosts) and `identity` can make it slower. You get an email at the contact
   address.
4. If it is rejected, the email names the policy. Typical fixes: permission justification text, privacy policy link not
   opening, missing single-purpose text. Fix, upload a new package if needed, and submit again.
5. When the status is **Published**, open the item in the dashboard and click **View in store** (or open **Store
   listing**). The link looks like
   `https://chromewebstore.google.com/detail/<name>/<Store ID>`, and the short form
   `https://chromewebstore.google.com/detail/<Store ID>` also works.
6. Open that link in Chrome and click **Add to Chrome**, then **Add extension**. Pin the icon from the puzzle-piece
   menu. Save the link: unlisted items cannot be found by search.
7. No sign-in step: make sure you are signed in to Google Drive in Chrome, open a Drive folder and use the Nyo Drive Assistant
   panel. Do the Chrome download settings from `SETUP.md` (download folder, "ask where to save" off).

## Part 8 - Publish an update

1. Change the code.
2. **Bump the version** in **both** `manifest.json` and `package.json` (for example `0.2.0` to `0.2.1`). The Store rejects
   a package whose version is not higher than the published one, and `npm run package` refuses if the two files differ.
3. Run `npm run package`. Then `npm run verify:package` to check the zip loads.
4. Dashboard, open the item, **Package**, **Upload new package**, pick `release/nyodrivedown-0.2.1.zip`.
5. Update listing texts or screenshots if needed (`npm run build:e2e` then `npm run store-assets` regenerates the images).
6. **Submit for review**. After approval, Chrome installs the update by itself within a few hours (or on
   `chrome://extensions` with Developer mode on, click **Update**).

If you use API mode and the extension ID or the OAuth client ever changes: repeat part 5.

## Checks that were run on this packaging

- `npm run package` builds with the normal production build, rejects source maps, TypeScript files, hidden files and
  the end-to-end test build, rejects a version mismatch or a missing `client_id` (the placeholder only prints a note,
  unless `--require-client-id`), checks the four cookie-mode host permissions and that every file named in the
  manifest exists, then writes the zip (reproducible: the same sources give the same zip).
- `npm run verify:package` unzips the zip, loads it into Chromium as an unpacked extension, and checks that the
  service worker starts, the manifest has no `"key"` and has the cookie-mode host permissions, the side panel renders
  without console errors, the panel is injected on a Drive folder page, and the extension starts in cookie mode.

## Cookie mode: what was re-checked

Done when cookie mode was merged on top of the packaging work (v0.2.0):

- `manifest.json` vs `store-assets/LISTING.md` section 5: every permission and host permission has its own block.
  New: `drive.usercontent.google.com`, `docs.google.com`, `*.googleusercontent.com`; `drive.google.com` now also lists
  folders; `identity` and `www.googleapis.com` are marked "optional API mode only". No `cookies` permission is used.
- LISTING.md: description (no sign-in needed), single purpose (both modes serve it), data usage (the extension never
  reads cookies itself; Chrome attaches the session), test instructions (reviewers can test with any Google account).
- `store-assets/PRIVACY.md` and `store-assets/privacy.html`: describe cookie mode, the Google hosts it contacts, and
  that the token exists only in API mode. Both files have the same text.
- History and notifications: the manifest now also has the `notifications` permission (desktop message when a batch
  ends, switchable in Settings); LISTING.md section 5 has its justification block, and PRIVACY.md / privacy.html list
  the download history (last 50 batches, local only) and the notification. No new host permission.
- `scripts/package.mjs`: placeholder `client_id` allowed (note only), `--require-client-id` added.
- The manifest `"key"` did not change.
- `npm run package` and `npm run verify:package` re-run and pass.
- Screenshots are side-panel views; the five Store screenshots were regenerated with `npm run build:e2e && npm run
  store-assets` (they use the local fake Drive in API mode, so exact sizes are shown).
