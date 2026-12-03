import { mergeBatch, trimHistory, type HistoryBatch } from "./history";
import type { QueueItem } from "./types";

export interface KvPort {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

const INDEX_KEY = "history:index";
const failedKey = (id: string) => `history:failed:${id}`;

/**
 * The download history: one small summary per batch plus, for batches with failures, the failed files
 * (for "Retry failed"). Writes go one after another so nothing is lost when updates overlap.
 */
export class HistoryStore {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private kv: KvPort) {}

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const run = this.chain.then(job, job);
    this.chain = run.catch(() => {});
    return run;
  }

  private async read(): Promise<HistoryBatch[]> {
    const got = await this.kv.get([INDEX_KEY]);
    const list = got[INDEX_KEY];
    return Array.isArray(list) ? (list as HistoryBatch[]).filter((b) => b && typeof b.id === "string") : [];
  }

  list(): Promise<HistoryBatch[]> {
    return this.read();
  }

  async get(id: string): Promise<HistoryBatch | undefined> {
    return (await this.read()).find((b) => b.id === id);
  }

  async failedItems(id: string): Promise<QueueItem[]> {
    const got = await this.kv.get([failedKey(id)]);
    const items = got[failedKey(id)];
    return Array.isArray(items) ? (items as QueueItem[]) : [];
  }

  /** Add or update a batch. With `failed`, also replace its list of failed files. */
  record(batch: HistoryBatch, failed?: QueueItem[]): Promise<void> {
    return this.serial(async () => {
      const current = (await this.read()).map((b) =>
        b.id !== batch.id && (b.status === "running" || b.status === "paused") ? { ...b, status: "interrupted" as const } : b,
      );
      const { kept, dropped } = trimHistory(mergeBatch(current, batch));
      await this.kv.set({ [INDEX_KEY]: kept });
      if (failed !== undefined) {
        if (failed.length > 0) await this.kv.set({ [failedKey(batch.id)]: failed });
        else await this.kv.remove([failedKey(batch.id)]);
      }
      if (dropped.length > 0) await this.kv.remove(dropped.map(failedKey));
    });
  }

  /** Forget everything except the batch that is going on right now (`keepId`). */
  clear(keepId?: string): Promise<void> {
    return this.serial(async () => {
      const list = await this.read();
      const keep = list.filter((b) => b.id === keepId);
      await this.kv.set({ [INDEX_KEY]: keep });
      await this.kv.remove(list.filter((b) => b.id !== keepId).map((b) => failedKey(b.id)));
    });
  }
}
