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

const root = page.locator("#nyodrivedown-root");
const ok = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) process.exitCode = 1;
};

await page.goto("https://drive.google.com/drive/my-drive");
await page.waitForTimeout(600);
ok("no panel on My Drive", (await root.count()) === 0);

await page.evaluate(() => history.pushState({}, "", "/drive/u/1/folders/1AbCdEfGhIjKlMn?resourcekey=0-xyz"));
await root.waitFor({ timeout: 4000 });
ok("panel appears after in-page navigation to a folder", true);
await page.screenshot({ path: "/tmp/nyo-shots/9-panel.png" });

await page.evaluate(() => history.pushState({}, "", "/drive/recent"));
await page.waitForFunction(() => !document.getElementById("nyodrivedown-root"), null, { timeout: 4000 });
ok("panel disappears when leaving the folder", true);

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
