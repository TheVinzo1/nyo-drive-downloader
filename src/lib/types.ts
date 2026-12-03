import type { RepeatedFailure, SuspectFolder } from "./fallback";

export const FOLDER_MIME = "application/vnd.google-apps.folder";
export const SHORTCUT_MIME = "application/vnd.google-apps.shortcut";
export const GOOGLE_APPS_PREFIX = "application/vnd.google-apps.";

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  md5Checksum?: string;
  /** RFC 3339 time from the Drive API (API mode only). */
  modifiedTime?: string;
  resourceKey?: string;
  shortcutDetails?: {
    targetId: string;
    targetMimeType: string;
    targetResourceKey?: string;
  };
  capabilities?: { canDownload?: boolean };
}

export interface FolderRef {
  id: string;
  resourceKey?: string;
}

export type FileKind = "video" | "image" | "audio" | "doc" | "other";

/** How a file is fetched: raw bytes, or a Google Docs export. */
export type FetchMode = "media" | "export";

export interface ScanFile {
  id: string;
  name: string;
  /** Path relative to Chrome's download folder, e.g. "Root/Sub/file.mp4". */
  path: string;
  /** Path as a segment list without the top folder, used for the tree. */
  treePath: string[];
  /** Bytes; 0 when unknown. */
  size: number;
  /** Cookie mode cannot see sizes before the download starts. */
  sizeUnknown?: true;
  mimeType: string;
  kind: FileKind;
  md5?: string;
  /** Last modified, ms since epoch. Only API mode knows it; cookie mode leaves it out. */
  modifiedTime?: number;
  resourceKey?: string;
  mode: FetchMode;
  /** Export target for Google Docs files. */
  exportMime?: string;
}

export interface ScanProblem {
  path: string;
  name: string;
  reason: string;
}

export interface ScanResult {
  root: { id: string; name: string; resourceKey?: string; authUser?: string; source?: ConnectionMode };
  files: ScanFile[];
  /** Files with canDownload=false. */
  blocked: ScanProblem[];
  /** Google Docs/Forms/etc skipped by the current setting. */
  skipped: ScanProblem[];
  /** Names that were changed because two siblings had the same name. */
  duplicates: ScanProblem[];
  folderCount: number;
  scannedAt: number;
  /** Cookie mode only: folders whose listing may have been cut off by Google. */
  suspectTruncated?: SuspectFolder[];
}

export interface ScanProgress {
  folders: number;
  files: number;
  bytes: number;
}

export type DocsMode = "skip" | "office" | "pdf";

/** cookie: the Drive session already signed in to Chrome (default). api: Google Drive API with OAuth (backup). */
export type ConnectionMode = "cookie" | "api";

export interface Settings {
  mode: ConnectionMode;
  parallel: number;
  keepStructure: boolean;
  docsMode: DocsMode;
  skipDownloaded: boolean;
  /** Empty means "use the Drive folder's own name". */
  topFolderName: string;
  /** Desktop notification when a download finishes or stalls. */
  notify: boolean;
}

export type ItemStatus =
  | "pending"
  | "active"
  | "done"
  | "failed"
  | "quota"
  | "skipped"
  | "cancelled";

export interface QueueItem {
  id: string;
  name: string;
  path: string;
  size: number;
  /** Size not known yet (cookie mode); filled in from Chrome once the download starts. */
  sizeUnknown?: true;
  /** The size came from Chrome during a download, not from the scan: a failed attempt must not keep it. */
  sizeFromDownload?: true;
  mimeType: string;
  kind: FileKind;
  mode: FetchMode;
  exportMime?: string;
  resourceKey?: string;
  /** Cookie mode: confirmed link taken from a virus-scan warning page. */
  downloadUrl?: string;
  status: ItemStatus;
  attempts: number;
  error?: string;
  downloadId?: number;
  bytesReceived: number;
  /** Do not start before this time (ms since epoch) - backoff. */
  notBefore?: number;
  /** Why a file was skipped, e.g. "already downloaded". */
  note?: string;
}

export type QueueRunState = "idle" | "running" | "paused";

export interface QueueState {
  runState: QueueRunState;
  rootId: string;
  rootName: string;
  parallel: number;
  /** How this batch downloads; missing means API mode (queues saved before cookie mode). */
  source?: ConnectionMode;
  authUser?: string;
  /** Identifies this batch in the download history. Missing on queues saved before the history existed. */
  batchId?: string;
  rootResourceKey?: string;
  /** The history batch whose failed files this batch downloads again. */
  retryOf?: string;
  /** Chrome (or the extension) restarted mid-batch: paused, and Resume picks it up where it stopped. */
  interrupted?: true;
  items: QueueItem[];
  startedAt?: number;
  finishedAt?: number;
  /** Set when the whole queue paused itself, e.g. "Disk is full". */
  pauseReason?: string;
}

export interface QueueSnapshot {
  runState: QueueRunState;
  source: ConnectionMode;
  batchId?: string;
  /** Paused because Chrome restarted, not by the user. */
  interrupted?: boolean;
  pauseReason?: string;
  rootName: string;
  counts: Record<ItemStatus, number>;
  total: number;
  /** 0-100. By bytes when every size is known, otherwise by files. */
  percent: number;
  /** Files (not skipped or cancelled) whose size is not known yet. */
  unknownSizes: number;
  bytesTotal: number;
  bytesDone: number;
  speedBps: number;
  etaSeconds: number | null;
  active: QueueItem[];
  /** Failed files and files that hit the Drive download quota (capped). */
  failed: QueueItem[];
  /** Cookie mode only: several files failed with the same reason, so API mode is worth suggesting. */
  repeatedFailure?: RepeatedFailure;
}
