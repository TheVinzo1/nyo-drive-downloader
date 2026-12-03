import type { ConnectionMode, DocsMode, Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  mode: "cookie",
  parallel: 3,
  keepStructure: true,
  docsMode: "skip",
  skipDownloaded: true,
  topFolderName: "",
  notify: true,
};

const DOCS_MODES: DocsMode[] = ["skip", "office", "pdf"];
const MODES: ConnectionMode[] = ["cookie", "api"];

/** Fill gaps and clamp values so bad stored data can never break the queue. */
export function normalizeSettings(raw: Partial<Settings> | undefined | null): Settings {
  const r = raw ?? {};
  const parallel = Math.round(Number(r.parallel));
  return {
    mode: MODES.includes(r.mode as ConnectionMode) ? (r.mode as ConnectionMode) : DEFAULT_SETTINGS.mode,
    parallel: Number.isFinite(parallel) ? Math.min(8, Math.max(1, parallel)) : DEFAULT_SETTINGS.parallel,
    keepStructure: typeof r.keepStructure === "boolean" ? r.keepStructure : DEFAULT_SETTINGS.keepStructure,
    docsMode: DOCS_MODES.includes(r.docsMode as DocsMode) ? (r.docsMode as DocsMode) : DEFAULT_SETTINGS.docsMode,
    skipDownloaded: typeof r.skipDownloaded === "boolean" ? r.skipDownloaded : DEFAULT_SETTINGS.skipDownloaded,
    topFolderName: typeof r.topFolderName === "string" ? r.topFolderName.trim().slice(0, 100) : "",
    notify: typeof r.notify === "boolean" ? r.notify : DEFAULT_SETTINGS.notify,
  };
}
