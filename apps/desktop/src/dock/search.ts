const MAX_GAPS = 4;

export interface Searchable {
  name: string;
}

/**
 * Score how well `query` matches `name` (higher is better, 0 = no match).
 * Whole-name prefix beats word prefix beats acronym beats substring beats
 * a tight in-order subsequence. Case- and accent-insensitive.
 */
export function score(name: string, query: string): number {
  const n = fold(name);
  const q = fold(query).trim();
  if (!q) return 0;
  if (n === q) return 1000;
  if (n.startsWith(q)) return 900 - n.length;
  const words = n.split(/[\s\-_.()]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(q))) return 700 - n.length;
  const acronym = words.map((w) => w[0]).join("");
  if (acronym.startsWith(q)) return 600 - n.length;
  const at = n.indexOf(q);
  if (at >= 0) return 500 - at - n.length * 0.1;
  // Tight subsequence for typos and skipped letters ("ntpd" → "Notepad"),
  // but never letters scattered across unrelated words.
  if (q.length < 3) return 0;
  let i = 0;
  let gaps = 0;
  for (const ch of n) {
    if (ch === q[i]) i++;
    else if (i > 0) gaps++;
    if (gaps > MAX_GAPS) return 0;
    if (i === q.length) return 200 - gaps;
  }
  return 0;
}

export function rank<T extends Searchable>(items: readonly T[], query: string, limit = 8): T[] {
  return items
    .map((it) => ({ it, s: score(it.name, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.it.name.localeCompare(b.it.name))
    .slice(0, limit)
    .map((x) => x.it);
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
