// Browser restart in the middle of a batch (production build + fake Google, real Chrome profile reused).
// The browser is killed while a big file is downloading, started again on the same profile, and the
// batch must show as interrupted (queue, history and side panel), resume, skip the files that were
// already saved and finish. Run: `npm run build && node scripts/smoke/history-restart.mjs`.
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID, BIG } from "./fake-google.mjs";
import { existsSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LINK = `https://drive.google.com/drive/folders/${ROOT_ID}`;
const failures = [];
const check = (ok, what, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures.push(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const walk = (d, p = "") =>
  existsSync(d) ? readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), `${p}${n}/`) : [[`${p}${n}`, statSync(join(d, n)).size]])) : [];
const sid = { name: "SID", value: "fake-session", domain: ".google.com", path: "/", secure: true, httpOnly: true, sameSite: "Lax", expires: Math.floor(Date.now() / 1000) + 86400 };

const fake = startFakeGoogle({ chunkDelayMs: 500 });
const downloadDir = mkdtempSync(join(tmpdir(), "nyo-restart-dl-"));
const profile = mkdtempSync(join(tmpdir(), "nyo-restart-profile-"));
const requestsFor = (id) => fake.log.filter((r) => r.host === "drive.usercontent.google.com" && r.query.includes(id)).length;

// ---- first run: start, then die while big.bin is downloading
let run = await launch({ downloadDir, userDataDir: profile, hostRules: fake.hostRules, cookies: [sid] });
await run.sw.evaluate(async () => {
  const { settings } = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...settings, docsMode: "office", parallel: 2 } });
});
await run.sw.evaluate((l) => globalThis.nyo.scan(l), LINK);
await run.sw.evaluate(() => globalThis.nyo.queue("start"));
let s;
for (let i = 0; i < 120; i++) {
  s = await run.sw.evaluate(() => globalThis.nyo.queue("status"));
  if (s.counts.done >= 5 && s.active?.some((a) => /big\.bin (\d+)\//.exec(a)?.[1] > 0)) break;
  await sleep(500);
}
const doneBefore = s.counts.done;
const batchId = s.batchId;
check(doneBefore >= 5 && s.runState === "running", "several files are saved and big.bin is mid-download", `${doneBefore} done; ${JSON.stringify(s.active)}`);
const savedBefore = Object.fromEntries(walk(downloadDir));
const aBefore = requestsFor("fileAtxt0001");
await run.sw.evaluate(() => globalThis.nyo.queue("status"));
await sleep(1200);
await run.close();
check(true, "browser closed in the middle of the batch");

// ---- second run: same profile
run = await launch({ downloadDir, userDataDir: profile, hostRules: fake.hostRules, cookies: [sid] });
const { sw, extId, context } = run;
let q;
for (let i = 0; i < 40; i++) {
  q = await sw.evaluate(() => globalThis.nyo.queue("status"));
  if (q.interrupted) break;
  await sleep(500);
}
check(q.runState === "paused" && q.interrupted === true && q.batchId === batchId, "after the restart the queue is paused and marked interrupted", JSON.stringify({ runState: q.runState, interrupted: q.interrupted }));
check(q.counts.done >= doneBefore, "finished files are still counted as done", `${q.counts.done} >= ${doneBefore}`);
await sleep(1500);
check((await sw.evaluate(() => globalThis.nyo.queue("status"))).runState === "paused", "it does not start downloading on its own");

const page = await context.newPage();
await page.setViewportSize({ width: 440, height: 820 });
await page.goto(`chrome-extension://${extId}/sidepanel/index.html`);
await page.waitForSelector("text=Interrupted", { timeout: 8000 }).catch(() => {});
const mainText = await page.locator("body").innerText();
check(/interrupted|restart/i.test(mainText) && (await page.getByRole("button", { name: "Resume" }).count()) >= 1, "side panel offers Resume", mainText.replace(/\n+/g, " | ").slice(0, 200));
await page.locator(".link-btn", { hasText: "History" }).click();
await page.waitForSelector(".batch", { timeout: 5000 });
const pill = await page.locator(".batch").first().locator(".status-pill").innerText();
check(/Interrupted/i.test(pill) && (await page.locator(".batch").first().getByRole("button", { name: "Resume" }).count()) === 1, "history shows the batch as Interrupted with Resume", pill);
await page.screenshot({ path: `${process.env.SHOTS || "/tmp"}/restart-history.png` });
await page.locator(".batch").first().getByRole("button", { name: "Resume" }).click();

let end;
for (let i = 0; i < 120; i++) {
  end = await sw.evaluate(() => globalThis.nyo.queue("status"));
  if (end.runState === "idle") break;
  await sleep(700);
}
check(end.runState === "idle" && end.counts.pending === 0, "the batch finishes after Resume", JSON.stringify(end.counts));
const disk = Object.fromEntries(walk(downloadDir));
console.log("    on disk:", JSON.stringify(disk), "before restart:", JSON.stringify(savedBefore));
for (const [p, size] of Object.entries({ "Trip Photos/a.txt": 2000, "Trip Photos/b.jpg": 3000, "Trip Photos/Sub/d.txt": 1500, "Trip Photos/Sub/Nested/e.bin": 2500, "Trip Photos/big.bin": BIG, "Trip Photos/flaky.bin": 5000, "Trip Photos/Old share/r.txt": 700 })) {
  check(disk[p] === size, `${p} is complete on disk`, `${disk[p]} bytes`);
}
check(Object.keys(disk).every((p) => !/ \(\d+\)\.\w+$/.test(p) || /same/.test(p)), "no duplicate copies of resumed files", Object.keys(disk).join(", "));
check(requestsFor("fileAtxt0001") === aBefore, "a file saved before the restart was not downloaded again", `${aBefore} request(s) before, ${requestsFor("fileAtxt0001")} after`);
const hist = await page.evaluate(() => chrome.runtime.sendMessage({ type: "get-history" }).then((r) => r.history));
check(hist.length === 1 && hist[0].id === batchId && hist[0].status === "completed-with-errors", "history keeps one batch, now finished", JSON.stringify(hist.map((b) => [b.status, b.counts])));
void savedBefore;

await run.close();
fake.close();
console.log(failures.length ? `\n${failures.length} check(s) FAILED` : "\nAll restart/resume checks passed.");
process.exit(failures.length ? 1 : 0);
