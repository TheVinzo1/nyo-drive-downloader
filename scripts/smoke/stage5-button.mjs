import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";

const fake = await startFakeDrive();

const { context, sw, extId, close } = await launch({ size: { width: 1100, height: 700 } });
const page = await context.newPage();
const html = "<!doctype html><title>Drive</title><body><h1>Fake Google Drive</h1></body>";
await context.route("https://drive.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: html }));
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

const button = page.locator("#nyodrivedown-button");
const ok = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) process.exitCode = 1;
};

await page.goto("https://drive.google.com/drive/my-drive");
await page.waitForTimeout(600);
ok("no button on My Drive", (await button.count()) === 0);

await page.evaluate(() => history.pushState({}, "", "/drive/u/1/folders/1AbCdEfGhIjKlMn?resourcekey=0-xyz"));
await button.waitFor({ timeout: 4000 });
ok("button appears after in-page navigation to a folder", true);
ok("button text", (await button.innerText()) === "Download folder (no zip)");
await page.screenshot({ path: "/tmp/nyo-shots/9-button.png" });

await page.evaluate(() => history.pushState({}, "", "/drive/recent"));
await page.waitForFunction(() => !document.getElementById("nyodrivedown-button"), null, { timeout: 4000 });
ok("button disappears when leaving the folder", true);

await page.goto("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn?resourcekey=0-xyz");
await button.waitFor({ timeout: 4000 });
await sw.evaluate(() => { globalThis.__seen = []; chrome.storage.onChanged.addListener((c) => c.pendingLink && globalThis.__seen.push(c.pendingLink.newValue ?? null)); });
page.on("console", (m) => console.log("page:", m.text()));
await button.click();
await page.waitForTimeout(300);
console.log("label after click:", await button.innerText());
await page.waitForTimeout(500);
const seen = await sw.evaluate(() => globalThis.__seen);
console.log("seen:", seen);
const stored = seen.find((v) => typeof v === "string");
console.log("stored:", stored);
ok("click hands the folder link (with resource key) to the extension", typeof stored === "string" && stored.includes("1AbCdEfGhIjKlMn") && stored.includes("resourcekey=0-xyz"));
ok("button label restored", (await button.innerText()) === "Download folder (no zip)");

const menus = await sw.evaluate(() => new Promise((res) => chrome.contextMenus.create({ id: "probe", title: "x" }, () => res(chrome.runtime.lastError?.message ?? "created"))));
console.log("(info) menu probe:", menus);

// The panel picks up a waiting link and starts scanning by itself.
await sw.evaluate(() => chrome.storage.local.set({ pendingLink: "https://drive.google.com/drive/folders/root" }));
const panel = await context.newPage();
await panel.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await panel.waitForSelector(".tree .row", { timeout: 15000 });
ok("side panel scans the link sent from the page", (await panel.locator(".summary").innerText()).includes("Test Folder"));
await panel.screenshot({ path: "/tmp/nyo-shots/10-panel-from-button.png" });
console.log("console errors:", errors);
await close();
fake.close();
