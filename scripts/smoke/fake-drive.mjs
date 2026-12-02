// A tiny fake of the Drive v3 API for end-to-end smoke tests. Serves a fixed folder tree.
import http from "node:http";

const FOLDER = "application/vnd.google-apps.folder";
const bytes = (n, seed) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255));

const f = (id, name, size, extra = {}) => ({ id, name, mimeType: "application/octet-stream", size: String(size), ...extra });
const dir = (id, name) => ({ id, name, mimeType: FOLDER });

export const TREE = {
  root: dir("root", "Test Folder"),
  children: {
    root: [
      f("f-a", "a.txt", 2000, { mimeType: "text/plain" }),
      f("f-b", "b.jpg", 3000, { mimeType: "image/jpeg" }),
      f("f-c", 'c:video?.mp4', 4000, { mimeType: "video/mp4" }),
      dir("d-sub", "Sub"),
      { id: "g-doc", name: "Meeting notes", mimeType: "application/vnd.google-apps.document" },
      f("f-locked", "locked.bin", 100, { capabilities: { canDownload: false } }),
      f("f-big", "big.bin", 12 * 1024 * 1024),
      f("f-flaky", "flaky.bin", 5000),
      f("f-quota", "quota.bin", 5000),
      f("f-same1", "same.txt", 10, { mimeType: "text/plain" }),
      f("f-same2", "same.txt", 11, { mimeType: "text/plain" }),
    ],
    "d-sub": [f("f-d", "d.txt", 1500, { mimeType: "text/plain" }), dir("d-nested", "Nested")],
    "d-nested": [f("f-e", "e.bin", 2500)],
  },
};

function allFiles() {
  const out = new Map();
  for (const list of Object.values(TREE.children)) for (const x of list) out.set(x.id, x);
  out.set("root", TREE.root);
  return out;
}

export function startFakeDrive(port = 8787) {
  const files = allFiles();
  const log = [];
  const hits = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const auth = req.headers["authorization"];
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "authorization,x-goog-drive-resource-keys,range");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    log.push({ path: url.pathname, alt: url.searchParams.get("alt"), hasAuth: auth === "Bearer e2e-fake-token", range: req.headers.range });
    const json = (code, body) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    const err = (code, reason, message = reason) => json(code, { error: { code, message, errors: [{ reason }] } });

    if (auth !== "Bearer e2e-fake-token") return err(401, "authError", "Invalid Credentials");

    if (url.pathname === "/__log") return json(200, log);
    const list = url.pathname === "/drive/v3/files";
    if (list) {
      const parent = (url.searchParams.get("q") ?? "").match(/'([^']+)' in parents/)?.[1];
      const all = (TREE.children[parent] ?? []).filter((x) => !x.hidden);
      const size = 4;
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const page = all.slice(start, start + size);
      return json(200, { files: page, ...(start + size < all.length ? { nextPageToken: String(start + size) } : {}) });
    }
    const m = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)(\/export)?$/);
    if (!m) return err(404, "notFound");
    const file = files.get(decodeURIComponent(m[1]));
    if (!file) return err(404, "notFound", "File not found");

    if (m[2]) {
      const body = Buffer.from(`exported ${file.name} as ${url.searchParams.get("mimeType")}`);
      return res.writeHead(200, { "content-type": url.searchParams.get("mimeType"), "content-length": body.length }).end(body);
    }
    if (url.searchParams.get("alt") !== "media") return json(200, file);

    const n = (hits.get(file.id) ?? 0) + 1;
    hits.set(file.id, n);
    if (file.id === "f-quota") return err(403, "downloadQuotaExceeded", "Download quota exceeded");
    if (file.id === "f-flaky" && n <= 2) return err(503, "backendError", "try again");
    const size = Number(file.size);
    const body = bytes(Math.min(size, 64 * 1024), file.id.length);
    res.writeHead(200, { "content-type": file.mimeType, "content-length": size, "content-disposition": "attachment" });
    if (file.id === "f-big") {
      let sent = 0;
      const chunk = bytes(512 * 1024, 7);
      const timer = setInterval(() => {
        if (sent >= size) { clearInterval(timer); return res.end(); }
        const part = chunk.subarray(0, Math.min(chunk.length, size - sent));
        sent += part.length;
        res.write(part);
      }, 150);
      res.on("close", () => clearInterval(timer));
      return;
    }
    const full = Buffer.concat([body, Buffer.alloc(Math.max(0, size - body.length), 1)]);
    res.end(full);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, log, hits, close: () => server.close() })));
}
