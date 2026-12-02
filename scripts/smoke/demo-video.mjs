// Records a walkthrough of the side panel against the fake Drive. Output: demo video in $OUT.
import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { mkdirSync, copyFileSync } from "node:fs";

const W = 440, H = 820;
const videoDir = "/tmp/nyo-video";
mkdirSync(videoDir, { recursive: true });
const fake = await startFakeDrive();
const { context, extId, close } = await launch({ videoDir, size: { width: W, height: H } });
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
  await pause(500);
};
await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await pause(800);
await click(page.locator("#folder-link"));
await page.keyboard.type("https://drive.google.com/drive/folders/root", { delay: 25 });
await click(page.locator('button:has-text("Scan")'));
await page.waitForSelector(".tree .row", { timeout: 15000 });
await pause(1500);
await click(page.locator('button:has-text("Images only")'));
await pause(800);
await click(page.locator('button:has-text("All")'));
await click(page.locator('button[aria-label="Expand Sub"]'));
await pause(800);
await click(page.locator('button:has-text("Start")'));
await pause(800);
await click(page.locator('button:has-text("Start download")'));
await page.waitForSelector(".progress .pct", { timeout: 10000 });
await pause(2500);
await click(page.locator('button:has-text("Pause")'));
await pause(1500);
await click(page.locator('button:has-text("Resume")'));
await page.waitForSelector('button:has-text("New folder")', { timeout: 60000 });
await pause(2000);
await click(page.locator('button:has-text("Settings")'));
await pause(2000);
const video = page.video();
await close();
fake.close();
copyFileSync(await video.path(), process.env.OUT ?? "/tmp/nyo-demo.webm");
console.log("saved");
