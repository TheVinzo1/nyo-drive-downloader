// Side panel walkthrough in cookie mode (production build + fake Google). Records a video and
// screenshots. Run: `npm run build && node scripts/smoke/cookie-panel.mjs` (OUT=<video.webm>, SHOTS=<dir>).
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID } from "./fake-google.mjs";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";

const W = 440;
const H = 820;
const LINK = `https://drive.google.com/drive/folders/${ROOT_ID}`;
const shots = process.env.SHOTS || "/tmp/nyo-cookie-shots";
const videoDir = "/tmp/nyo-cookie-video";
mkdirSync(shots, { recursive: true });
mkdirSync(videoDir, { recursive: true });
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
// The panel re-renders from its once-a-second state poll, so a located button can be replaced mid-click.
const click = async (loc) => {
  for (let i = 0; ; i++) {
    try {
      await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
      const b = await loc.boundingBox();
      if (!b) throw new Error("not attached");
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
      await pause(250);
      await loc.click({ timeout: 3000 });
      break;
    } catch (e) {
      if (i >= 4 || !/not attached|detached|Timeout/i.test(String(e))) throw e;
      await pause(300);
    }
  }
  await pause(500);
};

await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await pause(800);
check(/Paste a folder link/.test(await page.locator(".intro").innerText()) && (await page.locator(".mode-line").count()) === 0, "intro is short and shows no mode line in cookie mode");
await page.screenshot({ path: `${shots}/1-cookie-intro.png` });

await click(page.locator("#folder-link"));
await page.keyboard.type(LINK, { delay: 15 });
await click(page.locator('button:has-text("Settings")'));
check((await page.locator('select[aria-label="Connection"]').isVisible()) === false, "Connection is tucked under Advanced settings");
await click(page.locator('summary:has-text("Advanced settings")'));
check((await page.locator('select[aria-label="Connection"]').inputValue()) === "cookie", "Connection setting defaults to cookie mode");
const connectionText = () => page.locator(".advanced .setting").first().locator(".d").innerText();
await page.selectOption('select[aria-label="Connection"]', "api");
await pause(300);
check(/OAuth client/.test(await connectionText()), "Connection description follows the switch to API mode", await connectionText());
await page.selectOption('select[aria-label="Connection"]', "cookie");
await pause(300);
check(/signed in to in Chrome/.test(await connectionText()), "Connection description follows the switch back to cookie mode", await connectionText());
await click(page.locator('.diag button:has-text("Run diagnostics")'));
await page.waitForSelector(".diag-result", { timeout: 20000 });
await pause(1200);
const diagText = await page.locator(".diag-result").innerText();
check(/Every check passed/.test(diagText) && (diagText.match(/PASS/g) ?? []).length === 6, "diagnostics button shows six passing steps", diagText.split("\n")[0]);
await page.screenshot({ path: `${shots}/2-diagnostics-pass.png` });
check(/contains the names of the files and folders/.test(await page.locator(".save-page .hint").first().innerText()), "Save listing page says the file contains file names");
await click(page.locator('.save-page button:has-text("Save listing page")'));
await page.waitForSelector('.save-page [role="status"]', { timeout: 15000 });
const savedNote = await page.locator('.save-page [role="status"]').innerText();
check(/^Saved nyodrivedown-listing-page-.*\.html/.test(savedNote), "Save listing page saves a file", savedNote);
await page.locator(".save-page").first().scrollIntoViewIfNeeded();
await page.screenshot({ path: `${shots}/2b-save-listing-page.png` });
// Under Playwright the file lands in a temp folder with a random name, so find it by its blob: address.
const saved = await sw.evaluate(() =>
  chrome.downloads.search({ limit: 0 }).then((all) => all.find((d) => d.url.startsWith("blob:") && d.state === "complete")?.filename),
);
const savedText = saved ? readFileSync(saved, "utf8") : "";
check(/CONTAINS THE NAMES OF FILES AND FOLDERS/.test(savedText) && /flip-entries/.test(savedText) && /a\.txt/.test(savedText), "the saved page has the warning header and the raw listing", saved);
check(savedText.length > 0 && !savedText.includes("fake-session"), "the saved page has no cookie values");
await click(page.locator('button:has-text("Back")').or(page.locator('button:has-text("Settings")')).first());
await pause(400);

await click(page.locator('button:has-text("Scan")'));
await page.waitForSelector(".tree .row", { timeout: 20000 });
await pause(1200);
const summary = await page.locator(".summary").innerText();
check(/cannot see sizes before downloading/.test(summary), "summary explains unknown sizes", summary.replace(/\n+/g, " | ").slice(0, 160));
const sizes = await page.locator(".tree .row .size").allInnerTexts();
check(sizes.filter((s) => s === "?").length >= 8 && sizes.some((s) => /^\d+ · \?$/.test(s)), "tree shows ? for unknown file and folder sizes", sizes.join(","));
check(/size unknown/.test(await page.locator(".bar .sel").innerText()), "footer says size unknown");
await page.screenshot({ path: `${shots}/3-scanned-unknown-sizes.png` });

await click(page.locator('button:has-text("Start")'));
const confirmText = await page.locator(".bar").innerText();
check(/no known size yet/.test(confirmText), "confirm warns that sizes are unknown");
await page.screenshot({ path: `${shots}/4-confirm.png` });
await click(page.locator('button:has-text("Start download")'));
await page.waitForSelector(".progress .pct", { timeout: 10000 });
await pause(1500);
await page.screenshot({ path: `${shots}/5-downloading.png` });
await page.waitForSelector('button:has-text("New folder")', { timeout: 90000 });
await pause(1500);
const doneText = await page.locator(".scroll").innerText();
check(/Failed \(2\)|2 failed/i.test(doneText) || /quota/i.test(doneText), "finished view lists the quota / no-access failures");
await page.screenshot({ path: `${shots}/6-finished.png`, fullPage: true });

// Signed out: the scan fails, and the panel offers diagnostics and API mode.
await context.clearCookies();
await click(page.locator('button:has-text("New folder")'));
await pause(500);
await page.fill("#folder-link", LINK);
await click(page.locator('button:has-text("Scan")'));
await page.waitForSelector(".error", { timeout: 20000 });
await pause(800);
check(/sign in/i.test(await page.locator(".error").innerText()), "signed-out scan shows the sign-in error");
check((await page.locator('button:has-text("Use API mode instead")').count()) === 1, "panel offers 'Use API mode instead'");
await page.screenshot({ path: `${shots}/7-signed-out-fallback.png` });
await click(page.locator('.actions-row button:has-text("Run diagnostics")'));
await page.waitForSelector(".diag-result", { timeout: 20000 });
await pause(1200);
check(/Failed at: Signed in to Drive/.test(await page.locator(".diag-result").innerText()), "diagnostics from the error point at the sign-in step");
await page.screenshot({ path: `${shots}/8-diagnostics-fail.png` });
await page.locator(".diag").scrollIntoViewIfNeeded();
await pause(1500);
await click(page.locator('button:has-text("Back")').or(page.locator('button:has-text("Settings")')).first());
await click(page.locator('button:has-text("Use API mode instead")'));
await pause(1200);
const afterSwitch = await page.locator(".scroll").innerText();
check(/Switched to API mode/.test(afterSwitch), "switching to API mode explains the setup it needs");
check(!/Google asked to sign in/.test(afterSwitch), "the old cookie-mode error is cleared after switching");
await page.screenshot({ path: `${shots}/9-switched-to-api.png` });
await pause(1000);

check(errors.length === 0, "no console errors in the panel", errors.join(" | "));
const video = page.video();
await close();
fake.close();
if (!failures.length) copyFileSync(await video.path(), process.env.OUT ?? "/tmp/nyo-cookie-panel.webm");
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : "\nAll cookie-mode panel checks passed.");
process.exit(failures.length ? 1 : 0);
