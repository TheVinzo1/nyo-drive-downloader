import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const downloadDir = mkdtempSync(join(tmpdir(), "nyo-dl-"));
const fake = await startFakeDrive();
const { sw, close } = await launch({ downloadDir });
const walk = (d, p = "") => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), p + n + "/") : [`${p}${n} (${statSync(join(d, n)).size})`]));

await sw.evaluate(() => globalThis.nyo.scan("https://drive.google.com/drive/folders/root"));
console.log("start:", JSON.stringify(await sw.evaluate(() => globalThis.nyo.queue("start"))));

let last;
const t0 = Date.now();
while (Date.now() - t0 < 90_000) {
  last = await sw.evaluate(() => globalThis.nyo.queue("status"));
  if (last.runState === "idle") break;
  await new Promise((r) => setTimeout(r, 1000));
}
console.log("final:", JSON.stringify({ runState: last.runState, counts: last.counts, failed: last.failed }));
console.log("on disk:\n  " + walk(downloadDir).sort().join("\n  "));
console.log("took", Math.round((Date.now() - t0) / 1000), "s");
await close();
fake.close();
