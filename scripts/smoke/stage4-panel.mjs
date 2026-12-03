import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { mkdirSync } from "node:fs";

const shots = process.env.SHOTS || "/tmp/nyo-shots";
mkdirSync(shots, { recursive: true });
const fake = await startFakeDrive();
const { context, extId, close } = await launch({ size: { width: 440, height: 820 } });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
await page.setViewportSize({ width: 440, height: 820 });
await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await page.screenshot({ path: `${shots}/1-empty.png` });

await page.fill("#folder-link", "hello");
await page.click('button:has-text("Scan")');
console.log("bad link message:", await page.locator(".error").innerText());

await page.fill("#folder-link", "https://drive.google.com/drive/folders/root");
await page.press("#folder-link", "Enter");
await page.waitForSelector(".summary .big");
await page.waitForSelector(".tree .row");
await page.screenshot({ path: `${shots}/2-scanned.png` });
console.log("summary:", (await page.locator(".summary").innerText()).replace(/\n+/g, " | "));

await page.click('.chips .chip:has-text("Images")');
console.log("after Images chip:", (await page.locator(".bar .sel").innerText()).replace(/\n/g, " "));
await page.click('button:has-text("Reset filters")');
await page.click('button[aria-label="Expand Sub"]');
await page.screenshot({ path: `${shots}/3-expanded.png` });
await page.click('input[aria-label="Select Sub"]');
console.log("after unchecking Sub:", (await page.locator(".bar .sel").innerText()).replace(/\n/g, " "));
await page.click('input[aria-label="Select Sub"]');

await page.click('button:has-text("Start")');
await page.screenshot({ path: `${shots}/4-confirm.png` });
console.log("confirm text:", await page.locator(".confirm p").innerText());
await page.click('button:has-text("Start download")');
await page.waitForSelector(".progress .pct");
await page.waitForSelector(".files .dl", { timeout: 15000 });
await page.screenshot({ path: `${shots}/5-running.png` });
await page.click('button:has-text("Pause")');
await page.waitForSelector('button:has-text("Resume")');
await page.screenshot({ path: `${shots}/6-paused.png` });
await page.click('button:has-text("Resume")');
await page.waitForSelector('button:has-text("New folder")', { timeout: 60000 });
await page.screenshot({ path: `${shots}/7-finished.png` });
console.log("final counts:", (await page.locator(".counts").innerText()).replace(/\n+/g, " "));
console.log("failed section:", (await page.locator("text=Failed (").count()) ? await page.locator("section:has(h3:has-text('Failed'))").innerText() : "none");

const dl = page.waitForEvent("download");
await page.click('button:has-text("Export report")');
const d = await dl;
console.log("report file:", d.suggestedFilename());
const csv = await (await import("node:fs")).promises.readFile(await d.path(), "utf8");
console.log(csv.split("\r\n").slice(0, 6).join("\n"));

await page.click('button:has-text("Settings")');
await page.screenshot({ path: `${shots}/8-settings.png` });
console.log("console errors:", errors);
await close();
fake.close();
