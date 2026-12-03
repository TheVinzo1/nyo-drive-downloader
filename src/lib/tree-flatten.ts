import type { TreeNode } from "./tree";

export interface FolderRow {
  node: TreeNode;
  depth: number;
}

/** The folders of the tree as one list, in display order, going into the folders that are expanded. */
export function flattenFolders(root: TreeNode, expanded: ReadonlySet<string>): FolderRow[] {
  const rows: FolderRow[] = [];
  const walk = (node: TreeNode, depth: number): void => {
    for (const child of node.children) {
      if (!child.isDir) continue;
      rows.push({ node: child, depth });
      if (expanded.has(child.key)) walk(child, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}
