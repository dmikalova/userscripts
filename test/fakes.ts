/** Fakes for the side effects of a sync: fetch, the cache and userScripts. */
import type { Fetch } from "../src/source.ts";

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
