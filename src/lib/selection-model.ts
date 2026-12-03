import { DEFAULT_FILTER, buildFilterIndex, runFilter, type FileFilter, type FilterIndex } from "./filters";
import {
  excludeFolder,
  fileDir,
  folderStats,
  indexById,
  isExcluded,
  selectFiltered,
  toggleFolder,
  type FolderStats,
  type SelectionState,
} from "./selection";
import type { TreeNode } from "./tree";
import type { ScanFile } from "./types";

/**
 * One scan's files with the current filter and the user's choices, shared by the side panel and the
 * page panel. Every change is a cheap pass over the files, so 100,000 files stay responsive.
 */
export class SelectionModel {
  readonly files: ScanFile[];
  private index: FilterIndex;
  private byId: Map<string, ScanFile>;
  private passing: Set<string>;
  private state: SelectionState;
  filter: FileFilter = DEFAULT_FILTER;
  /** Bumps whenever the set of files that pass the filter changes, so a list can tell when to rebuild. */
  filterVersion = 0;

  constructor(files: ScanFile[]) {
    this.files = files;
    this.index = buildFilterIndex(files);
    this.byId = indexById(files);
    this.passing = new Set(files.map((f) => f.id));
    this.state = { selected: new Set(this.passing), excluded: new Set() };
  }

  get selected(): ReadonlySet<string> {
    return this.state.selected;
  }

  get excluded(): ReadonlySet<string> {
    return this.state.excluded;
  }

  passes(id: string): boolean {
    return this.passing.has(id);
  }

  isExcluded(dirKey: string): boolean {
    return isExcluded(dirKey, this.state.excluded);
  }

  setFilter(filter: FileFilter): void {
    this.filter = filter;
    this.filterVersion++;
    const idx = runFilter(this.index, filter);
    this.passing = new Set(idx.map((i) => this.files[i]!.id));
    this.state = { selected: selectFiltered(this.files, idx, this.state.excluded), excluded: this.state.excluded };
  }

  /** Ticking inside an excluded folder lifts that exclusion, so a later filter change keeps the tick. */
  private liftAncestors(dirKey: string): void {
    if (this.state.excluded.size === 0) return;
    const excluded = new Set(this.state.excluded);
    let key = dirKey;
    while (key !== "") {
      excluded.delete(key);
      const i = key.lastIndexOf("/");
      key = i < 0 ? "" : key.slice(0, i);
    }
    this.state = { selected: this.state.selected, excluded };
  }

  toggleFile(id: string, on: boolean): void {
    const file = this.byId.get(id);
    if (on && file) this.liftAncestors(fileDir(file));
    const selected = new Set(this.state.selected);
    if (on) selected.add(id);
    else selected.delete(id);
    this.state = { selected, excluded: this.state.excluded };
  }

  /** Tick or untick several files at once (the page panel's "select all shown"). */
  setMany(ids: string[], on: boolean): void {
    if (on) for (const id of ids) {
      const f = this.byId.get(id);
      if (f) this.liftAncestors(fileDir(f));
    }
    const selected = new Set(this.state.selected);
    for (const id of ids) {
      if (on) selected.add(id);
      else selected.delete(id);
    }
    this.state = { selected, excluded: this.state.excluded };
  }

  toggleFolder(node: TreeNode, on: boolean): void {
    if (on) this.liftAncestors(node.key);
    this.state = toggleFolder(this.state, node, on, this.passing);
  }

  excludeFolder(node: TreeNode): void {
    this.state = excludeFolder(this.state, node);
  }

  selectAll(): void {
    this.state = { selected: new Set(this.passing), excluded: new Set() };
  }

  selectNone(): void {
    this.state = { selected: new Set(), excluded: this.state.excluded };
  }

  stats(): { count: number; bytes: number; unknown: number } {
    let count = 0;
    let bytes = 0;
    let unknown = 0;
    for (const id of this.state.selected) {
      const f = this.byId.get(id);
      if (!f) continue;
      count++;
      bytes += f.size;
      if (f.sizeUnknown) unknown++;
    }
    return { count, bytes, unknown };
  }

  folderStats(node: TreeNode): FolderStats {
    return folderStats(node, this.state.selected, this.byId);
  }

  fileIds(): string[] {
    return [...this.state.selected];
  }
}
