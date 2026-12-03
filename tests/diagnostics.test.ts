import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { formatReport, runDiagnostics, type DiagnosticsDeps } from "../src/lib/diagnostics";

const LINK = "https://drive.google.com/drive/u/1/folders/rootFolder01";

const listing = (title: string, rows: string) => `<html><head><title>${title}</title></head><body><div class="flip-entries">${rows}</div></body></html>`;
const fileRow = (id: string, name: string, mime = "video/mp4") =>
  `<div class="flip-entry" id="entry-${id}"><a href="https://drive.google.com/file/d/${id}/view"><div class="flip-entry-list-icon"><img src="https://drive-thirdparty.googleusercontent.com/16/type/${mime}"/></div><div class="flip-entry-title">${name}</div></a></div>`;
const docRow = (id: string) =>
  `<div class="flip-entry" id="entry-${id}"><a href="https://docs.google.com/document/d/${id}/edit"><div class="flip-entry-title">Notes</div></a></div>`;

function res(body: string, init: { status?: number; url: string; headers?: Record<string, string> }): Response {
  const r = new Response(body, { status: init.status ?? 200, headers: init.headers ?? { "content-type": "text/html" } });
  Object.defineProperty(r, "url", { value: init.url });
  return r;
}

function deps(over: Partial<DiagnosticsDeps> & { routes?: (url: URL) => Response } = {}): DiagnosticsDeps {
  const routes =
    over.routes ??
    ((url: URL) => {
      if (url.pathname.startsWith("/drive/")) return res("<html>drive</html>", { url: url.toString() });
      if (/^(\/u\/\d+)?\/embeddedfolderview$/.test(url.pathname)) return res(listing("Trip", fileRow("fileA000001", "a.mp4") + docRow("docB0000001")), { url: url.toString() });
      if (url.hostname === "drive.usercontent.google.com")
        return res("x", { status: 206, url: url.toString(), headers: { "content-type": "video/mp4", "content-range": "bytes 0-0/5000" } });
      if (url.hostname === "docs.google.com") return res("x", { url: url.toString(), headers: { "content-type": "application/pdf" } });
      return res("", { status: 404, url: url.toString() });
    });
  return {
    fetch: vi.fn(async (input: RequestInfo | URL) => routes(new URL(String(input)))) as unknown as typeof fetch,
    sleep: async () => {},
    hasHostAccess: async () => true,
    ...over,
  };
}

describe("runDiagnostics", () => {
  it("passes every step when the session works, and says so", async () => {
    const r = await runDiagnostics(deps(), { link: LINK });
    expect(r.steps.map((s) => [s.id, s.status])).toEqual([
      ["link", "pass"],
      ["access", "pass"],
      ["signin", "pass"],
      ["list", "pass"],
      ["download", "pass"],
      ["export", "pass"],
    ]);
    expect(r.ok).toBe(true);
    expect(r.steps.find((s) => s.id === "link")!.detail).toMatch(/account \/u\/1\//);
    expect(r.steps.find((s) => s.id === "list")!.detail).toMatch(/2 entries/);
    expect(r.steps.find((s) => s.id === "download")!.detail).toMatch(/4.9 KB/);
  });

  it("stops at the first failing step and suggests API mode", async () => {
    const r = await runDiagnostics(
      deps({
        routes: (url) =>
          url.pathname.startsWith("/drive/")
            ? res("login", { url: "https://accounts.google.com/ServiceLogin?x" })
            : res("", { status: 500, url: url.toString() }),
      }),
      { link: LINK },
    );
    expect(r.ok).toBe(false);
    expect(r.failedStep).toBe("signin");
    expect(r.steps.map((s) => s.status)).toEqual(["pass", "pass", "fail", "skip", "skip", "skip"]);
    expect(r.advice).toMatch(/sign in/i);
    expect(r.advice).toMatch(/API mode/);
  });

  it("follows the virus-scan page like the queue does, and passes with a note", async () => {
    const warning = readFileSync(new URL("./fixtures/download-virus-scan-warning.html", import.meta.url), "utf8");
    const r = await runDiagnostics(
      deps({
        routes: (url) => {
          if (url.pathname.startsWith("/drive/")) return res("<html>drive</html>", { url: url.toString() });
          if (/^(\/u\/\d+)?\/embeddedfolderview$/.test(url.pathname)) return res(listing("Trip", fileRow("fileA000001", "big.mp4")), { url: url.toString() });
          if (url.hostname === "drive.usercontent.google.com" && url.searchParams.get("uuid"))
            return res("x", { status: 206, url: url.toString(), headers: { "content-type": "video/mp4", "content-range": "bytes 0-0/7000000000" } });
          if (url.hostname === "drive.usercontent.google.com") return res(warning, { url: url.toString() });
          return res("", { status: 404, url: url.toString() });
        },
      }),
      { link: LINK },
    );
    expect(r.ok).toBe(true);
    expect(r.steps.find((s) => s.id === "download")).toMatchObject({ status: "pass" });
    expect(r.steps.find((s) => s.id === "download")!.detail).toMatch(/virus.*Download anyway.*6\.5 GB/i);
  });

  it("names missing site access", async () => {
    const r = await runDiagnostics(deps({ hasHostAccess: async (o) => !o.includes("usercontent") }), { link: LINK });
    expect(r.failedStep).toBe("access");
    expect(r.steps[1]!.detail).toMatch(/drive\.usercontent\.google\.com/);
  });

  it("reports a changed Drive page at the listing step", async () => {
    const r = await runDiagnostics(
      deps({
        routes: (url) =>
          /^(\/u\/\d+)?\/embeddedfolderview$/.test(url.pathname) ? res("<html><head><title>x</title></head><body>new</body></html>", { url: url.toString() }) : res("ok", { url: url.toString() }),
      }),
      { link: LINK },
    );
    expect(r.failedStep).toBe("list");
    expect(r.steps[3]!.detail).toMatch(/without a file list/);
    // LINK uses /u/1/, so the authuser= form was tried after the /u/1/ address.
    expect(r.steps[3]!.detail).toMatch(/also tried authuser=1/);
    expect(r.advice).toMatch(/same account/);
    expect(r.advice).toMatch(/Save listing page/);
  });

  it("explains what Drive sent instead of the file", async () => {
    const r = await runDiagnostics(
      deps({
        routes: (url) => {
          if (/^(\/u\/\d+)?\/embeddedfolderview$/.test(url.pathname)) return res(listing("Trip", fileRow("fileA000001", "a.mp4")), { url: url.toString() });
          if (url.hostname === "drive.usercontent.google.com") return res("<title>Google Drive - Quota exceeded</title>Too many users have viewed or downloaded this file recently", { url: url.toString() });
          return res("ok", { url: url.toString() });
        },
      }),
      { link: LINK },
    );
    expect(r.failedStep).toBe("download");
    expect(r.steps[4]!.detail).toMatch(/quota/i);
    expect(r.steps[5]!.status).toBe("skip");
  });

  it("can also try a real Chrome download and reports it as its own step", async () => {
    const tryDownload = vi.fn(async () => ({ ok: true, detail: "Chrome received data (text/plain), test download removed" }));
    const r = await runDiagnostics(deps({ tryDownload }), { link: LINK, realDownload: true });
    expect(tryDownload).toHaveBeenCalledWith(expect.stringContaining("drive.usercontent.google.com/download?id=fileA000001"), expect.any(String));
    expect(r.steps.at(-1)).toMatchObject({ id: "chrome", status: "pass" });
  });

  it("rejects a bad link at step one", async () => {
    const r = await runDiagnostics(deps(), { link: "hello" });
    expect(r.failedStep).toBe("link");
  });

  it("writes a plain-text report without file names", async () => {
    const r = await runDiagnostics(deps(), { link: LINK });
    const text = formatReport(r, { version: "0.2.0", userAgent: "UA" });
    expect(text).toMatch(/Nyo Drive Assistant 0\.2\.0 diagnostics/);
    expect(text).toMatch(/PASS {2}Signed in to Drive/);
    expect(text).not.toContain("a.mp4");
    expect(text).not.toContain("Trip");
  });
});
