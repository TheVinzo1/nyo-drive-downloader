import { describe, expect, it } from "vitest";
import { buildFdmFolderExports, isLikelyExternalInterception, textToDataUrl } from "../src/lib/fdm";
import type { QueueItem } from "../src/lib/types";

function item(id: string, path: string, extra: Partial<QueueItem> = {}): QueueItem {
  return {
    id,
    name: path.split("/").pop()!,
    path,
    size: 1024,
    mimeType: "application/octet-stream",
    kind: "other",
    mode: "media",
    status: "pending",
    attempts: 0,
    bytesReceived: 0,
    ...extra,
  };
}

describe("buildFdmFolderExports", () => {
  it("groups files by exact subfolder and excludes skipped/cancelled items", () => {
    const items: QueueItem[] = [
      item("f1", "Trip Photos/a.txt"),
      item("f2", "Trip Photos/b.jpg"),
      item("f3", "Trip Photos/Sub/d.txt"),
      item("f4", "Trip Photos/Sub/Nested/e.bin"),
      item("f5", "Trip Photos/Sub/already.txt", { status: "skipped", note: "Already downloaded" }),
      item("doc1", "Trip Photos/Meeting.docx", {
        mode: "export",
        mimeType: "application/vnd.google-apps.document",
        exportMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    ];

    const out = buildFdmFolderExports(items, { source: "cookie", authUser: "1", rootName: "Trip Photos" });

    expect(out.summary.readmePath).toBe("Trip Photos/_fdm_folders.txt");
    expect(out.summary.warning).toMatch(/cookie|virus-scan|100 MB/i);
    expect(out.summary.folders.map((f) => f.folder)).toEqual([
      "Trip Photos",
      "Trip Photos/Sub",
      "Trip Photos/Sub/Nested",
    ]);

    expect(out.summary.folders[0]).toMatchObject({
      folder: "Trip Photos",
      listPath: "Trip Photos/_fdm_urls.txt",
      fileCount: 3,
      names: ["a.txt", "b.jpg", "Meeting.docx"],
    });
    expect(out.summary.folders[0]!.urls[0]).toBe(
      "https://drive.usercontent.google.com/download?id=f1&export=download&confirm=t&authuser=1",
    );
    expect(out.summary.folders[0]!.urls[2]).toBe(
      "https://docs.google.com/document/d/doc1/export?format=docx&authuser=1",
    );

    expect(out.summary.folders[1]!.urls).toEqual([
      "https://drive.usercontent.google.com/download?id=f3&export=download&confirm=t&authuser=1",
    ]);

    // Written per-folder URL files contain only raw URLs (one per line, no comments) so FDM imports cleanly
    const subFile = out.filesToWrite.find((f) => f.filename === "Trip Photos/Sub/Nested/_fdm_urls.txt");
    expect(subFile?.content).toBe(
      "https://drive.usercontent.google.com/download?id=f4&export=download&confirm=t&authuser=1\n",
    );

    const readme = out.filesToWrite.find((f) => f.filename === "Trip Photos/_fdm_folders.txt");
    expect(readme?.content).toContain("Trip Photos/Sub/Nested/_fdm_urls.txt");
    expect(readme?.content).toContain("Paste links from clipboard");
  });

  it("warns clearly when exported from API mode because OAuth headers cannot go into URL lists", () => {
    const items = [item("f1", "Root/a.bin")];
    const out = buildFdmFolderExports(items, { source: "api", rootName: "Root" });

    expect(out.summary.warning).toMatch(/API mode/i);
    expect(out.summary.warning).toMatch(/Authorization|Cookie mode/i);
    expect(out.readmeText).toContain("API mode");
  });

  it("prefers confirmed virus-scan downloadUrl when already resolved", () => {
    const confirmed = "https://drive.usercontent.google.com/download?id=big1&confirm=t&uuid=abc";
    const items = [item("big1", "Root/big.bin", { downloadUrl: confirmed })];
    const out = buildFdmFolderExports(items, { source: "cookie", rootName: "Root" });

    expect(out.summary.folders[0]!.urls).toEqual([confirmed]);
  });

  it("handles top-level files when keepStructure is off (no slash in path)", () => {
    const items = [item("f1", "a.bin")];
    const out = buildFdmFolderExports(items, { source: "cookie", rootName: "My Folder" });

    expect(out.summary.folders[0]!.folder).toBe("My Folder");
    expect(out.summary.folders[0]!.listPath).toBe("My Folder/_fdm_urls.txt");
    expect(out.summary.readmePath).toBe("My Folder/_fdm_folders.txt");
  });
});

describe("isLikelyExternalInterception", () => {
  it("flags fast 0-byte cancellations or repeated cancellations in a batch", () => {
    expect(isLikelyExternalInterception({ elapsedMs: 120, bytesReceived: 0, externalCancelCount: 1 })).toBe(true);
    expect(isLikelyExternalInterception({ elapsedMs: 60_000, bytesReceived: 50_000, externalCancelCount: 1 })).toBe(false);
    expect(isLikelyExternalInterception({ elapsedMs: 60_000, bytesReceived: 50_000, externalCancelCount: 2 })).toBe(true);
  });
});

describe("textToDataUrl", () => {
  it("encodes text as a UTF-8 data URL", () => {
    const url = textToDataUrl("https://example.com/a?x=1&y=2\n");
    expect(url.startsWith("data:text/plain;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(url.slice("data:text/plain;charset=utf-8,".length))).toBe("https://example.com/a?x=1&y=2\n");
  });
});
