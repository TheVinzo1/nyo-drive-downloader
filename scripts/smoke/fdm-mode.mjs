// Smoke test for FDM coexistence & per-folder link export in real Chromium (production build + fake Google).
// Run: `npm run build && node scripts/smoke/fdm-mode.mjs`.
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "./launch.mjs";
import { ROOT_ID, startFakeGoogle } from "./fake-google.mjs";

const LINK = `https://drive.google.com/drive/folders/${ROOT_ID}`;
const failures = [];
const check = (ok, what, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures.push(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const walk = (d, p = "") =>
  existsSync(d)
    ? readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), `${p}${n}/`) : [`${p}${n}`]))
    : [];

const fake = startFakeGoogle();
const sid = {
  name: "SID",
  value: "fake-session",
  domain: ".google.com",
  path: "/",
  secure: true,
  httpOnly: true,
  sameSite: "Lax",
  expires: Math.floor(Date.now() / 1000) + 86400,
};

// ---------------------------------------------------------------- 1. FDM per-folder export mode via Side Panel
{
  console.log("\n== FDM per-folder export mode ==");
  const downloadDir = mkdtempSync(join(tmpdir(), "nyo-fdm-"));
  const { context, sw, extId, close } = await launch({
    downloadDir,
    size: { width: 440, height: 820 },
    hostRules: fake.hostRules,
    cookies: [sid],
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.__copied.push(text);
        },
      },
      configurable: true,
    });
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
  await page.waitForSelector("#folder-link");

  // Configure FDM export engine and higher parallel limit in Settings
  await page.click('button:has-text("Settings")');
  const engineSel = page.locator('select[aria-label="Download engine"]');
  check((await engineSel.inputValue()) === "chrome", "Download engine defaults to chrome");
  await engineSel.selectOption("fdm-export");
  const parallelInput = page.locator('input[aria-label="Parallel downloads"]');
  await parallelInput.fill("12");
  await parallelInput.dispatchEvent("change");
  await sleep(250);
  const savedSettings = await sw.evaluate(async () => (await chrome.storage.local.get("settings")).settings);
  check(savedSettings.engine === "fdm-export" && savedSettings.parallel === 12, "Settings persist fdm-export and parallel=12", JSON.stringify(savedSettings));

  await page.click('button:has-text("Back")');
  await page.fill("#folder-link", LINK);
  await page.click('button:has-text("Scan")');
  await page.waitForSelector(".tree .row", { timeout: 20_000 });

  await page.click('button:has-text("Start")');
  await page.waitForSelector('button:has-text("Export for FDM")');
  await page.click('button:has-text("Export for FDM")');
  await page.waitForSelector(".fdm-export", { timeout: 20_000 });

  // Wait briefly for Chrome to finish writing all data: downloads to disk
  for (let i = 0; i < 30; i++) {
    const active = await sw.evaluate(() => chrome.downloads.search({ state: "in_progress" }));
    if (active.length === 0 && walk(downloadDir).length >= 5) break;
    await sleep(200);
  }

  const diskFiles = walk(downloadDir).sort();
  console.log("    files on disk:", diskFiles.join(", "));
  check(diskFiles.includes("Trip Photos/_fdm_folders.txt"), "wrote root _fdm_folders.txt");
  check(diskFiles.includes("Trip Photos/_fdm_urls.txt"), "wrote root _fdm_urls.txt");
  check(diskFiles.includes("Trip Photos/Sub/_fdm_urls.txt"), "created Sub/ folder and wrote _fdm_urls.txt");
  check(diskFiles.includes("Trip Photos/Sub/Nested/_fdm_urls.txt"), "created Sub/Nested/ folder and wrote _fdm_urls.txt");
  check(diskFiles.includes("Trip Photos/Old share/_fdm_urls.txt"), "created Old share/ folder and wrote _fdm_urls.txt");

  const nestedUrls = readFileSync(join(downloadDir, "Trip Photos/Sub/Nested/_fdm_urls.txt"), "utf8").trim().split(/\r?\n/);
  check(
    nestedUrls.length === 1 && nestedUrls[0].includes("fileEbin0001"),
    "Nested _fdm_urls.txt contains only e.bin URL",
    JSON.stringify(nestedUrls),
  );

  const panelText = await page.locator(".scroll").innerText();
  check(/FDM folder export ready: Trip Photos/.test(panelText), "side panel shows FDM folder export ready");
  check(/Per-folder FDM lists \(4 folders\)/.test(panelText), "side panel lists all 4 subfolders");

  // Test Copy URLs button
  await page.locator(".fdm-folder button:has-text('Copy URLs')").first().click();
  await page.waitForSelector(".fdm-folder button:has-text('Copied')");
  const copied = await page.evaluate(() => window.__copied.at(-1) ?? "");
  check(copied.includes("https://drive.usercontent.google.com/download?id="), "Copy URLs copies folder links to clipboard");

  // Verify CSV report records exported for FDM
  const csv = await page.evaluate(async () => {
    const res = await chrome.runtime.sendMessage({ type: "get-report" });
    return res.csv;
  });
  check(/exported for FDM/.test(csv), "CSV report marks items as exported for FDM");

  // Switching back to chrome engine does not falsely skip un-downloaded files
  await page.click('button:has-text("New folder")');
  await page.click('button:has-text("Settings")');
  await page.selectOption('select[aria-label="Download engine"]', "chrome");
  await sleep(200);
  const doneMap = await sw.evaluate(async (id) => (await chrome.storage.local.get(`done:${id}`))[`done:${id}`], ROOT_ID);
  check(!doneMap || Object.keys(doneMap).length === 0, "FDM export did not pollute doneIds disk history");

  check(errors.length === 0, "no console errors in FDM export smoke test", errors.join(" | "));
  await close();
}

// ---------------------------------------------------------------- 2. FDM extension interception simulation in Chrome mode
{
  console.log("\n== FDM Chrome extension interception simulation ==");
  const downloadDir = mkdtempSync(join(tmpdir(), "nyo-intercept-"));
  const { context, sw, extId, close } = await launch({
    downloadDir,
    size: { width: 440, height: 820 },
    hostRules: fake.hostRules,
    cookies: [sid],
  });

  // Simulate another extension (like FDM) immediately cancelling Chrome downloads as soon as they start
  await sw.evaluate(() => {
    chrome.downloads.onCreated.addListener((d) => {
      if (d.url.startsWith("https://")) void chrome.downloads.cancel(d.id).catch(() => {});
    });
  });

  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
  await page.fill("#folder-link", LINK);
  await page.click('button:has-text("Scan")');
  await page.waitForSelector(".tree .row", { timeout: 20_000 });
  await page.click('button:has-text("Start")');
  await page.click('button:has-text("Start download")');

  await page.waitForSelector('.banner.bad:has-text("Free Download Manager")', { timeout: 20_000 });
  const snap = await sw.evaluate(() => globalThis.nyo.queue("status"));
  check(snap.runState === "paused", "queue auto-paused on rapid USER_CANCELED burst", snap.runState);
  check((snap.fdmInterceptedCount ?? 0) >= 2, "recorded fdmInterceptedCount >= 2", String(snap.fdmInterceptedCount));
  check(snap.counts.pending > 0 && snap.counts.done === 0, "remaining files kept pending and none marked done", JSON.stringify(snap.counts));
  check(/drive\.usercontent\.google\.com/.test(snap.pauseReason ?? ""), "pauseReason tells user exact FDM skip domains");

  await close();
}

fake.close();
console.log(failures.length ? `\n${failures.length} check(s) FAILED:\n- ${failures.join("\n- ")}` : "\nAll FDM smoke checks passed.");
process.exit(failures.length ? 1 : 0);
