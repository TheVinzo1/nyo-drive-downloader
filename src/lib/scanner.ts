import { DriveApiError } from "./drive-client";
import { describeGoogleType, exportTarget } from "./google-docs";
import { fileKind } from "./kind";
import { buildLocalPath, createUniquifier, sanitizeSegment } from "./sanitize";
import {
  FOLDER_MIME,
  GOOGLE_APPS_PREFIX,
  SHORTCUT_MIME,
  type DriveFile,
  type FolderRef,
  type ScanFile,
  type ScanProblem,
  type ScanProgress,
  type ScanResult,
  type Settings,
} from "./types";

/** The part of the Drive client the scanner needs. Lets tests pass a fake. */
export interface DriveReader {
  getFile(ref: FolderRef): Promise<DriveFile>;
  listChildren(folder: FolderRef): AsyncGenerator<DriveFile[]>;
}

export interface ScanOptions {
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
  /** Folders listed at the same time. */
  concurrency?: number;
}

type ScanSettings = Pick<Settings, "docsMode" | "keepStructure" | "topFolderName">;

interface Job {
  folder: FolderRef;
  dirs: string[];
}

interface RawFile {
  dirs: string[];
  file: DriveFile;
  mode: "media" | "export";
  exportMime?: string;
  exportExt?: string;
}

const CANCELLED = "Scan cancelled";

export async function scanFolder(
  drive: DriveReader,
  rootRef: FolderRef,
  settings: ScanSettings,
  opts: ScanOptions = {},
): Promise<ScanResult> {
  const { signal, onProgress } = opts;
  const checkAbort = () => {
    if (signal?.aborted) throw new Error(CANCELLED);
  };

  let root = await drive.getFile(rootRef);
  let resolvedRef: FolderRef = rootRef;
  if (root.mimeType === SHORTCUT_MIME && root.shortcutDetails) {
    resolvedRef = { id: root.shortcutDetails.targetId, resourceKey: root.shortcutDetails.targetResourceKey };
    root = await drive.getFile(resolvedRef);
  }
  if (root.mimeType !== FOLDER_MIME) throw new Error("That link is not a folder.");

  const rootName = settings.topFolderName.trim() || root.name;
  const rootRefFinal: FolderRef = { id: root.id, resourceKey: root.resourceKey ?? resolvedRef.resourceKey };

  const raw: RawFile[] = [];
  const blockedRaw: { dirs: string[]; name: string; reason: string }[] = [];
  const skippedRaw: { dirs: string[]; name: string; reason: string }[] = [];
  const visited = new Set<string>([root.id]);
  const pending: Job[] = [{ folder: rootRefFinal, dirs: [] }];
  let folders = 0;
  let fileCount = 0;
  let bytes = 0;

  const report = () => onProgress?.({ folders, files: fileCount, bytes });

  const addFile = (dirs: string[], file: DriveFile) => {
    if (file.capabilities?.canDownload === false) {
      blockedRaw.push({ dirs, name: file.name, reason: "Blocked by owner" });
      return;
    }
    if (file.mimeType.startsWith(GOOGLE_APPS_PREFIX)) {
      const target = exportTarget(file.mimeType, settings.docsMode);
      if (!target) {
        const why =
          settings.docsMode === "skip"
            ? `${describeGoogleType(file.mimeType)} has no file to download (export is off in settings)`
            : `${describeGoogleType(file.mimeType)} cannot be exported`;
        skippedRaw.push({ dirs, name: file.name, reason: why });
        return;
      }
      raw.push({ dirs, file, mode: "export", exportMime: target.mime, exportExt: target.ext });
      fileCount++;
      report();
      return;
    }
    raw.push({ dirs, file, mode: "media" });
    fileCount++;
    bytes += Number(file.size ?? 0) || 0;
    report();
  };

  const handleShortcut = async (job: Job, entry: DriveFile) => {
    const t = entry.shortcutDetails;
    if (!t) return;
    const ref: FolderRef = { id: t.targetId, resourceKey: t.targetResourceKey };
    if (t.targetMimeType === FOLDER_MIME) {
      if (visited.has(t.targetId)) return;
      visited.add(t.targetId);
      pending.push({ folder: ref, dirs: [...job.dirs, entry.name] });
      return;
    }
    try {
      const target = await drive.getFile(ref);
      addFile(job.dirs, target);
    } catch (e) {
      if (e instanceof DriveApiError && (e.status === 403 || e.status === 404)) {
        skippedRaw.push({ dirs: job.dirs, name: entry.name, reason: `Shortcut target is not accessible (${e.status})` });
        return;
      }
      throw e;
    }
  };

  const processJob = async (job: Job) => {
    folders++;
    report();
    try {
      for await (const page of drive.listChildren(job.folder)) {
        checkAbort();
        for (const entry of page) {
          if (entry.mimeType === FOLDER_MIME) {
            if (visited.has(entry.id)) continue;
            visited.add(entry.id);
            pending.push({ folder: { id: entry.id, resourceKey: entry.resourceKey }, dirs: [...job.dirs, entry.name] });
          } else if (entry.mimeType === SHORTCUT_MIME) {
            await handleShortcut(job, entry);
          } else {
            addFile(job.dirs, entry);
          }
        }
      }
    } catch (e) {
      if (e instanceof DriveApiError && (e.status === 403 || e.status === 404) && job.dirs.length > 0) {
        const name = job.dirs[job.dirs.length - 1] as string;
        skippedRaw.push({ dirs: job.dirs.slice(0, -1), name, reason: `Could not read folder (${e.status} ${e.reason || e.message})` });
        return;
      }
      throw e;
    }
  };

  let active = 0;
  let waiters: (() => void)[] = [];
  const wake = () => {
    const w = waiters;
    waiters = [];
    w.forEach((fn) => fn());
  };
  const worker = async () => {
    for (;;) {
      checkAbort();
      const job = pending.shift();
      if (job) {
        active++;
        try {
          await processJob(job);
        } finally {
          active--;
          wake();
        }
      } else if (active === 0) {
        wake();
        return;
      } else {
        await new Promise<void>((r) => waiters.push(r));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  checkAbort();

  const top = sanitizeSegment(rootName);
  const toPath = (dirs: string[], name: string) =>
    buildLocalPath(settings.keepStructure ? [top, ...dirs, name] : [top, name]);

  const sortKey = (r: RawFile) => `${[...r.dirs, r.file.name].join("/").toLowerCase()}\u0000${r.file.id}`;
  raw.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));

  const uniq = createUniquifier();
  const files: ScanFile[] = [];
  const duplicates: ScanProblem[] = [];
  for (const r of raw) {
    let name = r.file.name;
    if (r.mode === "export" && r.exportExt && !name.toLowerCase().endsWith(r.exportExt)) name += r.exportExt;
    const wanted = toPath(r.dirs, name);
    const { path, renamed } = uniq.claim(wanted);
    if (renamed) {
      duplicates.push({ path, name: r.file.name, reason: `Same name as another file in this folder; saved as "${path.split("/").pop()}"` });
      console.info(`[Nyo Drive Assistant] duplicate name renamed: ${wanted} -> ${path}`);
    }
    const mimeType = r.file.mimeType;
    const sf: ScanFile = {
      id: r.file.id,
      name: path.split("/").pop() as string,
      path,
      treePath: path.split("/").slice(1),
      size: r.mode === "media" ? Number(r.file.size ?? 0) || 0 : 0,
      mimeType,
      kind: fileKind(mimeType, name),
      md5: r.file.md5Checksum,
      resourceKey: r.file.resourceKey,
      mode: r.mode,
      exportMime: r.exportMime,
    };
    if (r.mode === "media" && r.file.size === undefined) sf.sizeUnknown = true;
    const modified = r.file.modifiedTime ? Date.parse(r.file.modifiedTime) : NaN;
    if (Number.isFinite(modified)) sf.modifiedTime = modified;
    files.push(sf);
  }

  const problem = (p: { dirs: string[]; name: string; reason: string }): ScanProblem => ({
    path: toPath(p.dirs, p.name),
    name: p.name,
    reason: p.reason,
  });

  return {
    root: { id: root.id, name: rootName, resourceKey: rootRefFinal.resourceKey },
    files,
    blocked: blockedRaw.map(problem),
    skipped: skippedRaw.map(problem),
    duplicates,
    folderCount: folders,
    scannedAt: Date.now(),
  };
}
