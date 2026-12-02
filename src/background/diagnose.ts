import { isSignInUrl } from "../lib/cookie-drive";
import { formatReport, runDiagnostics, type DiagnosticsResult } from "../lib/diagnostics";
import { formatBytes } from "../lib/format";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function cleanup(id: number): Promise<void> {
  await chrome.downloads.cancel(id).catch(() => {});
  await chrome.downloads.removeFile(id).catch(() => {});
  await chrome.downloads.erase({ id }).catch(() => {});
}

/** Start a real Chrome download (cookies are added by Chrome), stop as soon as data arrives, delete it. */
async function tryDownload(url: string, filename: string): Promise<{ ok: boolean; detail: string }> {
  const id = await chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false });
  try {
    for (let i = 0; i < 60; i++) {
      const [d] = await chrome.downloads.search({ id });
      if (!d) return { ok: false, detail: "The test download disappeared from Chrome's list" };
      if (d.state === "interrupted") return { ok: false, detail: `Chrome stopped the download: ${d.error ?? "unknown error"}` };
      const signIn = isSignInUrl(d.finalUrl ?? "");
      if ((d.bytesReceived > 0 || d.state === "complete") && (signIn || /text\/html/i.test(d.mime ?? ""))) {
        return { ok: false, detail: signIn ? "Chrome was sent to the Google sign-in page" : `Chrome got a web page (${d.mime}) instead of the file` };
      }
      if (d.bytesReceived > 0 || d.state === "complete") {
        const total = d.totalBytes > 0 ? `, ${formatBytes(d.totalBytes)} in total` : "";
        return { ok: true, detail: `Chrome received file data (${d.mime || "unknown type"}${total}); the test download was removed` };
      }
      await sleep(500);
    }
    return { ok: false, detail: "No data arrived within 30 seconds" };
  } finally {
    await cleanup(id);
  }
}

export async function diagnose(link: string, realDownload = false): Promise<{ diagnostics: DiagnosticsResult; report: string }> {
  const diagnostics = await runDiagnostics(
    {
      fetch: (input, init) => fetch(input, init),
      hasHostAccess: (origin) => chrome.permissions.contains({ origins: [`${origin}/*`] }),
      tryDownload,
    },
    { link, realDownload },
  );
  const report = formatReport(diagnostics, { version: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
  return { diagnostics, report };
}
