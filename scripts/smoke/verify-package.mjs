// Proves a release zip really loads: unzips it into a temp folder and loads the extension as an unpacked
// extension in Chromium (the same files the Store, or a person using "Load unpacked", would get).
// Run: npm run verify:package            checks release/nyodrivedown-<version>.zip (Web Store upload)
//      npm run verify:unpacked           checks release/nyodrivedown-<version>-load-unpacked.zip (GitHub Release)
// Needs `npx playwright-core install chromium` once.
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
const unpackedZip = process.argv.includes("--unpacked");
const zip = resolve(root, "release", `nyodrivedown-${version}${unpackedZip ? "-load-unpacked" : ""}.zip`);
if (!existsSync(zip)) {
  console.error(`Missing ${zip}. Run: npm run ${unpackedZip ? "package:unpacked" : "package"}`);
  process.exit(1);
}

const ok = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) process.exitCode = 1;
};

const extracted = mkdtempSync(join(tmpdir(), "nyo-zip-"));
const extract = process.platform === "win32" ? spawnSync("tar", ["-xf", zip, "-C", extracted]) : spawnSync("unzip", ["-q", zip, "-d", extracted]);
ok("zip extracts", extract.status === 0);

let unpacked = extracted;
if (unpackedZip) {
  const top = readdirSync(extracted).sort();
  const folderName = `NyoDriveDown-${version}`;
  ok("zip holds one extension folder plus START-HERE.txt", top.length === 2 && top.includes(folderName) && top.includes("START-HERE.txt"));
  ok("manifest.json is not loose at the zip root", !top.includes("manifest.json"));
  unpacked = join(extracted, folderName);
  ok("manifest.json is directly inside the extension folder", existsSync(join(unpacked, "manifest.json")));
}

const manifest = JSON.parse(readFileSync(join(unpacked, "manifest.json"), "utf8"));
ok(unpackedZip ? "manifest is Manifest V3" : "manifest.json is at the zip root", manifest.manifest_version === 3);
if (unpackedZip) {
  const srcKey = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8")).key;
  ok('"key" is kept, so the extension ID is stable', manifest.key === srcKey);
} else ok('no "key" in the packaged manifest', !("key" in manifest));
ok("no source maps in the zip", !JSON.stringify(readdirSync(unpacked, { recursive: true })).includes(".map"));
for (const host of ["https://drive.google.com/*", "https://drive.usercontent.google.com/*", "https://docs.google.com/*", "https://*.googleusercontent.com/*"]) {
  ok(`cookie-mode host permission ${host}`, manifest.host_permissions?.includes(host));
}

const profile = mkdtempSync(join(tmpdir(), "nyo-zip-profile-"));
mkdirSync(profile, { recursive: true });
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  args: [`--disable-extensions-except=${unpacked}`, `--load-extension=${unpacked}`, "--no-sandbox", "--headless=new"],
  ignoreDefaultArgs: ["--disable-extensions"],
  viewport: { width: 440, height: 820 },
});
try {
  let sw = context.serviceWorkers()[0];
  for (let i = 0; i < 60 && !sw; i++) {
    await new Promise((r) => setTimeout(r, 250));
    sw = context.serviceWorkers()[0];
  }
  ok("service worker starts", !!sw);
  const extId = new URL(sw.url()).host;
  console.log(`extension ID when loaded from the zip: ${extId}`);
  if (unpackedZip) ok("extension ID is the documented one", extId === "ejejfncihjliiopghgcnfopiopddefen");
  const loaded = await sw.evaluate(() => chrome.runtime.getManifest());
  ok(`Chrome accepted the manifest (v${loaded.version})`, loaded.version === version);

  const page = await context.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
  await page.waitForSelector("#folder-link", { timeout: 5000 });
  ok("side panel renders", true);
  ok("side panel has no console errors", errors.length === 0);

  const drive = await context.newPage();
  await context.route("https://drive.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Drive</title><body></body>" }));
  await drive.goto("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn");
  await drive.locator("#nyodrivedown-root").waitFor({ timeout: 5000 }).then(
    () => ok("Drive folder panel is injected", true),
    () => ok("Drive folder panel is injected", false),
  );
  const mode = await sw.evaluate(async () => (await chrome.storage.local.get("settings")).settings?.mode ?? "cookie");
  ok("the packaged extension starts in cookie mode", mode === "cookie");
  const menus = await sw.evaluate(() => chrome.permissions.getAll());
  console.log("granted permissions:", JSON.stringify(menus));
} finally {
  await context.close();
}
