// Prints the extension ID that Chrome derives from the "key" in manifest.json.
// ID = first 32 hex chars of SHA-256(public key DER), with 0-9a-f mapped to a-p.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

export function extensionIdFromKey(base64Key) {
  const der = Buffer.from(base64Key, "base64");
  const hex = createHash("sha256").update(der).digest("hex").slice(0, 32);
  return [...hex].map((c) => String.fromCharCode("a".charCodeAt(0) + parseInt(c, 16))).join("");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
  if (!manifest.key) {
    console.error('manifest.json has no "key".');
    process.exit(1);
  }
  console.log(extensionIdFromKey(manifest.key));
}
