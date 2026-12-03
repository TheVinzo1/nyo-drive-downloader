// The floating panel on a Drive folder page in cookie mode (production build + fake Google): "?" sizes,
// downloads, and the non-silent suggestions to use API mode (signed out, a folder with a cap-like count,
// repeated identical failures). Records a video. (What lands on disk is checked by cookie-mode.mjs.)
// Run: `npm run build && node scripts/smoke/cookie-floating-panel.mjs` (OUT=<video.webm>, SHOTS=<dir>).
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID, CAP_ID, FAIL_ID } from "./fake-google.mjs";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const W = 1280;
const H = 800;
const shots = process.env.SHOTS || "/tmp/nyo-cookie-floating-shots";
const videoDir = mkdtempSync(join(tmpdir(), "nyo-cookie-floating-video-"));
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
const headline = () => root.locator(".headline").innerText();
const sizeNote = () => root.locator(".progress .row:not(.top) > .num").innerText();
const notice = () => root.locator(".notice").innerText().catch(() => "");
const waitLabel = (text, timeout = 20000) =>
  page
    .waitForFunction((t) => document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent === t, text, { timeout })
    .catch(async (e) => {
      await page.screenshot({ path: `${shots}/timeout-${text}.png` });
      throw new Error(`panel never showed ${text}; notice: ${await notice()}`, { cause: e });
    });
// The panel re-renders from its state poll, so a located button can be replaced mid-click.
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
const openFolder = async (id) => {
  await page.goto(`https://drive.google.com/drive/folders/${id}`);
  await root.waitFor({ timeout: 5000 });
  await waitLabel("READY", 8000);
};

// -- signed in: scan, unknown sizes as "?", download
await openFolder(ROOT_ID);
check(true, "panel appears on the Drive folder page in cookie mode");
await click(root.getByRole("button", { name: "Scan folder" }));
await waitLabel("SCANNED");
check(/^\d+ files found$/.test(await headline()), "scan finds the files", await headline());
check((await sizeNote()) === "Size unknown until download", "size line explains unknown sizes", await sizeNote());
check((await root.locator("[data-fallback]").count()) === 0, "no API-mode suggestion for a normal folder");
await click(root.getByRole("button", { name: "Show file list" }));
await root.locator(".list .item").first().waitFor();
const sizes = await root.locator(".list .item .size").allInnerTexts();
check(sizes.length > 0 && sizes.every((s) => s === "?"), "file list shows ? for every size", sizes.join(","));
await page.screenshot({ path: `${shots}/c1-scanned-unknown-sizes.png` });
await pause(1500);
await click(root.getByRole("button", { name: /Download selected/ }));
await waitLabel("DOWNLOADING");
await pause(800);
check(/^\d+ \/ \d+ files$/.test(await root.locator(".progress .row.top .num").first().innerText()), "progress counts files", await root.locator(".progress .row.top .num").first().innerText());
await page.screenshot({ path: `${shots}/c2-downloading.png` });
await waitLabel("FINISHED", 90000);
await pause(800);
check(/downloaded$/.test(await sizeNote()), "finished size line shows the downloaded amount", await sizeNote());
check((await root.locator('[data-fallback="repeated"]').count()) === 0, "one quota + one no-access failure do not trigger the repeated-failure suggestion", await notice());
const doneRows = await root.locator(".item .st.done").count();
const saved = await sw.evaluate(() => chrome.downloads.search({ state: "complete" }).then((d) => d.length));
check(doneRows >= 9 && saved >= 9, "the list marks the downloaded files done", `${doneRows} rows done, ${saved} Chrome downloads complete`);
const doneSizes = await root.locator(".list .item:has(.st.done) .size").allInnerTexts();
check(doneSizes.length > 0 && doneSizes.every((s) => s !== "?"), "downloaded files show their real size instead of ?", doneSizes.join(","));
await page.screenshot({ path: `${shots}/c3-finished.png` });
await pause(1500);

// -- a folder that lists exactly 100 items: suggest API mode, do not switch
await openFolder(CAP_ID);
await click(root.getByRole("button", { name: "Scan folder" }));
await waitLabel("SCANNED");
check((await headline()) === "100 files found", "cap folder scan", await headline());
await root.locator('[data-fallback="truncated"]').waitFor({ timeout: 4000 }).catch(() => {});
const truncated = await notice();
check(/exactly 100 items in "Big Album"/.test(truncated) && /API mode/.test(truncated), "truncation suggestion is shown in the page", truncated.replace(/\n+/g, " | "));
check((await root.getByRole("button", { name: "Use API mode" }).count()) === 1 && (await root.getByRole("button", { name: "Run diagnostics" }).count()) === 0, "truncation offers Use API mode (diagnostics would not help)");
check((await sw.evaluate(() => chrome.storage.local.get("settings").then((g) => g.settings?.mode ?? "cookie"))) === "cookie", "still cookie mode: nothing switched silently");
const primary = await root.locator(".btn.primary").evaluate((el) => ({ text: el.textContent, clipped: el.scrollWidth > el.clientWidth }));
check(!primary.clipped, "the Download selected (100) label fits its button", primary.text);
await page.screenshot({ path: `${shots}/c4-truncation-suggestion.png` });
await root.getByRole("button", { name: "Use API mode" }).hover();
await pause(2500);

// -- three files failing the same way: suggest API mode and diagnostics
await openFolder(FAIL_ID);
await click(root.getByRole("button", { name: "Scan folder" }));
await waitLabel("SCANNED");
await click(root.getByRole("button", { name: /Download selected/ }));
await waitLabel("FINISHED", 60000);
await root.locator('[data-fallback="repeated"]').waitFor({ timeout: 4000 }).catch(() => {});
const repeated = await notice();
check(/3 files failed the same way in cookie mode/.test(repeated) && /No access/.test(repeated), "repeated-failure suggestion is shown in the page", repeated.replace(/\n+/g, " | "));
check((await root.getByRole("button", { name: "Run diagnostics" }).count()) === 1 && (await root.getByRole("button", { name: "Use API mode" }).count()) === 1, "it offers Run diagnostics and Use API mode");
await page.screenshot({ path: `${shots}/c5-repeated-failure-suggestion.png` });
await pause(2500);
// The side panel takes the hand-over key as soon as it opens, so record writes instead of reading it later.
await sw.evaluate(() => {
  globalThis.__handed = [];
  chrome.storage.onChanged.addListener((c) => c.pendingDiagnose?.newValue && globalThis.__handed.push(c.pendingDiagnose.newValue));
});
await click(root.getByRole("button", { name: "Run diagnostics" }));
await pause(800);
const handed = await sw.evaluate(() => globalThis.__handed);
check(handed.length === 1 && handed[0] === `https://drive.google.com/drive/folders/${FAIL_ID}`, "Run diagnostics hands this folder to the side panel", JSON.stringify(handed));
check(!/Could not open/.test(await notice()), "no 'could not open' error after Run diagnostics");

// -- signed out: the scan error offers diagnostics and API mode; the switch is explicit
await context.clearCookies();
await openFolder("folderSub001");
await click(root.getByRole("button", { name: "Scan folder" }));
await root.locator('[data-fallback="scan-error"]').waitFor({ timeout: 20000 }).catch(() => {});
const signedOut = await notice();
check(/could not read this folder: .*sign in/i.test(signedOut), "signed-out scan explains the sign-in problem", signedOut.replace(/\n+/g, " | "));
check((await root.getByRole("button", { name: "Run diagnostics" }).count()) === 1 && (await root.getByRole("button", { name: "Use API mode" }).count()) === 1, "signed-out error offers Run diagnostics and Use API mode");
await page.screenshot({ path: `${shots}/c6-signed-out.png` });
await pause(1500);
await click(root.getByRole("button", { name: "Use API mode" }));
await pause(800);
check(/Switched to API mode/.test(await notice()), "Use API mode says what setup it needs", (await notice()).replace(/\n+/g, " | "));
check((await sw.evaluate(() => chrome.storage.local.get("settings").then((g) => g.settings?.mode))) === "api", "the mode changed only after the click");
await page.screenshot({ path: `${shots}/c7-switched-to-api.png` });
await pause(1500);

check(errors.length === 0, "no console errors on the page", errors.join(" | "));
const video = page.video();
await close();
fake.close();
if (!failures.length) copyFileSync(await video.path(), process.env.OUT ?? "/tmp/nyo-cookie-floating-panel.webm");
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : "\nAll cookie-mode floating panel checks passed.");
process.exit(failures.length ? 1 : 0);
