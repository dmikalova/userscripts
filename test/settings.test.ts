import { describe, expect, test } from "vite-plus/test";
import {
  checkSourceUrl,
  checkSyncMinutes,
  defaults,
  needsPermission,
  normalize,
} from "../src/settings.ts";

describe("checkSourceUrl", () => {
  test.each([
    "https://raw.githubusercontent.com/o/r/main/scripts/manifest.json",
    "https://example.com/manifest.json",
    "http://localhost:8080/x",
    "http://localhost/manifest.json",
  ])("accepts %s", (s) => {
    const r = checkSourceUrl(s);
    expect(r.ok).toBe(true);
    expect(r.ok && r.value?.href).toBe(new URL(s).href);
  });

  test("trims the input", () => {
    const r = checkSourceUrl("  https://example.com/m.json \n");
    expect(r.ok && r.value?.href).toBe("https://example.com/m.json");
  });

  test.each(["", "   "])("empty input %j gives null", (s) => {
    expect(checkSourceUrl(s)).toEqual({ ok: true, value: null });
  });

  test.each([
    "http://example.com/manifest.json",
    "http://127.0.0.1:8080/x",
    "http://localhost.example.com/x",
    "ftp://example.com/x",
    "javascript:alert(1)",
    "data:text/plain,hi",
    "https://user:pass@example.com/x",
    "https://user@example.com/x",
    "not a url",
    "example.com/manifest.json",
  ])("rejects %s", (s) => {
    const r = checkSourceUrl(s);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/\w/);
  });
});

describe("checkSyncMinutes", () => {
  test.each([15, 30, 1440])("accepts %d", (n) => {
    expect(checkSyncMinutes(n)).toEqual({ ok: true, value: n });
  });

  test.each([14, 1441, 1.5, "30", Number.NaN, Infinity, null, undefined, -30])(
    "rejects %j",
    (n) => {
      expect(checkSyncMinutes(n).ok).toBe(false);
    },
  );
});

describe("normalize", () => {
  test("gives the defaults for junk", () => {
    for (const v of [undefined, null, 42, "x", [], { sourceUrl: 7 }]) {
      expect(normalize(v)).toEqual(defaults);
    }
  });

  test("defaults are no source, 30 minutes, not paused", () => {
    expect(defaults).toEqual({ sourceUrl: null, syncMinutes: 30, schedulesPaused: false });
  });

  test("keeps good values", () => {
    const s = {
      sourceUrl: "https://example.com/m.json",
      syncMinutes: 60,
      schedulesPaused: true,
    };
    expect(normalize(s)).toEqual(s);
  });

  test("drops each bad value to its default", () => {
    expect(
      normalize({
        sourceUrl: "http://example.com/m.json",
        syncMinutes: 5,
        schedulesPaused: "yes",
      }),
    ).toEqual(defaults);
  });

  test("keeps the good fields next to a bad one", () => {
    expect(normalize({ sourceUrl: "javascript:x", syncMinutes: 90 })).toEqual({
      ...defaults,
      syncMinutes: 90,
    });
  });
});

describe("needsPermission", () => {
  test.each([
    "https://raw.githubusercontent.com/o/r/main/m.json",
    "https://api.github.com/repos/o/r",
    "https://login.keyforge.cards/x",
  ])("needs none for %s", (s) => {
    expect(needsPermission(new URL(s))).toBeNull();
  });

  test.each(["http://localhost:8080/m.json", "http://localhost/m.json"])(
    "asks for localhost for %s",
    (s) => {
      expect(needsPermission(new URL(s))).toBe("http://localhost/*");
    },
  );

  test("asks for the origin of another host", () => {
    expect(needsPermission(new URL("https://example.com:8443/a/m.json"))).toBe(
      "https://example.com/*",
    );
  });
});
