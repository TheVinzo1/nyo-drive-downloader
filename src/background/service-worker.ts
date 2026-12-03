import { handleMessage, setPendingLink } from "./messages";
import { LICENSE_ALARM, ensureLicenseAlarm, onLicenseAlarm } from "./license-runtime";
import { ALARM_NAME, ensureReady, getQueue, handleDownloadChanged, maintain } from "./queue-runtime";
import { getScanResult, loadSettings, restoreScanState, saveSettings, scanLink } from "./scan-runner";
import { getToken } from "./auth";
import { wireNotificationClicks } from "./notify";
import { diagnose } from "./diagnose";
import { startChromeDownload } from "./downloader";
import { buildCookieDownloadRequest, buildDownloadRequest } from "../lib/download-request";
import type { QueueItem, ScanFile, Settings } from "../lib/types";
import { PENDING_DIAGNOSE_KEY, type Request } from "../lib/messages";

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
void restoreScanState();
void ensureReady();
void ensureLicenseAlarm().catch(() => {});
wireNotificationClicks();

function openPanel(tabId: number | undefined): Promise<void> {
  if (tabId === undefined) return Promise.resolve();
  try {
    return chrome.sidePanel.open({ tabId });
  } catch (e) {
    return Promise.reject(e);
  }
}

chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse) => {
  if (req.type === "open-folder") {
    const tabId = sender.tab?.id;
    // sidePanel.open needs the user gesture, so it must be called before any await.
    const opened = openPanel(tabId);
    void Promise.all([opened, setPendingLink(req.link)])
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (req.type === "open-side-panel") {
    // Opens the side panel as it is, without handing it a folder to scan; with `diagnose`, the panel
    // opens its Diagnostics section for that link.
    const opened = openPanel(sender.tab?.id);
    const handOver = req.diagnose ? chrome.storage.local.set({ [PENDING_DIAGNOSE_KEY]: req.diagnose }) : Promise.resolve();
    void Promise.all([opened, handOver])
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  void handleMessage(req).then(sendResponse);
  return true;
});

const MENU_LINK = "nyo-link";
const MENU_PAGE = "nyo-page";
const FOLDER_PATTERNS = ["https://drive.google.com/drive/folders/*", "https://drive.google.com/drive/u/*/folders/*"];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_LINK,
      title: "Download folder with Nyo Drive Assistant (no zip)",
      contexts: ["link"],
      targetUrlPatterns: FOLDER_PATTERNS,
    });
    chrome.contextMenus.create({
      id: MENU_PAGE,
      title: "Download this folder with Nyo Drive Assistant (no zip)",
      contexts: ["page"],
      documentUrlPatterns: FOLDER_PATTERNS,
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const link = info.menuItemId === MENU_LINK ? info.linkUrl : info.pageUrl;
  if (!link) return;
  const opened = openPanel(tab?.id);
  void Promise.all([opened, setPendingLink(link)]).catch((e) => console.warn("[Nyo Drive Assistant] could not open the panel", e));
});

chrome.downloads.onChanged.addListener((delta) => void handleDownloadChanged(delta));
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) void maintain();
  else if (alarm.name === LICENSE_ALARM) void onLicenseAlarm();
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
    const req =
      scan!.root.source === "cookie"
        ? buildCookieDownloadRequest(item, { authUser: scan!.root.authUser })
        : buildDownloadRequest(item, await getToken(false, true));
    const downloadId = await startChromeDownload(req);
    console.info(`[Nyo Drive Assistant] started download #${downloadId} -> ${f.path}`);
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
  /** `await nyo.setMode("cookie")` or `"api"` */
  async setMode(mode: Settings["mode"]) {
    return (await saveSettings({ ...(await loadSettings()), mode })).mode;
  },
  /** `await nyo.diagnose("<folder link>", true)`: cookie-mode self check; `true` also tries a real Chrome download. */
  async diagnose(link: string, realDownload = false) {
    const { report } = await diagnose(link, realDownload);
    console.info(report);
    return report;
  },
};
