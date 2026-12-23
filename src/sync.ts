/**
 * Sync reads the manifest from the source, fetches the new and changed
 * script files, checks each against its sha256, stores them, and brings the
 * userScripts registrations in line with the store. All side effects come in
 * through Deps, so the tests run the whole flow with fakes.
 */
import { diff, parseManifest } from "./manifest.ts";
import type { Entry, RunAt, World } from "./manifest.ts";
import { PRELUDE } from "./prelude.ts";
import { readText, resolve } from "./source.ts";
import type { Fetch } from "./source.ts";

export type Cached = { entry: Entry; code: string };
/** Cache is stored under one key, so entries and code never disagree. */
export type Cache = { commit: string | null; scripts: Record<string, Cached> };
export type LastSync = { at: string; commit: string | null; ok: boolean; errors: string[] };

/** Registration is the part of a userScripts registration that sync sets. */
export type Registration = {
  id: string;
  matches: string[];
  excludeMatches: string[];
  runAt: RunAt;
  world: World;
  worldId?: string;
  js: { code: string }[];
};

/**
 * Registered is a registration as getScripts gives it back. The browser may
 * leave out a field that has its default value.
 */
export type Registered = {
  id: string;
  matches?: string[];
  excludeMatches?: string[];
  runAt?: string;
  world?: string;
  worldId?: string;
  js?: { code?: string; file?: string }[];
};

/** UserScriptsApi is the part of the browser userScripts API that sync uses. */
export type UserScriptsApi = {
  getScripts(): Promise<Registered[]>;
  register(scripts: Registration[]): Promise<void>;
  update(scripts: Registration[]): Promise<void>;
  unregister(filter: { ids: string[] }): Promise<void>;
};

export type Deps = {
  sourceUrl: string | null;
  fetch: Fetch;
  cache: { load(): Promise<Cache>; save(c: Cache): Promise<void> };
  /** userScripts is null when "Allow User Scripts" is off. */
  userScripts: UserScriptsApi | null;
  now(): Date;
};

export const emptyCache: Cache = { commit: null, scripts: {} };

const maxManifestBytes = 256 * 1024;
const maxScriptBytes = 1024 * 1024;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** registration gives the userScripts registration of a cached script. */
export function registration({ entry, code }: Cached): Registration {
  const r: Registration = {
    id: entry.id,
    matches: entry.matches,
    excludeMatches: entry.excludeMatches,
    runAt: entry.runAt,
    world: entry.world,
    js: [{ code }],
  };
  // The prelude is the state API, and worldId applies to USER_SCRIPT only.
  if (entry.world === "USER_SCRIPT") {
    r.worldId = entry.id;
    r.js = [{ code: PRELUDE }, { code }];
  }
  return r;
}

export async function sync(d: Deps): Promise<LastSync> {
  const at = d.now().toISOString();
  if (d.sourceUrl === null) return { at, commit: null, ok: false, errors: ["No source URL"] };
  const errors: string[] = [];
  let ok = true;
  const fail = (e: string): void => {
    ok = false;
    errors.push(e);
  };

  const old = await d.cache.load();
  let src;
  let parsed;
  try {
    src = await resolve(d.sourceUrl, d.fetch);
    const text = await readText(src.manifestUrl, src.cache, d.fetch, maxManifestBytes);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("not valid JSON");
    }
    parsed = parseManifest(json);
  } catch (e) {
    return { at, commit: old.commit, ok: false, errors: [`manifest: ${message(e)}`] };
  }
  if (!parsed.ok)
    return { at, commit: old.commit, ok: false, errors: [`manifest: ${parsed.error}`] };
  if (src.note) errors.push(src.note);
  for (const e of parsed.errors) fail(e);

  const unchanged = new Set(
    diff(
      Object.values(old.scripts).map((c) => c.entry),
      parsed.entries,
    ).unchanged.map((e) => e.id),
  );
  const next: Cache = { commit: src.commit, scripts: {} };
  for (const e of parsed.entries) {
    const was = old.scripts[e.id];
    if (was && unchanged.has(e.id)) {
      next.scripts[e.id] = was;
      continue;
    }
    // A changed entry with the same sha256 keeps its code and reads nothing.
    let code = was?.entry.sha256 === e.sha256 ? was.code : null;
    if (code === null) {
      const keep = was ? "kept the old version" : "not loaded";
      try {
        const got = await readText(src.fileUrl(e.file), src.cache, d.fetch, maxScriptBytes);
        if ((await sha256Hex(got)) === e.sha256) code = got;
        else fail(`${e.file}: the sha256 does not match; ${keep}`);
      } catch (err) {
        fail(`${e.file}: ${message(err)}; ${keep}`);
      }
    }
    if (code !== null) {
      next.scripts[e.id] = { entry: e, code };
    } else if (was) {
      next.scripts[e.id] = was;
    }
  }
  await d.cache.save(next);

  if (d.userScripts === null) {
    const n = Object.keys(next.scripts).length;
    errors.push(`User scripts are off; ${n} ${n === 1 ? "script waits" : "scripts wait"}`);
  } else {
    for (const e of await reconcile(d.userScripts, next)) fail(e);
  }
  return { at, commit: src.commit, ok, errors };
}

/** same tells whether a registration already has the values that want sets. */
function same(got: Registered, want: Registration): boolean {
  const key = (r: Registered): string =>
    JSON.stringify([
      r.matches ?? [],
      r.excludeMatches ?? [],
      r.runAt ?? "document_idle",
      r.world ?? "USER_SCRIPT",
      r.worldId ?? "",
      (r.js ?? []).map((s) => [s.code ?? null, s.file ?? null]),
    ]);
  return key(got) === key(want);
}

/**
 * reconcile makes the registrations match the cache: it unregisters what the
 * cache lacks, registers what is missing, and updates each registration that
 * differs from the cache, whenever it fell behind. Each script has its own
 * call, so one failure is one error.
 */
async function reconcile(us: UserScriptsApi, cache: Cache): Promise<string[]> {
  const errors: string[] = [];
  const registered = new Map((await us.getScripts()).map((s) => [s.id, s]));
  for (const id of registered.keys()) {
    if (cache.scripts[id]) continue;
    try {
      await us.unregister({ ids: [id] });
    } catch (e) {
      errors.push(`unregister ${id}: ${message(e)}`);
    }
  }
  for (const [id, c] of Object.entries(cache.scripts)) {
    const want = registration(c);
    const got = registered.get(id);
    if (got && same(got, want)) continue;
    const isNew = got === undefined;
    try {
      if (isNew) await us.register([want]);
      else await us.update([want]);
    } catch (e) {
      errors.push(`${isNew ? "register" : "update"} ${id}: ${message(e)}`);
    }
  }
  return errors;
}

/**
 * loadCache checks a stored cache. A bad one gives an empty cache, so the
 * next sync fetches every file again.
 */
export function loadCache(v: unknown): Cache {
  if (v === null || typeof v !== "object") return emptyCache;
  const { commit, scripts } = v as Partial<Cache>;
  if (commit !== null && typeof commit !== "string") return emptyCache;
  if (scripts === null || typeof scripts !== "object" || Array.isArray(scripts)) return emptyCache;
  for (const [id, c] of Object.entries(scripts as Record<string, Partial<Cached>>)) {
    const e = c?.entry;
    if (typeof c?.code !== "string" || e?.id !== id || typeof e.sha256 !== "string") {
      return emptyCache;
    }
    if (!Array.isArray(e.matches) || !Array.isArray(e.excludeMatches)) return emptyCache;
  }
  return { commit: commit ?? null, scripts: scripts as Record<string, Cached> };
}
