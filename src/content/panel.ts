import { formatBytes } from "../lib/format";
import { parseFolderLink } from "../lib/folder-link";
import type { Request, Response, ScanStateInfo, StateResponse } from "../lib/messages";
import { SWITCHED_TO_API } from "../lib/fallback";
import type { ItemStatus, QueueSnapshot, ScanFile, ScanResult, Settings } from "../lib/types";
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
  selectionForTab,
  setIds,
  summarizeSelection,
  visibleRange,
  visibleTabs,
  type PanelView,
  type TabId,
} from "./panel-model";

const ROW_HEIGHT = 36;
const UI_KEY = "ui:panel";

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" class="mark" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#14171c"/><path d="M32 78v18a6 6 0 0 0 6 6h52a6 6 0 0 0 6-6V78" fill="none" stroke="#e9ecef" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="M64 24v50" fill="none" stroke="#c5f246" stroke-width="11" stroke-linecap="round"/><path d="M43 55l21 22 21-22" fill="none" stroke="#c5f246" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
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
  waiting: icon('<circle cx="12" cy="12" r="8" stroke-dasharray="2 3"/>'),
  skipped: icon('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>'),
};

interface SavedUi {
  collapsed: boolean;
  listOpen: boolean;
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
  let sizes: Record<string, number> = {};
  let selected = new Set<string>();
  let tab: TabId = "all";
  let query = "";
  let notice: { text: string; bad: boolean } | null = null;
  let confirmCancel = false;
  let ui: SavedUi = { collapsed: false, listOpen: false, right: 24, bottom: 24 };
  let dead = false;
  let mounted = false;
  let timer: number | undefined;
  let busy = false;
  let selectionSummary = { count: 0, bytes: 0, unknown: 0 };
  let summaryKey: unknown[] = [];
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
    panel: h("section", { class: "window panel", "aria-label": "NyoDriveDown" }),
    filesBtn: h("button", { class: "icon-btn", type: "button", onclick: () => setUi({ listOpen: !ui.listOpen }) }, svg(ICON.list)),
    pill: h("button", { class: "pill", type: "button", id: "nyodrivedown-pill", "aria-label": "Expand NyoDriveDown" }),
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
  els.head.append(svg(MARK), h("h2", null, "NyoDriveDown"), els.filesBtn, sidePanelBtn, collapseBtn);
  els.status.append(h("span", { class: "dot" }), els.statusLabel, els.detail);
  els.progress.append(
    h("div", { class: "row top" }, els.progressCount, els.progressSpeed),
    bar,
    h("div", { class: "row" }, els.progressNote, els.progressBytes),
  );
  els.panel.append(els.head, h("div", { class: "body" }, els.status, h("div", null, els.headline, els.sub), els.tabs, els.progress, els.notice, h("div", { class: "actions" }, els.left, els.right)));

  els.pill.append(svg(MARK), els.pillText, els.pillMeter);
  els.pill.addEventListener("click", () => setUi({ collapsed: false }));

  els.allRow.append(els.allBox, els.allText);
  els.viewport.append(els.spacer, els.empty);
  const closeList = h("button", { class: "icon-btn", type: "button", title: "Close file list", "aria-label": "Close file list", onclick: () => setUi({ listOpen: false }) }, svg(ICON.close));
  els.list.append(h("header", { class: "list-head" }, els.listTitle, closeList), els.search, els.allRow, els.viewport, els.listFoot);
  els.wrap.append(els.list, els.panel, els.pill);
  shadow.append(style, els.wrap);

  els.allBox.addEventListener("change", () => {
    const ids = lastRows.map((f) => f.id);
    selected = setIds(selected, ids, els.allBox.checked);
    renderAll();
  });
  els.search.addEventListener("input", () => {
    query = els.search.value;
    els.viewport.scrollTop = 0;
    renderList();
  });
  els.viewport.addEventListener("scroll", () => renderRows(), { passive: true });
  els.spacer.addEventListener("change", (e) => {
    const box = e.target as HTMLInputElement;
    const id = box.dataset.id;
    if (id) selected = setIds(selected, [id], box.checked);
    renderAll();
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
  function pageFolderId(): string | null {
    return parseFolderLink(location.href)?.id ?? null;
  }

  function say(text: string, bad = false, ms = 6000): void {
    notice = { text, bad };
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
    notice = { text: "NyoDriveDown was updated. Reload this page to keep using it.", bad: true };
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
    if (r && !r.ok) say(r.error, true);
    else if (r && "queued" in r) {
      if (r.queued === 0) say("Everything selected is already downloaded.");
      else if (r.skipped) say(`${r.skipped.toLocaleString()} already downloaded, skipped.`);
    }
    void tick();
  }

  async function openSidePanel(diagnose?: string): Promise<void> {
    const r = await call(diagnose ? { type: "open-side-panel", diagnose } : { type: "open-side-panel" });
    if (r && !r.ok) say("Could not open it. Click the NyoDriveDown icon in the toolbar.", true);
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
    const key = [result, selected];
    if (key.some((v, i) => v !== summaryKey[i])) {
      summaryKey = key;
      selectionSummary = result ? summarizeSelection(result.files, selected) : { count: 0, bytes: 0, unknown: 0 };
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
              if (result) selected = selectionForTab(result.files, t.id);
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
    let text = "NyoDriveDown";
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
    const all = own ? (mode === "run" ? own.files.filter((f) => statuses[f.id] !== undefined) : own.files) : [];
    const key = [all, tab, query];
    if (key.some((v, i) => v !== rowsKey[i])) {
      rowsKey = key;
      lastRows = filterFiles(all, tab, query);
    }
    els.listTitle.textContent = own ? `Files in ${own.root.name}` : "Files";
    els.allRow.classList.toggle("hidden", mode === "run");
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

  function renderRows(): void {
    if (ui.collapsed || !ui.listOpen) return;
    const mode = listMode();
    const { start, end } = visibleRange({
      scrollTop: els.viewport.scrollTop,
      viewport: els.viewport.clientHeight || 360,
      rowHeight: ROW_HEIGHT,
      total: lastRows.length,
      overscan: 6,
    });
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

  // ---------------------------------------------------------------- sync with the background
  async function tick(): Promise<void> {
    if (!mounted || dead || busy) return;
    busy = true;
    try {
      const r = (await call({ type: "get-state" })) as StateResponse | { ok: false; error: string } | null;
      if (!r || !r.ok) return;
      scan = r.scan;
      queue = r.queue;
      settings = r.settings;
      if (r.scan.status === "done" && r.scan.scannedAt !== loadedScanAt) {
        const got = await call({ type: "get-scan-result" });
        if (got?.ok && "result" in got && got.result) {
          result = got.result;
          loadedScanAt = r.scan.scannedAt;
          selected = new Set(result.files.map((f) => f.id));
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
