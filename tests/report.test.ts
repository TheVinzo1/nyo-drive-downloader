import { describe, expect, it } from "vitest";
import { buildCsv } from "../src/lib/report";

describe("buildCsv", () => {
  it("writes a header and one row per file", () => {
    const csv = buildCsv([
      { path: "R/a.txt", size: 10, status: "done" },
      { path: "R/b.txt", size: 20, status: "failed", error: "Network error" },
    ]);
    expect(csv.split("\r\n")).toEqual(["path,size,status,error", "R/a.txt,10,done,", "R/b.txt,20,failed,Network error"]);
  });

  it("quotes commas, quotes and newlines", () => {
    const csv = buildCsv([{ path: 'R/a, "b".txt', size: 1, status: "failed", error: "line1\nline2" }]);
    expect(csv).toContain('"R/a, ""b"".txt",1,failed,"line1\nline2"');
  });

  it("defuses spreadsheet formulas in file names", () => {
    const csv = buildCsv([{ path: "=HYPERLINK(1)", size: 1, status: "done" }]);
    expect(csv.split("\r\n")[1]!.startsWith("'=HYPERLINK(1)")).toBe(true);
  });
});
