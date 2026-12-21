import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { apiNote, readText, resolve } from "../src/source.ts";
import type { Fetch } from "../src/source.ts";

const sha = "0123456789abcdef0123456789abcdef01234567";
const raw = "https://raw.githubusercontent.com/me/repo/main/scripts/manifest.json";

type Call = { url: string; init: RequestInit | undefined };

/** fake gives a fetch that answers with respond and records each call. */
function fake(respond: (url: string, init?: RequestInit) => Promise<Response>): {
  f: Fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const f = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return respond(url, init);
  }) as Fetch;
  return { f, calls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("resolve", () => {
  test("pins a raw GitHub URL to the commit of its ref", async () => {
    const { f, calls } = fake(async () => new Response(`${sha}\n`));
    const s = await resolve(raw, f);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.github.com/repos/me/repo/commits/main");
    expect(calls[0]?.init).toMatchObject({
      headers: { Accept: "application/vnd.github.sha" },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
    });
    expect(s.commit).toBe(sha);
    expect(s.note).toBeNull();
    expect(s.cache).toBe("default");
    expect(s.manifestUrl).toBe(
      `https://raw.githubusercontent.com/me/repo/${sha}/scripts/manifest.json`,
    );
    expect(s.fileUrl("hello.js")).toBe(
      `https://raw.githubusercontent.com/me/repo/${sha}/scripts/hello.js`,
    );
  });

  test("a 40-hex ref is the commit, with no API call", async () => {
    const { f, calls } = fake(async () => new Response("x"));
    const s = await resolve(raw.replace("/main/", `/${sha}/`), f);
    expect(calls).toEqual([]);
    expect(s.commit).toBe(sha);
    expect(s.cache).toBe("default");
  });

  test.each([
    ["a 403", async () => new Response("rate limited", { status: 403 })],
    ["a 404", async () => new Response("", { status: 404 })],
    ["a network error", async () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a bad body", async () => new Response("<html>")],
    ["an upper-case SHA", async () => new Response(sha.toUpperCase())],
  ])("falls back to the branch on %s", async (_, respond) => {
    const { f } = fake(respond);
    const s = await resolve(raw, f);
    expect(s).toMatchObject({ commit: null, note: apiNote, cache: "no-store", manifestUrl: raw });
    expect(s.fileUrl("hello.js")).toBe(
      "https://raw.githubusercontent.com/me/repo/main/scripts/hello.js",
    );
  });

  test("falls back to the branch after a 10 s timeout", async () => {
    vi.useFakeTimers();
    const { f } = fake(
      (_, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const p = resolve(raw, f);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await p).toMatchObject({ commit: null, note: apiNote, cache: "no-store" });
  });

  test.each([
    "https://example.com/u/manifest.json",
    "http://localhost:8080/scripts/manifest.json",
    "https://raw.githubusercontent.com/me/repo/manifest.json",
  ])("passes %s through", async (url) => {
    const { f, calls } = fake(async () => new Response(sha));
    const s = await resolve(url, f);
    expect(calls).toEqual([]);
    expect(s).toMatchObject({ commit: null, note: null, cache: "no-store", manifestUrl: url });
    expect(s.fileUrl("a.js")).toBe(new URL("a.js", url).href);
  });

  test("drops the query and hash of a raw GitHub URL", async () => {
    const { f } = fake(async () => new Response(sha));
    const s = await resolve(`${raw}?token=x#y`, f);
    expect(s.manifestUrl).not.toMatch(/token|#/);
  });

  test("a file name cannot leave the folder of the manifest", async () => {
    const { f } = fake(async () => new Response(sha));
    const s = await resolve(raw, f);
    expect(() => s.fileUrl("../x.js")).toThrow();
    expect(() => s.fileUrl("https://evil.example/x.js")).toThrow();
  });
});

describe("readText", () => {
  test("reads the body with safe fetch options", async () => {
    const { f, calls } = fake(async () => new Response("hi"));
    expect(await readText("https://a.com/x", "no-store", f, 10)).toBe("hi");
    expect(calls[0]?.init).toMatchObject({
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    });
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("keeps a byte order mark, so the hash sees the same bytes", async () => {
    const { f } = fake(async () => new Response("﻿x"));
    expect(await readText("https://a.com/x", "default", f, 10)).toBe("﻿x");
  });

  test("throws on a non-2xx status", async () => {
    const { f } = fake(async () => new Response("no", { status: 404 }));
    await expect(readText("https://a.com/x", "default", f, 10)).rejects.toThrow(/404/);
  });

  test("throws over the size cap", async () => {
    const { f } = fake(async () => new Response("x".repeat(11)));
    await expect(readText("https://a.com/x", "default", f, 10)).rejects.toThrow(/10 bytes/);
  });

  test("allows a body of exactly the cap", async () => {
    const { f } = fake(async () => new Response("x".repeat(10)));
    expect(await readText("https://a.com/x", "default", f, 10)).toHaveLength(10);
  });

  test("aborts after 30 s", async () => {
    vi.useFakeTimers();
    const { f } = fake(
      (_, init) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const p = readText("https://a.com/x", "default", f, 10);
    const check = expect(p).rejects.toThrow(/aborted|timed out/);
    await vi.advanceTimersByTimeAsync(30_000);
    await check;
  });

  test("the timeout covers a body that stalls", async () => {
    vi.useFakeTimers();
    const { f } = fake(async (_, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode("x"));
          init?.signal?.addEventListener("abort", () => c.error(new Error("aborted")));
        },
      });
      return new Response(body);
    });
    const p = readText("https://a.com/x", "default", f, 10);
    const check = expect(p).rejects.toThrow(/aborted/);
    await vi.advanceTimersByTimeAsync(30_000);
    await check;
  });
});
