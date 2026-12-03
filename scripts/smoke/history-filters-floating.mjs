// Floating panel on a Drive folder page: file types, name search, More filters, Files/Folders view with
// exclude, and the download history window (production build + fake Google). Records a video.
// Run: `npm run build && node scripts/smoke/history-filters-floating.mjs` (OUT=<video.webm>, SHOTS=<dir>).
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID } from "./fake-google.mjs";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const W = 1280;
const H = 800;
const shots = process.env.SHOTS || "/tmp/nyo-history-floating-shots";
const videoDir = mkdtempSync(join(tmpdir(), "nyo-history-floating-video-"));
mkdirSync(shots, { recursive: true });
const failures = [];
const check = (ok, what, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures.push(what);
};

const fake = startFakeGoogle();
const sid = { name: "SID", value: "fake-session", domain: ".google.com", path: "/", secure: true, httpOnly: true, sameSite: "Lax", expires: Math.floor(Date.now() / 1000) + 86400 };
const { context, sw, close } = await launch({ videoDir, size: { width: W, height: H }, hostRules: fake.hostRules, cookies: [sid] });
await context.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.style.cssText = "position:fixed;z-index:2147483647;width:18px;height:18px;border-radius:50%;background:rgba(255,80,80,.85);border:2px solid #fff;pointer-events:none;left:-40px;top:-40px;transform:translate(-50%,-50%)";
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = `${e.clientX}px`; c.style.top = `${e.clientY}px`; }, true);
  });
});
const page = await context.newPage();
await page.setViewportSize({ width: W, height: H });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const pause = (ms) => page.waitForTimeout(ms);
const root = page.locator("#nyodrivedown-root");
const waitLabel = (text, timeout = 20000) =>
  page.waitForFunction((t) => document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent === t, text, { timeout });
const click = async (loc) => {
  for (let i = 0; ; i++) {
    try {
      const b = await loc.boundingBox({ timeout: 3000 });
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
const foot = () => root.locator(".list-foot").innerText();
const matchLine = () => root.locator(".morefilters .match").innerText();
const folderRow = (name) => root.locator(".list .item.folder", { has: page.locator(`.name:text-is("${name}")`) });

await page.goto(`https://drive.google.com/drive/folders/${ROOT_ID}`);
await root.waitFor({ timeout: 5000 });
await waitLabel("READY", 8000);
await click(root.getByRole("button", { name: "Scan folder" }));
await waitLabel("SCANNED");
await click(root.getByRole("button", { name: "Show file list" }));
await root.locator(".list .item").first().waitFor();
await pause(500);
const allCount = (await root.locator(".list .item").count());
check(allCount === 12, "file list shows the 12 scanned files", String(allCount));
await page.screenshot({ path: `${shots}/p1-list.png` });

// -- filters
await click(root.getByRole("tab", { name: /^Images/ }));
check((await root.locator(".list .item").count()) === 1, "Images tab shows one file");
await click(root.getByRole("tab", { name: /^All/ }));
await root.locator(".search").fill("D.TXT");
await pause(500);
check((await root.locator(".list .item").count()) === 1, "name search finds d.txt, case-insensitive");
await root.locator(".search").fill("");
await pause(400);
await click(root.locator(".morefilters summary"));
check(/Size and date|More filters/.test(await root.locator(".morefilters summary").innerText()), "More filters opens");
check((await root.locator('.morefilters input[type="date"]').count()) === 0, "no date filter in cookie mode");
await root.locator('.morefilters input[aria-label="Smallest file size in megabytes"]').fill("1");
await root.locator('.morefilters input[aria-label="Smallest file size in megabytes"]').dispatchEvent("change");
await pause(300);
check(/Size limits skip files whose size is not known/.test(await root.locator(".morefilters .hint").first().innerText()), "size filter explains unknown sizes in the panel");
await root.locator(".morefilters label.check input").check();
await pause(400);
check(/^0 of 12/.test(await matchLine()), "leaving out unknown sizes empties the match", await matchLine());
await page.screenshot({ path: `${shots}/p2-more-filters.png` });
await click(root.getByRole("button", { name: "Reset filters" }));
await pause(400);
check((await matchLine()) === "12 files" && (await root.locator(".list .item").count()) >= 8, "Reset filters brings all files back", `${await root.locator(".list .item").count()} rows visible; ${await matchLine()}`);
await click(root.locator(".morefilters summary"));

// -- folders view
await click(root.getByRole("button", { name: "Folders", exact: true }));
await root.locator(".list .item.folder").first().waitFor();
check((await root.locator(".list .item.folder").count()) === 2, "Folders view lists the top-level folders", String(await root.locator(".list .item.folder").count()));
await click(folderRow("Sub").locator(".chev"));
check((await root.locator(".list .item.folder").count()) === 3, "expanding Sub shows Nested");
const beforeFoot = await foot();
await click(root.getByRole("button", { name: "Exclude folder Sub", exact: true }));
check((await folderRow("Sub").locator(".tag").innerText()) === "Excluded", "Exclude tags the folder");
check((await foot()) !== beforeFoot, "the list footer count changes", `${beforeFoot.replace(/\n/g, " ")} -> ${(await foot()).replace(/\n/g, " ")}`);
const dl = await root.getByRole("button", { name: /Download selected/ }).innerText();
check(/\(10\)/.test(dl), "Download selected counts 10 files", dl);
await page.screenshot({ path: `${shots}/p3-excluded.png` });
await click(folderRow("Sub").locator('input[type="checkbox"]'));
check(/\(12\)/.test(await root.getByRole("button", { name: /Download selected/ }).innerText()), "ticking the folder brings its files back");
await click(root.getByRole("button", { name: "Expand Sub" }).or(folderRow("Sub").locator(".chev")).first().and(root.locator('.chev[aria-expanded="false"]')).first()).catch(() => {});

// untick one nested file via the Files view, folder shows indeterminate
await click(root.getByRole("button", { name: "Files", exact: true }));
await click(root.locator('.list input[aria-label="Select d.txt"]'));
await click(root.getByRole("button", { name: "Folders", exact: true }));
check(await folderRow("Sub").locator('input[type="checkbox"]').evaluate((el) => el.indeterminate), "a folder with one file unticked is indeterminate");
await page.screenshot({ path: `${shots}/p4-indeterminate.png` });
await click(root.getByRole("button", { name: "Files", exact: true }));
await click(root.locator('.list input[aria-label="Select d.txt"]'));

// -- download, then the history window
await click(root.getByRole("button", { name: /Download selected/ }));
await waitLabel("DOWNLOADING");
await waitLabel("FINISHED", 90000);
await pause(600);
await click(root.getByRole("button", { name: "Download history" }));
await root.locator(".history-win .batch").first().waitFor({ timeout: 5000 });
const card = root.locator(".history-win .batch").first();
check((await card.locator(".bname").innerText()) === "Trip Photos", "history window lists the batch");
check(/Finished with errors/i.test(await card.locator(".status-pill").innerText()), "status pill shows the outcome");
check((await card.getByRole("button", { name: /^Retry \d+ failed$/ }).count()) === 1 && (await card.getByRole("button", { name: "Open in Chrome downloads" }).count()) === 1, "Retry failed and Open in Chrome downloads are offered");
check((await card.getByRole("button", { name: "Re-run" }).count()) === 0, "Re-run is left to the side panel");
await page.screenshot({ path: `${shots}/p5-history.png` });
await pause(1200);
await sw.evaluate(() => {
  globalThis.__tabs = [];
  chrome.tabs.create = async (p) => { globalThis.__tabs.push(p.url); return {}; };
});
await click(card.getByRole("button", { name: "Open in Chrome downloads" }));
check((await sw.evaluate(() => globalThis.__tabs))[0] === "chrome://downloads/?q=Trip%20Photos", "Open in Chrome downloads asks for the downloads page");
await click(card.getByRole("button", { name: /^Retry \d+ failed$/ }));
await pause(1500);
await waitLabel("FINISHED", 60000);
await click(root.getByRole("button", { name: "Close history" }));
check((await root.locator(".history-win:not(.hidden)").count()) === 0, "the history window closes");

check(errors.length === 0, "no console errors on the page", errors.join(" | "));
const video = page.video();
await close();
fake.close();
if (!failures.length) copyFileSync(await video.path(), process.env.OUT ?? "/tmp/nyo-history-floating.webm");
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : "\nAll floating panel history/filter checks passed.");
process.exit(failures.length ? 1 : 0);
