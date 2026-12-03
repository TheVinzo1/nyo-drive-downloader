// Regenerates the Chrome Web Store images in store-assets/ from the real side panel (fake-Drive test build).
//   npm run build:e2e && npm run store-assets
// Output: store-assets/screenshots/*.png (1280x800), store-assets/icon-128.png, store-assets/promo-small-440x280.png
// The panel pictures are real screenshots of the extension UI running against the local fake Drive used by the
// smoke tests; the left side only adds a caption. Re-run after the UI changes.
import sharp from "sharp";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./smoke/launch.mjs";
import { startFakeDrive } from "./smoke/fake-drive.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "store-assets");
const shotsDir = resolve(out, "screenshots");
mkdirSync(shotsDir, { recursive: true });
process.env.NYO_E2E = "1";

const raw = mkdtempSync(join(tmpdir(), "nyo-store-raw-"));
const fake = await startFakeDrive();
const { context, extId, close } = await launch({ size: { width: 440, height: 800 } });
const page = await context.newPage();
await page.setViewportSize({ width: 440, height: 800 });
await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await page.fill("#folder-link", "https://drive.google.com/drive/folders/root");
await page.press("#folder-link", "Enter");
await page.waitForSelector(".tree .row");
await page.click('button[aria-label="Expand Sub"]');
await page.screenshot({ path: `${raw}/1.png` });
await page.click('button:has-text("Start")');
await page.screenshot({ path: `${raw}/2.png` });
await page.click('button:has-text("Start download")');
await page.waitForSelector(".files .dl", { timeout: 15000 });
await page.screenshot({ path: `${raw}/3.png` });
await page.waitForSelector('button:has-text("New folder")', { timeout: 60000 });
await page.screenshot({ path: `${raw}/4.png` });
await page.click('.link-btn:has-text("Settings")');
await page.click('summary:has-text("Advanced settings")');
// The run above needs the fake Drive API; the Store picture should show the default connection.
await page.selectOption('select[aria-label="Connection"]', "cookie");
await page.waitForTimeout(300);
await page.screenshot({ path: `${raw}/5.png` });
await close();
fake.close?.();

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const FONT = "Segoe UI, Helvetica Neue, Arial, sans-serif";
const caption = (title, lines) => `
<svg xmlns="http://www.w3.org/2000/svg" width="840" height="800">
  <rect width="840" height="800" fill="#F7F6F3"/>
  <text x="80" y="340" font-family="${FONT}" font-weight="700" font-size="56" letter-spacing="-1.5" fill="#111111">${esc(title[0])}</text>
  <text x="80" y="408" font-family="${FONT}" font-weight="700" font-size="56" letter-spacing="-1.5" fill="#111111">${esc(title[1] ?? "")}</text>
  ${lines.map((l, i) => `<text x="80" y="${470 + i * 38}" font-family="${FONT}" font-weight="400" font-size="26" fill="#787774">${esc(l)}</text>`).join("\n  ")}
  <text x="80" y="730" font-family="${FONT}" font-weight="600" font-size="24" fill="#111111">Nyo Drive Assistant</text>
</svg>`;

const shots = [
  ["1-scan-and-choose", ["Pick exactly", "what you need"], ["Scan a whole Drive folder, see the total", "size, and tick the files you want."]],
  ["2-confirm-size", ["Check the size,", "then start"], ["It tells you how much free disk space", "the download needs before it begins."]],
  ["3-file-by-file", ["Files, one by one.", "No zips."], ["Folder structure is kept. Pause, resume", "or retry at any time."]],
  ["4-retry-and-report", ["Retry only", "what failed"], ["Export a CSV report of every file", "when the download is done."]],
  ["5-settings", ["Simple settings"], ["The everyday options up front,", "everything else under Advanced."]],
];
for (const [i, [name, title, lines]] of shots.entries()) {
  await sharp({ create: { width: 1280, height: 800, channels: 3, background: "#F7F6F3" } })
    .composite([
      { input: Buffer.from(caption(title, lines)), left: 0, top: 0 },
      { input: `${raw}/${i + 1}.png`, left: 840, top: 0 },
    ])
    .flatten({ background: "#F7F6F3" })
    .png()
    .toFile(resolve(shotsDir, `${name}.png`));
  console.log(`screenshots/${name}.png`);
}

copyFileSync(resolve(root, "public/icons/icon128.png"), resolve(out, "icon-128.png"));
const promo = `
<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280">
  <rect width="440" height="280" fill="#F7F6F3"/>
  <g transform="translate(36 40) scale(0.75)">
    <rect width="128" height="128" rx="28" fill="#111111"/>
    <path d="M26 42a7 7 0 0 1 7-7h20l9 9h33a7 7 0 0 1 7 7v38a7 7 0 0 1-7 7H33a7 7 0 0 1-7-7z" fill="#F7F6F3"/>
    <path d="M64 55v24" fill="none" stroke="#111111" stroke-width="8" stroke-linecap="round"/>
    <path d="M53 70l11 11 11-11" fill="none" stroke="#111111" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <text x="36" y="186" font-family="${FONT}" font-weight="700" font-size="36" letter-spacing="-1" fill="#111111">Nyo Drive Assistant</text>
  <text x="36" y="222" font-family="${FONT}" font-weight="400" font-size="19" fill="#787774">Download Drive folders file by file.</text>
  <text x="36" y="248" font-family="${FONT}" font-weight="600" font-size="19" fill="#111111">No zips. Folder structure kept.</text>
</svg>`;
await sharp(Buffer.from(promo)).flatten({ background: "#F7F6F3" }).png().toFile(resolve(out, "promo-small-440x280.png"));
console.log("icon-128.png, promo-small-440x280.png");
rmSync(raw, { recursive: true, force: true });
