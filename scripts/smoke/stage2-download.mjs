import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const downloadDir = mkdtempSync(join(tmpdir(), "nyo-dl-"));
const fake = await startFakeDrive();
const { context, sw, close } = await launch({ downloadDir });
await sw.evaluate(() => globalThis.nyo.scan("https://drive.google.com/drive/folders/root"));
const res = await sw.evaluate(() => globalThis.nyo.downloadOne("Sub/Nested/e.bin"));
console.log("result:", JSON.stringify(res));
const walk = (d, p = "") => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), p + n + "/") : [`${p}${n} (${statSync(join(d, n)).size} bytes)`]));
console.log("files on disk:", walk(downloadDir));
const dl = fake.log.filter((l) => l.alt === "media");
console.log("chrome says:", JSON.stringify((await sw.evaluate(() => chrome.downloads.search({}))).map((d) => d.filename)));
console.log("media requests:", dl.length, "all had Authorization:", dl.every((l) => l.hasAuth));
await close();
fake.close();
