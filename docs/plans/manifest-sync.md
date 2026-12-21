# Manifest format, sync and registration

Status: proposed (2026-12-21). Child task 2 of
`docs/plans/userscripts-loader.md` (capability `sync`). Roadmap item:
<https://app.notion.com/p/Sync-scripts-from-GitHub-and-register-them-with-chrome-userScripts-43d2f0924cdd81d0be17f24506ff46c8>

## Spec

### Objective

The worker reads the script manifest from the source URL in the options,
checks it, fetches the new and changed script files, checks each file
against its `sha256`, and registers the scripts with `chrome.userScripts`.
A push to the source repository reaches the browser at the next sync or at
"Sync now" in the popup, with no extension reload. The popup shows the last
sync: when, at which commit, and what went wrong.

This branch also merges `feat/userscripts-loader` (the parent plan). Main
already had a newer copy of that file, so the merge keeps main's text.

### Assumptions

1. **Injection needs host permission for the page.** A probe on den
   (Chromium 156, headless, 2026-12-21) showed that a registered user
   script did not run on `http://localhost:8765/` until the extension held
   `http://localhost/*`. It ran after `permissions.request` granted it.
   The parent plan does not cover this. Decision 1 below picks the fix.
2. **"Allow User Scripts" can be set in a headless test.** On
   `chrome://extensions/?id=<id>`,
   `chrome.developerPrivate.updateExtensionConfiguration({extensionId,
   userScriptsAccess: true})` turns it on (checked in the same probe).
   `Runtime.evaluate` with `userGesture: true` on an extension page
   lets `permissions.request` run, and headless Chromium grants it.
3. **A fetch from the worker to a host needs host permission too.** Without
   `http://localhost/*` the worker could not read a local server that sends
   no CORS headers. So a localhost source also needs the permission, and
   `needsPermission` must return `http://localhost/*` for it (today it
   returns null).
4. **`configureWorld` waits for the state bridge.** The stub prelude sends
   no messages, so this task does not call
   `userScripts.configureWorld`. Child task 5 adds it together with
   messaging. Each script still gets `worldId: <id>` now.
5. **A `MAIN` world script gets no prelude and no `worldId`.** `worldId`
   applies only to the `USER_SCRIPT` world, and the prelude is the state
   API, which `MAIN` does not get (parent plan).
6. **The ref in a raw GitHub URL is one path segment** (`main`, a tag, or
   a 40-hex SHA). A branch with a `/` in its name is read as ref plus
   path, and the commits API answers 404, so sync falls back to the branch
   URL. A 40-hex ref is used as the commit with no API call.

### Out of scope

- The real prelude (`userscripts.state`, `run`, `log`), `configureWorld`
  and `onUserScriptMessage`: child task 5.
- Schedule alarms and background tabs: child task 6. This task parses and
  stores `schedule` only.
- The account and token: child task 5.
- A GitHub token for a higher API limit.

### Manifest format (`src/manifest.ts`)

Version 1, as in the parent plan and ADR 0001. Each rule, and what breaks
on a bad value:

| Field            | Rule                                                         |
| ---------------- | ------------------------------------------------------------ |
| (top level)      | an object with `version` and `scripts` only                  |
| `version`        | exactly `1`                                                  |
| `scripts`        | an array, at most 100 entries                                |
| `id`             | `^[a-z0-9][a-z0-9-]{0,62}$`, unique in the manifest          |
| `file`           | `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.js$`, so no `/`, no `..` |
| `sha256`         | `^[0-9a-f]{64}$`                                             |
| `matches`        | 1 to 50 valid match patterns                                 |
| `excludeMatches` | optional, 0 to 50 valid match patterns, default `[]`         |
| `runAt`          | optional, `document_start`, `document_end`, `document_idle`  |
|                  | (default `document_idle`)                                    |
| `world`          | optional, `USER_SCRIPT` (default) or `MAIN`                  |
| `schedule`       | optional object with `every` and `url` only                  |
| `schedule.every` | `^[1-9][0-9]{0,4}(m\|h\|d)$`, at least 15 minutes            |
| `schedule.url`   | https, matched by one of `matches`, by no `excludeMatches`   |

- A bad top level (not an object, an unknown field, `version` not `1`,
  `scripts` not an array or too long) gives `{ok: false, error}`. Nothing
  loads, and the worker keeps the last good set.
- A bad entry (not an object, an unknown field, a missing or bad value) is
  skipped with an error like `scripts[2] "hello": matches[0] is not a
  match pattern`. The other entries load.
- A duplicate `id`: the first entry wins, each later one is skipped with
  an error.
- Error text quotes at most 64 characters of a manifest value.
- Match patterns: `<all_urls>`, or `<scheme>://<host><path>` where scheme
  is `*`, `http`, `https` or `file`; host is `*`, `*.<domain>` or a host
  name, with an optional `:<port>` (empty host only for `file`); path
  starts with `/`. `matchesPattern(pattern, url)` checks a URL against
  one, for the `schedule.url` rule.

```ts
export type RunAt = "document_start" | "document_end" | "document_idle";
export type World = "USER_SCRIPT" | "MAIN";
export type Entry = {
  id: string;
  file: string;
  sha256: string;
  matches: string[];
  excludeMatches: string[];
  runAt: RunAt;
  world: World;
  schedule?: { every: string; minutes: number; url: string };
};
export type Parsed =
  | { ok: true; entries: Entry[]; errors: string[] }
  | { ok: false; error: string };
export type Diff = { added: Entry[]; changed: Entry[]; removed: Entry[]; unchanged: Entry[] };

export function parseManifest(json: unknown): Parsed;
export function isMatchPattern(p: string): boolean;
export function matchesPattern(p: string, url: string): boolean;
/** diff by id; changed = any field differs, including sha256 and schedule. */
export function diff(cached: Entry[], next: Entry[]): Diff;
```

Entries come out with defaults filled in, so `diff` compares full values.
`diff` keeps the order of `next` and is pure.

### Source (`src/source.ts`)

```ts
export type Source = {
  commit: string | null; // the SHA, or null when not pinned
  manifestUrl: string;
  fileUrl(file: string): string;
  cache: RequestCache; // "default" at a SHA, else "no-store"
};
export type Fetch = typeof fetch;

/** resolve pins a raw GitHub URL to a commit; other URLs pass through. */
export async function resolve(sourceUrl: string, f: Fetch): Promise<Source>;
/** readText fetches with a size cap and a timeout. */
export async function readText(
  url: string,
  cache: RequestCache,
  f: Fetch,
  max: number,
): Promise<string>;
```

- `https://raw.githubusercontent.com/{owner}/{repo}/{ref}/{path}`: when
  `ref` is 40 hex, it is the commit. Else `GET
  <https://api.github.com/repos/>{owner}/{repo}/commits/{ref}` with
  `Accept: application/vnd.github.sha`, `credentials: "omit"` and
  `cache: "no-store"`. A 200 body that is 40 lowercase hex is the commit.
  The manifest URL becomes `.../{owner}/{repo}/{sha}/{path}` and each file
  is `new URL(file, manifestUrl)`.
- If the API fails (network error, non-200, bad body, a 10 s timeout),
  `commit` is null and the branch URLs are read with `cache: "no-store"`.
  Sync adds the note "GitHub API unavailable; read the branch" to its
  errors, but this does not make the sync fail.
- Any other URL (https, or `http://localhost`): `commit` null, files
  relative to the manifest URL, `cache: "no-store"`.
- `readText` caps the manifest at 256 KiB and a script at 1 MiB, aborts
  after 30 s, and throws on a non-2xx status. Every fetch uses
  `credentials: "omit"` and `redirect: "error"`, so a redirect cannot move
  a read to another host.

### Sync (`src/sync.ts`)

`sync(deps)` is the whole flow with its side effects injected, so a test
runs it with fakes (`test/fakes.ts`):

```ts
export type Cached = { entry: Entry; code: string };
export type Cache = { commit: string | null; scripts: Record<string, Cached> };
export type LastSync = { at: string; commit: string | null; ok: boolean; errors: string[] };
export type Deps = {
  sourceUrl: string | null;
  fetch: Fetch;
  cache: { load(): Promise<Cache>; save(c: Cache): Promise<void> };
  userScripts: UserScriptsApi | null; // null when "Allow User Scripts" is off
  now(): Date;
};
export async function sync(d: Deps): Promise<LastSync>;
export async function sha256Hex(text: string): Promise<string>;
export function registration(c: Cached): RegisteredUserScript;
```

1. No source URL: `{ok: false, errors: ["No source URL"]}`. The cache and
   the registrations do not change.
2. Resolve, read and parse the manifest. A read or top-level error stops
   here with `ok: false`. The cache stays.
3. `diff(cache entries, parsed entries)`.
4. For each added entry and each changed entry whose `sha256` differs,
   read the file and compare `sha256Hex(code)` (`crypto.subtle.digest`)
   with the entry. On a match, store `{entry, code}`. On a read error or a
   mismatch, report it; a changed entry keeps its old `{entry, code}`, an
   added one is not stored.
5. A changed entry with the same `sha256` keeps its cached code and takes
   the new entry. Removed entries leave the cache.
6. Save the new cache (one `storage.local` key, `cache`, written once, so
   entries and code never disagree).
7. Reconcile the registrations with the cache when `userScripts` is not
   null: `getScripts()` gives the registered IDs. Unregister each one not
   in the cache, register each cached one not registered, and update each
   one that changed in this sync. Reconciling against `getScripts()`
   (instead of the diff alone) also registers the whole cache on the first
   sync after "Allow User Scripts" goes on. When `userScripts` is null the
   errors get "User scripts are off; N scripts wait", and `ok` stays as it
   is.
8. Return and store `LastSync` (key `lastSync`): `ok` is true when no
   entry, file or registration failed.

`registration({entry, code})`:

```ts
{
  id: entry.id,
  matches: entry.matches,
  excludeMatches: entry.excludeMatches,
  runAt: entry.runAt,
  world: entry.world,
  // USER_SCRIPT only:
  worldId: entry.id,
  js: [{ code: PRELUDE }, { code }],   // MAIN: [{ code }]
}
```

`src/prelude.ts` exports `PRELUDE`, a stub string for now:
`globalThis.userscripts = Object.freeze({ version: 0 });`.

### Worker (`src/bg.ts`)

- One sync at a time. A request during a sync waits for it, and then one
  more sync runs, so a "Sync now" right after a push always reads after
  the push. Requests that arrive while that follow-up waits share it.
- Triggers: `runtime.onStartup`, `runtime.onInstalled`, the `sync` alarm,
  the `sync` message, and a change of `settings` in storage (a new source
  URL syncs at once).
- The alarm `sync` uses `periodInMinutes: syncMinutes`. It is set again on
  startup, on install, and when `settings` change.
- Message `{type: "sync"}` → `LastSync`. The worker answers only when
  `sender.id` is this extension and `sender.url` is one of its pages. It
  ignores other message types.
- Nothing is logged except counts and error text; no code and no URL with
  a query string.

`src/browser.ts` gets thin wrappers for `runtime.onStartup`,
`runtime.onMessage`, `runtime.sendMessage`, `alarms`, `storage.onChanged`,
`storage.remove`, and `userScripts` (`getScripts`, `register`, `update`,
`unregister`, or null when off). No other file calls `chrome.*`.

### Host permissions for scripts

From Assumption 1. Recommended (decision 1):

- `manifest.json`: add `http://localhost/*` to `optional_host_permissions`.
  An optional permission shows no warning at install time.
- `settings.needsPermission`: return `http://localhost/*` for a localhost
  source.
- The popup lists the origins from the cached entries' `matches` that the
  extension does not hold (`permissions.contains`), and a "Grant access"
  button asks for them all with `permissions.request` in its click handler.
  A script with no access shows "waiting for access" in the list.
  `<all_urls>` and `*://` patterns are asked as `https://*/*` (plus
  `http://localhost/*` for `*://localhost/*`), because those are the only
  optional permissions that the manifest declares.

### Popup

- Sync section: "Last sync: <local time>", "Commit: <first 7 hex>" or
  "Commit: branch (not pinned)", and "OK" or the error list (`<ul>`, each
  error through `textContent`). "Not synced yet" before the first sync.
- "Sync now" is on when a source URL is set. A click disables it, says
  "Syncing…" in an `aria-live="polite"` status, sends `{type: "sync"}`,
  then shows the result and turns the button on again. The hint "Coming
  soon" goes.
- A "Scripts" list: each cached ID, and "waiting for access" or "user
  scripts off" when it cannot run.
- The access notice and the "Grant access" button (above).

### Test script and tools

- `scripts/hello.js`: `// @ts-check`, then
  `document.documentElement.dataset.userscriptsHello = "1";`. Its entry
  in `scripts/manifest.json` matches `https://example.com/*` and
  `http://localhost/*`, `runAt: document_idle`. A test changes the value
  to `"2"` to see an update land.
- `scripts/hash.ts` (`vp run manifest`): writes the `sha256` of each file
  into `scripts/manifest.json`, two-space JSON and a final newline. Its
  pure part, `withHashes(manifestText, read)`, has a test.
- `test/scripts-manifest.test.ts`: `scripts/manifest.json` parses with no
  error, and each `sha256` equals the hash of its file. A stale hash fails
  `vp test` with "run vp run manifest".
- `scripts/serve.ts` (`vp run serve`): a dev server on
  `http://localhost:8080` for the browser check. It serves `scripts/` at
  `/scripts/` and a plain test page at `/`. Bound to 127.0.0.1, read-only,
  only files in `scripts/` plus the test page.

### Files

```text
manifest.json                 + http://localhost/* optional
package.json                  + scripts manifest, serve
src/manifest.ts               new: types, parse, match patterns, diff
src/source.ts                 new: resolve, readText
src/sync.ts                   new: sync, sha256Hex, registration
src/prelude.ts                new: PRELUDE stub
src/browser.ts                + runtime, alarms, storage events, userScripts
src/bg.ts                     triggers, queue, alarm, message
src/settings.ts               needsPermission for localhost
src/popup.html, popup.ts      last sync, Sync now, scripts, Grant access
scripts/manifest.json         new: hello
scripts/hello.js              new
scripts/hash.ts               new
scripts/serve.ts              new
test/manifest.test.ts         new
test/source.test.ts           new
test/sync.test.ts             new
test/fakes.ts                 new: fake fetch, storage, userScripts
test/hash.test.ts             new: withHashes
test/scripts-manifest.test.ts new: stale hash
test/settings.test.ts         localhost case
README.md                     Add a script, localhost access
```

### Commands

```text
Install: corepack pnpm@12.29.0 install; export PATH=$PWD/node_modules/.bin:$PATH
Build:   vp run build
Hashes:  vp run manifest
Serve:   vp run serve           # http://localhost:8080 for the browser check
Check:   project-standards fix && project-standards check && vp check && vp test
```

### Testing strategy

- `test/manifest.test.ts`: one good manifest, then one failing case per
  rule in the table (each field, unknown field at both levels, duplicate
  ID, schedule under 15 minutes, schedule URL not https, not matched,
  excluded), defaults filled in, a bad entry next to good ones, a bad
  version. Match patterns: good and bad cases, `matchesPattern`.
- `diff`: added, changed by `sha256`, changed by a field (`matches`,
  `runAt`, `world`, `schedule`), removed, unchanged, order.
- `test/source.test.ts` with a fake fetch: raw URL → API call with the
  right URL, header and `credentials: "omit"`, then SHA URLs; a 40-hex
  ref skips the API; API 403, network error, bad body and timeout fall
  back to the branch with `no-store`; other https and localhost URLs pass
  through; `readText` size cap and non-2xx.
- `test/sync.test.ts` with fakes: first sync registers; a changed file
  updates the code; a field change updates with no file read; a wrong
  `sha256` keeps the old version and reports; a wrong hash on a new entry
  registers nothing; a removed entry is unregistered; a bad version keeps
  the cache and the registrations; a manifest read error does the same;
  `userScripts` null caches but registers nothing, and the next sync with
  it registers all; `MAIN` gets no prelude and no `worldId`.
- `sha256Hex` against a known vector.
- The queue in `bg.ts` is a small pure helper (`serial(fn)`) with a test:
  two calls during a run give one follow-up run.
- Browser (chrome-devtools MCP, or CDP on den): build; start Chromium with
  `--load-extension=<repo>` and
  `--disable-features=DisableLoadExtensionCommandLineSwitch`; turn on
  "Allow User Scripts" through `developerPrivate` on
  `chrome://extensions`; set the source to
  `http://localhost:8080/scripts/manifest.json` in the options (grants
  localhost); "Sync now"; open `http://localhost:8080/` and read
  `data-userscripts-hello` = `1`; change `hello.js` to `2` and run
  `vp run manifest`; "Sync now"; reload the page and read `2`; remove the
  entry → `getScripts()` is empty; put a wrong `sha256` on a new entry →
  not registered and the popup shows the error. Popup and options: no
  console or CSP error, keyboard walk, light and dark, Lighthouse
  accessibility.

### Boundaries

- Always: validate every manifest field and every message sender; check
  each file's hash before it is stored or registered; `textContent` for
  all text from the manifest; run the check before each commit.
- Ask first: a required (not optional) host permission; a new dependency;
  changing the manifest format beyond the table.
- Never: `eval`, `new Function`, `innerHTML` with data, a remote
  `<script>`; a hard-coded script URL in `src/`; a token in any request to
  GitHub; following a redirect to another host.

### Success criteria

1. `project-standards fix && project-standards check`, `vp check` and
   `vp test` pass.
2. Unit tests cover each manifest rule, `diff` (added, changed by hash,
   changed by field, removed, unchanged), source resolution and its
   fallback, the hash check, and the stale-hash test.
3. In Chromium on den with "Allow User Scripts" on and the source set to
   the local server, `hello` registers and sets `data-userscripts-hello`
   on the test page.
4. After `hello.js` changes on the server, "Sync now" updates it without
   reloading the extension.
5. A removed entry is unregistered. A file with a wrong `sha256` is not
   registered, and the popup shows why.
6. `grep -rE 'eval\(|new Function|innerHTML' src/` finds nothing, and the
   rules test stays green.
7. The README has the "Add a script" steps.

## Plan

One PR, `feat: sync scripts from the source and register them`. Each
step ends with the check green and a commit.

1. **Manifest (TDD).** `test/manifest.test.ts`, then `src/manifest.ts`:
   match patterns, `parseManifest`, `diff`. Small.
   Verify: `vp test test/manifest.test.ts`.
2. **Test script and hashes.** `scripts/hello.js`, `scripts/manifest.json`,
   `scripts/hash.ts` with `withHashes` and its test, the stale-hash test,
   `"manifest"` in `package.json`. Verify: edit `hello.js`, the test
   fails; `vp run manifest`, it passes.
3. **Source (TDD).** `test/source.test.ts`, then `src/source.ts`.
   Verify: the fallback cases pass with the fake fetch.

   Checkpoint: the pure modules are done and green.

4. **Sync core (TDD).** `test/fakes.ts`, `test/sync.test.ts`, then
   `src/sync.ts` and `src/prelude.ts`. Verify: every sync case above.
5. **Worker wiring.** `src/browser.ts` wrappers, `src/bg.ts` (triggers,
   `serial`, alarm, message with the sender check), `manifest.json`
   localhost permission, `settings.needsPermission`, `scripts/serve.ts`.
   Verify: build; in Chromium the source on the local server syncs and
   `hello` sets its attribute (criterion 3).

   Checkpoint: the end-to-end flow works in the browser.

6. **Popup.** Last sync, errors, "Sync now", scripts list, "Grant access".
   Verify in Chromium: criteria 4 and 5, no console or CSP error, keyboard
   only, light and dark, Lighthouse accessibility.
7. **Docs.** README "Add a script" (write the file, add the entry, run
   `vp run manifest`, commit and push, "Sync now", grant access when the
   popup asks) and a note on localhost tests.
8. **PR.** Run the full check, push, open the PR with the browser
   results in the body.

### Risks

- **The service worker stops in the middle of a sync.** A sync is a few
  fetches and one storage write, well under the 5-minute limit. The cache
  is written once at the end, so a stopped sync leaves the old set whole,
  and the next trigger runs again.
- **GitHub API limit (60 an hour per IP).** Only "Sync now" and the alarm
  call it (default every 30 minutes). Past the limit, sync falls back to
  the branch URL, which can be about 5 minutes stale. The popup says so.
- **Line endings change a hash.** A checkout with CRLF changes the bytes.
  The stale-hash test catches it locally; GitHub serves the committed
  bytes, which are LF.
- **`userScripts.register` fails for one script** (for example a pattern
  that Chrome rejects and our parser accepts). Register each script in its
  own call, so one failure is one error and the rest still register.
