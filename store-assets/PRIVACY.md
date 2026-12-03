# Nyo Drive Assistant - Privacy Policy

Last updated: 2 December 2026

Nyo Drive Assistant is a Chrome extension that downloads the files of a Google Drive folder, one file at a time, to your computer.
This policy explains what it does with your data. The short version: **it has no server, no analytics and no tracking, and your data stays on your computer.**

## What the extension accesses

Nyo Drive Assistant has two ways to connect to Google Drive. **Cookie mode** is the default. **API mode** is an optional backup that you only use if you turn it on in Settings.

- **Your Google Drive files and folders.** The extension reads the names, types and IDs of the files inside the folder you ask it to download, and asks Chrome to download those files. It only reads: it cannot change, move or delete anything in your Drive.
- **Your existing Google session (cookie mode).** In cookie mode the extension sends its requests to Google Drive (`drive.google.com`, `drive.usercontent.google.com`, `docs.google.com` and Google's download servers on `googleusercontent.com`), and Chrome attaches your existing Google sign-in to them, exactly as it does when you open Drive in a tab. The extension never reads, copies, stores or sends your Google cookies or password. It does not even have permission to read cookies.
- **Your Google sign-in token (API mode only).** If you switch to API mode and sign in, Google gives Chrome a short-lived access token with read-only access (`drive.readonly`). The extension uses it only to talk to Google's Drive API (`googleapis.com`). The extension never writes the token to storage, never logs it and never sends it anywhere else.

## What the extension stores

The extension stores the following **only on your computer**, in the browser's local extension storage:

- your settings (for example the connection mode and the number of parallel downloads),
- the list of files in the current download queue, with their status and progress,
- the result of the last folder scan (file names and paths),
- a record of files already downloaded, so a repeated download can skip them,
- the download history: for each of your last 50 downloads the folder name and link, the date, the counts, the total size and the names of files that failed with the reason (so you can retry them). Clear history in the side panel deletes it,
- the Drive folder link you last asked it to scan,
- the position and state of the panel on the Drive page.

When a download finishes or fails, the extension shows a desktop notification (the `notifications` permission). Its text is made on your computer from the folder name and the file counts, and nothing is sent anywhere. You can turn it off in Settings.

You can remove all of it at any time by removing the extension (`chrome://extensions`, then Remove).

## What the extension does NOT do

- It does not send your data, file names, file contents or Google account information to the developer or to any third party. The developer has no server and cannot see your data.
- It does not read or store your cookies, and it does not use analytics, advertising, tracking, crash reporting or cookies of its own.
- It does not sell or share data, and it does not use data for advertising, credit or lending decisions.
- It does not load or run code from the internet. All code ships inside the extension.
- The diagnostics report (Settings, Diagnostics) is only shown to you. It contains no file or folder names, and it is only shared if you copy it and send it yourself.

## Network connections

The extension only connects to Google's servers: `drive.google.com`, `drive.usercontent.google.com`, `docs.google.com` and `googleusercontent.com` in cookie mode, and `www.googleapis.com` in API mode. It uses them only to list and download the Drive files you ask for. Files are saved by Chrome's normal download feature into your Chrome download folder.

## Google user data and the Google API Services User Data Policy

In API mode, Nyo Drive Assistant's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. In both modes, data from your Drive is used only to provide the download feature you asked for.

## Your control

In cookie mode, Nyo Drive Assistant can only see what your signed-in Google account can see; sign out of Google in Chrome to stop it. If you used API mode, you can revoke Nyo Drive Assistant's access to your Google account at any time at <https://myaccount.google.com/permissions>. You can remove the extension at any time from `chrome://extensions`.

## Changes

If this policy changes, the new version will be published at the same address with a new "Last updated" date.

## Contact

Questions about this policy: [YOUR EMAIL ADDRESS]
