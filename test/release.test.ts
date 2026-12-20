import { describe, expect, test } from "vite-plus/test";
import { checkVersion, setVersion } from "../scripts/version.ts";

const manifest = `{
  "manifest_version": 3,
  "name": "Userscripts",
  "version": "0.1.0",
  "permissions": ["storage", "tabs"]
}
`;

const pkg = `{
  "name": "userscripts",
  "version": "0.1.0",
  "devEngines": {
    "packageManager": { "name": "pnpm", "version": "12.29.0" }
  }
}
`;

describe("setVersion", () => {
  test("sets the top-level version and keeps the formatting", () => {
    expect(setVersion(manifest, "1.2.3")).toBe(manifest.replace('"0.1.0"', '"1.2.3"'));
  });

  test("leaves a nested version alone", () => {
    const out = setVersion(pkg, "2.0.0");
    expect(JSON.parse(out)).toEqual({
      ...JSON.parse(pkg),
      version: "2.0.0",
    });
    expect(out).toBe(pkg.replace('"0.1.0"', '"2.0.0"'));
  });

  test("fails without a top-level version", () => {
    expect(() => setVersion('{ "a": { "version": "1.0.0" } }\n', "1.2.3")).toThrow();
  });
});

describe("checkVersion", () => {
  test.each(["0.1.0", "1.2.3", "10.20.30"])("accepts %s", (v) => {
    expect(checkVersion(v)).toBe(true);
  });

  test.each(["", "1.2", "v1.2.3", "1.2.3-rc.1", "1.2.3\n", "a.b.c"])("rejects %j", (v) => {
    expect(checkVersion(v)).toBe(false);
  });
});
