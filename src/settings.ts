/**
 * Settings are the user's choices, stored under the key "settings" in the
 * local storage of the extension. Each check here is pure, so the tests and
 * both pages share it.
 */
import { storage } from "./browser.ts";

export type Settings = {
  /** sourceUrl is the URL of the script manifest. It has no default. */
  sourceUrl: string | null;
  syncMinutes: number;
  schedulesPaused: boolean;
};

export type Check<T> = { ok: true; value: T } | { ok: false; error: string };

export const defaults: Settings = { sourceUrl: null, syncMinutes: 30, schedulesPaused: false };

export const minMinutes = 15;
export const maxMinutes = 1440;

const key = "settings";

/** fixedHosts are in the host_permissions of manifest.json. */
const fixedHosts = new Set(["raw.githubusercontent.com", "api.github.com", "login.keyforge.cards"]);

/**
 * checkSourceUrl accepts an https URL, or an http URL on localhost for
 * tests, with no user name or password. Empty input means no source.
 */
export function checkSourceUrl(s: string): Check<URL | null> {
  const t = s.trim();
  if (t === "") return { ok: true, value: null };
  let url: URL;
  try {
    url = new URL(t);
  } catch {
    return { ok: false, error: "Enter a full URL that starts with https://." };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, error: "Remove the user name and password from the URL." };
  }
  if (url.protocol === "https:") return { ok: true, value: url };
  if (url.protocol === "http:" && url.hostname === "localhost") return { ok: true, value: url };
  return { ok: false, error: "Use an https:// URL. Only http://localhost is allowed for tests." };
}

/** checkSyncMinutes accepts a whole number of minutes from 15 to 1440. */
export function checkSyncMinutes(n: unknown): Check<number> {
  if (typeof n === "number" && Number.isInteger(n) && n >= minMinutes && n <= maxMinutes) {
    return { ok: true, value: n };
  }
  return {
    ok: false,
    error: `Enter a whole number of minutes from ${minMinutes} to ${maxMinutes}.`,
  };
}

/**
 * normalize turns a stored value into Settings. A bad field gets its
 * default, so a corrupt store never breaks the pages.
 */
export function normalize(v: unknown): Settings {
  const o =
    v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const url = typeof o.sourceUrl === "string" ? checkSourceUrl(o.sourceUrl) : undefined;
  const minutes = checkSyncMinutes(o.syncMinutes);
  return {
    sourceUrl: url?.ok && url.value ? url.value.href : defaults.sourceUrl,
    syncMinutes: minutes.ok ? minutes.value : defaults.syncMinutes,
    schedulesPaused:
      typeof o.schedulesPaused === "boolean" ? o.schedulesPaused : defaults.schedulesPaused,
  };
}

/**
 * needsPermission gives the origin pattern to request for a source URL, or
 * null when the manifest already grants the host. The worker needs it to
 * read a localhost server too, as that sends no CORS headers.
 */
export function needsPermission(url: URL): string | null {
  if (url.protocol === "http:" && url.hostname === "localhost") return "http://localhost/*";
  if (fixedHosts.has(url.hostname)) return null;
  return `https://${url.hostname}/*`;
}

export async function load(): Promise<Settings> {
  const got = await storage.get(key);
  return normalize(got[key]);
}

export async function save(s: Settings): Promise<void> {
  await storage.set({ [key]: s });
}
