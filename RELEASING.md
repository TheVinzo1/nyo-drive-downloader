# Releasing a new version

A release is a GitHub Release with one file attached: `nyodrivedown-<version>-load-unpacked.zip`.
People download it, unzip it and use **Load unpacked** in Chrome (see the README, "Install in 2 minutes").
They need no Node.js and no build.

A GitHub Actions workflow ([`.github/workflows/release.yml`](.github/workflows/release.yml)) does the work
when you push a tag. You only bump the version, tag, and push.

## Two different zips

| | Load-unpacked zip | Web Store zip |
| --- | --- | --- |
| Name | `nyodrivedown-<version>-load-unpacked.zip` | `nyodrivedown-<version>.zip` |
| Command | `npm run package:unpacked` | `npm run package` |
| For | People who install from GitHub | Upload to the Chrome Web Store |
| Layout | One folder `NyoDriveDown/` (the same name every version) with the extension inside, plus `START-HERE.txt` | `manifest.json` at the top of the zip |
| `"key"` in manifest | Kept, so the extension ID stays `ejejfncihjliiopghgcnfopiopddefen` (API mode needs it) | Removed (the Store makes its own ID) |
| Attached to the GitHub Release | Yes | No. Build it by hand when you submit to the Store ([STORE-PUBLISHING.md](STORE-PUBLISHING.md)) |

Both are written to `release/`, which git ignores.

## Steps

1. Pick the new number, for example `0.3.0`. Use whole numbers separated by dots (Chrome rejects anything else).
2. Change the version in **both** files, to the same number:
   - `manifest.json`: `"version": "0.3.0"`
   - `package.json`: `"version": "0.3.0"`

   (`package-lock.json` also has a version near the top. It is not used for releases, so it can be left alone.)
3. Check locally:

   ```bash
   npm ci
   npm run typecheck
   npm test
   npm run build
   npm run package:unpacked
   npm run verify:unpacked      # loads the zip in Chromium; run `npx playwright-core install chromium` once first
   npm run verify:update        # replaces the files of a loaded copy and reloads it: saved data must survive
   ```

4. Commit and merge the version bump to `main` (through a pull request, like any change). Wait for the CI check
   on the pull request to pass.
5. Tag the merged commit and push the tag. The tag is `v` plus the version:

   ```bash
   git checkout main
   git pull
   git tag v0.3.0
   git push origin v0.3.0
   ```

6. Open the **Actions** tab on GitHub and watch the **Release** run. When it is green, the release is at
   `https://github.com/TheVinzo1/nyo-drive-downloader/releases/latest`.
7. Open the release and check that the zip is attached and the install steps show. Write a short "what changed"
   if the generated list is not clear. You can edit the release text at any time.

## What the workflow checks

It stops, with a red run and no release, if:

- the tag does not match `manifest.json` (tag `v0.3.0` needs `"version": "0.3.0"`),
- `manifest.json` and `package.json` have different versions,
- typecheck, tests or the build fail,
- the zip does not load in Chromium (service worker starts, side panel renders, Drive panel appears, starts in
  cookie mode, extension ID is the expected one),
- replacing the files of a loaded copy and reloading it loses saved settings, history or license data.

If a run fails, fix the problem, delete the tag, and tag again:

```bash
git push origin --delete v0.3.0
git tag -d v0.3.0
# fix, merge, then tag and push again
```

If the release already exists and you push the tag again, the workflow replaces the zip on it.

## Pull request checks

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every pull request to `main` and every push to
`main`: typecheck, tests, build, a check that the load-unpacked zip loads in Chromium, and the update-in-place check.

## Good to know

- **Private repository:** the download links only work for people who can see the repository. If you make it
  private, testers need to be added as collaborators and signed in to GitHub, or you send them the zip yourself.
- **Updating testers:** the extension does not update itself. After a release, tell testers to follow
  "Update to a new version" in the README. The recommended way is to copy the new `NyoDriveDown/` folder contents
  over the folder they installed from (replace files), then click **Reload** on the extension card in
  `chrome://extensions`. That keeps their settings, history and license, because the manifest `"key"` keeps the
  extension ID and the folder path stays the same. This is why the zip folder name has no version in it.
  Removing and re-adding the extension also works but wipes that saved data, so it is only the fallback.
  `npm run verify:update` tests the recommended path in Chromium.
- **Manual first release without Actions:** run `npm run package:unpacked`, then on GitHub choose
  **Releases**, **Draft a new release**, create the tag `v<version>`, attach
  `release/nyodrivedown-<version>-load-unpacked.zip`, and publish.
