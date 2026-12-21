/**
 * Access maps the match patterns of the scripts to the host permissions
 * that the extension asks for. A script runs on a page only when the
 * extension holds the host. The manifest declares https://*\/* and
 * http://localhost/* as optional, so only parts of those can be asked for;
 * other http hosts and file URLs cannot.
 */

const patternRe = /^(\*|https?|file):\/\/([^/:]*)(?::[^/]*)?\//;

/** originsFor gives the origin patterns to ask for, without duplicates. */
export function originsFor(patterns: string[]): string[] {
  const out = new Set<string>();
  for (const p of patterns) {
    if (p === "<all_urls>") {
      out.add("https://*/*");
      continue;
    }
    const m = patternRe.exec(p);
    if (!m) continue;
    const [, scheme, host = ""] = m;
    if (scheme === "https" || scheme === "*") out.add(`https://${host}/*`);
    if ((scheme === "http" || scheme === "*") && host === "localhost") {
      out.add("http://localhost/*");
    }
  }
  return [...out];
}
