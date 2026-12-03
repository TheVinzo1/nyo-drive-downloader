import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COOKIE_ORIGINS } from "../src/lib/diagnostics";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));

describe("manifest", () => {
  it("grants every host cookie mode reads from or downloads through", () => {
    for (const origin of COOKIE_ORIGINS) expect(manifest.host_permissions).toContain(`${origin}/*`);
  });

  it("keeps what API (OAuth) backup mode needs", () => {
    expect(manifest.permissions).toContain("identity");
    expect(manifest.host_permissions).toContain("https://www.googleapis.com/*");
    expect(manifest.oauth2.scopes).toEqual(["https://www.googleapis.com/auth/drive.readonly"]);
  });

  it("asks for api.polar.sh (license check) and nothing else new", () => {
    expect(manifest.host_permissions).toContain("https://api.polar.sh/*");
    expect(manifest.host_permissions.filter((h: string) => /polar/.test(h))).toEqual(["https://api.polar.sh/*"]);
  });

  it("asks for notifications only to say when a batch finishes", () => {
    expect(manifest.permissions).toContain("notifications");
  });

  it("does not ask for cookie or broad host access", () => {
    expect(manifest.permissions).not.toContain("cookies");
    expect(manifest.host_permissions).not.toContain("<all_urls>");
  });
});
