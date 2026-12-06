import {
  Bell,
  Bot,
  CircleHelp,
  FlaskConical,
  LayoutDashboard,
  Palette,
  PawPrint,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Sprout,
  Timer,
  UserRound,
  type LucideIcon,
} from "lucide-react";

export type Section =
  | "overview"
  | "pet"
  | "store"
  | "farm"
  | "lab"
  | "focus"
  | "agents"
  | "reminders"
  | "appearance"
  | "account"
  | "data"
  | "help"
  | "settings";

export interface NavItem {
  id: Section;
  label: string;
  icon: LucideIcon;
}

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Play",
    items: [
      { id: "overview", label: "Overview", icon: LayoutDashboard },
      { id: "pet", label: "Your pet", icon: PawPrint },
      { id: "store", label: "Rewards & store", icon: ShoppingBag },
      { id: "farm", label: "Farm", icon: Sprout },
      { id: "lab", label: "Pet lab", icon: FlaskConical },
    ],
  },
  {
    group: "Work",
    items: [
      { id: "focus", label: "Focus", icon: Timer },
      { id: "agents", label: "Agents", icon: Bot },
      { id: "reminders", label: "Reminders", icon: Bell },
    ],
  },
  {
    group: "You",
    items: [
      { id: "appearance", label: "Appearance", icon: Palette },
      { id: "settings", label: "Settings", icon: Settings2 },
      { id: "account", label: "Account", icon: UserRound },
      { id: "data", label: "Data & privacy", icon: ShieldCheck },
      { id: "help", label: "Help & FAQ", icon: CircleHelp },
    ],
  },
];

export const SECTIONS: Section[] = NAV.flatMap((g) => g.items.map((i) => i.id));

export const isSection = (s: unknown): s is Section => typeof s === "string" && (SECTIONS as string[]).includes(s);

/** Full-bleed pages fill the content panel edge to edge (they bring their own layout). */
export const FULL_BLEED: Section[] = ["store", "farm", "lab"];
