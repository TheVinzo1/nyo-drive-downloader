// Renders assets/logo.svg to the PNG sizes Chrome needs. Run: npm run icons
import sharp from "sharp";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(resolve(root, "assets/logo.svg"));
mkdirSync(resolve(root, "public/icons"), { recursive: true });
for (const size of [16, 32, 48, 128]) {
  await sharp(svg, { density: 384 }).resize(size, size).png().toFile(resolve(root, `public/icons/icon${size}.png`));
  console.log(`icon${size}.png`);
}
