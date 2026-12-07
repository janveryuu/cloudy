import { describe, expect, it } from "vitest";
import { _dicts, isRtl, LANG_IDS, LANGS, resolveLang, translate, type Lang } from "./i18n";

const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");

describe("i18n", () => {
  it("has all 14 languages, each named in the picker", () => {
    expect(LANG_IDS).toHaveLength(14);
    for (const id of LANG_IDS) expect(LANGS.some((l) => l.id === id && l.label.trim().length > 0), id).toBe(true);
  });
  it("every language has every key, with the same placeholders as English", () => {
    const keys = Object.keys(_dicts.en);
    for (const lang of LANG_IDS) {
      const d = _dicts[lang];
      expect(Object.keys(d).sort(), lang).toEqual([...keys].sort());
      for (const k of keys) expect(holes(d[k as keyof typeof d]), `${lang} ${k}`).toBe(holes(_dicts.en[k as keyof typeof _dicts.en]));
    }
  });
  it("no empty strings", () => {
    for (const d of Object.values(_dicts)) for (const [k, v] of Object.entries(d)) expect(v.trim(), k).not.toBe("");
  });
  it("fills placeholders", () => {
    expect(translate("en", "level", { n: 7 })).toBe("Level 7");
    expect(translate("fil", "welcome.start", { name: "Nova" })).toBe("Simulan kasama si Nova");
    expect(translate("ja", "welcome.start", { name: "Nova" })).toBe("Nova と始める");
  });
  it("picks the language", () => {
    for (const id of LANG_IDS) expect(resolveLang(id)).toBe(id);
    expect(resolveLang("nonsense" as Lang)).toBe(resolveLang("auto"));
  });
  it("mirrors only Arabic and Hebrew", () => {
    expect(LANG_IDS.filter(isRtl)).toEqual(["ar", "he"]);
  });
});
