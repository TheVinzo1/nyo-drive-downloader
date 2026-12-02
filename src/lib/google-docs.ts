import type { DocsMode } from "./types";

const OFFICE = {
  "application/vnd.google-apps.document": {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ext: ".docx",
  },
  "application/vnd.google-apps.spreadsheet": {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ext: ".xlsx",
  },
  "application/vnd.google-apps.presentation": {
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ext: ".pptx",
  },
} as const;

const PDF = { mime: "application/pdf", ext: ".pdf" } as const;
const PDF_ONLY = new Set([
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.presentation",
  "application/vnd.google-apps.drawing",
]);

export interface ExportTarget {
  mime: string;
  ext: string;
}

/** What to export a Google-native file as, or null if it cannot (or should not) be exported. */
export function exportTarget(mimeType: string, mode: DocsMode): ExportTarget | null {
  if (mode === "skip") return null;
  if (!PDF_ONLY.has(mimeType)) return null;
  if (mode === "pdf") return PDF;
  return OFFICE[mimeType as keyof typeof OFFICE] ?? PDF;
}

export function describeGoogleType(mimeType: string): string {
  return mimeType.replace("application/vnd.google-apps.", "Google ").replace("Google document", "Google Doc")
    .replace("Google spreadsheet", "Google Sheet")
    .replace("Google presentation", "Google Slides");
}
