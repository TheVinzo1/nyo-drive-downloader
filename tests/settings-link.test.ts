import { describe, expect, it } from "vitest";
import { parseFolderLink } from "../src/lib/folder-link";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/lib/settings";

describe("connection mode setting", () => {
  it("defaults to cookie mode, also for settings saved before the mode existed", () => {
    expect(DEFAULT_SETTINGS.mode).toBe("cookie");
    expect(normalizeSettings({ parallel: 2 }).mode).toBe("cookie");
    expect(normalizeSettings({ mode: "nonsense" as never }).mode).toBe("cookie");
  });

  it("keeps API mode when chosen", () => {
    expect(normalizeSettings({ mode: "api" }).mode).toBe("api");
  });
});

describe("download engine and parallel settings", () => {
  it("defaults to chrome engine and clamps parallel to 1..16", () => {
    expect(DEFAULT_SETTINGS.engine).toBe("chrome");
    expect(normalizeSettings({}).engine).toBe("chrome");
    expect(normalizeSettings({ engine: "bad" as never }).engine).toBe("chrome");
    expect(normalizeSettings({ engine: "fdm-export" }).engine).toBe("fdm-export");
    expect(normalizeSettings({ parallel: 12 }).parallel).toBe(12);
    expect(normalizeSettings({ parallel: 99 }).parallel).toBe(16);
    expect(normalizeSettings({ parallel: 0 }).parallel).toBe(1);
  });
});

describe("parseFolderLink: which Google account", () => {
  it("reads /u/<n>/ from the address bar link", () => {
    expect(parseFolderLink("https://drive.google.com/drive/u/1/folders/1AbCdEfGhIjKlMn")).toEqual({ id: "1AbCdEfGhIjKlMn", authUser: "1" });
  });

  it("reads authuser= (number or e-mail) and keeps the resource key", () => {
    expect(parseFolderLink("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn?resourcekey=0-x&authuser=me%40school.edu")).toEqual({
      id: "1AbCdEfGhIjKlMn",
      resourceKey: "0-x",
      authUser: "me@school.edu",
    });
  });

  it("leaves the account out when the link does not name one", () => {
    expect(parseFolderLink("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn")).toEqual({ id: "1AbCdEfGhIjKlMn" });
  });
});
