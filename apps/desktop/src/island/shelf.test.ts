import { describe, expect, it } from "vitest";
import { addToShelf, metaLine, unexpired } from "./ShelfPage";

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

  it("lets files expire after the chosen time", () => {
    const items = [
      { path: "a", name: "a", addedAt: 0 },
      { path: "b", name: "b", addedAt: 90_000_000 },
    ];
    expect(unexpired(items, "never", 100_000_000)).toHaveLength(2);
    expect(unexpired(items, "1d", 100_000_000).map((i) => i.path)).toEqual(["b"]);
  });

  it("labels kind and size", () => {
    expect(metaLine("photo.png", { exists: true, dir: false, size: 1_258_291 })).toBe("PNG · 1.2 MB");
    expect(metaLine("notes", { exists: true, dir: true, size: 0 })).toBe("Folder");
    expect(metaLine("x.txt", { exists: true, dir: false, size: 512 })).toBe("TXT · 512 B");
    expect(metaLine("x.txt", undefined)).toBe("TXT");
  });
});
