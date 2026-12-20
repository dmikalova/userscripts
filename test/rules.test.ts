import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";

/** The rules of AGENTS.md that a grep of src/ can check. */
const files = readdirSync("src").filter((f) => /\.(ts|html)$/.test(f));

describe("src", () => {
  test.each(files.filter((f) => f !== "browser.ts"))("%s does not call chrome.*", (f) => {
    expect(readFileSync(`src/${f}`, "utf8")).not.toMatch(/\bchrome\./);
  });

  test.each(files)("%s has no eval, new Function or innerHTML", (f) => {
    expect(readFileSync(`src/${f}`, "utf8")).not.toMatch(/\beval\s*\(|new\s+Function|innerHTML/);
  });

  test.each(files.filter((f) => f.endsWith(".html")))("%s loads no remote script", (f) => {
    const html = readFileSync(`src/${f}`, "utf8");
    for (const m of html.matchAll(/<script\b[^>]*>/g)) {
      expect(m[0]).toMatch(/src="[a-z]+\.js"/);
    }
    expect(html).not.toMatch(/\sstyle=|\son[a-z]+=/);
  });
});
