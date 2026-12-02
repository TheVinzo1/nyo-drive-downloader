import type { DownloadRequest } from "../lib/download-request";

/** Start one Chrome download. In API mode the token is only inside the request headers. */
export async function startChromeDownload(req: DownloadRequest): Promise<number> {
  try {
    return await chrome.downloads.download(req);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Chrome refused the download: ${msg}`);
  }
}
