/**
 * The options page edits the settings. It validates with settings.ts and
 * asks for the host permission of a source that is not on GitHub before it
 * saves.
 */
import { extension, permissions } from "./browser.ts";
import { byId, showUserScripts } from "./page.ts";
import { checkSourceUrl, checkSyncMinutes, load, needsPermission, save } from "./settings.ts";
import type { Settings } from "./settings.ts";

const form = byId<HTMLFormElement>("form");
const sourceUrl = byId<HTMLInputElement>("source-url");
const syncMinutes = byId<HTMLInputElement>("sync-minutes");
const schedulesPaused = byId<HTMLInputElement>("schedules-paused");
const status = byId("status");

function fill(s: Settings): void {
  sourceUrl.value = s.sourceUrl ?? "";
  syncMinutes.value = String(s.syncMinutes);
  schedulesPaused.checked = s.schedulesPaused;
}

/** mark shows or clears the error of a field. */
function mark(input: HTMLInputElement, error: string | null): void {
  const p = byId(`${input.id}-error`);
  p.textContent = error ?? "";
  p.hidden = error === null;
  if (error === null) input.removeAttribute("aria-invalid");
  else input.setAttribute("aria-invalid", "true");
}

function say(text: string, kind: "ok" | "error" | "pending"): void {
  status.textContent = text;
  status.className = kind;
}

/** submits counts the submits, so only the latest one saves. */
let submits = 0;

function onSubmit(e: SubmitEvent): void {
  e.preventDefault();
  const n = ++submits;
  const url = checkSourceUrl(sourceUrl.value);
  const minutes = checkSyncMinutes(
    syncMinutes.value.trim() === "" ? Number.NaN : Number(syncMinutes.value),
  );
  mark(sourceUrl, url.ok ? null : url.error);
  mark(syncMinutes, minutes.ok ? null : minutes.error);
  if (!url.ok || !minutes.ok) {
    say("Not saved. Fix the marked fields.", "error");
    (url.ok ? syncMinutes : sourceUrl).focus();
    return;
  }
  const s: Settings = {
    sourceUrl: url.value?.href ?? null,
    syncMinutes: minutes.value,
    schedulesPaused: schedulesPaused.checked,
  };
  // The request must start in the submit handler, before any await, so the
  // browser sees the user gesture.
  const origin = url.value ? needsPermission(url.value) : null;
  const granted = origin ? permissions.request([origin]) : Promise.resolve(true);
  say(origin ? `Waiting for permission to read ${origin}…` : "Saving…", "pending");
  void finish(n, s, origin, granted);
}

async function finish(
  n: number,
  s: Settings,
  origin: string | null,
  granted: Promise<boolean>,
): Promise<void> {
  let ok = false;
  try {
    ok = await granted;
  } catch {
    ok = false;
  }
  if (n !== submits) return;
  if (!ok) {
    say(`Not saved. The extension needs permission to read ${origin ?? "the source"}.`, "error");
    sourceUrl.focus();
    return;
  }
  try {
    await save(s);
  } catch {
    say("Not saved. The browser storage failed; try again.", "error");
    return;
  }
  fill(s);
  say("Saved", "ok");
}

async function main(): Promise<void> {
  showUserScripts();
  byId("ext-id").textContent = extension.id();
  byId("ext-version").textContent = extension.version();
  form.addEventListener("submit", onSubmit);
  fill(await load());
}

void main();
