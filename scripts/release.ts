/**
 * Release sets the version in manifest.json and package.json:
 *
 *   vp run release 1.2.3
 *
 * It makes no commit and no tag; it prints the commit message to use.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { checkVersion, setVersion } from "./version.ts";

const v = process.argv[2] ?? "";
if (!checkVersion(v)) {
  console.error("usage: vp run release <x.y.z>");
  process.exit(2);
}

for (const f of ["manifest.json", "package.json"]) {
  writeFileSync(f, setVersion(readFileSync(f, "utf8"), v));
}

console.log(`Set the version to ${v}. Commit with:\n\n  build: release userscripts ${v}`);
