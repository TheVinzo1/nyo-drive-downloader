import { beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadQueue, MAX_RETRIES, type DownloadsPort, type QueueDeps, type QueueStorage } from "../src/lib/queue";
import type { QueueItem, QueueState } from "../src/lib/types";

const SECRET = "SECRET-ACCESS-TOKEN-123";

function item(id: string, size = 1000, extra: Partial<QueueItem> = {}): QueueItem {
  return {
    id,
    name: `${id}.bin`,
    path: `Root/${id}.bin`,
    size,
    mimeType: "application/octet-stream",
    kind: "other",
    mode: "media",
    status: "pending",
    attempts: 0,
    bytesReceived: 0,
    ...extra,
  };
}

function setup(opts: { probe?: QueueDeps["probeFailure"] } = {}) {
  let now = 1_000_000;
  let nextId = 1;
  const started: { downloadId: number; itemId: string; token: string }[] = [];
  const downloads = {
    start: vi.fn(async (it: QueueItem, token: string) => {
      const downloadId = nextId++;
      started.push({ downloadId, itemId: it.id, token });
      return downloadId;
    }),
    pause: vi.fn(async (_id: number) => {}),
    resume: vi.fn(async (_id: number) => {}),
    cancel: vi.fn(async (_id: number) => {}),
    discard: vi.fn(async (_id: number) => {}),
  } satisfies DownloadsPort;
  let saved: QueueState | null = null;
  const storage: QueueStorage = {
    load: async () => (saved ? (JSON.parse(JSON.stringify(saved)) as QueueState) : null),
    save: async (s) => {
      saved = JSON.parse(JSON.stringify(s));
    },
  };
  const getToken = vi.fn(async (_force?: boolean, _interactive?: boolean) => SECRET);
  const done: string[] = [];
  const deps: QueueDeps = {
    storage,
    downloads,
    getToken,
    now: () => now,
    probeFailure: opts.probe,
    onItemDone: (i) => void done.push(i.id),
  };
  const q = new DownloadQueue(deps);
  return {
    q,
    deps,
    downloads,
    getToken,
    started,
    done,
    advance: (ms: number) => void (now += ms),
    saved: () => saved,
    idOf: (itemId: string) => started.filter((s) => s.itemId === itemId).at(-1)!.downloadId,
    complete: (itemId: string) => q.onChanged({ id: started.filter((s) => s.itemId === itemId).at(-1)!.downloadId, state: "complete" }),
    fail: (itemId: string, error: string) =>
      q.onChanged({ id: started.filter((s) => s.itemId === itemId).at(-1)!.downloadId, state: "interrupted", error }),
  };
}

const meta = { rootId: "root", rootName: "Root", parallel: 3 };
const status = (q: DownloadQueue, id: string) => q.getState().items.find((i) => i.id === id)!.status;

describe("DownloadQueue basics", () => {
  it("starts at most `parallel` downloads and fills slots as files finish", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c", "d", "e"].map((id) => item(id)), meta);
    await t.q.start();
    expect(t.started.map((s) => s.itemId)).toEqual(["a", "b", "c"]);

    await t.complete("a");
    expect(t.started.map((s) => s.itemId)).toEqual(["a", "b", "c", "d"]);
    await t.complete("b");
    await t.complete("c");
    await t.complete("d");
    await t.complete("e");
    const snap = t.q.snapshot();
    expect(snap.counts.done).toBe(5);
    expect(snap.runState).toBe("idle");
    expect(t.done).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("respects a parallel setting of 1 and clamps to 1..8", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c"].map((id) => item(id)), { ...meta, parallel: 1 });
    await t.q.start();
    expect(t.started).toHaveLength(1);
    t.q.setParallel(99);
    expect(t.q.getState().parallel).toBe(8);
    t.q.setParallel(0);
    expect(t.q.getState().parallel).toBe(1);
  });

  it("asks for a fresh token before every single file and never stores it", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c", "d"].map((id) => item(id)), meta);
    await t.q.start();
    await t.complete("a");
    expect(t.getToken).toHaveBeenCalledTimes(4);
    expect(t.started.every((s) => s.token === SECRET)).toBe(true);
    await t.q.flush();
    expect(JSON.stringify(t.saved())).not.toContain(SECRET);
    expect(JSON.stringify(t.q.getState())).not.toContain(SECRET);
    expect(JSON.stringify(t.q.snapshot())).not.toContain(SECRET);
  });

  it("does not start items that were pre-marked skipped", async () => {
    const t = setup();
    t.q.enqueue([item("a"), item("b", 5, { status: "skipped", note: "already downloaded" })], meta);
    await t.q.start();
    expect(t.started.map((s) => s.itemId)).toEqual(["a"]);
    await t.complete("a");
    expect(t.q.snapshot().runState).toBe("idle");
    expect(t.q.snapshot().counts.skipped).toBe(1);
  });

  it("updates bytes from syncProgress and reports speed and ETA", async () => {
    const t = setup();
    t.q.enqueue([item("a", 10_000), item("b", 10_000)], { ...meta, parallel: 2 });
    await t.q.start();
    t.q.syncProgress([{ id: t.idOf("a"), bytesReceived: 0 }]);
    t.advance(2000);
    t.q.syncProgress([
      { id: t.idOf("a"), bytesReceived: 2000 },
      { id: t.idOf("b"), bytesReceived: 2000 },
    ]);
    const s = t.q.snapshot();
    expect(s.bytesTotal).toBe(20_000);
    expect(s.bytesDone).toBe(4000);
    expect(s.speedBps).toBeCloseTo(2000, -1);
    expect(s.etaSeconds).toBeCloseTo(8, 0);
    expect(s.active).toHaveLength(2);
  });
});

describe("pause / resume / cancel", () => {
  it("pause stops new downloads and pauses the running ones; resume continues", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c", "d"].map((id) => item(id)), { ...meta, parallel: 2 });
    await t.q.start();
    await t.q.pause();
    expect(t.q.snapshot().runState).toBe("paused");
    expect(t.downloads.pause).toHaveBeenCalledTimes(2);

    await t.complete("a"); // finishes while paused
    expect(t.started).toHaveLength(2); // nothing new starts while paused

    await t.q.resume();
    expect(t.q.snapshot().runState).toBe("running");
    expect(t.downloads.resume).toHaveBeenCalledWith(t.idOf("b"));
    expect(t.started.map((s) => s.itemId)).toEqual(["a", "b", "c"]);
  });

  it("restarts a file with a new token when Chrome cannot resume it", async () => {
    const t = setup();
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.q.pause();
    t.downloads.resume.mockRejectedValueOnce(new Error("Download must be in progress"));
    await t.q.resume();
    expect(t.started.map((s) => s.itemId)).toEqual(["a", "a"]);
    expect(t.getToken).toHaveBeenCalledTimes(2);
    expect(t.q.getState().items[0]!.attempts).toBe(0); // not counted as a failure
    expect(t.downloads.discard).toHaveBeenCalledTimes(1);
  });

  it("cancel stops everything and marks the rest cancelled", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c", "d"].map((id) => item(id)), { ...meta, parallel: 2 });
    await t.q.start();
    await t.complete("a");
    await t.q.cancel();
    const s = t.q.snapshot();
    expect(s.runState).toBe("idle");
    expect(s.counts.done).toBe(1);
    expect(s.counts.cancelled).toBe(3);
    expect(t.downloads.cancel).toHaveBeenCalled();
    await t.q.tick();
    expect(t.started).toHaveLength(3);
  });
});

describe("retry", () => {
  it("retries an interrupted file after a backoff, with a new token, restarting that file", async () => {
    const t = setup();
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.fail("a", "NETWORK_FAILED");

    expect(status(t.q, "a")).toBe("pending");
    expect(t.downloads.discard).toHaveBeenCalledTimes(1);
    expect(t.started).toHaveLength(1); // waiting for the backoff
    expect(t.q.nextWakeAt()).toBeGreaterThan(1_000_000);

    await t.q.tick(); // too early
    expect(t.started).toHaveLength(1);

    t.advance(60_000);
    await t.q.tick();
    expect(t.started).toHaveLength(2);
    expect(t.getToken).toHaveBeenCalledTimes(2);
    await t.complete("a");
    expect(t.q.snapshot().counts.done).toBe(1);
    expect(t.q.getState().items[0]!.error).toBeUndefined();
  });

  it(`gives up after ${MAX_RETRIES} retries and lists the file as failed`, async () => {
    const t = setup();
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 1 });
    await t.q.start();
    for (let i = 0; i < MAX_RETRIES + 1; i++) {
      await t.fail("a", "NETWORK_TIMEOUT");
      if (i === 0) await t.complete("b"); // b used the free slot while a waited
      t.advance(120_000);
      await t.q.tick();
    }
    expect(status(t.q, "a")).toBe("failed");
    expect(t.started.filter((s) => s.itemId === "a")).toHaveLength(MAX_RETRIES + 1);
    expect(t.q.getState().items[0]!.error).toMatch(/network/i);
    // the queue moved on to the next file
    expect(t.started.some((s) => s.itemId === "b")).toBe(true);
    expect(t.q.snapshot().failed.map((i) => i.id)).toEqual(["a"]);
  });

  it("forces a token refresh after an authorization failure", async () => {
    const t = setup();
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.fail("a", "SERVER_UNAUTHORIZED");
    t.advance(60_000);
    await t.q.tick();
    expect(t.getToken).toHaveBeenLastCalledWith(true, false);
  });

  it("retryFailed puts failed files back in the queue with fresh attempts", async () => {
    const t = setup();
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.fail("a", "SERVER_BAD_CONTENT"); // permanent: file missing
    expect(status(t.q, "a")).toBe("failed");
    expect(t.q.snapshot().runState).toBe("idle");

    await t.q.retryFailed();
    expect(t.q.snapshot().runState).toBe("running");
    expect(t.started).toHaveLength(2);
    expect(t.q.getState().items[0]!.attempts).toBe(0);
    await t.complete("a");
    expect(t.q.snapshot().counts.done).toBe(1);
  });

  it("fails immediately (no retries) when Chrome refuses to start the download", async () => {
    const t = setup();
    t.downloads.start.mockRejectedValueOnce(new Error("Chrome refused the download: Invalid filename"));
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 1 });
    await t.q.start();
    expect(status(t.q, "a")).toBe("failed");
    expect(t.q.getState().items[0]!.error).toMatch(/invalid filename/i);
    expect(t.started.map((s) => s.itemId)).toEqual(["b"]);
  });

  it("fails a file with USER_CANCELED without retrying", async () => {
    const t = setup();
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.fail("a", "USER_CANCELED");
    expect(status(t.q, "a")).toBe("failed");
    expect(t.started).toHaveLength(1);
  });
});

describe("Drive error reasons", () => {
  it("marks downloadQuotaExceeded as quota and keeps going with the others", async () => {
    const t = setup({ probe: async () => "downloadQuotaExceeded" });
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 1 });
    await t.q.start();
    await t.fail("a", "SERVER_FORBIDDEN");
    expect(status(t.q, "a")).toBe("quota");
    expect(t.q.getState().items[0]!.error).toMatch(/quota.*later/i);
    expect(t.started.map((s) => s.itemId)).toEqual(["a", "b"]);
    await t.complete("b");
    expect(t.q.snapshot().counts).toMatchObject({ quota: 1, done: 1 });
    expect(t.q.snapshot().runState).toBe("idle");

    await t.q.retryFailed(); // quota files are retried too
    expect(t.started.filter((s) => s.itemId === "a")).toHaveLength(2);
  });

  it("does not call the batch finished, or free the slot, while a failure is still being checked", async () => {
    let release!: (reason: string) => void;
    const t = setup({ probe: () => new Promise((r) => (release = r)) });
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 1 });
    await t.q.start();
    const failing = t.fail("a", "SERVER_FORBIDDEN");
    await new Promise((r) => setTimeout(r, 0));
    await t.q.tick();
    expect(t.q.snapshot().runState).toBe("running");
    expect(t.started.map((s) => s.itemId)).toEqual(["a"]);
    release("downloadQuotaExceeded");
    await failing;
    expect(t.started.map((s) => s.itemId)).toEqual(["a", "b"]);
  });

  it("treats rate limits as retryable and export-size errors as permanent", async () => {
    const reasons = ["userRateLimitExceeded", "exportSizeLimitExceeded"];
    const t = setup({ probe: async () => reasons.shift() ?? null });
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 2 });
    await t.q.start();
    await t.fail("a", "SERVER_FORBIDDEN");
    await t.fail("b", "SERVER_FORBIDDEN");
    expect(status(t.q, "a")).toBe("pending");
    expect(status(t.q, "b")).toBe("failed");
    expect(t.q.getState().items[1]!.error).toMatch(/10 MB/);
  });

  it("pauses the whole queue when the disk is full, without losing the file", async () => {
    const t = setup();
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 1 });
    await t.q.start();
    await t.fail("a", "FILE_NO_SPACE");
    expect(t.q.snapshot().runState).toBe("paused");
    expect(t.q.snapshot().pauseReason).toMatch(/disk is full/i);
    expect(status(t.q, "a")).toBe("pending");
    expect(t.q.getState().items[0]!.attempts).toBe(0);
    await t.q.tick();
    expect(t.started).toHaveLength(1);
  });
});

describe("big batches", () => {
  it("handles 100,000 files without slowing down per file", async () => {
    const t = setup();
    const items = Array.from({ length: 100_000 }, (_, i) => item(`f${i}`, 10));
    t.q.enqueue(items, { ...meta, parallel: 8 });
    await t.q.start();
    const started = Date.now();
    for (let i = 0; i < 2000; i++) await t.complete(`f${i}`);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(t.q.snapshot().counts.done).toBe(2000);
    expect(t.started).toHaveLength(2008);
  });
});

describe("persistence and reconcile", () => {
  it("persists state so a restarted service worker can continue", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c"].map((id) => item(id)), { ...meta, parallel: 1 });
    await t.q.start();
    await t.complete("a");
    await t.q.flush();

    const t2 = setup();
    t2.deps.storage.save(t.saved()!);
    const q2 = new DownloadQueue(t2.deps);
    await q2.load();
    expect(q2.snapshot().counts.done).toBe(1);
    expect(q2.snapshot().runState).toBe("running");
  });

  it("reconcile marks finished downloads done, keeps live ones, and restarts vanished ones", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c", "d"].map((id) => item(id)), { ...meta, parallel: 3 });
    await t.q.start();
    const [ia, ib] = [t.idOf("a"), t.idOf("b")];
    const urlOf = (id: string) => `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`;
    await t.q.reconcile([
      { id: ia, state: "complete", bytesReceived: 1000, url: urlOf("a") },
      { id: ib, state: "in_progress", bytesReceived: 400, url: urlOf("b") },
      // c's download is gone from Chrome's list
    ]);
    expect(status(t.q, "a")).toBe("done");
    expect(status(t.q, "b")).toBe("active");
    expect(t.q.getState().items[1]!.bytesReceived).toBe(400);
    expect(status(t.q, "c")).toBe("active"); // restarted right away, slot was free
    expect(t.started.filter((s) => s.itemId === "c")).toHaveLength(2);
  });
});
