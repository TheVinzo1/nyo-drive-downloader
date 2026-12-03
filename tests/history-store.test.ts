import { describe, expect, it } from "vitest";
import { HISTORY_MAX_BATCHES, type HistoryBatch } from "../src/lib/history";
import { HistoryStore, type KvPort } from "../src/lib/history-store";
import type { QueueItem } from "../src/lib/types";

function memoryKv() {
  const data = new Map<string, unknown>();
  const kv: KvPort = {
    async get(keys) {
      return Object.fromEntries(keys.filter((k) => data.has(k)).map((k) => [k, structuredClone(data.get(k))]));
    },
    async set(obj) {
      await Promise.resolve();
      for (const [k, v] of Object.entries(obj)) data.set(k, structuredClone(v));
    },
    async remove(keys) {
      for (const k of keys) data.delete(k);
    },
  };
  return { kv, data };
}

const batch = (id: string, extra: Partial<HistoryBatch> = {}): HistoryBatch => ({
  id,
  rootId: "root",
  rootName: id,
  link: "https://drive.google.com/drive/folders/root",
  source: "cookie",
  startedAt: Number(id.replace(/\D/g, "")) || 1,
  updatedAt: 1,
  status: "completed",
  counts: { pending: 0, active: 0, done: 1, failed: 0, quota: 0, skipped: 0, cancelled: 0 },
  total: 1,
  bytesTotal: 1,
  bytesDone: 1,
  unknownSizes: 0,
  errors: [],
  failedFiles: 0,
  ...extra,
});

const failedItem = (id: string): QueueItem => ({ id, name: `${id}.bin`, path: `R/${id}.bin`, size: 1, mimeType: "x/y", kind: "other", mode: "media", status: "pending", attempts: 0, bytesReceived: 0 });

describe("HistoryStore", () => {
  it("records batches newest first and reads them back", async () => {
    const { kv } = memoryKv();
    const store = new HistoryStore(kv);
    await store.record(batch("b1"));
    await store.record(batch("b2"));
    expect((await store.list()).map((b) => b.id)).toEqual(["b2", "b1"]);
  });

  it("updates a batch in place and keeps its failed files for retrying", async () => {
    const { kv } = memoryKv();
    const store = new HistoryStore(kv);
    await store.record(batch("b1", { status: "running" }), []);
    await store.record(batch("b1", { status: "completed-with-errors", failedFiles: 2 }), [failedItem("x"), failedItem("y")]);
    expect(await store.list()).toHaveLength(1);
    expect((await store.get("b1"))?.status).toBe("completed-with-errors");
    expect((await store.failedItems("b1")).map((i) => i.id)).toEqual(["x", "y"]);
  });

  it("removes the failed-file list when nothing failed any more", async () => {
    const { kv, data } = memoryKv();
    const store = new HistoryStore(kv);
    await store.record(batch("b1"), [failedItem("x")]);
    await store.record(batch("b1"), []);
    expect(data.has("history:failed:b1")).toBe(false);
  });

  it("does not lose a record when two arrive at the same time", async () => {
    const { kv } = memoryKv();
    const store = new HistoryStore(kv);
    await Promise.all([store.record(batch("b1")), store.record(batch("b2")), store.record(batch("b3"))]);
    expect((await store.list()).map((b) => b.id).sort()).toEqual(["b1", "b2", "b3"]);
  });

  it("keeps the newest batches only and deletes the dropped ones' failed lists", async () => {
    const { kv, data } = memoryKv();
    const store = new HistoryStore(kv);
    for (let i = 1; i <= HISTORY_MAX_BATCHES + 2; i++) await store.record(batch(`b${i}`), [failedItem(`f${i}`)]);
    const list = await store.list();
    expect(list).toHaveLength(HISTORY_MAX_BATCHES);
    expect(list.some((b) => b.id === "b1")).toBe(false);
    expect(data.has("history:failed:b1")).toBe(false);
    expect(data.has("history:failed:b2")).toBe(false);
    expect(data.has(`history:failed:b${HISTORY_MAX_BATCHES + 2}`)).toBe(true);
  });

  it("marks an older batch that never reported its end as interrupted when a newer one starts", async () => {
    const { kv } = memoryKv();
    const store = new HistoryStore(kv);
    await store.record(batch("b1", { status: "running" }));
    await store.record(batch("b2", { status: "running" }));
    expect((await store.get("b1"))?.status).toBe("interrupted");
    expect((await store.get("b2"))?.status).toBe("running");
  });

  it("clears the history but keeps the batch that is going on right now", async () => {
    const { kv, data } = memoryKv();
    const store = new HistoryStore(kv);
    await store.record(batch("b1"), [failedItem("x")]);
    await store.record(batch("b2", { status: "running" }));
    await store.clear("b2");
    expect((await store.list()).map((b) => b.id)).toEqual(["b2"]);
    expect(data.has("history:failed:b1")).toBe(false);
    await store.clear();
    expect(await store.list()).toEqual([]);
  });

  it("survives damaged stored data", async () => {
    const { kv, data } = memoryKv();
    data.set("history:index", "not a list");
    const store = new HistoryStore(kv);
    expect(await store.list()).toEqual([]);
    await store.record(batch("b1"));
    expect(await store.list()).toHaveLength(1);
  });
});
