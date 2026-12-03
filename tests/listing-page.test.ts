import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEmbeddedFolderView } from "../src/lib/cookie-drive";
import { buildListingPageFile, describeListingPage, sanitizeListingPage, type ListingPage } from "../src/lib/listing-page";

const GDOWN = readFileSync(new URL("./fixtures/embeddedfolderview-gdown.html", import.meta.url), "utf8");
const REQ = "https://drive.google.com/embeddedfolderview?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345&authuser=2";

const page = (over: Partial<ListingPage> = {}): ListingPage => ({
  requestUrl: REQ,
  status: 200,
  finalUrl: REQ,
  contentType: "text/html; charset=utf-8",
  html: "<html><head><title>Secret Holiday Plans</title></head><body><div id=\"flip-contents\"></div></body></html>",
  ...over,
});

describe("describeListingPage (goes into the diagnostics report, so no names)", () => {
  it("reports status, size, address shape and markers, but hides a title that could be a folder name", () => {
    const d = describeListingPage(page());
    expect(d).toMatch(/HTTP 200/);
    expect(d).toMatch(/text\/html/);
    expect(d).toMatch(/drive\.google\.com\/embeddedfolderview\?id&authuser/);
    expect(d).toMatch(/title hidden/);
    expect(d).toMatch(/flip-contents/);
    expect(d).toMatch(/no flip-entries/);
    expect(d).not.toMatch(/Secret|Holiday|1AbCdEfGhIjKlMnOpQrStUvWxYz012345/);
  });

  it("shows generic Google page titles and notes redirects, sign-in links and the full Drive app", () => {
    const d = describeListingPage(
      page({
        finalUrl: "https://drive.google.com/drive/u/2/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz012345",
        html: '<html><head><title>Google Drive - You need access</title></head><body><a href="https://accounts.google.com/ServiceLogin?continue=x">Sign in</a><script>window._DRIVE_ivd = "x";</script></body></html>',
      }),
    );
    expect(d).toMatch(/title "Google Drive - You need access"/);
    expect(d).toMatch(/redirected to drive\.google\.com\/drive\/u\/2\/folders\/…/);
    expect(d).toMatch(/sign-in link/);
    expect(d).toMatch(/Drive app data \(_DRIVE_ivd\)/);
  });

  it("counts entries on a normal listing", () => {
    expect(describeListingPage(page({ html: GDOWN }))).toMatch(/flip-entries with 16 entries/);
  });
});

describe("sanitizeListingPage", () => {
  const dirty = [
    "<html><head><title>Google Drive</title>",
    '<meta name="xsrf-token" content="AbC123secret">',
    '<script nonce="n0nceValue123">window.WIZ_global_data = {"SNlM0e":"AKlEn5token","oPEP7c":"me@example.com"};</script>',
    "</head><body>",
    "<p>Signed in as someone.else@gmail.com</p>",
    '<input type="hidden" name="at" value="AFoagUtokenvalue">',
    "<p>key AIzaSyA1234567890abcdefghijklmnopqrstuv and ya29.a0AfH6SMBtokenvalue</p>",
    "<p>SID=abc123def; __Secure-3PSID=xyz789</p>",
    `<img src="https://lh3.googleusercontent.com/${"x".repeat(120)}=s190">`,
    "</body></html>",
  ].join("\n");
  const clean = sanitizeListingPage(dirty);

  it("removes e-mail addresses, tokens, keys, cookie values, hidden form values and script contents", () => {
    for (const secret of ["AbC123secret", "AKlEn5token", "me@example.com", "someone.else@gmail.com", "AFoagUtokenvalue", "AIzaSyA1234567890", "ya29.a0AfH6", "abc123def", "xyz789", "n0nceValue123", "x".repeat(120)]) {
      expect(clean).not.toContain(secret);
    }
    expect(clean).toMatch(/script removed, \d+ characters, mentions WIZ_global_data/);
  });

  it("keeps the listing itself readable: a sanitized real page parses to the same entries", () => {
    expect(parseEmbeddedFolderView(sanitizeListingPage(GDOWN))).toEqual(parseEmbeddedFolderView(GDOWN));
  });
});

describe("buildListingPageFile", () => {
  it("starts with a header that says it contains file names and what was removed, one section per page", () => {
    const file = buildListingPageFile([page(), page({ requestUrl: "https://drive.google.com/u/2/embeddedfolderview?id=x", status: 404 })], { version: "0.2.0", savedAt: Date.UTC(2026, 11, 2, 17, 0) });
    expect(file.filename).toBe("nyo-drive-assistant-listing-page-2026-12-02T17-00-00.html");
    expect(file.text).toMatch(/contains the names of files and folders/i);
    expect(file.text).toMatch(/e-mail addresses, tokens/i);
    expect(file.text.match(/Nyo Drive Assistant listing page \d of 2/g)).toHaveLength(2);
    expect(file.text).toContain(REQ);
    expect(file.text).toMatch(/HTTP 404/);
  });
});
