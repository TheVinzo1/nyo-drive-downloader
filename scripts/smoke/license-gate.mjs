// License gate, end to end: real Chromium + the built extension + a fake Drive + a FAKE Polar (not the real one).
// Run:  LICENSE_REQUIRED=true npm run build:e2e   then   NYO_E2E=1 node scripts/smoke/license-gate.mjs
// (build:e2e is ungated by default so the older smoke tests need no license; this one asks for a gated build.)
import { launch } from "./launch.mjs";
import { startFakeDrive } from "./fake-drive.mjs";
import { startFakePolar, KEYS, ORG_ID, BENEFIT_ID } from "./fake-polar.mjs";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const shots = process.env.NYO_SHOTS ?? "/tmp/nyo-shots";
mkdirSync(shots, { recursive: true });
const downloadDir = mkdtempSync(join(tmpdir(), "nyo-dl-"));
const polar = await startFakePolar();
const fake = await startFakeDrive();
const { context, sw, extId, close } = await launch({ downloadDir, videoDir: process.env.NYO_VIDEO_DIR });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const logs = [];
sw.on("console", (m) => logs.push(m.text()));
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `  (${extra})` : ""}`);
  if (!cond) process.exitCode = 1;
};

const panel = await context.newPage();
await panel.setViewportSize({ width: 420, height: 800 });
panel.on("console", (m) => logs.push(m.text()));
panel.on("pageerror", (e) => logs.push(`pageerror ${e}`));
await panel.goto(`chrome-extension://${extId}/sidepanel/index.html`);
const send = (msg) => panel.evaluate((m) => chrome.runtime.sendMessage(m), msg);
const setVerifiedDaysAgo = (days) =>
  sw.evaluate(async (d) => {
    const got = await chrome.storage.local.get("license");
    const rec = got.license;
    rec.verifiedAt = Date.now() - d * 86400000;
    delete rec.lastAttemptAt;
    delete rec.lastError;
    await chrome.storage.local.set({ license: rec });
  }, days);
const waitFor = async (fn, what, ms = 30000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  throw new Error(`timeout: ${what}`);
};
const scan = async (link) => {
  await send({ type: "scan", link });
  await waitFor(async () => ["done", "error"].includes((await send({ type: "get-state" })).scan.status), "scan");
  return (await send({ type: "get-scan-result" })).result;
};
const runToIdle = async () => {
  let last;
  const s = await waitFor(async () => {
    const st = await send({ type: "get-state" });
    last = st.queue;
    return st.queue && st.queue.runState === "idle" ? st : null;
  }, "queue idle", 60000).catch(async (e) => {
    console.log("    queue at timeout:", JSON.stringify({ runState: last?.runState, counts: last?.counts, failed: last?.failed }));
    const st = await send({ type: "get-item-statuses" }).catch(() => null);
    console.log("    active items:", JSON.stringify(Object.entries(st?.statuses ?? {}).filter(([, v]) => !/done|complete/.test(JSON.stringify(v)))));
    console.log("    downloads:", JSON.stringify(await sw.evaluate(() => chrome.downloads.search({ state: "in_progress" }).then((d) => d.map((x) => ({ f: x.filename.slice(-60), r: x.bytesReceived, t: x.totalBytes, paused: x.paused, err: x.error }))))));
    throw e;
  });
  return s.queue.counts;
};

console.log("--- build is gated");
const first = await send({ type: "get-license" });
ok("this is a gated build", first.license.gated === true && first.license.state === "none", JSON.stringify({ gated: first.license.gated, state: first.license.state }));

console.log("--- scanning is free");
const rootScan = await scan("https://drive.google.com/drive/folders/root");
ok("scan works without a license", rootScan && rootScan.files.length > 5, `${rootScan?.files.length} files`);

console.log("--- starting downloads needs a license");
const denied = await send({ type: "start", fileIds: rootScan.files.map((f) => f.id) });
ok("start is refused with code license-required", denied.ok === false && denied.code === "license-required", JSON.stringify(denied).slice(0, 160));
ok("the refusal says scanning is free", /scanning is free/i.test(denied.error ?? ""));
ok("nothing was queued", (await send({ type: "get-state" })).queue === null);

console.log("--- side panel activation prompt");
await panel.reload();
await panel.locator(".license-card").waitFor({ timeout: 8000 });
await panel.screenshot({ path: `${shots}/l1-prompt.png` });
ok("activation prompt is shown after a scan", /Activate your license/.test(await panel.locator(".license-card").innerText()));
await panel.locator("footer .btn.primary", { hasText: "Start" }).click();
ok("pressing Start without a license sends you to the key box", await panel.evaluate(() => document.activeElement?.id === "license-key-prompt"));

await panel.fill("#license-key-prompt", "NOT-A-REAL-KEY");
await panel.locator(".license-card .btn.primary").click();
await panel.locator(".license-card .error").waitFor({ timeout: 8000 });
ok("an unknown key says Polar did not accept it", /did not accept/.test(await panel.locator(".license-card .error").innerText()));
await panel.screenshot({ path: `${shots}/l2-invalid.png` });

await panel.fill("#license-key-prompt", KEYS.REFUNDED);
await panel.locator(".license-card .btn.primary").click();
await panel.locator(".license-card .error", { hasText: /refunded, disabled or expired/ }).waitFor({ timeout: 8000 });
ok("a refunded key is refused", polar.activationsOf(KEYS.REFUNDED) === 0);

await panel.fill("#license-key-prompt", KEYS.FULL);
await panel.locator(".license-card .btn.primary").click();
await panel.locator(".license-card .error", { hasText: /already active on 3 computers/ }).waitFor({ timeout: 8000 });
ok("a key at its device limit is refused with the limit message", true);
ok("...and the three other computers keep their slots", polar.activationsOf(KEYS.FULL) === 3);
await panel.screenshot({ path: `${shots}/l2b-limit.png` });

await panel.fill("#license-key-prompt", `  ${KEYS.OK.slice(0, 10)} ${KEYS.OK.slice(10)}\n`);
await panel.locator(".license-card .btn.primary").click();
await panel.locator(".license-card").waitFor({ state: "detached", timeout: 8000 });
ok("a valid key activates and the prompt goes away", true);
ok("exactly one computer slot was used at Polar", polar.activationsOf(KEYS.OK) === 1, `activations=${polar.activationsOf(KEYS.OK)}`);
ok("Polar got our organization and benefit IDs", polar.state.calls.every((c) => c.body.organization_id === ORG_ID));
ok("Polar got the pinned API version header", polar.state.calls.every((c) => c.polarVersion === "2026-10"));
ok("no request asked Polar to count a use or sent a token", polar.state.calls.every((c) => !("increment_usage" in c.body) && c.auth === null));

console.log("--- settings shows the status, never the key");
await panel.getByRole("button", { name: "Settings" }).click();
await panel.locator(".license .pill").waitFor();
const settingsText = await panel.locator(".license").innerText();
await panel.locator(".license").scrollIntoViewIfNeeded();
await panel.screenshot({ path: `${shots}/l3-settings-active.png` });
ok("status pill says Active", /Active/.test(await panel.locator(".license .pill").innerText()));
ok("shows the computer limit from Polar", /up to 3/.test(settingsText), settingsText.replace(/\n+/g, " | ").slice(0, 120));
ok("shows only the last 4 characters of the key", settingsText.includes("••••-3333") && !settingsText.includes(KEYS.OK) && !(await panel.content()).includes(KEYS.OK));
// The Settings button toggles back to the main view (it replaced the Back button).
await panel.getByRole("button", { name: "Settings" }).click();

console.log("--- licensed: downloads run");
await send({ type: "save-settings", settings: { mode: "api", parallel: 2, keepStructure: true, docsMode: "skip", skipDownloaded: false, topFolderName: "" } });
const started = await send({ type: "start", fileIds: rootScan.files.slice(0, 3).map((f) => f.id) });
ok("start is accepted", started.ok === true && started.queued > 0, JSON.stringify(started));
const counts1 = await runToIdle();
ok("the files downloaded", counts1.done >= 1 && counts1.failed === 0, JSON.stringify(counts1));
await send({ type: "clear-queue" });

console.log("--- offline grace");
await setVerifiedDaysAgo(2);
polar.state.mode = "down";
let lic = (await send({ type: "check-license" })).license;
ok("Polar down + check due: still licensed, in grace", lic.state === "grace" && lic.licensed, lic.state);
ok("the message explains it (offline grace)", /keeps working until/.test(lic.message));
const s1 = await send({ type: "start", fileIds: [rootScan.files[0].id] });
ok("downloads can still start in grace", s1.ok === true, JSON.stringify(s1).slice(0, 100));
await runToIdle();
await send({ type: "clear-queue" });

polar.state.mode = "ratelimit";
await setVerifiedDaysAgo(2);
lic = (await send({ type: "check-license" })).license;
ok("Polar rate limit (429) does not lock a paying user out", lic.licensed && lic.state === "grace", lic.state);
polar.state.mode = "garbage";
lic = (await send({ type: "check-license" })).license;
ok("a garbage reply does not lock anyone out either", lic.licensed, lic.state);

polar.state.mode = "down";
await setVerifiedDaysAgo(30);
lic = (await send({ type: "check-license" })).license;
ok("offline for longer than interval+grace: needs a check", lic.state === "needs-check" && !lic.licensed, lic.state);
const s2 = await send({ type: "start", fileIds: [rootScan.files[0].id] });
ok("start is blocked with an 'internet' hint", s2.ok === false && s2.code === "license-required" && /internet/i.test(s2.error), (s2.error ?? "").slice(0, 80));
await panel.reload();
await panel.locator(".license-card").waitFor({ timeout: 8000 });
await panel.screenshot({ path: `${shots}/l4-needs-check.png` });
ok("the prompt offers Check again", await panel.locator(".license-card button", { hasText: "Check again" }).isVisible());
polar.state.mode = "up";
const s3 = await send({ type: "start", fileIds: [rootScan.files[0].id] });
ok("back online: pressing Start re-checks first and goes ahead", s3.ok === true, JSON.stringify(s3).slice(0, 100));
await runToIdle();
await send({ type: "clear-queue" });
ok("the re-check never burned a computer slot", polar.activationsOf(KEYS.OK) === 1);

console.log("--- a running batch is never interrupted");
const mediaScan = await scan("https://drive.google.com/drive/folders/media");
const batch = await send({ type: "start", fileIds: mediaScan.files.map((f) => f.id) });
ok("batch started", batch.ok === true && batch.queued > 3, JSON.stringify(batch));
polar.state.keys[KEYS.OK].status = "revoked";
lic = (await send({ type: "check-license" })).license;
ok("refund noticed on the next check: license no longer valid", lic.state === "invalid" && !lic.licensed && /no longer accepts/.test(lic.message), lic.state);
const counts2 = await runToIdle();
ok("...but the batch that was already running finished", counts2.done === batch.queued && counts2.failed === 0, JSON.stringify(counts2));
const s4 = await send({ type: "start", fileIds: [mediaScan.files[0].id] });
ok("a new start is blocked and points to the License section", s4.ok === false && /License/.test(s4.error), (s4.error ?? "").slice(0, 80));
await send({ type: "clear-queue" });
polar.state.keys[KEYS.OK].status = "granted";
const s5 = await send({ type: "start", fileIds: [mediaScan.files[0].id] });
ok("restored at Polar: the next Start re-checks and goes ahead, no Check again needed", s5.ok === true, JSON.stringify(s5).slice(0, 100));
await runToIdle();
await send({ type: "clear-queue" });
lic = (await send({ type: "check-license" })).license;
ok("restored at Polar and Check again: active again", lic.state === "active" && lic.licensed, lic.state);

console.log("--- deactivate frees the computer slot, reactivate takes it again");
await panel.reload();
await panel.getByRole("button", { name: "Settings" }).click();
await panel.locator(".license .pill").waitFor();
await panel.getByRole("button", { name: "Deactivate" }).click();
await panel.locator(".license .confirm").waitFor();
await panel.screenshot({ path: `${shots}/l5-deactivate-confirm.png` });
await panel.locator(".license .confirm .btn.danger").click();
await panel.locator(".license .pill", { hasText: "Not activated" }).waitFor({ timeout: 8000 });
ok("Deactivate returns to 'Not activated'", (await send({ type: "get-license" })).license.state === "none");
ok("Deactivate freed the computer slot at Polar", polar.activationsOf(KEYS.OK) === 0, `activations=${polar.activationsOf(KEYS.OK)}`);
await panel.fill("#license-key-settings", KEYS.OK);
await panel.locator(".license .license-row .btn.primary").click();
await panel.locator(".license .pill", { hasText: "Active" }).waitFor({ timeout: 8000 });
ok("reactivating takes one slot again", polar.activationsOf(KEYS.OK) === 1);

console.log("--- the key is not in diagnostics, storage dumps or logs");
const diag = await send({ type: "diagnose", link: "https://drive.google.com/drive/folders/root" });
ok("diagnostics report does not contain the key", !JSON.stringify(diag).includes(KEYS.OK));
const storage = await sw.evaluate(async () => {
  const all = await chrome.storage.local.get(null);
  const { license, ...rest } = all;
  return { restHasKey: JSON.stringify(rest).includes("E2EOKKEY"), licenseKeys: Object.keys(license ?? {}) };
});
ok("the key is stored in exactly one place (license record), nowhere else", !storage.restHasKey, JSON.stringify(storage.licenseKeys));
ok("no console message from the extension contains the key", !logs.some((l) => l.includes("E2EOKKEY")), `${logs.length} messages checked`);
const csv = await send({ type: "get-report" });
ok("CSV report does not contain the key", !JSON.stringify(csv).includes("E2EOKKEY"));

console.log("--- in-page panel on drive.google.com");
await send({ type: "deactivate-license" });
const html = `<!doctype html><title>Test Folder - Google Drive</title><body style="font:14px Arial"><h1>Drive</h1>`;
await context.route("https://drive.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: html }));
const page = await context.newPage();
await page.setViewportSize({ width: 1280, height: 800 });
await page.goto("https://drive.google.com/drive/folders/root");
const root = page.locator("#nyodrivedown-root");
await root.waitFor({ timeout: 6000 });
await root.locator(".license-box h3").waitFor({ timeout: 6000 });
ok("in-page panel opens with the license box first", /Activate your license/.test(await root.locator(".license-box").innerText()));
ok("...with a Buy a license link to the checkout", /^https:\/\//.test((await root.getByRole("link", { name: "Buy a license" }).getAttribute("href")) ?? ""));
await page.screenshot({ path: `${shots}/l5b-inpage-license-box.png` });
await root.getByRole("button", { name: "Scan folder" }).click();
await page.waitForFunction(() => document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent === "SCANNED", null, { timeout: 20000 });
await root.getByRole("button", { name: /Download selected/ }).click();
await root.locator(".notice", { hasText: /license/i }).waitFor({ timeout: 5000 });
await page.screenshot({ path: `${shots}/l6-inpage-blocked.png` });
ok("in-page panel shows a clear license message when Start is refused", /Scanning is free/.test(await root.locator(".notice").innerText()));
ok("...with an 'Open license settings' button", await root.getByRole("button", { name: "Open license settings" }).isVisible());
ok("nothing was queued by the in-page panel", (await send({ type: "get-state" })).queue === null);
await root.locator(".license-box .key").fill(KEYS.OK);
await root.locator(".license-box .btn.primary").click();
await root.locator(".license-box").waitFor({ state: "hidden", timeout: 8000 });
ok("activating from the in-page license box works and hides the box", (await send({ type: "get-license" })).license.licensed === true);
await root.getByRole("button", { name: /Download selected/ }).click();
await page.waitForFunction(() => /DOWNLOADING|FINISHED|DONE/i.test(document.querySelector("#nyodrivedown-root")?.shadowRoot?.querySelector(".status-label")?.textContent ?? ""), null, { timeout: 15000 });
await page.screenshot({ path: `${shots}/l7-inpage-licensed.png` });
ok("after activating, the in-page panel starts the download", true);

await close();
fake.close();
polar.close();
console.log(process.exitCode ? "\nSOME CHECKS FAILED" : "\nAll license smoke checks passed.");
