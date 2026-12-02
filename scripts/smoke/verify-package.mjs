// Proves the Web Store zip really loads: unzips release/nyodrivedown-<version>.zip into a temp folder and
// loads that folder as an unpacked extension in Chromium (the same files the Store would serve).
// Run: npm run verify:package   (needs `npx playwright-core install chromium` once)
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const version = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
const zip = resolve(root, "release", `nyodrivedown-${version}.zip`);
if (!existsSync(zip)) {
  console.error(`Missing ${zip}. Run: npm run package`);
  process.exit(1);
}

const ok = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) process.exitCode = 1;
};

const unpacked = mkdtempSync(join(tmpdir(), "nyo-zip-"));
const extract = process.platform === "win32" ? spawnSync("tar", ["-xf", zip, "-C", unpacked]) : spawnSync("unzip", ["-q", zip, "-d", unpacked]);
ok("zip extracts", extract.status === 0);

const manifest = JSON.parse(readFileSync(join(unpacked, "manifest.json"), "utf8"));
ok("manifest.json is at the zip root", manifest.manifest_version === 3);
ok('no "key" in the packaged manifest', !("key" in manifest));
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
  console.log(`extension ID when loaded from the zip (no key): ${extId}`);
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
