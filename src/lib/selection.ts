import type { TreeNode } from "./tree";
import type { ScanFile } from "./types";

/**
 * What the user chose to download: the ticked files, plus the folders they excluded on purpose.
 * Excluded folders stay out when the filter changes later; ticking the folder again brings them back.
 */
export interface SelectionState {
  selected: Set<string>;
  /** Folder keys (the same "A/B" keys the tree uses). */
  excluded: Set<string>;
}

/** The folder a file sits in, as a tree key ("" for the top folder). */
export function fileDir(file: ScanFile): string {
  return file.treePath.slice(0, -1).join("/");
}

export function isExcluded(dirKey: string, excluded: ReadonlySet<string>): boolean {
  if (excluded.size === 0 || dirKey === "") return false;
  if (excluded.has(dirKey)) return true;
  let i = dirKey.lastIndexOf("/");
  while (i > 0) {
    if (excluded.has(dirKey.slice(0, i))) return true;
    i = dirKey.lastIndexOf("/", i - 1);
  }
  return false;
}

export function indexById(files: ScanFile[]): Map<string, ScanFile> {
  const m = new Map<string, ScanFile>();
  for (const f of files) m.set(f.id, f);
  return m;
}

/** Ticks the files that pass the filter, except those inside excluded folders. */
export function selectFiltered(files: ScanFile[], passing: number[], excluded: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const verdict = new Map<string, boolean>();
  for (const i of passing) {
    const f = files[i]!;
    if (excluded.size > 0) {
      const dir = fileDir(f);
      let skip = verdict.get(dir);
      if (skip === undefined) {
        skip = isExcluded(dir, excluded);
        verdict.set(dir, skip);
      }
      if (skip) continue;
    }
    out.add(f.id);
  }
  return out;
}

const below = (key: string, parent: string) => (parent === "" ? key !== "" : key === parent || key.startsWith(`${parent}/`));

/** Tick or untick a whole folder. Ticking only brings in files that pass the filter (`eligible`). */
export function toggleFolder(state: SelectionState, node: TreeNode, on: boolean, eligible: ReadonlySet<string>): SelectionState {
  const selected = new Set(state.selected);
  const excluded = new Set(state.excluded);
  if (on) {
    for (const id of node.fileIds) if (eligible.has(id)) selected.add(id);
    for (const key of state.excluded) if (below(key, node.key)) excluded.delete(key);
  } else {
    for (const id of node.fileIds) selected.delete(id);
  }
  return { selected, excluded };
}

/** "Exclude this folder": untick everything in it and keep it out until it is ticked again. */
export function excludeFolder(state: SelectionState, node: TreeNode): SelectionState {
  const selected = new Set(state.selected);
  for (const id of node.fileIds) selected.delete(id);
  const excluded = new Set<string>();
  for (const key of state.excluded) if (!below(key, node.key)) excluded.add(key);
  excluded.add(node.key);
  return { selected, excluded };
}

export interface FolderStats {
  total: number;
  selected: number;
  /** Bytes of the ticked files with a known size. */
  bytes: number;
  /** Ticked files whose size Drive did not tell yet (cookie mode). */
  unknown: number;
  totalBytes: number;
  state: "all" | "some" | "none";
}

export function folderStats(node: TreeNode, selected: ReadonlySet<string>, byId: ReadonlyMap<string, ScanFile>): FolderStats {
  let count = 0;
  let bytes = 0;
  let unknown = 0;
  for (const id of node.fileIds) {
    if (!selected.has(id)) continue;
    count++;
    const f = byId.get(id);
    if (f?.sizeUnknown) unknown++;
    else bytes += f?.size ?? 0;
  }
  const total = node.fileIds.length;
  return { total, selected: count, bytes, unknown, totalBytes: node.size, state: count === 0 ? "none" : count === total ? "all" : "some" };
}

/** Keys of every folder in the tree, depth first. */
export function allFolderKeys(root: TreeNode): string[] {
  const out: string[] = [];
  const walk = (n: TreeNode) => {
    for (const c of n.children) {
      if (!c.isDir) continue;
      out.push(c.key);
      walk(c);
    }
  };
  walk(root);
  return out;
}
