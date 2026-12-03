// Cookie-mode smoke test: the production build (dist/) against scripts/smoke/fake-google.mjs, with real
// Google URLs resolved to the fake. Run: `npm run build && node scripts/smoke/cookie-mode.mjs`.
//
// 1. Signed out: diagnostics stop at "Signed in to Drive"; a scan reports the sign-in problem.
// 2. Signed in with only a SameSite=Lax session cookie and third-party cookies BLOCKED (the strictest
//    real setting): diagnostics pass (including a real Chrome download), the scan lists the tree, the
//    queue downloads everything with folder structure, follows the virus-scan page, retries a flaky
//    file, fails quota/no-access files without leaving HTML on disk, pauses and resumes, and never sends
//    an Authorization header. A second run skips everything already downloaded.
// Exits with code 1 if any check fails.
import { launch } from "./launch.mjs";
import { startFakeGoogle, ROOT_ID, BIG, CAP_ID, FAIL_ID, ACCT2_ID } from "./fake-google.mjs";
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

const session = (sameSite) => ({ name: "SID", value: "fake-session", domain: ".google.com", path: "/", secure: true, httpOnly: true, sameSite, expires: Math.floor(Date.now() / 1000) + 86400 });
const BLOCK_3P = { profile: { cookie_controls_mode: 1, block_third_party_cookies: true } };

const fake = startFakeGoogle();

// ---------------------------------------------------------------- 1. signed out
{
  console.log("\n== signed out ==");
  const downloadDir = mkdtempSync(join(tmpdir(), "nyo-dl-"));
  const { sw, close } = await launch({ downloadDir, hostRules: fake.hostRules });
  const mode = await sw.evaluate(async () => (await chrome.storage.local.get("settings")).settings?.mode ?? "cookie (default)");
  check(/cookie/.test(mode), "cookie mode is the default", mode);
  const report = await sw.evaluate((l) => globalThis.nyo.diagnose(l), LINK);
  console.log(report.replace(/^/gm, "    "));
  check(/FAIL\s+Signed in to Drive/.test(report), "diagnostics stop at 'Signed in to Drive'");
  check(/API mode/.test(report), "diagnostics suggest API mode");
  await sw.evaluate((l) => globalThis.nyo.scan(l), LINK).catch(() => {});
  const state = await sw.evaluate(async () => (await chrome.storage.local.get("scan:state"))["scan:state"]);
  check(state?.status === "error" && /sign in/i.test(state.error ?? ""), "scan explains the sign-in problem", state?.error);
  check(state?.mode === "cookie", "scan error records cookie mode (panel offers diagnostics / API mode)");
  await close();
}

// ---------------------------------------------------------------- 2. signed in, third-party cookies blocked
{
  console.log("\n== signed in (SID, SameSite=Lax), third-party cookies blocked ==");
  fake.log.length = 0;
  const downloadDir = mkdtempSync(join(tmpdir(), "nyo-dl-"));
  const { sw, close } = await launch({ downloadDir, hostRules: fake.hostRules, cookies: [session("Lax")], prefs: BLOCK_3P });
  sw.on("console", (m) => /error|warn/.test(m.type()) && console.log(`    [sw ${m.type()}] ${m.text()}`));
  await sw.evaluate(async () => {
    const { settings } = await chrome.storage.local.get("settings");
    await chrome.storage.local.set({ settings: { ...settings, docsMode: "office", parallel: 3 } });
  });

  const report = await sw.evaluate((l) => globalThis.nyo.diagnose(l, true), LINK);
  console.log(report.replace(/^/gm, "    "));
  check(/Result: every step passed/.test(report), "diagnostics pass every step, including a real Chrome download");
  const leftovers = walk(downloadDir);
  check(leftovers.length === 0, "diagnostic test download was removed again", JSON.stringify(leftovers));

  await sw.evaluate((l) => globalThis.nyo.scan(l), LINK);
  const scan = await sw.evaluate(async () => (await chrome.storage.local.get("scan:result"))["scan:result"]);
  const paths = scan.files.map((f) => f.path).sort();
  console.log("    scanned:", paths.join(", "));
  check(scan.root.source === "cookie", "scan used cookie mode");
  check(scan.root.name === "Trip Photos", "root folder name read from the page", scan.root.name);
  check(paths.includes("Trip Photos/Sub/Nested/e.bin"), "recursive listing (two levels deep)");
  check(paths.includes("Trip Photos/Old share/r.txt"), "folder and file behind resource keys");
  check(paths.some((p) => /Meeting notes\.docx$/.test(p)), "Google Doc queued as .docx export");
  check(paths.filter((p) => /same( \(\d\))?\.txt$/.test(p)).length === 2 && new Set(paths).size === paths.length, "duplicate names made unique");
  check(scan.files.filter((f) => f.mode === "media").every((f) => f.sizeUnknown), "media sizes marked unknown");

  await sw.evaluate(() => globalThis.nyo.queue("start"));
  let q;
  let paused = false;
  let resumed = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 120_000) {
    q = await sw.evaluate(() => globalThis.nyo.queue("status"));
    const s = q;
    if (!paused && s.active?.some((a) => /big\.bin (\d+)\//.exec(a)?.[1] > 0)) {
      await sw.evaluate(() => globalThis.nyo.queue("pause"));
      paused = true;
      await sleep(1500);
      const p = await sw.evaluate(() => globalThis.nyo.queue("status"));
      check(p.runState === "paused", "pause works mid-download");
      await sw.evaluate(() => globalThis.nyo.queue("resume"));
      resumed = true;
    }
    if (s.runState === "idle" && Date.now() - t0 > 2000) break;
    await sleep(700);
  }
  const s = q;
  console.log("    final:", JSON.stringify({ runState: s.runState, counts: s.counts, percent: s.percent, unknownSizes: s.unknownSizes, failed: s.failed }));
  check(paused && resumed, "big file was paused and resumed");
  if (!(paused && resumed)) {
    const item = await sw.evaluate(async () => (await chrome.storage.local.get("queue:state"))["queue:state"].items.find((i) => i.name === "big.bin"));
    console.log("    big.bin queue item:", JSON.stringify(item));
    console.log("    big.bin requests:", JSON.stringify(fake.log.filter((r) => r.query.includes("fileBigBin01")).map((r) => `${r.host}${r.path}${r.query} range=${r.range}`)));
    const dls = await sw.evaluate(() => chrome.downloads.search({ limit: 0 }).then((all) => all.filter((d) => /big/.test(d.filename + d.url)).map((d) => ({ id: d.id, state: d.state, mime: d.mime, url: d.url, finalUrl: d.finalUrl, bytes: d.bytesReceived, exists: d.exists, error: d.error }))));
    console.log("    big.bin Chrome downloads:", JSON.stringify(dls));
  }
  const disk = Object.fromEntries(walk(downloadDir));
  console.log("    on disk:", JSON.stringify(disk));
  const expect = {
    "Trip Photos/a.txt": 2000,
    "Trip Photos/b.jpg": 3000,
    "Trip Photos/Sub/d.txt": 1500,
    "Trip Photos/Sub/Nested/e.bin": 2500,
    "Trip Photos/big.bin": BIG,
    "Trip Photos/flaky.bin": 5000,
    "Trip Photos/Old share/r.txt": 700,
  };
  for (const [p, size] of Object.entries(expect)) check(disk[p] === size, `downloaded ${p}`, `${disk[p]} bytes`);
  check(Object.keys(disk).some((p) => /^Trip Photos\/c.video_?\.mp4$|^Trip Photos\/c_video_\.mp4$/.test(p) || /^Trip Photos\/c.*video.*\.mp4$/.test(p)), "unsafe characters in a name sanitized");
  check(Object.keys(disk).some((p) => /Meeting notes\.docx$/.test(p)), "Google Doc exported through docs.google.com -> googleusercontent redirect");
  check(!disk["Trip Photos/quota.bin"], "quota page was not saved as quota.bin");
  check(!disk["Trip Photos/locked.bin"], "no-access file not saved");
  const failed = Object.fromEntries((s.failed ?? []).map((f) => [f.slice(0, f.indexOf(": ")).split("/").pop(), f.slice(f.indexOf(": ") + 2)]));
  check(/quota/i.test(failed["quota.bin"] ?? ""), "quota file failed with a quota message", failed["quota.bin"]);
  check(/access|permission|downloads/i.test(failed["locked.bin"] ?? ""), "locked file failed with a no-access message", failed["locked.bin"]);
  check(Object.keys(failed).length === 2, "only the two expected failures", Object.keys(failed).join(", "));
  const settled = s.counts.done + s.counts.failed + s.counts.quota + s.counts.skipped;
  check(s.runState === "idle" && s.counts.pending + s.counts.active === 0 && settled === s.total, "queue finishes with unknown sizes", `${settled}/${s.total} settled`);
  check(Math.abs(s.percent - (100 * s.counts.done) / s.total) < 0.01, "progress counts files while sizes are unknown", `${s.percent.toFixed(1)}% = ${s.counts.done}/${s.total} files`);

  const auth = fake.log.filter((r) => r.auth);
  check(auth.length === 0, "no Authorization header sent to Google", `${auth.length} requests had one`);
  const byHost = {};
  for (const r of fake.log) {
    const k = `${r.host}${r.range ? " (probe)" : ""}`;
    byHost[k] ??= { requests: 0, withSID: 0 };
    byHost[k].requests++;
    if (r.cookies.includes("SID")) byHost[k].withSID++;
  }
  console.log("    cookies seen by the fake server:", JSON.stringify(byHost));
  const dl = fake.log.filter((r) => r.host === "drive.usercontent.google.com" && !r.range);
  check(dl.length > 0 && dl.every((r) => r.cookies.includes("SID")), "Chrome downloads carried the Lax session cookie", `${dl.filter((r) => r.cookies.includes("SID")).length}/${dl.length}`);
  const fetches = fake.log.filter((r) => r.host === "drive.google.com");
  check(fetches.length > 0 && fetches.every((r) => r.cookies.includes("SID")), "extension fetches carried the Lax session cookie", `${fetches.filter((r) => r.cookies.includes("SID")).length}/${fetches.length}`);
  check(dl.some((r) => /uuid=/.test(r.query)), "virus-scan page followed via its 'Download anyway' link");
  const bigDl = dl.filter((r) => r.query.includes("fileBigBin01"));
  check(bigDl.length > 0 && bigDl.every((r) => /uuid=/.test(r.query) && /at=/.test(r.query)), "Chrome never downloads the virus-scan page itself (no .htm, no Save As box)", bigDl.map((r) => r.query.replace(/[?&]id=[^&]+/, "")).join(" "));

  console.log("\n== second run skips finished files ==");
  await sw.evaluate((l) => globalThis.nyo.scan(l), LINK);
  const again = await sw.evaluate(() => globalThis.nyo.queue("start"));
  await sleep(500);
  const s2 = await sw.evaluate(() => globalThis.nyo.queue("status"));
  console.log("    start:", JSON.stringify(again).slice(0, 200), "counts:", JSON.stringify(s2.counts));
  check((s2.counts?.skipped ?? 0) >= Object.keys(expect).length + 2, "second run skips already downloaded files", `skipped ${s2.counts?.skipped}`);
  check(!s.repeatedFailure, "two different failures do not count as a repeated failure");
  await sw.evaluate(() => globalThis.nyo.queue("cancel")).catch(() => {});

  console.log("\n== suggestions to use API mode ==");
  await sw.evaluate((l) => globalThis.nyo.scan(l), `https://drive.google.com/drive/folders/${CAP_ID}`);
  const cap = await sw.evaluate(async () => (await chrome.storage.local.get("scan:result"))["scan:result"]);
  check(cap.files.length === 100 && cap.suspectTruncated?.[0]?.count === 100, "a folder listing exactly 100 items is flagged as possibly truncated", JSON.stringify(cap.suspectTruncated));
  check(cap.root.source === "cookie" && (await sw.evaluate(() => chrome.storage.local.get("settings").then((g) => g.settings?.mode ?? "cookie"))) === "cookie", "flagging does not switch the mode");
  await sw.evaluate((l) => globalThis.nyo.scan(l), `https://drive.google.com/drive/folders/${FAIL_ID}`);
  const failScan = await sw.evaluate(async () => (await chrome.storage.local.get("scan:result"))["scan:result"]);
  check(!failScan.suspectTruncated, "a normal folder is not flagged");
  await sw.evaluate(() => globalThis.nyo.queue("start"));
  let f;
  for (const t0 = Date.now(); Date.now() - t0 < 30_000; await sleep(500)) {
    f = await sw.evaluate(() => globalThis.nyo.queue("status"));
    if (f.runState === "idle" && f.counts.pending + f.counts.active === 0) break;
  }
  check(f.repeatedFailure?.count === 3 && /No access/.test(f.repeatedFailure?.message ?? ""), "three identical no-access failures are reported as a repeated failure", JSON.stringify(f.repeatedFailure));
  await sw.evaluate(() => globalThis.nyo.queue("cancel")).catch(() => {});

  console.log("\n== a folder only the third account (/u/2/) can see ==");
  const efvRequests = () => fake.log.filter((r) => /\/embeddedfolderview$/.test(r.path) && r.query.includes(ACCT2_ID)).map((r) => `${r.path}${r.query}`);
  for (const form of [`https://drive.google.com/drive/u/2/folders/${ACCT2_ID}`, `https://drive.google.com/drive/folders/${ACCT2_ID}?authuser=2`]) {
    fake.log.length = 0;
    const rep = await sw.evaluate((l) => globalThis.nyo.diagnose(l), form);
    check(/Result: every step passed/.test(rep), `diagnostics pass for ${form.replace("https://drive.google.com", "")}`, rep.split("\n").find((l) => /FAIL/.test(l)) ?? "");
    await sw.evaluate((l) => globalThis.nyo.scan(l), form);
    const r = await sw.evaluate(async () => (await chrome.storage.local.get("scan:result"))["scan:result"]);
    check(r.files.length === 2 && r.root.authUser === "2", `scan lists the folder with account 2 for ${form.replace("https://drive.google.com", "")}`, `${r.files.length} files, authUser ${r.root.authUser}`);
    check(efvRequests().length > 0 && efvRequests().every((u) => u.startsWith("/u/2/embeddedfolderview")), "the listing request uses the /u/2/ address", efvRequests().join(" "));
  }
  const noAccount = await sw.evaluate((l) => globalThis.nyo.diagnose(l), `https://drive.google.com/drive/folders/${ACCT2_ID}`);
  check(/FAIL\s+List the folder.*without a file list.*title "Google Drive - You need access"/.test(noAccount), "with the default account, the listing step explains what came back instead of a list", noAccount.split("\n").find((l) => /List the folder/.test(l)));

  fake.setHonorAuthuserParam(false);
  fake.log.length = 0;
  await sw.evaluate((l) => globalThis.nyo.scan(l), `https://drive.google.com/drive/u/2/folders/${ACCT2_ID}`);
  const viaPrefix = await sw.evaluate(async () => (await chrome.storage.local.get("scan:result"))["scan:result"]);
  check(viaPrefix.files.length === 2 && efvRequests().every((u) => u.startsWith("/u/2/embeddedfolderview")), "when Drive answers authuser= with a Redirecting page (real Drive), the /u/2/ address lists the folder", efvRequests().join(" "));
  fake.setHonorAuthuserParam(true);
  await close();
}

fake.close();
console.log(failures.length ? `\n${failures.length} check(s) FAILED:\n- ${failures.join("\n- ")}` : "\nAll cookie-mode smoke checks passed.");
process.exit(failures.length ? 1 : 0);
