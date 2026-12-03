import type { FileKind, ScanFile } from "./types";

export type UnknownSizeMode = "include" | "exclude";

/** What the file list is narrowed to. Every condition must match (AND). */
export interface FileFilter {
  /** File type groups to keep; empty keeps every group. */
  groups: FileKind[];
  /** Bytes; 0 means no lower limit. */
  minBytes: number;
  /** Bytes; 0 means no upper limit. */
  maxBytes: number;
  /** Plain text, matched anywhere in the file name, ignoring case. Never read as a regular expression. */
  query: string;
  /** Ms since epoch; files without a known date never pass a date limit. */
  modifiedFrom?: number;
  modifiedTo?: number;
  /** Cookie mode cannot see sizes before downloading: keep those files or drop them. */
  unknownSize: UnknownSizeMode;
}

export const DEFAULT_FILTER: FileFilter = { groups: [], minBytes: 0, maxBytes: 0, query: "", unknownSize: "include" };

export const FILE_GROUPS: { id: FileKind; label: string }[] = [
  { id: "video", label: "Videos" },
  { id: "image", label: "Images" },
  { id: "audio", label: "Audio" },
  { id: "doc", label: "Documents" },
  { id: "other", label: "Other" },
];

export function filterIsActive(f: FileFilter): boolean {
  return (
    f.groups.length > 0 ||
    f.minBytes > 0 ||
    f.maxBytes > 0 ||
    f.query.trim() !== "" ||
    f.modifiedFrom !== undefined ||
    f.modifiedTo !== undefined ||
    f.unknownSize !== "include"
  );
}

export function hasModifiedDates(files: ScanFile[]): boolean {
  for (const f of files) if (f.modifiedTime !== undefined) return true;
  return false;
}

export function hasUnknownSizes(files: ScanFile[]): boolean {
  for (const f of files) if (f.sizeUnknown) return true;
  return false;
}

/** Megabytes typed into a box, as bytes. Anything that is not a positive number means "no limit". */
export function mbToBytes(text: string): number {
  const n = Number(text.trim());
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1024 * 1024) : 0;
}

/** A day typed into a date box (yyyy-mm-dd), as ms since epoch at local midnight. `endOfDay` gives the last ms of it. */
export function dayToMs(text: string, endOfDay = false): number | undefined {
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  return Number.isNaN(d.getTime()) ? undefined : d.getTime();
}

/** Lower-cased names are computed once per scan, so each filter change is one cheap pass. */
export interface FilterIndex {
  files: ScanFile[];
  lower: string[];
}

export function buildFilterIndex(files: ScanFile[]): FilterIndex {
  const lower = new Array<string>(files.length);
  for (let i = 0; i < files.length; i++) lower[i] = files[i]!.name.toLowerCase();
  return { files, lower };
}

/** Indexes (ascending) of the files that pass the filter. 100,000 files take a few milliseconds. */
export function runFilter(index: FilterIndex, filter: FileFilter): number[] {
  const { files, lower } = index;
  const out: number[] = [];
  const query = filter.query.trim().toLowerCase();
  const groups = filter.groups.length > 0 ? new Set<FileKind>(filter.groups) : null;
  const { minBytes, maxBytes, modifiedFrom, modifiedTo } = filter;
  const dated = modifiedFrom !== undefined || modifiedTo !== undefined;
  const dropUnknown = filter.unknownSize === "exclude";
  for (let i = 0; i < files.length; i++) {
    const f = files[i]!;
    if (groups && !groups.has(f.kind)) continue;
    if (f.sizeUnknown) {
      if (dropUnknown) continue;
    } else if ((minBytes > 0 && f.size < minBytes) || (maxBytes > 0 && f.size > maxBytes)) continue;
    if (dated) {
      const t = f.modifiedTime;
      if (t === undefined || (modifiedFrom !== undefined && t < modifiedFrom) || (modifiedTo !== undefined && t > modifiedTo)) continue;
    }
    if (query !== "" && !lower[i]!.includes(query)) continue;
    out.push(i);
  }
  return out;
}
