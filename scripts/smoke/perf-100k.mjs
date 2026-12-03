// 100,000-file scan result in the side panel and the page panel: filters, search, folder exclude and the
// list views must stay responsive. The scan result is written to storage and the service worker stopped so
// it restores it on its next start (no 100k-file fake Drive needed). Run: `npm run build && node scripts/smoke/perf-100k.mjs`.
// Budgets are generous for a slow CI machine; the measured times are printed.
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID } from "./fake-google.mjs";

const failures = [];
const check = (ok, what, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures.push(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUDGET_MS = Number(process.env.PERF_BUDGET_MS ?? 600);

const KINDS = [
  ["video", "video/mp4", "mp4"],
  ["image", "image/jpeg", "jpg"],
  ["audio", "audio/mpeg", "mp3"],
  ["doc", "application/pdf", "pdf"],
  ["other", "application/octet-stream", "bin"],
];
const files = [];
for (let a = 0; a < 100; a++) {
  for (let b = 0; b < 10; b++) {
    for (let c = 0; c < 100; c++) {
      const i = a * 1000 + b * 100 + c;
      const [kind, mimeType, ext] = KINDS[i % 5];
      const name = `item-${String(i).padStart(6, "0")}.${ext}`;
      files.push({ id: `f${i}`, name, path: `Big Folder/Album ${a}/Part ${b}/${name}`, treePath: [`Album ${a}`, `Part ${b}`, name], size: 0, sizeUnknown: true, mimeType, kind, mode: "media" });
    }
  }
}
const result = { root: { id: ROOT_ID, name: "Big Folder", source: "cookie" }, files, blocked: [], skipped: [], duplicates: [], folderCount: 1100, scannedAt: Date.now() };
console.log(`${files.length.toLocaleString()} files generated`);

const fake = startFakeGoogle();
const sid = { name: "SID", value: "fake-session", domain: ".google.com", path: "/", secure: true, httpOnly: true, sameSite: "Lax", expires: Math.floor(Date.now() / 1000) + 86400 };
const { context, sw, extId, close } = await launch({ size: { width: 440, height: 820 }, hostRules: fake.hostRules, cookies: [sid] });
console.log("launched");
await sw.evaluate(async (r) => {
  await chrome.storage.local.set({ "scan:result": r, "scan:state": { status: "done", rootName: r.root.name, mode: "cookie", scannedAt: r.scannedAt } });
}, result);
console.log("stored");
// Stop the worker so its next start restores the scan from storage.
const browserCdp = await (context.browser() ?? (() => { throw new Error("no browser"); })()).newBrowserCDPSession();
const { targetInfos } = await browserCdp.send("Target.getTargets");
const workers = targetInfos.filter((t) => t.type === "service_worker" && t.url.includes(extId));
for (const w of workers) await browserCdp.send("Target.closeTarget", { targetId: w.targetId });
console.log(`stopped ${workers.length} service worker(s)`);
await sleep(1500);

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const timed = async (page, fn) => {
  const t = Date.now();
  await fn();
  await frames(page);
  return Date.now() - t;
};

// ---------------------------------------------------------------- side panel
{
  const page = await context.newPage();
  await page.setViewportSize({ width: 440, height: 820 });
  const t0 = Date.now();
  await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
  await page.waitForSelector(".tree .row", { timeout: 60000 }).catch(async (e) => {
    console.log("panel text:", (await page.locator("body").innerText()).slice(0, 400));
    await page.screenshot({ path: "/tmp/perf-timeout.png" });
    throw e;
  });
  check(true, "side panel shows the 100k tree", `${Date.now() - t0} ms from page load`);
  check(/^100,000 files$/.test(await page.locator(".filters .match").innerText()), "filter line counts 100,000 files", await page.locator(".filters .match").innerText());
  const rows = await page.locator(".tree .row").count();
  check(rows < 400, "only a window of the tree is in the DOM", `${rows} rows`);

  let ms = await timed(page, () => page.locator('.chips .chip:has-text("Images")').click());
  check(/^20,000 of 100,000 files match$/.test(await page.locator(".filters .match").innerText()) && ms < BUDGET_MS * 2, "type chip filters 100k files", `${ms} ms incl. click`);
  ms = await timed(page, () => page.locator('.chips .chip:has-text("Images")').click());
  await page.locator('.filters input[type="search"]').fill("item-05");
  const t1 = Date.now();
  await page.waitForFunction(() => /of 100,000 files match/.test(document.querySelector(".filters .match")?.textContent ?? ""), null, { timeout: 5000 });
  const searchMs = Date.now() - t1;
  check(/^10,000 of 100,000 files match$/.test(await page.locator(".filters .match").innerText()) && searchMs < BUDGET_MS * 2, "name search across 100k names", `${searchMs} ms after typing`);
  await page.getByRole("button", { name: "Reset filters" }).click();

  const exclude = page.getByRole("button", { name: "Exclude folder Album 0", exact: true });
  ms = await timed(page, () => exclude.click());
  check((await page.locator(".bar .sel").innerText()).startsWith("99,000 files"), "excluding a folder updates the count", (await page.locator(".bar .sel").innerText()).split("\n")[0]);
  check(ms < BUDGET_MS * 2, "exclude folder responds quickly with 100k files", `${ms} ms`);
  const box = page.locator('.tree .row:has(.name[title="Album 1"]) input[type="checkbox"]');
  ms = await timed(page, () => box.click());
  check((await page.locator(".bar .sel").innerText()).startsWith("98,000 files"), "unticking a folder with 1,000 files updates the count", `${ms} ms`);
  check(ms < BUDGET_MS * 2, "folder toggle responds quickly", `${ms} ms`);
  await page.close();
}

// ---------------------------------------------------------------- page panel
{
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`https://drive.google.com/drive/folders/${ROOT_ID}`);
  const root = page.locator("#nyodrivedown-root");
  await root.waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent === "SCANNED", null, { timeout: 15000 });
  await root.getByRole("button", { name: "Show file list" }).click();
  const t0 = Date.now();
  await root.locator(".list .item").first().waitFor({ timeout: 60000 });
  check(true, "page panel lists 100k files", `${Date.now() - t0} ms to first rows`);
  const rows = await root.locator(".list .item").count();
  check(rows < 100, "only visible rows are in the DOM", `${rows} rows`);

  let ms = await timed(page, () => root.getByRole("tab", { name: /^Images/ }).click());
  check(/20,000/.test(await root.locator(".list-foot").innerText()) || (await root.getByRole("button", { name: /Download selected/ }).innerText()).includes("20,000"), "Images tab filters 100k files", `${ms} ms incl. click`);
  check(ms < BUDGET_MS * 2, "tab switch responds quickly", `${ms} ms`);
  await root.getByRole("tab", { name: /^All/ }).click();
  await root.getByRole("button", { name: "Folders", exact: true }).click();
  await root.locator(".list .item.folder").first().waitFor();
  const exclude = root.getByRole("button", { name: "Exclude folder Album 0", exact: true });
  await exclude.scrollIntoViewIfNeeded();
  ms = await timed(page, () => exclude.click());
  check((await root.getByRole("button", { name: /Download selected/ }).innerText()).includes("99,000"), "excluding a folder updates Download selected", `${ms} ms`);
  check(ms < BUDGET_MS * 2, "page panel exclude responds quickly", `${ms} ms`);
  await page.close();
}

await close();
fake.close();
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : "\nAll 100k-file performance checks passed.");
process.exit(failures.length ? 1 : 0);
