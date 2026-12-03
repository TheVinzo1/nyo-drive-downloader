import { formatBytes } from "./format";
import type { ConnectionMode, ItemStatus, QueueItem, QueueState } from "./types";

/** Newest batches kept in the history; older ones are forgotten, and so are their failed-file lists. */
export const HISTORY_MAX_BATCHES = 50;
/** Failed files kept per batch for "Retry failed" (the counts and error summary are always complete). */
export const FAILED_FILES_CAP = 500;
const ERROR_SUMMARY_MAX = 5;

export type BatchStatus = "running" | "paused" | "interrupted" | "completed" | "completed-with-errors" | "cancelled";

export interface HistoryBatch {
  id: string;
  rootId: string;
  rootName: string;
  /** Opens this folder again (account and resource key included), for "Re-run". */
  link: string;
  source: ConnectionMode;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  status: BatchStatus;
  pauseReason?: string;
  counts: Record<ItemStatus, number>;
  total: number;
  /** Bytes of the files that were queued (known sizes only). */
  bytesTotal: number;
  bytesDone: number;
  unknownSizes: number;
  /** The most common failure reasons. */
  errors: { message: string; count: number }[];
  /** How many failed files can be retried from the history (capped). */
  failedFiles: number;
  /** Which notification was already shown for this batch, so each event notifies once. */
  notified?: string;
  retryOf?: string;
}

export function folderLink(rootId: string, authUser?: string, resourceKey?: string): string {
  const base = `https://drive.google.com/drive/${authUser ? `u/${authUser}/` : ""}folders/${rootId}`;
  return resourceKey ? `${base}?resourcekey=${encodeURIComponent(resourceKey)}` : base;
}

export function deriveBatchStatus(s: QueueState): BatchStatus {
  if (s.runState === "running") return "running";
  if (s.runState === "paused") return s.interrupted ? "interrupted" : "paused";
  let cancelled = 0;
  let bad = 0;
  for (const it of s.items) {
    if (it.status === "cancelled") cancelled++;
    else if (it.status === "failed" || it.status === "quota") bad++;
  }
  if (cancelled > 0) return "cancelled";
  return bad > 0 ? "completed-with-errors" : "completed";
}

const cleanError = (e: string) => e.replace(/;? ?retrying \(\d+\/\d+\)$/, "").replace(/ \(gave up after \d+ retries\)$/, "");

export function summarizeBatch(s: QueueState, prev: HistoryBatch | undefined, now: number): HistoryBatch {
  const counts: Record<ItemStatus, number> = { pending: 0, active: 0, done: 0, failed: 0, quota: 0, skipped: 0, cancelled: 0 };
  let bytesTotal = 0;
  let bytesDone = 0;
  let unknownSizes = 0;
  const errors = new Map<string, number>();
  for (const it of s.items) {
    counts[it.status]++;
    if (it.status === "skipped" || it.status === "cancelled") continue;
    bytesTotal += it.size;
    if (it.sizeUnknown) unknownSizes++;
    if (it.status === "done") bytesDone += it.size || it.bytesReceived;
    else if (it.status === "active") bytesDone += it.bytesReceived;
    else if ((it.status === "failed" || it.status === "quota") && it.error) {
      const msg = cleanError(it.error);
      errors.set(msg, (errors.get(msg) ?? 0) + 1);
    }
  }
  const status = deriveBatchStatus(s);
  const out: HistoryBatch = {
    id: s.batchId ?? "",
    rootId: s.rootId,
    rootName: s.rootName,
    link: folderLink(s.rootId, s.authUser, s.rootResourceKey),
    source: s.source ?? "api",
    startedAt: s.startedAt ?? prev?.startedAt ?? now,
    updatedAt: now,
    status,
    counts,
    total: s.items.length,
    bytesTotal,
    bytesDone,
    unknownSizes,
    errors: [...errors].sort((a, b) => b[1] - a[1]).slice(0, ERROR_SUMMARY_MAX).map(([message, count]) => ({ message, count })),
    failedFiles: Math.min(FAILED_FILES_CAP, counts.failed + counts.quota),
  };
  if (s.finishedAt !== undefined && s.runState === "idle") out.finishedAt = s.finishedAt;
  if (s.runState === "paused" && s.pauseReason) out.pauseReason = s.pauseReason;
  if (s.retryOf) out.retryOf = s.retryOf;
  if (prev?.notified && status !== "running") out.notified = prev.notified;
  return out;
}

/** Failed files, reset so a new batch can download them again. */
export function failedItemsOf(s: QueueState): QueueItem[] {
  const out: QueueItem[] = [];
  for (const it of s.items) {
    if (it.status !== "failed" && it.status !== "quota") continue;
    const copy: QueueItem = { ...it, status: "pending", attempts: 0, bytesReceived: 0 };
    delete copy.error;
    delete copy.downloadId;
    delete copy.notBefore;
    delete copy.note;
    out.push(copy);
    if (out.length >= FAILED_FILES_CAP) break;
  }
  return out;
}

export function mergeBatch(list: HistoryBatch[], batch: HistoryBatch): HistoryBatch[] {
  const i = list.findIndex((b) => b.id === batch.id);
  if (i >= 0) {
    const next = list.slice();
    next[i] = batch;
    return next;
  }
  return [batch, ...list].sort((a, b) => b.startedAt - a.startedAt);
}

export function trimHistory(list: HistoryBatch[]): { kept: HistoryBatch[]; dropped: string[] } {
  const sorted = list.slice().sort((a, b) => b.startedAt - a.startedAt);
  return { kept: sorted.slice(0, HISTORY_MAX_BATCHES), dropped: sorted.slice(HISTORY_MAX_BATCHES).map((b) => b.id) };
}

/** Which notification this batch state deserves, or null. A finish, or a stall with a reason, notifies once. */
export function notificationKey(b: HistoryBatch): string | null {
  if (b.status === "completed" || b.status === "completed-with-errors") return "finished";
  if (b.status === "paused" && b.pauseReason) return `paused:${b.pauseReason}`;
  return null;
}

const files = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;

export function buildNotification(b: HistoryBatch): { title: string; message: string } {
  const bad = b.counts.failed + b.counts.quota;
  const size = b.bytesDone > 0 ? ` (${formatBytes(b.bytesDone)})` : "";
  if (b.status === "paused") {
    return {
      title: `Download paused: ${b.rootName}`,
      message: `${files(b.counts.done)} downloaded, ${b.counts.pending + b.counts.active} waiting. ${b.pauseReason ?? ""}`.trim(),
    };
  }
  if (bad > 0) {
    return {
      title: `Download finished with errors: ${b.rootName}`,
      message: `${files(b.counts.done)} downloaded${size}, ${bad.toLocaleString("en-US")} failed. Open Nyo Drive Assistant and press Retry failed.`,
    };
  }
  const skipped = b.counts.skipped > 0 ? ` ${b.counts.skipped.toLocaleString("en-US")} already on disk, skipped.` : "";
  return { title: `Download finished: ${b.rootName}`, message: `${files(b.counts.done)} downloaded${size}.${skipped}` };
}

const STATUS_LABEL: Record<BatchStatus, string> = {
  running: "Downloading",
  paused: "Paused",
  interrupted: "Interrupted",
  completed: "Finished",
  "completed-with-errors": "Finished with errors",
  cancelled: "Cancelled",
};

export const statusLabel = (s: BatchStatus): string => STATUS_LABEL[s];

export function batchSummaryLine(b: HistoryBatch): string {
  const bad = b.counts.failed + b.counts.quota;
  const parts = [`${b.counts.done.toLocaleString("en-US")} of ${files(b.total)}`];
  if (bad > 0) parts.push(`${bad.toLocaleString("en-US")} failed`);
  if (b.counts.skipped > 0) parts.push(`${b.counts.skipped.toLocaleString("en-US")} skipped`);
  if (b.unknownSizes > 0) parts.push(b.bytesTotal > 0 ? `${formatBytes(b.bytesTotal)} + ${b.unknownSizes.toLocaleString("en-US")} unknown size` : "size unknown");
  else parts.push(formatBytes(b.bytesTotal));
  return parts.join(" · ");
}
