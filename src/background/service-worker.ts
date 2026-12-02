import type { QueueItem, ScanFile } from "../lib/types";
import { getToken } from "./auth";
import { startChromeDownload } from "./downloader";
import { getScanResult, restoreScanState, scanLink } from "./scan-runner";

void restoreScanState();

/** Stage 1 helper: in the service-worker console run `await nyo.scan("<folder link>")`. */
(globalThis as unknown as { nyo: unknown }).nyo = {
  async scan(link: string) {
    const r = await scanLink(link);
    console.table(r.files.slice(0, 50).map((f) => ({ path: f.path, size: f.size, kind: f.kind })));
    return { files: r.files.length, blocked: r.blocked.length, skipped: r.skipped.length };
  },
  /** Stage 2 helper: `await nyo.downloadOne("b.jpg")` downloads one scanned file (match on path ending). */
  async downloadOne(pathEnd: string) {
    const scan = await getScanResult();
    const f = scan?.files.find((x: ScanFile) => x.path.endsWith(pathEnd));
    if (!f) throw new Error("No scanned file ends with that name. Run nyo.scan(...) first.");
    const item: QueueItem = { ...f, status: "pending", attempts: 0, bytesReceived: 0 };
    const downloadId = await startChromeDownload(item, await getToken(false, true));
    console.info(`[NyoDriveDown] started download #${downloadId} -> ${f.path}`);
    return new Promise((resolve) => {
      const onChanged = (d: chrome.downloads.DownloadDelta) => {
        if (d.id !== downloadId) return;
        if (d.state?.current === "complete" || d.state?.current === "interrupted") {
          chrome.downloads.onChanged.removeListener(onChanged);
          resolve({ downloadId, state: d.state.current, error: d.error?.current });
        }
      };
      chrome.downloads.onChanged.addListener(onChanged);
    });
  },
};
