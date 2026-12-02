import { cookieDownloadUrl } from "./cookie-download";
import { exportUrl, mediaUrl, resourceKeyHeader } from "./drive-client";
import type { QueueItem } from "./types";

export interface DownloadRequest {
  url: string;
  headers?: { name: string; value: string }[];
  filename: string;
  conflictAction: "uniquify";
  saveAs: false;
}

/** API mode: the exact options passed to chrome.downloads.download for one file. */
export function buildDownloadRequest(
  item: Pick<QueueItem, "id" | "path" | "mode" | "exportMime" | "resourceKey">,
  token: string,
): DownloadRequest {
  const url = item.mode === "export" && item.exportMime ? exportUrl(item.id, item.exportMime) : mediaUrl(item.id);
  const headers = [{ name: "Authorization", value: `Bearer ${token}` }];
  for (const [name, value] of Object.entries(resourceKeyHeader(item.id, item.resourceKey))) headers.push({ name, value });
  return { url, headers, filename: item.path, conflictAction: "uniquify", saveAs: false };
}

/** Cookie mode: no headers at all; Chrome sends the user's Google cookies itself. */
export function buildCookieDownloadRequest(
  item: Pick<QueueItem, "id" | "path" | "mode" | "mimeType" | "exportMime" | "resourceKey" | "downloadUrl">,
  opts: { authUser?: string },
): DownloadRequest {
  return { url: cookieDownloadUrl(item, opts.authUser), filename: item.path, conflictAction: "uniquify", saveAs: false };
}
