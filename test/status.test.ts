import { describe, expect, test } from "vite-plus/test";
import type { Entry } from "../src/manifest.ts";
import { lastSyncText, neededOrigins, scriptLines } from "../src/status.ts";
import type { Cache } from "../src/sync.ts";

const time = (d: Date): string => d.toISOString();

function cached(id: string, matches: string[]): Cache["scripts"][string] {
  const entry: Entry = {
    id,
    file: `${id}.js`,
    sha256: "0".repeat(64),
    matches,
    excludeMatches: [],
    runAt: "document_idle",
    world: "USER_SCRIPT",
  };
  return { entry, code: "" };
}

const cache: Cache = {
  commit: null,
  scripts: {
    a: cached("a", ["https://a.com/*"]),
    b: cached("b", ["http://localhost/*", "https://b.com/x"]),
  },
};

describe("lastSyncText", () => {
  test("before the first sync", () => {
    expect(lastSyncText(null, time)).toEqual(["Not synced yet"]);
  });

  test("a pinned sync shows the short commit", () => {
    const at = "2026-12-21T12:00:00.000Z";
    expect(lastSyncText({ at, commit: "0123456789abcdef", ok: true, errors: [] }, time)).toEqual([
      `Last sync: ${at}`,
      "Commit: 0123456",
    ]);
  });

  test("a branch sync says it is not pinned", () => {
    const last = { at: "2026-12-21T12:00:00.000Z", commit: null, ok: true, errors: [] };
    expect(lastSyncText(last, time)[1]).toBe("Commit: branch (not pinned)");
  });
});

describe("scriptLines", () => {
  test("all run", () => {
    expect(scriptLines(cache, true, new Set())).toEqual([
      { id: "a", note: null },
      { id: "b", note: null },
    ]);
  });

  test("user scripts off", () => {
    expect(scriptLines(cache, false, new Set()).map((l) => l.note)).toEqual([
      "user scripts off",
      "user scripts off",
    ]);
  });

  test("a script with no origin held waits", () => {
    expect(scriptLines(cache, true, new Set(["https://a.com/*"]))).toEqual([
      { id: "a", note: "waiting for access" },
      { id: "b", note: null },
    ]);
  });

  test("a script with some origins held runs on those", () => {
    expect(scriptLines(cache, true, new Set(["https://b.com/*"]))).toEqual([
      { id: "a", note: null },
      { id: "b", note: "some sites wait for access" },
    ]);
  });
});

describe("neededOrigins", () => {
  test("gives each origin once", () => {
    expect(neededOrigins(cache)).toEqual([
      "https://a.com/*",
      "http://localhost/*",
      "https://b.com/*",
    ]);
  });
});
