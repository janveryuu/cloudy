/** Sky colours behind the pet by local hour, with text that stays readable on each. */
export interface MenuSky {
  id: "dawn" | "day" | "sunset" | "night";
  background: string;
  cloud: string;
  text: string;
}

const SKIES: Record<MenuSky["id"], Omit<MenuSky, "id">> = {
  dawn: { background: "linear-gradient(180deg, #a9b8ee 0%, #f6c7cf 58%, #ffe4c4 100%)", cloud: "#fff6f0", text: "#33234f" },
  day: { background: "linear-gradient(180deg, #7cc0ff 0%, #b5defd 60%, #e2f4ff 100%)", cloud: "#ffffff", text: "#0f2f55" },
  sunset: { background: "linear-gradient(180deg, #ffa877 0%, #ffc48a 55%, #ffe3b0 100%)", cloud: "#fff1dc", text: "#4c1d33" },
  night: { background: "linear-gradient(180deg, #1a1f4a 0%, #2f3270 60%, #514a92 100%)", cloud: "#8d86c9", text: "#ffffff" },
};

export function skyAt(hour: number): MenuSky {
  const id = hour >= 5 && hour < 8 ? "dawn" : hour >= 8 && hour < 17 ? "day" : hour >= 17 && hour < 20 ? "sunset" : "night";
  return { id, ...SKIES[id] };
}
