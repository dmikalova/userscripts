/**
 * The popup shows the last sync, the scripts and whether each can run, and
 * runs "Sync now". Text from the manifest goes in with textContent only.
 */
import { extension, permissions, storage, userScriptsAvailable } from "./browser.ts";
import { byId, showUserScripts } from "./page.ts";
import { load } from "./settings.ts";
import { lastSyncText, neededOrigins, scriptLines } from "./status.ts";
import { loadCache } from "./sync.ts";
import type { LastSync } from "./sync.ts";

const syncNow = byId<HTMLButtonElement>("sync-now");
const syncStatus = byId("sync-status");
const grant = byId<HTMLButtonElement>("grant-access");

/** missing holds the origins to ask for, so the click handler has them at once. */
let missing: string[] = [];

function isLastSync(v: unknown): v is LastSync {
  if (v === null || typeof v !== "object") return false;
  const l = v as Partial<LastSync>;
  return typeof l.at === "string" && typeof l.ok === "boolean" && Array.isArray(l.errors);
}

/** list fills a list with one item per text. */
function list(ul: HTMLElement, items: string[]): void {
  ul.replaceChildren(
    ...items.map((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      return li;
    }),
  );
}

function showLastSync(last: LastSync | null): void {
  const [state = "", commit] = lastSyncText(last, (d) => d.toLocaleString());
  byId("sync-state").textContent = state;
  byId("sync-commit").textContent = commit ?? "";
  byId("sync-commit").hidden = commit === undefined;
  byId("sync-ok").hidden = last === null || !last.ok;
  const errors = byId("sync-errors");
  list(errors, last?.errors ?? []);
  errors.hidden = (last?.errors.length ?? 0) === 0;
}

async function showScripts(): Promise<void> {
  const cache = loadCache((await storage.get("cache")).cache);
  const wanted = neededOrigins(cache);
  const held = await Promise.all(wanted.map((o) => permissions.contains([o])));
  missing = wanted.filter((_, i) => !held[i]);
  const lines = scriptLines(cache, userScriptsAvailable(), new Set(missing));
  const ul = byId("scripts");
  ul.replaceChildren(
    ...lines.map(({ id, note }) => {
      const li = document.createElement("li");
      li.textContent = id;
      if (note) {
        const span = document.createElement("span");
        span.className = "hint";
        span.textContent = `(${note})`;
        li.append(" ", span);
      }
      return li;
    }),
  );
  ul.hidden = lines.length === 0;
  byId("no-scripts").hidden = lines.length > 0;
  list(byId("access-origins"), missing);
  byId("access").hidden = missing.length === 0;
}

async function refresh(): Promise<void> {
  const got = await storage.get("lastSync");
  showLastSync(isLastSync(got.lastSync) ? got.lastSync : null);
  await showScripts();
}

async function onSyncNow(): Promise<void> {
  syncNow.disabled = true;
  syncStatus.textContent = "Syncing…";
  try {
    const last = await extension.sendMessage({ type: "sync" });
    if (!isLastSync(last)) throw new Error("no answer");
    showLastSync(last);
    syncStatus.textContent = last.ok ? "Sync done" : "Sync done with errors";
  } catch {
    syncStatus.textContent = "Sync failed: the worker did not answer";
  }
  await showScripts();
  syncNow.disabled = false;
}

function onGrant(): void {
  // The request must start in the click handler, before any await.
  const asked = permissions.request(missing);
  grant.disabled = true;
  void asked
    .catch(() => false)
    .then(async (ok) => {
      syncStatus.textContent = ok ? "Access granted" : "Access not granted";
      await showScripts();
      grant.disabled = false;
    });
}

async function main(): Promise<void> {
  showUserScripts();
  byId("open-options").addEventListener("click", () => {
    void extension.openOptions();
  });
  syncNow.addEventListener("click", () => void onSyncNow());
  grant.addEventListener("click", onGrant);
  storage.onChanged((keys) => {
    if (keys.includes("lastSync") || keys.includes("cache")) void refresh();
  });
  const s = await load();
  byId("source").textContent = s.sourceUrl
    ? `Source: ${s.sourceUrl}`
    : "No source URL. Set one in the options.";
  syncNow.disabled = s.sourceUrl === null;
  await refresh();
}

void main();
