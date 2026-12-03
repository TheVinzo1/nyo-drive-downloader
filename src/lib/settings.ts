import type { ConnectionMode, DocsMode, DownloadEngine, Settings } from "./types";

export const MAX_PARALLEL = 16;

export const DEFAULT_SETTINGS: Settings = {
  mode: "cookie",
  engine: "chrome",
  parallel: 3,
  keepStructure: true,
  docsMode: "skip",
  skipDownloaded: true,
  topFolderName: "",
};

const DOCS_MODES: DocsMode[] = ["skip", "office", "pdf"];
const MODES: ConnectionMode[] = ["cookie", "api"];
const ENGINES: DownloadEngine[] = ["chrome", "fdm-export"];

/** Fill gaps and clamp values so bad stored data can never break the queue. */
export function normalizeSettings(raw: Partial<Settings> | undefined | null): Settings {
  const r = raw ?? {};
  const parallel = Math.round(Number(r.parallel));
  return {
    mode: MODES.includes(r.mode as ConnectionMode) ? (r.mode as ConnectionMode) : DEFAULT_SETTINGS.mode,
    engine: ENGINES.includes(r.engine as DownloadEngine) ? (r.engine as DownloadEngine) : DEFAULT_SETTINGS.engine,
    parallel: Number.isFinite(parallel) ? Math.min(MAX_PARALLEL, Math.max(1, parallel)) : DEFAULT_SETTINGS.parallel,
    keepStructure: typeof r.keepStructure === "boolean" ? r.keepStructure : DEFAULT_SETTINGS.keepStructure,
    docsMode: DOCS_MODES.includes(r.docsMode as DocsMode) ? (r.docsMode as DocsMode) : DEFAULT_SETTINGS.docsMode,
    skipDownloaded: typeof r.skipDownloaded === "boolean" ? r.skipDownloaded : DEFAULT_SETTINGS.skipDownloaded,
    topFolderName: typeof r.topFolderName === "string" ? r.topFolderName.trim().slice(0, 100) : "",
  };
}
