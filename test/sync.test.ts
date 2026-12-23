import { createHash } from "node:crypto";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import type { Entry } from "../src/manifest.ts";
import { PRELUDE } from "../src/prelude.ts";
import { apiNote } from "../src/source.ts";
import { emptyCache, loadCache, registration, sha256Hex, sync } from "../src/sync.ts";
import type { Deps } from "../src/sync.ts";
import { FakeUserScripts, fakeCache, fakeFetch } from "./fakes.ts";

const base = "http://localhost:8080/scripts/";
const sourceUrl = `${base}manifest.json`;
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");
const at = new Date("2026-12-21T12:00:00Z");

/** Server is a fake source: a manifest and its files, by name. */
let files: Record<string, string>;
let reads: string[];
let us: FakeUserScripts;
let store: ReturnType<typeof fakeCache>;

function entry(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    file: `${id}.js`,
    sha256: sha(files[`${id}.js`] ?? ""),
    matches: ["https://example.com/*"],
    ...over,
  };
}

function publish(...entries: Record<string, unknown>[]): void {
  files["manifest.json"] = JSON.stringify({ version: 1, scripts: entries });
}

function deps(over: Partial<Deps> = {}): Deps {
  const { f } = fakeFetch(async (url) => {
    const name = url.slice(base.length);
    if (!url.startsWith(base) || files[name] === undefined) {
      return new Response("not found", { status: 404 });
    }
    reads.push(name);
    return new Response(files[name]);
  });
  return {
    sourceUrl,
    fetch: f,
    cache: store.cache,
    userScripts: us,
    now: () => at,
    ...over,
  };
}

beforeEach(() => {
  files = { "a.js": "a = 1;", "b.js": "b = 1;" };
  reads = [];
  us = new FakeUserScripts();
  store = fakeCache();
});

describe("sync", () => {
  test("the first sync fetches, stores and registers each script", async () => {
    publish(entry("a"), entry("b"));
    expect(await sync(deps())).toEqual({
      at: at.toISOString(),
      commit: null,
      ok: true,
      errors: [],
    });
    expect(reads.sort()).toEqual(["a.js", "b.js", "manifest.json"]);
    expect(us.code("a")).toBe("a = 1;");
    expect(us.code("b")).toBe("b = 1;");
    expect(Object.keys(store.value().scripts)).toEqual(["a", "b"]);
    expect(store.saves()).toBe(1);
  });

  test("an unchanged manifest reads no file and calls nothing", async () => {
    publish(entry("a"));
    await sync(deps());
    reads = [];
    us.calls = [];
    expect((await sync(deps())).ok).toBe(true);
    expect(reads).toEqual(["manifest.json"]);
    expect(us.calls).toEqual([]);
  });

  test("a changed file updates the code", async () => {
    publish(entry("a"), entry("b"));
    await sync(deps());
    files["a.js"] = "a = 2;";
    publish(entry("a"), entry("b"));
    reads = [];
    us.calls = [];
    expect((await sync(deps())).ok).toBe(true);
    expect(reads.sort()).toEqual(["a.js", "manifest.json"]);
    expect(us.calls).toEqual(["update a"]);
    expect(us.code("a")).toBe("a = 2;");
    expect(store.value().scripts.a?.code).toBe("a = 2;");
  });

  test("a field change updates with no file read", async () => {
    publish(entry("a"));
    await sync(deps());
    publish(entry("a", { matches: ["https://other.com/*"] }));
    reads = [];
    us.calls = [];
    expect((await sync(deps())).ok).toBe(true);
    expect(reads).toEqual(["manifest.json"]);
    expect(us.calls).toEqual(["update a"]);
    expect(us.scripts.get("a")?.matches).toEqual(["https://other.com/*"]);
    expect(store.value().scripts.a?.entry.matches).toEqual(["https://other.com/*"]);
  });

  test("a wrong sha256 on a changed file keeps the old version", async () => {
    publish(entry("a"));
    await sync(deps());
    files["a.js"] = "a = 2;";
    publish(entry("a", { sha256: sha("a = 3;") }));
    us.calls = [];
    const last = await sync(deps());
    expect(last.ok).toBe(false);
    expect(last.errors).toEqual(["a.js: the sha256 does not match; kept the old version"]);
    expect(us.calls).toEqual([]);
    expect(us.code("a")).toBe("a = 1;");
    expect(store.value().scripts.a?.code).toBe("a = 1;");
    expect(store.value().scripts.a?.entry.sha256).toBe(sha("a = 1;"));
  });

  test("a wrong sha256 on a new entry registers nothing", async () => {
    publish(entry("a", { sha256: sha("other") }), entry("b"));
    const last = await sync(deps());
    expect(last.ok).toBe(false);
    expect(last.errors).toEqual(["a.js: the sha256 does not match; not loaded"]);
    expect([...us.scripts.keys()]).toEqual(["b"]);
    expect(Object.keys(store.value().scripts)).toEqual(["b"]);
  });

  test("a file that cannot be read is reported", async () => {
    publish(entry("a"), entry("c", { sha256: "c".repeat(64) }));
    const last = await sync(deps());
    expect(last.ok).toBe(false);
    expect(last.errors).toEqual(["c.js: HTTP 404; not loaded"]);
    expect([...us.scripts.keys()]).toEqual(["a"]);
  });

  test("a removed entry is unregistered and leaves the cache", async () => {
    publish(entry("a"), entry("b"));
    await sync(deps());
    publish(entry("b"));
    us.calls = [];
    expect((await sync(deps())).ok).toBe(true);
    expect(us.calls).toEqual(["unregister a"]);
    expect([...us.scripts.keys()]).toEqual(["b"]);
    expect(Object.keys(store.value().scripts)).toEqual(["b"]);
  });

  test("a bad entry is reported and the others load", async () => {
    publish(entry("a"), entry("b", { matches: ["nope"] }));
    const last = await sync(deps());
    expect(last.ok).toBe(false);
    expect(last.errors).toEqual(['scripts[1] "b": matches[0] is not a match pattern']);
    expect([...us.scripts.keys()]).toEqual(["a"]);
  });

  test.each([
    ["a bad version", () => (files["manifest.json"] = JSON.stringify({ version: 2, scripts: [] }))],
    ["a manifest that is not JSON", () => (files["manifest.json"] = "{")],
    ["a manifest read error", () => delete files["manifest.json"]],
  ])("%s keeps the cache and the registrations", async (_, breakIt) => {
    publish(entry("a"));
    await sync(deps());
    const before = structuredClone(store.value());
    breakIt();
    us.calls = [];
    const last = await sync(deps());
    expect(last.ok).toBe(false);
    expect(last.errors).toHaveLength(1);
    expect(last.errors[0]).toMatch(/^manifest: /);
    expect(store.value()).toEqual(before);
    expect(store.saves()).toBe(1);
    expect(us.calls).toEqual([]);
  });

  test("no source URL changes nothing", async () => {
    expect(await sync(deps({ sourceUrl: null }))).toEqual({
      at: at.toISOString(),
      commit: null,
      ok: false,
      errors: ["No source URL"],
    });
    expect(store.saves()).toBe(0);
  });

  test("with user scripts off it caches, and the next sync registers all", async () => {
    publish(entry("a"), entry("b"));
    const off = await sync(deps({ userScripts: null }));
    expect(off.ok).toBe(true);
    expect(off.errors).toEqual(["User scripts are off; 2 scripts wait"]);
    expect(Object.keys(store.value().scripts)).toEqual(["a", "b"]);
    expect(us.scripts.size).toBe(0);
    reads = [];
    expect((await sync(deps())).ok).toBe(true);
    expect(reads).toEqual(["manifest.json"]);
    expect([...us.scripts.keys()].sort()).toEqual(["a", "b"]);
  });

  test("code cached while user scripts are off reaches a stale registration", async () => {
    publish(entry("a"));
    await sync(deps());
    files["a.js"] = "a = 2;";
    publish(entry("a"));
    await sync(deps({ userScripts: null }));
    expect(us.code("a")).toBe("a = 1;");
    us.calls = [];
    expect((await sync(deps())).ok).toBe(true);
    expect(us.calls).toEqual(["update a"]);
    expect(us.code("a")).toBe("a = 2;");
  });

  test("a failed update is retried at the next sync", async () => {
    publish(entry("a"));
    await sync(deps());
    files["a.js"] = "a = 2;";
    publish(entry("a"));
    us.failUpdate.add("a");
    const last = await sync(deps());
    expect(last.errors).toEqual(["update a: cannot update a"]);
    us.failUpdate.clear();
    expect((await sync(deps())).ok).toBe(true);
    expect(us.code("a")).toBe("a = 2;");
  });

  test("a registration with another prelude is updated", async () => {
    publish(entry("a"));
    await sync(deps());
    const r = us.scripts.get("a");
    if (r) r.js = [{ code: "old prelude" }, { code: "a = 1;" }];
    us.calls = [];
    await sync(deps());
    expect(us.calls).toEqual(["update a"]);
    expect(us.scripts.get("a")?.js[0]?.code).toBe(PRELUDE);
  });

  test("defaults that the browser leaves out are not a difference", async () => {
    publish(entry("a"));
    await sync(deps());
    const r = us.scripts.get("a");
    if (r) {
      const { excludeMatches: _e, runAt: _r, ...rest } = r;
      us.scripts.set("a", rest as typeof r);
    }
    us.calls = [];
    await sync(deps());
    expect(us.calls).toEqual([]);
  });

  test("a stray registration is unregistered", async () => {
    await us.register([registration({ entry: parsed("x"), code: "x" })]);
    publish(entry("a"));
    await sync(deps());
    expect([...us.scripts.keys()]).toEqual(["a"]);
  });

  test("one failed registration is one error; the rest register", async () => {
    us.failRegister.add("a");
    publish(entry("a"), entry("b"));
    const last = await sync(deps());
    expect(last.ok).toBe(false);
    expect(last.errors).toEqual(["register a: bad pattern in a"]);
    expect([...us.scripts.keys()]).toEqual(["b"]);
    us.failRegister.clear();
    expect((await sync(deps())).ok).toBe(true);
    expect([...us.scripts.keys()].sort()).toEqual(["a", "b"]);
  });

  test("a GitHub source records the commit, or notes the fallback", async () => {
    const commit = "0123456789abcdef0123456789abcdef01234567";
    const gh = "https://raw.githubusercontent.com/me/repo/main/scripts/";
    const manifest = JSON.stringify({ version: 1, scripts: [entry("a")] });
    const serve = (api: Response) =>
      fakeFetch(async (url) => {
        if (url.startsWith("https://api.github.com/")) return api;
        if (url.endsWith("/manifest.json")) return new Response(manifest);
        return new Response(files["a.js"]);
      }).f;
    const pinned = await sync(
      deps({ sourceUrl: `${gh}manifest.json`, fetch: serve(new Response(commit)) }),
    );
    expect(pinned).toMatchObject({ ok: true, commit, errors: [] });
    expect(store.value().commit).toBe(commit);
    const branch = await sync(
      deps({ sourceUrl: `${gh}manifest.json`, fetch: serve(new Response("", { status: 403 })) }),
    );
    expect(branch).toMatchObject({ ok: true, commit: null, errors: [apiNote] });
  });
});

function parsed(id: string): Entry {
  return {
    id,
    file: `${id}.js`,
    sha256: "0".repeat(64),
    matches: ["https://example.com/*"],
    excludeMatches: [],
    runAt: "document_idle",
    world: "USER_SCRIPT",
  };
}

describe("registration", () => {
  test("a USER_SCRIPT script gets the prelude and its own world", () => {
    expect(registration({ entry: parsed("a"), code: "x()" })).toEqual({
      id: "a",
      matches: ["https://example.com/*"],
      excludeMatches: [],
      runAt: "document_idle",
      world: "USER_SCRIPT",
      worldId: "a",
      js: [{ code: PRELUDE }, { code: "x()" }],
    });
  });

  test("a MAIN script gets no prelude and no worldId", () => {
    const r = registration({ entry: { ...parsed("a"), world: "MAIN" }, code: "x()" });
    expect(r.world).toBe("MAIN");
    expect(r).not.toHaveProperty("worldId");
    expect(r.js).toEqual([{ code: "x()" }]);
  });
});

describe("sha256Hex", () => {
  test("matches the known vector for abc", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  test("hashes UTF-8 bytes", async () => {
    expect(await sha256Hex("é﻿")).toBe(sha("é﻿"));
  });
});

describe("loadCache", () => {
  test("keeps a good cache", () => {
    const c = { commit: null, scripts: { a: { entry: parsed("a"), code: "x" } } };
    expect(loadCache(structuredClone(c))).toEqual(c);
  });

  test.each([
    undefined,
    null,
    "x",
    { commit: 1, scripts: {} },
    { commit: null, scripts: [] },
    { commit: null, scripts: { a: { entry: parsed("a") } } },
    { commit: null, scripts: { a: { entry: parsed("b"), code: "x" } } },
    { commit: null, scripts: { a: { entry: { id: "a" }, code: "x" } } },
  ])("gives an empty cache for %j", (v) => {
    expect(loadCache(v)).toEqual(emptyCache);
  });
});
