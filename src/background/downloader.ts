import { buildDownloadRequest } from "../lib/download-request";
import type { QueueItem } from "../lib/types";

/** Start one Chrome download. The token is used only to build the request headers. */
export async function startChromeDownload(item: QueueItem, token: string): Promise<number> {
  const req = buildDownloadRequest(item, token);
  try {
    return await chrome.downloads.download(req);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Chrome refused the download: ${msg}`);
  }
}
