import { resolveLang, translate, type StringKey } from "../../lib/strings";

/** The only texts the native dock shows. Its build carries no others (vite.native.config.ts). */
export const WORDS = [
  "dock.label",
  "search.placeholder",
  "bar.more",
  "player.unknown",
  "stats.off",
  "stats.volumeHint",
  "net.glyph",
  "weather.setup",
  "weather.short",
] as const satisfies readonly StringKey[];

export type Word = (typeof WORDS)[number];

export const say = (setting: string | undefined, system: string, key: Word, vars?: Record<string, number>): string => translate(resolveLang(setting, system), key, vars);
