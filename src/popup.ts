/**
 * The popup shows the sync state, whether user scripts can run, and links to
 * the options. Sync itself arrives in child task 2, so "Sync now" is off.
 */
import { extension } from "./browser.ts";
import { byId, showUserScripts } from "./page.ts";
import { load } from "./settings.ts";

async function main(): Promise<void> {
  showUserScripts();
  byId("open-options").addEventListener("click", () => {
    void extension.openOptions();
  });
  const s = await load();
  byId("source").textContent = s.sourceUrl
    ? `Source: ${s.sourceUrl}`
    : "No source URL. Set one in the options.";
}

void main();
