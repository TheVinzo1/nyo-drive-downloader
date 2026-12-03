import type { DiagnosticsResult } from "./diagnostics";
import type { LicenseInfo } from "./license-gate";
import type { HistoryBatch } from "./history";
import type { ConnectionMode, ItemStatus, QueueSnapshot, ScanProgress, ScanResult, Settings } from "./types";

/** chrome.storage.local key: a folder link the side panel should run diagnostics for when it opens. */
export const PENDING_DIAGNOSE_KEY = "pendingDiagnose";

export interface ScanStateInfo {
  status: "idle" | "scanning" | "done" | "error";
  progress?: ScanProgress;
  error?: string;
  /** Mode the failed scan ran in, so the panel can offer the other one. */
  mode?: ConnectionMode;
  /** Root folder name once the scan is done. */
  rootName?: string;
  scannedAt?: number;
}

export type Request =
  | { type: "scan"; link: string }
  | { type: "cancel-scan" }
  | { type: "get-state" }
  | { type: "get-scan-result" }
  | { type: "start"; fileIds: string[] }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "cancel" }
  | { type: "retry-failed" }
  | { type: "save-settings"; settings: Settings }
  | { type: "open-folder"; link: string }
  | { type: "open-side-panel"; diagnose?: string }
  | { type: "get-item-statuses" }
  | { type: "take-pending-link" }
  | { type: "clear-queue" }
  | { type: "get-history" }
  | { type: "clear-history" }
  | { type: "history-retry-failed"; id: string }
  /** Opens Chrome's downloads page, filtered to this batch's folder name. */
  | { type: "open-downloads"; query: string }
  | { type: "get-report" }
  | { type: "diagnose"; link: string; realDownload?: boolean }
  /** Opt-in: the raw (sanitized) embeddedfolderview page(s) for this link, to save as a file. */
  | { type: "save-listing-page"; link: string }
  /** License (see license-gate.ts and docs/LICENSING.md). The key travels only in activate-license, and is never echoed back. */
  | { type: "get-license" }
  | { type: "activate-license"; key: string }
  | { type: "deactivate-license" }
  | { type: "check-license" };

export interface StateResponse {
  ok: true;
  scan: ScanStateInfo;
  queue: QueueSnapshot | null;
  settings: Settings;
  /** A folder link sent from the Drive page button or right-click menu, waiting for the side panel. */
  pendingLink: string | null;
}

export type Response =
  | StateResponse
  | { ok: true; result?: ScanResult | null; link?: string | null; csv?: string; queued?: number; skipped?: number; history?: HistoryBatch[]; statuses?: Record<string, ItemStatus>; sizes?: Record<string, number> }
  | { ok: true; diagnostics: DiagnosticsResult; report: string }
  | { ok: true; listingFile: { filename: string; text: string } }
  | { ok: true; license: LicenseInfo; notice?: string }
  /** `code` is set for refusals the UI can act on (e.g. "license-required"). */
  | { ok: false; error: string; code?: string };

export function send<T extends Response = Response>(req: Request): Promise<T> {
  return chrome.runtime.sendMessage(req) as Promise<T>;
}
