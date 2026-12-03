/**
 * The raw Drive folder page cookie mode reads (embeddedfolderview), for troubleshooting.
 * `describeListingPage` goes into diagnostics reports, so it never contains file, folder or account
 * names. `sanitizeListingPage` is for the opt-in "Save listing page" file, which does contain file
 * names (the user is told so) but not e-mail addresses, tokens, cookie values or script contents.
 */

export interface ListingPage {
  requestUrl: string;
  status: number;
  /** Address after redirects (Response.url). */
  finalUrl: string;
  contentType: string;
  html: string;
}

/** Titles of Google's own pages; anything else may be a folder or file name and is not shown. */
const GENERIC_TITLE = /^(Google Drive|Google Docs|Google Accounts|Sign in|Error|Meet Google Drive)\b/i;

function addressShape(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/[A-Za-z0-9_-]{20,}/g, "…");
    const params = [...new Set(u.searchParams.keys())];
    return `${u.hostname}${path}${params.length ? `?${params.join("&")}` : ""}`;
  } catch {
    return "(unreadable address)";
  }
}

const hasClass = (html: string, name: string) => new RegExp(`class="(?:[^"]*\\s)?${name}(?:\\s[^"]*)?"`).test(html);

export function describeListingPage(p: ListingPage): string {
  const parts = [`HTTP ${p.status}`, p.contentType.split(";")[0]?.trim() || "no content type", `${Math.max(1, Math.round(p.html.length / 1024))} KB`];
  const asked = addressShape(p.requestUrl);
  const got = addressShape(p.finalUrl || p.requestUrl);
  parts.push(got === asked ? `address ${got}` : `redirected to ${got}`);
  const title = p.html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim();
  parts.push(!title ? "no title" : GENERIC_TITLE.test(title) ? `title "${title.slice(0, 60)}"` : "title hidden (could be a folder name)");

  const found: string[] = [];
  if (/id="flip-contents"/.test(p.html)) found.push("flip-contents");
  if (hasClass(p.html, "flip-entries")) {
    const n = (p.html.match(/<div\b[^>]*class="(?:[^"]*\s)?flip-entry(?:\s[^"]*)?"/g) ?? []).length;
    found.push(`flip-entries with ${n} entries`);
  } else found.push("no flip-entries");
  if (/_DRIVE_ivd/.test(p.html)) found.push("Drive app data (_DRIVE_ivd)");
  if (/accounts\.google\.com\/(?:ServiceLogin|v3\/signin|AccountChooser)/.test(p.html)) found.push("sign-in link");
  if (/request ?access|requestAccess/i.test(p.html)) found.push("request-access text");
  if (/<form\b/i.test(p.html)) found.push("a form");
  return `${parts.join(", ")}; ${found.join(", ")}`;
}

const EMAIL = /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

const SCRIPT_MARKERS = ["_DRIVE_ivd", "WIZ_global_data", "fragmentHandler", "AF_initDataCallback"];

export function sanitizeListingPage(html: string): string {
  return (
    html
      .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (_all, open: string, body: string, close: string) => {
        const marks = SCRIPT_MARKERS.filter((m) => body.includes(m));
        return `${open}/* Nyo Drive Assistant: script removed, ${body.length} characters${marks.length ? `, mentions ${marks.join(", ")}` : ""} */${close}`;
      })
      .replace(/\bnonce="[^"]*"/gi, 'nonce=""')
      .replace(/(<meta\b[^>]*name="[^"]*(?:token|csrf|xsrf)[^"]*"[^>]*content=")[^"]*"/gi, '$1[removed]"')
      .replace(/(<input\b[^>]*type="hidden"[^>]*value=")[^"]*"/gi, '$1[removed]"')
      .replace(EMAIL, "[e-mail removed]")
      .replace(/AIza[0-9A-Za-z_-]{30,}/g, "[key removed]")
      .replace(/ya29\.[0-9A-Za-z._-]+/g, "[token removed]")
      .replace(/\b((?:__Secure-|__Host-)[\w-]+|SID|HSID|SSID|APISID|SAPISID|NID|OSID|LSID)=[^;\s"'&<]+/g, "$1=[removed]")
      // Thumbnail addresses and other opaque values this long work like access tokens; IDs are shorter.
      .replace(/[A-Za-z0-9_\-+=]{60,}/g, "[long value removed]")
  );
}

export function buildListingPageFile(pages: ListingPage[], env: { version: string; savedAt: number }): { filename: string; text: string } {
  const stamp = new Date(env.savedAt).toISOString().slice(0, 19).replace(/:/g, "-");
  const header = [
    `<!-- Saved by Nyo Drive Assistant ${env.version} on ${new Date(env.savedAt).toISOString()} to troubleshoot cookie mode.`,
    "     This file CONTAINS THE NAMES OF FILES AND FOLDERS in the Drive folder that was opened.",
    "     Cookies are never part of a page. E-mail addresses, tokens, keys, hidden form values,",
    "     long opaque values and script contents were removed before saving.",
    "     Nothing was sent anywhere: share this file only if you want to. -->",
  ].join("\n");
  const sections = pages.map((p, i) =>
    [
      `<!-- ===== Nyo Drive Assistant listing page ${i + 1} of ${pages.length} =====`,
      `     Requested: ${p.requestUrl.replace(EMAIL, "[e-mail removed]")}`,
      `     Final address: ${(p.finalUrl || p.requestUrl).replace(EMAIL, "[e-mail removed]")}`,
      `     HTTP ${p.status}, ${p.contentType || "no content type"}, ${p.html.length} characters before cleaning`,
      `     Summary: ${describeListingPage(p)} -->`,
      sanitizeListingPage(p.html),
    ].join("\n"),
  );
  return { filename: `nyo-drive-assistant-listing-page-${stamp}.html`, text: `${header}\n${sections.join("\n\n")}\n` };
}
