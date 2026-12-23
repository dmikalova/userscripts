import { describe, expect, test } from "vite-plus/test";
import { diff, isMatchPattern, matchesPattern, parseManifest } from "../src/manifest.ts";
import type { Entry } from "../src/manifest.ts";

const hash = "a".repeat(64);

function raw(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "hello",
    file: "hello.js",
    sha256: hash,
    matches: ["https://example.com/*"],
    ...over,
  };
}

function entry(over: Partial<Entry> = {}): Entry {
  return {
    id: "hello",
    file: "hello.js",
    sha256: hash,
    matches: ["https://example.com/*"],
    excludeMatches: [],
    runAt: "document_idle",
    world: "USER_SCRIPT",
    ...over,
  };
}

/** one parses a manifest with one entry and gives its errors. */
function one(e: unknown): string[] {
  const r = parseManifest({ version: 1, scripts: [e] });
  if (!r.ok) throw new Error(r.error);
  expect(r.entries).toEqual([]);
  return r.errors;
}

describe("parseManifest", () => {
  test("a good entry gets its defaults", () => {
    expect(parseManifest({ version: 1, scripts: [raw()] })).toEqual({
      ok: true,
      entries: [entry()],
      errors: [],
    });
  });

  test("keeps every optional field", () => {
    const r = parseManifest({
      version: 1,
      scripts: [
        raw({
          excludeMatches: ["https://example.com/x/*"],
          runAt: "document_start",
          world: "MAIN",
          schedule: { every: "2h", url: "https://example.com/a" },
        }),
      ],
    });
    expect(r).toEqual({
      ok: true,
      errors: [],
      entries: [
        entry({
          excludeMatches: ["https://example.com/x/*"],
          runAt: "document_start",
          world: "MAIN",
          schedule: { every: "2h", minutes: 120, url: "https://example.com/a" },
        }),
      ],
    });
  });

  test("an empty list is fine", () => {
    expect(parseManifest({ version: 1, scripts: [] })).toEqual({
      ok: true,
      entries: [],
      errors: [],
    });
  });

  test.each([
    ["not an object", null],
    ["an array", []],
    ["a string", "x"],
    ["no version", { scripts: [] }],
    ["version 2", { version: 2, scripts: [] }],
    ["version as text", { version: "1", scripts: [] }],
    ["no scripts", { version: 1 }],
    ["scripts not an array", { version: 1, scripts: {} }],
    ["an unknown field", { version: 1, scripts: [], extra: true }],
    ["too many scripts", { version: 1, scripts: Array.from({ length: 101 }, () => raw()) }],
  ])("a bad top level (%s) loads nothing", (_, v) => {
    const r = parseManifest(v);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/\w/);
  });

  test.each([
    ["not an object", "x", /not an object/],
    ["an unknown field", raw({ code: "x" }), /unknown field "code"/],
    ["no id", raw({ id: undefined }), /id/],
    ["id with upper case", raw({ id: "Hello" }), /id/],
    ["id starting with -", raw({ id: "-a" }), /id/],
    ["id too long", raw({ id: "a".repeat(64) }), /id/],
    ["id with /", raw({ id: "a/b" }), /id/],
    ["no file", raw({ file: undefined }), /file/],
    ["file with a path", raw({ file: "a/hello.js" }), /file/],
    ["file with ..", raw({ file: "../hello.js" }), /file/],
    ["file not .js", raw({ file: "hello.ts" }), /file/],
    ["file starting with .", raw({ file: ".hello.js" }), /file/],
    ["sha256 upper case", raw({ sha256: "A".repeat(64) }), /sha256/],
    ["sha256 short", raw({ sha256: "a".repeat(63) }), /sha256/],
    ["sha256 not text", raw({ sha256: 1 }), /sha256/],
    ["no matches", raw({ matches: undefined }), /matches/],
    ["empty matches", raw({ matches: [] }), /matches/],
    ["matches not text", raw({ matches: "https://example.com/*" }), /matches/],
    ["a bad match", raw({ matches: ["example.com"] }), /matches\[0\] is not a match pattern/],
    ["too many matches", raw({ matches: Array(51).fill("https://a.com/*") }), /matches/],
    ["a bad excludeMatches", raw({ excludeMatches: ["http://"] }), /excludeMatches\[0\]/],
    ["excludeMatches not a list", raw({ excludeMatches: "x" }), /excludeMatches/],
    ["a bad runAt", raw({ runAt: "document_load" }), /runAt/],
    ["a bad world", raw({ world: "ISOLATED" }), /world/],
    ["schedule not an object", raw({ schedule: "1h" }), /schedule/],
    [
      "a schedule field",
      raw({ schedule: { every: "1h", url: "https://example.com/", tab: 1 } }),
      /schedule: unknown field "tab"/,
    ],
    ["schedule under 15m", raw({ schedule: { every: "14m", url: "https://example.com/" } }), /15/],
    ["schedule 0h", raw({ schedule: { every: "0h", url: "https://example.com/" } }), /every/],
    ["schedule in s", raw({ schedule: { every: "900s", url: "https://example.com/" } }), /every/],
    ["schedule no url", raw({ schedule: { every: "1h" } }), /schedule.url/],
    [
      "schedule url http",
      raw({ schedule: { every: "1h", url: "http://example.com/" }, matches: ["*://*/*"] }),
      /https/,
    ],
    [
      "schedule url not matched",
      raw({ schedule: { every: "1h", url: "https://other.com/" } }),
      /not matched/,
    ],
    [
      "schedule url excluded",
      raw({
        excludeMatches: ["https://example.com/x*"],
        schedule: { every: "1h", url: "https://example.com/x" },
      }),
      /excluded/,
    ],
  ])("skips an entry with %s", (_, e, error) => {
    const errors = one(e);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^scripts\[0\]/);
    expect(errors[0]).toMatch(error);
  });

  test("a bad entry is skipped and the others load", () => {
    const r = parseManifest({
      version: 1,
      scripts: [raw({ id: "a" }), raw({ id: "b", matches: ["nope"] }), raw({ id: "c" })],
    });
    expect(r).toEqual({
      ok: true,
      entries: [entry({ id: "a" }), entry({ id: "c" })],
      errors: ['scripts[1] "b": matches[0] is not a match pattern'],
    });
  });

  test("the first of a duplicate id wins", () => {
    const r = parseManifest({
      version: 1,
      scripts: [raw(), raw({ file: "b.js" }), raw({ file: "c.js" })],
    });
    expect(r.ok && r.entries).toEqual([entry()]);
    expect(r.ok && r.errors).toEqual([
      'scripts[1] "hello": duplicate id',
      'scripts[2] "hello": duplicate id',
    ]);
  });

  test("errors quote at most 64 characters of a value", () => {
    const [error] = one(raw({ matches: ["x".repeat(500)] }));
    expect(error).not.toContain("x".repeat(65));
    const [idError] = one(raw({ id: "Y".repeat(500) }));
    expect(idError).not.toContain("Y".repeat(65));
  });
});

describe("isMatchPattern", () => {
  test.each([
    "<all_urls>",
    "https://example.com/*",
    "http://localhost/*",
    "http://localhost:8080/*",
    "*://*/*",
    "https://*.example.com/a/b*",
    "file:///home/*",
    "https://example.com/",
  ])("accepts %s", (p) => {
    expect(isMatchPattern(p)).toBe(true);
  });

  test.each([
    "",
    "example.com",
    "https://example.com",
    "ftp://example.com/*",
    "https:///*",
    "https://ex*ample.com/*",
    "https://*example.com/*",
    "https://example.com:x/*",
    "javascript://x/*",
    "https://exa mple.com/*",
    "https://user@example.com/*",
  ])("rejects %j", (p) => {
    expect(isMatchPattern(p)).toBe(false);
  });
});

describe("matchesPattern", () => {
  test.each([
    ["<all_urls>", "https://a.com/x", true],
    ["https://example.com/*", "https://example.com/a?b", true],
    ["https://example.com/*", "http://example.com/a", false],
    ["*://example.com/*", "http://example.com/a", true],
    ["*://example.com/*", "file:///a", false],
    ["https://*.example.com/*", "https://example.com/", true],
    ["https://*.example.com/*", "https://a.b.example.com/", true],
    ["https://*.example.com/*", "https://badexample.com/", false],
    ["https://example.com/a*", "https://example.com/abc", true],
    ["https://example.com/a*", "https://example.com/b", false],
    ["https://example.com/a.b", "https://example.com/aXb", false],
    ["http://localhost/*", "http://localhost:8080/", true],
    ["http://localhost:8080/*", "http://localhost:9000/", false],
    ["https://*/*", "https://anything.org/x", true],
  ])("%s on %s is %s", (p, url, want) => {
    expect(matchesPattern(p, url)).toBe(want);
  });

  test("a bad URL matches nothing", () => {
    expect(matchesPattern("<all_urls>", "not a url")).toBe(false);
  });
});

describe("diff", () => {
  const a = entry({ id: "a" });
  const b = entry({ id: "b" });
  const c = entry({ id: "c" });

  test("added, removed and unchanged", () => {
    expect(diff([a, b], [b, c])).toEqual({
      added: [c],
      changed: [],
      removed: [a],
      unchanged: [b],
    });
  });

  test.each([
    ["sha256", { sha256: "b".repeat(64) }],
    ["file", { file: "other.js" }],
    ["matches", { matches: ["https://other.com/*"] }],
    ["excludeMatches", { excludeMatches: ["https://example.com/x"] }],
    ["runAt", { runAt: "document_start" as const }],
    ["world", { world: "MAIN" as const }],
    ["schedule", { schedule: { every: "1h", minutes: 60, url: "https://example.com/" } }],
  ])("changed by %s", (_, over) => {
    const next = { ...a, ...over };
    expect(diff([a], [next])).toEqual({ added: [], changed: [next], removed: [], unchanged: [] });
  });

  test("keeps the order of next and does not change the input", () => {
    const cached = [a, b, c];
    const next = [c, entry({ id: "d" }), a];
    const before = structuredClone(cached);
    const d = diff(cached, next);
    expect(d.unchanged).toEqual([c, a]);
    expect(d.added.map((e) => e.id)).toEqual(["d"]);
    expect(cached).toEqual(before);
  });
});
