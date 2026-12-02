import { describe, expect, it } from "vitest";
import { buildTree, filterFileIds, summarize, selectionStats, folderState } from "../src/lib/tree";
import type { ScanFile } from "../src/lib/types";

const f = (id: string, path: string, size: number, kind: ScanFile["kind"] = "other"): ScanFile => ({
  id,
  name: path.split("/").pop()!,
  path,
  treePath: path.split("/").slice(1),
  size,
  mimeType: "x/y",
  kind,
  mode: "media",
});

const files = [
  f("1", "R/a.mp4", 5_000_000_000, "video"),
  f("2", "R/b.jpg", 2_000_000, "image"),
  f("3", "R/Day 1/c.mp4", 800_000_000, "video"),
  f("4", "R/Day 1/Raw/d.png", 30_000_000, "image"),
  f("5", "R/Day 1/Raw/e.wav", 90_000_000, "audio"),
  f("6", "R/notes.pdf", 1000, "doc"),
];

describe("buildTree", () => {
  it("nests folders and totals sizes and counts", () => {
    const root = buildTree(files);
    expect(root.count).toBe(6);
    expect(root.size).toBe(5_922_001_000);
    const day1 = root.children.find((c) => c.name === "Day 1")!;
    expect(day1.isDir).toBe(true);
    expect(day1.count).toBe(3);
    expect(day1.children.map((c) => c.name)).toEqual(["Raw", "c.mp4"]); // folders first, then files
  });

  it("gives every node a unique key", () => {
    const keys = new Set<string>();
    const walk = (n: ReturnType<typeof buildTree>) => {
      keys.add(n.key);
      n.children.forEach(walk);
    };
    walk(buildTree(files));
    expect(keys.size).toBe(1 + 6 + 2);
  });
});

describe("filterFileIds", () => {
  it("returns everything for 'all'", () => {
    expect(filterFileIds(files, { mode: "all", minBytes: 0 }).size).toBe(6);
  });
  it("keeps only videos or only images", () => {
    expect([...filterFileIds(files, { mode: "video", minBytes: 0 })].sort()).toEqual(["1", "3"]);
    expect([...filterFileIds(files, { mode: "image", minBytes: 0 })].sort()).toEqual(["2", "4"]);
  });
  it("applies a minimum size on top of the type", () => {
    expect([...filterFileIds(files, { mode: "all", minBytes: 100_000_000 })].sort()).toEqual(["1", "3"]);
    expect([...filterFileIds(files, { mode: "video", minBytes: 1_000_000_000 })]).toEqual(["1"]);
  });
});

describe("summarize", () => {
  it("counts files and bytes per type", () => {
    const s = summarize(files);
    expect(s.total).toEqual({ count: 6, bytes: 5_922_001_000, unknown: 0 });
    expect(s.byKind.video).toEqual({ count: 2, bytes: 5_800_000_000 });
    expect(s.byKind.image.count).toBe(2);
    expect(s.byKind.audio.count).toBe(1);
    expect(s.byKind.doc.count).toBe(1);
    expect(s.byKind.other).toEqual({ count: 0, bytes: 0 });
  });
});

describe("selection helpers", () => {
  it("reports checked, unchecked and mixed folders", () => {
    const root = buildTree(files);
    const day1 = root.children.find((c) => c.name === "Day 1")!;
    expect(folderState(day1, new Set(["3", "4", "5"]))).toBe("all");
    expect(folderState(day1, new Set(["3"]))).toBe("some");
    expect(folderState(day1, new Set())).toBe("none");
  });

  it("sums the selected files", () => {
    expect(selectionStats(files, new Set(["1", "6"]))).toEqual({ count: 2, bytes: 5_000_001_000, unknown: 0 });
  });
});

describe("unknown sizes (cookie mode)", () => {
  const cookieFiles: ScanFile[] = [
    { ...f("a", "R/a.mp4", 0, "video"), sizeUnknown: true },
    { ...f("b", "R/Sub/b.jpg", 0, "image"), sizeUnknown: true },
    f("c", "R/Sub/c.pdf", 500, "doc"),
  ];

  it("counts files whose size is unknown in the tree, summary and selection", () => {
    const root = buildTree(cookieFiles);
    expect(root.unknown).toBe(2);
    expect(root.children.find((c) => c.name === "Sub")!.unknown).toBe(1);
    expect(summarize(cookieFiles).total).toEqual({ count: 3, bytes: 500, unknown: 2 });
    expect(summarize(cookieFiles).byKind.video).toEqual({ count: 1, bytes: 0 });
    expect(selectionStats(cookieFiles, new Set(["a", "c"]))).toEqual({ count: 2, bytes: 500, unknown: 1 });
  });

  it("keeps unknown-size files when a minimum size is set, so nothing is silently dropped", () => {
    expect([...filterFileIds(cookieFiles, { mode: "all", minBytes: 1000 })].sort()).toEqual(["a", "b"]);
  });
});
