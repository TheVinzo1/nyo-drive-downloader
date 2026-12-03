// Modified-date filter: shown only when the scan knows modified times (API mode), in the side panel and
// the page panel. A seeded API-mode scan result is restored by the service worker (see perf-100k.mjs).
// Run: `npm run build && node scripts/smoke/date-filter.mjs`.
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID } from "./fake-google.mjs";

const failures = [];
const check = (ok, what, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures.push(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const day = (iso) => Date.parse(`${iso}T12:00:00`);

const dates = ["2026-01-05", "2026-02-10", "2026-03-15", "2026-04-20", "2026-05-25", "2026-06-30"];
const files = dates.map((d, i) => ({
  id: `d${i}`,
  name: `report-${d}.pdf`,
  path: `Reports/report-${d}.pdf`,
  treePath: [`report-${d}.pdf`],
  size: 1000 + i,
  mimeType: "application/pdf",
  kind: "doc",
  modifiedTime: day(d),
  mode: "media",
}));
const result = { root: { id: ROOT_ID, name: "Reports", source: "api" }, files, blocked: [], skipped: [], duplicates: [], folderCount: 1, scannedAt: Date.now() };

const fake = startFakeGoogle();
const { context, sw, extId, close } = await launch({ size: { width: 440, height: 820 }, hostRules: fake.hostRules });
await sw.evaluate(async (r) => {
  await chrome.storage.local.set({ "scan:result": r, "scan:state": { status: "done", rootName: r.root.name, mode: "api", scannedAt: r.scannedAt } });
}, result);
const browserCdp = await context.browser().newBrowserCDPSession();
const { targetInfos } = await browserCdp.send("Target.getTargets");
for (const w of targetInfos.filter((t) => t.type === "service_worker" && t.url.includes(extId))) await browserCdp.send("Target.closeTarget", { targetId: w.targetId });
await sleep(1500);

{
  const page = await context.newPage();
  await page.setViewportSize({ width: 440, height: 820 });
  await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
  await page.waitForSelector(".tree .row", { timeout: 15000 });
  await page.locator(".morefilters summary").click();
  check((await page.locator(".morefilters summary").innerText()) === "Size and date", "API-mode scan offers the date filter");
  check((await page.locator(".filters label.check").count()) === 0, "no unknown-size option when every size is known");
  await page.fill('input[aria-label="Modified on or after"]', "2026-03-01");
  await page.dispatchEvent('input[aria-label="Modified on or after"]', "change");
  await page.waitForTimeout(300);
  check((await page.locator(".filters .match").innerText()) === "4 of 6 files match", "from-date keeps the 4 newer files", await page.locator(".filters .match").innerText());
  await page.fill('input[aria-label="Modified on or before"]', "2026-05-25");
  await page.dispatchEvent('input[aria-label="Modified on or before"]', "change");
  await page.waitForTimeout(300);
  check((await page.locator(".filters .match").innerText()) === "3 of 6 files match", "the to-date is inclusive of that whole day", await page.locator(".filters .match").innerText());
  check((await page.locator(".bar .sel").innerText()).startsWith("3 files"), "footer follows the date range", (await page.locator(".bar .sel").innerText()).split("\n")[0]);
  await page.screenshot({ path: `${process.env.SHOTS || "/tmp"}/date-filter-sidepanel.png` });
  await page.getByRole("button", { name: "Reset filters" }).click();
  check((await page.locator(".filters .match").innerText()) === "6 files", "Reset filters clears the dates");
  await page.close();
}

{
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`https://drive.google.com/drive/folders/${ROOT_ID}`);
  const root = page.locator("#nyodrivedown-root");
  await root.waitFor({ timeout: 5000 });
  await page.waitForFunction(() => document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent === "SCANNED", null, { timeout: 15000 });
  await root.getByRole("button", { name: "Show file list" }).click();
  await root.locator(".morefilters summary").click();
  await root.locator('.morefilters input[aria-label="Modified on or after"]').fill("2026-03-01");
  await root.locator('.morefilters input[aria-label="Modified on or after"]').dispatchEvent("change");
  await page.waitForTimeout(400);
  check((await root.locator(".morefilters .match").innerText()) === "4 of 6 files match", "page panel date filter works too", await root.locator(".morefilters .match").innerText());
  check((await root.getByRole("button", { name: /Download selected/ }).innerText()).includes("(4)"), "Download selected follows the date filter", await root.getByRole("button", { name: /Download selected/ }).innerText());
  await page.close();
}

await close();
fake.close();
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : "\nAll date filter checks passed.");
process.exit(failures.length ? 1 : 0);
