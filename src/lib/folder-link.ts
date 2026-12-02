export interface ParsedFolderLink {
  id: string;
  resourceKey?: string;
  /** Which signed-in Google account the link was opened with ("1" from /u/1/, or authuser=). */
  authUser?: string;
}

const ID = /^[A-Za-z0-9_-]{10,}$/;

/**
 * Pull a folder ID (and optional resource key) out of whatever the user pasted:
 * a full Drive URL, or a bare ID. Returns null if it does not look like a folder.
 */
export function parseFolderLink(input: string): ParsedFolderLink | null {
  const text = input.trim();
  if (!text) return null;
  if (ID.test(text)) return { id: text };

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.hostname !== "drive.google.com") return null;

  const resourceKey = url.searchParams.get("resourcekey") ?? undefined;
  const authUser = url.pathname.match(/^\/drive\/u\/(\d+)\//)?.[1] ?? url.searchParams.get("authuser") ?? undefined;
  const withKey = (id: string): ParsedFolderLink => ({ id, ...(resourceKey ? { resourceKey } : {}), ...(authUser ? { authUser } : {}) });

  const m = url.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/);
  if (m?.[1]) return withKey(m[1]);

  if (url.pathname.startsWith("/open") || url.pathname.startsWith("/drive/open")) {
    const id = url.searchParams.get("id");
    if (id && ID.test(id)) return withKey(id);
  }
  return null;
}

/** Is this URL a Drive folder page (where the on-page button should appear)? */
export function isFolderPageUrl(href: string): boolean {
  try {
    const url = new URL(href);
    return url.hostname === "drive.google.com" && /^\/drive\/(u\/\d+\/)?folders\/[A-Za-z0-9_-]+/.test(url.pathname);
  } catch {
    return false;
  }
}
