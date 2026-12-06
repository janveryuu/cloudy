import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import { PetLab } from "./windows/PetLab";
import { PetWindow } from "./windows/PetWindow";
import { IslandWindow } from "./windows/IslandWindow";
import { CutInWindow } from "./windows/CutInWindow";
import { MenuWindow } from "./windows/MenuWindow";
import { StoreWindow } from "./windows/StoreWindow";
import { SplashWindow } from "./windows/SplashWindow";
import { WelcomeWindow } from "./windows/WelcomeWindow";
import { FarmWindow } from "./windows/FarmWindow";
import { DockWindow } from "./dock/DockWindow";
import { LauncherWindow } from "./dock/LauncherWindow";
import { RecoveringBoundary } from "./components/RecoveringBoundary";

/**
 * One bundle serves every window. Each Tauri window loads `index.html?window=<name>`;
 * the browser dev server defaults to the pet lab.
 */
const windowName = new URLSearchParams(location.search).get("window") ?? "lab";
document.documentElement.dataset.window = windowName;

function App() {
  switch (windowName) {
    case "pet":
      return <PetWindow />;
    case "island":
      return <IslandWindow />;
    case "cutin":
      return <CutInWindow />;
    case "menu":
      return <MenuWindow />;
    case "store":
      return <StoreWindow />;
    case "splash":
      return <SplashWindow />;
    case "welcome":
      return <WelcomeWindow />;
    case "farm":
      return <FarmWindow />;
    case "dock":
      return <DockWindow />;
    case "launcher":
      return <LauncherWindow />;
    default:
      return <PetLab />;
  }
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <RecoveringBoundary>
        <App />
      </RecoveringBoundary>
    </StrictMode>,
  );
}
