// A fake of the Google web endpoints cookie mode uses, for smoke tests. Not part of the shipped extension.
//
// Chromium is pointed at it with --host-resolver-rules, so the production build talks to the real
// URLs (https://drive.google.com/embeddedfolderview, https://drive.usercontent.google.com/download,
// https://docs.google.com/.../export) and Chrome decides by itself which cookies to send. The server
// only answers private content when a Google session cookie (SID or __Secure-3PSID) arrives, and logs
// which cookies came with every request. Page markup follows the real pages saved in tests/fixtures/.
import https from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const HOSTS = ["drive.google.com", "drive.usercontent.google.com", "docs.google.com", "accounts.google.com", "doc-0s-docs.googleusercontent.com"];

const FOLDER = "folder";
const bytes = (n, seed) => {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 255;
  return b;
};
const file = (id, name, size, mime, extra = {}) => ({ id, name, size, mime, ...extra });
const folder = (id, name, extra = {}) => ({ id, name, mime: FOLDER, ...extra });

export const ROOT_ID = "rootFolder01";
/** Exactly 100 children: what a truncated embeddedfolderview page would look like. */
export const CAP_ID = "capFolder001";
/** Three files that all fail the same way (no access), plus one that works. */
export const FAIL_ID = "failFolder01";
/** Visible only to the third signed-in account (/u/2/ or authuser=2). */
export const ACCT2_ID = "acct2Folder1";
export const BIG = 12 * 1024 * 1024;

export const TREE = {
  [ROOT_ID]: {
    title: "Trip Photos",
    entries: [
      file("fileAtxt0001", "a.txt", 2000, "text/plain"),
      file("fileBjpg0001", "b.jpg", 3000, "image/jpeg"),
      file("fileCmp40001", "c:video?.mp4", 4000, "video/mp4"),
      folder("folderSub001", "Sub"),
      { id: "docMeeting01", name: "Meeting notes", mime: "application/vnd.google-apps.document" },
      file("fileLocked01", "locked.bin", 100, "application/octet-stream", { locked: true }),
      file("fileBigBin01", "big.bin", BIG, "application/octet-stream", { virusScan: true }),
      file("fileFlaky001", "flaky.bin", 5000, "application/octet-stream", { flaky: 2 }),
      file("fileQuota001", "quota.bin", 5000, "application/octet-stream", { quota: true }),
      file("fileSame1001", "same.txt", 10, "text/plain"),
      file("fileSame2001", "same.txt", 11, "text/plain"),
      folder("folderRkey01", "Old share", { resourceKey: "0-folderRK" }),
    ],
  },
  folderSub001: { title: "Sub", entries: [file("fileDtxt0001", "d.txt", 1500, "text/plain"), folder("folderNest01", "Nested")] },
  folderNest01: { title: "Nested", entries: [file("fileEbin0001", "e.bin", 2500, "application/octet-stream")] },
  [CAP_ID]: { title: "Big Album", entries: Array.from({ length: 100 }, (_, i) => file(`capFile${String(i).padStart(5, "0")}`, `photo-${String(i + 1).padStart(3, "0")}.jpg`, 64, "image/jpeg")) },
  [FAIL_ID]: {
    title: "Locked Set",
    entries: [
      ...[1, 2, 3].map((n) => file(`failLock000${n}`, `locked-${n}.pdf`, 100, "application/pdf", { locked: true })),
      file("failOkay0001", "readme.txt", 50, "text/plain"),
    ],
  },
  [ACCT2_ID]: {
    title: "Second Account Folder",
    account: "2",
    entries: [file("acct2File001", "notes.txt", 300, "text/plain", { account: "2" }), file("acct2File002", "photo.jpg", 400, "image/jpeg", { account: "2" })],
  },
  folderRkey01: { title: "Old share", resourceKey: "0-folderRK", entries: [file("fileRkey0001", "r.txt", 700, "text/plain", { resourceKey: "0-fileRK" })] },
};

const ALL = new Map();
for (const f of Object.values(TREE)) for (const e of f.entries) ALL.set(e.id, e);

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const DOCS_PATH = { "application/vnd.google-apps.document": "document" };

function entryHtml(e) {
  const rk = e.resourceKey ? `?resourcekey=${e.resourceKey}` : "";
  const href =
    e.mime === FOLDER
      ? `https://drive.google.com/drive/folders/${e.id}${rk}`
      : DOCS_PATH[e.mime]
        ? `https://docs.google.com/${DOCS_PATH[e.mime]}/d/${e.id}/edit?usp=drive_web${rk ? `&amp;resourcekey=${e.resourceKey}` : ""}`
        : `https://drive.google.com/file/d/${e.id}/view?usp=drive_web${rk ? `&amp;resourcekey=${e.resourceKey}` : ""}`;
  const icon =
    e.mime === FOLDER
      ? `<div aria-label="Folder" class="icon-color-1 drive-sprite-folder-list-shared-icon"></div>`
      : `<img src="https://drive-thirdparty.googleusercontent.com/16/type/${e.mime}" alt="">`;
  return `<div class="flip-entry" id="entry-${e.id}" tabindex="0" role="link"><div class="flip-entry-info"><a href="${href}" target="_blank"><div class="flip-entry-visual"><div class="flip-entry-visual-card"><div class="flip-entry-icon">${icon}</div></div></div><div class="flip-entry-list-icon">${icon}</div><div class="flip-entry-title">${esc(e.name)}</div></a></div><div class="flip-entry-last-modified"><div>12/1/26</div></div></div>`;
}

// A stand-in for drive.google.com/drive/folders/<id>, so the content script (floating panel) runs.
const drivePage = (title) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)} - Google Drive</title><style>body{margin:0;font:14px Arial,sans-serif}header{height:64px;border-bottom:1px solid #dadce0;display:flex;align-items:center;padding:0 24px;font-size:22px;color:#5f6368}main{padding:24px}.grid{display:grid;grid-template-columns:repeat(auto-fill,200px);gap:16px}.card{height:140px;border:1px solid #dadce0;border-radius:8px;background:#f1f3f4}</style></head><body><header>Drive</header><main><p>My Drive &gt; ${esc(title)}</p><div class="grid">${'<div class="card"></div>'.repeat(10)}</div></main></body></html>`;

const folderPage = (f) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(f.title)}</title></head><body><div id="folder-view"><div class="flip-entries" role="list">${f.entries.map(entryHtml).join("")}</div></div></body></html>`;

const virusScanPage = (id) =>
  `<!DOCTYPE html><html><head><title>Google Drive - Virus scan warning</title><meta http-equiv="content-type" content="text/html; charset=utf-8"/></head><body><div class="uc-main"><div id="uc-text"><p class="uc-warning-caption">Google Drive can't scan this file for viruses.</p><p class="uc-warning-subcaption"><span class="uc-name-size"><a href="/open?id=${id}">big.bin</a> (12M)</span> is too large for Google to scan for viruses. Would you still like to download this file?</p><form id="download-form" action="https://drive.usercontent.google.com/download" method="get"><input type="submit" id="uc-download-link" class="goog-inline-block jfk-button jfk-button-action" value="Download anyway"/><input type="hidden" name="id" value="${id}"><input type="hidden" name="export" value="download"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="0f6c2a1e-fake-uuid-0001"><input type="hidden" name="at" value="AFakeAtToken:1796285698520"></form></div></div></body></html>`;

const quotaPage = `<!DOCTYPE html><html><head><title>Google Drive - Quota exceeded</title></head><body><p class="uc-error-caption">Sorry, you can't view or download this file at this time.</p><p class="uc-error-subcaption">Too many users have viewed or downloaded this file recently. Please try accessing the file again later.</p></body></html>`;
// What real Drive sends to an account without access to embeddedfolderview is unconfirmed; this models
// the symptom users reported: HTTP 200, a title, no file list.
const needAccessListing = `<!DOCTYPE html><html><head><title>Google Drive - You need access</title></head><body><h1>You need access</h1><p>Request access, or switch to an account with access.</p></body></html>`;
const noAccessPage = `<!DOCTYPE html><html><head><title>Google Drive - You need access</title></head><body><h1>You need access</h1><p>Request access, or switch to an account with access.</p></body></html>`;

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie ?? "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

function makeCert() {
  const dir = mkdtempSync(join(tmpdir(), "nyo-tls-"));
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=drive.google.com", "-addext", `subjectAltName=${HOSTS.map((h) => `DNS:${h}`).join(",")}`, "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")],
    { stdio: "ignore" },
  );
  return { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) };
}

/** `privateRoot`: the root folder needs a session cookie (like a folder shared only with you). `chunkDelayMs`: pause between 256 KB chunks of a big file. */
export function startFakeGoogle({ port = 8443, privateRoot = true, chunkDelayMs = 40 } = {}) {
  const log = [];
  const hits = new Map();
  // Real Drive may or may not honour ?authuser= on embeddedfolderview; the smoke test checks both.
  let honorAuthuserParam = true;
  const server = https.createServer(makeCert(), (req, res) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    const url = new URL(req.url, `https://${host}`);
    const c = cookies(req);
    const signedIn = Boolean(c.SID || c["__Secure-3PSID"]);
    log.push({ host, path: url.pathname, query: url.search, cookies: Object.keys(c), range: req.headers.range ?? null, origin: req.headers.origin ?? null, auth: req.headers.authorization ?? null });

    const html = (code, body) => res.writeHead(code, { "content-type": "text/html; charset=utf-8" }).end(body);
    const toSignIn = () =>
      res.writeHead(302, { location: `https://accounts.google.com/ServiceLogin?service=wise&continue=${encodeURIComponent(url.toString())}` }).end();
    const sendFile = (entry, data, type) => {
      const headers = { "content-type": type, "content-disposition": `attachment; filename="${entry.name.replace(/[^\w.-]/g, "_")}"`, "accept-ranges": "bytes" };
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
        res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${data.length}`, "content-length": end - start + 1 }).end(data.subarray(start, end + 1));
        return;
      }
      res.writeHead(200, { ...headers, "content-length": data.length });
      if (data.length < 1024 * 1024) return res.end(data);
      // Stream big files slowly so pause/resume can be exercised.
      let off = 0;
      const pump = () => {
        if (res.destroyed) return;
        if (off >= data.length) return res.end();
        const chunk = data.subarray(off, off + 256 * 1024);
        off += chunk.length;
        res.write(chunk);
        setTimeout(pump, chunkDelayMs);
      };
      pump();
    };

    if (url.pathname === "/favicon.ico") return res.writeHead(204).end();
    if (host === "accounts.google.com") return html(200, "<html><head><title>Sign in - Google Accounts</title></head><body>Sign in</body></html>");

    if (host === "drive.google.com") {
      if (/^\/drive(\/u\/\d+)?\/my-drive$/.test(url.pathname)) return signedIn ? html(200, "<html><head><title>My Drive - Google Drive</title></head><body>drive</body></html>") : toSignIn();
      const page = url.pathname.match(/^\/drive(?:\/u\/\d+)?\/folders\/([^/]+)$/);
      if (page) return html(200, drivePage(TREE[page[1]]?.title ?? "Folder"));
      const efv = url.pathname.match(/^(?:\/u\/(\d+))?\/embeddedfolderview$/);
      if (efv) {
        const id = url.searchParams.get("id");
        const f = TREE[id];
        if (!f) return html(404, "<html><head><title>Not Found</title></head><body>404</body></html>");
        if (privateRoot && !signedIn) return toSignIn();
        // Like real Drive (Dec 2026): with honorAuthuserParam off, authuser= gets a "Redirecting..." page, no list.
        if (!efv[1] && !honorAuthuserParam && url.searchParams.has("authuser")) return html(200, "<html><head><title>Redirecting...</title></head><body></body></html>");
        const account = efv[1] ?? (honorAuthuserParam ? url.searchParams.get("authuser") : null) ?? "0";
        if (f.account && f.account !== account) return html(200, needAccessListing);
        if (f.resourceKey && url.searchParams.get("resourcekey") !== f.resourceKey) return html(404, "<html><head><title>Not Found</title></head><body>404</body></html>");
        return html(200, folderPage(f));
      }
      return html(404, "<html><head><title>Not Found</title></head><body>404</body></html>");
    }

    if (host === "drive.usercontent.google.com" && url.pathname === "/download") {
      const id = url.searchParams.get("id");
      const e = ALL.get(id);
      if (!e || e.mime === FOLDER) return html(404, readFileSync(new URL("../../tests/fixtures/download-404.html", import.meta.url), "utf8"));
      if (privateRoot && !signedIn) return toSignIn();
      if (e.resourceKey && url.searchParams.get("resourcekey") !== e.resourceKey) return html(404, "<html><head><title>Not Found</title></head><body>404</body></html>");
      if (e.locked) return html(403, noAccessPage);
      if (e.account && url.searchParams.get("authuser") !== e.account) return html(403, noAccessPage);
      if (e.quota) return html(200, quotaPage);
      if (e.flaky && !req.headers.range) {
        const n = (hits.get(id) ?? 0) + 1;
        hits.set(id, n);
        if (n <= e.flaky) return res.writeHead(503, { "content-type": "text/html" }).end("<html><head><title>Error 503</title></head></html>");
      }
      // Real Drive (Dec 2026) shows this page even with confirm=t; only the uuid/at link gets the file.
      if (e.virusScan && !(url.searchParams.get("uuid") && url.searchParams.get("at"))) return html(200, virusScanPage(id));
      return sendFile(e, bytes(e.size, id.charCodeAt(4)), e.mime);
    }

    if (host === "docs.google.com") {
      const m = url.pathname.match(/^\/(document|spreadsheets|presentation|drawings)\/d\/([^/]+)\/export$/);
      const e = m && ALL.get(m[2]);
      if (!e) return html(404, "<html><head><title>Not Found</title></head></html>");
      if (privateRoot && !signedIn) return toSignIn();
      const fmt = url.searchParams.get("format") ?? "pdf";
      return res.writeHead(307, { location: `https://doc-0s-docs.googleusercontent.com/export/fake/${e.id}?format=${fmt}` }).end();
    }

    if (host === "doc-0s-docs.googleusercontent.com") {
      const id = url.pathname.split("/").pop();
      const e = ALL.get(id);
      const fmt = url.searchParams.get("format");
      const type = fmt === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf";
      return sendFile({ name: `${e.name}.${fmt}` }, Buffer.from(`fake ${fmt} export of ${e.name}`), type);
    }

    html(404, "<html><head><title>Not Found</title></head></html>");
  });
  server.listen(port, "127.0.0.1");
  return {
    log,
    port,
    setHonorAuthuserParam: (v) => (honorAuthuserParam = v),
    hostRules: `${HOSTS.map((h) => `MAP ${h} 127.0.0.1:${port}`).join(", ")}, MAP *.google.com ~NOTFOUND, MAP *.googleusercontent.com ~NOTFOUND, MAP *.gstatic.com ~NOTFOUND`,
    close: () => server.close(),
  };
}
