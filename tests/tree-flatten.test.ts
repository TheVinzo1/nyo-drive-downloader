import { describe, expect, it } from "vitest";
import { flattenFolders } from "../src/lib/tree-flatten";
import { buildTree } from "../src/lib/tree";
import type { ScanFile } from "../src/lib/types";

const f = (id: string, path: string): ScanFile => ({ id, name: path.split("/").pop()!, path, treePath: path.split("/").slice(1), size: 1, mimeType: "x/y", kind: "other", mode: "media" });

const tree = buildTree([f("1", "R/a.txt"), f("2", "R/Day 1/b.txt"), f("3", "R/Day 1/Raw/c.txt"), f("4", "R/Day 2/d.txt")]);

describe("flattenFolders", () => {
  it("lists only folders, collapsed by default", () => {
    expect(flattenFolders(tree, new Set([""])).map((r) => [r.node.key, r.depth])).toEqual([["Day 1", 0], ["Day 2", 0]]);
  });

  it("shows the subfolders of expanded folders, indented", () => {
    expect(flattenFolders(tree, new Set(["", "Day 1"])).map((r) => [r.node.key, r.depth])).toEqual([["Day 1", 0], ["Day 1/Raw", 1], ["Day 2", 0]]);
  });

  it("handles 20,000 folders quickly", () => {
    const files = Array.from({ length: 20_000 }, (_, i) => f(String(i), `R/d${i}/x.txt`));
    const big = buildTree(files);
    const t0 = performance.now();
    const rows = flattenFolders(big, new Set([""]));
    expect(rows).toHaveLength(20_000);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
