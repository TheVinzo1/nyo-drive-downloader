import type { QueueItem } from "./types";

export interface ChromeDownloadRecord {
  filename: string;
  state: string;
  exists?: boolean;
  fileSize?: number;
}

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/**
 * Mark items as skipped when the same file (same relative path and size) was already
 * downloaded. Uses Chrome's download history plus the remembered finished file IDs.
 * Returns how many were skipped.
 */
export function markAlreadyDownloaded(
  items: QueueItem[],
  src: { doneIds: Record<string, number>; downloads: ChromeDownloadRecord[] },
): number {
  const byBase = new Map<string, { path: string; d: ChromeDownloadRecord }[]>();
  for (const d of src.downloads) {
    if (d.state !== "complete") continue;
    const path = norm(d.filename);
    const base = path.slice(path.lastIndexOf("/") + 1);
    const list = byBase.get(base) ?? [];
    list.push({ path, d });
    byBase.set(base, list);
  }

  let skipped = 0;
  for (const it of items) {
    if (it.status !== "pending") continue;
    const want = norm(it.path);
    const base = want.slice(want.lastIndexOf("/") + 1);
    const hits = (byBase.get(base) ?? []).filter(({ path }) => path === want || path.endsWith(`/${want}`));
    const sizeOk = (d: ChromeDownloadRecord) => it.size === 0 || d.fileSize === undefined || d.fileSize === it.size;
    const present = hits.some(({ d }) => d.exists !== false && sizeOk(d));
    const deleted = hits.length > 0 && !hits.some(({ d }) => d.exists !== false);
    const remembered = src.doneIds[it.id] !== undefined && (it.size === 0 || src.doneIds[it.id] === it.size);
    if (present || (remembered && !deleted)) {
      it.status = "skipped";
      it.note = "Already downloaded";
      skipped++;
    }
  }
  return skipped;
}
