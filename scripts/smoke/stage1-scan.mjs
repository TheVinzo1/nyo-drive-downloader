import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";

const fake = await startFakeDrive();
const { context, sw } = await launch();
const out = await sw.evaluate(async () => {
  const r = await globalThis.nyo.scan("https://drive.google.com/drive/folders/root");
  return r;
});
console.log("scan summary:", JSON.stringify(out));
const res = await sw.evaluate(async () => (await chrome.storage.local.get("scan:result"))["scan:result"]);
console.log(res.files.map((x) => `${x.path} (${x.size})`).join("\n"));
console.log("blocked:", JSON.stringify(res.blocked), "skipped:", res.skipped.map((s) => s.name), "dups:", res.duplicates.length);
const stored = JSON.stringify(await sw.evaluate(() => chrome.storage.local.get(null)));
console.log("token stored anywhere?", stored.includes("e2e-fake-token"));
await context.close();
fake.close();
