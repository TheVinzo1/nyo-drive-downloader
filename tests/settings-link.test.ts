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
