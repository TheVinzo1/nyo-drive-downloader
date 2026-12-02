import { describe, expect, it } from "vitest";
import { buildDownloadRequest } from "../src/lib/download-request";
import type { QueueItem } from "../src/lib/types";

const base: QueueItem = {
  id: "abc123",
  name: "b.mp4",
  path: "Root/Sub/b.mp4",
  size: 10,
  mimeType: "video/mp4",
  kind: "video",
  mode: "media",
  status: "pending",
  attempts: 0,
  bytesReceived: 0,
};

describe("buildDownloadRequest", () => {
  it("uses alt=media with supportsAllDrives and a bearer header", () => {
    const r = buildDownloadRequest(base, "TOKEN");
    expect(r.url).toBe("https://www.googleapis.com/drive/v3/files/abc123?alt=media&supportsAllDrives=true");
    expect(r.headers).toEqual([{ name: "Authorization", value: "Bearer TOKEN" }]);
    expect(r.filename).toBe("Root/Sub/b.mp4");
    expect(r.conflictAction).toBe("uniquify");
    expect(r.saveAs).toBe(false);
  });

  it("adds the resource key header for older link-shared files", () => {
    const r = buildDownloadRequest({ ...base, resourceKey: "RK" }, "T");
    expect(r.headers).toContainEqual({ name: "X-Goog-Drive-Resource-Keys", value: "abc123/RK" });
  });

  it("uses the export endpoint for Google Docs", () => {
    const r = buildDownloadRequest({ ...base, mode: "export", exportMime: "application/pdf" }, "T");
    expect(r.url).toBe("https://www.googleapis.com/drive/v3/files/abc123/export?mimeType=application%2Fpdf");
  });
});
