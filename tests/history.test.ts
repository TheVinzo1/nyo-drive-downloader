import { describe, expect, it } from "vitest";
import {
  FAILED_FILES_CAP,
  HISTORY_MAX_BATCHES,
  batchSummaryLine,
  buildNotification,
  deriveBatchStatus,
  failedItemsOf,
  folderLink,
  mergeBatch,
  notificationKey,
  statusLabel,
  summarizeBatch,
  trimHistory,
  type HistoryBatch,
} from "../src/lib/history";
import type { ItemStatus, QueueItem, QueueState } from "../src/lib/types";

const item = (id: string, status: ItemStatus, size = 1000, extra: Partial<QueueItem> = {}): QueueItem => ({
  id,
  name: `${id}.bin`,
  path: `Root/${id}.bin`,
  size,
  mimeType: "x/y",
  kind: "other",
  mode: "media",
  status,
  attempts: 0,
  bytesReceived: status === "done" ? size : 0,
  ...extra,
});

const state = (items: QueueItem[], extra: Partial<QueueState> = {}): QueueState => ({
  runState: "idle",
  rootId: "rootFolder0001",
  rootName: "Client shoot",
  parallel: 3,
  source: "cookie",
  batchId: "b1",
  startedAt: 1_000,
  finishedAt: 5_000,
  items,
  ...extra,
});

const batch = (extra: Partial<HistoryBatch> = {}): HistoryBatch => ({
  id: "b1",
  rootId: "rootFolder0001",
  rootName: "Client shoot",
  link: "https://drive.google.com/drive/folders/rootFolder0001",
  source: "cookie",
  startedAt: 1_000,
  updatedAt: 5_000,
  status: "completed",
  counts: { pending: 0, active: 0, done: 3, failed: 0, quota: 0, skipped: 0, cancelled: 0 },
  total: 3,
  bytesTotal: 3000,
  bytesDone: 3000,
  unknownSizes: 0,
  errors: [],
  failedFiles: 0,
  ...extra,
});

describe("deriveBatchStatus", () => {
  it("follows the run state while the batch is going", () => {
    expect(deriveBatchStatus(state([item("a", "active")], { runState: "running" }))).toBe("running");
    expect(deriveBatchStatus(state([item("a", "pending")], { runState: "paused" }))).toBe("paused");
    expect(deriveBatchStatus(state([item("a", "pending")], { runState: "paused", interrupted: true }))).toBe("interrupted");
  });

  it("tells finished batches apart", () => {
    expect(deriveBatchStatus(state([item("a", "done"), item("b", "skipped")]))).toBe("completed");
    expect(deriveBatchStatus(state([item("a", "done"), item("b", "failed")]))).toBe("completed-with-errors");
    expect(deriveBatchStatus(state([item("a", "done"), item("b", "quota")]))).toBe("completed-with-errors");
    expect(deriveBatchStatus(state([item("a", "done"), item("b", "cancelled")]))).toBe("cancelled");
  });
});

describe("summarizeBatch", () => {
  it("counts files and bytes, and builds the re-run link", () => {
    const b = summarizeBatch(
      state([item("a", "done", 100), item("b", "done", 200), item("c", "failed", 400, { error: "Network error (gave up after 3 retries)" }), item("d", "skipped", 800)], { authUser: "2", rootResourceKey: "0-key" }),
      undefined,
      9_000,
    );
    expect(b).toMatchObject({ id: "b1", rootName: "Client shoot", source: "cookie", startedAt: 1_000, finishedAt: 5_000, updatedAt: 9_000, status: "completed-with-errors", total: 4, bytesTotal: 700, bytesDone: 300, failedFiles: 1 });
    expect(b.counts).toMatchObject({ done: 2, failed: 1, skipped: 1 });
    expect(b.link).toBe("https://drive.google.com/drive/u/2/folders/rootFolder0001?resourcekey=0-key");
  });

  it("lists the most common errors, without the retry counter", () => {
    const items = [
      ...Array.from({ length: 3 }, (_, i) => item(`n${i}`, "failed", 10, { error: "Network error; retrying (1/3)" })),
      item("q", "quota", 10, { error: "Drive quota hit, retry later" }),
      item("p", "failed", 10, { error: "No access" }),
    ];
    expect(summarizeBatch(state(items), undefined, 1).errors).toEqual([
      { message: "Network error", count: 3 },
      { message: "Drive quota hit, retry later", count: 1 },
      { message: "No access", count: 1 },
    ]);
  });

  it("keeps the notification mark of the earlier record while the batch is finished", () => {
    const prev = batch({ notified: "finished" });
    expect(summarizeBatch(state([item("a", "done")]), prev, 1).notified).toBe("finished");
  });

  it("forgets the notification mark once the batch runs again, so the next finish notifies", () => {
    const prev = batch({ notified: "finished" });
    expect(summarizeBatch(state([item("a", "active")], { runState: "running" }), prev, 1).notified).toBeUndefined();
  });

  it("copes with a batch of 100,000 files quickly", () => {
    const items = Array.from({ length: 100_000 }, (_, i) => item(`f${i}`, i % 10 === 0 ? "failed" : "done", 500, { error: `error ${i % 3}` }));
    const t0 = performance.now();
    const b = summarizeBatch(state(items), undefined, 1);
    expect(performance.now() - t0).toBeLessThan(300);
    expect(b.counts.failed).toBe(10_000);
    expect(b.errors).toHaveLength(3);
  });
});

describe("failedItemsOf", () => {
  it("returns failed and quota files ready to download again, capped", () => {
    const items = [item("a", "done"), item("b", "failed", 5, { error: "x", attempts: 3, downloadId: 9, bytesReceived: 3, notBefore: 5 }), item("c", "quota")];
    const out = failedItemsOf(state(items));
    expect(out.map((i) => i.id)).toEqual(["b", "c"]);
    expect(out[0]).toMatchObject({ status: "pending", attempts: 0, bytesReceived: 0 });
    expect(out[0]).not.toHaveProperty("error");
    expect(out[0]).not.toHaveProperty("downloadId");
    expect(out[0]).not.toHaveProperty("notBefore");
    const many = Array.from({ length: FAILED_FILES_CAP + 50 }, (_, i) => item(`x${i}`, "failed"));
    expect(failedItemsOf(state(many))).toHaveLength(FAILED_FILES_CAP);
  });
});

describe("mergeBatch and trimHistory", () => {
  it("puts new batches first and replaces a batch with the same id", () => {
    const a = batch({ id: "a", startedAt: 1 });
    const b = batch({ id: "b", startedAt: 2 });
    expect(mergeBatch([a], b).map((x) => x.id)).toEqual(["b", "a"]);
    expect(mergeBatch([b, a], { ...a, status: "cancelled" }).map((x) => [x.id, x.status])).toEqual([["b", "completed"], ["a", "cancelled"]]);
  });

  it("keeps only the newest batches and says which ones it dropped", () => {
    const list = Array.from({ length: HISTORY_MAX_BATCHES + 3 }, (_, i) => batch({ id: `b${i}`, startedAt: 1000 - i }));
    const { kept, dropped } = trimHistory(list);
    expect(kept).toHaveLength(HISTORY_MAX_BATCHES);
    expect(dropped).toEqual(["b50", "b51", "b52"]);
    expect(kept[0]!.id).toBe("b0");
  });
});

describe("notifications", () => {
  it("notifies once when a batch finishes, once per stall reason, and never for cancel or restart", () => {
    expect(notificationKey(batch({ status: "completed" }))).toBe("finished");
    expect(notificationKey(batch({ status: "completed-with-errors" }))).toBe("finished");
    expect(notificationKey(batch({ status: "paused", pauseReason: "Disk is full." }))).toBe("paused:Disk is full.");
    expect(notificationKey(batch({ status: "paused" }))).toBeNull();
    expect(notificationKey(batch({ status: "running" }))).toBeNull();
    expect(notificationKey(batch({ status: "cancelled" }))).toBeNull();
    expect(notificationKey(batch({ status: "interrupted", pauseReason: "Chrome restarted" }))).toBeNull();
  });

  it("writes counts for a clean finish", () => {
    const n = buildNotification(batch({ counts: { pending: 0, active: 0, done: 1234, failed: 0, quota: 0, skipped: 5, cancelled: 0 }, total: 1239, bytesDone: 3 * 1024 ** 3 }));
    expect(n.title).toBe("Download finished: Client shoot");
    expect(n.message).toBe("1,234 files downloaded (3.0 GB). 5 already on disk, skipped.");
  });

  it("says how many failed and where to retry", () => {
    const n = buildNotification(batch({ status: "completed-with-errors", counts: { pending: 0, active: 0, done: 980, failed: 15, quota: 5, skipped: 0, cancelled: 0 }, bytesDone: 1024 ** 3 }));
    expect(n.title).toBe("Download finished with errors: Client shoot");
    expect(n.message).toBe("980 files downloaded (1.0 GB), 20 failed. Open Nyo Drive Assistant and press Retry failed.");
  });

  it("explains a stalled batch with the reason", () => {
    const n = buildNotification(batch({ status: "paused", pauseReason: "Disk is full. Free up space, then press Resume.", counts: { pending: 40, active: 0, done: 10, failed: 0, quota: 0, skipped: 0, cancelled: 0 } }));
    expect(n.title).toBe("Download paused: Client shoot");
    expect(n.message).toBe("10 files downloaded, 40 waiting. Disk is full. Free up space, then press Resume.");
  });

  it("uses singular words for one file", () => {
    expect(buildNotification(batch({ counts: { pending: 0, active: 0, done: 1, failed: 0, quota: 0, skipped: 0, cancelled: 0 }, bytesDone: 2048 })).message).toBe("1 file downloaded (2.0 KB).");
  });
});

describe("display helpers", () => {
  it("labels each status for people", () => {
    expect(statusLabel("completed")).toBe("Finished");
    expect(statusLabel("completed-with-errors")).toBe("Finished with errors");
    expect(statusLabel("interrupted")).toBe("Interrupted");
    expect(statusLabel("cancelled")).toBe("Cancelled");
  });

  it("summarises counts and size in one line", () => {
    expect(batchSummaryLine(batch({ counts: { pending: 0, active: 0, done: 3, failed: 2, quota: 0, skipped: 1, cancelled: 0 }, total: 6, bytesTotal: 3000 }))).toBe("3 of 6 files · 2 failed · 1 skipped · 2.9 KB");
    expect(batchSummaryLine(batch({ unknownSizes: 4, bytesTotal: 0, bytesDone: 0 }))).toBe("3 of 3 files · size unknown");
  });

  it("builds a folder link that keeps the account and resource key", () => {
    expect(folderLink("abc1234567")).toBe("https://drive.google.com/drive/folders/abc1234567");
    expect(folderLink("abc1234567", "1")).toBe("https://drive.google.com/drive/u/1/folders/abc1234567");
    expect(folderLink("abc1234567", undefined, "0-k")).toBe("https://drive.google.com/drive/folders/abc1234567?resourcekey=0-k");
  });
});
