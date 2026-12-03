import type { RepeatedFailure } from "./fallback";
import { FDM_INTERCEPT_ITEM_ERROR, FDM_INTERCEPT_PAUSE, isLikelyExternalInterception } from "./fdm";
import { MAX_PARALLEL } from "./settings";
import type { DownloadEngine, FdmExportSummary, ItemStatus, QueueItem, QueueSnapshot, QueueState } from "./types";

/** Retries after the first attempt, each with a fresh token. */
export const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 5000;
const MAX_BACKOFF_MS = 5 * 60_000;
const SPEED_WINDOW_MS = 15_000;
const SAVE_EVERY_MS = 1000;
const FAILED_LIST_CAP = 1000;
const REPEATED_FAILURE_MIN = 3;
const NOT_FOUND_TEXT = "File not found on Drive";

export interface QueueStorage {
  load(): Promise<QueueState | null>;
  save(state: QueueState): Promise<void>;
}

/** The slice of chrome.downloads the queue uses. */
export interface DownloadsPort {
  start(item: QueueItem, token: string): Promise<number>;
  pause(downloadId: number): Promise<void>;
  resume(downloadId: number): Promise<void>;
  cancel(downloadId: number): Promise<void>;
  /** Cancel and forget a download, removing any partial file. */
  discard(downloadId: number): Promise<void>;
}

export interface QueueDeps {
  storage: QueueStorage;
  downloads: DownloadsPort;
  getToken: (forceRefresh?: boolean, interactive?: boolean) => Promise<string>;
  now: () => number;
  /** After a 403 from Chrome, ask Drive why. Returns the error reason or null. */
  probeFailure?: (item: QueueItem) => Promise<string | null>;
  /**
   * Cookie mode: look at a finished download before calling it done. `error` is a NYO_* code when
   * Drive sent a web page instead of the file (the hook removes that file); `bytes` is the final size.
   */
  checkComplete?: (item: QueueItem, downloadId: number) => Promise<{ error?: string; bytes?: number } | null>;
  onItemDone?: (item: QueueItem) => void;
}

export const SIGN_IN_PAUSE =
  "Google asked to sign in. Open drive.google.com in this Chrome profile, sign in with the account that can see the folder, then press Resume. If it keeps happening, switch to API mode in Settings.";

export interface DownloadDelta {
  id: number;
  state?: "in_progress" | "interrupted" | "complete";
  error?: string;
}

export interface ChromeDownloadInfo {
  id: number;
  state: "in_progress" | "interrupted" | "complete";
  bytesReceived: number;
  error?: string;
  url?: string;
}

type Outcome =
  | { kind: "retry"; message: string }
  | { kind: "permanent"; message: string }
  | { kind: "quota"; message: string }
  | { kind: "disk"; message: string }
  | { kind: "auth"; message: string };

const RATE_REASONS = new Set(["userRateLimitExceeded", "rateLimitExceeded", "sharingRateLimitExceeded", "backendError"]);

const ERROR_TEXT: Record<string, string> = {
  NETWORK_FAILED: "Network error",
  NETWORK_TIMEOUT: "Network timed out",
  NETWORK_DISCONNECTED: "Network disconnected",
  NETWORK_SERVER_DOWN: "Network: server unreachable",
  NETWORK_INVALID_REQUEST: "Network: invalid request",
  SERVER_FAILED: "Google server error",
  SERVER_NO_RANGE: "Google server error (no range support)",
  SERVER_UNREACHABLE: "Network: server unreachable",
  SERVER_CONTENT_LENGTH_MISMATCH: "Network: incomplete download",
  SERVER_UNAUTHORIZED: "Sign-in expired",
  SERVER_FORBIDDEN: "Access denied by Drive",
  SERVER_BAD_CONTENT: "File not found on Drive",
  SERVER_CROSS_ORIGIN_REDIRECT: "Drive sent an unexpected redirect",
  FILE_ACCESS_DENIED: "Chrome cannot write to the download folder (access denied)",
  FILE_NAME_TOO_LONG: "File name or path is too long for the disk",
  FILE_TOO_LARGE: "File is too large for the disk's file system",
  FILE_BLOCKED: "Chrome or the system blocked the file",
  FILE_SECURITY_CHECK_FAILED: "Chrome's security check blocked the file",
  FILE_FAILED: "Could not write the file to disk",
  FILE_TOO_SHORT: "Download ended early",
  FILE_HASH_MISMATCH: "Download was corrupted",
  USER_CANCELED: "Cancelled in Chrome's download list",
  USER_SHUTDOWN: "Chrome was closed during the download",
  CRASH: "Chrome crashed during the download",
};

function describeError(code: string): string {
  return ERROR_TEXT[code] ?? `Download failed (${code || "unknown error"})`;
}

/** NYO_* codes come from checkComplete: what Drive sent instead of the file. */
function classifyPageCode(code: string): Outcome {
  const [kind, ...rest] = code.split(":");
  const detail = rest.join(":");
  switch (kind) {
    case "NYO_SIGN_IN":
      return { kind: "auth", message: SIGN_IN_PAUSE };
    case "NYO_FILE_GONE":
      return { kind: "retry", message: "The saved file was no longer on disk; downloading again" };
    case "NYO_VIRUS_SCAN":
      return { kind: "retry", message: "Drive showed its virus-scan warning; using its 'Download anyway' link" };
    case "NYO_QUOTA":
      return { kind: "quota", message: "Drive quota hit, retry later" };
    case "NYO_NO_ACCESS":
      return { kind: "permanent", message: "No access, or the owner turned off downloads for viewers" };
    case "NYO_NOT_FOUND":
      return { kind: "permanent", message: NOT_FOUND_TEXT };
    case "NYO_RATE_LIMIT":
      return { kind: "retry", message: "Drive rate limit" };
    case "NYO_SERVER":
      return { kind: "retry", message: "Google server error" };
    default:
      return { kind: "permanent", message: `Drive sent a web page instead of the file${detail ? ` ("${detail}")` : ""}` };
  }
}

/** Does a Chrome download URL belong to this Drive file (API, usercontent or docs export link)? */
export function urlMentionsFile(url: string | undefined, id: string): boolean {
  if (!url) return false;
  const esc = encodeURIComponent(id).replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
  return new RegExp(`(?:[?&]id=|/files/|/d/)${esc}(?:[&/?#]|$)`).test(url);
}

export class DownloadQueue {
  private state: QueueState = emptyState();
  private byDownloadId = new Map<number, number>();
  private cursor = 0;
  private retryIdx: number[] = [];
  private activeCount = 0;
  private forceRefresh = new Set<string>();
  private samples: { t: number; bytes: number }[] = [];
  private lastSave = 0;
  private dirty = false;
  private ticking: Promise<void> | null = null;
  private tickAgain = false;
  private finishing = new Set<number>();
  private launchedAt = new Map<string, number>();

  constructor(private deps: QueueDeps) {}

  getState(): QueueState {
    return this.state;
  }

  async load(): Promise<void> {
    const saved = await this.deps.storage.load();
    this.state = saved ?? emptyState();
    this.rebuildIndexes();
  }

  private rebuildIndexes(): void {
    this.byDownloadId.clear();
    this.retryIdx = [];
    this.cursor = 0;
    this.activeCount = 0;
    this.samples = [];
    this.state.items.forEach((it, i) => {
      if (it.status === "active") {
        this.activeCount++;
        if (it.downloadId !== undefined) this.byDownloadId.set(it.downloadId, i);
      }
    });
  }

  enqueue(
    items: QueueItem[],
    meta: { rootId: string; rootName: string; parallel: number; source?: QueueState["source"]; engine?: DownloadEngine; authUser?: string },
  ): void {
    this.state = {
      runState: "idle",
      rootId: meta.rootId,
      rootName: meta.rootName,
      parallel: clampParallel(meta.parallel),
      items: items.map((i) => ({ ...i })),
    };
    if (meta.source) this.state.source = meta.source;
    if (meta.engine) this.state.engine = meta.engine;
    if (meta.authUser) this.state.authUser = meta.authUser;
    this.forceRefresh.clear();
    this.launchedAt.clear();
    this.rebuildIndexes();
    void this.persist(true);
  }

  /** Record per-folder FDM export completion without marking Chrome disk history (`onItemDone`). */
  async completeFdmExport(summary: FdmExportSummary): Promise<void> {
    const now = this.deps.now();
    this.state.engine = "fdm-export";
    this.state.fdmExport = summary;
    this.state.startedAt ??= now;
    this.state.finishedAt = now;
    this.state.runState = "idle";
    delete this.state.pauseReason;
    for (const it of this.state.items) {
      if (it.status === "pending" || it.status === "active") {
        it.status = "done";
        it.note = "Exported for FDM";
        it.bytesReceived = it.size;
      }
    }
    this.byDownloadId.clear();
    this.retryIdx = [];
    this.activeCount = 0;
    await this.persist(true);
  }

  setParallel(n: number): void {
    this.state.parallel = clampParallel(n);
    void this.tick();
  }

  async start(): Promise<void> {
    this.state.runState = "running";
    this.state.startedAt ??= this.deps.now();
    delete this.state.finishedAt;
    delete this.state.pauseReason;
    await this.persist(true);
    await this.tick();
  }

  async pause(): Promise<void> {
    if (this.state.runState !== "running") return;
    this.state.runState = "paused";
    await Promise.all(this.activeItems().map((it) => this.deps.downloads.pause(it.downloadId!).catch(() => {})));
    await this.persist(true);
  }

  async resume(): Promise<void> {
    if (this.state.runState !== "paused") return;
    this.state.runState = "running";
    delete this.state.pauseReason;
    for (const it of this.activeItems()) {
      try {
        await this.deps.downloads.resume(it.downloadId!);
      } catch {
        await this.restartWithoutPenalty(it);
      }
    }
    await this.persist(true);
    await this.tick();
  }

  async cancel(): Promise<void> {
    for (const it of this.activeItems()) await this.deps.downloads.cancel(it.downloadId!).catch(() => {});
    for (const it of this.state.items) {
      if (it.status === "active" || it.status === "pending") {
        it.status = "cancelled";
        it.bytesReceived = 0;
      }
    }
    this.byDownloadId.clear();
    this.retryIdx = [];
    this.activeCount = 0;
    this.state.runState = "idle";
    this.state.finishedAt = this.deps.now();
    await this.persist(true);
  }

  async retryFailed(): Promise<void> {
    delete this.state.fdmInterceptedCount;
    this.state.items.forEach((it, i) => {
      if (it.status === "failed" || it.status === "quota") {
        it.status = "pending";
        it.attempts = 0;
        delete it.error;
        delete it.notBefore;
        it.bytesReceived = 0;
        this.retryIdx.push(i);
      }
    });
    if (this.state.runState === "idle") {
      this.state.runState = "running";
      delete this.state.finishedAt;
    }
    await this.persist(true);
    await this.tick();
  }

  /** Start as many pending files as there are free slots. Safe to call at any time. */
  tick(): Promise<void> {
    if (this.ticking) {
      this.tickAgain = true;
      return this.ticking;
    }
    this.ticking = (async () => {
      do {
        this.tickAgain = false;
        await this.fill();
      } while (this.tickAgain);
    })().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  private async fill(): Promise<void> {
    let launchFailed: boolean;
    do {
      launchFailed = false;
      if (this.state.runState !== "running") break;
      const launches: Promise<boolean>[] = [];
      const now = this.deps.now();
      while (this.activeCount < this.state.parallel) {
        const idx = this.pickNext(now);
        if (idx === null) break;
        const item = this.state.items[idx]!;
        item.status = "active";
        item.bytesReceived = 0;
        delete item.notBefore;
        this.activeCount++;
        launches.push(this.launch(item, idx));
      }
      // A file that could not even start frees its slot straight away, so look again.
      launchFailed = (await Promise.all(launches)).some((ok) => !ok);
    } while (launchFailed);
    this.checkFinished();
    await this.persist(false);
  }

  private pickNext(now: number): number | null {
    for (let k = 0; k < this.retryIdx.length; k++) {
      const idx = this.retryIdx[k]!;
      const it = this.state.items[idx]!;
      if (it.status !== "pending") {
        this.retryIdx.splice(k--, 1);
      } else if ((it.notBefore ?? 0) <= now) {
        this.retryIdx.splice(k, 1);
        return idx;
      }
    }
    while (this.cursor < this.state.items.length) {
      const idx = this.cursor++;
      const it = this.state.items[idx]!;
      if (it.status !== "pending") continue;
      if ((it.notBefore ?? 0) > now) {
        this.retryIdx.push(idx);
        continue;
      }
      return idx;
    }
    return null;
  }

  private async launch(item: QueueItem, idx: number): Promise<boolean> {
    try {
      const force = this.forceRefresh.delete(item.id);
      const token = await this.deps.getToken(force, false);
      this.launchedAt.set(item.id, this.deps.now());
      const downloadId = await this.deps.downloads.start(item, token);
      item.downloadId = downloadId;
      this.byDownloadId.set(downloadId, idx);
      if (this.state.runState === "paused") await this.deps.downloads.pause(downloadId).catch(() => {});
      return true;
    } catch (e) {
      this.activeCount--;
      const msg = e instanceof Error ? e.message : String(e);
      if (e instanceof Error && e.name === "AuthError") {
        item.status = "pending";
        this.retryIdx.push(idx);
        this.state.runState = "paused";
        this.state.pauseReason = msg;
        return false;
      }
      item.status = "failed";
      item.error = msg;
      return false;
    }
  }

  /** Feed this from chrome.downloads.onChanged. */
  async onChanged(delta: DownloadDelta): Promise<void> {
    const idx = this.byDownloadId.get(delta.id);
    if (idx === undefined) return;
    const item = this.state.items[idx]!;
    if (item.status !== "active" || this.finishing.has(delta.id)) return;
    if (delta.state === "complete") {
      await this.finishComplete(item, idx, delta.id);
      await this.tick();
      await this.persist(false);
    } else if (delta.state === "interrupted") {
      await this.handleInterrupted(item, idx, delta.error ?? "");
    }
  }

  /** Every "complete" goes through checkComplete first: in cookie mode Chrome may have saved a web page. */
  private async finishComplete(item: QueueItem, idx: number, downloadId: number): Promise<void> {
    this.finishing.add(downloadId);
    try {
      const check = this.deps.checkComplete ? await this.deps.checkComplete(item, downloadId).catch(() => null) : null;
      if (this.byDownloadId.get(downloadId) !== idx || item.status !== "active") return;
      if (check?.error) {
        await this.handleInterrupted(item, idx, check.error);
        return;
      }
      if (check?.bytes !== undefined && check.bytes >= 0) {
        item.bytesReceived = check.bytes;
        if (item.sizeUnknown) {
          item.size = check.bytes;
          delete item.sizeUnknown;
        }
      }
      this.markDone(item, downloadId);
    } finally {
      this.finishing.delete(downloadId);
    }
  }

  private markDone(item: QueueItem, downloadId: number): void {
    this.byDownloadId.delete(downloadId);
    this.activeCount--;
    item.status = "done";
    if (item.sizeUnknown && item.bytesReceived > 0) {
      item.size = item.bytesReceived;
      delete item.sizeUnknown;
    }
    item.bytesReceived = item.size || item.bytesReceived;
    delete item.error;
    this.recordSample();
    this.deps.onItemDone?.(item);
  }

  private async handleInterrupted(item: QueueItem, idx: number, code: string): Promise<void> {
    const oldId = item.downloadId;
    const prevBytes = item.bytesReceived;
    if (oldId !== undefined) {
      this.byDownloadId.delete(oldId);
      await this.deps.downloads.discard(oldId).catch(() => {});
    }
    delete item.downloadId;
    item.bytesReceived = 0;

    // The slot stays taken while the failure is classified, so the batch cannot look finished early.
    const outcome = await this.classify(item, code, prevBytes);
    this.activeCount--;
    switch (outcome.kind) {
      case "retry":
        if (item.attempts < MAX_RETRIES) {
          item.attempts++;
          item.status = "pending";
          item.error = `${outcome.message}; retrying (${item.attempts}/${MAX_RETRIES})`;
          item.notBefore = this.deps.now() + Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (item.attempts - 1));
          if (code === "SERVER_UNAUTHORIZED") this.forceRefresh.add(item.id);
          this.retryIdx.push(idx);
        } else {
          item.status = "failed";
          item.error = `${outcome.message} (gave up after ${MAX_RETRIES} retries)`;
        }
        break;
      case "permanent":
        item.status = "failed";
        item.error = outcome.message;
        if (outcome.pauseReason && this.state.runState === "running") {
          this.state.runState = "paused";
          this.state.pauseReason = outcome.pauseReason;
        }
        break;
      case "quota":
        item.status = "quota";
        item.error = outcome.message;
        break;
      case "disk":
      case "auth":
        item.status = "pending";
        this.retryIdx.push(idx);
        this.state.runState = "paused";
        this.state.pauseReason = outcome.message;
        break;
    }
    await this.tick();
    await this.persist(false);
  }

  private async classify(item: QueueItem, code: string, prevBytes: number): Promise<Outcome & { pauseReason?: string }> {
    if (code.startsWith("NYO_")) return classifyPageCode(code);
    const text = describeError(code);
    if (code === "FILE_NO_SPACE") return { kind: "disk", message: "Disk is full. Free up space, then press Resume." };
    if (code === "USER_CANCELED") {
      const started = this.launchedAt.get(item.id);
      const elapsedMs = started !== undefined ? Math.max(0, this.deps.now() - started) : 0;
      const nextCount = (this.state.fdmInterceptedCount ?? 0) + 1;
      if (isLikelyExternalInterception({ elapsedMs, bytesReceived: prevBytes, externalCancelCount: nextCount })) {
        this.state.fdmInterceptedCount = nextCount;
        return {
          kind: "permanent",
          message: FDM_INTERCEPT_ITEM_ERROR,
          ...(nextCount >= 2 ? { pauseReason: FDM_INTERCEPT_PAUSE } : {}),
        };
      }
      return { kind: "permanent", message: text };
    }
    if (code.startsWith("FILE_") || code === "SERVER_BAD_CONTENT") {
      return { kind: "permanent", message: text };
    }
    if (code === "SERVER_FORBIDDEN") {
      const reason = (await this.deps.probeFailure?.(item).catch(() => null)) ?? null;
      if (reason === "downloadQuotaExceeded") return { kind: "quota", message: "Drive quota hit, retry later" };
      if (reason === "exportSizeLimitExceeded") {
        return { kind: "permanent", message: "Google file is too large to export (10 MB limit)" };
      }
      if (reason === "cannotDownloadFile") return { kind: "permanent", message: "Blocked by owner" };
      if (reason === "notFound") return { kind: "permanent", message: "File not found on Drive" };
      if (reason === "signIn") return { kind: "auth", message: SIGN_IN_PAUSE };
      if (reason === "noAccess") return { kind: "permanent", message: "No access, or the owner turned off downloads for viewers" };
      if (reason && RATE_REASONS.has(reason)) return { kind: "retry", message: "Drive rate limit" };
    }
    return { kind: "retry", message: text };
  }

  private async restartWithoutPenalty(item: QueueItem): Promise<void> {
    const idx = this.state.items.indexOf(item);
    if (item.downloadId !== undefined) {
      this.byDownloadId.delete(item.downloadId);
      await this.deps.downloads.discard(item.downloadId).catch(() => {});
    }
    delete item.downloadId;
    item.status = "pending";
    item.bytesReceived = 0;
    this.activeCount--;
    this.retryIdx.push(idx);
  }

  /**
   * After the service worker restarts, line the queue up with what Chrome actually has:
   * finished downloads become done, live ones keep going, vanished ones are restarted.
   */
  async reconcile(downloads: ChromeDownloadInfo[]): Promise<void> {
    const byId = new Map(downloads.map((d) => [d.id, d]));
    const matchUrl = (item: QueueItem) => downloads.find((d) => urlMentionsFile(d.url, item.id));
    for (const item of this.activeItems(true)) {
      const idx = this.state.items.indexOf(item);
      const d = (item.downloadId !== undefined ? byId.get(item.downloadId) : undefined) ?? matchUrl(item);
      if (!d) {
        await this.restartWithoutPenalty(item);
        continue;
      }
      item.downloadId = d.id;
      this.byDownloadId.set(d.id, idx);
      if (d.state === "complete") await this.finishComplete(item, idx, d.id);
      else if (d.state === "interrupted") await this.handleInterrupted(item, idx, d.error ?? "");
      else item.bytesReceived = d.bytesReceived;
    }
    await this.tick();
    await this.persist(true);
  }

  /**
   * Feed this with bytesReceived from chrome.downloads.search (onChanged does not report bytes).
   * `totalBytes` fills in sizes cookie mode could not see during the scan.
   */
  syncProgress(updates: { id: number; bytesReceived: number; totalBytes?: number }[]): void {
    for (const u of updates) {
      const idx = this.byDownloadId.get(u.id);
      if (idx === undefined) continue;
      const item = this.state.items[idx]!;
      if (item.status !== "active") continue;
      item.bytesReceived = u.bytesReceived;
      if (item.sizeUnknown && u.totalBytes !== undefined && u.totalBytes > 0) {
        item.size = u.totalBytes;
        delete item.sizeUnknown;
      }
    }
    this.recordSample();
    this.dirty = true;
  }

  private recordSample(): void {
    const t = this.deps.now();
    this.samples.push({ t, bytes: this.bytesDone() });
    const cutoff = t - SPEED_WINDOW_MS;
    while (this.samples.length > 2 && this.samples[1]!.t < cutoff) this.samples.shift();
  }

  private bytesDone(): number {
    let n = 0;
    for (const it of this.state.items) {
      if (it.status === "done") n += it.size || it.bytesReceived;
      else if (it.status === "active") n += it.bytesReceived;
    }
    return n;
  }

  private activeItems(includeUnstarted = false): QueueItem[] {
    return this.state.items.filter((it) => it.status === "active" && (includeUnstarted || it.downloadId !== undefined));
  }

  /** When the next backed-off file is due, or null if nothing is waiting. */
  nextWakeAt(): number | null {
    let min: number | null = null;
    for (const idx of this.retryIdx) {
      const it = this.state.items[idx]!;
      if (it.status === "pending" && it.notBefore !== undefined && (min === null || it.notBefore < min)) min = it.notBefore;
    }
    return min;
  }

  private hasPending(): boolean {
    if (this.retryIdx.some((i) => this.state.items[i]!.status === "pending")) return true;
    for (let i = this.cursor; i < this.state.items.length; i++) if (this.state.items[i]!.status === "pending") return true;
    return false;
  }

  private checkFinished(): void {
    if (this.state.runState === "running" && this.activeCount === 0 && !this.hasPending()) {
      this.state.runState = "idle";
      this.state.finishedAt = this.deps.now();
      void this.persist(true);
    }
  }

  /** The most common failure reason among failed files, once it happened REPEATED_FAILURE_MIN times. */
  private repeatedFailure(): RepeatedFailure | undefined {
    const byMessage = new Map<string, number>();
    for (const it of this.state.items) {
      if (it.status !== "failed" || !it.error || it.error === NOT_FOUND_TEXT) continue;
      byMessage.set(it.error, (byMessage.get(it.error) ?? 0) + 1);
    }
    let best: RepeatedFailure | undefined;
    for (const [message, count] of byMessage) if (count >= REPEATED_FAILURE_MIN && count > (best?.count ?? 0)) best = { message, count };
    return best;
  }

  snapshot(): QueueSnapshot {
    const counts: Record<ItemStatus, number> = { pending: 0, active: 0, done: 0, failed: 0, quota: 0, skipped: 0, cancelled: 0 };
    let bytesTotal = 0;
    let bytesDone = 0;
    let remaining = 0;
    let countable = 0;
    let unknownSizes = 0;
    let unknownRemaining = 0;
    let knownCount = 0;
    let filesDone = 0;
    const active: QueueItem[] = [];
    const failed: QueueItem[] = [];
    for (const it of this.state.items) {
      counts[it.status]++;
      if (it.status === "skipped" || it.status === "cancelled") continue;
      countable++;
      bytesTotal += it.size;
      if (it.sizeUnknown) unknownSizes++;
      else knownCount++;
      if (it.status === "done") {
        bytesDone += it.size || it.bytesReceived;
        filesDone++;
      } else if (it.status === "active") {
        bytesDone += it.bytesReceived;
        if (it.sizeUnknown) unknownRemaining++;
        else {
          remaining += Math.max(0, it.size - it.bytesReceived);
          if (it.size > 0) filesDone += Math.min(1, it.bytesReceived / it.size);
        }
        active.push({ ...it });
      } else if (it.status === "pending") {
        if (it.sizeUnknown) unknownRemaining++;
        else remaining += it.size;
      } else if ((it.status === "failed" || it.status === "quota") && failed.length < FAILED_LIST_CAP) failed.push({ ...it });
    }
    let speedBps = 0;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    if (first && last && last.t > first.t) speedBps = Math.max(0, ((last.bytes - first.bytes) / (last.t - first.t)) * 1000);
    // Files whose size is still unknown are counted at the average size of the known ones.
    if (unknownRemaining > 0) remaining = knownCount > 0 ? remaining + unknownRemaining * (bytesTotal / knownCount) : NaN;
    const etaSeconds = this.state.runState === "running" && speedBps > 0 && Number.isFinite(remaining) ? remaining / speedBps : null;
    const percent =
      unknownSizes > 0
        ? countable > 0
          ? Math.min(100, (filesDone / countable) * 100)
          : 0
        : bytesTotal > 0
          ? Math.min(100, (bytesDone / bytesTotal) * 100)
          : countable > 0 && counts.done === countable
            ? 100
            : 0;
    const repeatedFailure = this.state.source === "cookie" ? this.repeatedFailure() : undefined;
    return {
      ...(repeatedFailure ? { repeatedFailure } : {}),
      ...(this.state.fdmInterceptedCount ? { fdmInterceptedCount: this.state.fdmInterceptedCount } : {}),
      ...(this.state.fdmExport ? { fdmExport: this.state.fdmExport } : {}),
      source: this.state.source ?? "api",
      engine: this.state.engine ?? "chrome",
      percent,
      unknownSizes,
      runState: this.state.runState,
      pauseReason: this.state.pauseReason,
      rootName: this.state.rootName,
      counts,
      total: this.state.items.length,
      bytesTotal,
      bytesDone,
      speedBps,
      etaSeconds,
      active,
      failed,
    };
  }

  private async persist(force: boolean): Promise<void> {
    const now = this.deps.now();
    if (!force && now - this.lastSave < SAVE_EVERY_MS) {
      this.dirty = true;
      return;
    }
    this.lastSave = now;
    this.dirty = false;
    await this.deps.storage.save(this.state);
  }

  /** Write any pending changes to storage now. */
  async flush(): Promise<void> {
    if (this.dirty) await this.persist(true);
  }
}

function emptyState(): QueueState {
  return { runState: "idle", rootId: "", rootName: "", parallel: 3, items: [] };
}

function clampParallel(n: number): number {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(MAX_PARALLEL, Math.max(1, v)) : 3;
}
