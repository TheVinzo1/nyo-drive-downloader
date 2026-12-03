import { describe, expect, it } from "vitest";
import { buildTree, type TreeNode } from "../src/lib/tree";
import {
  allFolderKeys,
  excludeFolder,
  fileDir,
  folderStats,
  indexById,
  isExcluded,
  selectFiltered,
  toggleFolder,
  type SelectionState,
} from "../src/lib/selection";
import type { ScanFile } from "../src/lib/types";

const f = (id: string, path: string, size: number, extra: Partial<ScanFile> = {}): ScanFile => ({
  id,
  name: path.split("/").pop()!,
  path,
  treePath: path.split("/").slice(1),
  size,
  mimeType: "x/y",
  kind: "other",
  mode: "media",
  ...extra,
});

const files = [
  f("1", "R/a.txt", 100),
  f("2", "R/Day 1/b.txt", 200),
  f("3", "R/Day 1/Raw/c.txt", 400),
  f("4", "R/Day 1/Raw/d.txt", 800, { sizeUnknown: true }),
  f("5", "R/Day 2/e.txt", 1600),
];
const tree = buildTree(files);
const node = (key: string): TreeNode => {
  const find = (n: TreeNode): TreeNode | null => {
    if (n.key === key) return n;
    for (const c of n.children) {
      const hit = find(c);
      if (hit) return hit;
    }
    return null;
  };
  return find(tree)!;
};
const empty = (): SelectionState => ({ selected: new Set(), excluded: new Set() });
const all = new Set(files.map((x) => x.id));

describe("fileDir and isExcluded", () => {
  it("names a file's folder like the tree does", () => {
    expect(fileDir(files[0]!)).toBe("");
    expect(fileDir(files[2]!)).toBe("Day 1/Raw");
  });

  it("counts a folder as excluded when it or any parent is", () => {
    const ex = new Set(["Day 1"]);
    expect(isExcluded("Day 1", ex)).toBe(true);
    expect(isExcluded("Day 1/Raw", ex)).toBe(true);
    expect(isExcluded("Day 2", ex)).toBe(false);
    expect(isExcluded("Day 10", ex)).toBe(false);
    expect(isExcluded("", ex)).toBe(false);
  });
});

describe("toggleFolder", () => {
  it("ticks every eligible file of a folder and its subfolders", () => {
    const s = toggleFolder(empty(), node("Day 1"), true, all);
    expect([...s.selected].sort()).toEqual(["2", "3", "4"]);
  });

  it("only ticks files that pass the current filter", () => {
    const s = toggleFolder(empty(), node("Day 1"), true, new Set(["2", "4", "5"]));
    expect([...s.selected].sort()).toEqual(["2", "4"]);
  });

  it("unticks every file below the folder", () => {
    const s = toggleFolder({ selected: new Set(all), excluded: new Set() }, node("Day 1/Raw"), false, all);
    expect([...s.selected].sort()).toEqual(["1", "2", "5"]);
  });

  it("ticking a folder takes it, and the folders inside it, off the excluded list", () => {
    const s = toggleFolder({ selected: new Set(), excluded: new Set(["Day 1", "Day 1/Raw", "Day 2"]) }, node("Day 1"), true, all);
    expect([...s.excluded]).toEqual(["Day 2"]);
    expect([...s.selected].sort()).toEqual(["2", "3", "4"]);
  });

  it("does not change the state it was given", () => {
    const before = empty();
    toggleFolder(before, node("Day 1"), true, all);
    expect(before.selected.size).toBe(0);
  });
});

describe("excludeFolder", () => {
  it("unticks the folder and remembers it, so a later filter change keeps it out", () => {
    const s = excludeFolder({ selected: new Set(all), excluded: new Set() }, node("Day 1"));
    expect([...s.selected].sort()).toEqual(["1", "5"]);
    expect(s.excluded.has("Day 1")).toBe(true);
  });

  it("drops redundant entries for folders inside an excluded one", () => {
    const s = excludeFolder({ selected: new Set(all), excluded: new Set(["Day 1/Raw"]) }, node("Day 1"));
    expect([...s.excluded]).toEqual(["Day 1"]);
  });
});

describe("selectFiltered", () => {
  it("selects the files that pass, except those in excluded folders", () => {
    const s = selectFiltered(files, [0, 1, 2, 3, 4], new Set(["Day 1/Raw"]));
    expect([...s].sort()).toEqual(["1", "2", "5"]);
  });

  it("selects exactly the passing files when nothing is excluded", () => {
    expect([...selectFiltered(files, [1, 4], new Set())].sort()).toEqual(["2", "5"]);
  });
});

describe("folderStats", () => {
  it("counts selected files, bytes and unknown sizes below a folder", () => {
    const byId = indexById(files);
    const stats = folderStats(node("Day 1"), new Set(["2", "4"]), byId);
    expect(stats).toEqual({ total: 3, selected: 2, bytes: 200, unknown: 1, totalBytes: 1400, state: "some" });
  });

  it("reports all and none", () => {
    const byId = indexById(files);
    expect(folderStats(node("Day 2"), new Set(["5"]), byId).state).toBe("all");
    expect(folderStats(node("Day 2"), new Set(), byId).state).toBe("none");
  });
});

describe("allFolderKeys", () => {
  it("lists every folder, top to bottom", () => {
    expect(allFolderKeys(tree)).toEqual(["Day 1", "Day 1/Raw", "Day 2"]);
  });
});

describe("a tree with 100,000 files", () => {
  const many: ScanFile[] = [];
  for (let i = 0; i < 100_000; i++) many.push(f(`id${i}`, `Root/folder ${i % 300}/sub ${i % 9}/file ${i}.dat`, 1000 + (i % 100)));
  const big = buildTree(many);
  const byId = indexById(many);

  it("toggles and exclude-folders without lag", () => {
    const everything = new Set(many.map((x) => x.id));
    const top = big.children[0]!;
    const t0 = performance.now();
    let s: SelectionState = { selected: new Set(everything), excluded: new Set() };
    s = excludeFolder(s, top);
    s = toggleFolder(s, top, true, everything);
    s = toggleFolder(s, big.children[1]!, false, everything);
    const ms = performance.now() - t0;
    expect(s.selected.size).toBe(100_000 - big.children[1]!.count);
    expect(ms).toBeLessThan(250);
  });

  it("computes the numbers for every top-level folder row quickly", () => {
    const selected = new Set(many.filter((_, i) => i % 3 === 0).map((x) => x.id));
    const t0 = performance.now();
    let total = 0;
    for (const c of big.children) total += folderStats(c, selected, byId).selected;
    const ms = performance.now() - t0;
    expect(total).toBe(selected.size);
    expect(ms).toBeLessThan(300);
  });
});
