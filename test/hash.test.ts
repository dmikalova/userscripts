import { createHash } from "node:crypto";
import { describe, expect, test } from "vite-plus/test";
import { withHashes } from "../scripts/hash.ts";

const text = `{
  "version": 1,
  "scripts": [
    { "id": "a", "file": "a.js", "sha256": "", "matches": ["https://a.com/*"] },
    {
      "id": "b",
      "file": "b.js",
      "sha256": "${"0".repeat(64)}",
      "matches": ["https://b.com/*"]
    }
  ]
}
`;

const files: Record<string, string> = { "a.js": "a();\n", "b.js": "b();\n" };
const read = (f: string): string => {
  const s = files[f];
  if (s === undefined) throw new Error(`no ${f}`);
  return s;
};
const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

describe("withHashes", () => {
  test("sets the hash of each file and keeps the layout", () => {
    expect(withHashes(text, read)).toBe(
      text
        .replace('"sha256": ""', `"sha256": "${sha("a();\n")}"`)
        .replace("0".repeat(64), sha("b();\n")),
    );
  });

  test("gives the same text when the hashes are current", () => {
    const once = withHashes(text, read);
    expect(withHashes(once, read)).toBe(once);
  });

  test("rejects a file name with a path", () => {
    expect(() => withHashes(text.replace('"a.js"', '"../a.js"'), read)).toThrow(/file/);
  });

  test("rejects an entry with no sha256 field", () => {
    expect(() => withHashes(text.replace('"sha256": "", ', ""), read)).toThrow(/sha256/);
  });

  test("a missing file throws", () => {
    expect(() => withHashes(text.replace('"b.js"', '"c.js"'), read)).toThrow(/c\.js/);
  });
});
