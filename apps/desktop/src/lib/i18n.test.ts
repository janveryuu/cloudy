import { describe, expect, it } from "vitest";
import { _dicts, resolveLang, translate } from "./i18n";

const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");

describe("i18n", () => {
  it("every Filipino string keeps the same placeholders as English", () => {
    for (const [key, value] of Object.entries(_dicts.en)) {
      expect(holes(_dicts.fil[key as keyof typeof _dicts.en]), key).toBe(holes(value));
    }
  });
  it("no empty strings", () => {
    for (const d of Object.values(_dicts)) for (const [k, v] of Object.entries(d)) expect(v.trim(), k).not.toBe("");
  });
  it("fills placeholders", () => {
    expect(translate("en", "level", { n: 7 })).toBe("Level 7");
    expect(translate("fil", "welcome.start", { name: "Nova" })).toBe("Simulan kasama si Nova");
  });
  it("picks the language", () => {
    expect(resolveLang("fil")).toBe("fil");
    expect(resolveLang("en")).toBe("en");
  });
});
