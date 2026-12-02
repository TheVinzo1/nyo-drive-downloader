import { describe, expect, it } from "vitest";
import { repeatedFailureText, truncationText } from "../src/lib/fallback";

describe("API-mode suggestions", () => {
  it("names the folder and the suspicious count, and says API mode needs setup", () => {
    const one = truncationText([{ id: "x", name: "Big", count: 100 }]);
    expect(one).toMatch(/exactly 100 items in "Big"/);
    expect(one).toMatch(/could be missing/);
    expect(one).toMatch(/API mode/);
    expect(one).toMatch(/setup/i);
    expect(truncationText([{ id: "x", name: "Big", count: 100 }, { id: "y", name: "B2", count: 200 }, { id: "z", name: "B3", count: 50 }])).toMatch(/and 2 more folders/);
  });

  it("says how many files failed the same way", () => {
    const text = repeatedFailureText({ message: "No access, or the owner turned off downloads for viewers", count: 4 });
    expect(text).toMatch(/^4 files failed the same way/);
    expect(text).toMatch(/No access/);
    expect(text).toMatch(/API mode/);
  });
});
