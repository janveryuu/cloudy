import { invoke } from "@tauri-apps/api/core";

const TECHNICAL = /(error|exception|sqlite|panicked|os error|\bnull\b|undefined|failed to|\bE\d{3,}\b|0x[0-9a-f]+|::)/i;

/**
 * Turn a command error into text a person can read. Messages written for
 * people pass through; anything technical goes to the log file instead.
 */
export function friendly(e: unknown, fallback = "Something went wrong. Please try again."): string {
  const raw = typeof e === "string" ? e : e instanceof Error ? e.message : "";
  if (raw && raw.length <= 160 && !TECHNICAL.test(raw)) return raw;
  void invoke("diagnostics_log", { message: raw || String(e) }).catch(() => undefined);
  return fallback;
}
