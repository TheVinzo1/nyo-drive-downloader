import { formatBytes } from "../lib/format";
import { parseFolderLink } from "../lib/folder-link";
import type { Request, Response, ScanStateInfo, StateResponse } from "../lib/messages";
import { SWITCHED_TO_API } from "../lib/fallback";
import type { ItemStatus, QueueSnapshot, ScanFile, ScanResult, Settings } from "../lib/types";
import { SelectionModel } from "../lib/selection-model";
import { buildTree, type TreeNode } from "../lib/tree";
import { flattenFolders, type FolderRow } from "../lib/tree-flatten";
import type { HistoryBatch } from "../lib/history";
import type { LicenseInfo } from "../lib/license-gate";
import { LARGE_FOLDER, createFiltersView, type FiltersView } from "../sidepanel/filters-view";
import { historyView } from "../sidepanel/history-view";
import { h, svg } from "../sidepanel/dom";
import css from "./panel.css?inline";
import {
  breakdownLine,
  derivePanelView,
  downloadButton,
  fileTypeNote,
  filterFiles,
  headline,
  kindCounts,
  listFooter,
  progressNote,
  remainingSelected,
  visibleRange,
  visibleTabs,
  type PanelView,
  type TabId,
} from "./panel-model";

const ROW_HEIGHT = 36;
const UI_KEY = "ui:panel";

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" class="mark" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#111111"/> <path d="M26 42a7 7 0 0 1 7-7h20l9 9h33a7 7 0 0 1 7 7v38a7 7 0 0 1-7 7H33a7 7 0 0 1-7-7z" fill="#F7F6F3"/> <path d="M64 55v24" fill="none" stroke="#111111" stroke-width="8" stroke-linecap="round"/> <path d="M53 70l11 11 11-11" fill="none" stroke="#111111" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const icon = (paths: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICON = {
  sidePanel: icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>'),
  collapse: icon('<path d="M6 12h12"/>'),
  close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
  list: icon('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
  check: icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  spinner: icon('<path d="M12 3a9 9 0 1 0 9 9"/>'),
  failed: icon('<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>'),
  history: icon('<path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>'),
  chevron: icon('<path d="M9 6l6 6-6 6"/>'),
  waiting: icon('<circle cx="12" cy="12" r="8" stroke-dasharray="2 3"/>'),
  skipped: icon('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>'),
};

interface SavedUi {
  collapsed: boolean;
  listOpen: boolean;
  /** "files" is the flat list, "folders" the folder tree with exclusion. */
  listView: "files" | "folders";
  right: number;
  bottom: number;
}

const send = (req: Request): Promise<Response> => chrome.runtime.sendMessage(req) as Promise<Response>;

export interface Panel {
  mount(): void;
  unmount(): void;
  /** The Drive address changed: re-evaluate which folder is on screen. */
  routeChanged(): void;
}

export function createPanel(): Panel {
  // ---------------------------------------------------------------- state
  let scan: ScanStateInfo = { status: "idle" };
  let queue: QueueSnapshot | null = null;
  let settings: Settings | null = null;
  let result: ScanResult | null = null;
  let loadedScanAt: number | undefined;
  let statuses: Record<string, ItemStatus> = {};
  let sel: SelectionModel | null = null;
  let tree: TreeNode | null = null;
  let dirIndex = new Map<string, TreeNode>();
  let filters: FiltersView | null = null;
  let selRev = 0;
  let expanded = new Set<string>([""]);
  let folderRows: FolderRow[] = [];
  let folderKey: unknown[] = [];
  let historyOpen = false;
  let historyList: HistoryBatch[] = [];
  let confirmClearHistory = false;
  let sizes: Record<string, number> = {};
  let tab: TabId = "all";
  let query = "";
  let notice: { text: string; bad: boolean; license?: boolean } | null = null;
  let confirmCancel = false;
  let lic: LicenseInfo | null = null;
  let licBusy = false;
  let licError = "";
  let licKey = "";
  let ui: SavedUi = { collapsed: false, listOpen: false, listView: "files", right: 24, bottom: 24 };
  let dead = false;
  let mounted = false;
  let timer: number | undefined;
  let busy = false;
  let selectionSummary = { count: 0, bytes: 0, unknown: 0 };
  let summaryKey: unknown[] = [];
  const selected = { has: (id: string) => sel?.selected.has(id) ?? false };
  let lastRows: ScanFile[] = [];
  let rowsKey: unknown[] = [];
  let rowsSignature = "";
  let tabsSignature = "";
  let lastStatusKey = "";
  let view: PanelView = derivePanelView({ scan, queue, result: null, pageFolderId: null, selection: selectionSummary });

  // ---------------------------------------------------------------- dom
  const host = document.createElement("div");
  host.id = "nyodrivedown-root";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = css;
  // Drive listens for keyboard shortcuts on the document; typing in our filter box must not trigger them.
  for (const type of ["keydown", "keyup", "keypress"]) host.addEventListener(type, (e) => e.stopPropagation());

  const els = {
    wrap: h("div", { class: "wrap" }),
    panel: h("section", { class: "window panel", "aria-label": "Nyo Drive Assistant" }),
    filesBtn: h("button", { class: "icon-btn", type: "button", onclick: () => setUi({ listOpen: !ui.listOpen }) }, svg(ICON.list)),
    historyBtn: h("button", { class: "icon-btn", type: "button", title: "Download history", "aria-label": "Download history", "aria-expanded": "false", onclick: () => void toggleHistory() }, svg(ICON.history)),
    history: h("section", { class: "window history-win hidden", "aria-label": "Download history" }),
    historyBody: h("div", { class: "history-body" }),
    viewSeg: h("div", { class: "seg", role: "group", "aria-label": "List view" }),
    filterBox: h("details", { class: "morefilters" }),
    pill: h("button", { class: "pill", type: "button", id: "nyodrivedown-pill", "aria-label": "Expand Nyo Drive Assistant" }),
    pillText: h("span"),
    pillMeter: h("i", { class: "meter" }),
    head: h("header", { class: "head" }),
    status: h("div", { class: "status", role: "status", "aria-live": "polite" }),
    statusLabel: h("span", { class: "status-label" }),
    detail: h("span", { class: "detail" }),
    headline: h("h3", { class: "headline" }),
    sub: h("p", { class: "sub" }),
    tabs: h("div", { class: "tabs" }),
    tabList: h("div", { class: "tablist", role: "tablist", "aria-label": "File types" }),
    progress: h("div", { class: "progress" }),
    progressCount: h("span", { class: "num" }),
    progressSpeed: h("span", { class: "muted num" }),
    barFill: h("i"),
    progressNote: h("span", { class: "muted note" }),
    progressBytes: h("span", { class: "muted num" }),
    notice: h("p", { class: "notice" }),
    license: h("div", { class: "license-box hidden" }),
    left: h("button", { class: "btn", type: "button" }),
    right: h("button", { class: "btn primary", type: "button" }),
    list: h("section", { class: "window list", "aria-label": "Files" }),
    listTitle: h("h3"),
    allBox: h("input", { type: "checkbox", "aria-label": "Select all shown files" }),
    allText: h("span"),
    allRow: h("div", { class: "all-row" }),
    search: h("input", { class: "search", type: "search", placeholder: "Filter by name", "aria-label": "Filter files by name" }),
    viewport: h("div", { class: "viewport" }),
    spacer: h("div", { class: "spacer-v" }),
    listFoot: h("div", { class: "list-foot num" }),
    empty: h("div", { class: "empty hidden" }),
  };
  const bar = h("div", { class: "bar", role: "progressbar", "aria-label": "Download progress", "aria-valuemin": 0, "aria-valuemax": 100 }, els.barFill);

  const sidePanelBtn = h("button", { class: "icon-btn", type: "button", title: "Open full side panel", "aria-label": "Open full side panel", onclick: () => void openSidePanel() }, svg(ICON.sidePanel));
  const collapseBtn = h("button", { class: "icon-btn", type: "button", title: "Collapse", "aria-label": "Collapse", onclick: () => setUi({ collapsed: true }) }, svg(ICON.collapse));
  els.head.append(svg(MARK), h("h2", null, "Nyo Drive Assistant"), els.historyBtn, els.filesBtn, sidePanelBtn, collapseBtn);
  els.status.append(h("span", { class: "dot" }), els.statusLabel, els.detail);
  els.progress.append(
    h("div", { class: "row top" }, els.progressCount, els.progressSpeed),
    bar,
    h("div", { class: "row" }, els.progressNote, els.progressBytes),
  );
  els.panel.append(els.head, h("div", { class: "body" }, els.license, els.status, h("div", null, els.headline, els.sub), els.tabs, els.progress, els.notice, h("div", { class: "actions" }, els.left, els.right)));

  els.pill.append(svg(MARK), els.pillText, els.pillMeter);
  els.pill.addEventListener("click", () => setUi({ collapsed: false }));

  els.allRow.append(els.allBox, els.allText);
  els.viewport.append(els.spacer, els.empty);
  const closeList = h("button", { class: "icon-btn", type: "button", title: "Close file list", "aria-label": "Close file list", onclick: () => setUi({ listOpen: false }) }, svg(ICON.close));
  els.list.append(h("header", { class: "list-head" }, els.listTitle, closeList), els.viewSeg, els.search, els.filterBox, els.allRow, els.viewport, els.listFoot);
  const closeHistory = h("button", { class: "icon-btn", type: "button", title: "Close history", "aria-label": "Close history", onclick: () => void toggleHistory(false) }, svg(ICON.close));
  els.history.append(h("header", { class: "list-head" }, h("h3", null, "Download history"), closeHistory), els.historyBody);
  els.wrap.append(els.history, els.list, els.panel, els.pill);
  shadow.append(style, els.wrap);

  els.allBox.addEventListener("change", () => {
    if (!sel) return;
    const ids = lastRows.map((f) => f.id);
    if (listMode() === "select") changeSelection(() => sel!.setMany(ids, els.allBox.checked));
  });
  let searchTimer: number | undefined;
  els.search.addEventListener("input", () => {
    query = els.search.value;
    els.viewport.scrollTop = 0;
    window.clearTimeout(searchTimer);
    if (sel && sel.files.length > LARGE_FOLDER) searchTimer = window.setTimeout(renderList, 120);
    else renderList();
  });
  els.viewport.addEventListener("scroll", () => renderRows(), { passive: true });
  els.spacer.addEventListener("change", (e) => {
    const box = e.target as HTMLInputElement;
    const id = box.dataset.id;
    const key = box.dataset.dir;
    if (id && sel) changeSelection(() => sel!.toggleFile(id, box.checked));
    else if (key !== undefined && sel && tree) {
      const node = findDir(tree, key);
      if (node) changeSelection(() => sel!.toggleFolder(node, box.checked));
    }
  });
  els.spacer.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!btn || !sel || !tree) return;
    const key = btn.dataset.key ?? "";
    if (btn.dataset.act === "toggle") {
      if (expanded.has(key)) expanded.delete(key);
      else expanded.add(key);
      folderKey = [];
      renderList();
    } else if (btn.dataset.act === "exclude") {
      const node = findDir(tree, key);
      if (node) changeSelection(() => sel!.excludeFolder(node));
    }
  });

  // dragging by the header
  els.head.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const startRight = ui.right;
    const startBottom = ui.bottom;
    els.head.classList.add("dragging");
    els.head.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      ui.right = Math.max(0, Math.min(window.innerWidth - 120, startRight - (m.clientX - startX)));
      ui.bottom = Math.max(0, Math.min(window.innerHeight - 80, startBottom - (m.clientY - startY)));
      place();
    };
    const up = () => {
      els.head.classList.remove("dragging");
      els.head.removeEventListener("pointermove", move);
      els.head.removeEventListener("pointerup", up);
      els.head.removeEventListener("pointercancel", up);
      saveUi();
    };
    els.head.addEventListener("pointermove", move);
    els.head.addEventListener("pointerup", up);
    els.head.addEventListener("pointercancel", up);
  });

  // ---------------------------------------------------------------- actions
  const findDir = (_root: TreeNode, key: string): TreeNode | undefined => dirIndex.get(key);

  function changeSelection(fn: () => void): void {
    fn();
    selRev++;
    filters?.update();
    renderAll();
  }

  async function toggleHistory(open = !historyOpen): Promise<void> {
    historyOpen = open;
    confirmClearHistory = false;
    if (open) await loadHistory();
    renderAll();
  }

  async function loadHistory(): Promise<void> {
    const r = await call({ type: "get-history" });
    if (r?.ok && "history" in r && r.history) historyList = r.history;
  }

  async function historyAct(req: Request): Promise<void> {
    const r = await call(req);
    if (r && !r.ok) say(r.error, true);
    await loadHistory();
    void tick();
    renderAll();
  }

  function pageFolderId(): string | null {
    return parseFolderLink(location.href)?.id ?? null;
  }

  function say(text: string, bad = false, ms = 6000, license = false): void {
    notice = { text, bad, license };
    renderAll();
    window.setTimeout(() => {
      if (notice?.text === text) {
        notice = null;
        renderAll();
      }
    }, ms);
  }

  async function call(req: Request): Promise<Response | null> {
    if (!chrome.runtime?.id) {
      markDead();
      return null;
    }
    try {
      return await send(req);
    } catch {
      markDead();
      return null;
    }
  }

  function markDead(): void {
    dead = true;
    window.clearTimeout(timer);
    notice = { text: "Nyo Drive Assistant was updated. Reload this page to keep using it.", bad: true };
    renderAll();
  }

  async function act(req: Request, failText: string): Promise<Response | null> {
    const r = await call(req);
    if (r && !r.ok) say(r.error || failText, true);
    void tick();
    return r;
  }

  async function startScan(): Promise<void> {
    scan = { status: "scanning", progress: { folders: 0, files: 0, bytes: 0 } };
    notice = null;
    renderAll();
    await act({ type: "scan", link: location.href }, "Could not start the scan.");
  }

  async function download(): Promise<void> {
    if (!result) return;
    const ids = result.files.filter((f) => selected.has(f.id)).map((f) => f.id);
    const r = await call({ type: "start", fileIds: ids });
    if (r && !r.ok) say(r.error, true, r.code === "license-required" ? 20000 : 6000, r.code === "license-required");
    if (r && !r.ok && r.code === "license-required") els.license.querySelector("input")?.focus();
    else if (r && "queued" in r) {
      if (r.queued === 0) say("Everything selected is already downloaded.");
      else if (r.skipped) say(`${r.skipped.toLocaleString()} already downloaded, skipped.`);
    }
    void tick();
  }

  async function openSidePanel(diagnose?: string): Promise<void> {
    const r = await call(diagnose ? { type: "open-side-panel", diagnose } : { type: "open-side-panel" });
    if (r && !r.ok) say("Could not open it. Click the Nyo Drive Assistant icon in the toolbar.", true);
  }

  async function useApiMode(): Promise<void> {
    if (!settings) return;
    const r = await call({ type: "save-settings", settings: { ...settings, mode: "api" } });
    if (r && !r.ok) say(r.error, true);
    else say(SWITCHED_TO_API, false, 12000);
  }

  function onLeft(): void {
    if (view.canPause) void act({ type: "pause" }, "Could not pause.");
    else if (view.canResume) void act({ type: "resume" }, "Could not resume.");
    else void startScan();
  }

  function onRight(): void {
    if (view.canCancel) {
      if (!confirmCancel) {
        confirmCancel = true;
        renderAll();
        window.setTimeout(() => {
          confirmCancel = false;
          renderAll();
        }, 4000);
        return;
      }
      confirmCancel = false;
      void act({ type: "cancel" }, "Could not cancel.");
      return;
    }
    void download();
  }

  els.left.addEventListener("click", onLeft);
  els.right.addEventListener("click", onRight);

  function setUi(patch: Partial<SavedUi>): void {
    ui = { ...ui, ...patch };
    saveUi();
    renderAll();
    if (patch.listOpen) void tick();
  }

  function saveUi(): void {
    if (chrome.runtime?.id) void chrome.storage.local.set({ [UI_KEY]: ui }).catch(() => {});
  }

  function place(): void {
    host.style.right = `${ui.right}px`;
    host.style.bottom = `${ui.bottom}px`;
  }

  // ---------------------------------------------------------------- render
  function selectionNow(): { count: number; bytes: number; unknown: number } {
    const key = [result, sel, selRev];
    if (key.some((v, i) => v !== summaryKey[i])) {
      summaryKey = key;
      selectionSummary = sel ? sel.stats() : { count: 0, bytes: 0, unknown: 0 };
    }
    return selectionSummary;
  }

  const inRun = () => view.status === "downloading" || view.status === "paused" || view.status === "finished" || view.status === "stopped";
  const hasResult = () => result !== null && result.root.id === pageFolderId();

  function renderAll(): void {
    if (!mounted) return;
    const pageId = pageFolderId();
    const own = result && pageId === result.root.id ? result : null;
    view = derivePanelView({
      scan,
      queue,
      result: result ? { rootId: result.root.id, rootName: result.root.name, suspectTruncated: result.suspectTruncated } : null,
      pageFolderId: pageId,
      selection: selectionNow(),
    });

    host.dataset.status = view.status;
    els.panel.className = `window panel s-${view.status}`;
    els.panel.classList.toggle("hidden", ui.collapsed);
    els.pill.classList.toggle("hidden", !ui.collapsed);
    els.list.classList.toggle("hidden", ui.collapsed || !ui.listOpen);
    els.history.classList.toggle("hidden", ui.collapsed || !historyOpen);
    els.historyBtn.classList.toggle("on", historyOpen);
    els.historyBtn.setAttribute("aria-expanded", String(historyOpen));
    place();

    els.statusLabel.textContent = view.label;
    els.detail.textContent = view.detail;
    els.detail.title = view.detail;

    const files = own?.files ?? [];
    const counts = kindCounts(files);
    if (view.status === "scanning") {
      els.headline.textContent = headline("all", scan.progress?.files ?? 0);
      els.sub.textContent = "Reading every subfolder";
    } else if (view.status === "downloading" || view.status === "paused") {
      els.headline.textContent = view.title;
      els.sub.textContent = own ? breakdownLine(counts) : "Downloading from another folder";
    } else if (own && view.status !== "error") {
      els.headline.textContent = view.status === "finished" || view.status === "stopped" ? view.title : headline(tab, filterFiles(files, tab, "").length);
      els.sub.textContent = breakdownLine(counts);
    } else {
      els.headline.textContent = view.status === "error" ? "Scan failed" : "Not scanned yet";
      els.sub.textContent = view.status === "error" ? "Press Scan folder to try again" : "Scan lists every file in this folder and its subfolders";
    }

    els.filesBtn.classList.toggle("hidden", !own);
    els.filesBtn.classList.toggle("on", ui.listOpen);
    els.filesBtn.setAttribute("aria-expanded", String(ui.listOpen));
    els.filesBtn.setAttribute("aria-label", ui.listOpen ? "Hide file list" : "Show file list");
    els.filesBtn.title = ui.listOpen ? "Hide file list" : "Show file list";
    renderTabs(files);

    const showProgress = view.status === "scanned" || inRun();
    els.progress.classList.toggle("hidden", !showProgress);
    if (showProgress) {
      els.progressCount.textContent = `${view.done.toLocaleString()} / ${view.total.toLocaleString()} files`;
      els.progressSpeed.textContent = view.status === "downloading" ? [view.speedText, view.etaText && view.etaText !== "--" ? `${view.etaText} left` : ""].filter(Boolean).join(", ") : "";
      els.barFill.style.width = `${view.percent}%`;
      bar.setAttribute("aria-valuenow", String(Math.round(view.percent)));
      const selFiles = files.filter((f) => selected.has(f.id));
      els.progressNote.textContent = view.status === "scanned" ? fileTypeNote(selFiles) : fileTypeNote(files.filter((f) => statuses[f.id] !== undefined));
      els.progressBytes.textContent = progressNote(view);
    }

    renderNotice();
    renderButtons();
    renderPill();
    renderList();
    renderHistory();
  }

  function renderHistory(): void {
    if (ui.collapsed || !historyOpen) return;
    const busy = !!queue && queue.runState !== "idle";
    els.historyBody.replaceChildren(
      ...historyView(historyList, {
        currentBatchId: queue?.batchId,
        queueBusy: busy,
        confirmClear: confirmClearHistory,
        onResume: () => void act({ type: "resume" }, "Could not resume.").then(() => loadHistory()).then(renderAll),
        onRetryFailed: (b) => void historyAct({ type: "history-retry-failed", id: b.id }),
        onOpenDownloads: (b) => void call({ type: "open-downloads", query: b.rootName }),
        onAskClear: () => {
          confirmClearHistory = true;
          renderAll();
        },
        onClear: () => {
          confirmClearHistory = false;
          void historyAct({ type: "clear-history" });
        },
        onCancelClear: () => {
          confirmClearHistory = false;
          renderAll();
        },
      }),
    );
  }

  function renderTabs(files: ScanFile[]): void {
    const show = files.length > 0 && (view.status === "scanned" || inRun());
    els.tabs.classList.toggle("hidden", !show);
    if (!show) return;
    const tabs = visibleTabs(files);
    if (!tabs.some((t) => t.id === tab)) tab = "all";
    const signature = JSON.stringify([tabs, tab, ui.listOpen]);
    if (signature === tabsSignature) return;
    tabsSignature = signature;
    els.tabList.replaceChildren(
      ...tabs.map((t) =>
        h(
          "button",
          {
            class: "tab",
            type: "button",
            role: "tab",
            "aria-selected": String(t.id === tab),
            onclick: () => {
              tab = t.id;
              if (listMode() === "select" && filters) filters.setGroups(t.id === "all" ? [] : [t.id]);
              // A type tab is a filter: show the files it picked so they can be checked or unchecked.
              setUi({ listOpen: true });
            },
          },
          `${t.label} (${t.count.toLocaleString()})`,
        ),
      ),
    );
    const toggle = h("button", { class: "link list-toggle", type: "button", "aria-expanded": String(ui.listOpen), onclick: () => setUi({ listOpen: !ui.listOpen }) }, ui.listOpen ? "Hide list" : "Choose files");
    els.tabs.replaceChildren(els.tabList, toggle);
  }

  function renderNotice(): void {
    const parts: Node[] = [];
    let bad = false;
    if (notice) {
      parts.push(document.createTextNode(notice.text));
      if (notice.license) parts.push(h("button", { class: "link", type: "button", onclick: () => void openSidePanel() }, "Open license settings"));
      bad = notice.bad;
    } else if (view.status === "finished" || view.status === "stopped" || view.status === "paused" || view.status === "downloading") {
      if (view.failed > 0) {
        bad = true;
        parts.push(document.createTextNode(`${view.failed.toLocaleString()} failed.`));
        if (view.canRetry) parts.push(h("button", { class: "link", type: "button", onclick: () => void act({ type: "retry-failed" }, "Could not retry.") }, "Retry failed"));
      }
      if (view.quota > 0) parts.push(document.createTextNode(`${view.quota.toLocaleString()} hit Drive's download quota. Try again later with Retry failed.`));
    } else if (view.status === "scanned" && result) {
      const extra = [result.blocked.length && `${result.blocked.length.toLocaleString()} blocked by owner`, result.skipped.length && `${result.skipped.length.toLocaleString()} Google Docs skipped`].filter(Boolean);
      if (extra.length > 0) parts.push(document.createTextNode(`Not included: ${extra.join(", ")}.`));
    }
    // Suggestions to switch connection mode stay until they no longer apply; never switch silently.
    const fb = view.fallback;
    if (fb && !notice) {
      bad = true;
      parts.push(h("span", { class: "fallback", "data-fallback": fb.kind }, fb.text));
      const actions = h("span", { class: "fallback-actions" });
      if (fb.diagnose) actions.append(h("button", { class: "link", type: "button", onclick: () => void openSidePanel(location.href) }, "Run diagnostics"));
      actions.append(h("button", { class: "link", type: "button", onclick: () => void useApiMode() }, "Use API mode"));
      parts.push(actions);
    }
    els.notice.classList.toggle("hidden", parts.length === 0);
    els.notice.classList.toggle("bad", bad);
    els.notice.replaceChildren(...parts);
  }

  function renderButtons(): void {
    els.left.textContent = view.canPause ? "Pause" : view.canResume ? "Resume" : "Scan folder";
    els.left.disabled = !(view.canPause || view.canResume || view.canScan);
    els.right.className = view.canCancel ? "btn danger" : "btn primary";
    if (view.canCancel) els.right.textContent = confirmCancel ? "Stop all downloads" : "Cancel";
    else {
      const own = hasResult() ? (result as ScanResult) : null;
      const remaining = own ? remainingSelected(own.files, selected, statuses) : 0;
      const b = downloadButton({ status: view.canDownload ? view.status : "ready", selected: selectionSummary.count, remaining });
      els.right.textContent = b.text;
      els.right.disabled = !b.enabled;
      return;
    }
    els.right.disabled = false;
  }

  function renderPill(): void {
    let text = "Nyo Drive Assistant";
    if (inRun()) text = `${view.done.toLocaleString()} / ${view.total.toLocaleString()} files`;
    else if (view.status === "scanned") text = `${selectionSummary.count.toLocaleString()} files found`;
    else if (view.status === "scanning") text = "Scanning";
    els.pillText.textContent = text;
    els.pillMeter.style.width = inRun() ? `${view.percent}%` : "0";
  }

  function listMode(): "run" | "select" {
    // Finished or stopped: back to checkboxes (with each file's result) so more files can be picked.
    return (view.status === "downloading" || view.status === "paused") && Object.keys(statuses).length > 0 ? "run" : "select";
  }

  function renderList(): void {
    if (ui.collapsed || !ui.listOpen) return;
    const own = hasResult() ? (result as ScanResult) : null;
    const mode = listMode();
    const folders = mode === "select" && ui.listView === "folders" && own !== null && tree !== null;
    els.listTitle.textContent = own ? `Files in ${own.root.name}` : "Files";
    renderViewSeg(mode === "select" && own !== null);
    els.search.classList.toggle("hidden", folders || mode === "run");
    els.filterBox.classList.toggle("hidden", mode === "run" || own === null);
    els.allRow.classList.toggle("hidden", mode === "run" || folders);

    if (folders && sel && tree) {
      const key = [tree, expanded.size, [...expanded].join("|")];
      if (key.some((v, i) => v !== folderKey[i])) {
        folderKey = key;
        folderRows = flattenFolders(tree, expanded);
      }
      els.listFoot.textContent = `${selectionSummary.count.toLocaleString()} of ${own!.files.length.toLocaleString()} selected${sel.excluded.size > 0 ? `, ${sel.excluded.size.toLocaleString()} ${sel.excluded.size === 1 ? "folder" : "folders"} excluded` : ""}, 0 zip files`;
      els.spacer.style.height = `${folderRows.length * ROW_HEIGHT}px`;
      els.empty.classList.toggle("hidden", folderRows.length > 0);
      els.empty.textContent = "This folder has no subfolders.";
      renderRows();
      return;
    }

    const all = own ? (mode === "run" ? own.files.filter((f) => statuses[f.id] !== undefined) : own.files) : [];
    const rev = sel && mode === "select" ? sel.filterVersion : 0;
    const key = [all, tab, query, rev, mode];
    if (key.some((v, i) => v !== rowsKey[i])) {
      rowsKey = key;
      lastRows = mode === "select" && sel ? filterFiles(all.filter((f) => sel!.passes(f.id)), "all", query) : filterFiles(all, tab, query);
    }
    const shownSelected = lastRows.filter((f) => selected.has(f.id)).length;
    els.allBox.checked = lastRows.length > 0 && shownSelected === lastRows.length;
    els.allBox.indeterminate = shownSelected > 0 && shownSelected < lastRows.length;
    els.allText.textContent = query || tab !== "all" ? `Select all shown (${lastRows.length.toLocaleString()})` : "Select all";
    els.listFoot.textContent =
      mode === "run" ? listFooter({ mode: "run", done: view.done, total: view.total }) : listFooter({ mode: "select", selected: own ? selectionSummary.count : 0, total: own?.files.length ?? 0 });
    els.spacer.style.height = `${lastRows.length * ROW_HEIGHT}px`;
    els.empty.classList.toggle("hidden", lastRows.length > 0);
    els.empty.textContent = own ? "No files match." : "Scan this folder to see its files.";
    renderRows();
  }

  function renderViewSeg(show: boolean): void {
    els.viewSeg.classList.toggle("hidden", !show);
    if (!show) return;
    const sig = ui.listView;
    if (els.viewSeg.dataset.sig === sig) return;
    els.viewSeg.dataset.sig = sig;
    const btn = (id: SavedUi["listView"], label: string) =>
      h("button", { type: "button", "aria-pressed": String(ui.listView === id), onclick: () => { els.viewport.scrollTop = 0; rowsSignature = ""; setUi({ listView: id }); } }, label);
    els.viewSeg.replaceChildren(btn("files", "Files"), btn("folders", "Folders"));
  }

  function renderRows(): void {
    if (ui.collapsed || !ui.listOpen) return;
    const mode = listMode();
    const folders = mode === "select" && ui.listView === "folders" && tree !== null && sel !== null;
    const total = folders ? folderRows.length : lastRows.length;
    const { start, end } = visibleRange({
      scrollTop: els.viewport.scrollTop,
      viewport: els.viewport.clientHeight || 360,
      rowHeight: ROW_HEIGHT,
      total,
      overscan: 6,
    });
    if (folders && sel) {
      const rows = folderRows.slice(start, end);
      const stats = rows.map((r) => sel!.folderStats(r.node));
      const signature = `folders|${start}|${total}|${rows.map((r, i) => `${r.node.key}:${stats[i]!.selected}/${stats[i]!.total}:${expanded.has(r.node.key)}:${sel!.excluded.has(r.node.key)}`).join(",")}`;
      if (signature === rowsSignature) return;
      rowsSignature = signature;
      els.spacer.replaceChildren(
        ...rows.map((r, i) => {
          const st = stats[i]!;
          const open = expanded.has(r.node.key);
          const excluded = sel!.excluded.has(r.node.key);
          const hasSub = r.node.children.some((c) => c.isDir);
          const box = h("input", { type: "checkbox", "data-dir": r.node.key, checked: st.state === "all", indeterminate: st.state === "some", "aria-label": `Select folder ${r.node.name}` });
          const shown = st.selected === st.total ? st.total.toLocaleString() : `${st.selected.toLocaleString()}/${st.total.toLocaleString()}`;
          const bytes = st.selected === 0 ? "" : st.unknown > 0 && st.bytes === 0 ? " · ?" : ` · ${formatBytes(st.bytes)}${st.unknown > 0 ? "+" : ""}`;
          return h(
            "div",
            { class: `item folder${excluded ? " excluded" : ""}`, style: `top:${(start + i) * ROW_HEIGHT}px;padding-left:${16 + r.depth * 14}px`, title: r.node.key, "data-key": r.node.key },
            hasSub
              ? h("button", { class: "chev", type: "button", "data-act": "toggle", "data-key": r.node.key, "aria-expanded": String(open), "aria-label": `${open ? "Collapse" : "Expand"} ${r.node.name}` }, svg(ICON.chevron))
              : h("span", { class: "chev-gap" }),
            box,
            h("span", { class: "name" }, r.node.name),
            excluded ? h("span", { class: "tag" }, "Excluded") : null,
            h("span", { class: "size num" }, `${shown}${bytes}`),
            excluded ? null : h("button", { class: "row-act", type: "button", "data-act": "exclude", "data-key": r.node.key, "aria-label": `Exclude folder ${r.node.name}`, title: "Leave this folder out" }, "Exclude"),
          );
        }),
      );
      return;
    }

    const visible = lastRows.slice(start, end);
    const signature = `${mode}|${start}|${lastRows.length}|${visible.map((f) => `${f.id}:${mode === "select" ? selected.has(f.id) : ""}:${statuses[f.id] ?? "pending"}:${sizes[f.id] ?? ""}`).join(",")}`;
    if (signature === rowsSignature) return;
    rowsSignature = signature;
    els.spacer.replaceChildren(
      ...visible.map((f, i) => {
        const top = `${(start + i) * ROW_HEIGHT}px`;
        const parent = f.treePath.slice(0, -1).join("/");
        const label = h("span", { class: "name", title: f.path }, f.name);
        const learned = f.sizeUnknown ? sizes[f.id] : undefined;
        const unknown = f.sizeUnknown && learned === undefined;
        const size = h("span", { class: "size num", title: unknown ? "Size not known until the download starts (cookie mode)" : undefined }, unknown ? "?" : formatBytes(learned ?? f.size));
        const st = statuses[f.id] ?? "pending";
        if (mode === "select") {
          const box = h("input", { type: "checkbox", "data-id": f.id, checked: selected.has(f.id), "aria-label": `Select ${f.name}` });
          const saved = st === "done" || st === "skipped";
          const bad = st === "failed" || st === "quota";
          const mark = saved || bad ? h("span", { class: `st ${saved ? "done" : "failed"}`, role: "img", "aria-label": saved ? "downloaded" : "failed" }, svg(saved ? ICON.check : ICON.failed)) : null;
          return h("label", { class: "item", style: `top:${top}`, title: parent ? `${parent}/${f.name}` : f.name }, box, label, ...(mark ? [mark] : []), size);
        }
        const glyph = st === "done" ? ICON.check : st === "active" ? ICON.spinner : st === "failed" || st === "quota" ? ICON.failed : st === "skipped" || st === "cancelled" ? ICON.skipped : ICON.waiting;
        const cls = st === "quota" ? "failed" : st === "skipped" ? "done" : st;
        const word = st === "quota" ? "download quota hit" : st;
        return h("div", { class: "item", style: `top:${top}`, title: f.path }, h("span", { class: `st ${cls}`, role: "img", "aria-label": word }, svg(glyph)), label, size);
      }),
    );
  }

  // ---------------------------------------------------------------- license box
  /** Until a key is active, the panel opens with a box to paste it in, so nobody has to find the side panel first. */
  function renderLicense(): void {
    const key = JSON.stringify([lic, licError, licBusy]);
    if (key === licKey) return; // rebuilding would drop what is being typed
    licKey = key;
    const show = !!lic && lic.gated && !lic.licensed;
    els.license.classList.toggle("hidden", !show);
    if (!show || !lic) return els.license.replaceChildren();
    const input = h("input", { class: "key", type: "text", placeholder: "Paste your license key", autocomplete: "off", spellcheck: "false", "aria-label": "License key", disabled: licBusy }) as HTMLInputElement;
    const activate = () => {
      const typed = input.value;
      input.value = "";
      if (typed.trim()) void activateLicense(typed);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") activate();
    });
    const hasKey = lic.state !== "none";
    const parts: (Node | null)[] = [
      h("h3", null, hasKey ? "Your license needs attention" : "Activate your license"),
      h("p", { class: "sub" }, hasKey ? lic.message : "You need a license key to download. Paste it here. Scanning works without one."),
      hasKey ? h("div", { class: "key-row" }, h("button", { class: "btn", type: "button", disabled: licBusy, onclick: () => void checkLicense() }, licBusy ? "Checking…" : "Check again")) : null,
      h("div", { class: "key-row" }, input, h("button", { class: "btn primary", type: "button", disabled: licBusy, onclick: activate }, licBusy ? "Activating…" : "Activate")),
      licError ? h("p", { class: "key-error", role: "alert" }, licError) : null,
      lic.purchaseUrl ? h("p", { class: "buy" }, "No key yet? ", h("a", { href: lic.purchaseUrl, target: "_blank", rel: "noopener noreferrer" }, "Buy a license")) : null,
    ];
    els.license.replaceChildren(...parts.filter((n): n is Node => n !== null));
  }

  async function activateLicense(key: string): Promise<void> {
    licBusy = true;
    licError = "";
    renderLicense();
    const r = await call({ type: "activate-license", key });
    licBusy = false;
    if (r?.ok && "license" in r) {
      lic = r.license;
      if (lic.licensed) say("License activated. You can download now.");
    } else if (r && !r.ok) licError = r.error;
    renderLicense();
  }

  async function checkLicense(): Promise<void> {
    licBusy = true;
    licError = "";
    renderLicense();
    const r = await call({ type: "check-license" });
    licBusy = false;
    if (r?.ok && "license" in r) {
      lic = r.license;
      if (lic.licensed) say("License active again. You can download now.");
    } else if (r && !r.ok) licError = r.error;
    renderLicense();
  }

  async function loadLicense(): Promise<void> {
    if (licBusy) return;
    const r = await call({ type: "get-license" });
    if (r?.ok && "license" in r) lic = r.license;
    renderLicense();
  }

  // ---------------------------------------------------------------- sync with the background
  async function tick(): Promise<void> {
    if (!mounted || dead || busy) return;
    busy = true;
    try {
      const r = (await call({ type: "get-state" })) as StateResponse | { ok: false; error: string } | null;
      if (!r || !r.ok) return;
      await loadLicense();
      scan = r.scan;
      queue = r.queue;
      settings = r.settings;
      if (r.scan.status === "done" && r.scan.scannedAt !== loadedScanAt) {
        const got = await call({ type: "get-scan-result" });
        if (got?.ok && "result" in got && got.result) {
          result = got.result;
          loadedScanAt = r.scan.scannedAt;
          sel = new SelectionModel(result.files);
          tree = buildTree(result.files);
          dirIndex = new Map();
          const index = (n: TreeNode) => {
            for (const c of n.children) if (c.isDir) { dirIndex.set(c.key, c); index(c); }
          };
          index(tree);
          expanded = new Set([""]);
          folderKey = [];
          selRev++;
          filters = createFiltersView(
            sel,
            () => {
              selRev++;
              renderAll();
            },
            {
              compact: true,
              onReset: () => {
                tab = "all";
                query = "";
                els.search.value = "";
              },
            },
          );
          els.filterBox.replaceChildren(h("summary", null, "More filters"), filters.el);
          tab = "all";
          query = "";
          els.search.value = "";
        }
      }
      const running = queue?.runState === "running" || queue?.runState === "paused";
      // After a run the button and list need each file's result even with the list closed; fetch once per change.
      const statusKey = queue ? JSON.stringify([queue.rootName, queue.counts, queue.runState]) : "";
      if (queue && queue.total > 0 && (ui.listOpen || (!running && statusKey !== lastStatusKey))) {
        lastStatusKey = statusKey;
        const s = await call({ type: "get-item-statuses" });
        if (s?.ok && "statuses" in s && s.statuses) {
          statuses = s.statuses;
          sizes = s.sizes ?? {};
        }
      } else if (!queue || queue.total === 0) {
        statuses = {};
        sizes = {};
      }
      renderAll();
    } finally {
      busy = false;
    }
  }

  function loop(): void {
    window.clearTimeout(timer);
    if (!mounted || dead) return;
    const active = view.status === "scanning" || view.status === "downloading";
    const wait = document.hidden ? 3000 : active ? 1000 : ui.collapsed ? 4000 : 1500;
    timer = window.setTimeout(async () => {
      if (!document.hidden) await tick();
      loop();
    }, wait);
  }

  const onVisible = () => {
    if (!document.hidden) void tick();
  };

  return {
    mount() {
      if (mounted) return;
      mounted = true;
      document.body.appendChild(host);
      document.addEventListener("visibilitychange", onVisible);
      void chrome.storage.local
        .get(UI_KEY)
        .then((got) => {
          const saved = got[UI_KEY] as Partial<SavedUi> | undefined;
          if (saved) ui = { ...ui, ...saved };
          renderAll();
        })
        .catch(() => {});
      renderAll();
      void tick();
      loop();
    },
    unmount() {
      if (!mounted) return;
      mounted = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      host.remove();
    },
    routeChanged() {
      renderAll();
    },
  };
}
