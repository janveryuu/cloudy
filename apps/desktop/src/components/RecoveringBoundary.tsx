import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** Shown while recovering; transparent windows pass nothing. */
  fallback?: ReactNode;
}

/**
 * Always-on windows must never stay broken. On a render crash, log it and
 * reload the window once after a short pause.
 */
export class RecoveringBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Cloudy window crashed; reloading", error);
    const key = "cloudy.reloadedAt";
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(key) ?? 0);
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // ignore
    }
    // Avoid a reload loop if the crash happens immediately again.
    if (Date.now() - last > 10_000) window.setTimeout(() => location.reload(), 1500);
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}
