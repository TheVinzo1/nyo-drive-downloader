import { describe, expect, it } from "vitest";
import { markAlreadyDownloaded } from "../src/lib/already-downloaded";
import type { QueueItem } from "../src/lib/types";

const item = (id: string, path: string, size: number): QueueItem => ({
  id,
  name: path.split("/").pop()!,
  path,
  size,
  mimeType: "x/y",
  kind: "other",
  mode: "media",
  status: "pending",
  attempts: 0,
  bytesReceived: 0,
});

describe("markAlreadyDownloaded", () => {
  it("skips files whose name and size match a finished Chrome download (Windows paths too)", () => {
    const items = [item("1", "Root/Sub/a.mp4", 100), item("2", "Root/b.mp4", 200)];
    const n = markAlreadyDownloaded(items, {
      doneIds: {},
      downloads: [{ filename: "D:\\Downloads\\Root\\Sub\\a.mp4", state: "complete", exists: true, fileSize: 100 }],
    });
    expect(n).toBe(1);
    expect(items[0]).toMatchObject({ status: "skipped", note: "Already downloaded" });
    expect(items[1]!.status).toBe("pending");
  });

  it("does not skip when the size differs, the file is gone, or the download did not finish", () => {
    const items = [item("1", "R/a.bin", 100), item("2", "R/b.bin", 100), item("3", "R/c.bin", 100)];
    markAlreadyDownloaded(items, {
      doneIds: {},
      downloads: [
        { filename: "/dl/R/a.bin", state: "complete", exists: true, fileSize: 99 },
        { filename: "/dl/R/b.bin", state: "complete", exists: false, fileSize: 100 },
        { filename: "/dl/R/c.bin", state: "interrupted", exists: true, fileSize: 100 },
      ],
    });
    expect(items.map((i) => i.status)).toEqual(["pending", "pending", "pending"]);
  });

  it("does not match a different folder that ends the same way", () => {
    const items = [item("1", "R/a.bin", 5)];
    markAlreadyDownloaded(items, { doneIds: {}, downloads: [{ filename: "/dl/XR/a.bin", state: "complete", exists: true, fileSize: 5 }] });
    expect(items[0]!.status).toBe("pending");
  });

  it("trusts the remembered finished IDs unless Chrome says the file was deleted", () => {
    const items = [item("1", "R/a.bin", 5), item("2", "R/b.bin", 5), item("3", "R/c.bin", 5)];
    markAlreadyDownloaded(items, {
      doneIds: { "1": 5, "2": 5, "3": 6 },
      downloads: [{ filename: "/dl/R/b.bin", state: "complete", exists: false, fileSize: 5 }],
    });
    expect(items.map((i) => i.status)).toEqual(["skipped", "pending", "pending"]);
  });

  it("matches Google Docs exports (unknown size) by name alone", () => {
    const items = [item("1", "R/Notes.docx", 0)];
    markAlreadyDownloaded(items, { doneIds: {}, downloads: [{ filename: "/dl/R/Notes.docx", state: "complete", exists: true, fileSize: 4321 }] });
    expect(items[0]!.status).toBe("skipped");
  });
});
