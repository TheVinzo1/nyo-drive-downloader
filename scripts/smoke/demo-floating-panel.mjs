// Records a walkthrough of the floating panel against the fake Drive. Output: demo video in $OUT.
import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { mkdirSync, copyFileSync } from "node:fs";

const W = 1280, H = 800;
const videoDir = "/tmp/nyo-video-panel";
mkdirSync(videoDir, { recursive: true });
const fake = await startFakeDrive();
const { context, close } = await launch({ videoDir, size: { width: W, height: H } });
await context.addInitScript(() => {
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.style.cssText = "position:fixed;z-index:2147483647;width:18px;height:18px;border-radius:50%;background:rgba(255,80,80,.85);border:2px solid #fff;pointer-events:none;left:-40px;top:-40px;transform:translate(-50%,-50%)";
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
  });
});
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
await page.setViewportSize({ width: W, height: H });
const root = page.locator("#nyodrivedown-root");
const pause = (ms) => page.waitForTimeout(ms);
const click = async (loc) => {
  const b = await loc.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await pause(250);
  await page.mouse.down(); await page.mouse.up();
  await pause(600);
};
const waitLabel = (t, timeout = 60000) => page.waitForFunction((x) => document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent === x, t, { timeout });
await page.goto("https://drive.google.com/drive/folders/media");
await root.waitFor();
await pause(1200);
await click(root.getByRole("button", { name: "Scan folder" }));
await waitLabel("SCANNED");
await pause(1500);
await click(root.getByRole("tab", { name: /Videos/ }));
await click(root.getByRole("button", { name: "Show file list" }));
await pause(800);
await click(root.getByLabel("Select Summit.mp4"));
await pause(800);
await click(root.getByRole("button", { name: /Download selected/ }));
await waitLabel("DOWNLOADING");
await pause(3500);
await click(root.getByRole("button", { name: "Pause" }));
await pause(1500);
await click(root.getByRole("button", { name: "Resume" }));
await pause(3000);
await click(root.getByRole("button", { name: "Collapse" }));
await pause(2500);
await click(root.locator(".pill"));
await waitLabel("FINISHED");
await pause(2500);
const video = page.video();
await close();
fake.close();
copyFileSync(await video.path(), process.env.OUT ?? "/tmp/nyo-panel-demo.webm");
console.log("saved");
