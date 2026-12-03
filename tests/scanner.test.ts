import { describe, expect, it, vi } from "vitest";
import { scanFolder } from "../src/lib/scanner";
import { DriveClient } from "../src/lib/drive-client";
import { CookieDriveReader } from "../src/lib/cookie-drive";
import type { DriveFile } from "../src/lib/types";
import { DEFAULT_SETTINGS } from "../src/lib/settings";

const FOLDER = "application/vnd.google-apps.folder";
const SHORTCUT = "application/vnd.google-apps.shortcut";

interface FakeDrive {
  files: Record<string, DriveFile>;
  children: Record<string, DriveFile[][]>; // folder id -> pages
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fake fetch that behaves like the Drive v3 API for files.get and files.list. */
function makeFetch(drive: FakeDrive) {
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers });
    const m = url.pathname.match(/\/drive\/v3\/files\/?([^/]*)$/);
    if (m && m[1]) {
      const f = drive.files[decodeURIComponent(m[1])];
      return f ? jsonResponse(f) : jsonResponse({ error: { code: 404, errors: [{ reason: "notFound" }], message: "File not found" } }, 404);
    }
    const q = url.searchParams.get("q") ?? "";
    const parent = q.match(/'([^']+)' in parents/)?.[1] ?? "";
    const pages = drive.children[parent] ?? [[]];
    const idx = Number(url.searchParams.get("pageToken") ?? 0);
    const body: { files: DriveFile[]; nextPageToken?: string } = { files: pages[idx] ?? [] };
    if (idx + 1 < pages.length) body.nextPageToken = String(idx + 1);
    return jsonResponse(body);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function client(drive: FakeDrive) {
  const { fetchImpl, calls } = makeFetch(drive);
  return {
    calls,
    client: new DriveClient({ fetch: fetchImpl, getToken: async () => "TEST_TOKEN", sleep: async () => {} }),
  };
}

const file = (id: string, name: string, size = 100, extra: Partial<DriveFile> = {}): DriveFile => ({
  id,
  name,
  mimeType: "application/octet-stream",
  size: String(size),
  ...extra,
});
const folder = (id: string, name: string, extra: Partial<DriveFile> = {}): DriveFile => ({
  id,
  name,
  mimeType: FOLDER,
  ...extra,
});

describe("scanFolder", () => {
  it("walks nested folders and builds relative paths", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "Holiday 2024") },
      children: {
        root: [[file("f1", "a.jpg", 10), folder("d1", "Day 1")]],
        d1: [[file("f2", "b.mp4", 20), folder("d2", "Raw")]],
        d2: [[file("f3", "c.mov", 30)]],
      },
    };
    const { client: c } = client(drive);
    const r = await scanFolder(c, { id: "root" }, DEFAULT_SETTINGS);
    expect(r.root.name).toBe("Holiday 2024");
    expect(r.files.map((f) => f.path).sort()).toEqual([
      "Holiday 2024/Day 1/Raw/c.mov",
      "Holiday 2024/Day 1/b.mp4",
      "Holiday 2024/a.jpg",
    ]);
    expect(r.folderCount).toBe(3);
    expect(r.files.reduce((n, f) => n + f.size, 0)).toBe(60);
  });

  it("asks Drive for modifiedTime and keeps it as milliseconds when the file has one", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "Dated") },
      children: { root: [[file("f1", "a.txt", 1, { modifiedTime: "2026-02-03T04:05:06.000Z" }), file("f2", "b.txt", 1), file("f3", "c.txt", 1, { modifiedTime: "not a date" })]] },
    };
    const { client: c, calls } = client(drive);
    const r = await scanFolder(c, { id: "root" }, DEFAULT_SETTINGS);
    const byName = Object.fromEntries(r.files.map((x) => [x.name, x.modifiedTime]));
    expect(byName).toEqual({ "a.txt": Date.parse("2026-02-03T04:05:06.000Z"), "b.txt": undefined, "c.txt": undefined });
    expect(calls.find((x) => x.url.pathname.endsWith("/files"))!.url.searchParams.get("fields")).toContain("modifiedTime");
  });

  it("follows nextPageToken across several pages", async () => {
    const page = (start: number, n: number) => Array.from({ length: n }, (_, i) => file(`f${start + i}`, `file${start + i}.bin`, 1));
    const drive: FakeDrive = {
      files: { root: folder("root", "Big") },
      children: { root: [page(0, 1000), page(1000, 1000), page(2000, 5)] },
    };
    const { client: c, calls } = client(drive);
    const r = await scanFolder(c, { id: "root" }, DEFAULT_SETTINGS);
    expect(r.files).toHaveLength(2005);
    const lists = calls.filter((x) => x.url.pathname.endsWith("/files"));
    expect(lists).toHaveLength(3);
    expect(lists[0]!.url.searchParams.get("pageSize")).toBe("1000");
    expect(lists[0]!.url.searchParams.get("supportsAllDrives")).toBe("true");
    expect(lists[0]!.url.searchParams.get("includeItemsFromAllDrives")).toBe("true");
    expect(lists[0]!.url.searchParams.get("q")).toBe("'root' in parents and trashed=false");
    expect(lists[0]!.url.searchParams.get("fields")).toContain("capabilities/canDownload");
    expect(lists[2]!.url.searchParams.get("pageToken")).toBe("2");
  });

  it("resolves shortcuts to files and folders and survives shortcut loops", async () => {
    const drive: FakeDrive = {
      files: {
        root: folder("root", "R"),
        target: file("target", "real.pdf", 5, { mimeType: "application/pdf" }),
        tfolder: folder("tfolder", "Target folder"),
      },
      children: {
        root: [
          [
            { id: "s1", name: "link to file", mimeType: SHORTCUT, shortcutDetails: { targetId: "target", targetMimeType: "application/pdf" } },
            { id: "s2", name: "link to folder", mimeType: SHORTCUT, shortcutDetails: { targetId: "tfolder", targetMimeType: FOLDER } },
            { id: "s3", name: "loop", mimeType: SHORTCUT, shortcutDetails: { targetId: "root", targetMimeType: FOLDER } },
          ],
        ],
        tfolder: [[file("f9", "inside.txt", 7)]],
      },
    };
    const { client: c } = client(drive);
    const r = await scanFolder(c, { id: "root" }, DEFAULT_SETTINGS);
    expect(r.files.map((f) => f.path).sort()).toEqual(["R/link to folder/inside.txt", "R/real.pdf"]);
  });

  it("sends X-Goog-Drive-Resource-Keys for link-shared folders and files", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "Old share", { resourceKey: "RK-ROOT" }) },
      children: { root: [[file("f1", "x.bin", 1, { resourceKey: "RK-F1" })]] },
    };
    const { client: c, calls } = client(drive);
    const r = await scanFolder(c, { id: "root", resourceKey: "RK-ROOT" }, DEFAULT_SETTINGS);
    expect(calls.every((x) => x.headers["X-Goog-Drive-Resource-Keys"] === "root/RK-ROOT")).toBe(true);
    expect(r.files[0]!.resourceKey).toBe("RK-F1");
  });

  it("lists files with canDownload=false as blocked and does not queue them", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "R") },
      children: { root: [[file("ok", "ok.bin"), file("no", "locked.bin", 5, { capabilities: { canDownload: false } })]] },
    };
    const { client: c } = client(drive);
    const r = await scanFolder(c, { id: "root" }, DEFAULT_SETTINGS);
    expect(r.files.map((f) => f.id)).toEqual(["ok"]);
    expect(r.blocked).toEqual([expect.objectContaining({ path: "R/locked.bin", reason: "Blocked by owner" })]);
  });

  it("skips Google Docs by default and exports them when asked", async () => {
    const doc: DriveFile = { id: "d", name: "Notes", mimeType: "application/vnd.google-apps.document" };
    const sheet: DriveFile = { id: "s", name: "Budget", mimeType: "application/vnd.google-apps.spreadsheet" };
    const form: DriveFile = { id: "fm", name: "Survey", mimeType: "application/vnd.google-apps.form" };
    const drive: FakeDrive = { files: { root: folder("root", "R") }, children: { root: [[doc, sheet, form, file("p", "p.bin")]] } };

    const skip = await scanFolder(client(drive).client, { id: "root" }, DEFAULT_SETTINGS);
    expect(skip.files.map((f) => f.id)).toEqual(["p"]);
    expect(skip.skipped).toHaveLength(3);

    const office = await scanFolder(client(drive).client, { id: "root" }, { ...DEFAULT_SETTINGS, docsMode: "office" });
    const byId = Object.fromEntries(office.files.map((f) => [f.id, f]));
    expect(byId.d).toMatchObject({ path: "R/Notes.docx", mode: "export" });
    expect(byId.s).toMatchObject({ path: "R/Budget.xlsx", mode: "export" });
    expect(office.skipped.map((s) => s.name)).toEqual(["Survey"]);

    const pdf = await scanFolder(client(drive).client, { id: "root" }, { ...DEFAULT_SETTINGS, docsMode: "pdf" });
    expect(pdf.files.find((f) => f.id === "d")!.path).toBe("R/Notes.pdf");
  });

  it("renames duplicate names in one folder and reports them", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "R") },
      children: { root: [[file("a", "same.txt"), file("b", "same.txt"), file("c", "SAME.txt")]] },
    };
    const { client: c } = client(drive);
    const r = await scanFolder(c, { id: "root" }, DEFAULT_SETTINGS);
    expect(r.files.map((f) => f.path).sort()).toEqual(["R/SAME (3).txt", "R/same (2).txt", "R/same.txt"].sort());
    expect(r.duplicates).toHaveLength(2);
  });

  it("makes Windows-safe paths and honours keepStructure=false and topFolderName", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "My: Folder?") },
      children: { root: [[folder("d", "Sub/dir"), file("a", "CON.txt")]], d: [[file("b", "x|y.bin")]] },
    };
    const normal = await scanFolder(client(drive).client, { id: "root" }, DEFAULT_SETTINGS);
    expect(normal.files.map((f) => f.path).sort()).toEqual(["My Folder/Subdir/xy.bin", "My Folder/_CON.txt"]);

    const flat = await scanFolder(client(drive).client, { id: "root" }, { ...DEFAULT_SETTINGS, keepStructure: false, topFolderName: "Backup" });
    expect(flat.files.map((f) => f.path).sort()).toEqual(["Backup/_CON.txt", "Backup/xy.bin"]);
  });

  it("records an unreadable subfolder and keeps scanning the rest", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "R") }, // "gone" is missing -> 404 on list? list returns empty; force 404 via files map below
      children: { root: [[folder("gone", "Gone"), file("a", "a.bin")]] },
    };
    const { fetchImpl } = makeFetch(drive);
    const wrapped = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("%27gone%27")) {
        return jsonResponse({ error: { code: 403, errors: [{ reason: "forbidden" }], message: "nope" } }, 403);
      }
      return fetchImpl(input, init);
    });
    const c = new DriveClient({ fetch: wrapped as unknown as typeof fetch, getToken: async () => "T", sleep: async () => {} });
    const r = await scanFolder(c, { id: "root" }, DEFAULT_SETTINGS);
    expect(r.files.map((f) => f.id)).toEqual(["a"]);
    expect(r.skipped[0]).toMatchObject({ path: "R/Gone", reason: expect.stringContaining("Could not read folder") });
  });

  it("throws a clear error when the link is a file, not a folder", async () => {
    const drive: FakeDrive = { files: { x: file("x", "a.bin") }, children: {} };
    await expect(scanFolder(client(drive).client, { id: "x" }, DEFAULT_SETTINGS)).rejects.toThrow(/not a folder/i);
  });

  it("reports progress and can be aborted", async () => {
    const drive: FakeDrive = {
      files: { root: folder("root", "R") },
      children: { root: [[file("a", "a.bin", 4), file("b", "b.bin", 6)]] },
    };
    const seen: number[] = [];
    await scanFolder(client(drive).client, { id: "root" }, DEFAULT_SETTINGS, { onProgress: (p) => seen.push(p.files) });
    expect(seen.at(-1)).toBe(2);

    const ac = new AbortController();
    ac.abort();
    await expect(scanFolder(client(drive).client, { id: "root" }, DEFAULT_SETTINGS, { signal: ac.signal })).rejects.toThrow(/cancel/i);
  });
});

describe("scanFolder in cookie mode (embeddedfolderview pages)", () => {
  type Entry = { id: string; name: string; kind: "folder" | "file" | "doc"; mime?: string; key?: string };
  const html = (title: string, entries: Entry[]) =>
    `<html><head><title>${title}</title></head><body><div class="flip-entries">${entries
      .map((e) => {
        const key = e.key ? `&amp;resourcekey=${e.key}` : "";
        const href =
          e.kind === "folder"
            ? `https://drive.google.com/drive/folders/${e.id}?usp=x${key}`
            : e.kind === "doc"
              ? `https://docs.google.com/document/d/${e.id}/edit?usp=drive_web${key}`
              : `https://drive.google.com/file/d/${e.id}/view?usp=drive_web${key}`;
        const icon = e.kind === "folder" ? "" : `<img src="https://drive-thirdparty.googleusercontent.com/16/type/${e.mime ?? "application/octet-stream"}" alt=""/>`;
        return `<div class="flip-entry" id="entry-${e.id}"><div class="flip-entry-info"><a href="${href}"><div class="flip-entry-list-icon">${icon}</div><div class="flip-entry-title">${e.name}</div></a></div></div>`;
      })
      .join("")}</div></body></html>`;
  const site = (pages: Record<string, string | number>) => {
    const urls: string[] = [];
    const f = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      urls.push(url.toString());
      const body = pages[url.searchParams.get("id") ?? ""];
      if (typeof body === "number") return new Response("err", { status: body });
      return body === undefined ? new Response("nf", { status: 404 }) : new Response(body, { status: 200 });
    });
    return { reader: new CookieDriveReader({ fetch: f as unknown as typeof fetch, authUser: "1", sleep: async () => {} }), urls };
  };

  it("walks nested folders, marks sizes as unknown and keeps resource keys", async () => {
    const { reader, urls } = site({
      rootFolder01: html("Trip", [
        { id: "fileA000001", name: "a.mp4", kind: "file", mime: "video/mp4" },
        { id: "subFolder01", name: "Day 1", kind: "folder", key: "0-sub" },
      ]),
      subFolder01: html("Day 1", [{ id: "fileB000001", name: "b.jpg", kind: "file", mime: "image/jpeg", key: "0-b" }]),
    });
    const r = await scanFolder(reader, { id: "rootFolder01" }, DEFAULT_SETTINGS);
    expect(r.root.name).toBe("Trip");
    expect(r.files.map((f) => [f.path, f.kind, f.size, f.sizeUnknown])).toEqual([
      ["Trip/a.mp4", "video", 0, true],
      ["Trip/Day 1/b.jpg", "image", 0, true],
    ]);
    expect(r.files[1]!.resourceKey).toBe("0-b");
    expect(urls.some((u) => u.includes("id=subFolder01") && u.includes("resourcekey=0-sub") && u.includes("/u/1/embeddedfolderview"))).toBe(true);
  });

  it("exports Google Docs when asked, and they are not 'unknown size' media", async () => {
    const { reader } = site({ rootFolder01: html("R", [{ id: "docId000001", name: "Notes", kind: "doc", mime: "application/vnd.google-apps.document" }]) });
    const r = await scanFolder(reader, { id: "rootFolder01" }, { ...DEFAULT_SETTINGS, docsMode: "office" });
    expect(r.files[0]).toMatchObject({ path: "R/Notes.docx", mode: "export", exportMime: expect.stringContaining("wordprocessingml") });
    expect(r.files[0]!.sizeUnknown).toBeUndefined();
  });

  it("skips an unreadable sub folder but keeps the rest", async () => {
    const { reader } = site({
      rootFolder01: html("R", [
        { id: "goneFolder1", name: "Gone", kind: "folder" },
        { id: "fileA000001", name: "a.bin", kind: "file" },
      ]),
    });
    const r = await scanFolder(reader, { id: "rootFolder01" }, DEFAULT_SETTINGS);
    expect(r.files.map((f) => f.name)).toEqual(["a.bin"]);
    expect(r.skipped[0]).toMatchObject({ path: "R/Gone", reason: expect.stringContaining("Could not read folder (404") });
  });

  it("fails the whole scan, with the 'switch to API mode' hint, when a page cannot be read", async () => {
    const { reader } = site({
      rootFolder01: html("R", [{ id: "subFolder01", name: "S", kind: "folder" }]),
      subFolder01: "<html><head><title>S</title></head><body>redesigned</body></html>",
    });
    await expect(scanFolder(reader, { id: "rootFolder01" }, DEFAULT_SETTINGS)).rejects.toThrow(/switch to API mode/i);
  });
});

describe("DriveClient retry behaviour", () => {
  it("retries rate-limit errors with backoff, then succeeds", async () => {
    const sleeps: number[] = [];
    const responses = [
      jsonResponse({ error: { errors: [{ reason: "userRateLimitExceeded" }] } }, 403),
      jsonResponse({ error: {} }, 429),
      jsonResponse({ id: "x", name: "n", mimeType: FOLDER }),
    ];
    const f = vi.fn(async () => responses.shift()!);
    const c = new DriveClient({ fetch: f as unknown as typeof fetch, getToken: async () => "T", sleep: async (ms) => void sleeps.push(ms) });
    await expect(c.getFile({ id: "x" })).resolves.toMatchObject({ id: "x" });
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]!).toBeGreaterThan(sleeps[0]! - 500);
  });

  it("refreshes the token once on 401", async () => {
    const getToken = vi.fn(async (_force?: boolean) => "T");
    const responses = [jsonResponse({ error: {} }, 401), jsonResponse({ id: "x", name: "n", mimeType: FOLDER })];
    const f = vi.fn(async () => responses.shift()!);
    const c = new DriveClient({ fetch: f as unknown as typeof fetch, getToken, sleep: async () => {} });
    await c.getFile({ id: "x" });
    expect(getToken).toHaveBeenCalledWith(true);
  });

  it("does not retry downloadQuotaExceeded", async () => {
    const f = vi.fn(async () => jsonResponse({ error: { errors: [{ reason: "downloadQuotaExceeded" }] } }, 403));
    const c = new DriveClient({ fetch: f as unknown as typeof fetch, getToken: async () => "T", sleep: async () => {} });
    await expect(c.getFile({ id: "x" })).rejects.toMatchObject({ status: 403, reason: "downloadQuotaExceeded" });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("gives up after maxRetries", async () => {
    const f = vi.fn(async () => jsonResponse({ error: {} }, 503));
    const c = new DriveClient({ fetch: f as unknown as typeof fetch, getToken: async () => "T", sleep: async () => {}, maxRetries: 2 });
    await expect(c.getFile({ id: "x" })).rejects.toMatchObject({ status: 503 });
    expect(f).toHaveBeenCalledTimes(3);
  });
});
