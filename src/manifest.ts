/**
 * Manifest parses and checks scripts/manifest.json (version 1, as in ADR
 * 0001) and diffs two sets of entries. Everything here is pure.
 */

export type RunAt = "document_start" | "document_end" | "document_idle";
export type World = "USER_SCRIPT" | "MAIN";
export type Schedule = { every: string; minutes: number; url: string };
export type Entry = {
  id: string;
  file: string;
  sha256: string;
  matches: string[];
  excludeMatches: string[];
  runAt: RunAt;
  world: World;
  schedule?: Schedule;
};
export type Parsed =
  | { ok: true; entries: Entry[]; errors: string[] }
  | { ok: false; error: string };
export type Diff = { added: Entry[]; changed: Entry[]; removed: Entry[]; unchanged: Entry[] };

export const maxScripts = 100;
const maxPatterns = 50;
const minScheduleMinutes = 15;

const idRe = /^[a-z0-9][a-z0-9-]{0,62}$/;
const fileRe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.js$/;
const shaRe = /^[0-9a-f]{64}$/;
const everyRe = /^([1-9][0-9]{0,4})(m|h|d)$/;
const runAts: readonly RunAt[] = ["document_start", "document_end", "document_idle"];
const worlds: readonly World[] = ["USER_SCRIPT", "MAIN"];
const entryFields = new Set([
  "id",
  "file",
  "sha256",
  "matches",
  "excludeMatches",
  "runAt",
  "world",
  "schedule",
]);
const unitMinutes = { m: 1, h: 60, d: 1440 } as const;

/** quote shows at most 64 characters of a manifest value in an error. */
function quote(v: unknown): string {
  const s = typeof v === "string" ? v : String(JSON.stringify(v));
  return JSON.stringify(s.length > 64 ? `${s.slice(0, 64)}…` : s);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** unknownField gives the first key of o that is not in fields. */
function unknownField(o: Record<string, unknown>, fields: Set<string>): string | undefined {
  return Object.keys(o).find((k) => !fields.has(k));
}

/*
 * A match pattern is <all_urls> or <scheme>://<host><path>, as in
 * the "Match patterns" page of the Chrome extension docs.
 */
const patternRe =
  /^(\*|https?|file):\/\/(\*|(?:\*\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?(?::(\*|[0-9]{1,5}))?(\/\S*)$/;

type Pattern = { scheme: string; host: string; port: string | undefined; path: string };

function parsePattern(p: string): Pattern | null {
  const m = patternRe.exec(p);
  if (!m) return null;
  const [, scheme = "", host = "", port, path = "/"] = m;
  if ((scheme === "file") !== (host === "")) return null;
  if (scheme === "file" && port !== undefined) return null;
  return { scheme, host: host.toLowerCase(), port, path };
}

/** isFileName accepts a bare .js file name: no path, no "..". */
export const isFileName = (f: string): boolean => fileRe.test(f);

export function isMatchPattern(p: string): boolean {
  return p === "<all_urls>" || parsePattern(p) !== null;
}

/** glob turns a pattern path, where only * is special, into a RegExp. */
function glob(path: string): RegExp {
  const body = path
    .split("*")
    .map((s) => s.replace(/[\\^$.+?()[\]{}|]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}$`);
}

/** matchesPattern tells whether a URL is matched by a match pattern. */
export function matchesPattern(p: string, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const scheme = u.protocol.slice(0, -1);
  if (p === "<all_urls>") return ["http", "https", "file"].includes(scheme);
  const pat = parsePattern(p);
  if (!pat) return false;
  if (pat.scheme === "*" ? scheme !== "http" && scheme !== "https" : pat.scheme !== scheme) {
    return false;
  }
  const host = u.hostname.toLowerCase();
  if (pat.host.startsWith("*.")) {
    const domain = pat.host.slice(2);
    if (host !== domain && !host.endsWith(`.${domain}`)) return false;
  } else if (pat.host !== "*" && pat.host !== host) {
    return false;
  }
  if (pat.port !== undefined && pat.port !== "*") {
    const port = u.port || (scheme === "https" ? "443" : scheme === "http" ? "80" : "");
    if (port !== pat.port) return false;
  }
  return glob(pat.path).test(u.pathname + u.search);
}

/** patterns checks a list of match patterns and gives an error or the list. */
function patterns(v: unknown, name: string, min: number): string[] | string {
  if (!Array.isArray(v) || v.length < min || v.length > maxPatterns) {
    return `${name} must be a list of ${min} to ${maxPatterns} match patterns`;
  }
  for (const [i, p] of v.entries()) {
    if (typeof p !== "string" || !isMatchPattern(p)) return `${name}[${i}] is not a match pattern`;
  }
  return v as string[];
}

function schedule(v: unknown, matches: string[], excludes: string[]): Schedule | string {
  if (!isObject(v)) return "schedule must be an object with every and url";
  const extra = unknownField(v, new Set(["every", "url"]));
  if (extra !== undefined) return `schedule: unknown field ${quote(extra)}`;
  const m = typeof v.every === "string" ? everyRe.exec(v.every) : null;
  if (!m) return `schedule.every must be like 30m, 2h or 1d, not ${quote(v.every)}`;
  const minutes = Number(m[1]) * unitMinutes[m[2] as keyof typeof unitMinutes];
  if (minutes < minScheduleMinutes) {
    return `schedule.every must be at least ${minScheduleMinutes}m, not ${quote(v.every)}`;
  }
  const url = v.url;
  let parsed: URL | null = null;
  try {
    parsed = typeof url === "string" ? new URL(url) : null;
  } catch {
    parsed = null;
  }
  if (typeof url !== "string" || parsed?.protocol !== "https:") {
    return `schedule.url must be an https URL, not ${quote(url)}`;
  }
  if (!matches.some((p) => matchesPattern(p, url))) {
    return "schedule.url is not matched by matches";
  }
  if (excludes.some((p) => matchesPattern(p, url))) {
    return "schedule.url is excluded by excludeMatches";
  }
  return { every: v.every as string, minutes, url };
}

/** parseEntry checks one entry and gives it with its defaults, or an error. */
function parseEntry(v: Record<string, unknown>): Entry | string {
  const extra = unknownField(v, entryFields);
  if (extra !== undefined) return `unknown field ${quote(extra)}`;
  if (typeof v.id !== "string" || !idRe.test(v.id)) {
    return `id must match ${idRe.source}, not ${quote(v.id)}`;
  }
  if (typeof v.file !== "string" || !fileRe.test(v.file)) {
    return `file must be a .js file name with no path, not ${quote(v.file)}`;
  }
  if (typeof v.sha256 !== "string" || !shaRe.test(v.sha256)) {
    return "sha256 must be 64 lowercase hex characters";
  }
  const matches = patterns(v.matches, "matches", 1);
  if (typeof matches === "string") return matches;
  const excludeMatches =
    v.excludeMatches === undefined ? [] : patterns(v.excludeMatches, "excludeMatches", 0);
  if (typeof excludeMatches === "string") return excludeMatches;
  const runAt = v.runAt ?? "document_idle";
  if (!runAts.includes(runAt as RunAt)) {
    return `runAt must be one of ${runAts.join(", ")}, not ${quote(runAt)}`;
  }
  const world = v.world ?? "USER_SCRIPT";
  if (!worlds.includes(world as World)) {
    return `world must be USER_SCRIPT or MAIN, not ${quote(world)}`;
  }
  const e: Entry = {
    id: v.id,
    file: v.file,
    sha256: v.sha256,
    matches: [...matches],
    excludeMatches: [...excludeMatches],
    runAt: runAt as RunAt,
    world: world as World,
  };
  if (v.schedule !== undefined) {
    const s = schedule(v.schedule, e.matches, e.excludeMatches);
    if (typeof s === "string") return s;
    e.schedule = s;
  }
  return e;
}

/**
 * parseManifest checks a parsed manifest.json. A bad top level loads
 * nothing; a bad entry is skipped and reported, and the others load.
 */
export function parseManifest(json: unknown): Parsed {
  if (!isObject(json)) return { ok: false, error: "The manifest is not a JSON object." };
  const extra = unknownField(json, new Set(["version", "scripts"]));
  if (extra !== undefined)
    return { ok: false, error: `The manifest has an unknown field ${quote(extra)}.` };
  if (json.version !== 1) {
    return { ok: false, error: `The manifest version must be 1, not ${quote(json.version)}.` };
  }
  if (!Array.isArray(json.scripts))
    return { ok: false, error: "The manifest scripts must be a list." };
  if (json.scripts.length > maxScripts) {
    return { ok: false, error: `The manifest has more than ${maxScripts} scripts.` };
  }
  const entries: Entry[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const [i, v] of (json.scripts as unknown[]).entries()) {
    const at =
      isObject(v) && typeof v.id === "string" ? `scripts[${i}] ${quote(v.id)}` : `scripts[${i}]`;
    if (!isObject(v)) {
      errors.push(`${at}: not an object`);
      continue;
    }
    const e = parseEntry(v);
    if (typeof e === "string") errors.push(`${at}: ${e}`);
    else if (seen.has(e.id)) errors.push(`${at}: duplicate id`);
    else {
      seen.add(e.id);
      entries.push(e);
    }
  }
  return { ok: true, entries, errors };
}

/** key gives the full value of an entry in a fixed field order. */
function key(e: Entry): string {
  return JSON.stringify([
    e.file,
    e.sha256,
    e.matches,
    e.excludeMatches,
    e.runAt,
    e.world,
    e.schedule ? [e.schedule.every, e.schedule.minutes, e.schedule.url] : null,
  ]);
}

/** diff compares by id; changed means any field differs. It keeps the order of next. */
export function diff(cached: Entry[], next: Entry[]): Diff {
  const old = new Map(cached.map((e) => [e.id, e]));
  const ids = new Set(next.map((e) => e.id));
  const d: Diff = { added: [], changed: [], removed: [], unchanged: [] };
  for (const e of next) {
    const was = old.get(e.id);
    if (!was) d.added.push(e);
    else if (key(was) !== key(e)) d.changed.push(e);
    else d.unchanged.push(e);
  }
  d.removed = cached.filter((e) => !ids.has(e.id));
  return d;
}
