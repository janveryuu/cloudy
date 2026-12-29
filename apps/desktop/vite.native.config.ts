import { defineConfig, type Plugin } from "vite";
import { WORDS } from "./src/native/dock/words";

/** Leaves only the texts these scenes show in the bundle: all languages together weigh a lot. */
const fewWords: Plugin = {
  name: "few-words",
  enforce: "pre",
  transform(code, id) {
    if (!/[\\/]lib[\\/](strings|locales[\\/]\w+)\.ts$/.test(id)) return null;
    const keep = new Set<string>(WORDS);
    return { code: code.replace(/^ {2}"?([\w.]+)"?: "(?:[^"\\]|\\.)*",\n/gm, (line, key: string) => (keep.has(key) ? line : "")), map: null };
  },
};

/**
 * The scenes that run without a browser (src/native), as one file for the
 * desktop core. Pictures land in dist/assets under the same names as in the
 * main build, so the app carries each only once.
 *
 * `--mode shots` builds the picture comparison instead (scripts/native-shots.mjs).
 */
export default defineConfig(({ mode }) => {
  const shots = mode === "shots";
  return {
    clearScreen: false,
    define: { "process.env.NODE_ENV": '"production"' },
    publicDir: false,
    plugins: [fewWords],
    build: {
      target: "es2020",
      outDir: shots ? "../../dist/bench/shots" : "dist",
      emptyOutDir: shots,
      modulePreload: false,
      sourcemap: false,
      rolldownOptions: {
        input: shots ? "src/native/shots.tsx" : "src/native/main.ts",
        output: { format: "es" as const, entryFileNames: shots ? "shots.js" : "native/stage.js", codeSplitting: false },
      },
    },
  };
});
