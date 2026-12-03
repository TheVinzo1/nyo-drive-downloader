import { describe, expect, it } from "vitest";
import { DEFAULT_FILTER } from "../src/lib/filters";
import { SelectionModel } from "../src/lib/selection-model";
import { buildTree, type TreeNode } from "../src/lib/tree";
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
  f("1", "R/a.mp4", 100, { kind: "video" }),
  f("2", "R/Day 1/b.jpg", 200, { kind: "image" }),
  f("3", "R/Day 1/Raw/c.jpg", 400, { kind: "image" }),
  f("4", "R/Day 1/Raw/d.mp4", 0, { kind: "video", sizeUnknown: true }),
  f("5", "R/Day 2/e.jpg", 1600, { kind: "image" }),
];
const tree = buildTree(files);
const dir = (key: string): TreeNode => {
  const find = (n: TreeNode): TreeNode | undefined => (n.key === key ? n : n.children.map(find).find(Boolean));
  return find(tree)!;
};
const ids = (m: SelectionModel) => [...m.selected].sort();

describe("SelectionModel", () => {
  it("starts with every file ticked", () => {
    const m = new SelectionModel(files);
    expect(ids(m)).toEqual(["1", "2", "3", "4", "5"]);
    expect(m.stats()).toEqual({ count: 5, bytes: 2300, unknown: 1 });
  });

  it("narrows the ticked files when the filter changes, and widens them again", () => {
    const m = new SelectionModel(files);
    m.setFilter({ ...DEFAULT_FILTER, groups: ["image"] });
    expect(ids(m)).toEqual(["2", "3", "5"]);
    expect(m.passes("1")).toBe(false);
    m.setFilter(DEFAULT_FILTER);
    expect(ids(m)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("excluding a folder unticks it, and the exclusion survives a filter change", () => {
    const m = new SelectionModel(files);
    m.excludeFolder(dir("Day 1"));
    expect(ids(m)).toEqual(["1", "5"]);
    expect(m.isExcluded("Day 1/Raw")).toBe(true);
    m.setFilter({ ...DEFAULT_FILTER, groups: ["image"] });
    expect(ids(m)).toEqual(["5"]);
    m.setFilter(DEFAULT_FILTER);
    expect(ids(m)).toEqual(["1", "5"]);
  });

  it("ticking an excluded folder brings back only the files that pass the filter", () => {
    const m = new SelectionModel(files);
    m.excludeFolder(dir("Day 1"));
    m.setFilter({ ...DEFAULT_FILTER, groups: ["image"] });
    m.toggleFolder(dir("Day 1"), true);
    expect(ids(m)).toEqual(["2", "3", "5"]);
    expect(m.isExcluded("Day 1")).toBe(false);
  });

  it("ticking something inside an excluded folder lifts the exclusion, so a filter change does not undo the tick", () => {
    const m = new SelectionModel(files);
    m.excludeFolder(dir("Day 1"));
    m.toggleFolder(dir("Day 1/Raw"), true);
    expect(m.isExcluded("Day 1/Raw")).toBe(false);
    expect(m.isExcluded("Day 1")).toBe(false);
    m.setFilter({ ...DEFAULT_FILTER, groups: ["image"] });
    expect(m.selected.has("3")).toBe(true);
    m.excludeFolder(dir("Day 1"));
    m.toggleFile("2", true);
    expect(m.isExcluded("Day 1")).toBe(false);
  });

  it("reports a folder as all, some or none ticked, with counts and sizes", () => {
    const m = new SelectionModel(files);
    m.toggleFile("3", false);
    const s = m.folderStats(dir("Day 1"));
    expect(s).toMatchObject({ state: "some", total: 3, selected: 2, bytes: 200, unknown: 1 });
    m.toggleFolder(dir("Day 2"), false);
    expect(m.folderStats(dir("Day 2")).state).toBe("none");
  });

  it("ticks and unticks single files", () => {
    const m = new SelectionModel(files);
    m.toggleFile("1", false);
    expect(m.selected.has("1")).toBe(false);
    m.toggleFile("1", true);
    expect(m.selected.has("1")).toBe(true);
  });

  it("setMany ticks or unticks a list of files, and ticking lifts exclusions above them", () => {
    const m = new SelectionModel(files);
    m.excludeFolder(dir("Day 1"));
    m.setMany(["2", "3"], true);
    expect(ids(m)).toEqual(["1", "2", "3", "5"]);
    expect(m.isExcluded("Day 1")).toBe(false);
    m.setMany(["1", "2"], false);
    expect(ids(m)).toEqual(["3", "5"]);
  });

  it("counts filter versions so lists know when to rebuild", () => {
    const m = new SelectionModel(files);
    const v = m.filterVersion;
    m.setFilter({ ...DEFAULT_FILTER, query: "b" });
    expect(m.filterVersion).toBe(v + 1);
  });

  it("selectAll ticks everything that passes and clears exclusions; selectNone unticks everything", () => {
    const m = new SelectionModel(files);
    m.excludeFolder(dir("Day 1"));
    m.selectAll();
    expect(ids(m)).toEqual(["1", "2", "3", "4", "5"]);
    expect(m.excluded.size).toBe(0);
    m.selectNone();
    expect(m.selected.size).toBe(0);
  });

  it("counts the excluded folders for the summary line", () => {
    const m = new SelectionModel(files);
    m.excludeFolder(dir("Day 1"));
    m.excludeFolder(dir("Day 2"));
    expect(m.excluded.size).toBe(2);
  });
});
