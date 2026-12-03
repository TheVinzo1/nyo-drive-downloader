// Side panel: filters, folder select/exclude, download history, notifications (production build + fake Google).
// Records a video and screenshots.
// Run: `npm run build && node scripts/smoke/history-filters-panel.mjs` (OUT=<video.webm>, SHOTS=<dir>).
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID } from "./fake-google.mjs";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const W = 440;
const H = 820;
const LINK = `https://drive.google.com/drive/folders/${ROOT_ID}`;
const shots = process.env.SHOTS || "/tmp/nyo-history-shots";
const videoDir = mkdtempSync(join(tmpdir(), "nyo-history-video-"));
mkdirSync(shots, { recursive: true });
const failures = [];
const check = (ok, what, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures.push(what);
};

const fake = startFakeGoogle();
const sid = { name: "SID", value: "fake-session", domain: ".google.com", path: "/", secure: true, httpOnly: true, sameSite: "Lax", expires: Math.floor(Date.now() / 1000) + 86400 };
const { context, sw, extId, close } = await launch({ videoDir, size: { width: W, height: H }, hostRules: fake.hostRules, cookies: [sid] });
await context.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.style.cssText = "position:fixed;z-index:2147483647;width:18px;height:18px;border-radius:50%;background:rgba(255,80,80,.85);border:2px solid #fff;pointer-events:none;left:-40px;top:-40px;transform:translate(-50%,-50%)";
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = `${e.clientX}px`; c.style.top = `${e.clientY}px`; }, true);
  });
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.setViewportSize({ width: W, height: H });
const pause = (ms) => page.waitForTimeout(ms);
const click = async (loc) => {
  for (let i = 0; ; i++) {
    try {
      await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
      const b = await loc.boundingBox();
      if (!b) throw new Error("not attached");
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
      await pause(200);
      await loc.click({ timeout: 3000 });
      break;
    } catch (e) {
      if (i >= 4 || !/not attached|detached|Timeout/i.test(String(e))) throw e;
      await pause(300);
    }
  }
  await pause(400);
};
const matchLine = () => page.locator(".filters .match").innerText();
const footerText = () => page.locator(".bar .sel").innerText().catch(() => "");
const row = (name) => page.locator(`.tree .row:has(.name[title="${name}"])`);
const queue = () => sw.evaluate(() => globalThis.nyo.queue("status"));
const history = () => page.evaluate(() => chrome.runtime.sendMessage({ type: "get-history" }).then((r) => r.history));

// Count notifications the extension asks Chrome to show (headless Chrome shows none).
await sw.evaluate(() => {
  globalThis.__notes = [];
  const orig = chrome.notifications.create.bind(chrome.notifications);
  chrome.notifications.create = (...a) => {
    const opts = a.find((x) => x && typeof x === "object");
    globalThis.__notes.push(opts);
    return orig(...a);
  };
});

await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await pause(600);
await page.fill("#folder-link", LINK);
await click(page.locator('button:has-text("Scan")'));
await page.waitForSelector(".tree .row", { timeout: 20000 });
await pause(800);

// -- history is empty before the first download
await click(page.locator('.link-btn:has-text("History")'));
check(/No downloads yet/.test(await page.locator(".scroll").innerText()), "history starts empty");
await page.screenshot({ path: `${shots}/h0-empty-history.png` });
await click(page.locator('.link-btn:has-text("History")'));
await page.waitForSelector(".tree .row");

// -- filters
const total = await matchLine();
check(/^\d+ files$/.test(total), "match line shows the total with no filter", total);
const totalN = Number(total.match(/\d+/)[0]);
check((await page.locator('.filters input[type="date"]').count()) === 0, "modified-date filter is hidden in cookie mode (no dates)");
check((await page.locator(".filters .morefilters summary").innerText()) === "Size", "without dates the extra filters are just Size");
check((await page.locator(".filters label.check").count()) === 1, "unknown-size option is offered in cookie mode");
await page.screenshot({ path: `${shots}/f1-filters.png` });

await click(page.locator('.chips .chip:has-text("Images")'));
check((await matchLine()) === `1 of ${totalN} files match`, "Images chip keeps the one image", await matchLine());
check(/^1 /.test(await footerText()), "footer count follows the filter", await footerText());
await page.screenshot({ path: `${shots}/f2-images.png` });
await click(page.locator('.chips .chip:has-text("Images")'));

await page.fill('.filters input[type="search"]', "D.TXT");
await pause(400);
check((await matchLine()) === `1 of ${totalN} files match`, "name search is case-insensitive", await matchLine());
await page.fill('.filters input[type="search"]', "([");
await pause(400);
check((await matchLine()) === `0 of ${totalN} files match`, "regex characters are searched literally", await matchLine());
check(errors.length === 0, "no error for a half-typed regex", errors.join("|"));
await click(page.getByRole("button", { name: "Reset filters" }));
check((await matchLine()) === `${totalN} files`, "Reset filters restores everything", await matchLine());

await click(page.locator(".morefilters summary"));
await page.fill('input[aria-label="Smallest file size in megabytes"]', "1");
await page.dispatchEvent('input[aria-label="Smallest file size in megabytes"]', "change");
await pause(300);
check(/Size limits skip files whose size is not known/.test(await page.locator(".filters .hint").first().innerText()), "size filter explains unknown sizes");
check((await matchLine()) === `${totalN} of ${totalN} files match`, "unknown-size files stay in by default", await matchLine());
await click(page.locator(".filters label.check input"));
check((await matchLine()) === `0 of ${totalN} files match`, "leaving out unknown sizes removes them", await matchLine());
await click(page.getByRole("button", { name: "Reset filters" }));

// -- folders: exclude, indeterminate
const before = Number((await footerText()).match(/\d+/)[0]);
await click(page.getByRole("button", { name: "Expand Sub", exact: true }));
await click(page.getByRole("button", { name: "Exclude folder Sub", exact: true }));
const after = Number((await footerText()).match(/\d+/)[0]);
check(before - after === 2, "Exclude folder removes the 2 files under Sub (one nested)", `${before} -> ${after}`);
check((await row("Sub").locator(".tag").innerText()) === "Excluded", "the folder row is tagged Excluded");
await page.screenshot({ path: `${shots}/d1-excluded-folder.png` });
await click(row("Sub").locator('input[type="checkbox"]'));
check(Number((await footerText()).match(/\d+/)[0]) === before, "ticking the folder again brings its files back", await footerText());
await click(row("d.txt").locator('input[type="checkbox"]'));
check(await row("Sub").locator('input[type="checkbox"]').evaluate((el) => el.indeterminate), "unticking one file leaves the folder indeterminate");
check(/^\d+\/\d+/.test(await row("Sub").locator(".size").innerText()), "folder row shows selected/total", await row("Sub").locator(".size").innerText());
await page.screenshot({ path: `${shots}/d2-indeterminate.png` });
await click(row("d.txt").locator('input[type="checkbox"]'));
// leave Old share out of the download: exercised again below through the history batch
await click(page.getByRole("button", { name: "Exclude folder Old share", exact: true }));
const toDownload = Number((await footerText()).match(/\d+/)[0]);

// -- download, finishing with errors; one notification
await click(page.locator('button:has-text("Start")'));
await click(page.locator('button:has-text("Start download")'));
await page.waitForSelector('button:has-text("New folder")', { timeout: 90000 });
await pause(1000);
const q1 = await queue();
const items1 = (await sw.evaluate(() => chrome.storage.local.get("queue:state")))["queue:state"]?.items ?? [];
check(items1.length === toDownload, "the queue holds only the ticked files", `${items1.length} of ${toDownload}`);
check(!items1.some((i) => /r\.txt$/.test(i.path ?? i.name)), "files of the excluded folder were not queued");
const notes1 = await sw.evaluate(() => globalThis.__notes);
check(notes1.length === 1, "one notification asked for when the batch ended", String(notes1.length));
check(/finished with errors|with errors/i.test(notes1[0]?.title ?? "") && /failed/.test(notes1[0]?.message ?? ""), "notification names the outcome and counts", `${notes1[0]?.title} / ${notes1[0]?.message}`);

// -- history
await click(page.locator('.link-btn:has-text("History")'));
await page.waitForSelector(".batch");
const cards = await page.locator(".batch").count();
const card = page.locator(".batch").first();
check(cards === 1 && (await card.locator(".bname").innerText()) === "Trip Photos", "history lists the batch by folder name");
check(/Finished with errors/i.test(await card.locator(".status-pill").innerText()), "status pill says it finished with errors", await card.locator(".status-pill").innerText());
const sum = await card.locator(".bsum").innerText();
check(/\d+ of \d+ files/.test(sum) && /2 failed/.test(sum), "summary line has counts", sum);
await page.screenshot({ path: `${shots}/h1-history.png` });
check((await card.getByRole("button", { name: /^Retry \d+ failed$/ }).count()) === 1, "Retry failed is offered");
check((await card.getByRole("button", { name: "Open in Chrome downloads" }).count()) === 1, "Open in Chrome downloads is offered");
check((await card.getByRole("button", { name: "Re-run" }).count()) === 1, "Re-run is offered");

// turn notifications off, then retry the failures
await click(page.locator('.link-btn:has-text("Settings")'));
await click(page.locator('input[aria-label="Notify when a download finishes"]'));
check((await sw.evaluate(() => chrome.storage.local.get("settings").then((g) => g.settings.notify))) === false, "the setting turns notifications off");
await page.screenshot({ path: `${shots}/s1-notify-setting.png` });
await click(page.locator('.link-btn:has-text("Settings")'));
await click(page.locator('.link-btn:has-text("History")'));
await click(page.locator(".batch").first().getByRole("button", { name: /^Retry \d+ failed$/ }));
await pause(1500);
await page.waitForSelector('button:has-text("New folder")', { timeout: 60000 });
await pause(1000);
check((await sw.evaluate(() => globalThis.__notes)).length === 1, "no notification with the setting off");
await click(page.locator('.link-btn:has-text("History")'));
await page.waitForSelector(".batch");
let list = await history();
check(list.length === 1 && !list[0].retryOf, "retrying the batch the queue still holds keeps it as one batch", JSON.stringify(list.map((b) => [b.status, b.counts])));

// a different folder first, then retry the older batch: that becomes a new batch pointing back
await click(page.locator('.link-btn:has-text("History")'));
await click(page.locator('button:has-text("New folder")'));
await page.fill("#folder-link", "https://drive.google.com/drive/folders/folderSub001");
await click(page.locator('button:has-text("Scan")'));
await page.waitForSelector(".tree .row", { timeout: 20000 });
await click(page.locator('button:has-text("Start")'));
await click(page.locator('button:has-text("Start download")'));
await page.waitForSelector('button:has-text("New folder")', { timeout: 60000 });
await pause(1000);
await click(page.locator('.link-btn:has-text("History")'));
await page.waitForSelector(".batch");
list = await history();
check(list.length === 2 && list[0].rootName === "Sub" && list[0].status === "completed", "a second folder is a second history entry, newest first", JSON.stringify(list.map((b) => [b.rootName, b.status])));
await page.screenshot({ path: `${shots}/h3-two-batches.png` });
await click(page.locator(".batch").nth(1).getByRole("button", { name: /^Retry \d+ failed$/ }));
await pause(1500);
await page.waitForSelector('button:has-text("New folder")', { timeout: 60000 });
await pause(1000);
list = await history();
check(list.length === 3 && list[0].retryOf === list[2].id && list[0].rootName === "Trip Photos", "retrying an older batch makes a new batch linked to it", JSON.stringify(list.map((b) => [b.rootName, b.retryOf ? "retry" : "-"])));
check((await sw.evaluate(() => globalThis.__notes)).length === 1, "still no notification with the setting off");
await click(page.locator('.link-btn:has-text("History")'));
await page.waitForSelector(".batch");

await sw.evaluate(() => {
  globalThis.__tabs = [];
  chrome.tabs.create = async (p) => { globalThis.__tabs.push(p.url); return {}; };
});
await click(page.locator(".batch").first().getByRole("button", { name: "Open in Chrome downloads" }));
await pause(500);
const urls = await sw.evaluate(() => globalThis.__tabs);
check(urls.length === 1 && urls[0] === "chrome://downloads/?q=Trip%20Photos", "Open in Chrome downloads searches the downloads page for the folder", urls.join(","));

// clear history asks first
await click(page.getByRole("button", { name: "Clear history", exact: true }));
check((await page.locator(".confirm").count()) === 1, "Clear history asks for confirmation");
await page.screenshot({ path: `${shots}/h2-clear-confirm.png` });
await click(page.locator(".confirm .btn.danger"));
await pause(600);
check(/No downloads yet/.test(await page.locator(".scroll").innerText()) && (await history()).length === 0, "history is empty after clearing");

check(errors.length === 0, "no console errors in the panel", errors.join(" | "));
const video = page.video();
await close();
fake.close();
if (!failures.length) copyFileSync(await video.path(), process.env.OUT ?? "/tmp/nyo-history-panel.webm");
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : "\nAll history/filter side panel checks passed.");
process.exit(failures.length ? 1 : 0);
