import type { FileKind, ScanFile } from "./types";

export interface TreeNode {
  /** Unique key: the folder path, or "#<fileId>" for files. */
  key: string;
  name: string;
  isDir: boolean;
  file?: ScanFile;
  children: TreeNode[];
  size: number;
  count: number;
  /** Files at or below this node whose size is not known yet (cookie mode). */
  unknown: number;
  /** IDs of every file at or below this node. */
  fileIds: string[];
}

/** Build a folder tree from the scanned files. Folders sort first, then files, each by name. */
export function buildTree(files: ScanFile[]): TreeNode {
  const root: TreeNode = { key: "", name: "", isDir: true, children: [], size: 0, count: 0, unknown: 0, fileIds: [] };
  const dirs = new Map<string, TreeNode>([["", root]]);

  for (const file of files) {
    const parts = file.treePath;
    let parent = root;
    let key = "";
    for (let i = 0; i < parts.length - 1; i++) {
      key = key ? `${key}/${parts[i]}` : (parts[i] as string);
      let dir = dirs.get(key);
      if (!dir) {
        dir = { key, name: parts[i] as string, isDir: true, children: [], size: 0, count: 0, unknown: 0, fileIds: [] };
        dirs.set(key, dir);
        parent.children.push(dir);
      }
      parent = dir;
    }
    parent.children.push({
      key: `#${file.id}`,
      name: file.name,
      isDir: false,
      file,
      children: [],
      size: file.size,
      count: 1,
      unknown: file.sizeUnknown ? 1 : 0,
      fileIds: [file.id],
    });
  }

  const finish = (node: TreeNode): void => {
    node.children.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true })));
    for (const c of node.children) {
      if (c.isDir) finish(c);
      node.size += c.size;
      node.count += c.count;
      node.unknown += c.unknown;
      for (const id of c.fileIds) node.fileIds.push(id);
    }
  };
  finish(root);
  return root;
}

export type FilterMode = "all" | "video" | "image";

export function filterFileIds(files: ScanFile[], f: { mode: FilterMode; minBytes: number }): Set<string> {
  const out = new Set<string>();
  for (const file of files) {
    if (f.mode !== "all" && file.kind !== f.mode) continue;
    if (!file.sizeUnknown && file.size < f.minBytes) continue;
    out.add(file.id);
  }
  return out;
}

export interface Summary {
  total: { count: number; bytes: number; unknown: number };
  byKind: Record<FileKind, { count: number; bytes: number }>;
}

export function summarize(files: ScanFile[]): Summary {
  const byKind: Summary["byKind"] = {
    video: { count: 0, bytes: 0 },
    image: { count: 0, bytes: 0 },
    audio: { count: 0, bytes: 0 },
    doc: { count: 0, bytes: 0 },
    other: { count: 0, bytes: 0 },
  };
  let count = 0;
  let bytes = 0;
  let unknown = 0;
  for (const f of files) {
    byKind[f.kind].count++;
    byKind[f.kind].bytes += f.size;
    count++;
    bytes += f.size;
    if (f.sizeUnknown) unknown++;
  }
  return { total: { count, bytes, unknown }, byKind };
}

export function folderState(node: TreeNode, selected: Set<string>): "all" | "some" | "none" {
  let n = 0;
  for (const id of node.fileIds) if (selected.has(id)) n++;
  if (n === 0) return "none";
  return n === node.fileIds.length ? "all" : "some";
}

export function selectionStats(files: ScanFile[], selected: Set<string>): { count: number; bytes: number; unknown: number } {
  let count = 0;
  let bytes = 0;
  let unknown = 0;
  for (const f of files) {
    if (selected.has(f.id)) {
      count++;
      bytes += f.size;
      if (f.sizeUnknown) unknown++;
    }
  }
  return { count, bytes, unknown };
}
