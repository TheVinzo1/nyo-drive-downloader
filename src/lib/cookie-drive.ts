/**
 * Cookie mode: list folders through the Drive web page that a signed-in browser can already open
 * (https://drive.google.com/embeddedfolderview). No Google Cloud project, no OAuth token: Chrome sends
 * the user's own Drive cookies. Service workers have no DOMParser, so the HTML is read with regular
 * expressions and every assumption about its shape is checked; anything unexpected raises
 * DrivePageError instead of returning a partial list.
 */
import { backoffDelay, DriveApiError } from "./drive-client";
import type { SuspectFolder } from "./fallback";
import { describeListingPage, type ListingPage } from "./listing-page";
import type { DriveReader } from "./scanner";
import { FOLDER_MIME, GOOGLE_APPS_PREFIX, type DriveFile, type FolderRef } from "./types";

export const DRIVE_ORIGIN = "https://drive.google.com";

const SWITCH_HINT = "Drive changed its page, so cookie mode cannot read this folder. Switch to API mode in Settings.";

const NO_LIST =
  "Drive's folder page came back without a file list. The signed-in Google account may not be able to open this folder (check the /u/<n>/ in the link), or Drive changed the page. Run diagnostics, or switch to API mode in Settings.";

export class DrivePageError extends Error {
  constructor(
    readonly detail: string,
    readonly noList = false,
  ) {
    super(noList ? `${NO_LIST} (${detail})` : `${SWITCH_HINT} (${detail})`);
    this.name = "DrivePageError";
  }
}

export class CookieSignInError extends Error {
  constructor(message = "Google asked to sign in. Open drive.google.com in this Chrome profile and sign in with the account that can see this folder, then try again.") {
    super(message);
    this.name = "CookieSignInError";
  }
}

export interface FolderView {
  title: string;
  entries: DriveFile[];
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", "#39": "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

const ID = "[A-Za-z0-9_-]{10,}";
const FOLDER_LINK = new RegExp(`/folders/(${ID})`);
const FILE_LINK = new RegExp(`/file/d/(${ID})`);
const DOCS_LINK = new RegExp(`docs\\.google\\.com/(\\w+)/d/(${ID})`);
const DOCS_KIND: Record<string, string> = {
  document: "document",
  spreadsheets: "spreadsheet",
  presentation: "presentation",
  drawings: "drawing",
  forms: "form",
};

function linkParam(href: string, name: string): string | undefined {
  const m = href.match(new RegExp(`[?&]${name}=([^&#]+)`));
  return m?.[1] ? decodeURIComponent(m[1]) : undefined;
}

function iconMime(block: string): string | undefined {
  const m = block.match(/googleusercontent\.com\/\d+\/type\/([^"'?#\s]+)/);
  if (!m?.[1]) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

/** `class="… name …"`: the exact class name, with or without other classes next to it. */
const classAttr = (name: string) => new RegExp(`class="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"`);

function parseEntry(block: string): DriveFile | null {
  const hrefMatch = block.match(/<a\s[^>]*href="([^"]+)"/);
  const titleMatch = block.match(new RegExp(`${classAttr("flip-entry-title").source}[^>]*>([\\s\\S]*?)<\\/div>`));
  if (!hrefMatch?.[1] || !titleMatch) return null;
  const href = decodeEntities(hrefMatch[1]);
  const name = decodeEntities(titleMatch[1]!.replace(/<[^>]*>/g, "")).trim();
  if (!name) return null;
  const resourceKey = linkParam(href, "resourcekey");
  const withKey = (f: DriveFile): DriveFile => (resourceKey ? { ...f, resourceKey } : f);

  const folder = href.match(FOLDER_LINK);
  if (folder?.[1]) return withKey({ id: folder[1], name, mimeType: FOLDER_MIME });

  const docs = href.match(DOCS_LINK);
  if (docs?.[1] && docs[2]) {
    const fromIcon = iconMime(block);
    const kind = DOCS_KIND[docs[1]] ?? docs[1].replace(/s$/, "");
    const mimeType = fromIcon?.startsWith(GOOGLE_APPS_PREFIX) ? fromIcon : `${GOOGLE_APPS_PREFIX}${kind}`;
    return withKey({ id: docs[2], name, mimeType });
  }

  const file = href.match(FILE_LINK);
  if (file?.[1]) return withKey({ id: file[1], name, mimeType: iconMime(block) ?? "application/octet-stream" });
  return null;
}

/** Read one embeddedfolderview page. Throws DrivePageError rather than guess. */
export function parseEmbeddedFolderView(html: string): FolderView {
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  if (!titleMatch) throw new DrivePageError("no page title");
  if (!classAttr("flip-entries").test(html)) throw new DrivePageError("no flip-entries list on the page", true);

  const starts: number[] = [];
  const startRe = new RegExp(`<div\\b[^>]*${classAttr("flip-entry").source}`, "g");
  for (let m = startRe.exec(html); m; m = startRe.exec(html)) starts.push(m.index);

  const entries: DriveFile[] = [];
  let unreadable = 0;
  starts.forEach((start, i) => {
    const block = html.slice(start, starts[i + 1] ?? html.length);
    const entry = parseEntry(block);
    if (entry) entries.push(entry);
    else unreadable++;
  });
  if (unreadable > 0) throw new DrivePageError(`could not read ${unreadable} of ${starts.length} entries`);
  return { title: decodeEntities(titleMatch[1]!).trim(), entries };
}

/**
 * The folder page has no "next page" link. A listing with exactly 50, 100 or a round number of hundreds of
 * entries may have been cut off by Google, so the scan reports it instead of trusting it silently.
 */
export function isCapLikeCount(n: number): boolean {
  return n === 50 || (n >= 100 && n % 100 === 0);
}

export function folderViewUrl(ref: FolderRef, authUser?: string): string {
  const params = new URLSearchParams({ id: ref.id });
  if (ref.resourceKey) params.set("resourcekey", ref.resourceKey);
  if (authUser) params.set("authuser", authUser);
  return `${DRIVE_ORIGIN}/embeddedfolderview?${params}`;
}

/**
 * Addresses to try for one folder page, best first. For a numbered account the `/u/N/` path prefix comes
 * first: checked against the real Drive (Dec 2026), `/u/3/embeddedfolderview?id=…` returns the file list,
 * while `embeddedfolderview?id=…&authuser=3` returns a 200 "Redirecting..." page with no list. The
 * `authuser=` form stays as the second try, and is the only form for an e-mail address.
 */
export function listingPageUrls(ref: FolderRef, authUser?: string): string[] {
  const withParam = folderViewUrl(ref, authUser);
  if (!authUser || !/^\d+$/.test(authUser)) return [withParam];
  return [`${DRIVE_ORIGIN}/u/${authUser}/embeddedfolderview?${new URL(folderViewUrl(ref)).searchParams}`, withParam];
}

/** Fetch one folder page as it came, for parsing or for "Save listing page". */
export async function fetchListingPage(deps: Pick<CookieReaderDeps, "fetch" | "sleep" | "maxRetries">, url: string): Promise<ListingPage> {
  const res = await fetchWithSession(deps, url);
  return { requestUrl: url, status: res.status, finalUrl: res.url || url, contentType: res.headers.get("content-type") ?? "", html: await res.text() };
}

/** True when a response ended up on Google's sign-in pages instead of Drive. */
export function isSignInUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === "accounts.google.com" || /\/ServiceLogin|\/signin\//i.test(u.pathname);
  } catch {
    return false;
  }
}

export interface CookieReaderDeps {
  fetch: typeof fetch;
  /** Google account index or e-mail from the folder link (`/u/1/` or `authuser=`). */
  authUser?: string;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

/**
 * Fetch a Drive page with the user's cookies. A redirect to accounts.google.com fails the CORS
 * check (the extension has no permission there), so a TypeError is re-checked with
 * `redirect: "manual"` to tell "sent to sign-in" apart from "no network".
 */
export async function fetchWithSession(
  deps: Pick<CookieReaderDeps, "fetch" | "sleep" | "maxRetries">,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxRetries = deps.maxRetries ?? 5;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await deps.fetch(url, { ...init, credentials: "include", redirect: "follow" });
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      const probe = await deps.fetch(url, { ...init, credentials: "include", redirect: "manual" }).catch(() => null);
      if (probe?.type === "opaqueredirect") throw new CookieSignInError();
      if (attempt < maxRetries) {
        await sleep(backoffDelay(attempt));
        continue;
      }
      throw new Error(`Network error while reading Drive (${e.message}). Check the connection and try again.`);
    }
    if (isSignInUrl(res.url)) throw new CookieSignInError();
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      await sleep(backoffDelay(attempt));
      continue;
    }
    return res;
  }
}

/** HTTP errors become DriveApiError (as the scanner expects), a 2xx page is parsed. */
function parseListingResponse(page: ListingPage): FolderView {
  if (page.status === 404) throw new DriveApiError(404, "notFound", "Folder not found, or the signed-in Google account cannot open it");
  if (page.status === 403) throw new DriveApiError(403, "forbidden", "The signed-in Google account cannot open this folder");
  if (page.status < 200 || page.status >= 300) throw new DriveApiError(page.status, "", `Drive answered HTTP ${page.status}`);
  return parseEmbeddedFolderView(page.html);
}

export class CookieDriveReader implements DriveReader {
  private cache = new Map<string, FolderView>();
  /** Folders whose listing had a cap-like number of entries (see isCapLikeCount). */
  readonly capLikeFolders: SuspectFolder[] = [];

  constructor(private deps: CookieReaderDeps) {}

  private async view(ref: FolderRef): Promise<FolderView> {
    const cached = this.cache.get(ref.id);
    if (cached) {
      this.cache.delete(ref.id);
      return cached;
    }
    const [first, ...others] = listingPageUrls(ref, this.deps.authUser);
    const page = await fetchListingPage(this.deps, first!);
    let firstError: Error;
    try {
      return parseListingResponse(page);
    } catch (e) {
      if (!(e instanceof DrivePageError || e instanceof DriveApiError)) throw e;
      if (!others.length) {
        if (e instanceof DrivePageError && e.noList) throw new DrivePageError(`${e.detail}; ${describeListingPage(page)}`, true);
        throw e;
      }
      firstError = e;
    }
    // A numbered account's /u/N/ address did not give a list: try the authuser= form before giving up.
    const notes = [describeListingPage(page)];
    for (const url of others) {
      const alt = await fetchListingPage(this.deps, url).catch((err: unknown) => err as Error);
      if (alt instanceof Error) {
        if (alt instanceof CookieSignInError) throw alt;
      } else {
        try {
          return parseListingResponse(alt);
        } catch {
          /* reported below */
        }
      }
      notes.push(`also tried authuser=${this.deps.authUser}: ${alt instanceof Error ? alt.message : describeListingPage(alt)}`);
    }
    if (firstError instanceof DrivePageError) throw new DrivePageError(`${firstError.detail}; ${notes.join("; ")}`, firstError.noList);
    throw firstError;
  }

  async getFile(ref: FolderRef): Promise<DriveFile> {
    const v = await this.view(ref);
    this.cache.set(ref.id, v);
    const f: DriveFile = { id: ref.id, name: v.title, mimeType: FOLDER_MIME };
    return ref.resourceKey ? { ...f, resourceKey: ref.resourceKey } : f;
  }

  async *listChildren(folder: FolderRef): AsyncGenerator<DriveFile[]> {
    const v = await this.view(folder);
    if (isCapLikeCount(v.entries.length)) this.capLikeFolders.push({ id: folder.id, name: v.title, count: v.entries.length });
    yield v.entries;
  }
}
