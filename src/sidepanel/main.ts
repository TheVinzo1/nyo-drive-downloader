import { formatBytes, formatEta, formatSpeed, percent } from "../lib/format";
import { parseFolderLink } from "../lib/folder-link";
import { PENDING_DIAGNOSE_KEY, send, type Request, type Response, type ScanStateInfo, type StateResponse } from "../lib/messages";
import { repeatedFailureText, SWITCHED_TO_API, truncationText } from "../lib/fallback";
import { buildTree, summarize, type TreeNode } from "../lib/tree";
import { SelectionModel } from "../lib/selection-model";
import type { HistoryBatch } from "../lib/history";
import type { DiagnosticsResult } from "../lib/diagnostics";
import type { ConnectionMode, FileKind, QueueSnapshot, ScanResult, Settings } from "../lib/types";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { h } from "./dom";
import { createLicenseUi } from "./license-ui";
import { createFiltersView, type FiltersView } from "./filters-view";
import { historyView } from "./history-view";

const app = document.getElementById("app") as HTMLElement;

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" class="mark" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#111111"/> <path d="M26 42a7 7 0 0 1 7-7h20l9 9h33a7 7 0 0 1 7 7v38a7 7 0 0 1-7 7H33a7 7 0 0 1-7-7z" fill="#F7F6F3"/> <path d="M64 55v24" fill="none" stroke="#111111" stroke-width="8" stroke-linecap="round"/> <path d="M53 70l11 11 11-11" fill="none" stroke="#111111" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHEVRON = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const KIND_LABEL: Record<FileKind, string> = { video: "Videos", image: "Images", audio: "Audio", doc: "Documents", other: "Other" };
const KINDS: FileKind[] = ["video", "image", "audio", "doc", "other"];
const CHILD_PAGE = 300;
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

interface Model {
  view: "main" | "settings" | "history";
  link: string;
  linkError: string;
  scan: ScanStateInfo;
  result: ScanResult | null;
  loadedScanAt: number | undefined;
  tree: TreeNode | null;
  sel: SelectionModel | null;
  filters: FiltersView | null;
  history: HistoryBatch[];
  confirmClearHistory: boolean;
  advancedOpen: boolean;
  expanded: Set<string>;
  limits: Map<string, number>;
  queue: QueueSnapshot | null;
  settings: Settings;
  confirmStart: boolean;
  confirmCancel: boolean;
  notice: string;
  diag: { link: string; realDownload: boolean; running: boolean; result: DiagnosticsResult | null; report: string; copied: boolean; saving: boolean; saved: string };
}

const m: Model = {
  view: "main",
  link: "",
  linkError: "",
  scan: { status: "idle" },
  result: null,
  loadedScanAt: undefined,
  tree: null,
  sel: null,
  filters: null,
  history: [],
  confirmClearHistory: false,
  advancedOpen: false,
  expanded: new Set([""]),
  limits: new Map(),
  queue: null,
  settings: { ...DEFAULT_SETTINGS },
  confirmStart: false,
  confirmCancel: false,
  notice: "",
  diag: { link: "", realDownload: false, running: false, result: null, report: "", copied: false, saving: false, saved: "" },
};

async function call<T extends Response = Response>(req: Request): Promise<T> {
  try {
    return await send<T>(req);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) } as T;
  }
}

const license = createLicenseUi((req) => call(req), () => render());

// ---------------------------------------------------------------- shell

const header = h("header", { class: "top" });
const scroll = h("main", { class: "scroll" });
const footer = h("footer", { class: "bar hidden" });
app.append(header, scroll, footer);

const linkInput = h("input", {
  class: "input",
  type: "text",
  id: "folder-link",
  placeholder: "Paste a Google Drive folder link",
  autocomplete: "off",
  spellcheck: "false",
  "aria-label": "Google Drive folder link",
}) as HTMLInputElement;
linkInput.addEventListener("input", () => {
  m.link = linkInput.value;
  m.linkError = "";
});
linkInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") void startScan();
});

function renderHeader(): void {
  header.replaceChildren(
    new DOMParser().parseFromString(MARK, "image/svg+xml").documentElement,
    h("h1", null, "Nyo Drive Assistant"),
    h("button", { class: "link-btn", "aria-pressed": String(m.view === "history"), onclick: () => void goTo(m.view === "history" ? "main" : "history") }, "History"),
    h("button", { class: "link-btn", "aria-pressed": String(m.view === "settings"), onclick: () => void goTo(m.view === "settings" ? "main" : "settings") }, "Settings"),
  );
}

// ---------------------------------------------------------------- actions

async function goTo(view: Model["view"]): Promise<void> {
  m.view = view;
  m.confirmClearHistory = false;
  if (view === "history") await refreshHistory();
  render();
}

async function refreshHistory(): Promise<void> {
  const r = await call({ type: "get-history" });
  if (r.ok && "history" in r && r.history) m.history = r.history;
}

async function historyAction(req: Request): Promise<void> {
  const r = await call(req);
  m.notice = r.ok ? "" : r.error;
  if (r.ok && req.type === "history-retry-failed") m.view = "main";
  await refresh();
  if (m.view === "history") await refreshHistory();
  render();
}

/** Load a finished batch's folder into the main view, ready to scan again. */
async function rerun(b: HistoryBatch): Promise<void> {
  if (m.queue && m.queue.runState === "idle") await control("clear-queue");
  m.link = b.link;
  m.view = "main";
  m.notice = "";
  await startScan();
}

async function startScan(): Promise<void> {
  const parsed = parseFolderLink(m.link);
  if (!parsed) {
    m.linkError = "That does not look like a Google Drive folder link. Open the folder in Drive and copy the address from the top of the browser.";
    render();
    return;
  }
  m.linkError = "";
  m.result = null;
  m.tree = null;
  m.loadedScanAt = undefined;
  m.confirmStart = false;
  const r = await call({ type: "scan", link: m.link });
  if (!r.ok) m.linkError = r.error;
  m.scan = { status: "scanning", progress: { folders: 0, files: 0, bytes: 0 } };
  render();
}

async function loadResult(): Promise<void> {
  const r = await call({ type: "get-scan-result" });
  if (!r.ok || !("result" in r) || !r.result) return;
  m.result = r.result;
  m.loadedScanAt = r.result.scannedAt;
  m.tree = buildTree(r.result.files);
  m.expanded = new Set([""]);
  m.limits = new Map();
  m.sel = new SelectionModel(r.result.files);
  m.filters = createFiltersView(m.sel, selectionChanged);
  render();
}

function selectionChanged(): void {
  m.confirmStart = false;
  render();
}

async function doStart(): Promise<void> {
  const r = await call({ type: "start", fileIds: m.sel ? m.sel.fileIds() : [] });
  m.confirmStart = false;
  if (!r.ok) m.notice = r.error;
  else {
    const info = r as { queued?: number; skipped?: number };
    m.notice = info.skipped ? `${info.skipped} files were already downloaded and will be skipped.` : "";
  }
  await refresh();
}

async function control(type: "pause" | "resume" | "cancel" | "retry-failed" | "clear-queue"): Promise<void> {
  m.confirmCancel = false;
  const r = await call({ type });
  m.notice = r.ok ? "" : r.error;
  if (type === "clear-queue" && r.ok) {
    m.queue = null;
  }
  await refresh();
}

async function exportReport(): Promise<void> {
  const r = await call({ type: "get-report" });
  if (!r.ok || !("csv" in r) || r.csv === undefined) {
    m.notice = r.ok ? "Could not build the report." : r.error;
    render();
    return;
  }
  const name = (m.queue?.rootName || "folder").replace(/[^\w.-]+/g, "_");
  const url = URL.createObjectURL(new Blob(["\ufeff", r.csv], { type: "text/csv" }));
  const a = h("a", { href: url, download: `Nyo-Drive-Assistant-report-${name}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function saveSettings(patch: Partial<Settings>): Promise<void> {
  m.settings = { ...m.settings, ...patch };
  const r = await call({ type: "save-settings", settings: m.settings });
  if (!r.ok) m.notice = r.error;
}

async function switchMode(mode: ConnectionMode): Promise<void> {
  await saveSettings({ mode });
  m.notice =
    mode === "api"
      ? SWITCHED_TO_API
      : "Switched to cookie mode (uses the Google account signed in to Chrome). Press Scan again.";
  m.view = "main";
  render();
}

async function runDiagnostics(): Promise<void> {
  const link = m.diag.link.trim() || m.link.trim();
  m.diag = { ...m.diag, link, running: true, result: null, report: "", copied: false };
  render();
  scroll.querySelector(".diag")?.scrollIntoView({ block: "start" });
  const r = await call({ type: "diagnose", link, realDownload: m.diag.realDownload });
  m.diag.running = false;
  if (r.ok && "diagnostics" in r) {
    m.diag.result = r.diagnostics;
    m.diag.report = r.report;
  } else {
    m.diag.report = r.ok ? "" : r.error;
  }
  render();
  scroll.querySelector(".diag")?.scrollIntoView({ block: "start" });
}

const SAVE_PAGE_NOTE =
  "Optional, for the developer: saves the Drive folder page cookie mode reads as a file in your Downloads folder. The file contains the names of the files and folders in this folder. Cookies, e-mail addresses and tokens are removed, and nothing is sent anywhere.";

async function saveListingPage(link: string): Promise<void> {
  m.diag.saving = true;
  m.diag.saved = "";
  render();
  const r = await call({ type: "save-listing-page", link });
  m.diag.saving = false;
  if (r.ok && "listingFile" in r) {
    const url = URL.createObjectURL(new Blob([r.listingFile.text], { type: "text/html" }));
    try {
      await chrome.downloads.download({ url, filename: r.listingFile.filename, conflictAction: "uniquify", saveAs: false });
      m.diag.saved = `Saved ${r.listingFile.filename} in your Downloads folder. It contains file and folder names; send it only if you want to.`;
    } catch (e) {
      m.diag.saved = `Could not save the page: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  } else m.diag.saved = `Could not save the page: ${r.ok ? "no answer" : r.error}`;
  render();
}

function savePageBlock(link: string): HTMLElement {
  const d = m.diag;
  return h(
    "div",
    { class: "save-page" },
    h("div", { class: "actions-row" }, h("button", { class: "btn small", disabled: d.saving || !link, onclick: () => void saveListingPage(link) }, d.saving ? "Saving…" : "Save listing page")),
    h("p", { class: "hint" }, SAVE_PAGE_NOTE),
    d.saved ? h("p", { class: d.saved.startsWith("Could not") ? "error" : "hint", role: "status" }, d.saved) : null,
  );
}

function openDiagnostics(link = m.link): void {
  m.view = "settings";
  m.advancedOpen = true; // diagnostics live under Advanced settings
  m.diag.link = link;
  void runDiagnostics();
}

/** The page panel asked for diagnostics of a folder (see PENDING_DIAGNOSE_KEY). */
async function takePendingDiagnose(): Promise<void> {
  const got = await chrome.storage.local.get(PENDING_DIAGNOSE_KEY);
  const link = got[PENDING_DIAGNOSE_KEY] as string | undefined;
  if (!link) return;
  await chrome.storage.local.remove(PENDING_DIAGNOSE_KEY);
  openDiagnostics(link);
}

/** Offered wherever cookie mode fails: find out why, or fall back to the API. */
function fallbackActions(mode: ConnectionMode, diagnose = true): HTMLElement {
  return h(
    "div",
    { class: "actions-row" },
    mode === "cookie" && diagnose ? h("button", { class: "btn small", onclick: () => openDiagnostics() }, "Run diagnostics") : null,
    mode === "cookie"
      ? h("button", { class: "btn small", onclick: () => void switchMode("api") }, "Use API mode instead")
      : h("button", { class: "btn small", onclick: () => void switchMode("cookie") }, "Use cookie mode instead"),
  );
}

const sizeText = (bytes: number, unknown: number) => (unknown > 0 ? (bytes > 0 ? `${formatBytes(bytes)} + ${plural(unknown, "unknown size")}` : "size unknown") : formatBytes(bytes));

// ---------------------------------------------------------------- views

function renderMain(): void {
  const nodes: Node[] = [];
  if (m.queue) {
    nodes.push(...progressView(m.queue));
  } else {
    // Until a key is active, the license card comes first, so nobody has to hunt for where to paste it.
    const prompt = license.prompt();
    if (prompt) nodes.push(prompt);
    nodes.push(...scanView());
  }
  if (m.notice) nodes.push(h("p", { class: "banner" }, m.notice));
  scroll.replaceChildren(...nodes);
}

function scanView(): Node[] {
  const out: Node[] = [];
  const scanning = m.scan.status === "scanning";
  if (!m.result && !scanning) {
    out.push(
      h(
        "section",
        { class: "intro" },
        h("h2", null, "Download a Drive folder"),
        h("p", null, "Paste a folder link and press Scan. Every file is saved as it is, with its folders. No zip files."),
        m.settings.mode === "api" ? h("p", { class: "hint mode-line" }, "API mode is on (Advanced settings).") : null,
      ),
    );
  }
  linkInput.value = m.link;
  out.push(
    h(
      "section",
      null,
      h(
        "div",
        { class: "field" },
        linkInput,
        h("button", { class: "btn primary", disabled: scanning, onclick: () => void startScan() }, scanning ? "Scanning" : "Scan"),
      ),
      m.linkError ? h("p", { class: "error", role: "alert" }, m.linkError) : null,
      !m.linkError && m.scan.status === "error" && m.scan.error ? h("p", { class: "error", role: "alert" }, m.scan.error) : null,
      !m.linkError && m.scan.status === "error" ? fallbackActions(m.scan.mode ?? m.settings.mode) : null,
      !m.linkError && m.scan.status === "error" && /without a file list/.test(m.scan.error ?? "") ? savePageBlock(m.link.trim()) : null,
    ),
  );

  if (scanning) {
    const p = m.scan.progress;
    out.push(
      h(
        "section",
        { class: "summary" },
        h("div", { class: "big num" }, plural(p?.files ?? 0, "file")),
        h("div", { class: "sub num" }, `${plural(p?.folders ?? 0, "folder")} · ${formatBytes(p?.bytes ?? 0)} found so far`),
        h("p", { class: "hint", style: "margin-top:8px" }, "Reading folders from Drive. Large folders take a minute or two."),
        h("div", { style: "margin-top:10px" }, h("button", { class: "btn small", onclick: () => void call({ type: "cancel-scan" }) }, "Stop scan")),
      ),
    );
    return out;
  }

  if (m.result && m.tree) out.push(...resultView(m.result, m.tree));
  return out;
}

function resultView(result: ScanResult, tree: TreeNode): Node[] {
  const s = summarize(result.files);
  const out: Node[] = [];

  const byCount = s.total.unknown > 0;
  const weight = (k: FileKind) => (byCount ? s.byKind[k].count : s.byKind[k].bytes);
  const whole = byCount ? s.total.count : s.total.bytes;
  const segs = KINDS.filter((k) => weight(k) > 0).map((k) =>
    h("span", { class: `k-${k}`, style: `flex:${Math.max(weight(k), whole * 0.01)}`, title: KIND_LABEL[k] }),
  );
  out.push(
    h(
      "section",
      { class: "summary" },
      h("div", { class: "sub", style: "margin-bottom:2px" }, result.root.name),
      h("div", { class: "big num" }, byCount && s.total.bytes === 0 ? plural(s.total.count, "file") : formatBytes(s.total.bytes)),
      h("div", { class: "sub num" }, `${byCount && s.total.bytes === 0 ? "" : `${plural(s.total.count, "file")} in `}${plural(result.folderCount, "folder")}`),
      byCount
        ? h("p", { class: "hint", style: "margin-top:6px" }, `Cookie mode cannot see sizes before downloading (${plural(s.total.unknown, "file")}). Each size shows up once its download starts.`)
        : null,
      h("div", { class: "stack", role: "img", "aria-label": byCount ? "Files by type" : "Size by file type" }, ...segs),
      h(
        "div",
        { class: "legend" },
        ...KINDS.filter((k) => s.byKind[k].count > 0).map((k) =>
          h("div", null, h("i", { class: `k-${k}` }), h("span", null, `${KIND_LABEL[k]} `, h("b", { class: "num" }, s.byKind[k].count.toLocaleString()), s.byKind[k].bytes > 0 || !byCount ? ` · ${formatBytes(s.byKind[k].bytes)}` : "")),
        ),
      ),
    ),
  );
  if (result.suspectTruncated?.length) {
    out.push(h("p", { class: "banner bad", role: "alert", "data-fallback": "truncated" }, truncationText(result.suspectTruncated)));
    out.push(fallbackActions("cookie", false));
  }

  const notes: Node[] = [];
  const noteList = (label: string, rows: { path: string; reason: string }[]) =>
    rows.length === 0
      ? null
      : h("details", null, h("summary", null, label), h("ul", null, ...rows.slice(0, 200).map((r) => h("li", null, `${r.path} - ${r.reason}`)), rows.length > 200 ? h("li", null, `and ${rows.length - 200} more`) : null));
  const a = noteList(`${result.blocked.length} blocked by owner (download is disabled)`, result.blocked);
  const b = noteList(`${result.skipped.length} not downloadable`, result.skipped);
  const c = noteList(`${result.duplicates.length} renamed because of duplicate names`, result.duplicates);
  for (const n of [a, b, c]) if (n) notes.push(n);
  if (notes.length) out.push(h("section", { class: "notes" }, ...notes));

  if (m.filters) {
    m.filters.update();
    out.push(m.filters.el);
  }

  out.push(h("section", { class: "tree", role: "tree", "aria-label": "Files and folders" }, ...treeRows(tree)));
  const nExcluded = m.sel?.excluded.size ?? 0;
  if (nExcluded > 0) out.push(h("p", { class: "hint" }, `${plural(nExcluded, "folder")} excluded. They stay out when you change the filters; tick one again to bring it back.`));
  return out;
}

function treeRows(root: TreeNode): Node[] {
  const rows: Node[] = [];
  const walk = (node: TreeNode, depth: number): void => {
    const limit = m.limits.get(node.key) ?? CHILD_PAGE;
    node.children.slice(0, limit).forEach((child) => {
      rows.push(treeRow(child, depth));
      if (child.isDir && m.expanded.has(child.key)) walk(child, depth + 1);
    });
    if (node.children.length > limit) {
      rows.push(
        h(
          "div",
          { class: "more", style: `padding-left:${8 + depth * 14}px` },
          h("button", { class: "btn small", onclick: () => { m.limits.set(node.key, limit + CHILD_PAGE); render(); } }, `Show ${Math.min(CHILD_PAGE, node.children.length - limit)} more of ${(node.children.length - limit).toLocaleString()}`),
        ),
      );
    }
  };
  walk(root, 0);
  return rows;
}

function treeRow(node: TreeNode, depth: number): HTMLElement {
  const sel = m.sel!;
  const stats = node.isDir ? sel.folderStats(node) : null;
  const state = stats ? stats.state : sel.selected.has(node.file!.id) ? "all" : "none";
  const excluded = node.isDir && sel.excluded.has(node.key);
  const box = h("input", {
    type: "checkbox",
    checked: state === "all",
    indeterminate: state === "some",
    "aria-label": `Select ${node.name}`,
    onchange: () => {
      const on = state !== "all";
      if (node.isDir) sel.toggleFolder(node, on);
      else sel.toggleFile(node.file!.id, on);
      selectionChanged();
    },
  });
  const expanded = m.expanded.has(node.key);
  const dim = !node.isDir && !sel.passes(node.file!.id);
  let size: string;
  if (stats) {
    const shown = stats.selected === stats.total ? stats.total.toLocaleString() : `${stats.selected.toLocaleString()}/${stats.total.toLocaleString()}`;
    const bytes = stats.selected === 0 ? "" : stats.unknown > 0 && stats.bytes === 0 ? " · ?" : ` · ${formatBytes(stats.bytes)}${stats.unknown > 0 ? "+" : ""}`;
    size = `${shown}${bytes}`;
  } else size = node.file!.mode === "export" ? "export" : node.file!.sizeUnknown ? "?" : formatBytes(node.size);
  return h(
    "div",
    { class: `row ${node.isDir ? "dir" : "file"}${dim ? " dim" : ""}${excluded ? " excluded" : ""}`, style: `padding-left:${8 + depth * 14}px`, role: "treeitem", "aria-expanded": node.isDir ? String(expanded) : null, "data-key": node.key },
    node.isDir
      ? h(
          "button",
          {
            class: "chev",
            "aria-expanded": String(expanded),
            "aria-label": `${expanded ? "Collapse" : "Expand"} ${node.name}`,
            onclick: () => {
              expanded ? m.expanded.delete(node.key) : m.expanded.add(node.key);
              render();
            },
          },
          new DOMParser().parseFromString(CHEVRON, "image/svg+xml").documentElement,
        )
      : h("span", { class: "spacer" }),
    box,
    h("span", { class: "name", title: node.name }, node.name),
    excluded ? h("span", { class: "tag" }, "Excluded") : null,
    h("span", { class: "size num" }, size),
    node.isDir && !excluded
      ? h("button", { class: "row-act", title: `Leave ${node.name} out of this download`, "aria-label": `Exclude folder ${node.name}`, onclick: () => { sel.excludeFolder(node); selectionChanged(); } }, "Exclude")
      : null,
  );
}

function progressView(q: QueueSnapshot): Node[] {
  const out: Node[] = [];
  const pct = q.percent;
  const finished = q.runState === "idle";
  const bad = q.counts.failed + q.counts.quota;

  if (q.pauseReason) {
    out.push(h("p", { class: "banner bad", role: "alert" }, q.pauseReason));
    if (q.source === "cookie" && /sign in/i.test(q.pauseReason)) out.push(fallbackActions("cookie"));
  }
  if (q.repeatedFailure && !q.pauseReason) {
    out.push(h("p", { class: "banner bad", role: "alert", "data-fallback": "repeated" }, repeatedFailureText(q.repeatedFailure)));
    out.push(fallbackActions("cookie"));
  }
  if (q.counts.quota > 0) {
    out.push(h("p", { class: "banner" }, `${plural(q.counts.quota, "file")} hit Google's download quota for now. Wait a while (often up to 24 hours), then press Retry failed.`));
  }

  out.push(
    h(
      "section",
      { class: "progress" },
      h("div", { class: "sub muted" }, finished ? `Finished: ${q.rootName}` : q.runState === "paused" ? `Paused: ${q.rootName}` : `Downloading: ${q.rootName}`),
      h("div", { class: "pct num" }, `${pct.toFixed(pct >= 100 || pct === 0 ? 0 : 1)}`, h("small", null, "%")),
      h("div", { class: `meter ${q.runState === "paused" ? "paused" : ""}`, role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(pct)), "aria-label": "Overall progress" }, h("i", { style: `width:${pct}%` })),
      h(
        "div",
        { class: "facts num" },
        q.unknownSizes > 0
          ? h("span", null, h("b", null, formatBytes(q.bytesDone)), ` downloaded · ${(q.counts.done).toLocaleString()} of ${(q.total - q.counts.skipped - q.counts.cancelled).toLocaleString()} files`)
          : h("span", null, h("b", null, formatBytes(q.bytesDone)), ` of ${formatBytes(q.bytesTotal)}`),
        !finished ? h("span", null, h("b", null, formatSpeed(q.speedBps))) : null,
        !finished ? h("span", null, "ETA ", h("b", null, formatEta(q.etaSeconds))) : null,
      ),
      q.unknownSizes > 0 && !finished ? h("p", { class: "hint", style: "margin-top:6px" }, `Size not known yet for ${plural(q.unknownSizes, "file")}; progress counts files until then.`) : null,
    ),
  );

  const count = (n: number, label: string, cls = "") => h("div", { class: cls }, h("span", { class: "n num" }, n.toLocaleString()), h("span", { class: "l" }, label));
  out.push(
    h(
      "section",
      { class: "counts" },
      count(q.counts.done, "Done"),
      count(q.counts.active, "Active"),
      count(q.counts.pending, "Waiting"),
      count(bad, "Failed", bad > 0 ? "bad" : ""),
      q.counts.skipped > 0 ? count(q.counts.skipped, "Skipped") : null,
      q.counts.cancelled > 0 ? count(q.counts.cancelled, "Cancelled") : null,
    ),
  );

  if (q.active.length > 0) {
    out.push(
      h(
        "section",
        null,
        h("h3", null, `Downloading now (${q.active.length})`),
        h(
          "div",
          { class: "files" },
          ...q.active.map((f) => {
            const p = percent(f.bytesReceived, f.size);
            return h(
              "div",
              { class: "dl" },
              h("div", { class: "p", title: f.path }, f.path),
              h("div", { class: "mini" }, h("i", { style: `width:${f.size ? p : 0}%` })),
              h("div", { class: "meta num" }, h("span", null, f.size ? `${formatBytes(f.bytesReceived)} of ${formatBytes(f.size)}` : formatBytes(f.bytesReceived)), h("span", null, f.attempts > 0 ? `retry ${f.attempts}` : f.size ? `${Math.round(p)}%` : "")),
              f.error ? h("div", { class: "why" }, f.error) : null,
            );
          }),
        ),
      ),
    );
  }

  if (q.failed.length > 0) {
    out.push(
      h(
        "section",
        null,
        h("h3", null, `Failed (${bad})`, h("button", { class: "btn small", onclick: () => void control("retry-failed") }, "Retry failed")),
        h("div", { class: "files" }, ...q.failed.slice(0, 100).map((f) => h("div", { class: "dl" }, h("div", { class: "p", title: f.path }, f.path), h("div", { class: "why" }, f.error ?? "Failed")))),
        q.failed.length > 100 ? h("p", { class: "hint" }, "Showing the first 100. The exported report lists all of them.") : null,
      ),
    );
  }
  return out;
}

function renderHistory(): void {
  const q = m.queue;
  scroll.replaceChildren(
    ...historyView(m.history, {
      currentBatchId: q?.batchId,
      queueBusy: !!q && q.runState !== "idle",
      confirmClear: m.confirmClearHistory,
      onResume: () => void historyAction({ type: "resume" }),
      onRetryFailed: (b) => void historyAction({ type: "history-retry-failed", id: b.id }),
      onRerun: (b) => void rerun(b),
      onOpenDownloads: (b) => void call({ type: "open-downloads", query: b.rootName }),
      onAskClear: () => { m.confirmClearHistory = true; render(); },
      onClear: () => { m.confirmClearHistory = false; void historyAction({ type: "clear-history" }); },
      onCancelClear: () => { m.confirmClearHistory = false; render(); },
    }),
    ...(m.notice ? [h("p", { class: "banner bad", role: "alert" }, m.notice)] : []),
  );
}

function renderSettings(): void {
  const s = m.settings;
  const row = (title: string, desc: string, control: Node) =>
    h("div", { class: "setting" }, h("div", null, h("div", { class: "t" }, title), h("div", { class: "d" }, desc)), control);

  const toggle = (value: boolean, label: string, onChange: (v: boolean) => void) =>
    h("label", { class: "switch" }, h("input", { type: "checkbox", role: "switch", checked: value, "aria-label": label, onchange: (e: Event) => onChange((e.target as HTMLInputElement).checked) }), h("span"));

  const parallel = h("input", { class: "input narrow num", type: "number", min: "1", max: "8", value: String(s.parallel), "aria-label": "Parallel downloads" }) as HTMLInputElement;
  parallel.addEventListener("change", () => {
    const v = Math.min(8, Math.max(1, Math.round(Number(parallel.value) || 3)));
    parallel.value = String(v);
    void saveSettings({ parallel: v });
  });
  const docs = h(
    "select",
    { "aria-label": "Google Docs handling", onchange: (e: Event) => void saveSettings({ docsMode: (e.target as HTMLSelectElement).value as Settings["docsMode"] }) },
    h("option", { value: "skip", selected: s.docsMode === "skip" }, "Skip them"),
    h("option", { value: "office", selected: s.docsMode === "office" }, "Export as .docx / .xlsx / .pptx"),
    h("option", { value: "pdf", selected: s.docsMode === "pdf" }, "Export as PDF"),
  );
  const top = h("input", { class: "input", type: "text", value: s.topFolderName, placeholder: "Same as the Drive folder", maxlength: "100", "aria-label": "Top download folder name" }) as HTMLInputElement;
  top.addEventListener("change", () => void saveSettings({ topFolderName: top.value.trim() }));

  const mode = h(
    "select",
    { "aria-label": "Connection", onchange: (e: Event) => void saveSettings({ mode: (e.target as HTMLSelectElement).value as ConnectionMode }).then(render) },
    h("option", { value: "cookie", selected: s.mode === "cookie" }, "Cookie mode (no setup)"),
    h("option", { value: "api", selected: s.mode === "api" }, "API mode (OAuth backup)"),
  );

  const advanced = h(
    "details",
    { class: "advanced", open: m.advancedOpen, ontoggle: (e: Event) => (m.advancedOpen = (e.target as HTMLDetailsElement).open) },
    h("summary", null, "Advanced settings"),
    h(
      "section",
      { class: "settings" },
      row(
        "Connection",
        s.mode === "cookie"
          ? "Uses the Google account you are signed in to in Chrome. If it stops working, run diagnostics below or switch to API mode."
          : 'Uses your own Google Cloud OAuth client. Needs the one-time setup in SETUP.md ("Optional backup mode").',
        mode,
      ),
      row("Parallel downloads", "How many files download at the same time (1 to 8).", parallel),
      row("Google Docs, Sheets and Slides", "They have no file to download. In API mode exports are limited to 10 MB each.", docs),
      row("Top download folder name", "Folder inside Chrome's download folder. Empty uses the Drive folder's name.", top),
    ),
    h("p", { class: "hint" }, "Connection, Google Docs and the folder name apply to the next scan. Parallel downloads apply right away."),
    diagnosticsSection(),
  );

  scroll.replaceChildren(
    license.settingsSection(),
    h(
      "section",
      { class: "settings" },
      h("h2", null, "Downloads"),
      row("Keep folder structure", "Off puts every file straight into one folder.", toggle(s.keepStructure, "Keep folder structure", (v) => void saveSettings({ keepStructure: v }))),
      row("Skip files already downloaded", "Files already on disk with the same name are not downloaded again.", toggle(s.skipDownloaded, "Skip already downloaded files", (v) => void saveSettings({ skipDownloaded: v }))),
      row("Notify when done", "A desktop notification with how many files were saved.", toggle(s.notify, "Notify when a download finishes", (v) => void saveSettings({ notify: v }))),
    ),
    advanced,
  );
}

function diagnosticsSection(): HTMLElement {
  const d = m.diag;
  const link = h("input", { class: "input", type: "url", value: d.link || m.link, placeholder: "Paste a Drive folder link", "aria-label": "Folder link to test" }) as HTMLInputElement;
  link.addEventListener("input", () => (d.link = link.value));
  const r = d.result;
  return h(
    "section",
    { class: "diag" },
    h("h2", null, "Diagnostics"),
    h("p", { class: "hint" }, "Checks each step cookie mode needs (permission, Google sign-in, folder listing, file download) and tells you which one fails. Nothing is sent anywhere."),
    link,
    h(
      "label",
      { class: "check" },
      h("input", { type: "checkbox", checked: d.realDownload, onchange: (e: Event) => (d.realDownload = (e.target as HTMLInputElement).checked) }),
      " Also try one real download (deleted again afterwards)",
    ),
    h("div", { class: "actions-row" }, h("button", { class: "btn small primary", disabled: d.running, onclick: () => void runDiagnostics() }, d.running ? "Checking…" : "Run diagnostics")),
    r
      ? h(
          "div",
          { class: "diag-result" },
          h("p", { class: r.ok ? "banner good" : "banner bad", role: "status" }, r.ok ? "Every check passed. Cookie mode should work for this folder." : `Failed at: ${r.steps.find((x) => x.id === r.failedStep)?.title ?? r.failedStep}. ${r.advice ?? ""}`),
          h(
            "ol",
            { class: "steps" },
            ...r.steps.map((st) => h("li", { class: `st-${st.status}` }, h("b", null, st.status.toUpperCase()), ` ${st.title}`, st.detail ? h("div", { class: "hint" }, st.detail) : null)),
          ),
        )
      : null,
    d.report
      ? h(
          "div",
          { class: "actions-row" },
          h(
            "button",
            {
              class: "btn small",
              onclick: async () => {
                await navigator.clipboard.writeText(d.report);
                d.copied = true;
                render();
              },
            },
            d.copied ? "Copied" : "Copy report",
          ),
          !r ? h("p", { class: "error" }, d.report) : null,
        )
      : null,
    savePageBlock((d.link || m.link).trim()),
  );
}

// ---------------------------------------------------------------- footer

function renderFooter(): void {
  footer.className = "bar";
  footer.replaceChildren();
  if (m.view === "settings" || m.view === "history") {
    footer.classList.add("hidden");
    return;
  }

  if (m.queue) {
    const q = m.queue;
    const bad = q.counts.failed + q.counts.quota;
    if (q.runState === "idle") {
      footer.append(
        h(
          "div",
          { class: "line" },
          h("button", { class: "btn", onclick: () => void exportReport() }, "Export report"),
          h("div", { class: "actions" }, bad > 0 ? h("button", { class: "btn", onclick: () => void control("retry-failed") }, "Retry failed") : null, h("button", { class: "btn primary", onclick: () => void control("clear-queue") }, "New folder")),
        ),
      );
      return;
    }
    if (m.confirmCancel) {
      footer.append(
        h(
          "div",
          { class: "confirm" },
          h("p", null, "Stop all downloads? Files that are already finished stay on your disk."),
          h("div", { class: "actions" }, h("button", { class: "btn danger", onclick: () => void control("cancel") }, "Cancel downloads"), h("button", { class: "btn", onclick: () => { m.confirmCancel = false; render(); } }, "Keep going")),
        ),
      );
      return;
    }
    footer.append(
      h(
        "div",
        { class: "line" },
        h("button", { class: "btn", onclick: () => void exportReport() }, "Export report"),
        h(
          "div",
          { class: "actions" },
          q.runState === "paused" ? h("button", { class: "btn primary", onclick: () => void control("resume") }, "Resume") : h("button", { class: "btn", onclick: () => void control("pause") }, "Pause"),
          h("button", { class: "btn danger", onclick: () => { m.confirmCancel = true; render(); } }, "Cancel"),
        ),
      ),
    );
    return;
  }

  if (!m.result || m.scan.status === "scanning") {
    footer.classList.add("hidden");
    return;
  }

  const sel = m.sel ? m.sel.stats() : { count: 0, bytes: 0, unknown: 0 };
  if (m.confirmStart) {
    footer.append(
      h(
        "div",
        { class: "confirm" },
        h(
          "p",
          null,
          sel.unknown > 0
            ? `Download ${sel.count.toLocaleString()} files? ${plural(sel.unknown, "file")} have no known size yet (cookie mode), so check that the drive Chrome saves to has enough free space${sel.bytes > 0 ? ` (at least ${formatBytes(sel.bytes)})` : ""}.`
            : `Download ${sel.count.toLocaleString()} files (${formatBytes(sel.bytes)})? Make sure the drive Chrome saves to has at least ${formatBytes(sel.bytes)} free.`,
        ),
        h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: () => void doStart() }, "Start download"), h("button", { class: "btn", onclick: () => { m.confirmStart = false; render(); } }, "Back")),
      ),
    );
    return;
  }
  footer.append(
    h(
      "div",
      { class: "line" },
      h(
        "div",
        { class: "sel num" },
        h("b", null, sel.count.toLocaleString()),
        sel.count === 1 ? " file · " : " files · ",
        h("b", null, sizeText(sel.bytes, sel.unknown)),
        h("div", { class: "hint" }, sel.count === 0 ? "Nothing selected" : sel.unknown > 0 ? "Check you have enough free disk space" : `Needs ${formatBytes(sel.bytes)} free disk space`),
      ),
      h("button", { class: "btn primary", disabled: sel.count === 0, onclick: () => { if (license.blocks()) license.focusPrompt(); else { m.confirmStart = true; render(); } } }, "Start"),
    ),
  );
}

// ---------------------------------------------------------------- loop

function render(): void {
  const top = scroll.scrollTop;
  renderHeader();
  if (m.view === "settings") renderSettings();
  else if (m.view === "history") renderHistory();
  else renderMain();
  renderFooter();
  scroll.scrollTop = top;
}

let lastKey = "";
async function refresh(): Promise<void> {
  void license.refresh();
  const r = (await call({ type: "get-state" })) as StateResponse | { ok: false; error: string };
  if (!r.ok) {
    m.notice = r.error;
    render();
    return;
  }
  m.scan = r.scan;
  m.queue = r.queue;
  m.settings = r.settings;

  if (r.pendingLink) {
    const taken = await call({ type: "take-pending-link" });
    if (taken.ok && "link" in taken && taken.link) {
      m.link = taken.link;
      m.view = "main";
      await startScan();
      return;
    }
  }
  if (r.scan.status === "done" && r.scan.scannedAt !== m.loadedScanAt && !m.queue) {
    await loadResult();
  }
  if (m.view === "history") {
    const before = JSON.stringify(m.history);
    await refreshHistory();
    if (JSON.stringify(m.history) !== before && !m.confirmClearHistory) render();
  }
  const key = JSON.stringify([r.scan, r.queue, r.settings, m.view]);
  if (key !== lastKey) {
    lastKey = key;
    if (m.view === "main") render();
    // The settings view keeps its own inputs, and the history view redraws from the history itself.
    else renderFooter();
  }
}

render();
void refresh();
void takePendingDiagnose();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[PENDING_DIAGNOSE_KEY]?.newValue) void takePendingDiagnose();
});
setInterval(() => void refresh(), 1000);
