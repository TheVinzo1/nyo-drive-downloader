import { markAlreadyDownloaded, type ChromeDownloadRecord } from "../lib/already-downloaded";
import { cookieDownloadUrl, probeCookieDownload, type DownloadCheck } from "../lib/cookie-download";
import { isSignInUrl } from "../lib/cookie-drive";
import { parseDriveError } from "../lib/drive-client";
import { buildCookieDownloadRequest, buildDownloadRequest } from "../lib/download-request";
import { buildFdmFolderExports, textToDataUrl } from "../lib/fdm";
import { DownloadQueue, type ChromeDownloadInfo, type DownloadsPort, type QueueStorage } from "../lib/queue";
import type { QueueItem, QueueState, ScanResult, Settings } from "../lib/types";
import { getToken } from "./auth";
import { startChromeDownload } from "./downloader";

const QUEUE_KEY = "queue:state";
const ALARM = "nyo-tick";
const doneKey = (rootId: string) => `done:${rootId}`;

const storage: QueueStorage = {
  async load() {
    const got = await chrome.storage.local.get(QUEUE_KEY);
    return (got[QUEUE_KEY] as QueueState | undefined) ?? null;
  },
  async save(state) {
    await chrome.storage.local.set({ [QUEUE_KEY]: state });
  },
};

const cookieMode = () => queue.getState().source === "cookie";
const session = { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init) };

const downloads: DownloadsPort = {
  start: (item, token) =>
    startChromeDownload(cookieMode() ? buildCookieDownloadRequest(item, { authUser: queue.getState().authUser }) : buildDownloadRequest(item, token)),
  pause: (id) => chrome.downloads.pause(id),
  resume: (id) => chrome.downloads.resume(id),
  cancel: (id) => chrome.downloads.cancel(id),
  async discard(id) {
    await chrome.downloads.cancel(id).catch(() => {});
    await chrome.downloads.removeFile(id).catch(() => {});
    await chrome.downloads.erase({ id }).catch(() => {});
  },
};

/** Map what a cookie-mode probe found to the queue's error codes. */
function pageCode(check: DownloadCheck): string | null {
  switch (check.kind) {
    case "ok":
      return null;
    case "virus-scan":
      return "NYO_VIRUS_SCAN";
    case "sign-in":
      return "NYO_SIGN_IN";
    case "quota":
      return "NYO_QUOTA";
    case "no-access":
      return "NYO_NO_ACCESS";
    case "not-found":
      return "NYO_NOT_FOUND";
    case "rate-limit":
      return "NYO_RATE_LIMIT";
    case "server":
      return "NYO_SERVER";
    case "web-page":
      return `NYO_WEB_PAGE:${check.title}`;
  }
}

const PROBE_REASON: Partial<Record<DownloadCheck["kind"], string>> = {
  quota: "downloadQuotaExceeded",
  "sign-in": "signIn",
  "no-access": "noAccess",
  "not-found": "notFound",
  "rate-limit": "rateLimitExceeded",
  server: "backendError",
};

/** Ask Drive why a download was refused. API mode reads only the error body; the token stays in the header. */
async function probeFailure(item: QueueItem): Promise<string | null> {
  if (cookieMode()) {
    const check = await probeCookieDownload(session, cookieDownloadUrl(item, queue.getState().authUser));
    console.info(`[NyoDriveDown] cookie download refused, Drive says: ${check.kind}`);
    return PROBE_REASON[check.kind] ?? null;
  }
  const token = await getToken(false, false);
  const req = buildDownloadRequest(item, token);
  const headers: Record<string, string> = { Range: "bytes=0-0" };
  for (const h of req.headers ?? []) headers[h.name] = h.value;
  const res = await fetch(req.url, { headers });
  if (res.ok) {
    void res.body?.cancel();
    return null;
  }
  return parseDriveError(res.status, await res.text().catch(() => "")).reason || null;
}

/**
 * Cookie mode: Google sometimes answers with a web page (sign-in, quota, virus-scan warning) that
 * Chrome saves under the file's name. Catch that before the file counts as done.
 */
async function checkComplete(item: QueueItem, downloadId: number): Promise<{ error?: string; bytes?: number } | null> {
  if (!cookieMode()) return null;
  const [d] = await chrome.downloads.search({ id: downloadId });
  // Erased or deleted before this check (for example a web page this queue already removed): not done.
  if (!d || d.exists === false) return { error: "NYO_FILE_GONE" };
  const bytes = d.fileSize >= 0 ? d.fileSize : d.bytesReceived;
  const gotHtml = /text\/html/i.test(d.mime ?? "") && !/html/i.test(item.mimeType);
  if (!gotHtml && !isSignInUrl(d.finalUrl ?? "")) return { bytes };

  const url = cookieDownloadUrl(item, queue.getState().authUser);
  const check = await probeCookieDownload(session, url, { expectHtml: false }).catch(() => ({ kind: "web-page", title: "unreadable page" }) as DownloadCheck);
  if (check.kind === "virus-scan") item.downloadUrl = check.url;
  const code = pageCode(check) ?? "NYO_WEB_PAGE:Drive sent a web page";
  console.warn(`[NyoDriveDown] download #${downloadId} was a web page, not the file (${check.kind}); removing it`);
  return { error: code };
}

let doneBuffer: { rootId: string; id: string; size: number }[] = [];

const queue = new DownloadQueue({
  storage,
  downloads,
  getToken: (force, interactive) => (cookieMode() ? Promise.resolve("") : getToken(force, interactive)),
  now: () => Date.now(),
  probeFailure,
  checkComplete,
  onItemDone: (item) => {
    doneBuffer.push({ rootId: queue.getState().rootId, id: item.id, size: item.size });
  },
});

async function flushDone(): Promise<void> {
  if (doneBuffer.length === 0) return;
  const batch = doneBuffer;
  doneBuffer = [];
  const byRoot = new Map<string, { id: string; size: number }[]>();
  for (const d of batch) byRoot.set(d.rootId, [...(byRoot.get(d.rootId) ?? []), d]);
  for (const [rootId, list] of byRoot) {
    const got = await chrome.storage.local.get(doneKey(rootId));
    const map = (got[doneKey(rootId)] as Record<string, number> | undefined) ?? {};
    for (const d of list) map[d.id] = d.size;
    await chrome.storage.local.set({ [doneKey(rootId)]: map });
  }
}

let wakeTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleWake(): void {
  clearTimeout(wakeTimer);
  const at = queue.nextWakeAt();
  if (at !== null && queue.getState().runState === "running") {
    wakeTimer = setTimeout(() => void maintain(), Math.max(500, at - Date.now()));
  }
}

async function syncAlarm(): Promise<void> {
  const rs = queue.getState().runState;
  if (rs === "idle") await chrome.alarms.clear(ALARM);
  else await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
}

async function readProgress(): Promise<void> {
  const active = queue.getState().items.filter((i) => i.status === "active" && i.downloadId !== undefined);
  for (const item of active) {
    const [d] = await chrome.downloads.search({ id: item.downloadId! });
    if (!d) continue;
    queue.syncProgress([{ id: d.id, bytesReceived: d.bytesReceived, totalBytes: d.totalBytes }]);
    if (d.state === "complete" || d.state === "interrupted") {
      await queue.onChanged({ id: d.id, state: d.state, error: d.error });
    }
  }
}

let ready: Promise<void> | null = null;
/** Load the saved queue once per service-worker start and line it up with Chrome's downloads. */
export function ensureReady(): Promise<void> {
  ready ??= (async () => {
    await queue.load();
    if (queue.getState().items.some((i) => i.status === "active")) {
      const all = await chrome.downloads.search({ limit: 0, orderBy: ["-startTime"] });
      const infos: ChromeDownloadInfo[] = all.map((d) => ({
        id: d.id,
        state: d.state,
        bytesReceived: d.bytesReceived,
        error: d.error,
        url: d.url,
      }));
      await queue.reconcile(infos);
    } else {
      await queue.tick();
    }
    await syncAlarm();
    scheduleWake();
  })();
  return ready;
}

/** Called on alarms and on every side-panel poll. Cheap when nothing is running. */
export async function maintain(): Promise<void> {
  await ensureReady();
  if (queue.getState().runState === "running") {
    await readProgress();
    await queue.tick();
  }
  await queue.flush();
  await flushDone();
  await syncAlarm();
  scheduleWake();
}

export async function handleDownloadChanged(delta: chrome.downloads.DownloadDelta): Promise<void> {
  await ensureReady();
  await queue.onChanged({ id: delta.id, state: delta.state?.current as never, error: delta.error?.current });
  await queue.flush();
  await flushDone();
  await syncAlarm();
  scheduleWake();
}

export async function getQueue(): Promise<DownloadQueue> {
  await ensureReady();
  return queue;
}

/** Build the queue from the chosen files of the last scan and start it. */
export async function startFromScan(scan: ScanResult, fileIds: string[], settings: Settings): Promise<{ queued: number; skipped: number }> {
  const q = await getQueue();
  if (q.getState().runState !== "idle") throw new Error("A download is already in progress. Cancel it or wait for it to finish.");
  const chosen = new Set(fileIds);
  const items: QueueItem[] = scan.files
    .filter((f) => chosen.has(f.id))
    .map((f) => {
      const it: QueueItem = {
        id: f.id,
        name: f.name,
        path: f.path,
        size: f.size,
        mimeType: f.mimeType,
        kind: f.kind,
        mode: f.mode,
        exportMime: f.exportMime,
        resourceKey: f.resourceKey,
        status: "pending",
        attempts: 0,
        bytesReceived: 0,
      };
      if (f.sizeUnknown) it.sizeUnknown = true;
      return it;
    });
  if (items.length === 0) throw new Error("No files selected.");

  let skipped = 0;
  if (settings.skipDownloaded) {
    const got = await chrome.storage.local.get(doneKey(scan.root.id));
    const doneIds = (got[doneKey(scan.root.id)] as Record<string, number> | undefined) ?? {};
    const history = await chrome.downloads.search({ state: "complete", limit: 0 });
    const records: ChromeDownloadRecord[] = history.map((d) => ({
      filename: d.filename,
      state: d.state,
      exists: d.exists,
      fileSize: d.fileSize >= 0 ? d.fileSize : undefined,
    }));
    skipped = markAlreadyDownloaded(items, { doneIds, downloads: records });
  }
  q.enqueue(items, {
    rootId: scan.root.id,
    rootName: scan.root.name,
    parallel: settings.parallel,
    source: scan.root.source ?? "api",
    engine: settings.engine,
    authUser: scan.root.authUser,
  });

  if (settings.engine === "fdm-export") {
    const source = scan.root.source ?? "api";
    if (items.length - skipped > 0) {
      const bundle = buildFdmFolderExports(items, {
        source,
        authUser: scan.root.authUser,
        rootName: scan.root.name,
      });
      for (const file of bundle.filesToWrite) {
        await startChromeDownload({
          url: textToDataUrl(file.content),
          filename: file.filename,
          conflictAction: "uniquify",
          saveAs: false,
        });
      }
      await q.completeFdmExport(bundle.summary);
    } else {
      await q.completeFdmExport({ readmePath: `${scan.root.name}/_fdm_folders.txt`, folders: [] });
    }
    await q.flush();
    await syncAlarm();
    return { queued: items.length - skipped, skipped };
  }

  await q.start();
  await syncAlarm();
  scheduleWake();
  return { queued: items.length - skipped, skipped };
}

export async function clearQueue(): Promise<void> {
  const q = await getQueue();
  if (q.getState().runState !== "idle") throw new Error("Cancel the running download first.");
  q.enqueue([], { rootId: "", rootName: "", parallel: q.getState().parallel });
  await q.flush();
}

export const ALARM_NAME = ALARM;
