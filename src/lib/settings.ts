import type { DocsMode, Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  parallel: 3,
  keepStructure: true,
  docsMode: "skip",
  skipDownloaded: true,
  topFolderName: "",
};

const DOCS_MODES: DocsMode[] = ["skip", "office", "pdf"];

/** Fill gaps and clamp values so bad stored data can never break the queue. */
export function normalizeSettings(raw: Partial<Settings> | undefined | null): Settings {
  const r = raw ?? {};
  const parallel = Math.round(Number(r.parallel));
  return {
    parallel: Number.isFinite(parallel) ? Math.min(8, Math.max(1, parallel)) : DEFAULT_SETTINGS.parallel,
    keepStructure: typeof r.keepStructure === "boolean" ? r.keepStructure : DEFAULT_SETTINGS.keepStructure,
    docsMode: DOCS_MODES.includes(r.docsMode as DocsMode) ? (r.docsMode as DocsMode) : DEFAULT_SETTINGS.docsMode,
    skipDownloaded: typeof r.skipDownloaded === "boolean" ? r.skipDownloaded : DEFAULT_SETTINGS.skipDownloaded,
    topFolderName: typeof r.topFolderName === "string" ? r.topFolderName.trim().slice(0, 100) : "",
  };
}
