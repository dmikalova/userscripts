# 0001: The loader design

Status: accepted (2026-12-20).

## Context

The user wants one personal Chrome MV3 extension, installed once in each
browser, that runs user scripts kept in a source repository. A push to main
must change the scripts in every browser without a store review. Script
state lives on the server (login ADR 0007), so this ADR covers only the
loader: where the scripts come from, how they get into the browser, and how
they run.

Chrome 138 gives the per-extension "Allow User Scripts" toggle,
`userScripts.configureWorld({messaging})`, `runtime.onUserScriptMessage` and
a per-script `worldId`. The Chrome Web Store allows fetched code only
through `chrome.userScripts`. The full plan is
`docs/plans/userscripts-loader.md`.

## Decision

**The extension reads a script manifest from one source URL that the user
sets, pins each read to a commit, and registers each script with
`chrome.userScripts` in its own world.**

### Source

- The options page has one setting, the source URL of `manifest.json`, for
  example
  `https://raw.githubusercontent.com/dmikalova/userscripts/main/scripts/manifest.json`.
  The bundle has no default and no hard-coded script URL.
- The URL must be https, or `http://localhost` for tests, with no user
  name or password.
- For a `raw.githubusercontent.com/{owner}/{repo}/{ref}/{path}` URL, the
  worker resolves `{ref}` to a commit SHA through
  `GET https://api.github.com/repos/{owner}/{repo}/commits/{ref}` with
  `Accept: application/vnd.github.sha`, then reads the manifest and the
  files at that SHA. A read at one commit is atomic, and the raw CDN cache
  (about 5 minutes on a branch URL) cannot serve a stale file. If the API
  fails (60 requests an hour without a token), the worker reads the branch
  URL with `cache: "no-store"`.
- Another https host needs `chrome.permissions.request` for its origin. The
  options page asks on save. The fixed host permissions are
  `raw.githubusercontent.com`, `api.github.com` and `login.keyforge.cards`;
  `https://*/*` is optional.

### Manifest format

`scripts/manifest.json`, version 1, holds a list of entries:

- `id`: `^[a-z0-9][a-z0-9-]{0,62}$`, unique. It is the userScripts ID, the
  world ID and the state key.
- `file`: a bare `.js` file name in the folder of the manifest.
- `sha256`: lowercase hex of the file. `vp run manifest` writes it, and a
  test fails when it is stale.
- `matches`, `excludeMatches`: Chrome match patterns, checked by a parser.
- `runAt`: `document_start`, `document_end` or `document_idle`.
- `world`: `USER_SCRIPT` (default) or `MAIN`. Only `USER_SCRIPT` gets the
  state API.
- `schedule` (optional): `every` as `<n>m`, `<n>h` or `<n>d`, at least 15
  minutes, and an https `url` that one of `matches` covers.

The parser rejects an unknown field, a bad value and a duplicate ID. A bad
entry is skipped and shown in the popup; the others still load. A manifest
with a bad `version` loads nothing and keeps the last good set.

### Sync

Sync runs on startup, on install, on the `sync` alarm (default 30 minutes,
15 to 1440 in the options) and on "Sync now". One sync runs at a time.

1. Read, parse and validate the manifest.
2. `diff(cached, next)` gives the added, changed, removed and unchanged
   entries by ID.
3. Fetch only new and changed files. Check each against its `sha256`; a
   mismatch skips the entry and keeps the old version.
4. Store the code and the entry in `chrome.storage.local`, then register,
   update or unregister the scripts.
5. Store the last sync (`at`, `commit`, `ok`, `errors`) for the popup.

### Registration

Each script is registered with `js: [{code: PRELUDE}, {code: <script>}]`
and `worldId: <id>`. `PRELUDE` comes from the extension bundle and defines
`userscripts.state`, `userscripts.run` and `userscripts.log` over
`chrome.runtime.sendMessage`. At startup the worker calls
`userScripts.configureWorld({worldId, messaging: true, csp})` for each
script. The extension never uses `eval`, `new Function` or a remote
`<script>` tag.

### Without "Allow User Scripts"

`chrome.userScripts` is undefined until the user turns on "Allow User
Scripts" in the extension details. The popup and the options page show the
steps and a button to the details page. Sync still fetches and caches the
scripts, and registers them on the next sync after the toggle is on.

### Scheduler

For each entry with a `schedule`, the worker keeps the alarm `run:<id>`.
When it fires, unless schedules are paused or a run is open, it opens the
URL in a background tab. The script learns through
`userscripts.run.context()` that the run is scheduled and reports with
`userscripts.run.done(result)`. On done, on a 5-minute timeout or on tab
close, the worker closes the tab and writes the run record to `<id>.run`.

### Popup and options

- The popup shows the sync state and "Sync now", whether user scripts are
  on, the account state and each script with its last run.
- The options page edits the source URL, the sync interval, the schedule
  pause and the account token, and shows the extension ID and version.
- Both pages are plain DOM and TypeScript with labelled controls, keyboard
  access and light and dark colors. Only `src/browser.ts` calls `chrome.*`,
  so a Firefox port changes one file.

## Consequences

- A push to the source repository reaches every browser at the next sync,
  with no store review. Pinning to a commit means a sync never mixes files
  of two commits.
- The extension package never changes for a script change, so a store
  listing (later) reviews only the loader.
- Anyone who controls the source URL controls the code that runs. The URL
  is the user's own setting, the default is none, and each file must match
  its `sha256` in the manifest of the same commit.
- Until the user turns on "Allow User Scripts", nothing runs. The pages say
  how to turn it on.
- The unauthenticated GitHub API limit (60 an hour) caps commit lookups;
  the branch-URL fallback keeps sync working past it, with the CDN delay.

## Alternatives

- **A hard-coded source URL.** Simpler, but it ties the bundle to one
  repository and makes a test source impossible without a rebuild. Rejected.
- **A store release for each script change.** Each change waits for a
  store review, and the scripts live in the bundle. Rejected: it defeats the
  goal of a push that changes every browser.
- **Content scripts.** They must ship in the package, so a change needs a
  release, and MV3 forbids running fetched code in them. Rejected.
