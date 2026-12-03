import { markAlreadyDownloaded, type ChromeDownloadRecord } from "../lib/already-downloaded";
import { cookieDownloadUrl, probeCookieDownload, type DownloadCheck } from "../lib/cookie-download";
import { isSignInUrl } from "../lib/cookie-drive";
import { parseDriveError } from "../lib/drive-client";
import { buildCookieDownloadRequest, buildDownloadRequest } from "../lib/download-request";
import { DownloadQueue, type ChromeDownloadInfo, type DownloadsPort, type QueueStorage } from "../lib/queue";
import type { QueueItem, QueueState, ScanResult, Settings } from "../lib/types";
import { getToken } from "./auth";
import { startChromeDownload } from "./downloader";
import { history, recordBatch } from "./history-runtime";
import { parseFolderLink } from "../lib/folder-link";
import { loadSettings } from "./scan-runner";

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

/**
 * Cookie mode: ask Drive for the first byte before Chrome starts. Large files get the "can't scan for
 * viruses" page even with confirm=t (seen on real Drive, Dec 2026); its "Download anyway" link carries
 * one-time uuid/at values, so it is read fresh for every start. Without this, Chrome first saves the
 * warning page as "<name>.htm", and with "Ask where to save each file" on, the user gets a Save As box.
 */
async function cookieRequest(item: QueueItem) {
  const authUser = queue.getState().authUser;
  if (item.mode !== "export") {
    const { downloadUrl: _stale, ...plain } = item;
    const check = await probeCookieDownload(session, cookieDownloadUrl(plain, authUser)).catch(() => null);
    if (check?.kind === "virus-scan") return buildCookieDownloadRequest({ ...item, downloadUrl: check.url }, { authUser });
  }
  return buildCookieDownloadRequest(item, { authUser });
}

const downloads: DownloadsPort = {
  start: async (item, token) => startChromeDownload(cookieMode() ? await cookieRequest(item) : buildDownloadRequest(item, token)),
  pause: (id) => chrome.downloads.pause(id),
  async resume(id) {
    const [d] = await chrome.downloads.search({ id });
    if (!d) throw new Error("This download is gone.");
    // Still running (the extension reloaded, Chrome did not restart) or finished: nothing to resume.
    if (d.state === "complete" || (d.state === "in_progress" && !d.paused)) return;
    await chrome.downloads.resume(id);
  },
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
    console.info(`[Nyo Drive Assistant] cookie download refused, Drive says: ${check.kind}`);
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
  console.warn(`[Nyo Drive Assistant] download #${downloadId} was a web page, not the file (${check.kind}); removing it`);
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

const ALIVE_KEY = "nyo-alive";

/**
 * chrome.storage.session is cleared when Chrome restarts or the extension reloads, but not when the
 * service worker merely goes to sleep. A running batch with no marker was cut off by a restart.
 */
async function wasRestarted(): Promise<boolean> {
  const got = await chrome.storage.session.get(ALIVE_KEY).catch(() => ({}) as Record<string, unknown>);
  await chrome.storage.session.set({ [ALIVE_KEY]: Date.now() }).catch(() => {});
  return got[ALIVE_KEY] === undefined;
}

let ready: Promise<void> | null = null;
/** Load the saved queue once per service-worker start and line it up with Chrome's downloads. */
export function ensureReady(): Promise<void> {
  ready ??= (async () => {
    await queue.load();
    const restarted = await wasRestarted();
    const interrupted = restarted && queue.getState().runState === "running";
    if (interrupted) await queue.markInterrupted("Chrome was restarted while this was downloading. Press Resume to continue; finished files are skipped.");
    if (queue.getState().items.some((i) => i.status === "active")) {
      const all = await chrome.downloads.search({ limit: 0, orderBy: ["-startTime"] });
      const infos: ChromeDownloadInfo[] = all.map((d) => ({
        id: d.id,
        state: d.state,
        bytesReceived: d.bytesReceived,
        error: d.error,
        url: d.url,
      }));
      await queue.reconcile(infos, { keepInterrupted: restarted || queue.getState().interrupted === true });
    } else {
      await queue.tick();
    }
    await syncAlarm();
    scheduleWake();
    await recordBatch(queue.getState()).catch(() => {});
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
  await recordBatch(queue.getState()).catch((e) => console.warn("[Nyo Drive Assistant] history write failed", e));
  await syncAlarm();
  scheduleWake();
}

/** Write the history record now, for example right after the user pauses, cancels or retries. */
export async function recordNow(): Promise<void> {
  await recordBatch(queue.getState(), { force: true }).catch(() => {});
}

export async function handleDownloadChanged(delta: chrome.downloads.DownloadDelta): Promise<void> {
  await ensureReady();
  await queue.onChanged({ id: delta.id, state: delta.state?.current as never, error: delta.error?.current });
  await queue.flush();
  await flushDone();
  await recordBatch(queue.getState()).catch(() => {});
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
    authUser: scan.root.authUser,
    batchId: crypto.randomUUID(),
    rootResourceKey: scan.root.resourceKey,
  });
  await q.start();
  await recordNow();
  await syncAlarm();
  scheduleWake();
  return { queued: items.length - skipped, skipped };
}

/** Download the failed files of an earlier batch again, as a new batch that points back at it. */
export async function retryFromHistory(batchId: string): Promise<{ queued: number }> {
  const q = await getQueue();
  if (q.getState().batchId === batchId) {
    await q.retryFailed();
    await recordNow();
    return { queued: q.getState().items.filter((i) => i.status === "pending").length };
  }
  if (q.getState().runState !== "idle") throw new Error("A download is already in progress. Cancel it or wait for it to finish.");
  const batch = await history.get(batchId);
  const items = await history.failedItems(batchId);
  if (!batch || items.length === 0) throw new Error("There are no failed files saved for this download.");
  const link = parseFolderLink(batch.link);
  q.enqueue(items, {
    rootId: batch.rootId,
    rootName: batch.rootName,
    parallel: (await loadSettings()).parallel,
    source: batch.source,
    authUser: link?.authUser,
    batchId: crypto.randomUUID(),
    rootResourceKey: link?.resourceKey,
    retryOf: batchId,
  });
  await q.start();
  await recordNow();
  await syncAlarm();
  scheduleWake();
  return { queued: items.length };
}

/** Forget the history; a batch that is running right now stays so Resume and the final notification still work. */
export async function clearHistory(): Promise<void> {
  const q = await getQueue();
  const running = q.getState().runState !== "idle";
  await history.clear(running ? q.getState().batchId : undefined);
  if (!running) q.forgetBatch();
}

export async function clearQueue(): Promise<void> {
  const q = await getQueue();
  if (q.getState().runState !== "idle") throw new Error("Cancel the running download first.");
  q.enqueue([], { rootId: "", rootName: "", parallel: q.getState().parallel });
  await q.flush();
}

export const ALARM_NAME = ALARM;
