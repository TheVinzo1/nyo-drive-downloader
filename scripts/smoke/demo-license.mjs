// Records a walkthrough of the license gate (side panel) against the fake Drive and the FAKE Polar.
// Run: LICENSE_REQUIRED=true npm run build:e2e ; NYO_E2E=1 OUT=/tmp/license-demo.webm node scripts/smoke/demo-license.mjs
import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { startFakePolar, KEYS } from "./fake-polar.mjs";
import { mkdirSync, copyFileSync } from "node:fs";

const W = 440, H = 820;
const videoDir = "/tmp/nyo-video-license";
mkdirSync(videoDir, { recursive: true });
const polar = await startFakePolar();
const fake = await startFakeDrive();
const { context, extId, sw, close } = await launch({ videoDir, size: { width: W, height: H } });
await context.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.style.cssText = "position:fixed;z-index:2147483647;width:18px;height:18px;border-radius:50%;background:rgba(255,80,80,.85);border:2px solid #fff;pointer-events:none;left:-40px;top:-40px;transform:translate(-50%,-50%)";
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
  });
});
const page = await context.newPage();
await page.setViewportSize({ width: W, height: H });
const pause = (ms) => page.waitForTimeout(ms);
const click = async (loc) => {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await pause(250);
  await page.mouse.down(); await page.mouse.up();
  await pause(600);
};
const type = async (sel, text) => { await click(page.locator(sel)); await page.keyboard.type(text, { delay: 30 }); await pause(400); };

await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await pause(800);
await type("#folder-link", "https://drive.google.com/drive/folders/root");
await click(page.locator('button:has-text("Scan")'));
await page.waitForSelector(".license-card", { timeout: 15000 });
await pause(2000);
await click(page.locator("footer .btn.primary"));
await pause(800);
await type("#license-key-prompt", "NOT-A-REAL-KEY");
await click(page.locator(".license-card .btn.primary"));
await page.waitForSelector(".license-card .error");
await pause(1800);
await page.fill("#license-key-prompt", "");
await type("#license-key-prompt", KEYS.OK);
await click(page.locator(".license-card .btn.primary"));
await page.waitForSelector(".license-card", { state: "detached" });
await pause(1200);
await click(page.locator("footer .btn.primary"));
await click(page.locator('button:has-text("Start download")'));
await page.waitForSelector(".progress .pct", { timeout: 10000 });
await pause(2000);
await click(page.locator('button:has-text("Settings")'));
await page.locator(".license").scrollIntoViewIfNeeded();
await pause(2500);
polar.state.mode = "down";
await sw.evaluate(async () => {
  const { license } = await chrome.storage.local.get("license");
  license.verifiedAt = Date.now() - 9 * 86400000;
  await chrome.storage.local.set({ license });
});
await click(page.locator('.license button:has-text("Check again")'));
await pause(3000);
await page.locator(".license").scrollIntoViewIfNeeded();
await pause(1500);
polar.state.mode = "up";
polar.state.keys[KEYS.OK].status = "revoked";
await click(page.locator('.license button:has-text("Check again")'));
await pause(3500);
const video = page.video();
await close();
fake.close();
polar.close();
copyFileSync(await video.path(), process.env.OUT ?? "/tmp/license-demo.webm");
console.log("saved");
