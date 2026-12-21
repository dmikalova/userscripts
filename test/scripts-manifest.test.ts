import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { parseManifest } from "../src/manifest.ts";

/** scripts/manifest.json is the manifest that the extension syncs, so it must be current. */
const parsed = parseManifest(JSON.parse(readFileSync("scripts/manifest.json", "utf8")));

describe("scripts/manifest.json", () => {
  test("parses with no error", () => {
    expect(parsed.ok && parsed.errors).toEqual([]);
  });

  test.each(parsed.ok ? parsed.entries : [])("$file has a current sha256", (e) => {
    const got = createHash("sha256")
      .update(readFileSync(`scripts/${e.file}`))
      .digest("hex");
    expect(got, `${e.file} changed: run vp run manifest`).toBe(e.sha256);
  });
});
