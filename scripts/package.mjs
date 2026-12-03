// Builds the extension and writes a zip: by default the Chrome Web Store upload zip release/nyodrivedown-<version>.zip
//
//   npm run package:unpacked                 the zip for people who "Load unpacked" (GitHub Releases):
//                                            release/nyodrivedown-<version>-load-unpacked.zip. The built extension sits in one
//                                            folder (NyoDriveDown/, the same name every version, so an update can be copied over the old folder)
//                                            next to START-HERE.txt. "key" is kept, so the
//                                            extension ID is the same from version to version (API mode needs that).
//   npm run package                          production build + zip. A placeholder client_id is allowed: cookie mode
//                                            (the default) needs no OAuth client; only the optional API mode does.
//   npm run package -- --require-client-id   stop if client_id is still the placeholder (when API mode must work)
//   npm run package -- --keep-key            keep "key" in the packaged manifest (not recommended, see STORE-PUBLISHING.md)
//   (--allow-placeholder is still accepted; it is the default now.)
//
// The zip is written without any external tool (no `zip` binary needed, works on Windows) and is reproducible:
// same input files give the same zip bytes.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
const args = new Set(process.argv.slice(2));
const requireClientId = args.has("--require-client-id");
const unpacked = args.has("--unpacked");
const keepKey = args.has("--keep-key") || unpacked;
const PLACEHOLDER_CLIENT_ID = "YOUR_CLIENT_ID.apps.googleusercontent.com";

const fail = (msg) => {
  console.error(`\nPackaging stopped: ${msg}\n`);
  process.exit(1);
};

if (process.env.NYO_E2E === "1") fail("NYO_E2E=1 is set. That builds the fake-Drive test build. Unset it and run again.");

// 1. Production build into dist/.
const built = spawnSync(process.execPath, [resolve(root, "scripts/build.mjs")], { stdio: "inherit", env: { ...process.env, NYO_E2E: "0" } });
if (built.status !== 0) fail("the build failed (see the messages above).");

// 2. Check the manifest against the Web Store's rules that we can check offline.
const source = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const manifest = JSON.parse(readFileSync(resolve(dist, "manifest.json"), "utf8"));
const problems = [];

if (manifest.manifest_version !== 3) problems.push("manifest_version must be 3.");
if (!/^\d{1,5}(\.\d{1,5}){0,3}$/.test(manifest.version ?? "")) problems.push(`version "${manifest.version}" must be 1 to 4 dot-separated whole numbers, like 0.1.0.`);
if (!manifest.name || manifest.name.length > 75) problems.push("name is missing or longer than 75 characters.");
if (!manifest.description || manifest.description.length > 132) problems.push("description is missing or longer than 132 characters.");
if (pkg.version !== manifest.version) problems.push(`package.json version (${pkg.version}) and manifest.json version (${manifest.version}) differ. Keep them equal.`);
if (!manifest.icons?.["128"]) problems.push('icons must include a "128" icon.');
const clientId = manifest.oauth2?.client_id;
if (!clientId) problems.push("oauth2.client_id is missing (keep the placeholder if you do not use API mode).");
else if (clientId === PLACEHOLDER_CLIENT_ID && requireClientId) {
  problems.push("oauth2.client_id is still the placeholder, and --require-client-id was given. Create the OAuth client (STORE-PUBLISHING.md, part 5) and paste it into manifest.json.");
}
const COOKIE_HOSTS = ["https://drive.google.com/*", "https://drive.usercontent.google.com/*", "https://docs.google.com/*", "https://*.googleusercontent.com/*"];
for (const host of COOKIE_HOSTS) {
  if (!manifest.host_permissions?.includes(host)) problems.push(`host_permissions must include "${host}" (cookie mode lists and downloads through it).`);
}
const referenced = [
  manifest.background?.service_worker,
  manifest.side_panel?.default_path,
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
  ...(manifest.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
].filter(Boolean);
for (const file of referenced) if (!existsSync(resolve(dist, file))) problems.push(`manifest.json points to "${file}", which is not in dist/.`);

// 3. Decide the manifest that goes into the zip. The Store creates its own key and ID for the item.
let packagedManifest = manifest;
if (!keepKey && "key" in manifest) {
  const { key: _key, ...rest } = manifest;
  packagedManifest = rest;
}

// 4. Collect files from dist/ and refuse anything that should not be shipped.
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push(relative(dist, full).split(sep).join("/"));
  }
};
walk(dist);
const forbidden = /(\.map|\.ts|\.tsx|\.pem|\.crx|\.log|\.md)$|(^|\/)(\.|Thumbs\.db)/i;
for (const f of files) if (forbidden.test(f)) problems.push(`dist/${f} must not be shipped (source map, source, key or hidden file).`);
for (const f of files.filter((n) => /\.(js|css|html)$/.test(n))) {
  const text = readFileSync(resolve(dist, f), "utf8");
  if (/sourceMappingURL/.test(text)) problems.push(`dist/${f} still references a source map.`);
  if (/127\.0\.0\.1|localhost/.test(text)) problems.push(`dist/${f} mentions a local test address. Is this an end-to-end test build?`);
}
if (problems.length) fail(`fix these first:\n  - ${problems.join("\n  - ")}`);

if (clientId === PLACEHOLDER_CLIENT_ID) {
  console.warn(
    "\nNote: client_id is the placeholder. Cookie mode (the default) works; the optional API mode will say \"bad client id\" in this zip.\n" +
      "That is fine to submit. To make API mode work too, add a client ID (STORE-PUBLISHING.md, part 5) and package again.\n",
  );
}

// 5. Write the zip.
const folder = unpacked ? "NyoDriveDown/" : "";
const entries = [{ name: `${folder}manifest.json`, data: Buffer.from(`${JSON.stringify(packagedManifest, null, 2)}\n`) }];
for (const f of files) if (f !== "manifest.json") entries.push({ name: `${folder}${f}`, data: readFileSync(resolve(dist, f)) });
if (unpacked) {
  const startHere = [
    `NyoDriveDown ${manifest.version} - install in 2 minutes`,
    "",
    "1. Unzip this file (right-click, Extract All). Move the folder named NyoDriveDown somewhere permanent, for example",
    "   Documents. Chrome reads the extension from there every time it starts, so do not delete or move it later.",
    "2. In Chrome, type chrome://extensions in the address bar and press Enter.",
    "3. Turn on Developer mode (switch at the top right).",
    "4. Click Load unpacked and choose the folder named NyoDriveDown.",
    "   It is the folder that has manifest.json directly inside it. If you see only another folder when you open it,",
    "   go one level deeper.",
    "5. Click the puzzle-piece icon in the Chrome toolbar and pin NyoDriveDown.",
    "",
    "Then open a folder on drive.google.com. A small NyoDriveDown panel appears at the bottom right.",
    "",
    "To update later: unzip the new version, copy everything inside its NyoDriveDown folder into your old NyoDriveDown",
    "folder (choose Replace), then click the round Reload arrow on the NyoDriveDown card in chrome://extensions.",
    "Your settings and history are kept.",
    "",
    "Full guide: https://github.com/TheVinzo1/nyo-drive-downloader#readme",
    "",
  ].join("\r\n");
  entries.push({ name: "START-HERE.txt", data: Buffer.from(startHere) });
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1; // 2020-01-01, fixed so the zip is reproducible

const chunks = [];
const central = [];
let offset = 0;
for (const { name, data } of entries) {
  const nameBuf = Buffer.from(name, "utf8");
  const deflated = deflateRawSync(data, { level: 9 });
  const useDeflate = deflated.length < data.length;
  const body = useDeflate ? deflated : data;
  const method = useDeflate ? 8 : 0;
  const crc = crc32(data);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(0x0800, 6); // UTF-8 names
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(DOS_TIME, 10);
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  chunks.push(local, nameBuf, body);

  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4); // version made by
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0x0800, 8);
  cd.writeUInt16LE(method, 10);
  cd.writeUInt16LE(DOS_TIME, 12);
  cd.writeUInt16LE(DOS_DATE, 14);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(body.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(offset, 42);
  central.push(cd, nameBuf);
  offset += local.length + nameBuf.length + body.length;
}
const centralSize = central.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...chunks, ...central, end]);

const outDir = resolve(root, "release");
mkdirSync(outDir, { recursive: true });
const outFile = resolve(outDir, `nyodrivedown-${manifest.version}${unpacked ? "-load-unpacked" : ""}.zip`);
rmSync(outFile, { force: true });
writeFileSync(outFile, zip);

console.log(`\n${unpacked ? "Load-unpacked package" : "Web Store package"}: ${relative(root, outFile)}  (${(zip.length / 1024).toFixed(1)} KB, ${entries.length} files)`);
for (const e of entries) console.log(`  ${e.name}  ${e.data.length} bytes`);
console.log(`  sha256 ${createHash("sha256").update(zip).digest("hex")}`);
console.log(`  version ${manifest.version}, "key" ${"key" in packagedManifest ? "KEPT in" : "removed from"} the packaged manifest${"key" in source && !keepKey ? " (still in your manifest.json for local use)" : ""}`);
