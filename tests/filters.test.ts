import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTER,
  buildFilterIndex,
  filterIsActive,
  hasModifiedDates,
  hasUnknownSizes,
  mbToBytes,
  runFilter,
  type FileFilter,
} from "../src/lib/filters";
import type { ScanFile } from "../src/lib/types";

const f = (id: string, path: string, size: number, kind: ScanFile["kind"] = "other", extra: Partial<ScanFile> = {}): ScanFile => ({
  id,
  name: path.split("/").pop()!,
  path,
  treePath: path.split("/").slice(1),
  size,
  mimeType: "x/y",
  kind,
  mode: "media",
  ...extra,
});

const day = (iso: string) => Date.parse(iso);

const files = [
  f("1", "R/Holiday.mp4", 5_000_000_000, "video", { modifiedTime: day("2026-01-10T00:00:00Z") }),
  f("2", "R/holiday (final).jpg", 2_000_000, "image", { modifiedTime: day("2026-02-01T00:00:00Z") }),
  f("3", "R/Day 1/clip[1].mp4", 800_000_000, "video", { modifiedTime: day("2026-03-05T00:00:00Z") }),
  f("4", "R/Day 1/notes.pdf", 1000, "doc"),
  f("5", "R/Day 1/mystery.bin", 0, "other", { sizeUnknown: true }),
  f("6", "R/a+b.txt", 10, "doc", { sizeUnknown: true }),
];

const run = (filter: Partial<FileFilter>) => {
  const index = buildFilterIndex(files);
  return [...runFilter(index, { ...DEFAULT_FILTER, ...filter })].map((i) => files[i]!.id);
};

describe("runFilter", () => {
  it("keeps everything with the default filter", () => {
    expect(run({})).toEqual(["1", "2", "3", "4", "5", "6"]);
  });

  it("filters by file type group, several at once", () => {
    expect(run({ groups: ["video"] })).toEqual(["1", "3"]);
    expect(run({ groups: ["video", "image"] })).toEqual(["1", "2", "3"]);
  });

  it("applies min and max size to files with a known size", () => {
    expect(run({ minBytes: 1_000_000 })).toEqual(["1", "2", "3", "5", "6"]);
    expect(run({ maxBytes: 1_000_000 })).toEqual(["4", "5", "6"]);
    expect(run({ minBytes: 1000, maxBytes: 2_000_000 })).toEqual(["2", "4", "5", "6"]);
  });

  it("treats files with an unknown size as included or excluded, as asked", () => {
    expect(run({ minBytes: 1_000_000, unknownSize: "include" })).toContain("5");
    expect(run({ minBytes: 1_000_000, unknownSize: "exclude" })).toEqual(["1", "2", "3"]);
    expect(run({ unknownSize: "exclude" })).toEqual(["1", "2", "3", "4"]);
  });

  it("searches names case-insensitively as plain text", () => {
    expect(run({ query: "HOLIDAY" })).toEqual(["1", "2"]);
    expect(run({ query: "  notes " })).toEqual(["4"]);
  });

  it("never reads the search box as a regular expression", () => {
    expect(run({ query: "clip[1]" })).toEqual(["3"]);
    expect(run({ query: "(final)" })).toEqual(["2"]);
    expect(run({ query: "a+b" })).toEqual(["6"]);
    expect(run({ query: ".*" })).toEqual([]);
    expect(() => run({ query: "(((" })).not.toThrow();
  });

  it("filters by modified date; files without a date only pass when no date is asked for", () => {
    expect(run({ modifiedFrom: day("2026-02-01T00:00:00Z") })).toEqual(["2", "3"]);
    expect(run({ modifiedTo: day("2026-02-01T00:00:00Z") })).toEqual(["1", "2"]);
    expect(run({ modifiedFrom: day("2026-01-01T00:00:00Z"), modifiedTo: day("2026-01-31T00:00:00Z") })).toEqual(["1"]);
  });

  it("combines every condition with AND", () => {
    expect(run({ groups: ["video"], minBytes: 1_000_000_000, query: "holiday" })).toEqual(["1"]);
    expect(run({ groups: ["video"], maxBytes: 1_000_000_000, query: "clip" })).toEqual(["3"]);
    expect(run({ groups: ["image"], query: "clip" })).toEqual([]);
  });

  it("matches no known-size file for an inverted size range", () => {
    expect(run({ minBytes: 2_000_000_000, maxBytes: 1_000 })).toEqual(["5", "6"]);
    expect(run({ minBytes: 2_000_000_000, maxBytes: 1_000, unknownSize: "exclude" })).toEqual([]);
  });
});

describe("filter helpers", () => {
  it("knows when a filter does anything", () => {
    expect(filterIsActive(DEFAULT_FILTER)).toBe(false);
    expect(filterIsActive({ ...DEFAULT_FILTER, query: " " })).toBe(false);
    expect(filterIsActive({ ...DEFAULT_FILTER, query: "x" })).toBe(true);
    expect(filterIsActive({ ...DEFAULT_FILTER, groups: ["video"] })).toBe(true);
    expect(filterIsActive({ ...DEFAULT_FILTER, unknownSize: "exclude" })).toBe(true);
  });

  it("reports whether dates and unknown sizes exist, so the controls can hide", () => {
    expect(hasModifiedDates(files)).toBe(true);
    expect(hasModifiedDates(files.filter((x) => !x.modifiedTime))).toBe(false);
    expect(hasUnknownSizes(files)).toBe(true);
    expect(hasUnknownSizes(files.filter((x) => !x.sizeUnknown))).toBe(false);
  });

  it("turns megabytes typed by the user into bytes and refuses nonsense", () => {
    expect(mbToBytes("2")).toBe(2 * 1024 * 1024);
    expect(mbToBytes("0.5")).toBe(512 * 1024);
    expect(mbToBytes("")).toBe(0);
    expect(mbToBytes("abc")).toBe(0);
    expect(mbToBytes("-5")).toBe(0);
  });
});

describe("runFilter on a huge tree", () => {
  it("filters 100,000 files in well under a second", () => {
    const many: ScanFile[] = [];
    const kinds: ScanFile["kind"][] = ["video", "image", "audio", "doc", "other"];
    for (let i = 0; i < 100_000; i++) {
      many.push(f(`id${i}`, `Root/folder ${i % 400}/sub ${i % 7}/File number ${i}.dat`, (i % 5000) * 1024, kinds[i % 5]!, { modifiedTime: 1_700_000_000_000 + i * 1000 }));
    }
    const t0 = performance.now();
    const index = buildFilterIndex(many);
    const built = performance.now() - t0;
    const t1 = performance.now();
    const hits = runFilter(index, { ...DEFAULT_FILTER, groups: ["video", "doc"], minBytes: 100 * 1024, query: "number 9", modifiedFrom: 1_700_000_000_000 });
    const ran = performance.now() - t1;
    expect(hits.length).toBeGreaterThan(0);
    expect(built).toBeLessThan(1000);
    expect(ran).toBeLessThan(200);
  });
});
