import { describe, expect, it } from "vitest";
import { addToShelf } from "./ShelfPage";

describe("drop shelf", () => {
  it("puts new files first, names them, and drops duplicates", () => {
    const one = addToShelf([], ["C:\\a\\report.pdf"], 1);
    expect(one).toEqual([{ path: "C:\\a\\report.pdf", name: "report.pdf", addedAt: 1 }]);
    const two = addToShelf(one, ["C:\\b\\pic.png", "c:\\A\\REPORT.pdf"], 2);
    expect(two.map((i) => i.name)).toEqual(["pic.png", "REPORT.pdf"]);
  });

  it("keeps at most 24", () => {
    const many = addToShelf([], Array.from({ length: 30 }, (_, i) => `C:\\f${i}.txt`), 1);
    expect(many).toHaveLength(24);
  });
});
