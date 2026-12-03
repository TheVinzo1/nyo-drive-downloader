// Launches Chromium with the built extension loaded, for smoke tests. Not part of the shipped extension.
//
// With `downloadDir`, Chromium is started by hand and Playwright connects over CDP. That keeps Chrome's
// normal download behaviour, so `chrome.downloads` really writes "<downloadDir>/<Root>/<sub>/<file>".
// (Playwright's own launch redirects every download to a temp folder with random names.)
//
// `hostRules` maps real Google host names to the local fake (scripts/smoke/fake-google.mjs) so the
// production build can be tested with real URLs; `cookies` are put into the profile as if the user had
// signed in to Google; `prefs` are merged into the profile Preferences (e.g. blocking third-party
// cookies). `userDataDir` reuses a profile from an earlier launch (a browser restart). `mode` sets Nyo Drive Assistant's connection mode; the dist-e2e stages default to "api".
import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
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
  throw new Error("Nyo Drive Assistant service worker did not start");
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The service worker handle the scripts use. Chrome may stop and restart an MV3 worker at any time
 * (Playwright then says "Service worker restarted"), so calls re-attach to the current worker.
 */
function stableWorker(context, first) {
  let worker = first;
  return {
    url: () => worker.url(),
    on: (...a) => worker.on(...a),
    async evaluate(fn, arg) {
      for (let i = 0; ; i++) {
        try {
          return await worker.evaluate(fn, arg);
        } catch (e) {
          if (i >= 20 || !/restarted|closed|Target/i.test(String(e))) throw e;
          await sleep(300);
          worker = await findWorker(context).catch(() => worker);
        }
      }
    },
  };
}

export async function launch({
  videoDir,
  downloadDir,
  size = { width: 420, height: 800 },
  port = 9300 + Math.floor(Math.random() * 600),
  hostRules,
  cookies,
  prefs = {},
  userDataDir: reuseDir,
  mode = process.env.NYO_E2E === "1" ? "api" : undefined,
} = {}) {
  const dist = resolve(root, process.env.NYO_E2E === "1" ? "dist-e2e" : "dist");
  const userDataDir = reuseDir ?? mkdtempSync(join(tmpdir(), "nyo-chrome-"));
  const extArgs = [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--no-sandbox", "--headless=new"];
  if (hostRules) extArgs.push(`--host-resolver-rules=${hostRules}`, "--ignore-certificate-errors");
  const ready = async (context, sw) => {
    if (cookies?.length) await context.addCookies(cookies);
    if (mode) await sw.evaluate((m) => globalThis.nyo.setMode(m), mode);
  };

  if (downloadDir) {
    mkdirSync(join(userDataDir, "Default"), { recursive: true });
    if (!existsSync(join(userDataDir, "Default", "Preferences"))) {
      writeFileSync(
        join(userDataDir, "Default", "Preferences"),
        JSON.stringify({ ...prefs, download: { default_directory: downloadDir, prompt_for_download: false } }),
      );
    }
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
    const sw = stableWorker(context, await findWorker(context));
    await ready(context, sw);
    const close = async () => {
      await browser.close().catch(() => {});
      proc.kill();
    };
    return { context, sw, extId: new URL(sw.url()).host, close, userDataDir };
  }

  if (Object.keys(prefs).length) {
    mkdirSync(join(userDataDir, "Default"), { recursive: true });
    writeFileSync(join(userDataDir, "Default", "Preferences"), JSON.stringify(prefs));
  }
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: extArgs,
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport: size,
    ...(videoDir ? { recordVideo: { dir: videoDir, size } } : {}),
  });
  const sw = stableWorker(context, await findWorker(context));
  await ready(context, sw);
  return { context, sw, extId: new URL(sw.url()).host, close: () => context.close(), userDataDir };
}
