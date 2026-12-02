// Builds the extension into dist/. Three separate Vite builds because Chrome loads
// the service worker (ES module), the content script (single classic script) and
// the side panel (HTML page) differently.
import { build } from "vite";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// NYO_E2E=1 builds dist-e2e/ for the local end-to-end smoke tests (fake token, fake Drive URL).
const e2e = process.env.NYO_E2E === "1" || process.argv.includes("--e2e");
const dist = resolve(root, e2e ? "dist-e2e" : "dist");
const define = e2e
  ? { __NYO_E2E__: "true", __NYO_API_BASE__: JSON.stringify(process.env.NYO_API_BASE ?? "http://127.0.0.1:8787/drive/v3") }
  : { __NYO_E2E__: "false" };
const common = { configFile: false, root, logLevel: "warn", publicDir: false, define };

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  ...common,
  build: {
    outDir: dist,
    emptyOutDir: false,
    target: "chrome120",
    minify: false,
    lib: { entry: resolve(root, "src/background/service-worker.ts"), formats: ["es"], fileName: () => "background.js" },
  },
});

if (existsSync(resolve(root, "src/content/content.ts"))) {
  await build({
    ...common,
    build: {
      outDir: dist,
      emptyOutDir: false,
      target: "chrome120",
      minify: false,
      lib: { entry: resolve(root, "src/content/content.ts"), formats: ["iife"], name: "NyoDriveDownContent", fileName: () => "content.js" },
    },
  });
  cpSync(resolve(root, "src/content/content.css"), resolve(dist, "content.css"));
}

if (existsSync(resolve(root, "src/sidepanel/index.html"))) {
  await build({
    ...common,
    root: resolve(root, "src/sidepanel"),
    base: "./",
    build: {
      outDir: resolve(dist, "sidepanel"),
      emptyOutDir: true,
      target: "chrome120",
      minify: false,
      rollupOptions: { input: resolve(root, "src/sidepanel/index.html") },
    },
  });
}

cpSync(resolve(root, "public/icons"), resolve(dist, "icons"), { recursive: true });

// Drop manifest entries for parts that do not exist yet (early build stages).
const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
if (!existsSync(resolve(dist, "content.js"))) delete manifest.content_scripts;
if (!existsSync(resolve(dist, "sidepanel/index.html"))) delete manifest.side_panel;
writeFileSync(resolve(dist, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(`Built NyoDriveDown into ${e2e ? "dist-e2e" : "dist"}/`);
