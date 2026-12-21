/**
 * Page has the parts that the popup and the options page share. Values go
 * into the DOM with textContent only.
 */
import { extension, userScriptsAvailable } from "./browser.ts";

/** byId gets an element that the page HTML must have. */
export function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
}

/**
 * showUserScripts shows "on" when the userScripts API is available, else the
 * steps to turn on "Allow User Scripts" and a button to the details page.
 */
export function showUserScripts(): void {
  const on = userScriptsAvailable();
  byId("us-on").hidden = !on;
  byId("us-off").hidden = on;
  byId("open-details").addEventListener("click", () => {
    void extension.openDetails();
  });
}
