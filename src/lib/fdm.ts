/**
 * Free Download Manager (FDM 6) coexistence and per-folder link export.
 *
 * FDM 6 does not accept a target subfolder via its browser native host, fdm:// protocol, CLI, or a
 * single batch import. When users want FDM without losing Drive subfolders, we create the exact
 * local subfolder tree via per-folder `_fdm_urls.txt` files and let users import/paste folder by
 * folder. In Chrome mode, we detect external interception (`USER_CANCELED` bursts) so downloads do
 * not silently lose subfolders or loop.
 */
import { cookieDownloadUrl } from "./cookie-download";
import { buildDownloadRequest } from "./download-request";
import { sanitizeSegment } from "./sanitize";
import type { ConnectionMode, FdmExportSummary, FdmFolderGroup, QueueItem } from "./types";

export const FDM_SKIP_DOMAINS = [
  "drive.usercontent.google.com",
  "googleapis.com",
  "docs.google.com",
] as const;

export const FDM_INTERCEPT_ITEM_ERROR = "Cancelled in Chrome (possible FDM / download manager interception)";

export const FDM_INTERCEPT_HINT =
  "External download manager (e.g. FDM) may have cancelled Chrome's download, which drops subfolders. " +
  `Exclude ${FDM_SKIP_DOMAINS.join(", ")} in FDM's Browser Integration settings, or switch Download engine in Settings.`;

export const FDM_INTERCEPT_PAUSE =
  "Downloads were cancelled in Chrome right after starting — Free Download Manager (FDM) or another download manager extension may be intercepting them (which drops Drive subfolders and breaks API mode). " +
  `Add ${FDM_SKIP_DOMAINS.join(", ")} to FDM's "Don't catch downloads from these sites" list (or pause FDM monitoring), or switch Download engine in Settings, then press Resume / Retry failed.`;

const RAPID_CANCEL_MS = 5000;

export function isLikelyExternalInterception(opts: {
  elapsedMs: number;
  bytesReceived: number;
  externalCancelCount: number;
}): boolean {
  return opts.externalCancelCount >= 2 || (opts.elapsedMs <= RAPID_CANCEL_MS && opts.bytesReceived === 0);
}

export function textToDataUrl(text: string): string {
  return `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
}

export interface FdmExportBundle {
  summary: FdmExportSummary;
  readmeText: string;
  filesToWrite: { filename: string; content: string }[];
}

export function buildFdmFolderExports(
  items: readonly QueueItem[],
  opts: { source: ConnectionMode; authUser?: string; rootName: string },
): FdmExportBundle {
  const fallbackTop = sanitizeSegment(opts.rootName || "NyoDriveDown");
  const groups = new Map<string, { urls: string[]; names: string[] }>();

  for (const item of items) {
    if (item.status === "skipped" || item.status === "cancelled") continue;
    const slash = item.path.lastIndexOf("/");
    const folder = slash > 0 ? item.path.slice(0, slash) : fallbackTop;
    const url =
      opts.source === "cookie"
        ? cookieDownloadUrl(item, opts.authUser)
        : buildDownloadRequest(item, "").url;
    let g = groups.get(folder);
    if (!g) {
      g = { urls: [], names: [] };
      groups.set(folder, g);
    }
    g.urls.push(url);
    g.names.push(item.name);
  }

  const folders: FdmFolderGroup[] = [];
  const filesToWrite: { filename: string; content: string }[] = [];

  for (const [folder, g] of groups) {
    const listPath = `${folder}/_fdm_urls.txt`;
    folders.push({
      folder,
      listPath,
      fileCount: g.urls.length,
      urls: g.urls,
      names: g.names,
    });
    filesToWrite.push({
      filename: listPath,
      content: `${g.urls.join("\n")}\n`,
    });
  }

  const firstFolder = folders[0]?.folder ?? fallbackTop;
  const topFolder = firstFolder.includes("/") ? firstFolder.slice(0, firstFolder.indexOf("/")) : firstFolder;
  const readmePath = `${topFolder}/_fdm_folders.txt`;

  const warning =
    opts.source === "api"
      ? "Exported in API mode: Google Drive API URLs require an OAuth Authorization header that plain URL lists cannot carry, so FDM will get 401 Unauthorized on private files. Switch to Cookie mode (or share the folder as 'Anyone with the link') before importing into FDM."
      : "Cookie mode URLs: public ('Anyone with the link') files work directly in FDM; private files require FDM to have your Google session cookies, and files over ~100 MB may show Google's virus-scan HTML page in standalone FDM.";

  const lines: string[] = [
    `NyoDriveDown — Per-folder FDM URL export (${opts.rootName || topFolder})`,
    `Folders: ${folders.length} | Files: ${folders.reduce((n, f) => n + f.fileCount, 0)}`,
    "",
    `IMPORTANT: ${warning}`,
    "",
    "How to import into Free Download Manager (FDM 6) while keeping folder structure:",
    "1. Chrome already created each matching subfolder below inside your Chrome Downloads folder.",
    "2. For each folder listed below, open its _fdm_urls.txt (or click 'Copy URLs' in NyoDriveDown's side panel).",
    "3. In FDM: Menu (three lines) -> Paste links from clipboard (or import the .txt file),",
    "   then set FDM's Save To folder to that exact matching subfolder.",
    "",
    "Folders:",
  ];

  for (const f of folders) {
    lines.push(`- ${f.folder} (${f.fileCount} ${f.fileCount === 1 ? "file" : "files"}) -> ${f.listPath}`);
    for (const name of f.names) lines.push(`    * ${name}`);
  }

  const readmeText = `${lines.join("\n")}\n`;
  filesToWrite.push({ filename: readmePath, content: readmeText });

  return {
    summary: { readmePath, folders, warning },
    readmeText,
    filesToWrite,
  };
}
