import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { classifyDownloadResponse, cookieDownloadUrl, probeCookieDownload } from "../src/lib/cookie-download";
import { buildCookieDownloadRequest } from "../src/lib/download-request";
import type { QueueItem } from "../src/lib/types";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
// Captured from drive.usercontent.google.com for a public 476 MB file and for a deleted file (Dec 2026).
const VIRUS = fixture("download-virus-scan-warning.html");
const NOT_FOUND = fixture("download-404.html");

const item: QueueItem = {
  id: "abc123def456",
  name: "b.mp4",
  path: "Root/Sub/b.mp4",
  size: 0,
  sizeUnknown: true,
  mimeType: "video/mp4",
  kind: "video",
  mode: "media",
  status: "pending",
  attempts: 0,
  bytesReceived: 0,
};

describe("cookie-mode download URLs", () => {
  it("uses drive.usercontent.google.com with confirm=t and no Authorization header", () => {
    const r = buildCookieDownloadRequest(item, {});
    expect(r.url).toBe("https://drive.usercontent.google.com/download?id=abc123def456&export=download&confirm=t");
    expect(r.headers).toBeUndefined();
    expect(r).toMatchObject({ filename: "Root/Sub/b.mp4", conflictAction: "uniquify", saveAs: false });
  });

  it("adds resourcekey and authuser for older shares and second accounts", () => {
    expect(cookieDownloadUrl({ ...item, resourceKey: "0-RK" }, "2")).toBe(
      "https://drive.usercontent.google.com/download?id=abc123def456&export=download&confirm=t&resourcekey=0-RK&authuser=2",
    );
  });

  it("exports Google Docs, Sheets, Slides and Drawings through docs.google.com", () => {
    const doc = { ...item, mode: "export" as const, mimeType: "application/vnd.google-apps.document" };
    expect(cookieDownloadUrl({ ...doc, exportMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })).toBe(
      "https://docs.google.com/document/d/abc123def456/export?format=docx",
    );
    expect(cookieDownloadUrl({ ...doc, exportMime: "application/pdf" }, "1")).toBe("https://docs.google.com/document/d/abc123def456/export?format=pdf&authuser=1");
    expect(
      cookieDownloadUrl({ ...doc, mimeType: "application/vnd.google-apps.spreadsheet", exportMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    ).toBe("https://docs.google.com/spreadsheets/d/abc123def456/export?format=xlsx");
    expect(
      cookieDownloadUrl({ ...doc, mimeType: "application/vnd.google-apps.presentation", exportMime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" }),
    ).toBe("https://docs.google.com/presentation/d/abc123def456/export?format=pptx");
    expect(cookieDownloadUrl({ ...doc, mimeType: "application/vnd.google-apps.drawing", exportMime: "application/pdf" })).toBe(
      "https://docs.google.com/drawings/d/abc123def456/export?format=pdf",
    );
  });

  it("uses the confirmed link saved from a virus-scan page when there is one", () => {
    expect(cookieDownloadUrl({ ...item, downloadUrl: "https://drive.usercontent.google.com/download?id=abc123def456&uuid=u1" })).toContain("uuid=u1");
  });
});

describe("classifyDownloadResponse", () => {
  const ok = { status: 206, url: "https://drive.usercontent.google.com/download?id=x", contentType: "application/octet-stream", body: "" };

  it("accepts a real file and reads the total size from Content-Range", () => {
    expect(classifyDownloadResponse({ ...ok, contentRange: "bytes 0-0/498881336" })).toEqual({ kind: "ok", size: 498881336 });
  });

  it("turns the real virus-scan page into a 'Download anyway' link", () => {
    const r = classifyDownloadResponse({ ...ok, status: 200, contentType: "text/html; charset=utf-8", body: VIRUS });
    expect(r.kind).toBe("virus-scan");
    const url = new URL((r as { url: string }).url);
    expect(url.origin + url.pathname).toBe("https://drive.usercontent.google.com/download");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      id: "1l_5RK28JRL19wpT22B-DY9We3TVXnnQQ",
      export: "download",
      confirm: "t",
      uuid: "59da3888-38bd-4fca-9535-9e2526028993",
    });
  });

  it("recognises the real 404 page", () => {
    expect(classifyDownloadResponse({ ...ok, status: 404, contentType: "text/html", body: NOT_FOUND }).kind).toBe("not-found");
  });

  it("recognises the sign-in page, the quota page and access errors", () => {
    expect(classifyDownloadResponse({ ...ok, status: 200, url: "https://accounts.google.com/ServiceLogin?x", contentType: "text/html", body: "" }).kind).toBe("sign-in");
    const quota = "<html><head><title>Google Drive - Quota exceeded</title></head><body>Too many users have viewed or downloaded this file recently.</body></html>";
    expect(classifyDownloadResponse({ ...ok, status: 200, contentType: "text/html", body: quota }).kind).toBe("quota");
    expect(classifyDownloadResponse({ ...ok, status: 403, contentType: "text/html", body: "<title>Forbidden</title>" }).kind).toBe("no-access");
    expect(classifyDownloadResponse({ ...ok, status: 429, contentType: "text/html", body: "" }).kind).toBe("rate-limit");
    expect(classifyDownloadResponse({ ...ok, status: 503, contentType: "text/html", body: "" }).kind).toBe("server");
  });

  it("calls any other web page a web page, with its title", () => {
    expect(classifyDownloadResponse({ ...ok, status: 200, contentType: "text/html", body: "<title>Something new</title>" })).toEqual({ kind: "web-page", title: "Something new" });
  });

  it("accepts an HTML file when HTML is what we asked for", () => {
    expect(classifyDownloadResponse({ ...ok, status: 200, contentType: "text/html", body: "<title>my page</title>" }, { expectHtml: true }).kind).toBe("ok");
  });
});

describe("probeCookieDownload", () => {
  it("asks for one byte with the user's cookies and reports the size", async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => {
      const res = new Response("x", { status: 206, headers: { "content-type": "application/octet-stream", "content-range": "bytes 0-0/12345" } });
      Object.defineProperty(res, "url", { value: "https://drive.usercontent.google.com/download?id=x" });
      return res;
    });
    const r = await probeCookieDownload({ fetch: f as unknown as typeof fetch, sleep: async () => {} }, "https://drive.usercontent.google.com/download?id=x");
    expect(r).toEqual({ kind: "ok", size: 12345 });
    const init = f.mock.calls[0]![1]!;
    expect(init.credentials).toBe("include");
    expect((init.headers as Record<string, string>).Range).toBe("bytes=0-0");
  });

  it("reports sign-in when the redirect to Google sign-in is blocked", async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.redirect === "manual") return { type: "opaqueredirect", status: 0, ok: false, url: "" } as unknown as Response;
      throw new TypeError("Failed to fetch");
    });
    const r = await probeCookieDownload({ fetch: f as unknown as typeof fetch, sleep: async () => {} }, "https://drive.usercontent.google.com/download?id=x");
    expect(r.kind).toBe("sign-in");
  });
});
