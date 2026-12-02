import { describe, expect, it } from "vitest";
import {
  buildLocalPath,
  createUniquifier,
  sanitizeSegment,
  MAX_RELATIVE_PATH,
} from "../src/lib/sanitize";

describe("sanitizeSegment", () => {
  it("strips Windows-illegal characters", () => {
    expect(sanitizeSegment('a<b>c:d"e/f\\g|h?i*j.txt')).toBe("abcdefghij.txt");
  });

  it("strips control characters", () => {
    expect(sanitizeSegment("a\u0000b\u001fc.txt")).toBe("abc.txt");
  });

  it("removes trailing dots and spaces", () => {
    expect(sanitizeSegment("report. . ")).toBe("report");
    expect(sanitizeSegment("  lead.txt")).toBe("lead.txt");
  });

  it("renames reserved device names, with or without extension", () => {
    for (const bad of ["CON", "prn", "AUX", "NUL", "COM1", "com9", "LPT1", "lpt9"]) {
      expect(sanitizeSegment(bad)).toBe(`_${bad}`);
      expect(sanitizeSegment(`${bad}.txt`)).toBe(`_${bad}.txt`);
    }
  });

  it("does not touch names that only start with a reserved word", () => {
    expect(sanitizeSegment("console.log")).toBe("console.log");
    expect(sanitizeSegment("COM10")).toBe("COM10");
  });

  it("falls back to a placeholder when nothing is left", () => {
    expect(sanitizeSegment("???")).toBe("_");
    expect(sanitizeSegment("...")).toBe("_");
    expect(sanitizeSegment("")).toBe("_");
  });

  it("keeps unicode and spaces", () => {
    expect(sanitizeSegment("My Jarvis ফাইল 日本語.mp4")).toBe("My Jarvis ফাইল 日本語.mp4");
  });
});

describe("buildLocalPath", () => {
  it("joins sanitized segments with forward slashes", () => {
    expect(buildLocalPath(["Root", "Sub:1", "a?.txt"])).toBe("Root/Sub1/a.txt");
  });

  it("keeps short paths unchanged", () => {
    expect(buildLocalPath(["R", "S", "f.mp4"])).toBe("R/S/f.mp4");
  });

  it("keeps the whole path under 240 characters, leaving room for Windows' 260 limit", () => {
    expect(MAX_RELATIVE_PATH).toBe(240);
    expect(buildLocalPath(["Root", "d".repeat(100), "e".repeat(300) + ".pdf"]).length).toBeLessThanOrEqual(240);
  });

  it("shortens long paths under the limit and keeps the extension", () => {
    const long = "x".repeat(200) + ".mp4";
    const p = buildLocalPath(["Root", "d".repeat(120), long]);
    expect(p.length).toBeLessThanOrEqual(MAX_RELATIVE_PATH);
    expect(p.endsWith(".mp4")).toBe(true);
    expect(p.startsWith("Root/")).toBe(true);
    expect(p.split("/")).toHaveLength(3);
  });

  it("shortens many deep folders", () => {
    const dirs = Array.from({ length: 20 }, (_, i) => `folder-number-${i}-` + "z".repeat(30));
    const p = buildLocalPath([...dirs, "file.pdf"]);
    expect(p.length).toBeLessThanOrEqual(MAX_RELATIVE_PATH);
    expect(p.endsWith("/file.pdf")).toBe(true);
  });

  it("never produces empty segments or trailing dots after shortening", () => {
    const p = buildLocalPath(["R", "a".repeat(300) + ". ", "b".repeat(300) + ".txt"]);
    for (const seg of p.split("/")) {
      expect(seg.length).toBeGreaterThan(0);
      expect(/[. ]$/.test(seg)).toBe(false);
    }
  });

  it("handles a long extension without dropping below the limit", () => {
    const p = buildLocalPath(["R", "n".repeat(260) + "." + "e".repeat(30)]);
    expect(p.length).toBeLessThanOrEqual(MAX_RELATIVE_PATH);
  });
});

describe("createUniquifier", () => {
  it("returns the path unchanged the first time", () => {
    const u = createUniquifier();
    expect(u.claim("R/a.txt")).toEqual({ path: "R/a.txt", renamed: false });
  });

  it("adds (2), (3) before the extension for duplicates", () => {
    const u = createUniquifier();
    u.claim("R/a.txt");
    expect(u.claim("R/a.txt")).toEqual({ path: "R/a (2).txt", renamed: true });
    expect(u.claim("R/a.txt")).toEqual({ path: "R/a (3).txt", renamed: true });
  });

  it("is case-insensitive like Windows", () => {
    const u = createUniquifier();
    u.claim("R/Photo.JPG");
    expect(u.claim("R/photo.jpg").renamed).toBe(true);
  });

  it("does not collide with a name that already looks like a suffix", () => {
    const u = createUniquifier();
    u.claim("R/a (2).txt");
    u.claim("R/a.txt");
    expect(u.claim("R/a.txt").path).toBe("R/a (3).txt");
  });

  it("handles names without an extension", () => {
    const u = createUniquifier();
    u.claim("R/notes");
    expect(u.claim("R/notes").path).toBe("R/notes (2)");
  });
});
