/**
 * Suggestions to switch from cookie mode to API mode. They are only ever suggestions: API mode needs a
 * one-time Google Cloud setup, so Nyo Drive Assistant never switches by itself.
 */
export interface SuspectFolder {
  id: string;
  name: string;
  count: number;
}

export interface RepeatedFailure {
  message: string;
  count: number;
}

const SETUP_NOTE = 'API mode needs the one-time Google Cloud setup in SETUP.md ("Optional backup mode").';

export const SWITCHED_TO_API = `Switched to API mode. ${SETUP_NOTE} Then scan again.`;

export function truncationText(folders: SuspectFolder[]): string {
  const [first, ...rest] = folders;
  if (!first) return "";
  const more = rest.length ? ` (and ${rest.length} more ${rest.length === 1 ? "folder" : "folders"} with a round count)` : "";
  return (
    `Cookie mode found exactly ${first.count.toLocaleString("en-US")} items in "${first.name}"${more}. ` +
    "Drive's folder page may stop at that number, so files could be missing. Compare with the count Drive shows; " +
    `if Drive shows more, use API mode for this folder. ${SETUP_NOTE}`
  );
}

export function repeatedFailureText(r: RepeatedFailure): string {
  return `${r.count.toLocaleString("en-US")} files failed the same way in cookie mode ("${r.message}"). API mode may be able to get them. ${SETUP_NOTE}`;
}
