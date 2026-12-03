import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const downloadDir = mkdtempSync(join(tmpdir(), "nyo-dl-"));
const fake = await startFakeDrive();
const { context, extId, close } = await launch({ downloadDir });
const panel = await context.newPage();
await panel.goto(`chrome-extension://${extId}/sidepanel/index.html`);
const send = (msg) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);
const walk = (d, p = "") => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), p + n + "/") : [`${p}${n}`]));
const ok = (name, cond) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) process.exitCode = 1;
};
const waitScan = async () => {
  for (let i = 0; i < 100; i++) {
    const s = await send({ type: "get-state" });
    if (s.scan.status === "done" || s.scan.status === "error") return s;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("scan timeout");
};
const runAll = async (label) => {
  const scan = await send({ type: "get-scan-result" });
  const started = await send({ type: "start", fileIds: scan.result.files.map((f) => f.id) });
  console.log(`${label}: start ->`, JSON.stringify(started));
  let maxActive = 0;
  for (let i = 0; i < 120; i++) {
    const s = await send({ type: "get-state" });
    maxActive = Math.max(maxActive, s.queue?.counts.active ?? 0);
    if (process.env.TRACE) console.log(i, s.queue?.runState, JSON.stringify(s.queue?.counts));
    if (s.queue && s.queue.runState === "idle") return { s, maxActive };
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("download timeout");
};

const settings = { mode: "api", parallel: 1, keepStructure: false, docsMode: "office", skipDownloaded: true, topFolderName: "MyBackup" };
await send({ type: "save-settings", settings });
const stored = (await send({ type: "get-state" })).settings;
ok("settings persist after save", Object.entries(settings).every(([k, v]) => stored[k] === v), JSON.stringify(stored));

await send({ type: "scan", link: "https://drive.google.com/drive/folders/root" });
await waitScan();
const first = await runAll("run 1");
const files = walk(downloadDir).sort();
console.log("on disk:", files);
ok("parallel=1 respected (never more than one active)", first.maxActive <= 1);
ok("top folder name used", files.every((f) => f.startsWith("MyBackup/")));
ok("structure flattened (no sub folders)", files.every((f) => f.split("/").length === 2));
ok("Google Doc exported as .docx", files.includes("MyBackup/Meeting notes.docx"));
ok("duplicate names kept both", files.includes("MyBackup/same.txt") && files.includes("MyBackup/same (2).txt"));
ok("blocked file not downloaded", !files.some((f) => f.includes("locked")));
ok("illegal characters cleaned", files.some((f) => f.includes("c_video") || f.includes("cvideo")));

await send({ type: "clear-queue" });
await send({ type: "save-settings", settings: { ...settings, keepStructure: true, parallel: 4 } });
await send({ type: "scan", link: "https://drive.google.com/drive/folders/root" });
await waitScan();
const second = await runAll("run 2");
console.log("run 2 counts:", JSON.stringify(second.s.queue.counts));
ok("second run skips files already on disk", second.s.queue.counts.skipped >= 8);
await close();
fake.close();
