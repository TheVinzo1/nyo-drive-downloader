import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { CookieDriveReader, CookieSignInError, DrivePageError, folderViewUrl, isCapLikeCount, listingPageUrls, parseEmbeddedFolderView } from "../src/lib/cookie-drive";
import { DriveApiError } from "../src/lib/drive-client";
import { FOLDER_MIME } from "../src/lib/types";

// Captured from https://drive.google.com/embeddedfolderview (public gdown test folders, Dec 2026).
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const GDOWN = fixture("embeddedfolderview-gdown.html");
const SLIDES = fixture("embeddedfolderview-slides.html");
const FILE_ID = fixture("embeddedfolderview-file-id.html");
/** Shape of what real Drive sent for embeddedfolderview?id=…&authuser=3 (Dec 2026): HTTP 200, ~630 bytes, no list. */
const REDIRECTING =
  '<html><head><title>Redirecting...</title><meta http-equiv="refresh" content="0; url=https://drive.google.com/u/3/embeddedfolderview?id=x"></head><body><script>location.replace("https://drive.google.com/u/3/embeddedfolderview?id=x")</script></body></html>';

/** Build a page in the same shape as the real one, for cases the fixtures do not cover. */
function page(title: string, entries: { id: string; href: string; icon?: string; name: string }[]): string {
  const rows = entries
    .map(
      (e) =>
        `<div class="flip-entry" id="entry-${e.id}" tabindex="0" role="link"><div class="flip-entry-info"><a href="${e.href}" target="_blank">` +
        `<div class="flip-entry-list-icon">${e.icon ? `<img src="https://drive-thirdparty.googleusercontent.com/16/type/${e.icon}" alt=""/>` : '<div aria-label="Folder" class="drive-sprite-folder-list-shared-icon"></div>'}</div>` +
        `<div class="flip-entry-title">${e.name}</div></a></div><div class="flip-entry-last-modified"><div>6/25/22</div></div></div>`,
    )
    .join("");
  return `<!DOCTYPE html><html><head><title>${title}</title></head><body class="flip-embedded"><div id="flip-contents"><div class="flip-entries">${rows}</div></div></body></html>`;
}

describe("parseEmbeddedFolderView (real Drive HTML)", () => {
  it("reads the folder name, sub folders, files and Google Docs", () => {
    const view = parseEmbeddedFolderView(GDOWN);
    expect(view.title).toBe("gdown");
    expect(view.entries).toHaveLength(16);
    expect(view.entries.filter((e) => e.mimeType === FOLDER_MIME).map((e) => e.name)).toEqual([
      "deep_folder",
      "files_1",
      "files_100",
      "files_2",
      "files_3",
      "files_51",
      "files_75",
      "files_88",
      "folder_with_pptx",
    ]);
    expect(view.entries.find((e) => e.name === "files_100")).toEqual({ id: "1gd3xLkmjT8IckN6WtMbyFZvLR4exRIkn", name: "files_100", mimeType: FOLDER_MIME });
    expect(view.entries.find((e) => e.name === "spam.txt")).toEqual({ id: "1cKSdgtWrPgvEsBGmjWALOH33taGyVXKb", name: "spam.txt", mimeType: "text/plain" });
    expect(view.entries.find((e) => e.name === "gdown.docx")).toMatchObject({ id: "1TFYNzuZJTgNGzGmjraZ58ZVOh9_YoKeBnU-opWgXQL4", mimeType: "application/vnd.google-apps.document" });
    expect(view.entries.find((e) => e.name === "gdown.xlsx")!.mimeType).toBe("application/vnd.google-apps.spreadsheet");
    expect(view.entries.find((e) => e.name === "gdown.pptx")!.mimeType).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
  });

  it("never reports a size (the page has none)", () => {
    expect(parseEmbeddedFolderView(GDOWN).entries.every((e) => e.size === undefined)).toBe(true);
  });

  it("reads Google Slides links", () => {
    const view = parseEmbeddedFolderView(SLIDES);
    expect(view.entries).toEqual([{ id: "1DvsG277pWa4WMssXjD9qYYAdF51y7hVidZ6eklfq480", name: "gdown", mimeType: "application/vnd.google-apps.presentation" }]);
  });

  it("returns no entries for an empty listing (also what Drive sends for a file ID)", () => {
    const view = parseEmbeddedFolderView(FILE_ID);
    expect(view.title).toBe("spam.txt");
    expect(view.entries).toEqual([]);
  });

  it("decodes HTML entities in names and keeps resource keys from links", () => {
    const html = page("Tom &amp; Jerry&#39;s", [
      { id: "f1", href: "https://drive.google.com/file/d/f1abcdefghij/view?usp=drive_web&amp;resourcekey=0-AbC", icon: "video/mp4", name: "a &lt;b&gt; &quot;c&quot; &#x263A;.mp4" },
      { id: "d1", href: "https://drive.google.com/drive/folders/d1abcdefghij?resourcekey=0-Dir", name: "Sub" },
    ]);
    const view = parseEmbeddedFolderView(html);
    expect(view.title).toBe("Tom & Jerry's");
    expect(view.entries[0]).toEqual({ id: "f1abcdefghij", name: 'a <b> "c" \u263A.mp4', mimeType: "video/mp4", resourceKey: "0-AbC" });
    expect(view.entries[1]).toEqual({ id: "d1abcdefghij", name: "Sub", mimeType: FOLDER_MIME, resourceKey: "0-Dir" });
  });

  it("follows a shortcut to its target when the link points somewhere else", () => {
    const html = page("R", [{ id: "shortcut1", href: "https://drive.google.com/drive/folders/targetFolder01", name: "link to folder" }]);
    expect(parseEmbeddedFolderView(html).entries[0]).toMatchObject({ id: "targetFolder01", mimeType: FOLDER_MIME });
  });

  it("falls back to a generic type when the icon is missing", () => {
    const html = page("R", [{ id: "f1", href: "https://drive.google.com/file/d/f1abcdefghij/view", name: "x.bin" }]).replace(/<div aria-label="Folder"[^>]*><\/div>/, "");
    expect(parseEmbeddedFolderView(html).entries[0]!.mimeType).toBe("application/octet-stream");
  });

  it("throws a clear error when the page structure is unknown", () => {
    expect(() => parseEmbeddedFolderView("<html><head><title>x</title></head><body>new design</body></html>")).toThrow(DrivePageError);
    expect(() => parseEmbeddedFolderView("<html><head><title>x</title></head><body>new design</body></html>")).toThrow(/without a file list.*may not be able to open this folder/);
    expect(() => parseEmbeddedFolderView("<html><body>no title</body></html>")).toThrow(/switch to API mode/i);
  });

  it("accepts extra classes on the list, entry and title elements", () => {
    const html = page("R", [{ id: "f1", href: "https://drive.google.com/file/d/f1abcdefghij/view", icon: "text/plain", name: "a.txt" }])
      .replace('class="flip-entries"', 'class="flip-entries flip-entries-list"')
      .replace('<div class="flip-entry" id', '<div class="flip-entry flip-entry-selected" id')
      .replace('class="flip-entry-title"', 'class="flip-entry-title notranslate"');
    expect(parseEmbeddedFolderView(html).entries).toEqual([{ id: "f1abcdefghij", name: "a.txt", mimeType: "text/plain" }]);
  });

  it("does not mistake other flip-entry-* elements for entries", () => {
    const html = page("R", [{ id: "f1", href: "https://drive.google.com/file/d/f1abcdefghij/view", icon: "text/plain", name: "a.txt" }]);
    expect(parseEmbeddedFolderView(html).entries).toHaveLength(1);
  });

  it("refuses to return a partial list when an entry cannot be read", () => {
    const broken = GDOWN.replace('<div class="flip-entry-title">spam2.txt</div>', "");
    expect(() => parseEmbeddedFolderView(broken)).toThrow(/1 of 16/);
  });
});

function htmlResponse(body: string, status = 200, url = "https://drive.google.com/embeddedfolderview"): Response {
  const res = new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });
  Object.defineProperty(res, "url", { value: url });
  return res;
}

describe("CookieDriveReader", () => {
  it("uses the signed-in session (credentials: include), never an Authorization header", async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => htmlResponse(GDOWN));
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch });
    await r.getFile({ id: "15uNXeRBIhVvZJIhL4yTw4IsStMhUaaxl" });
    const init = f.mock.calls[0]![1]!;
    expect(init.credentials).toBe("include");
    expect(JSON.stringify(init.headers ?? {})).not.toMatch(/authorization/i);
  });

  it("returns the root as a folder named after the page title and lists it without a second request", async () => {
    const f = vi.fn(async () => htmlResponse(GDOWN));
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch });
    const root = await r.getFile({ id: "rootId12345" });
    expect(root).toEqual({ id: "rootId12345", name: "gdown", mimeType: FOLDER_MIME });
    const pages = [];
    for await (const p of r.listChildren({ id: "rootId12345" })) pages.push(p);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toHaveLength(16);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("puts authuser and resourcekey into the folder URL", () => {
    expect(folderViewUrl({ id: "abc", resourceKey: "0-k" }, "1")).toBe("https://drive.google.com/embeddedfolderview?id=abc&resourcekey=0-k&authuser=1");
    expect(folderViewUrl({ id: "abc" })).toBe("https://drive.google.com/embeddedfolderview?id=abc");
  });

  it("for numbered accounts, tries the /u/N/ path prefix first, then authuser=", () => {
    expect(listingPageUrls({ id: "abc", resourceKey: "0-k" }, "2")).toEqual([
      "https://drive.google.com/u/2/embeddedfolderview?id=abc&resourcekey=0-k",
      "https://drive.google.com/embeddedfolderview?id=abc&resourcekey=0-k&authuser=2",
    ]);
    expect(listingPageUrls({ id: "abc" })).toEqual(["https://drive.google.com/embeddedfolderview?id=abc"]);
    expect(listingPageUrls({ id: "abc" }, "me@example.com")).toEqual(["https://drive.google.com/embeddedfolderview?id=abc&authuser=me%40example.com"]);
  });

  it("lists a numbered account's folder with one /u/N/ request (real Drive answers authuser= with a redirect page)", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return String(u).includes("/u/2/") ? htmlResponse(GDOWN, 200, String(u)) : htmlResponse(REDIRECTING, 200, String(u));
    });
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch, authUser: "2" });
    expect((await r.getFile({ id: "rootId12345" })).name).toBe("gdown");
    expect(urls).toEqual(["https://drive.google.com/u/2/embeddedfolderview?id=rootId12345"]);
  });

  it("falls back to authuser= when the /u/N/ address answers 404, and keeps the 404 when both fail", async () => {
    const ok = vi.fn(async (u: RequestInfo | URL) => (String(u).includes("/u/2/") ? htmlResponse("<html>404</html>", 404, String(u)) : htmlResponse(GDOWN, 200, String(u))));
    expect((await new CookieDriveReader({ fetch: ok as unknown as typeof fetch, authUser: "2" }).getFile({ id: "rootId12345" })).name).toBe("gdown");
    const bad = vi.fn(async (u: RequestInfo | URL) => htmlResponse("<html>404</html>", 404, String(u)));
    await expect(new CookieDriveReader({ fetch: bad as unknown as typeof fetch, authUser: "2" }).getFile({ id: "rootId12345" })).rejects.toMatchObject({ status: 404 });
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it("falls back to authuser= when the /u/N/ address has no file list", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: RequestInfo | URL) => {
      urls.push(String(u));
      return String(u).includes("/u/2/") ? htmlResponse("<html><head><title>Google Drive - You need access</title></head><body></body></html>", 200, String(u)) : htmlResponse(GDOWN, 200, String(u));
    });
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch, authUser: "2" });
    expect((await r.getFile({ id: "rootId12345" })).name).toBe("gdown");
    expect(urls).toEqual(["https://drive.google.com/u/2/embeddedfolderview?id=rootId12345", "https://drive.google.com/embeddedfolderview?id=rootId12345&authuser=2"]);
  });

  it("when neither address has a list, describes the page without names and says both were tried", async () => {
    const f = vi.fn(async (u: RequestInfo | URL) =>
      String(u).includes("/u/2/") ? htmlResponse("<html><head><title>My Private Folder</title></head><body></body></html>", 200, String(u)) : htmlResponse("<html>404</html>", 404, String(u)),
    );
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch, authUser: "2" });
    const err = (await r.getFile({ id: "rootId12345" }).then(() => null, (e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(DrivePageError);
    expect(err.message).toMatch(/HTTP 200.*title hidden.*no flip-entries/);
    expect(err.message).toMatch(/also tried authuser=2: HTTP 404/);
    expect(err.message).not.toMatch(/My Private Folder|rootId12345/);
  });

  it("makes one request when the link names no numbered account", async () => {
    const f = vi.fn(async () => htmlResponse("<html><head><title>x</title></head><body></body></html>"));
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch });
    await expect(r.getFile({ id: "rootId12345" })).rejects.toBeInstanceOf(DrivePageError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("maps 404 to a DriveApiError the scanner already understands", async () => {
    const f = vi.fn(async () => htmlResponse("<html>404</html>", 404));
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch });
    await expect(r.getFile({ id: "missing123" })).rejects.toMatchObject({ name: "DriveApiError", status: 404 });
    await expect(r.getFile({ id: "missing123" })).rejects.toBeInstanceOf(DriveApiError);
  });

  it("reports a sign-in problem when Drive sends us to the Google sign-in page", async () => {
    const f = vi.fn(async () => htmlResponse("<html>sign in</html>", 200, "https://accounts.google.com/ServiceLogin?continue=x"));
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch });
    await expect(r.getFile({ id: "private123" })).rejects.toBeInstanceOf(CookieSignInError);
  });

  it("treats a blocked cross-site redirect as a sign-in redirect", async () => {
    const opaque = { type: "opaqueredirect", status: 0, ok: false, url: "" } as unknown as Response;
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.redirect === "manual") return opaque;
      throw new TypeError("Failed to fetch");
    });
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch, sleep: async () => {} });
    await expect(r.getFile({ id: "private123" })).rejects.toBeInstanceOf(CookieSignInError);
  });

  it("retries 429 and 5xx with backoff, then succeeds", async () => {
    const responses = [htmlResponse("", 429), htmlResponse("", 503), htmlResponse(GDOWN)];
    const sleeps: number[] = [];
    const f = vi.fn(async () => responses.shift()!);
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch, sleep: async (ms) => void sleeps.push(ms) });
    await expect(r.getFile({ id: "x1234567890" })).resolves.toMatchObject({ name: "gdown" });
    expect(sleeps).toHaveLength(2);
  });

  it("retries plain network errors, then gives up", async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      if (init?.redirect === "manual") throw new TypeError("Failed to fetch");
      throw new TypeError("Failed to fetch");
    });
    const r = new CookieDriveReader({ fetch: f as unknown as typeof fetch, sleep: async () => {}, maxRetries: 2 });
    await expect(r.getFile({ id: "x1234567890" })).rejects.toThrow(/network/i);
  });
});

describe("folders that may have been cut off", () => {
  it("treats 50, 100 and round hundreds as cap-like counts", () => {
    expect([49, 50, 99, 100, 101, 200, 250, 1000].filter(isCapLikeCount)).toEqual([50, 100, 200, 1000]);
  });

  it("remembers folders whose listing has a cap-like number of entries", async () => {
    const files = Array.from({ length: 100 }, (_, i) => ({ id: `file${String(i).padStart(8, "0")}`, href: `https://drive.google.com/file/d/file${String(i).padStart(8, "0")}/view`, icon: "text/plain", name: `f${i}.txt` }));
    const pages: Record<string, string> = {
      rootFolder01: page("Root", [
        { id: "subFolder01", href: "https://drive.google.com/drive/folders/subFolder01", name: "Big" },
        { id: "fileAAAAAA01", href: "https://drive.google.com/file/d/fileAAAAAA01/view", icon: "text/plain", name: "a.txt" },
      ]),
      subFolder01: page("Big", files),
    };
    const f = vi.fn(async (u: RequestInfo | URL) => htmlResponse(pages[new URL(String(u)).searchParams.get("id")!]!));
    const reader = new CookieDriveReader({ fetch: f as unknown as typeof fetch, sleep: async () => {} });
    await reader.getFile({ id: "rootFolder01" });
    for await (const _ of reader.listChildren({ id: "rootFolder01" }));
    for await (const _ of reader.listChildren({ id: "subFolder01" }));
    expect(reader.capLikeFolders).toEqual([{ id: "subFolder01", name: "Big", count: 100 }]);
  });
});
