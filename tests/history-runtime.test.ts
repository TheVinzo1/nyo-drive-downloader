import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueueState } from "../src/lib/types";

const store: Record<string, unknown> = {};
const created: string[] = [];
(globalThis as any).chrome = {
  storage: {
    local: {
      get: async (keys: string | string[]) => {
        const out: Record<string, unknown> = {};
        for (const k of [keys].flat()) if (k in store) out[k] = structuredClone(store[k]);
        return out;
      },
      set: async (items: Record<string, unknown>) => void Object.assign(store, structuredClone(items)),
      remove: async (keys: string[]) => void keys.forEach((k) => delete store[k]),
    },
  },
  notifications: { create: async (id: string) => void created.push(id) },
  runtime: { getURL: (p: string) => p },
};

const finished = (): QueueState => ({
  runState: "idle",
  rootId: "root",
  rootName: "Sample",
  parallel: 3,
  batchId: "b1",
  source: "cookie",
  startedAt: 1,
  finishedAt: 2,
  items: [{ id: "f1", name: "a.mp4", path: "a.mp4", size: 0, sizeUnknown: true, status: "skipped", attempts: 0, bytesReceived: 0 } as any],
});

describe("recordBatch", () => {
  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    created.length = 0;
    vi.resetModules();
  });

  it("notifies a finished batch once, however often it is recorded", async () => {
    const { recordBatch } = await import("../src/background/history-runtime");
    for (let i = 0; i < 5; i++) await recordBatch(finished(), { force: true });
    await Promise.all([recordBatch(finished()), recordBatch(finished()), recordBatch(finished(), { force: true })]);
    expect(created.length).toBe(1);
  });

  it("notifies once when several first records of a finished batch overlap", async () => {
    const { recordBatch } = await import("../src/background/history-runtime");
    await Promise.all([recordBatch(finished()), recordBatch(finished()), recordBatch(finished(), { force: true }), recordBatch(finished(), { force: true })]);
    expect(created.length).toBe(1);
  });

  it("does not notify again after the service worker restarts", async () => {
    await (await import("../src/background/history-runtime")).recordBatch(finished());
    vi.resetModules();
    await (await import("../src/background/history-runtime")).recordBatch(finished());
    expect(created.length).toBe(1);
  });
});
