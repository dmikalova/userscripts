/**
 * Hash writes the sha256 of each script file into scripts/manifest.json
 * (vp run manifest). It edits the text, not the parsed value, so the layout
 * stays the same.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isFileName } from "../src/manifest.ts";

const shaField = /("sha256"\s*:\s*)"[^"\n]*"/g;

/**
 * withHashes sets the sha256 of each entry to the hash of read(file). It
 * expects one sha256 field per entry, in the order of the entries.
 */
export function withHashes(text: string, read: (file: string) => string | Uint8Array): string {
  const { scripts } = JSON.parse(text) as { scripts?: unknown };
  if (!Array.isArray(scripts)) throw new Error("the manifest has no scripts list");
  const hashes = scripts.map((e: { file?: unknown }, i) => {
    if (typeof e.file !== "string" || !isFileName(e.file)) {
      throw new Error(`scripts[${i}]: file must be a .js file name with no path`);
    }
    return createHash("sha256").update(read(e.file)).digest("hex");
  });
  if ((text.match(shaField) ?? []).length !== hashes.length) {
    throw new Error("each entry needs one sha256 field (it may be empty)");
  }
  let i = 0;
  return text.replace(shaField, (_, head: string) => `${head}"${hashes[i++]}"`);
}

if (import.meta.main) {
  const path = "scripts/manifest.json";
  const text = readFileSync(path, "utf8");
  const out = withHashes(text, (f) => readFileSync(`scripts/${f}`));
  if (out !== text) writeFileSync(path, out);
  console.log(out === text ? "manifest: hashes are current" : "manifest: hashes written");
}
