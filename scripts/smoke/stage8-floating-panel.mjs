// Stage 8: the floating panel on drive.google.com, against the fake Drive.
// Run after `npm run build:e2e`:  NYO_E2E=1 node scripts/smoke/stage8-floating-panel.mjs
import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const shots = process.env.NYO_SHOTS ?? "/tmp/nyo-shots";
mkdirSync(shots, { recursive: true });
const downloadDir = mkdtempSync(join(tmpdir(), "nyo-dl-"));
const fake = await startFakeDrive();
const { context, sw, extId, close } = await launch({ downloadDir });

const results = [];
const ok = (name, cond, extra = "") => {
  results.push(cond);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
  if (!cond) process.exitCode = 1;
};
const walk = (d, p = "") => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), p + n + "/") : [`${p}${n}`]));

// A stand-in for a Drive folder page. 
const html = `<!doctype html><title>Summer Trip 2026 - Google Drive</title>
<style>
  body { margin: 0; font: 14px Roboto, Arial, sans-serif; background: #fff; color: #202124; }
  header { height: 64px; border-bottom: 1px solid #dadce0; display: flex; align-items: center; padding: 0 24px; font-size: 22px; color: #5f6368; }
  main { padding: 24px; }
  .crumb { font-size: 18px; margin-bottom: 16px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, 220px); gap: 16px; }
  .card { height: 160px; border: 1px solid #dadce0; border-radius: 8px; background: #f1f3f4; }
</style>
<header>Drive</header>
<main><div class="crumb">My Drive &gt; Summer Trip 2026</div><div class="grid">${Array.from({ length: 12 }, () => '<div class="card"></div>').join("")}</div></main>`;
await context.route("https://drive.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: html }));

const page = await context.newPage();
await page.setViewportSize({ width: 1280, height: 800 });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

const root = page.locator("#nyodrivedown-root");
const label = () => root.locator(".status-label").innerText();
const headline = () => root.locator(".headline").innerText();
const waitLabel = (text, timeout = 20000) => page.waitForFunction((t) => document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent === t, text, { timeout });

// -- appears only on folder pages
await page.goto("https://drive.google.com/drive/my-drive");
await page.waitForTimeout(600);
ok("no panel on My Drive", (await root.count()) === 0);
await page.evaluate(() => history.pushState({}, "", "/drive/u/1/folders/media"));
await root.waitFor({ timeout: 4000 });
ok("panel appears after in-page navigation to a folder", true);
await page.evaluate(() => history.pushState({}, "", "/drive/recent"));
await page.waitForFunction(() => !document.getElementById("nyodrivedown-root"), null, { timeout: 4000 });
ok("panel disappears when leaving the folder", true);

await page.goto("https://drive.google.com/drive/folders/media");
await root.waitFor({ timeout: 4000 });
await waitLabel("READY");
ok("starts READY with Scan folder enabled and no download yet", (await root.getByRole("button", { name: "Scan folder" }).isEnabled()) && (await root.getByRole("button", { name: "Download selected" }).isDisabled()));
const hostile = await page.addStyleTag({ content: "button { background: hotpink !important; border-radius: 0 !important; } body * { font-family: cursive !important; letter-spacing: 6px !important; }" });
const css = await root.locator(".btn.primary").evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, font: getComputedStyle(el).fontFamily, radius: getComputedStyle(el).borderTopLeftRadius, spacing: getComputedStyle(el.getRootNode().querySelector(".sub")).letterSpacing }));
ok("Drive page CSS does not leak into the panel", css.bg === "rgb(197, 242, 70)" && !css.font.includes("cursive") && css.radius === "8px" && css.spacing === "normal", JSON.stringify(css));
await hostile.evaluate((el) => el.remove());
await page.screenshot({ path: `${shots}/f1-ready.png` });

// -- scan
await root.getByRole("button", { name: "Scan folder" }).click();
await waitLabel("SCANNED");
ok("headline counts all files", (await headline()) === "11 files found", await headline());
ok("breakdown line", (await root.locator(".sub").innerText()) === "6 videos, 3 images, 1 audio, 1 doc", await root.locator(".sub").innerText());
const tabs = (await root.getByRole("tab").allInnerTexts()).map((t) => t.trim());
ok("tabs show counts", tabs.slice(0, 2).join("|") === "All (11)|Videos (6)", tabs.join("|"));
ok("progress starts at 0 of the selection", (await root.locator(".progress .row.top .num").first().innerText()) === "0 / 11 files");
ok("note says what is downloaded", (await root.locator(".progress .note").innerText()) === "Individual files, no zip");

// -- filter tabs, selection list
await root.getByRole("tab", { name: /Videos/ }).click();
ok("Videos tab: headline", (await headline()) === "6 videos found");
ok("Videos tab: note", (await root.locator(".progress .note").innerText()) === "Individual MP4s");
// Clicking a type tab opens the file list with that type selected (it used to change nothing visible).
await root.locator(".list .item").first().waitFor({ timeout: 3000 });
ok("clicking the Videos tab opens the file list", await root.locator(".list").isVisible());
ok("the tabs row offers a visible list toggle", (await root.locator(".list-toggle").innerText()) === "Hide list", await root.locator(".list-toggle").innerText());
ok("file list footer", (await root.locator(".list-foot").innerText()) === "6 of 11 selected, 0 zip files", await root.locator(".list-foot").innerText());
await root.getByRole("tab", { name: /^All/ }).click();
ok("All tab selects everything", (await root.locator(".list-foot").innerText()) === "11 of 11 selected, 0 zip files");
await root.getByRole("tab", { name: /Videos/ }).click();
await root.getByLabel("Select Summit.mp4").uncheck();
ok("unchecking a file updates the button", (await root.locator(".btn.primary").innerText()) === "Download selected (5)", await root.locator(".btn.primary").innerText());
await root.locator(".search").fill("sun");
await page.waitForTimeout(400);
ok("name filter narrows the list", (await root.locator(".list .item").count()) === 1);
await root.locator(".search").fill("");
// Typing in the panel must not reach Drive's own keyboard shortcuts.
await page.evaluate(() => { window.__keys = 0; document.addEventListener("keydown", () => window.__keys++); });
await root.locator(".search").focus();
await page.keyboard.type("abc");
ok("keystrokes in the filter box stay inside the panel", (await page.evaluate(() => window.__keys)) === 0);
await root.locator(".search").fill("");
await page.screenshot({ path: `${shots}/f2-scanned-list.png` });

// -- download
await root.getByRole("button", { name: /Download selected/ }).click();
await waitLabel("DOWNLOADING");
await page.waitForFunction(() => /^[1-9]\d* \/ 5 files$/.test(document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".progress .row.top .num")?.textContent ?? "") || /FINISHED/.test(document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent ?? ""), null, { timeout: 20000 }).catch(() => {});
ok("progress reads x / N files", /^\d+ \/ 5 files$/.test(await root.locator(".progress .row.top .num").first().innerText()), await root.locator(".progress .row.top .num").first().innerText());
ok("list switches to the download footer", /^\d+ of 5 items, 0 zip files$/.test(await root.locator(".list-foot").innerText()), await root.locator(".list-foot").innerText());
await page.waitForTimeout(1200);
const speed = await root.locator(".progress .row.top .num").nth(1).innerText();
ok("speed and ETA are shown while downloading", /\/s/.test(speed), speed);
await page.screenshot({ path: `${shots}/f3-downloading.png` });

// -- the side panel stays in sync with the in-page panel
const side = await context.newPage();
await side.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await root.getByRole("button", { name: "Pause" }).click();
await waitLabel("PAUSED");
ok("pause from the page", (await root.getByRole("button", { name: "Resume" }).count()) === 1);
await side.waitForSelector('button:has-text("Resume")', { timeout: 8000 });
ok("side panel shows the same paused queue", true);
await page.screenshot({ path: `${shots}/f4-paused.png` });
await side.click('button:has-text("Resume")');
await page.bringToFront();
await waitLabel("DOWNLOADING", 8000);
ok("resume from the side panel shows in the page", true);

// -- collapse while it runs, state survives a reload
await root.getByRole("button", { name: "Collapse" }).click();
const pill = root.locator(".pill");
ok("collapsed pill shows progress", /\d+ \/ 5 files/.test(await pill.innerText()), await pill.innerText());
await page.screenshot({ path: `${shots}/f5-collapsed.png` });
await page.reload();
await root.waitFor();
await page.waitForTimeout(500);
ok("collapsed state is remembered after a reload", await root.locator(".pill").isVisible());
await root.locator(".pill").click();
await waitLabel("FINISHED", 60000);
ok("download finishes: 5 / 5 files", (await root.locator(".progress .row.top .num").first().innerText()) === "5 / 5 files");
await page.waitForTimeout(800);
ok("list marks every file done", (await root.locator(".item .st.done").count()) === 5);
ok("after the run the list has checkboxes again", (await root.locator(".list .item input[type=checkbox]").count()) > 0);
ok("finished: button counts only files still missing", (await root.locator(".btn.primary").innerText()) === "Download selected (6)", await root.locator(".btn.primary").innerText());
await root.getByRole("tab", { name: /Videos/ }).click();
await root.getByLabel("Select Summit.mp4").uncheck();
ok("finished: when every selected file is saved the button says so", (await root.locator(".btn.primary").innerText()) === "All downloaded" && (await root.locator(".btn.primary").isDisabled()), await root.locator(".btn.primary").innerText());
await page.screenshot({ path: `${shots}/f6-finished.png` });

// -- drag by the title; the position survives a reload
const before = await root.locator(".panel").boundingBox();
await page.mouse.move(before.x + 60, before.y + 20);
await page.mouse.down();
await page.mouse.move(before.x - 140, before.y - 90, { steps: 8 });
await page.mouse.up();
const moved = await root.locator(".panel").boundingBox();
ok("panel moves when its title is dragged", Math.abs(before.x - moved.x - 200) < 3 && Math.abs(before.y - moved.y - 110) < 3, `${before.x},${before.y} -> ${moved.x},${moved.y}`);
await page.screenshot({ path: `${shots}/f7-moved.png` });
await page.reload();
await root.waitFor();
await page.waitForTimeout(600);
const after = await root.locator(".panel").boundingBox();
ok("moved position is remembered after a reload", Math.abs(after.x - moved.x) < 3 && Math.abs(after.y - moved.y) < 3, `${after.x},${after.y}`);

// -- what landed on disk: only the 5 chosen files, individually, folder structure kept, no zip
const files = walk(downloadDir).sort();
console.log("on disk:\n  " + files.join("\n  "));
const expected = ["Summer Trip 2026/Day 1/Harbour walk.mp4", "Summer Trip 2026/Day 1/Sunset.mp4", "Summer Trip 2026/Day 2/Boat trip.mp4", "Summer Trip 2026/Day 2/Market.mp4", "Summer Trip 2026/Day 3/Hike.mp4"];
ok("exactly the selected files were saved, with folders", JSON.stringify(files.filter((n) => !n.endsWith(".crdownload"))) === JSON.stringify(expected.sort()));
ok("no zip files", !files.some((n) => /\.zip$/i.test(n)));
ok("the file that was unchecked was not downloaded", !existsSync(join(downloadDir, "Summer Trip 2026", "Day 3", "Summit.mp4")));

// -- open the full side panel without handing it a folder to rescan
await sw.evaluate(() => chrome.storage.local.remove("pendingLink"));
await root.getByRole("button", { name: "Open full side panel" }).click();
await page.waitForTimeout(500);
const pending = await sw.evaluate(() => chrome.storage.local.get("pendingLink").then((g) => g.pendingLink ?? null));
ok("opening the side panel does not queue a rescan", pending === null, String(pending));
console.log("(info) notice after clicking Open full side panel:", JSON.stringify(await root.locator(".notice").innerText().catch(() => "")));

// -- leaving the folder and coming back keeps the finished state
await page.evaluate(() => history.pushState({}, "", "/drive/recent"));
await page.waitForFunction(() => !document.getElementById("nyodrivedown-root"), null, { timeout: 4000 });
await page.evaluate(() => history.pushState({}, "", "/drive/folders/media"));
await root.waitFor({ timeout: 4000 });
await waitLabel("FINISHED", 6000);
ok("coming back to the folder keeps its finished state", true);

// -- a different folder does not borrow this folder's scan
await page.evaluate(() => history.pushState({}, "", "/drive/folders/root"));
await waitLabel("READY", 6000);
ok("another folder starts READY", (await headline()) === "Not scanned yet");

ok("no console errors", errors.length === 0, errors.join(" | "));
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
await close();
fake.close();
