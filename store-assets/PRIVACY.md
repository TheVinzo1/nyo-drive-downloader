# NyoDriveDown - Privacy Policy

Last updated: 2 December 2026

NyoDriveDown is a Chrome extension that downloads the files of a Google Drive folder, one file at a time, to your computer.
This policy explains what it does with your data. The short version: **it has no server, no analytics and no tracking, and your data stays on your computer.**

## What the extension accesses

- **Your Google Drive files and folders.** After you sign in with Google and approve access, the extension reads the names, sizes, types and IDs of the files inside the folder you ask it to download, and asks Chrome to download those files. The permission it requests is read-only (`drive.readonly`). It cannot change, move or delete anything in your Drive.
- **Your Google sign-in token.** Google gives Chrome a short-lived access token. The extension uses it only to talk to Google's Drive API (`googleapis.com`). The extension never writes the token to storage, never logs it and never sends it anywhere else.

## What the extension stores

The extension stores the following **only on your computer**, in the browser's local extension storage:

- your settings (for example the number of parallel downloads),
- the list of files in the current download queue, with their status and progress,
- the result of the last folder scan (file names and paths),
- a record of files already downloaded, so a repeated download can skip them.

You can remove all of it at any time by removing the extension (`chrome://extensions`, then Remove).

## What the extension does NOT do

- It does not send your data, file names, file contents or Google account information to the developer or to any third party. The developer has no server and cannot see your data.
- It does not use analytics, advertising, tracking, crash reporting or cookies of its own.
- It does not sell or share data, and it does not use data for advertising, credit or lending decisions.
- It does not load or run code from the internet. All code ships inside the extension.

## Network connections

The extension only connects to Google's servers (`https://www.googleapis.com/`) to list and download the Drive files you ask for. Files are saved by Chrome's normal download feature into your Chrome download folder.

## Google user data and the Google API Services User Data Policy

NyoDriveDown's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. Data from your Drive is used only to provide the download feature you asked for.

## Your control

You can revoke NyoDriveDown's access to your Google account at any time at <https://myaccount.google.com/permissions>. You can remove the extension at any time from `chrome://extensions`.

## Changes

If this policy changes, the new version will be published at the same address with a new "Last updated" date.

## Contact

Questions about this policy: [YOUR EMAIL ADDRESS]
