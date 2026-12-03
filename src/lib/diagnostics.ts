/**
 * Cookie-mode self check. Runs the same requests a real scan and download would make, one step at a
 * time, and stops at the first step that fails so the user (or a developer reading the report) can
 * see exactly where Google said no. The report never contains file or folder names.
 */
import { cookieDownloadUrl, describeCheck, probeCookieDownload } from "./cookie-download";
import { CookieDriveReader, CookieSignInError, DRIVE_ORIGIN, DrivePageError, fetchWithSession } from "./cookie-drive";
import { DriveApiError } from "./drive-client";
import { parseFolderLink } from "./folder-link";
import { formatBytes } from "./format";
import { FOLDER_MIME, GOOGLE_APPS_PREFIX, type DriveFile } from "./types";

export const COOKIE_ORIGINS = ["https://drive.google.com", "https://drive.usercontent.google.com", "https://docs.google.com", "https://*.googleusercontent.com"];

export type StepId = "link" | "access" | "signin" | "list" | "download" | "export" | "chrome";
export type StepStatus = "pass" | "fail" | "warn" | "skip";

export interface DiagnosticStep {
  id: StepId;
  title: string;
  status: StepStatus;
  detail: string;
}

export interface DiagnosticsResult {
  ok: boolean;
  failedStep?: StepId;
  advice?: string;
  steps: DiagnosticStep[];
  ranAt: number;
}

export interface DiagnosticsDeps {
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  hasHostAccess: (origin: string) => Promise<boolean>;
  /** Start a real Chrome download of `url`, stop it once data arrives, remove it. */
  tryDownload?: (url: string, filename: string) => Promise<{ ok: boolean; detail: string }>;
}

const TITLES: Record<StepId, string> = {
  link: "Folder link",
  access: "Site access for the extension",
  signin: "Signed in to Drive",
  list: "List the folder (embeddedfolderview)",
  download: "File download link",
  export: "Google Docs export link",
  chrome: "Real Chrome download with cookies",
};

const API_HINT = "If cookie mode keeps failing here, switch to API mode in Settings (needs the one-time Google Cloud setup in SETUP.md).";

export function signInCheckUrl(authUser?: string): string {
  if (authUser && /^\d+$/.test(authUser)) return `${DRIVE_ORIGIN}/drive/u/${authUser}/my-drive`;
  return authUser ? `${DRIVE_ORIGIN}/drive/my-drive?authuser=${encodeURIComponent(authUser)}` : `${DRIVE_ORIGIN}/drive/my-drive`;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function runDiagnostics(deps: DiagnosticsDeps, input: { link: string; realDownload?: boolean }): Promise<DiagnosticsResult> {
  const ids: StepId[] = ["link", "access", "signin", "list", "download", "export"];
  if (input.realDownload && deps.tryDownload) ids.push("chrome");
  const steps: DiagnosticStep[] = ids.map((id) => ({ id, title: TITLES[id], status: "skip", detail: "Not run" }));
  const step = (id: StepId) => steps.find((s) => s.id === id)!;
  const result: DiagnosticsResult = { ok: false, steps, ranAt: Date.now() };
  const fail = (id: StepId, detail: string, advice: string): DiagnosticsResult => {
    Object.assign(step(id), { status: "fail", detail });
    result.failedStep = id;
    result.advice = advice;
    console.warn(`[Nyo Drive Assistant] diagnostics: step "${TITLES[id]}" failed: ${detail}`);
    return result;
  };
  const pass = (id: StepId, detail: string, status: StepStatus = "pass") => {
    Object.assign(step(id), { status, detail });
    console.info(`[Nyo Drive Assistant] diagnostics: ${TITLES[id]}: ${status} - ${detail}`);
  };

  const parsed = parseFolderLink(input.link);
  if (!parsed) return fail("link", "That is not a Google Drive folder link.", "Open the folder in Drive and copy the address from the browser's address bar (it contains /folders/).");
  pass(
    "link",
    `Folder ID found${parsed.resourceKey ? ", with a resource key" : ""}; ${parsed.authUser ? `account /u/${parsed.authUser}/` : "default Google account (/u/0/)"}`,
  );

  const missing: string[] = [];
  for (const origin of COOKIE_ORIGINS) if (!(await deps.hasHostAccess(origin).catch(() => false))) missing.push(origin.replace("https://", ""));
  if (missing.length) {
    return fail(
      "access",
      `Chrome does not let the extension reach: ${missing.join(", ")}`,
      "Open chrome://extensions, click Details on Nyo Drive Assistant, and under Site access allow these sites (or choose 'On all sites').",
    );
  }
  pass("access", "The extension may reach Drive, Drive downloads and Docs");

  const session = { fetch: deps.fetch, sleep: deps.sleep, maxRetries: 1 };
  try {
    const res = await fetchWithSession(session, signInCheckUrl(parsed.authUser));
    if (!res.ok) throw new Error(`Drive answered HTTP ${res.status}`);
    void res.body?.cancel().catch(() => {});
    pass("signin", "Drive opens without asking to sign in");
  } catch (e) {
    const signIn = e instanceof CookieSignInError;
    return fail(
      "signin",
      signIn ? "Drive redirected to the Google sign-in page" : errorText(e),
      signIn
        ? `Open drive.google.com in this Chrome profile and sign in. With several Google accounts, open the folder in Drive with the right account and use that address (it contains /u/1/ for the second account). ${API_HINT}`
        : `Check the internet connection and try again. ${API_HINT}`,
    );
  }

  const reader = new CookieDriveReader({ ...session, authUser: parsed.authUser });
  let entries: DriveFile[];
  try {
    await reader.getFile(parsed);
    entries = [];
    for await (const page of reader.listChildren(parsed)) entries.push(...page);
  } catch (e) {
    const advice =
      e instanceof DrivePageError && e.noList
        ? `Open the folder in Drive with the same account (the address must have the same /u/<n>/ as the link you tested). If it opens there, press "Save listing page" below and send that file to the developer (it contains file names), or switch to API mode in Settings (SETUP.md, Optional backup mode).`
        : e instanceof DrivePageError
        ? "Drive changed the page cookie mode reads. Switch to API mode in Settings (SETUP.md, Optional backup mode) and tell the developer."
        : e instanceof DriveApiError && e.status === 404
          ? `Drive says the folder does not exist for this account. Check that the signed-in account can open it in Drive, and that the link has the right /u/<n>/ for that account. ${API_HINT}`
          : `${errorText(e)}. ${API_HINT}`;
    return fail("list", errorText(e), advice);
  }
  const folders = entries.filter((e) => e.mimeType === FOLDER_MIME);
  const docs = entries.filter((e) => e.mimeType.startsWith(GOOGLE_APPS_PREFIX) && e.mimeType !== FOLDER_MIME);
  pass("list", `${entries.length} entries: ${folders.length} folders, ${entries.length - folders.length - docs.length} files, ${docs.length} Google Docs/Sheets/Slides`, entries.length ? "pass" : "warn");

  let file = entries.find((e) => !e.mimeType.startsWith(GOOGLE_APPS_PREFIX));
  if (!file && folders[0]) {
    try {
      for await (const page of reader.listChildren(folders[0])) file = page.find((e) => !e.mimeType.startsWith(GOOGLE_APPS_PREFIX));
    } catch {
      /* the listing step already passed; a sub folder problem shows up in the scan */
    }
  }
  let fileUrl: string | undefined;
  if (!file) pass("download", "No regular file in the first two folder levels to test with", "skip");
  else {
    fileUrl = cookieDownloadUrl({ id: file.id, mode: "media", mimeType: file.mimeType, resourceKey: file.resourceKey }, parsed.authUser);
    try {
      let check = await probeCookieDownload(session, fileUrl);
      let note = "";
      if (check.kind === "virus-scan") {
        fileUrl = check.url;
        note = "Drive showed its virus-scan warning; the 'Download anyway' link works";
        check = await probeCookieDownload(session, fileUrl);
      }
      if (check.kind !== "ok") return fail("download", note ? `${note.split(";")[0]}, then: ${describeCheck(check)}` : describeCheck(check), `${describeCheck(check)}. ${API_HINT}`);
      const size = check.size !== undefined ? ` (${formatBytes(check.size)})` : "";
      pass("download", note ? `${note}${size}` : `Drive sends the first file${size}`);
    } catch (e) {
      return fail("download", errorText(e), API_HINT);
    }
  }

  const doc = docs.find((d) => /document|spreadsheet|presentation|drawing/.test(d.mimeType));
  if (!doc) pass("export", "No Google Docs/Sheets/Slides in this folder", "skip");
  else {
    const url = cookieDownloadUrl({ id: doc.id, mode: "export", mimeType: doc.mimeType, exportMime: "application/pdf", resourceKey: doc.resourceKey }, parsed.authUser);
    try {
      const check = await probeCookieDownload(session, url);
      if (check.kind !== "ok") return fail("export", describeCheck(check), `Google Docs export failed: ${describeCheck(check)}. Other files can still download; set Google Docs to "Skip" in Settings, or use API mode.`);
      pass("export", "Docs export answers with a file");
    } catch (e) {
      return fail("export", errorText(e), API_HINT);
    }
  }

  if (ids.includes("chrome")) {
    if (!fileUrl) pass("chrome", "No regular file to test with", "skip");
    else {
      const r = await deps.tryDownload!(fileUrl, `Nyo-Drive-Assistant-diagnostic/test-${Date.now()}.bin`).catch((e) => ({ ok: false, detail: errorText(e) }));
      if (!r.ok) return fail("chrome", r.detail, `Chrome's own download did not get the file even though the check above did. ${API_HINT}`);
      pass("chrome", r.detail);
    }
  }

  result.ok = true;
  return result;
}

export function formatReport(r: DiagnosticsResult, env: { version: string; userAgent: string }): string {
  const lines = [
    `Nyo Drive Assistant ${env.version} diagnostics (cookie mode), ${new Date(r.ranAt).toISOString()}`,
    `Browser: ${env.userAgent}`,
    "",
    ...r.steps.map((s) => `${s.status.toUpperCase().padEnd(4)}  ${s.title}: ${s.detail}`),
    "",
    r.ok ? "Result: every step passed." : `Result: failed at "${TITLES[r.failedStep!]}". ${r.advice ?? ""}`,
  ];
  return lines.join("\n");
}
