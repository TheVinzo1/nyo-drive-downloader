import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));

describe("version", () => {
  it("is the same in manifest.json and package.json (a release needs both bumped together)", () => {
    expect(read("manifest.json").version).toBe(read("package.json").version);
  });

  it("is a version Chrome accepts", () => {
    expect(read("manifest.json").version).toMatch(/^\d{1,5}(\.\d{1,5}){0,3}$/);
  });
});
