// Proves the recommended update path keeps saved data: take the load-unpacked zip, load it, save some data,
// replace the files in the SAME folder with a newer build (version bumped), call what the Reload
// button on the chrome://extensions card calls (developerPrivate.reload), and check the new version runs with the
// old chrome.storage data and the same extension ID.
// Run: npm run package:unpacked && npm run verify:update
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
const zip = resolve(root, "release", `nyodrivedown-${version}-load-unpacked.zip`);
if (!existsSync(zip)) {
  console.error(`Missing ${zip}. Run: npm run package:unpacked`);
  process.exit(1);
}
const ok = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) process.exitCode = 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const unzipTo = (dir) => {
  const r = process.platform === "win32" ? spawnSync("tar", ["-xf", zip, "-C", dir]) : spawnSync("unzip", ["-q", zip, "-d", dir]);
  if (r.status !== 0) throw new Error("could not unzip");
};

// The user's install: <home>/NyoDriveDown, loaded once with "Load unpacked".
const home = mkdtempSync(join(tmpdir(), "nyo-update-home-"));
unzipTo(home);
const installed = join(home, "NyoDriveDown");

// "Next version" as downloaded: unzipped somewhere else, with a higher version and one changed file.
const download = mkdtempSync(join(tmpdir(), "nyo-update-new-"));
unzipTo(download);
const fresh = join(download, "NyoDriveDown");
const newVersion = "99.0.0";
const freshManifest = JSON.parse(readFileSync(join(fresh, "manifest.json"), "utf8"));
freshManifest.version = newVersion;
writeFileSync(join(fresh, "manifest.json"), `${JSON.stringify(freshManifest, null, 2)}\n`);
writeFileSync(join(fresh, "marker-from-new-version.txt"), "new\n");

const profile = mkdtempSync(join(tmpdir(), "nyo-update-profile-"));
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  args: [`--disable-extensions-except=${installed}`, `--load-extension=${installed}`, "--no-sandbox", "--headless=new"],
  ignoreDefaultArgs: ["--disable-extensions"],
});
const worker = async () => {
  for (let i = 0; i < 80; i++) {
    const w = context.serviceWorkers().find((s) => s.url().startsWith("chrome-extension://"));
    if (w) return w;
    await sleep(250);
  }
  throw new Error("service worker did not start");
};
try {
  let sw = await worker();
  const idBefore = new URL(sw.url()).host;
  ok(`old version is running (v${version})`, (await sw.evaluate(() => chrome.runtime.getManifest().version)) === version);
  await sw.evaluate(() =>
    chrome.storage.local.set({
      settings: { mode: "api", concurrency: 7 },
      "done:test-folder": { "a/b.txt": 123 },
      license: { key: "TEST-KEY" },
    }),
  );

  // Replace the files in the same folder, like "copy and replace" in File Explorer.
  cpSync(fresh, installed, { recursive: true, force: true });
  ok("files on disk were replaced", JSON.parse(readFileSync(join(installed, "manifest.json"), "utf8")).version === newVersion);

  // The Reload button on the chrome://extensions card calls this.
  const manage = await context.newPage();
  await manage.goto("chrome://extensions");
  await manage.evaluate(async (id) => {
    // Step 4 of the install guide: the Developer mode switch on chrome://extensions.
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.reload(id, { failQuietly: false });
  }, idBefore);
  await manage.close();
  let after;
  await sleep(1500);
  const wake = await context.newPage(); // an idle MV3 worker only shows up once something talks to it
  for (let i = 0; i < 80; i++) {
    await wake.goto(`chrome-extension://${idBefore}/sidepanel/index.html`).catch(() => {});
    await sleep(250);
    const w = context.serviceWorkers().find((s) => s.url().startsWith("chrome-extension://"));
    if (!w) continue;
    try {
      const v = await w.evaluate(() => chrome.runtime.getManifest().version);
      if (v === newVersion) {
        after = w;
        break;
      }
    } catch {
      /* worker restarting */
    }
  }
  ok(`new version is running after Reload (v${newVersion})`, !!after);
  if (after) {
    ok("extension ID is unchanged", new URL(after.url()).host === idBefore);
    const data = await after.evaluate(() => chrome.storage.local.get(["settings", "done:test-folder", "license"]));
    ok("settings kept", data.settings?.mode === "api" && data.settings?.concurrency === 7);
    ok("history (already-downloaded record) kept", data["done:test-folder"]?.["a/b.txt"] === 123);
    ok("license kept", data.license?.key === "TEST-KEY");
  }
} finally {
  await context.close();
  for (const d of [home, download, profile]) rmSync(d, { recursive: true, force: true });
}
