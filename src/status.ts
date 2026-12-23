/**
 * Status turns the stored sync state into the text of the popup. It is pure,
 * so the tests check the words without a browser.
 */
import { originsFor } from "./access.ts";
import type { Cache, LastSync } from "./sync.ts";

export type ScriptLine = { id: string; note: string | null };

/** lastSyncText gives the "Last sync" and "Commit" lines. */
export function lastSyncText(last: LastSync | null, time: (d: Date) => string): string[] {
  if (last === null) return ["Not synced yet"];
  return [
    `Last sync: ${time(new Date(last.at))}`,
    last.commit ? `Commit: ${last.commit.slice(0, 7)}` : "Commit: branch (not pinned)",
  ];
}

/** scriptLines lists the cached scripts and why each cannot run, if so. */
export function scriptLines(cache: Cache, usOn: boolean, missing: Set<string>): ScriptLine[] {
  return Object.values(cache.scripts).map(({ entry }) => {
    const origins = originsFor(entry.matches);
    const lacking = origins.filter((o) => missing.has(o)).length;
    let note: string | null = null;
    if (!usOn) note = "user scripts off";
    else if (lacking > 0 && lacking === origins.length) note = "waiting for access";
    else if (lacking > 0) note = "some sites wait for access";
    return { id: entry.id, note };
  });
}

/** neededOrigins gives the origins that the cached scripts ask for. */
export function neededOrigins(cache: Cache): string[] {
  return originsFor(Object.values(cache.scripts).flatMap((c) => c.entry.matches));
}
