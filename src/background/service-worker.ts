import { handleMessage, setPendingLink } from "./messages";
import { ALARM_NAME, ensureReady, getQueue, handleDownloadChanged, maintain } from "./queue-runtime";
import { getScanResult, restoreScanState, scanLink } from "./scan-runner";
import { getToken } from "./auth";
import { startChromeDownload } from "./downloader";
import type { QueueItem, ScanFile } from "../lib/types";
import type { Request } from "../lib/messages";

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
void restoreScanState();
void ensureReady();

chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse) => {
  if (req.type === "open-folder") {
    const tabId = sender.tab?.id;
    // sidePanel.open needs the user gesture, so it must be called before any await.
    const opened = tabId !== undefined ? chrome.sidePanel.open({ tabId }) : Promise.resolve();
    void Promise.all([opened, setPendingLink(req.link)])
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  void handleMessage(req).then(sendResponse);
  return true;
});

chrome.downloads.onChanged.addListener((delta) => void handleDownloadChanged(delta));
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) void maintain();
});

/** Console helpers for testing stages from the service-worker DevTools console. */
(globalThis as unknown as { nyo: unknown }).nyo = {
  /** Stage 1: `await nyo.scan("<folder link>")` */
  async scan(link: string) {
    const r = await scanLink(link);
    console.table(r.files.slice(0, 50).map((f) => ({ path: f.path, size: f.size, kind: f.kind })));
    return { files: r.files.length, blocked: r.blocked.length, skipped: r.skipped.length };
  },
  /** Stage 2: `await nyo.downloadOne("Day 1/photo.jpg")` */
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
  /** Stage 3: queue controls: `await nyo.queue("start")`, "pause", "resume", "cancel", "retry-failed", "status". */
  async queue(action: "start" | "pause" | "resume" | "cancel" | "retry-failed" | "status") {
    if (action === "status") {
      await maintain();
      const s = (await getQueue()).snapshot();
      return { ...s, active: s.active.map((i) => `${i.path} ${i.bytesReceived}/${i.size}`), failed: s.failed.map((i) => `${i.path}: ${i.error}`) };
    }
    if (action === "start") {
      const scan = await getScanResult();
      if (!scan) throw new Error("Run nyo.scan(...) first.");
      return handleMessage({ type: "start", fileIds: scan.files.map((f) => f.id) });
    }
    return handleMessage({ type: action });
  },
};
