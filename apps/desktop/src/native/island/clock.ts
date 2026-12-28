/** The time as Windows is set to show it. `pattern`: such as "h:mm tt" or "HH:mm". */

export function clockText(pattern: string, d: Date): string {
  const [h, m] = [d.getHours(), d.getMinutes()];
  const two = (n: number) => `${n}`.padStart(2, "0");
  return pattern.replace(/'([^']*)'|HH|H|hh|h|mm|m|tt|t/g, (part, quoted: string | undefined) => {
    switch (part) {
      case "HH":
        return two(h);
      case "H":
        return `${h}`;
      case "hh":
        return two(h % 12 || 12);
      case "h":
        return `${h % 12 || 12}`;
      case "mm":
        return two(m);
      case "m":
        return `${m}`;
      case "tt":
        return h < 12 ? "AM" : "PM";
      case "t":
        return h < 12 ? "A" : "P";
      default:
        return quoted ?? "";
    }
  });
}

/** Hours and minutes only: "9:18", "19:18". */
export function restingClock(pattern: string, d: Date): string {
  return clockText(pattern.replace(/'[^']*'|t+/g, ""), d).trim();
}
