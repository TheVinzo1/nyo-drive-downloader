import { describe, expect, it } from "vitest";
import {
  breakdownLine,
  derivePanelView,
  fileTypeNote,
  filterFiles,
  headline,
  kindCounts,
  listFooter,
  progressNote,
  selectionForTab,
  setIds,
  summarizeSelection,
  visibleRange,
  visibleTabs,
  type PanelInput,
} from "../src/content/panel-model";
import type { QueueSnapshot, ScanFile } from "../src/lib/types";

const file = (id: string, name: string, kind: ScanFile["kind"], size = 100): ScanFile => ({
  id,
  name,
  path: `Root/${name}`,
  treePath: [name],
  size,
  mimeType: "application/octet-stream",
  kind,
  mode: "media",
});

const FILES = [
  file("1", "a.mp4", "video", 1000),
  file("2", "b.mp4", "video", 2000),
  file("3", "c.jpg", "image", 10),
  file("4", "d.mp3", "audio", 20),
  file("5", "Notes.pdf", "doc", 5),
];

const snapshot = (over: Partial<QueueSnapshot> = {}): QueueSnapshot => ({
  runState: "running",
  source: "api",
  engine: "chrome",
  percent: 40,
  unknownSizes: 0,
  rootName: "Trip",
  counts: { pending: 3, active: 2, done: 4, failed: 0, quota: 0, skipped: 1, cancelled: 0 },
  total: 10,
  bytesTotal: 1000,
  bytesDone: 400,
  speedBps: 100,
  etaSeconds: 6,
  active: [],
  failed: [],
  ...over,
});

const base: PanelInput = {
  scan: { status: "idle" },
  queue: null,
  result: null,
  pageFolderId: "FOLDER1234567",
  selection: { count: 0, bytes: 0 },
};

describe("filtering and counting", () => {
  it("counts files per kind", () => {
    expect(kindCounts(FILES)).toEqual({ video: 2, image: 1, audio: 1, doc: 1, other: 0 });
  });

  it("shows All plus only the kinds that exist", () => {
    expect(visibleTabs(FILES).map((t) => `${t.label} (${t.count})`)).toEqual(["All (5)", "Videos (2)", "Images (1)", "Audio (1)", "Docs (1)"]);
    expect(visibleTabs([file("1", "a.mp4", "video")]).map((t) => t.id)).toEqual(["all", "video"]);
  });

  it("filters by tab", () => {
    expect(filterFiles(FILES, "all", "").length).toBe(5);
    expect(filterFiles(FILES, "video", "").map((f) => f.id)).toEqual(["1", "2"]);
  });

  it("filters by name text, ignoring case, inside the tab", () => {
    expect(filterFiles(FILES, "all", "NOTES").map((f) => f.id)).toEqual(["5"]);
    expect(filterFiles(FILES, "video", "b.").map((f) => f.id)).toEqual(["2"]);
    expect(filterFiles(FILES, "image", "mp4")).toEqual([]);
  });

  it("describes the breakdown with singular and plural words and skips empty kinds", () => {
    expect(breakdownLine(kindCounts(FILES))).toBe("2 videos, 1 image, 1 audio, 1 doc");
    expect(breakdownLine({ video: 0, image: 0, audio: 0, doc: 0, other: 3 })).toBe("3 other files");
    expect(breakdownLine({ video: 0, image: 0, audio: 0, doc: 0, other: 0 })).toBe("No files");
  });

  it("words the headline for the active tab", () => {
    expect(headline("all", 74)).toBe("74 files found");
    expect(headline("video", 74)).toBe("74 videos found");
    expect(headline("image", 1)).toBe("1 image found");
    expect(headline("all", 1)).toBe("1 file found");
    expect(headline("all", 12345)).toBe("12,345 files found");
  });

  it("names the download type from the files", () => {
    expect(fileTypeNote([file("1", "a.mp4", "video"), file("2", "b.MP4", "video")])).toBe("Individual MP4s");
    expect(fileTypeNote([file("1", "a.mp4", "video"), file("2", "b.mov", "video")])).toBe("Individual videos");
    expect(fileTypeNote([file("1", "a.mp4", "video"), file("2", "b.jpg", "image")])).toBe("Individual files, no zip");
    expect(fileTypeNote([])).toBe("Individual files, no zip");
  });
});

describe("selection", () => {
  it("selects every file of a tab", () => {
    expect([...selectionForTab(FILES, "video")].sort()).toEqual(["1", "2"]);
    expect(selectionForTab(FILES, "all").size).toBe(5);
  });

  it("adds and removes ids without changing the original set", () => {
    const start = new Set(["1"]);
    const added = setIds(start, ["2", "3"], true);
    expect([...added].sort()).toEqual(["1", "2", "3"]);
    expect([...start]).toEqual(["1"]);
    expect([...setIds(added, ["1", "9"], false)].sort()).toEqual(["2", "3"]);
  });

  it("sums count and bytes of the selected files only", () => {
    expect(summarizeSelection(FILES, new Set(["1", "3", "nope"]))).toEqual({ count: 2, bytes: 1010, unknown: 0 });
    expect(summarizeSelection(FILES, new Set())).toEqual({ count: 0, bytes: 0, unknown: 0 });
  });
});

describe("panel status", () => {
  it("starts ready, with Scan folder available", () => {
    const v = derivePanelView(base);
    expect(v.status).toBe("ready");
    expect(v.label).toBe("READY");
    expect(v.canScan).toBe(true);
    expect(v.canDownload).toBe(false);
  });

  it("is not scannable away from a folder page", () => {
    expect(derivePanelView({ ...base, pageFolderId: null }).canScan).toBe(false);
  });

  it("shows scanning with the live count and blocks a second scan", () => {
    const v = derivePanelView({ ...base, scan: { status: "scanning", progress: { folders: 3, files: 40, bytes: 5 } } });
    expect(v.status).toBe("scanning");
    expect(v.label).toBe("SCANNING");
    expect(v.canScan).toBe(false);
    expect(v.canDownload).toBe(false);
    expect(v.detail).toBe("40 files in 3 folders so far");
  });

  it("is scanned when the result belongs to the folder on screen", () => {
    const v = derivePanelView({
      ...base,
      scan: { status: "done", rootName: "Trip", scannedAt: 1 },
      result: { rootId: "FOLDER1234567", rootName: "Trip" },
      selection: { count: 4, bytes: 99 },
    });
    expect(v.status).toBe("scanned");
    expect(v.label).toBe("SCANNED");
    expect(v.canDownload).toBe(true);
    expect(v.total).toBe(4);
    expect(v.done).toBe(0);
  });

  it("cannot download an empty selection", () => {
    const v = derivePanelView({ ...base, scan: { status: "done" }, result: { rootId: "FOLDER1234567", rootName: "Trip" } });
    expect(v.status).toBe("scanned");
    expect(v.canDownload).toBe(false);
  });

  it("ignores a scan of a different folder", () => {
    const v = derivePanelView({ ...base, scan: { status: "done" }, result: { rootId: "OTHERFOLDER123", rootName: "Other" }, selection: { count: 2, bytes: 1 } });
    expect(v.status).toBe("ready");
    expect(v.canDownload).toBe(false);
  });

  it("shows scan errors and allows trying again", () => {
    const v = derivePanelView({ ...base, scan: { status: "error", error: "Sign-in needed" } });
    expect(v.status).toBe("error");
    expect(v.detail).toBe("Sign-in needed");
    expect(v.canScan).toBe(true);
  });

  it("shows downloads with x / N files, speed and ETA, counting skipped files as done", () => {
    const v = derivePanelView({ ...base, queue: snapshot() });
    expect(v.status).toBe("downloading");
    expect(v.label).toBe("DOWNLOADING");
    expect(v.done).toBe(5);
    expect(v.total).toBe(10);
    expect(v.percent).toBe(40);
    expect(v.canPause).toBe(true);
    expect(v.canResume).toBe(false);
    expect(v.canCancel).toBe(true);
    expect(v.canDownload).toBe(false);
    expect(v.canScan).toBe(false);
    expect(v.speedText).toBe("100 B/s");
    expect(v.etaText).toBe("6s");
  });

  it("falls back to file counts for the bar when sizes are unknown", () => {
    const v = derivePanelView({ ...base, queue: snapshot({ bytesTotal: 0, bytesDone: 0, percent: undefined as unknown as number }) });
    expect(v.percent).toBe(50);
  });

  it("keeps showing a running download whatever folder is on screen", () => {
    const v = derivePanelView({ ...base, pageFolderId: null, queue: snapshot() });
    expect(v.status).toBe("downloading");
    expect(v.title).toBe("Trip");
  });

  it("shows paused with Resume and the pause reason", () => {
    const v = derivePanelView({ ...base, queue: snapshot({ runState: "paused", pauseReason: "Disk is full" }) });
    expect(v.status).toBe("paused");
    expect(v.label).toBe("PAUSED");
    expect(v.canResume).toBe(true);
    expect(v.canPause).toBe(false);
    expect(v.canCancel).toBe(true);
    expect(v.detail).toBe("Disk is full");
  });

  it("shows finished only for the folder on screen", () => {
    const finished = snapshot({
      runState: "idle",
      counts: { pending: 0, active: 0, done: 9, failed: 1, quota: 0, skipped: 0, cancelled: 0 },
      etaSeconds: null,
      speedBps: 0,
    });
    const own = derivePanelView({ ...base, queue: finished, scan: { status: "done" }, result: { rootId: "FOLDER1234567", rootName: "Trip" }, selection: { count: 10, bytes: 1 } });
    expect(own.status).toBe("finished");
    expect(own.label).toBe("FINISHED");
    expect(own.done).toBe(9);
    expect(own.failed).toBe(1);
    expect(own.canRetry).toBe(true);
    const other = derivePanelView({ ...base, queue: finished });
    expect(other.status).toBe("ready");
  });

  it("allows a new download once the previous one has finished", () => {
    const finished = snapshot({ runState: "idle", counts: { pending: 0, active: 0, done: 10, failed: 0, quota: 0, skipped: 0, cancelled: 0 }, etaSeconds: null });
    const v = derivePanelView({ ...base, queue: finished, scan: { status: "done" }, result: { rootId: "FOLDER1234567", rootName: "Trip" }, selection: { count: 10, bytes: 1 } });
    expect(v.canDownload).toBe(true);
  });

  it("shows stopped after a cancel", () => {
    const cancelled = snapshot({ runState: "idle", counts: { pending: 0, active: 0, done: 2, failed: 0, quota: 0, skipped: 0, cancelled: 8 }, etaSeconds: null });
    const v = derivePanelView({ ...base, queue: cancelled, scan: { status: "done" }, result: { rootId: "FOLDER1234567", rootName: "Trip" }, selection: { count: 10, bytes: 1 } });
    expect(v.status).toBe("stopped");
    expect(v.label).toBe("STOPPED");
    expect(v.canDownload).toBe(true);
  });

  it("flags quota-blocked files", () => {
    const v = derivePanelView({ ...base, queue: snapshot({ counts: { pending: 0, active: 1, done: 1, failed: 0, quota: 2, skipped: 0, cancelled: 0 }, total: 4 }) });
    expect(v.quota).toBe(2);
  });
});

describe("progress text", () => {
  it("says what is left to disk space before the download", () => {
    expect(progressNote({ status: "scanned", bytesDone: 0, bytesTotal: 2048 })).toBe("Needs 2.0 KB free");
  });

  it("shows bytes done of total while downloading", () => {
    expect(progressNote({ status: "downloading", bytesDone: 1024, bytesTotal: 4096 })).toBe("1.0 KB of 4.0 KB");
  });
});

describe("file list", () => {
  it("counts items with 0 zip files, for the selection and for a run", () => {
    expect(listFooter({ mode: "select", selected: 25, total: 74 })).toBe("25 of 74 selected, 0 zip files");
    expect(listFooter({ mode: "run", done: 25, total: 74 })).toBe("25 of 74 items, 0 zip files");
  });

  it("windows a long list to the rows on screen plus a margin", () => {
    expect(visibleRange({ scrollTop: 0, viewport: 100, rowHeight: 20, total: 1000, overscan: 2 })).toEqual({ start: 0, end: 7 });
    expect(visibleRange({ scrollTop: 400, viewport: 100, rowHeight: 20, total: 1000, overscan: 2 })).toEqual({ start: 18, end: 27 });
  });

  it("never goes past the ends", () => {
    expect(visibleRange({ scrollTop: 99999, viewport: 100, rowHeight: 20, total: 50, overscan: 5 })).toEqual({ start: 45, end: 50 });
    expect(visibleRange({ scrollTop: 0, viewport: 100, rowHeight: 20, total: 0, overscan: 5 })).toEqual({ start: 0, end: 0 });
    expect(visibleRange({ scrollTop: 0, viewport: 100, rowHeight: 20, total: 3, overscan: 5 })).toEqual({ start: 0, end: 3 });
  });
});

describe("cookie mode in the floating panel", () => {
  const unknown = (id: string, name: string, kind: ScanFile["kind"]): ScanFile => ({ ...file(id, name, kind, 0), sizeUnknown: true });
  const COOKIE_FILES = [unknown("1", "a.mp4", "video"), unknown("2", "b.jpg", "image"), file("3", "c.pdf", "doc", 500)];
  const scanned: PanelInput = { ...base, scan: { status: "done", rootName: "Trip", scannedAt: 1 }, result: { rootId: "FOLDER1234567", rootName: "Trip" } };

  it("counts unknown sizes in the selection and says so instead of 0 B", () => {
    expect(summarizeSelection(COOKIE_FILES, new Set(["1", "3"]))).toEqual({ count: 2, bytes: 500, unknown: 1 });
    expect(progressNote({ status: "scanned", bytesDone: 0, bytesTotal: 0, unknownSizes: 2 })).toBe("Size unknown until download");
    expect(progressNote({ status: "scanned", bytesDone: 0, bytesTotal: 500, unknownSizes: 1 })).toBe("Needs at least 500 B free");
    expect(progressNote({ status: "downloading", bytesDone: 2048, bytesTotal: 2048, unknownSizes: 1 })).toBe("2.0 KB downloaded");
  });

  it("uses the queue's percent, which counts files while sizes are unknown", () => {
    const v = derivePanelView({ ...base, queue: snapshot({ source: "cookie", unknownSizes: 3, percent: 50, bytesTotal: 1000, bytesDone: 990 }) });
    expect(v.percent).toBe(50);
    expect(v.unknownSizes).toBe(3);
  });

  it("offers diagnostics and API mode when a cookie-mode scan fails, not in API mode", () => {
    const cookie = derivePanelView({ ...base, scan: { status: "error", error: "Google asked to sign in.", mode: "cookie" } });
    expect(cookie.fallback).toMatchObject({ kind: "scan-error", diagnose: true });
    // The status line truncates; the fallback line has room for the whole reason.
    expect(cookie.fallback?.text).toBe("Cookie mode could not read this folder: Google asked to sign in.");
    expect(derivePanelView({ ...base, scan: { status: "error", error: "bad client id", mode: "api" } }).fallback).toBeNull();
  });

  it("offers the same when cookie-mode downloads pause for sign-in", () => {
    const v = derivePanelView({ ...base, queue: snapshot({ source: "cookie", runState: "paused", pauseReason: "Google asked to sign in. Sign in, then press Resume." }) });
    expect(v.fallback).toMatchObject({ kind: "sign-in", diagnose: true });
  });

  it("shows the repeated-failure suggestion from the queue", () => {
    const v = derivePanelView({
      ...scanned,
      queue: snapshot({ source: "cookie", runState: "idle", repeatedFailure: { message: "Drive sent a web page instead of the file", count: 3 } }),
    });
    expect(v.status).toBe("finished");
    expect(v.fallback).toMatchObject({ kind: "repeated", diagnose: true });
    expect(v.fallback!.text).toMatch(/3 files failed the same way/);
  });

  it("warns when a scanned folder may have been cut off", () => {
    const v = derivePanelView({
      ...scanned,
      result: { ...scanned.result!, suspectTruncated: [{ id: "x", name: "Big", count: 100 }] },
      selection: { count: 3, bytes: 500, unknown: 2 },
    });
    expect(v.status).toBe("scanned");
    expect(v.fallback).toMatchObject({ kind: "truncated", diagnose: false });
    expect(v.fallback!.text).toMatch(/exactly 100 items in "Big"/);
    expect(v.unknownSizes).toBe(2);
  });
});

describe("FDM interception and export in the floating panel", () => {
  it("shows FDM interception advice instead of API mode suggestion when FDM cancels downloads", () => {
    const v = derivePanelView({
      ...base,
      queue: snapshot({
        source: "cookie",
        runState: "paused",
        fdmInterceptedCount: 2,
        pauseReason: "Downloads were cancelled in Chrome right after starting — FDM may be intercepting them.",
      }),
    });
    expect(v.status).toBe("paused");
    expect(v.fallback).toMatchObject({ kind: "fdm-intercept", diagnose: false });
    expect(v.fallback!.text).toMatch(/FDM/);
  });

  it("shows folder count detail when an FDM export finishes", () => {
    const v = derivePanelView({
      ...base,
      scan: { status: "done", rootName: "Trip", scannedAt: 1 },
      result: { rootId: "FOLDER1234567", rootName: "Trip" },
      selection: { count: 2, bytes: 100 },
      queue: snapshot({
        engine: "fdm-export",
        runState: "idle",
        rootName: "Trip",
        counts: { pending: 0, active: 0, done: 2, failed: 0, quota: 0, skipped: 0, cancelled: 0 },
        total: 2,
        percent: 100,
        fdmExport: {
          readmePath: "Trip/_fdm_folders.txt",
          folders: [
            { folder: "Trip", listPath: "Trip/_fdm_urls.txt", fileCount: 1, urls: ["u1"], names: ["a"] },
            { folder: "Trip/Sub", listPath: "Trip/Sub/_fdm_urls.txt", fileCount: 1, urls: ["u2"], names: ["b"] },
          ],
        },
      }),
    });
    expect(v.status).toBe("finished");
    expect(v.detail).toBe("2 folders exported for FDM");
  });
});
