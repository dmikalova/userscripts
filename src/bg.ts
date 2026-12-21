/**
 * The service worker. It does nothing yet: sync, registration and the
 * scheduler arrive with the later tasks of docs/plans/userscripts-loader.md.
 */
import { extension } from "./browser.ts";

extension.onInstalled(() => {
  // Sync arrives in child task 2 (manifest format, sync and registration).
});
