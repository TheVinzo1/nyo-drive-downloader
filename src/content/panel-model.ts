import { repeatedFailureText, truncationText, type SuspectFolder } from "../lib/fallback";
import { formatBytes, formatEta, formatSpeed, percent } from "../lib/format";
import type { ScanStateInfo } from "../lib/messages";
import type { FileKind, QueueSnapshot, ScanFile } from "../lib/types";

export type TabId = "all" | FileKind;

const KINDS: FileKind[] = ["video", "image", "audio", "doc", "other"];
const TAB_LABEL: Record<TabId, string> = { all: "All", video: "Videos", image: "Images", audio: "Audio", doc: "Docs", other: "Other" };
const WORDS: Record<FileKind, [string, string]> = {
  video: ["video", "videos"],
  image: ["image", "images"],
  audio: ["audio", "audio"],
  doc: ["doc", "docs"],
  other: ["other file", "other files"],
};

const n = (value: number) => value.toLocaleString("en-US");
const count = (value: number, [one, many]: [string, string]) => `${n(value)} ${value === 1 ? one : many}`;

export function kindCounts(files: ScanFile[]): Record<FileKind, number> {
  const out: Record<FileKind, number> = { video: 0, image: 0, audio: 0, doc: 0, other: 0 };
  for (const f of files) out[f.kind]++;
  return out;
}

export function visibleTabs(files: ScanFile[]): { id: TabId; label: string; count: number }[] {
  const counts = kindCounts(files);
  const tabs: { id: TabId; label: string; count: number }[] = [{ id: "all", label: TAB_LABEL.all, count: files.length }];
  for (const kind of KINDS) if (counts[kind] > 0) tabs.push({ id: kind, label: TAB_LABEL[kind], count: counts[kind] });
  return tabs;
}

export function filterFiles(files: ScanFile[], tab: TabId, query: string): ScanFile[] {
  const q = query.trim().toLowerCase();
  return files.filter((f) => (tab === "all" || f.kind === tab) && (q === "" || f.name.toLowerCase().includes(q)));
}

export function breakdownLine(counts: Record<FileKind, number>): string {
  const parts = KINDS.filter((k) => counts[k] > 0).map((k) => count(counts[k], WORDS[k]));
  return parts.length > 0 ? parts.join(", ") : "No files";
}

export function headline(tab: TabId, total: number): string {
  const words: [string, string] = tab === "all" ? ["file", "files"] : WORDS[tab];
  return `${count(total, words)} found`;
}

function extension(name: string): string | null {
  const m = name.match(/\.([A-Za-z0-9]{1,5})$/);
  return m?.[1] ? m[1].toUpperCase() : null;
}

/** The note under the progress bar: what kind of files are being saved, always one by one. */
export function fileTypeNote(files: ScanFile[]): string {
  const generic = "Individual files, no zip";
  const first = files[0];
  if (!first) return generic;
  const ext = extension(first.name);
  if (ext && files.every((f) => extension(f.name) === ext)) return `Individual ${ext}s`;
  if (files.every((f) => f.kind === first.kind) && first.kind !== "other") return `Individual ${WORDS[first.kind][1]}`;
  return generic;
}

export function selectionForTab(files: ScanFile[], tab: TabId): Set<string> {
  return new Set(filterFiles(files, tab, "").map((f) => f.id));
}

export function setIds(selected: ReadonlySet<string>, ids: string[], on: boolean): Set<string> {
  const next = new Set(selected);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}

export function summarizeSelection(files: ScanFile[], selected: ReadonlySet<string>): { count: number; bytes: number; unknown: number } {
  let c = 0;
  let bytes = 0;
  let unknown = 0;
  for (const f of files) {
    if (!selected.has(f.id)) continue;
    c++;
    bytes += f.size;
    if (f.sizeUnknown) unknown++;
  }
  return { count: c, bytes, unknown };
}

/** Selected files this queue has not saved yet (done and skipped count as saved). */
export function remainingSelected(files: ScanFile[], selected: { has(id: string): boolean }, statuses: Readonly<Record<string, string>>): number {
  let left = 0;
  for (const f of files) if (selected.has(f.id) && statuses[f.id] !== "done" && statuses[f.id] !== "skipped") left++;
  return left;
}

/**
 * The main button when nothing is running. After a run it counts only what is still missing, and says
 * "All downloaded" instead of offering to download the same files again.
 */
export function downloadButton(a: { status: PanelStatus; selected: number; remaining: number }): { text: string; enabled: boolean } {
  const n = (v: number) => v.toLocaleString("en-US");
  if (a.status === "finished" || a.status === "stopped") {
    if (a.selected > 0 && a.remaining === 0) return { text: "All downloaded", enabled: false };
    return { text: `Download selected (${n(a.remaining)})`, enabled: a.remaining > 0 };
  }
  if (a.status === "scanned") return { text: `Download selected (${n(a.selected)})`, enabled: a.selected > 0 };
  return { text: "Download selected", enabled: false };
}

export type PanelStatus = "ready" | "scanning" | "scanned" | "downloading" | "paused" | "finished" | "stopped" | "error";

export interface PanelInput {
  scan: ScanStateInfo;
  queue: QueueSnapshot | null;
  /** The last scan's root folder, once its result was fetched. */
  result: { rootId: string; rootName: string; suspectTruncated?: SuspectFolder[] } | null;
  /** The folder open in Drive right now, null when the page is not a folder. */
  pageFolderId: string | null;
  selection: { count: number; bytes: number; unknown?: number };
}

/** A non-silent suggestion to look closer (diagnostics) or switch to API mode. */
export interface PanelFallback {
  kind: "scan-error" | "sign-in" | "repeated" | "truncated";
  text: string;
  /** Whether running diagnostics can tell more. */
  diagnose: boolean;
}

export interface PanelView {
  status: PanelStatus;
  label: string;
  /** Folder name for a running or finished download. */
  title: string;
  detail: string;
  done: number;
  total: number;
  failed: number;
  quota: number;
  percent: number;
  bytesDone: number;
  bytesTotal: number;
  /** Files whose size is not known yet (cookie mode). */
  unknownSizes: number;
  fallback: PanelFallback | null;
  speedText: string;
  etaText: string;
  canScan: boolean;
  canDownload: boolean;
  canPause: boolean;
  canResume: boolean;
  canCancel: boolean;
  canRetry: boolean;
}

const LABEL: Record<PanelStatus, string> = {
  ready: "READY",
  scanning: "SCANNING",
  scanned: "SCANNED",
  downloading: "DOWNLOADING",
  paused: "PAUSED",
  finished: "FINISHED",
  stopped: "STOPPED",
  error: "ERROR",
};

export function derivePanelView(input: PanelInput): PanelView {
  const { scan, queue: q, result, pageFolderId, selection } = input;
  const onThisFolder = result !== null && pageFolderId !== null && result.rootId === pageFolderId;
  const view: PanelView = {
    status: "ready",
    label: LABEL.ready,
    title: "",
    detail: "",
    done: 0,
    total: 0,
    failed: 0,
    quota: 0,
    percent: 0,
    bytesDone: 0,
    bytesTotal: 0,
    unknownSizes: 0,
    fallback: null,
    speedText: "",
    etaText: "",
    canScan: pageFolderId !== null,
    canDownload: false,
    canPause: false,
    canResume: false,
    canCancel: false,
    canRetry: false,
  };
  const set = (status: PanelStatus) => {
    view.status = status;
    view.label = LABEL[status];
  };

  const fromQueue = (snap: QueueSnapshot) => {
    view.title = snap.rootName;
    view.done = snap.counts.done + snap.counts.skipped;
    view.total = snap.total;
    view.failed = snap.counts.failed;
    view.quota = snap.counts.quota;
    // The queue's percent goes by bytes when every size is known (smooth with a few huge files in flight)
    // and by files otherwise; the text always counts files.
    view.percent = snap.percent ?? (snap.bytesTotal > 0 ? percent(snap.bytesDone, snap.bytesTotal) : percent(view.done, snap.total));
    view.bytesDone = snap.bytesDone;
    view.bytesTotal = snap.bytesTotal;
    view.unknownSizes = snap.unknownSizes ?? 0;
    if (snap.source === "cookie" && snap.runState === "paused" && /sign in/i.test(snap.pauseReason ?? "")) {
      view.fallback = { kind: "sign-in", text: "Google asked to sign in. Sign in to Drive and press Resume, or check what fails.", diagnose: true };
    } else if (snap.repeatedFailure) {
      view.fallback = { kind: "repeated", text: repeatedFailureText(snap.repeatedFailure), diagnose: true };
    }
  };

  if (q && (q.runState === "running" || q.runState === "paused")) {
    fromQueue(q);
    view.canScan = false;
    view.canCancel = true;
    if (q.runState === "running") {
      set("downloading");
      view.canPause = true;
      view.speedText = formatSpeed(q.speedBps);
      view.etaText = formatEta(q.etaSeconds);
    } else {
      set("paused");
      view.canResume = true;
      view.detail = q.pauseReason ?? "";
    }
    return view;
  }

  if (scan.status === "scanning") {
    set("scanning");
    const p = scan.progress;
    view.detail = `${count(p?.files ?? 0, ["file", "files"])} in ${count(p?.folders ?? 0, ["folder", "folders"])} so far`;
    view.canScan = false;
    return view;
  }

  if (scan.status === "error") {
    set("error");
    view.detail = scan.error ?? "The scan failed.";
    if (scan.mode === "cookie") view.fallback = { kind: "scan-error", text: scan.error ? `Cookie mode could not read this folder: ${scan.error}` : "Cookie mode could not read this folder.", diagnose: true };
    return view;
  }

  if (!onThisFolder) return view;

  view.canDownload = selection.count > 0;
  if (q && q.total > 0 && q.rootName === result.rootName) {
    fromQueue(q);
    view.canRetry = q.counts.failed + q.counts.quota > 0;
    set(q.counts.cancelled > 0 ? "stopped" : "finished");
    return view;
  }

  set("scanned");
  view.title = result.rootName;
  view.total = selection.count;
  view.bytesTotal = selection.bytes;
  view.unknownSizes = selection.unknown ?? 0;
  if (result.suspectTruncated?.length) view.fallback = { kind: "truncated", text: truncationText(result.suspectTruncated), diagnose: false };
  return view;
}

export function progressNote(v: Pick<PanelView, "status" | "bytesDone" | "bytesTotal"> & { unknownSizes?: number }): string {
  const unknown = (v.unknownSizes ?? 0) > 0;
  if (v.status === "scanned") {
    if (!unknown) return `Needs ${formatBytes(v.bytesTotal)} free`;
    return v.bytesTotal > 0 ? `Needs at least ${formatBytes(v.bytesTotal)} free` : "Size unknown until download";
  }
  if (v.status === "downloading" || v.status === "paused" || v.status === "finished" || v.status === "stopped") {
    return unknown ? `${formatBytes(v.bytesDone)} downloaded` : `${formatBytes(v.bytesDone)} of ${formatBytes(v.bytesTotal)}`;
  }
  return "";
}

export function listFooter(input: { mode: "select"; selected: number; total: number } | { mode: "run"; done: number; total: number }): string {
  if (input.mode === "select") return `${n(input.selected)} of ${n(input.total)} selected, 0 zip files`;
  return `${n(input.done)} of ${n(input.total)} items, 0 zip files`;
}

export function visibleRange(a: { scrollTop: number; viewport: number; rowHeight: number; total: number; overscan: number }): { start: number; end: number } {
  const first = Math.floor(a.scrollTop / a.rowHeight);
  const end = Math.min(a.total, Math.ceil((a.scrollTop + a.viewport) / a.rowHeight) + a.overscan);
  const start = Math.max(0, Math.min(first, a.total) - a.overscan);
  return { start, end: Math.max(start, end) };
}
