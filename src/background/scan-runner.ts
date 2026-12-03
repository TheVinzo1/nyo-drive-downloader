import { DEFAULT_SETTINGS, normalizeSettings } from "../lib/settings";
import { parseFolderLink } from "../lib/folder-link";
import { scanFolder } from "../lib/scanner";
import type { ScanStateInfo } from "../lib/messages";
import type { ScanResult, Settings } from "../lib/types";
import { CookieDriveReader } from "../lib/cookie-drive";
import { createInteractiveClient } from "./drive-api";

const SCAN_KEY = "scan:result";
const STATE_KEY = "scan:state";

let state: ScanStateInfo = { status: "idle" };
let abort: AbortController | null = null;

export async function loadSettings(): Promise<Settings> {
  const { settings } = await chrome.storage.local.get("settings");
  return normalizeSettings(settings ?? DEFAULT_SETTINGS);
}

export async function saveSettings(s: Settings): Promise<Settings> {
  const clean = normalizeSettings(s);
  await chrome.storage.local.set({ settings: clean });
  // A scan error belongs to the connection mode that produced it.
  if (state.status === "error" && state.mode && state.mode !== clean.mode) await setState({ status: "idle" });
  return clean;
}

export function getScanState(): ScanStateInfo {
  return state;
}

export async function getScanResult(): Promise<ScanResult | null> {
  const got = await chrome.storage.local.get(SCAN_KEY);
  return (got[SCAN_KEY] as ScanResult | undefined) ?? null;
}

/** A scan that was running when the worker was killed cannot continue; say so. */
export async function restoreScanState(): Promise<void> {
  const got = await chrome.storage.local.get(STATE_KEY);
  const saved = got[STATE_KEY] as ScanStateInfo | undefined;
  if (!saved) return;
  state = saved.status === "scanning" ? { status: "error", error: "The scan was interrupted. Press Scan again." } : saved;
}

async function setState(next: ScanStateInfo): Promise<void> {
  state = next;
  await chrome.storage.local.set({ [STATE_KEY]: next });
}

/** Scan a folder link and return the result. Also used directly from the worker console. */
export async function scanLink(link: string): Promise<ScanResult> {
  const parsed = parseFolderLink(link);
  if (!parsed) throw new Error("That does not look like a Google Drive folder link.");
  abort?.abort();
  abort = new AbortController();
  const settings = await loadSettings();
  await setState({ status: "scanning", progress: { folders: 0, files: 0, bytes: 0 } });
  let lastWrite = 0;
  const reader =
    settings.mode === "api"
      ? createInteractiveClient()
      : new CookieDriveReader({ fetch: (input, init) => fetch(input, init), authUser: parsed.authUser });
  console.info(`[Nyo Drive Assistant] scanning in ${settings.mode} mode${parsed.authUser ? ` (account ${parsed.authUser})` : ""}`);
  try {
    const result = await scanFolder(reader, parsed, settings, {
      signal: abort.signal,
      onProgress: (progress) => {
        state = { status: "scanning", progress };
        if (Date.now() - lastWrite > 2000) {
          lastWrite = Date.now();
          void chrome.storage.local.set({ [STATE_KEY]: state });
        }
      },
    });
    result.root.source = settings.mode;
    if (parsed.authUser) result.root.authUser = parsed.authUser;
    if (reader instanceof CookieDriveReader && reader.capLikeFolders.length) {
      result.suspectTruncated = reader.capLikeFolders;
      console.warn(
        `[Nyo Drive Assistant] cookie mode: ${reader.capLikeFolders.length} folder(s) listed a cap-like number of entries ` +
          `(${reader.capLikeFolders.map((f) => f.count).join(", ")}); Drive may have cut the list off. Suggesting API mode.`,
      );
    }
    await chrome.storage.local.set({ [SCAN_KEY]: result });
    await setState({ status: "done", rootName: result.root.name, scannedAt: result.scannedAt, progress: state.progress });
    console.info(
      `[Nyo Drive Assistant] scan done: "${result.root.name}" - ${result.files.length} files, ${result.folderCount} folders, ` +
        `${result.blocked.length} blocked, ${result.skipped.length} skipped, ${result.duplicates.length} renamed duplicates`,
    );
    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await setState({ status: "error", error: msg, mode: settings.mode });
    console.warn(`[Nyo Drive Assistant] ${settings.mode} mode scan failed (${e instanceof Error ? e.name : "error"}): ${msg}`);
    throw e;
  }
}

export function startScan(link: string): void {
  void scanLink(link).catch(() => {});
}

export function cancelScan(): void {
  abort?.abort();
}
