import { useCallback, useEffect, useSyncExternalStore } from "react";
import { readSettings, subscribeSettings } from "./settings";
import { isRtl, resolveLang, translate, type Lang, type StringKey } from "./strings";

export * from "./strings";

/** The user's language (follows the setting live). */
export function useLang(): Lang {
  const read = () => resolveLang(readSettings().values.lang);
  return useSyncExternalStore(subscribeSettings, read, read);
}

/** `t("key", { n: 3 })` in the user's language; follows the setting live. */
export function useT() {
  const lang = useLang();
  return useCallback((key: StringKey, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
}

/**
 * Keeps <html lang dir> in step with the language, so text, menus and the
 * dock mirror for Arabic and Hebrew.
 */
export function useDocumentLang() {
  const lang = useLang();
  useEffect(() => {
    const el = document.documentElement;
    el.lang = lang;
    el.dir = isRtl(lang) ? "rtl" : "ltr";
  }, [lang]);
}
