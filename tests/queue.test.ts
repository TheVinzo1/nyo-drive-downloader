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

function setup(opts: { probe?: QueueDeps["probeFailure"]; check?: QueueDeps["checkComplete"] } = {}) {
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
    checkComplete: opts.check,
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

describe("cookie mode: unknown sizes", () => {
  const unknown = (id: string) => item(id, 0, { sizeUnknown: true });

  it("learns a file's size from Chrome once the download starts", async () => {
    const t = setup();
    t.q.enqueue([unknown("a"), unknown("b")], { ...meta, parallel: 1 });
    await t.q.start();
    expect(t.q.snapshot().unknownSizes).toBe(2);
    t.q.syncProgress([{ id: t.idOf("a"), bytesReceived: 100, totalBytes: 400 }]);
    const a = t.q.getState().items[0]!;
    expect(a.size).toBe(400);
    expect(a.sizeUnknown).toBeUndefined();
    expect(t.q.snapshot().unknownSizes).toBe(1);
  });

  it("measures progress by files when some sizes are unknown", async () => {
    const t = setup();
    t.q.enqueue([unknown("a"), unknown("b"), unknown("c"), unknown("d")], { ...meta, parallel: 2 });
    await t.q.start();
    await t.complete("a");
    t.q.syncProgress([{ id: t.idOf("b"), bytesReceived: 50, totalBytes: 100 }]);
    const s = t.q.snapshot();
    // a done (1) + b half done (0.5) out of 4 files
    expect(s.percent).toBeCloseTo(37.5, 5);
    expect(s.bytesDone).toBeGreaterThan(0);
  });

  it("measures progress by bytes when every size is known", async () => {
    const t = setup();
    t.q.enqueue([item("a", 300), item("b", 100)], { ...meta, parallel: 2 });
    await t.q.start();
    await t.complete("b");
    expect(t.q.snapshot().percent).toBeCloseTo(25, 5);
  });

  it("forgets the size of a web page Chrome got first, and keeps the real file's size (real Drive, Dec 2026)", async () => {
    // First attempt: Drive's 2,606-byte virus-scan page. Second attempt: the 274 MB video.
    let attempt = 0;
    const t = setup({ check: async () => (++attempt === 1 ? { error: "NYO_VIRUS_SCAN" } : { bytes: 274_013_746 }) });
    t.q.enqueue([unknown("a")], meta);
    await t.q.start();
    t.q.syncProgress([{ id: t.idOf("a"), bytesReceived: 2606, totalBytes: 2606 }]);
    await t.complete("a");
    const a = t.q.getState().items[0]!;
    expect(a).toMatchObject({ status: "pending", size: 0, sizeUnknown: true });
    t.advance(60_000);
    await t.q.tick();
    t.q.syncProgress([{ id: t.idOf("a"), bytesReceived: 1000, totalBytes: 0 }]);
    await t.complete("a");
    expect(t.q.getState().items[0]).toMatchObject({ status: "done", size: 274_013_746 });
    expect(t.q.snapshot().bytesTotal).toBe(274_013_746);
  });

  it("Retry failed also forgets a size learned from the failed attempt", async () => {
    const t = setup({ probe: async () => null });
    t.q.enqueue([unknown("a")], meta);
    await t.q.start();
    t.q.syncProgress([{ id: t.idOf("a"), bytesReceived: 2606, totalBytes: 2606 }]);
    await t.fail("a", "USER_CANCELED");
    expect(status(t.q, "a")).toBe("failed");
    await t.q.retryFailed();
    expect(t.q.getState().items[0]).toMatchObject({ size: 0, sizeUnknown: true });
  });

  it("records the final size reported by the completion check", async () => {
    const t = setup({ check: async () => ({ bytes: 777 }) });
    t.q.enqueue([unknown("a")], meta);
    await t.q.start();
    await t.complete("a");
    expect(t.q.getState().items[0]).toMatchObject({ status: "done", size: 777, bytesReceived: 777 });
    expect(t.q.snapshot().percent).toBe(100);
  });
});

describe("cookie mode: Drive sent a web page instead of the file", () => {
  it("pauses the queue with sign-in advice and removes the bad file", async () => {
    const t = setup({ check: async () => ({ error: "NYO_SIGN_IN" }) });
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 1 });
    await t.q.start();
    await t.complete("a");
    expect(t.q.snapshot().runState).toBe("paused");
    expect(t.q.snapshot().pauseReason).toMatch(/sign in/i);
    expect(t.q.snapshot().pauseReason).toMatch(/API mode/i);
    expect(status(t.q, "a")).toBe("pending");
    expect(t.downloads.discard).toHaveBeenCalledWith(t.idOf("a"));
    expect(t.done).toEqual([]);
  });

  it("retries after a virus-scan page and counts it as an attempt", async () => {
    const t = setup({
      check: async (it) => {
        it.downloadUrl = "https://drive.usercontent.google.com/download?id=a&confirm=t&uuid=u";
        return { error: "NYO_VIRUS_SCAN" };
      },
    });
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.complete("a");
    expect(status(t.q, "a")).toBe("pending");
    expect(t.q.getState().items[0]).toMatchObject({ attempts: 1, downloadUrl: expect.stringContaining("uuid=u") });
  });

  it("marks quota pages as quota and other web pages as failed", async () => {
    const codes = ["NYO_QUOTA", "NYO_WEB_PAGE:Something new"];
    const t = setup({ check: async () => ({ error: codes.shift()! }) });
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 2 });
    await t.q.start();
    await t.complete("a");
    await t.complete("b");
    expect(status(t.q, "a")).toBe("quota");
    expect(status(t.q, "b")).toBe("failed");
    expect(t.q.getState().items[1]!.error).toMatch(/web page.*Something new/);
  });

  it("handles a completion reported twice only once", async () => {
    let calls = 0;
    const t = setup({
      check: async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 5));
        return null;
      },
    });
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 1 });
    await t.q.start();
    await Promise.all([t.complete("a"), t.complete("a")]);
    expect(calls).toBe(1);
    expect(t.q.snapshot().counts.done).toBe(1);
    expect(t.started.map((s) => s.itemId)).toEqual(["a", "b"]);
  });

  it("suggests API mode after three failures of the same kind in cookie mode", async () => {
    const t = setup({ check: async () => ({ error: "NYO_WEB_PAGE:Drive" }) });
    t.q.enqueue([item("a"), item("b"), item("c"), item("d")], { ...meta, parallel: 4, source: "cookie" });
    await t.q.start();
    await t.complete("a");
    await t.complete("b");
    expect(t.q.snapshot().repeatedFailure).toBeUndefined();
    await t.complete("c");
    expect(t.q.snapshot().repeatedFailure).toEqual({ message: expect.stringMatching(/web page/), count: 3 });
  });

  it("does not suggest API mode for quota, not-found files, or in API mode", async () => {
    const quota = setup({ check: async () => ({ error: "NYO_QUOTA" }) });
    quota.q.enqueue([item("a"), item("b"), item("c")], { ...meta, parallel: 3, source: "cookie" });
    await quota.q.start();
    for (const id of ["a", "b", "c"]) await quota.complete(id);
    expect(quota.q.snapshot().repeatedFailure).toBeUndefined();

    const gone = setup({ check: async () => ({ error: "NYO_NOT_FOUND" }) });
    gone.q.enqueue([item("a"), item("b"), item("c")], { ...meta, parallel: 3, source: "cookie" });
    await gone.q.start();
    for (const id of ["a", "b", "c"]) await gone.complete(id);
    expect(gone.q.snapshot().repeatedFailure).toBeUndefined();

    const api = setup({ check: async () => ({ error: "NYO_WEB_PAGE:Drive" }) });
    api.q.enqueue([item("a"), item("b"), item("c")], { ...meta, parallel: 3, source: "api" });
    await api.q.start();
    for (const id of ["a", "b", "c"]) await api.complete(id);
    expect(api.q.snapshot().repeatedFailure).toBeUndefined();
  });

  it("pauses on a sign-in probe result and fails on no access", async () => {
    const reasons = ["signIn", "noAccess"];
    const t = setup({ probe: async () => reasons.shift() ?? null });
    t.q.enqueue([item("a"), item("b")], { ...meta, parallel: 2 });
    await t.q.start();
    await t.fail("b", "SERVER_FORBIDDEN");
    expect(t.q.snapshot().runState).toBe("paused");
    await t.fail("a", "SERVER_FORBIDDEN");
    expect(status(t.q, "a")).toBe("failed");
    expect(t.q.getState().items[0]!.error).toMatch(/no access/i);
  });
});

describe("persistence and reconcile", () => {
  it("reconcile finds cookie-mode downloads by their usercontent and docs links", async () => {
    const t = setup();
    t.q.enqueue([item("fileA"), item("docB", 0, { mode: "export" })], { ...meta, parallel: 2 });
    await t.q.start();
    const fresh = setup();
    fresh.deps.storage.save(JSON.parse(JSON.stringify(t.q.getState())));
    const q2 = new DownloadQueue(fresh.deps);
    await q2.load();
    q2.getState().items.forEach((i) => delete i.downloadId);
    await q2.reconcile([
      { id: 501, state: "complete", bytesReceived: 1000, url: "https://drive.usercontent.google.com/download?id=fileA&export=download&confirm=t" },
      { id: 502, state: "in_progress", bytesReceived: 10, url: "https://docs.google.com/document/d/docB/export?format=pdf" },
    ]);
    expect(q2.getState().items.map((i) => i.status)).toEqual(["done", "active"]);
    expect(fresh.started).toHaveLength(0);
  });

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

  // A service worker restart while a web page was being handled left the item "active" on a download
  // Chrome still listed as complete; reconcile used to mark it done although the file was deleted.
  it("reconcile runs the completion check, so a web page saved as the file is not counted as done", async () => {
    const t = setup();
    t.q.enqueue([item("big"), item("ok")], { ...meta, parallel: 2 });
    await t.q.start();
    const [big, ok] = [t.idOf("big"), t.idOf("ok")];
    const fresh = setup({
      check: async (it) => (it.id === "big" ? { error: "NYO_VIRUS_SCAN" } : { bytes: 1000 }),
    });
    fresh.deps.storage.save(JSON.parse(JSON.stringify(t.q.getState())));
    const q2 = new DownloadQueue(fresh.deps);
    await q2.load();
    await q2.reconcile([
      { id: big, state: "complete", bytesReceived: 900, url: "https://drive.usercontent.google.com/download?id=big&export=download&confirm=t" },
      { id: ok, state: "complete", bytesReceived: 1000, url: "https://drive.usercontent.google.com/download?id=ok&export=download&confirm=t" },
    ]);
    expect(status(q2, "big")).toBe("pending");
    expect(q2.getState().items[0]!.error).toMatch(/virus-scan/);
    expect(status(q2, "ok")).toBe("done");
    expect(fresh.done).toEqual(["ok"]);
  });

  it("downloads a file again when its saved copy vanished before the completion check", async () => {
    const t = setup({ check: async () => ({ error: "NYO_FILE_GONE" }) });
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.complete("a");
    expect(status(t.q, "a")).toBe("pending");
    expect(t.q.getState().items[0]!.error).toMatch(/no longer on disk; downloading again/);
    expect(t.done).toEqual([]);
  });
});

describe("batch identity and interrupted batches", () => {
  it("keeps the batch id, the folder's resource key and what it retries in the saved state", async () => {
    const t = setup();
    t.q.enqueue([item("a")], { ...meta, batchId: "b-1", rootResourceKey: "rk", retryOf: "b-0" });
    expect(t.q.getState()).toMatchObject({ batchId: "b-1", rootResourceKey: "rk", retryOf: "b-0" });
    expect(t.q.snapshot().batchId).toBe("b-1");
  });

  it("forgetBatch detaches a finished batch from the history but keeps its files on screen", async () => {
    const t = setup();
    t.q.enqueue([item("a")], { ...meta, batchId: "b-1" });
    t.q.forgetBatch();
    expect(t.q.getState().batchId).toBeUndefined();
    expect(t.q.getState().items).toHaveLength(1);
  });

  it("markInterrupted pauses a running batch without touching its files and says why", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c"].map((id) => item(id)), { ...meta, parallel: 1 });
    await t.q.start();
    await t.q.markInterrupted("Chrome restarted");
    const snap = t.q.snapshot();
    expect(snap.runState).toBe("paused");
    expect(snap.interrupted).toBe(true);
    expect(snap.pauseReason).toBe("Chrome restarted");
    expect(status(t.q, "a")).toBe("active");
    expect(t.downloads.discard).not.toHaveBeenCalled();
    expect(t.started).toHaveLength(1);
  });

  it("markInterrupted leaves an idle queue and an already finished batch alone", async () => {
    const t = setup();
    await t.q.markInterrupted("Chrome restarted");
    expect(t.q.getState().runState).toBe("idle");
    t.q.enqueue([item("a")], meta);
    await t.q.start();
    await t.complete("a");
    await t.q.markInterrupted("Chrome restarted");
    expect(t.q.getState().runState).toBe("idle");
    expect(t.q.snapshot().interrupted).toBeFalsy();
  });

  it("reconcile with keepInterrupted does not spend a retry on a download Chrome cut off", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c"].map((id) => item(id)), { ...meta, parallel: 3 });
    await t.q.start();
    await t.q.markInterrupted("Chrome restarted");
    const urlOf = (id: string) => `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`;
    await t.q.reconcile(
      [
        { id: t.idOf("a"), state: "complete", bytesReceived: 1000, url: urlOf("a") },
        { id: t.idOf("b"), state: "interrupted", bytesReceived: 300, error: "USER_SHUTDOWN", url: urlOf("b") },
        // c vanished from Chrome's list
      ],
      { keepInterrupted: true },
    );
    expect(status(t.q, "a")).toBe("done");
    expect(status(t.q, "b")).toBe("active");
    expect(t.q.getState().items[1]!.attempts).toBe(0);
    expect(t.downloads.discard).not.toHaveBeenCalledWith(t.idOf("b"));
    expect(status(t.q, "c")).toBe("pending");
    expect(t.q.getState().runState).toBe("paused");
    expect(t.started.filter((s) => s.itemId === "c")).toHaveLength(1);
  });

  it("Resume after a restart starts the cut-off download again (Chrome would lose its folder), starts the waiting files and never restarts finished ones", async () => {
    const t = setup();
    t.q.enqueue(["a", "b", "c", "d"].map((id) => item(id)), { ...meta, parallel: 2 });
    await t.q.start();
    await t.complete("a");
    await t.q.markInterrupted("Chrome restarted");
    const b = t.idOf("b");
    await t.q.resume();
    expect(t.downloads.resume).not.toHaveBeenCalled();
    expect(t.downloads.discard).toHaveBeenCalledWith(b);
    expect(t.started.filter((s) => s.itemId === "b")).toHaveLength(2);
    expect(t.q.getState().items[1]!.attempts).toBe(0);
    expect(t.q.snapshot().interrupted).toBeFalsy();
    expect(t.q.snapshot().pauseReason).toBeUndefined();
    expect(t.q.getState().runState).toBe("running");
    expect(t.started.filter((s) => s.itemId === "a")).toHaveLength(1);
    expect(status(t.q, "a")).toBe("done");
  });

  it("a plain Pause then Resume (no restart) still resumes the live download in place", async () => {
    const t = setup();
    t.q.enqueue(["a", "b"].map((id) => item(id)), { ...meta, parallel: 2 });
    await t.q.start();
    const a = t.idOf("a");
    await t.q.pause();
    await t.q.resume();
    expect(t.downloads.resume).toHaveBeenCalledWith(a);
    expect(t.started.filter((s) => s.itemId === "a")).toHaveLength(1);
  });

  it("Resume restarts a download that Chrome can no longer resume, without using a retry", async () => {
    const t = setup();
    t.q.enqueue(["a", "b"].map((id) => item(id)), { ...meta, parallel: 2 });
    await t.q.start();
    await t.q.pause();
    t.downloads.resume.mockRejectedValueOnce(new Error("not resumable"));
    await t.q.resume();
    expect(t.started.filter((s) => s.itemId === "a")).toHaveLength(2);
    expect(t.q.getState().items[0]!.attempts).toBe(0);
  });
});
