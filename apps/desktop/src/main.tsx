import { lazy, StrictMode, Suspense, useEffect } from "react";
import { MotionConfig } from "motion/react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import { RecoveringBoundary } from "./components/RecoveringBoundary";
import { setLoopsPaused } from "@cloudy/pet-rig";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "./lib/agents";
import { startPerfMode } from "./lib/perf";
import { useDocumentLang } from "./lib/i18n";
import { exportLegacyData, handOverPlaces, importLegacyData } from "./lib/handoff";

const PetLab = lazy(() => import("./windows/PetLab").then((m) => ({ default: m.PetLab })));
const PetWindow = lazy(() => import("./windows/PetWindow").then((m) => ({ default: m.PetWindow })));
const PetCards = lazy(() => import("./windows/PetCards").then((m) => ({ default: m.PetCards })));
const IslandWindow = lazy(() => import("./windows/IslandWindow").then((m) => ({ default: m.IslandWindow })));
const CutInWindow = lazy(() => import("./windows/CutInWindow").then((m) => ({ default: m.CutInWindow })));
const MenuWindow = lazy(() => import("./windows/MenuWindow").then((m) => ({ default: m.MenuWindow })));
const SplashWindow = lazy(() => import("./windows/SplashWindow").then((m) => ({ default: m.SplashWindow })));
const HomeWindow = lazy(() => import("./home/HomeWindow").then((m) => ({ default: m.HomeWindow })));
const DockWindow = lazy(() => import("./dock/DockWindow").then((m) => ({ default: m.DockWindow })));
const LauncherWindow = lazy(() => import("./dock/LauncherWindow").then((m) => ({ default: m.LauncherWindow })));
const DockMenuWindow = lazy(() => import("./dock/DockMenuWindow").then((m) => ({ default: m.DockMenuWindow })));
const MiniPlayerWindow = lazy(() => import("./dock/MiniPlayerWindow").then((m) => ({ default: m.MiniPlayerWindow })));
const GenieWindow = lazy(() => import("./dock/GenieWindow").then((m) => ({ default: m.GenieWindow })));
const WeatherLab = lazy(() => import("./windows/WeatherLab").then((m) => ({ default: m.WeatherLab })));

/**
 * Each window imports its own screen on demand. Each Tauri window loads `index.html?window=<name>`;
 * the browser dev server defaults to the pet lab.
 */
// Set on <html> by public/window-name.js, before the styles load.
const windowName = document.documentElement.dataset.window ?? "lab";

function App() {
  useDocumentLang();
  // Suspense commits this effect only after the window's chunk has loaded.
  useEffect(() => {
    if (!isTauri()) return;
    const id = window.setTimeout(() => void invoke("boot_ready").catch(() => undefined), 60);
    return () => window.clearTimeout(id);
  }, []);
  switch (windowName) {
    case "pet":
      return <PetWindow />;
    case "petcards":
      return <PetCards />;
    case "island":
      return <IslandWindow />;
    case "cutin":
      return <CutInWindow />;
    case "menu":
      return <MenuWindow />;
    case "splash":
      return <SplashWindow />;
    case "home":
      return <HomeWindow />;
    case "dock":
      return <DockWindow />;
    case "launcher":
      return <LauncherWindow />;
    case "dockmenu":
      return <DockMenuWindow />;
    case "miniplayer":
      return <MiniPlayerWindow />;
    case "genie":
      return <GenieWindow />;
    case "wxlab":
      return import.meta.env.DEV ? <WeatherLab /> : null;
    default:
      return <PetLab />;
  }
}

// Hidden or minimised windows (menu, Home…) stop animating pets.
if (isTauri()) {
  startPerfMode();
  if (windowName === "splash" && new URLSearchParams(location.search).has("legacy")) void exportLegacyData();
  if (windowName === "pet" || windowName === "island") void importLegacyData(windowName);
  // Any page that opens early: the pet and the island may have none of their own.
  if (["splash", "island", "dock"].includes(windowName)) handOverPlaces();
  const win = getCurrentWindow();
  // WebView2 can keep a hidden native window's document visible. Use a
  // native fallback for windows hosting animations or screen capture.
  if (["pet", "island", "home", "dock", "miniplayer", "menu"].includes(windowName)) {
    let generation = 0;
    const check = async () => {
      const current = ++generation;
      if (document.hidden) return setLoopsPaused(true);
      const visible = await win.isVisible().catch(() => true);
      const minimized = windowName === "home" && await win.isMinimized().catch(() => false);
      if (current === generation) setLoopsPaused(!visible || minimized || document.hidden);
    };
    void check();
    window.setInterval(check, 1200);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
  }

  // Home in the background: pause its endless decorative CSS loops (home.css).
  if (windowName === "home") {
    const idle = (on: boolean) => (document.documentElement.dataset.idle = on ? "on" : "off");
    idle(!document.hasFocus());
    window.addEventListener("blur", () => idle(true));
    window.addEventListener("focus", () => idle(false));
  }
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <RecoveringBoundary>
          <Suspense fallback={null}><App /></Suspense>
        </RecoveringBoundary>
      </MotionConfig>
    </StrictMode>,
  );
}
