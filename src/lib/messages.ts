import type { QueueSnapshot, ScanProgress, ScanResult, Settings } from "./types";

export interface ScanStateInfo {
  status: "idle" | "scanning" | "done" | "error";
  progress?: ScanProgress;
  error?: string;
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
  | { type: "take-pending-link" }
  | { type: "clear-queue" }
  | { type: "get-report" };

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
  | { ok: true; result?: ScanResult | null; link?: string | null; csv?: string; queued?: number; skipped?: number }
  | { ok: false; error: string };

export function send<T extends Response = Response>(req: Request): Promise<T> {
  return chrome.runtime.sendMessage(req) as Promise<T>;
}
