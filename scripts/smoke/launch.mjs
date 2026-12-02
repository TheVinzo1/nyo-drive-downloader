// Launches real Chrome with dist/ loaded, for smoke tests. Not part of the shipped extension.
import { chromium } from "playwright-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export async function launch({ headless = true, videoDir } = {}) {
  const dist = resolve(root, process.env.NYO_E2E === "1" ? "dist-e2e" : "dist");
  const userDataDir = mkdtempSync(join(tmpdir(), "nyo-chrome-"));
  const args = [
    `--disable-extensions-except=${dist}`,
    `--load-extension=${dist}`,
    "--disable-features=DisableLoadExtensionCommandLineSwitch",
    "--no-sandbox",
  ];
  if (headless) args.push("--headless=new");
  const context = await chromium.launchPersistentContext(userDataDir, {
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    headless: false,
    args,
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport: { width: 420, height: 800 },
    ...(videoDir ? { recordVideo: { dir: videoDir, size: { width: 420, height: 800 } } } : {}),
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  return { context, sw, extId };
}
