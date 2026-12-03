import { failedItemsOf, notificationKey, summarizeBatch, type HistoryBatch } from "../lib/history";
import { HistoryStore, type KvPort } from "../lib/history-store";
import { normalizeSettings } from "../lib/settings";
import type { QueueState, Settings } from "../lib/types";
import { showBatchNotification } from "./notify";

const kv: KvPort = {
  get: (keys) => chrome.storage.local.get(keys),
  set: (items) => chrome.storage.local.set(items),
  remove: (keys) => chrome.storage.local.remove(keys),
};

export const history = new HistoryStore(kv);

const WRITE_EVERY_MS = 5_000;
let last = { id: "", at: 0, status: "", bad: -1 };

/**
 * Keep the history record of the queue's batch up to date. While a batch runs this writes at most
 * every few seconds; every change of status is written at once, and a finish or stall notifies once.
 */
export function recordBatch(s: QueueState, opts: { force?: boolean } = {}): Promise<void> {
  // One at a time: overlapping calls (panel polls, alarms, download events) would each read the record
  // before any of them saved `notified`, and each would show the same notification.
  const run = chain.then(() => recordBatchNow(s, opts));
  chain = run.catch(() => {});
  return run;
}
let chain: Promise<unknown> = Promise.resolve();

async function recordBatchNow(s: QueueState, opts: { force?: boolean }): Promise<void> {
  const now = Date.now();
  if (!s.batchId || s.items.length === 0) return;
  const prev = await history.get(s.batchId);
  const next = summarizeBatch(s, prev, now);
  const bad = next.counts.failed + next.counts.quota;
  const unchanged = last.id === next.id && last.status === next.status && last.bad === bad;
  if (!opts.force && unchanged && now - last.at < WRITE_EVERY_MS) return;
  if (!opts.force && unchanged && next.status !== "running" && prev?.counts.done === next.counts.done && prev.total === next.total) return;

  const key = notificationKey(next);
  const shouldNotify = key !== null && next.notified !== key;
  if (shouldNotify) next.notified = key;

  const failedChanged = last.id !== next.id || last.bad !== bad || next.status !== "running";
  await history.record(next, failedChanged ? failedItemsOf(s) : undefined);
  last = { id: next.id, at: now, status: next.status, bad };

  if (shouldNotify) {
    const { settings } = await chrome.storage.local.get("settings");
    if (normalizeSettings(settings as Partial<Settings> | undefined).notify) await showBatchNotification(next as HistoryBatch);
  }
}
