/** Fakes for the side effects of a sync: fetch, the cache and userScripts. */
import type { Fetch } from "../src/source.ts";
import type { Cache, Deps, Registered, Registration, UserScriptsApi } from "../src/sync.ts";

export type Call = { url: string; init: RequestInit | undefined };

/** fakeFetch gives a fetch that answers with respond and records each call. */
export function fakeFetch(respond: (url: string, init?: RequestInit) => Promise<Response>): {
  f: Fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const f = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return respond(url, init);
  }) as Fetch;
  return { f, calls };
}

/** fakeCache keeps the sync cache in memory and counts the saves. */
export function fakeCache(initial: Cache = { commit: null, scripts: {} }): {
  cache: Deps["cache"];
  value: () => Cache;
  saves: () => number;
} {
  let value = structuredClone(initial);
  let saves = 0;
  return {
    cache: {
      load: async () => structuredClone(value),
      save: async (c) => {
        saves++;
        value = structuredClone(c);
      },
    },
    value: () => value,
    saves: () => saves,
  };
}

/** FakeUserScripts keeps registrations in a map and records each call. */
export class FakeUserScripts implements UserScriptsApi {
  scripts = new Map<string, Registration>();
  calls: string[] = [];
  /** failRegister makes register throw for these IDs. */
  failRegister = new Set<string>();
  /** failUpdate makes update throw for these IDs. */
  failUpdate = new Set<string>();

  async getScripts(): Promise<Registered[]> {
    return [...this.scripts.values()].map((s) => structuredClone(s));
  }

  async register(list: Registration[]): Promise<void> {
    for (const s of list) {
      this.calls.push(`register ${s.id}`);
      if (this.failRegister.has(s.id)) throw new Error(`bad pattern in ${s.id}`);
      if (this.scripts.has(s.id)) throw new Error(`duplicate id ${s.id}`);
      this.scripts.set(s.id, structuredClone(s));
    }
  }

  async update(list: Registration[]): Promise<void> {
    for (const s of list) {
      this.calls.push(`update ${s.id}`);
      if (this.failUpdate.has(s.id)) throw new Error(`cannot update ${s.id}`);
      if (!this.scripts.has(s.id)) throw new Error(`no script ${s.id}`);
      this.scripts.set(s.id, structuredClone(s));
    }
  }

  async unregister(filter: { ids: string[] }): Promise<void> {
    for (const id of filter.ids) {
      this.calls.push(`unregister ${id}`);
      this.scripts.delete(id);
    }
  }

  /** code gives the script code of a registration, after the prelude. */
  code(id: string): string | undefined {
    return this.scripts.get(id)?.js.at(-1)?.code;
  }
}
