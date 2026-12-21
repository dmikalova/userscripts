/**
 * Version sets the version in a JSON file with two-space indentation. It
 * edits the text, not the parsed value, so the formatting stays the same.
 */

/** checkVersion accepts a plain x.y.z version, the form Chrome allows. */
export const checkVersion = (v: string): boolean => /^\d+\.\d+\.\d+$/.test(v);

/** setVersion sets the top-level "version" field of json to v. */
export function setVersion(json: string, v: string): string {
  const out = json.replace(/^( {2}"version"\s*:\s*)"[^"\n]*"/m, `$1${JSON.stringify(v)}`);
  if ((JSON.parse(out) as { version?: unknown }).version !== v) {
    throw new Error("no top-level version field");
  }
  return out;
}
