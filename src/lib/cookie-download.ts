/**
 * Cookie-mode downloads: plain Drive download links that Chrome fetches with the user's own cookies.
 * Google answers some of them with a web page instead of the file (virus-scan warning, sign-in,
 * quota). Chrome would save that page under the file's name, so the queue checks finished downloads
 * and asks `probeCookieDownload` what the page was.
 */
import { decodeEntities, fetchWithSession, isSignInUrl, CookieSignInError, type CookieReaderDeps } from "./cookie-drive";
import type { QueueItem } from "./types";

export const USERCONTENT_ORIGIN = "https://drive.usercontent.google.com";
const DOCS_ORIGIN = "https://docs.google.com";

const DOCS_PATH: Record<string, string> = {
  "application/vnd.google-apps.document": "document",
  "application/vnd.google-apps.spreadsheet": "spreadsheets",
  "application/vnd.google-apps.presentation": "presentation",
  "application/vnd.google-apps.drawing": "drawings",
};

const EXPORT_FORMAT: Record<string, string> = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/pdf": "pdf",
};

type UrlItem = Pick<QueueItem, "id" | "mode" | "mimeType" | "exportMime" | "resourceKey" | "downloadUrl">;

export function cookieDownloadUrl(item: UrlItem, authUser?: string): string {
  if (item.downloadUrl) return item.downloadUrl;
  if (item.mode === "export" && item.exportMime) {
    const kind = DOCS_PATH[item.mimeType] ?? "document";
    const params = new URLSearchParams({ format: EXPORT_FORMAT[item.exportMime] ?? "pdf" });
    if (item.resourceKey) params.set("resourcekey", item.resourceKey);
    if (authUser) params.set("authuser", authUser);
    return `${DOCS_ORIGIN}/${kind}/d/${encodeURIComponent(item.id)}/export?${params}`;
  }
  const params = new URLSearchParams({ id: item.id, export: "download", confirm: "t" });
  if (item.resourceKey) params.set("resourcekey", item.resourceKey);
  if (authUser) params.set("authuser", authUser);
  return `${USERCONTENT_ORIGIN}/download?${params}`;
}

export type DownloadCheck =
  | { kind: "ok"; size?: number }
  | { kind: "virus-scan"; url: string }
  | { kind: "sign-in" }
  | { kind: "quota" }
  | { kind: "no-access" }
  | { kind: "not-found" }
  | { kind: "rate-limit" }
  | { kind: "server" }
  | { kind: "web-page"; title: string };

export interface ResponseInfo {
  status: number;
  url: string;
  contentType: string;
  contentRange?: string | null;
  contentLength?: string | null;
  /** Start of the body; only read for HTML responses. */
  body: string;
}

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m?.[1] === undefined ? undefined : decodeEntities(m[1]);
}

/** The "Download anyway" form: its action plus every hidden input, as one GET link. */
function virusScanLink(html: string): string | null {
  const form = html.match(/<form[^>]*id="download-form"[^>]*>([\s\S]*?)<\/form>/i) ?? html.match(/<form[^>]*action="[^"]*\/download"[^>]*>([\s\S]*?)<\/form>/i);
  if (!form) return null;
  const action = attr(form[0].slice(0, form[0].indexOf(">") + 1), "action");
  if (!action) return null;
  let url: URL;
  try {
    url = new URL(action, USERCONTENT_ORIGIN);
  } catch {
    return null;
  }
  for (const input of form[1]!.match(/<input[^>]*>/gi) ?? []) {
    if (attr(input, "type") !== "hidden") continue;
    const name = attr(input, "name");
    const value = attr(input, "value");
    if (name && value !== undefined) url.searchParams.set(name, value);
  }
  return url.searchParams.has("id") ? url.toString() : null;
}

function totalFromRange(range: string | null | undefined): number | undefined {
  const m = range?.match(/\/(\d+)\s*$/);
  return m ? Number(m[1]) : undefined;
}

export function classifyDownloadResponse(r: ResponseInfo, opts: { expectHtml?: boolean } = {}): DownloadCheck {
  if (isSignInUrl(r.url)) return { kind: "sign-in" };
  if (r.status === 404) return { kind: "not-found" };
  if (r.status === 401) return { kind: "sign-in" };
  if (r.status === 403) return /quota exceeded|too many users/i.test(r.body) ? { kind: "quota" } : { kind: "no-access" };
  if (r.status === 429) return { kind: "rate-limit" };
  if (r.status >= 500) return { kind: "server" };

  const html = /text\/html/i.test(r.contentType);
  if (r.status >= 200 && r.status < 300 && (!html || opts.expectHtml)) {
    const size = totalFromRange(r.contentRange) ?? (r.status === 200 && r.contentLength ? Number(r.contentLength) : undefined);
    return size !== undefined && Number.isFinite(size) ? { kind: "ok", size } : { kind: "ok" };
  }
  if (/quota exceeded|too many users have viewed or downloaded/i.test(r.body)) return { kind: "quota" };
  const link = virusScanLink(r.body);
  if (link) return { kind: "virus-scan", url: link };
  if (/you need access|request access|you need permission/i.test(r.body)) return { kind: "no-access" };
  const title = r.body.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
  return { kind: "web-page", title: title ? decodeEntities(title).trim() : `HTTP ${r.status}` };
}

const MAX_HTML = 256 * 1024;

/** Ask for the first byte of a download link, the way Chrome will, and say what Google returns. */
export async function probeCookieDownload(
  deps: Pick<CookieReaderDeps, "fetch" | "sleep" | "maxRetries">,
  url: string,
  opts: { expectHtml?: boolean } = {},
): Promise<DownloadCheck> {
  let res: Response;
  try {
    res = await fetchWithSession({ maxRetries: 2, ...deps }, url, { headers: { Range: "bytes=0-0" } });
  } catch (e) {
    if (e instanceof CookieSignInError) return { kind: "sign-in" };
    throw e;
  }
  const contentType = res.headers?.get("content-type") ?? "";
  let body = "";
  if (/text\/html/i.test(contentType) || !res.ok) {
    body = (await res.text().catch(() => "")).slice(0, MAX_HTML);
  } else {
    void res.body?.cancel().catch(() => {});
  }
  return classifyDownloadResponse(
    {
      status: res.status,
      url: res.url,
      contentType,
      contentRange: res.headers?.get("content-range"),
      contentLength: res.headers?.get("content-length"),
      body,
    },
    opts,
  );
}

/** Words for the side panel and report. */
export function describeCheck(c: DownloadCheck): string {
  switch (c.kind) {
    case "ok":
      return "Drive sends the file";
    case "virus-scan":
      return "Drive showed its 'can't scan for viruses' page";
    case "sign-in":
      return "Google asked to sign in (not signed in, or this account cannot open the file)";
    case "quota":
      return "Drive quota hit, retry later";
    case "no-access":
      return "No access, or the owner turned off downloads for viewers";
    case "not-found":
      return "File not found on Drive";
    case "rate-limit":
      return "Drive rate limit";
    case "server":
      return "Google server error";
    case "web-page":
      return `Drive sent a web page instead of the file ("${c.title}")`;
  }
}
