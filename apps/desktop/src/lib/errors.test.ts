import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
const { friendly } = await import("./errors");

describe("friendly", () => {
  it("keeps human messages", () => {
    expect(friendly("Not enough coins yet.")).toBe("Not enough coins yet.");
  });
  it("hides technical ones", () => {
    expect(friendly("database is locked: SqliteFailure(Error { code: DatabaseBusy })")).toBe("Something went wrong. Please try again.");
    expect(friendly(new Error("x"), "Nope")).toBe("x");
    expect(friendly({})).toBe("Something went wrong. Please try again.");
  });
});
