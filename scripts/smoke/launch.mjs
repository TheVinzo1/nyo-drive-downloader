// Launches Chromium with the built extension loaded, for smoke tests. Not part of the shipped extension.
//
// With `downloadDir`, Chromium is started by hand and Playwright connects over CDP. That keeps Chrome's
// normal download behaviour, so `chrome.downloads` really writes "<downloadDir>/<Root>/<sub>/<file>".
// (Playwright's own launch redirects every download to a temp folder with random names.)
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { extensionIdFromKey } from "../extension-id.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUR_ID = extensionIdFromKey(JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8")).key);
const findWorker = async (context) => {
  const ours = () => context.serviceWorkers().find((w) => new URL(w.url()).host === OUR_ID);
  for (let i = 0; i < 60; i++) {
    const w = ours();
    if (w) return w;
    await sleep(250);
  }
  throw new Error("NyoDriveDown service worker did not start");
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ videoDir, downloadDir, size = { width: 420, height: 800 }, port = 9300 + Math.floor(Math.random() * 600) } = {}) {
  const dist = resolve(root, process.env.NYO_E2E === "1" ? "dist-e2e" : "dist");
  const userDataDir = mkdtempSync(join(tmpdir(), "nyo-chrome-"));
  const extArgs = [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--no-sandbox", "--headless=new"];

  if (downloadDir) {
    mkdirSync(join(userDataDir, "Default"), { recursive: true });
    writeFileSync(
      join(userDataDir, "Default", "Preferences"),
      JSON.stringify({ download: { default_directory: downloadDir, prompt_for_download: false } }),
    );
    const proc = spawn(
      chromium.executablePath(),
      [...extArgs, `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, `--window-size=${size.width},${size.height}`, "about:blank"],
      { stdio: "ignore" },
    );
    let browser;
    for (let i = 0; i < 50 && !browser; i++) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      } catch {
        await sleep(200);
      }
    }
    if (!browser) throw new Error("Could not connect to Chromium");
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? (await context.newPage());
    const cdp = await context.newCDPSession(page);
    await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
    const sw = await findWorker(context);
    const close = async () => {
      await browser.close().catch(() => {});
      proc.kill();
    };
    return { context, sw, extId: new URL(sw.url()).host, close, userDataDir };
  }

  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: extArgs,
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport: size,
    ...(videoDir ? { recordVideo: { dir: videoDir, size } } : {}),
  });
  const sw = await findWorker(context);
  return { context, sw, extId: new URL(sw.url()).host, close: () => context.close(), userDataDir };
}
