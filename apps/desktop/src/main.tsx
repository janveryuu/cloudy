import { StrictMode } from "react";
import { MotionConfig } from "motion/react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import { PetLab } from "./windows/PetLab";
import { PetWindow } from "./windows/PetWindow";
import { IslandWindow } from "./windows/IslandWindow";
import { CutInWindow } from "./windows/CutInWindow";
import { MenuWindow } from "./windows/MenuWindow";
import { SplashWindow } from "./windows/SplashWindow";
import { HomeWindow } from "./home/HomeWindow";
import { DockWindow } from "./dock/DockWindow";
import { LauncherWindow } from "./dock/LauncherWindow";
import { DockMenuWindow } from "./dock/DockMenuWindow";
import { MiniPlayerWindow } from "./dock/MiniPlayerWindow";
import { GenieWindow } from "./dock/GenieWindow";
import { WeatherLab } from "./windows/WeatherLab";
import { RecoveringBoundary } from "./components/RecoveringBoundary";
import { setLoopsPaused } from "@cloudy/pet-rig";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "./lib/agents";
import { startPerfMode } from "./lib/perf";
import { useDocumentLang } from "./lib/i18n";
import { sendIslandData, takeIslandData } from "./lib/handoff";

/**
 * One bundle serves every window. Each Tauri window loads `index.html?window=<name>`;
 * the browser dev server defaults to the pet lab.
 */
// Set on <html> by public/window-name.js, before the styles load.
const windowName = document.documentElement.dataset.window ?? "lab";

function App() {
  useDocumentLang();
  switch (windowName) {
    case "pet":
      return <PetWindow />;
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
  if (windowName === "pet") sendIslandData();
  if (windowName === "island") takeIslandData();
  const win = getCurrentWindow();
  const check = () =>
    void win
      .isVisible()
      .then((v) => setLoopsPaused(!v || document.visibilityState === "hidden"))
      .catch(() => undefined);
  check();
  window.setInterval(check, 700);
  document.addEventListener("visibilitychange", check);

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
          <App />
        </RecoveringBoundary>
      </MotionConfig>
    </StrictMode>,
  );
  // Tell the splash this window's page is up (after its first frame is laid out).
  if (isTauri()) window.setTimeout(() => void invoke("boot_ready").catch(() => undefined), 60);
}
