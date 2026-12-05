/**
 * The menu hides when it loses focus. Native dialogs (file pickers, sign-in
 * browser) steal focus on purpose, so callers wrap them in holdOpen().
 */
let holds = 0;

export function isHeldOpen(): boolean {
  return holds > 0;
}

export async function holdOpen<T>(fn: () => Promise<T>): Promise<T> {
  holds++;
  try {
    return await fn();
  } finally {
    // Focus comes back a beat after the dialog closes.
    window.setTimeout(() => holds--, 400);
  }
}
