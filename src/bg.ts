/**
 * The service worker syncs the scripts on startup, on install, on the
 * "sync" alarm, when the settings change, and when a page of the extension
 * asks (the popup's "Sync now"). One sync runs at a time.
 */
import { alarms, extension, storage, userScripts } from "./browser.ts";
import { fromOwnPage, isSyncRequest } from "./messages.ts";
import { serial } from "./serial.ts";
import { load } from "./settings.ts";
import { loadCache, sync } from "./sync.ts";
import type { Cache, LastSync } from "./sync.ts";

const alarm = "sync";

async function runSync(): Promise<LastSync> {
  let last: LastSync;
  try {
    const s = await load();
    last = await sync({
      sourceUrl: s.sourceUrl,
      fetch: (input, init) => fetch(input, init),
      cache: {
        load: async () => loadCache((await storage.get("cache")).cache),
        save: (c: Cache) => storage.set({ cache: c }),
      },
      userScripts: userScripts(),
      now: () => new Date(),
    });
  } catch (e) {
    last = {
      at: new Date().toISOString(),
      commit: null,
      ok: false,
      errors: [`sync: ${e instanceof Error ? e.message : String(e)}`],
    };
  }
  await storage.set({ lastSync: last });
  console.info(`userscripts: sync ${last.ok ? "ok" : "failed"}, ${last.errors.length} messages`);
  return last;
}

const run = serial(runSync);

/** arm sets the sync alarm from the settings. */
async function arm(): Promise<void> {
  await alarms.set(alarm, (await load()).syncMinutes);
}

function armAndRun(): void {
  void arm();
  void run();
}

extension.onStartup(armAndRun);
extension.onInstalled(armAndRun);
alarms.onAlarm((name) => {
  if (name === alarm) void run();
});
storage.onChanged((keys) => {
  if (keys.includes("settings")) armAndRun();
});
extension.onMessage((msg, sender) => {
  if (!isSyncRequest(msg) || !fromOwnPage(sender, extension.id(), extension.pageUrl())) {
    return undefined;
  }
  return run();
});
