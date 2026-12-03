import { batchSummaryLine, statusLabel, type HistoryBatch } from "../lib/history";
import { h } from "./dom";

export interface HistoryActions {
  /** The batch the queue holds right now, so Resume and Retry use the live queue. */
  currentBatchId: string | undefined;
  queueBusy: boolean;
  confirmClear: boolean;
  onResume(): void;
  onRetryFailed(b: HistoryBatch): void;
  /** Left out where scanning a folder from the history makes no sense (the page panel). */
  onRerun?(b: HistoryBatch): void;
  onOpenDownloads(b: HistoryBatch): void;
  onAskClear(): void;
  onClear(): void;
  onCancelClear(): void;
}

export function formatWhen(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function batchCard(b: HistoryBatch, a: HistoryActions): HTMLElement {
  const live = b.id === a.currentBatchId;
  const bad = b.counts.failed + b.counts.quota;
  const canResume = live && (b.status === "interrupted" || b.status === "paused");
  const canRetry = bad > 0 && b.failedFiles > 0 && (b.status === "completed-with-errors" || b.status === "cancelled") && !a.queueBusy;
  const canRerun = !!a.onRerun && b.status !== "running" && !a.queueBusy;
  const errors = b.errors.slice(0, 2);

  return h(
    "article",
    { class: `batch s-${b.status}`, "data-batch": b.id },
    h("div", { class: "bhead" }, h("h3", { class: "bname", title: b.rootName }, b.rootName), h("span", { class: `status-pill s-${b.status}` }, statusLabel(b.status))),
    h("div", { class: "bwhen num" }, formatWhen(b.startedAt), b.source === "api" ? " · API mode" : ""),
    h("div", { class: "bsum num" }, batchSummaryLine(b)),
    ...errors.map((e) => h("div", { class: "why" }, e.count > 1 ? `${e.count.toLocaleString()} files: ${e.message}` : e.message)),
    b.pauseReason && (b.status === "interrupted" || b.status === "paused") ? h("div", { class: "why" }, b.pauseReason) : null,
    h(
      "div",
      { class: "actions-row" },
      canResume ? h("button", { class: "btn small primary", onclick: a.onResume }, "Resume") : null,
      canRetry ? h("button", { class: "btn small", onclick: () => a.onRetryFailed(b) }, `Retry ${bad.toLocaleString()} failed`) : null,
      canRerun ? h("button", { class: "btn small", onclick: () => a.onRerun?.(b) }, "Re-run") : null,
      h("button", { class: "btn small", onclick: () => a.onOpenDownloads(b) }, "Open in Chrome downloads"),
    ),
  );
}

/** The download history, newest first. */
export function historyView(list: HistoryBatch[], a: HistoryActions): Node[] {
  if (list.length === 0) {
    return [h("section", { class: "intro" }, h("h2", null, "No downloads yet"), h("p", null, "Every folder you download shows up here, with what was saved and what failed, so you can resume, retry or run it again."))];
  }
  const clear = a.confirmClear
    ? h(
        "div",
        { class: "confirm" },
        h("p", null, "Clear the history? The files on your disk stay. A download that is running keeps going."),
        h("div", { class: "actions" }, h("button", { class: "btn danger", onclick: a.onClear }, "Clear history"), h("button", { class: "btn", onclick: a.onCancelClear }, "Keep it")),
      )
    : h("div", { class: "actions-row" }, h("button", { class: "btn small", onclick: a.onAskClear }, "Clear history"));
  return [
    h("section", { class: "history", "aria-label": "Download history" }, ...list.map((b) => batchCard(b, a))),
    clear,
    h("p", { class: "hint" }, `Showing the last ${list.length.toLocaleString()} downloads. The history stays on this computer.`),
  ];
}
