/** Menu pages a FAQ answer can jump to. */
export type FaqTarget = "agents" | "reminders" | "pet" | "data" | "theme";

export interface FaqItem {
  q: string;
  a: string;
  show?: { label: string; view: FaqTarget };
  tags?: string;
}

export const FAQ: FaqItem[] = [
  {
    q: "Does Cloudy read my code, prompts or what I type?",
    a: "No. Cloudy counts things: how many keys you press (never which ones), and what state your agents are in (working, needs you, done). Prompts, replies and file contents are never read, stored or sent.",
    tags: "privacy keyboard keylogger data",
  },
  {
    q: "Is Cloudy free?",
    a: "Yes. Every pet, outfit, theme and the farm are free. Coins are earned by using Cloudy and are never sold.",
    tags: "price pro pay money",
  },
  {
    q: "My pet doesn't react when Claude, Codex or Gemini is working.",
    a: "Open Connect agents and make sure your agent shows Connected. If you connected it while the agent was already running, start a new session so it picks up the change.",
    show: { label: "Connect agents", view: "agents" },
    tags: "hooks claude codex gemini antigravity not working",
  },
  {
    q: "How do I disconnect an agent?",
    a: "Open Connect agents and turn it off. Cloudy puts back the agent's settings file exactly as it was before.",
    show: { label: "Connect agents", view: "agents" },
    tags: "uninstall hooks remove",
  },
  {
    q: "Can I approve agent permission prompts from Cloudy?",
    a: "Yes. When an agent asks for permission, the island at the top of your screen shows Allow and Deny. If you don't answer, the agent asks in its terminal as usual.",
    tags: "allow deny island permission",
  },
  {
    q: "How do I move my progress to a new PC?",
    a: "Open Data & privacy, choose Use OneDrive (or any folder that Google Drive or Dropbox syncs), and pick the same folder on the other PC. Or save a backup file on the old PC and restore it on the new one.",
    show: { label: "Data & privacy", view: "data" },
    tags: "sync cloud onedrive google drive dropbox folder transfer backup restore",
  },
  {
    q: "What happens if I play on two PCs?",
    a: "Cloudy syncs every 10 minutes. If both PCs changed since the last sync, it asks which progress to keep, so nothing is replaced without asking.",
    show: { label: "Data & privacy", view: "data" },
    tags: "conflict sync",
  },
  {
    q: "The pet is in my way.",
    a: "Drag it anywhere. Everything around the pet is click-through. You can also hide it from the tray icon, and it stays quiet while full-screen apps and games are open.",
    tags: "hide move drag click through fullscreen game",
  },
  {
    q: "How do I make reminders less frequent or turn them off?",
    a: "Open Reminders and change the interval or switch each one off. Reminders pause while you're away and after your PC wakes up.",
    show: { label: "Reminders", view: "reminders" },
    tags: "water stretch eyes posture nag",
  },
  {
    q: "Why doesn't my pet react to my typing?",
    a: "Typing along is off until you turn it on. Open Your pet and switch on Type along with me.",
    show: { label: "Your pet", view: "pet" },
    tags: "keyboard typing",
  },
  {
    q: "How do I change my pet?",
    a: "Open Your pet and pick Cloudy, Puff, Nova or Mochi. Agent pets also appear next to your main pet while their agent works.",
    show: { label: "Your pet", view: "pet" },
    tags: "switch character",
  },
  {
    q: "How do I earn coins and unlock outfits?",
    a: "Finish daily quests, take your water and stretch breaks, complete focus sessions and let your agents finish tasks. Spend coins in Rewards & store. Some items unlock at higher levels.",
    tags: "xp level store shop quests",
  },
  {
    q: "Does Cloudy slow down my PC?",
    a: "It's built to stay under 80 MB of memory and barely use the CPU when idle. If it ever feels slow, send a bug report below.",
    tags: "performance memory cpu battery",
  },
  {
    q: "Where is my data stored?",
    a: "On this PC, in Cloudy's app data folder. If you turn on sync, your level, coins, wardrobe, farm and settings are also saved in the folder you picked. Notes, clipboard history and agent activity never leave this PC.",
    show: { label: "Data & privacy", view: "data" },
    tags: "privacy storage files",
  },
  {
    q: "How do I uninstall Cloudy cleanly?",
    a: "First disconnect your agents in Connect agents, then uninstall Cloudy from Windows Settings > Apps.",
    show: { label: "Connect agents", view: "agents" },
    tags: "remove delete uninstall",
  },
  {
    q: "Does Cloudy need an account?",
    a: "No. Everything works without one. Sync between PCs goes through a folder you already sync, like OneDrive, so there's nothing to sign up for.",
    show: { label: "Data & privacy", view: "data" },
    tags: "account sign in login",
  },
];

export function searchFaq(query: string): FaqItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return FAQ;
  return FAQ.filter((f) => {
    const hay = `${f.q} ${f.a} ${f.tags ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
