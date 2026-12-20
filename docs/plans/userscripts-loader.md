# Userscripts loader extension and the Amazon Subscribe & Save script

Status: proposed (2026-12-20). Roadmap item:
<https://app.notion.com/p/Build-userscript-loader-extension-and-Amazon-S-S-script-43b2f0924cdd81bea7b4cb38cfd67b12>

## Spec

### Objective

One personal Chrome MV3 extension, installed once in each browser, runs
user scripts that live in this repository. A push to main changes the
scripts in every browser without a store review. The script state (keep
lists, settings, last run, results) lives on the server, so all browsers
share it and do not write over each other.

The first script, `amazon-subscribe-and-save`, cancels each Subscribe & Save
subscription that is not on a keep list. Dry run is the default.

The user is the only user. The extension is public source, but not a
product for other people.

### Assumptions

1. **The state server is login.keyforge.cards, not a mklv.tech host.**
   login ADR 0001 removed login.mklv.tech; login.keyforge.cards is the only
   login host. The new per-account data API goes there. "mklv.tech" in the
   request means the user's own services.
2. **The login service has no per-account data API yet.** No `app_data`
   table, route or ADR exists in login (checked 2026-12-20), so a login
   child task adds it.
3. **The extension signs in with the existing extension token of login**
   (`internal/server/extension.go`): a long-lived token is a session of the
   provider `extension`. It trades for a 15-minute access token at
   `POST /api/extension/access`. The account page lists the session and
   can revoke it.
   Amasser gets its token through a content-script bridge on a
   keyforge.cards page. This extension gets it from a new connect page on
   the login host. The user copies the token into the options page. That
   needs no content script and works in Firefox unchanged.
4. **The repository and its infrastructure exist.** infrastructure PR #3
   (`feat(github): add the userscripts repository`) is merged.
   dmikalova/userscripts is public, Apache-2.0, with the given description.
   Child task 1 of the request is done.
5. **The check command is `project-standards fix && project-standards
   check`.** A TypeScript project has no magefile, so this command is its
   `mage ci:check`. It runs `vp check` and `vp test` (project-standards ADR
   0008), the same as in keyforge-amasser. login and keyforge.cards use
   `mage ci:fix && mage ci:check`.
6. **Target Chrome 138 or later.** Chrome 138 has the per-extension "Allow
   User Scripts" toggle, `userScripts.configureWorld({messaging})`,
   `runtime.onUserScriptMessage`, and per-script `worldId`. den has
   Chromium 156.

### Out of scope

- Chrome Web Store publish (Private visibility). It needs a developer
  account and secrets. **Stop and ask the user at that step.**
- Firefox support. Keep the code portable: `chrome.*` calls behind a small
  `browser.ts` module, and no Chrome-only API outside it.
- The Gmail helper. The email-unsubscribe crawl stays server-side.
- An OpenAPI contract and MCP endpoint for login (project-standards ADR
  0009). login has no huma API yet. The new routes follow the current login
  JSON style, and the move to huma is a separate login task.

### Capability map

- `shell` (userscripts): build, CI, popup, options page, settings
  storage. Depends on nothing.
- `sync` (userscripts): the manifest format, fetch, diff, hash check and
  userScripts registration. Depends on `shell`.
- `privacy` (keyforge.cards): the privacy policy names the new stored
  data. Depends on nothing.
- `app-data` (login): per-account JSON per site and key, with revisions,
  and the extension connect page. Depends on nothing.
- `state-bridge` (userscripts): account connect, worker and script
  messages, conflict handling. Depends on `sync` and `app-data`.
- `scheduler` (userscripts): alarms, background tabs, run records. Depends
  on `state-bridge`.
- `amazon-sns` (userscripts): the Amazon script and the keep toggles in the
  popup. Depends on `scheduler`.

Build order: shell → sync → (privacy, app-data) → state-bridge → scheduler →
amazon-sns.

### Design: the loader (userscripts ADR 0001)

**Source.** The options page has one setting, the source URL of
`manifest.json`. An example is
`https://raw.githubusercontent.com/dmikalova/userscripts/main/scripts/manifest.json`.
The bundle has no default and no hard-coded script URL. The URL must be
https, or `http://localhost` for tests.

- For a `raw.githubusercontent.com/{owner}/{repo}/{ref}/{path}` URL, the
  worker resolves `{ref}` to a commit SHA through
  `GET https://api.github.com/repos/{owner}/{repo}/commits/{ref}`, with
  `Accept: application/vnd.github.sha`. Then it reads the manifest and the
  files at that SHA. A read at one commit is atomic, and the raw CDN cache
  (about 5 minutes on a branch URL) cannot serve a stale file. So a push
  shows up at the next "Sync now". If the API fails (the limit is 60
  requests an hour without a token), the worker reads the branch URL with
  `cache: "no-store"`.
- Another https host needs `chrome.permissions.request` for its origin,
  which the options page asks for on save. The fixed host permissions are
  `raw.githubusercontent.com`, `api.github.com` and `login.keyforge.cards`.

**Manifest format** (`scripts/manifest.json`, version 1):

```json
{
  "version": 1,
  "scripts": [
    {
      "id": "amazon-subscribe-and-save",
      "file": "amazon-subscribe-and-save.js",
      "sha256": "<hex of the file>",
      "matches": ["https://www.amazon.com/auto-deliveries/*"],
      "excludeMatches": [],
      "runAt": "document_idle",
      "world": "USER_SCRIPT",
      "schedule": {
        "every": "7d",
        "url": "https://www.amazon.com/auto-deliveries/subscriptionList"
      }
    }
  ]
}
```

- `id`: `^[a-z0-9][a-z0-9-]{0,62}$`, unique. It is the userScripts ID, the
  world ID and the state key.
- `file`: a bare file name in the same folder as the manifest. No `/`, no
  `..`, and it ends in `.js`.
- `sha256`: lowercase hex. `vp run manifest` writes it, and `vp check`
  fails when the hash is stale (a test reads each file and compares).
- `matches`, `excludeMatches`: Chrome match patterns, checked by a parser.
- `runAt`: `document_start`, `document_end` or `document_idle`.
- `world`: `USER_SCRIPT` (default) or `MAIN`. Only `USER_SCRIPT` gets the
  state API. A `MAIN` script runs in the page and can use no extension API.
- `schedule`: optional. `every` is `<n>m`, `<n>h` or `<n>d`, at least 15
  minutes. `url` is https and must match one of `matches`.
- The parser rejects an unknown field, a bad value and a duplicate ID. A
  rejected entry is skipped and shown in the popup. The other entries still
  load. A manifest with a bad `version` loads nothing and keeps the last
  good set.

**Sync.** It runs on `runtime.onStartup`, on `runtime.onInstalled`, on the
`sync` alarm (default 30 minutes, set in options, 15 to 1440) and on "Sync
now" in the popup. One sync runs at a time. A request during a sync waits
for it.

1. Read the manifest. Parse and validate it.
2. `diff(cached, next)` → `{added, changed, removed, unchanged}` by ID. An
   entry has changed when its `sha256` or any registration field changed.
   This is a pure function with unit tests.
3. Fetch only the files of `added` and of entries whose `sha256` changed.
   Check each file against its `sha256` (`crypto.subtle.digest`). A
   mismatch skips that entry and keeps its old version.
4. Store the code and the parsed entry in `chrome.storage.local`
   (`scripts/<id>`), then `userScripts.register` the added,
   `userScripts.update` the changed and `userScripts.unregister` the
   removed.
5. Store `{at, commit, ok, errors}` as the last sync. The popup shows it.

**Registration.** Each script is registered with
`js: [{code: PRELUDE}, {code: <script>}]` and `worldId: <id>`. `PRELUDE` is
code from the extension bundle: it defines `userscripts.state`,
`userscripts.run` and `userscripts.log` over `chrome.runtime.sendMessage`.
At startup the worker calls
`userScripts.configureWorld({worldId, messaging: true, csp})` for each
script. The extension never uses `eval`,
`new Function` or a remote `<script>` tag. Only `userScripts` runs fetched
code, which follows the userScripts policy.

**Without "Allow User Scripts".** `chrome.userScripts` is undefined. The
popup and the options page show the steps to turn it on: open
`chrome://extensions`, then the extension details, then "Allow User
Scripts". Sync still fetches and caches the scripts, and registers them on
the next sync after the toggle is on.

**Scheduler.** For each entry with a `schedule`, the worker keeps the alarm
`run:<id>` with `periodInMinutes`. When it fires:

1. Skip if schedules are paused (options) or a run of this ID is open.
2. `tabs.create({url, active: false})` and store
   `{runId, tabId, startedAt}` in `chrome.storage.session`.
3. The script calls `await userscripts.run.context()` and gets
   `{scheduled: true, runId}` only in that tab. A visit by hand gets
   `{scheduled: false}`. The script reports with
   `userscripts.run.done(result)`.
4. On done, on a timeout (5 minutes) or on tab close, the worker closes the
   tab and writes the run record
   `{runId, startedAt, endedAt, status: ok|error|timeout|closed, result}`
   to the state key `<id>.run`.

**Popup.** It shows the sync state (last sync, commit, errors, "Sync now"),
whether "Allow User Scripts" is on, the account state, and a list of
scripts with the last run of each. A script whose last result has `items`
gets a row of toggles (see the state conventions). The UI follows
frontend-ui-engineering: plain DOM and TypeScript, no framework, labelled
controls, keyboard reachable, `prefers-color-scheme` aware.

**Options.** The source URL, the sync interval, pause schedules, and the
account token (connect and disconnect). It shows the extension ID and
version.

### Design: the state API (login ADR 0007)

**Table** `login.app_data`:

| Column     | Type        | Note                                    |
| ---------- | ----------- | --------------------------------------- |
| user_id    | uuid        | FK `users.id` `ON DELETE CASCADE`       |
| site       | text        | In the allowlist, such as `userscripts` |
| key        | text        | `^[a-z0-9][a-z0-9._-]{0,127}$`          |
| value      | jsonb       | At most 64 KiB as sent                  |
| revision   | bigint      | Starts at 1, +1 on each write           |
| updated_at | timestamptz |                                         |

The primary key is `(user_id, site, key)`. A user has at most 500 keys for
each site.

**Sites.** `APP_DATA_SITES` (config, comma-separated) lists the site names.
The default is `userscripts`. An unknown site is a 404.

**Routes** (login.keyforge.cards):

- `GET /api/data/{site}`: 200
  `{"items": [{"key", "revision", "updatedAt"}]}`.
- `GET /api/data/{site}/{key}`: 200 `{"value", "revision", "updatedAt"}`,
  or 404 `not_found`.
- `PUT /api/data/{site}/{key}` with the body `{"value", "revision"}`: 200
  `{"revision", "updatedAt"}`.
- `DELETE /api/data/{site}/{key}?revision=n`: 204.

- A PUT with `revision: 0` creates the key. It fails with 409 if the key
  exists. A PUT with `revision: n` updates only if the stored revision is
  `n`. Otherwise it answers 409 `{"error": "conflict", "revision": <current>}`
  and changes nothing. One SQL statement makes the check and the write
  (`UPDATE … WHERE revision = $n` / `INSERT … ON CONFLICT DO NOTHING`), so
  two writers cannot both win.
- A DELETE with a stale revision gets the same 409.
- Errors: 400 `bad_request` (bad JSON, bad key), 413 `too_large`, 401
  `expired` or `signed_out`, 404 `not_found`, 409 `conflict`, 429
  `too_many_keys` or the rate limit, 503 `unavailable`. The shape is
  login's `{"error": "<code>"}`.
- Auth: the `kf_session` cookie (keyforge.cards pages) or
  `Authorization: Bearer <access token>` without a cookie. The bearer path
  is new for these routes only. It verifies the JWT and checks the session
  in the store, like `current`. `client.CrossOrigin` already passes a
  bearer-only request. The extension sends `credentials: "omit"`.
- Rate limit: a per-user token bucket, 60 writes a minute.
- **Export** (`GET /api/export`, account page) adds an `appData` list:
  site, key, revision, updatedAt, value. **Delete**: the FK cascade removes
  the rows with the user; no `ACCOUNT_DATA_SITES` call is needed.
- **Connect page** `GET /extension/connect` (sign-in required, so it uses
  `requireSession`). It explains what the token allows. Its button
  (`POST /extension/connect`, same origin) makes an extension token and
  shows it once with a Copy button. The account page lists the session
  ("Browser extension") and can revoke it.
- No secret in a log. A value is never logged.

**Extension side.**

- The long-lived extension token is in `chrome.storage.local` (`auth.token`).
  The access token and its expiry are in `chrome.storage.session` only.
  Neither is sent to a script, a page or a log.
- The worker trades the token for an access token when the old one is
  within 60 seconds of expiry. On 401 `signed_out` it drops the token and
  the popup shows "Connect again".
- **Messages.** A script calls the prelude. The worker takes the script ID
  from `sender.userScriptWorldId`, never from the message, so a script can
  read and write only its own keys: `<id>` and `<id>.*`. The `.run` key is
  read-only for scripts.

  - `state.get {key?}`: `{value, revision}`, with revision 0 when the key
    is missing.
  - `state.put {key?, value, revision}`: `{ok: true, revision}`, or
    `{ok: false, conflict: true, value, revision}` with the current value.
  - `state.update {key?, patch}`: the worker gets, merges the patch
    (shallow) and puts. On a conflict it reads and merges again, up to 3
    tries.
  - `run.context`: `{scheduled, runId?}`.
  - `run.done {result}`: `{ok: true}`.
  - `log {level, msg}`: kept in a ring buffer of 200 lines that the popup
    shows.

  The worker validates each message (type, key pattern, JSON size ≤ 64 KiB)
  and drops an unknown type.

**State conventions** (`userscripts` site):

- `<id>`: the script's own document. Settings go under `settings`.
- `<id>.run`: the last run record that the worker writes.
- A run result may hold `items: [{key, label, on}]` and `toggle: "<field>"`.
  The popup shows a switch for each item. A switch adds the item key to the
  string list `<id>.<field>`, or removes it, through `state.update` with the
  conflict loop. The popup needs no script-specific code.

### Design: amazon-subscribe-and-save

- Matches `https://www.amazon.com/auto-deliveries/*`. No schedule in the
  first version; the user opens the page.
- Each run:
  1. **Stop on a block page.** A sign-in form (`#ap_email`,
     `form[name=signIn]`), an MFA form (`#auth-mfa-form`), a CAPTCHA
     (`form[action*="validateCaptcha"]`) or the URL of one of these gives
     result `{status: "blocked", reason}`. The script does nothing more.
  2. **Load every item.** Scroll and click "show more" until the item
     count stays the same for 2 rounds, up to 60 rounds.
  3. **Parse each item** into `{asin, title, lastDayToUpdate, cancellable}`.
     The selectors live in one table at the top of the file. The page
     structure comes from reading open-source scripts (such as
     HaveYouTriedDuckTape/amazon-subscribe-and-save-canceller) and from a
     saved page. No code is copied.
  4. **Plan.** `planActions(items, keep)` is a pure function. An item is
     `keep` when an ASIN in the list equals its ASIN, or a keyword in the
     list is in its title, both case-insensitive after trimming. An item
     past its last day to update is `skip`, and is logged. Every other
     item is `cancel`.
  5. **Mark** each item on the page with an outline and a label (keep,
     cancel or skip).
  6. **Act** only if `settings.cancel === true`, the keep list loaded
     without error, and the keep list is not empty. An empty or unreadable
     keep list would cancel every item, so the script refuses. For each
     cancel item: open its modal, wait, confirm, wait, check the item shows
     as cancelled. Wait a random 1 to 3 s between steps. Stop the run on a
     block page.
  7. **Write** `lastRun: {at, dryRun, kept, cancelled, skipped, errors}` and
     `plan` to the `amazon-subscribe-and-save` key. Report
     `items: [{key: asin, label: title, on: kept}]`, `toggle: "keep"` in the
     run result for the popup.
- The keep list is `amazon-subscribe-and-save.keep` (a list of strings).
  `settings.cancel` defaults to false.
- The pure parts (`parseItems(document)`, `planActions`, `matchesKeep`) are
  in the script file, between two marker comments. The test loads that file
  with the HTML fixture in happy-dom (Vitest). No test opens amazon.com.

### Tech stack

- TypeScript 7, Vite+ (`vp`) 1.6, pnpm, Vitest through `vp test`, happy-dom
  for the fixture test. `@types/chrome`.
- The build is the Amasser `scripts/build.ts` pattern: each entry (`bg`,
  `popup`, `options`, `prelude`) is one IIFE in `dist/`. `prelude` is read
  as a string into `bg` at build time. `--pack` makes
  `userscripts-<version>.zip`.
- The user scripts in `scripts/` are plain JavaScript with a JSDoc type
  check (`// @ts-check`), so they need no build step and the manifest hash
  is the hash of the served file.

### Commands

```text
Install:  vp install
Build:    vp run build            # dist/ for "load unpacked"
Pack:     vp run pack             # userscripts-<version>.zip
Hashes:   vp run manifest         # rewrite sha256 in scripts/manifest.json
Release:  vp run release <x.y.z>  # set the version in manifest.json and package.json
Check:    project-standards fix && project-standards check
          # vp check, vp test and the shared checks
login:    mage ci:fix && mage ci:check
```

### Project structure

```text
manifest.json          extension manifest (MV3)
src/bg.ts              service worker: sync, register, bridge, scheduler
src/browser.ts         the only module that calls chrome.* directly
src/manifest.ts        parse, validate, diff of scripts/manifest.json
src/source.ts          source URL → commit → file URLs
src/state.ts           login client: token, access, get/put, conflict loop
src/messages.ts        message types and validation
src/prelude.ts         code injected before each user script
src/popup.html|ts      popup
src/options.html|ts    options page
scripts/manifest.json  the script list
scripts/*.js           the user scripts
scripts/build.ts       build and pack
scripts/hash.ts        writes sha256 into scripts/manifest.json
test/*.test.ts         unit tests
test/fixtures/         saved pages (Amazon fixture, with personal data removed)
docs/adr/              ADRs
docs/plans/            this plan
```

### Code style

The style of keyforge-amasser: small modules, a doc comment at the top of
each file, named exports, no classes where a function does.

```ts
/** diff compares the cached entries with the next manifest by ID. */
export function diff(cached: Entry[], next: Entry[]): Diff {
  const old = new Map(cached.map((e) => [e.id, e]));
  const out: Diff = { added: [], changed: [], removed: [], unchanged: [] };
  for (const e of next) {
    const was = old.get(e.id);
    if (!was) out.added.push(e);
    else if (sameEntry(was, e)) out.unchanged.push(e);
    else out.changed.push(e);
    old.delete(e.id);
  }
  out.removed = [...old.values()];
  return out;
}
```

### Testing strategy

- Unit (Vitest): manifest parsing and validation, `diff`, source URL
  resolution, hash check, message validation, the conflict loop (a fake
  login answers 409 and then 200), the scheduler state machine (with fake
  alarms and tabs in `test/fakes.ts`), `matchesKeep`, `planActions` and
  `parseItems` on the fixture.
- login (Go): store tests on the test database (revision create, update,
  conflict, delete, key limit, cascade on user delete), handler tests
  (auth by cookie and by bearer, 409 body, 413, unknown site, export has
  `appData`).
- Browser (chrome-devtools MCP, Chromium on den): load `dist/` unpacked
  with `--load-extension` and
  `--disable-features=DisableLoadExtensionCommandLineSwitch`. Turn on
  "Allow User Scripts" on the details page. Set the source URL to a local
  server (`localhost` is allowed for tests) or to the repo. Check that the
  test script `hello` registers and runs (it sets `data-userscripts-hello`
  on a test page), that a changed file shows up after "Sync now", that the
  popup and options pages have no console or CSP errors, and that the
  Amazon script marks the fixture page served from a local server (the
  match list of a test build adds `http://localhost/*`).

### Boundaries

- Always: run the check before each commit; validate each manifest entry
  and each message; keep tokens out of logs, scripts and pages; dry run by
  default; test the Amazon script against fixtures only.
- Ask first: the Chrome Web Store publish and its secrets; a new
  dependency beyond those named here; any change to login token claims or
  cookies; turning on a schedule for the Amazon script.
- Never: `eval`, `new Function` or remote `<script>` tags; a hard-coded
  script URL in the bundle; a test against the user's live Amazon account;
  copying code from other Subscribe & Save scripts; real cancels in a
  test.

### Success criteria

1. dmikalova/userscripts is public, Apache-2.0, with the given
   description, made through infrastructure (done: infrastructure #3).
2. The check passes in userscripts, login and keyforge.cards.
3. Unit tests cover manifest diffing, revision conflicts (Go and TS) and
   keep-list matching.
4. Loaded unpacked in Chromium on den and pointed at the repo through the
   options page, the test script registers and runs. A pushed new version
   shows up after "Sync now".
5. A scheduled test entry opens a background tab, reports, and the tab
   closes. The run record shows in the popup and in `<id>.run`.
6. A PUT with a stale revision gets 409 and the worker reads again.
7. On the fixture, the Amazon script in dry run gives the expected keep,
   cancel and skip lists and changes nothing.
8. The README covers install, "Allow User Scripts", the source URL, the
   account connect, and how to add a script.
9. userscripts ADR 0001 (loader) and login ADR 0007 (state API) are
   accepted.

### Open questions

None block the plan. The defaults in this plan apply unless the user says
otherwise:

- Amazon marketplace: amazon.com only.
- No schedule for the Amazon script at first.
- The Amazon fixture: the user saves the page from their account, and the
  child task removes names, addresses and order numbers before commit.
  Until then, a hand-made fixture with the same structure is used.

## Plan

### Risks

- "Allow User Scripts" is hard to set in headless tests. Turn it on in
  the details page through DevTools, or set the pref in the test profile.
- `sender.userScriptWorldId` is missing in an old Chrome. Set
  `minimum_chrome_version` to 138; a worker test fails without it.
- The raw GitHub cache hides a push. Resolve the branch to a commit and
  read at the SHA.
- Amazon changes its page. The selectors are in one table. A parse with 0
  items or a missing field stops the run with an error and never cancels.
- An empty keep list would cancel everything. Real cancels need a loaded,
  non-empty keep list.
- A stolen extension token reads the app data. The account page lists and
  revokes it, and it gives no admin rights.
- Two browsers write at once. Revisions and the re-read-and-merge loop of
  the worker handle it.

### Child tasks (in merge order)

Done first: **infrastructure: add the userscripts repo** (infrastructure #3).

1. **userscripts: scaffold, extension shell, popup and options**
   (`feat/scaffold-extension`, from `feat/userscripts-loader`). It ships
   this plan and ADR 0001.
2. **userscripts: manifest format, sync and registration**
   (`feat/manifest-sync`).
3. **keyforge.cards: privacy policy for extension tokens and app data**
   (`docs/privacy-app-data`).
4. **login: per-account app data API and extension connect page**
   (`feat/app-data-api`). It ships ADR 0007.
5. **userscripts: account connect and the state bridge**
   (`feat/state-bridge`).
6. **userscripts: scheduler for background-tab runs** (`feat/scheduler`).
7. **userscripts: amazon-subscribe-and-save script, dry run first**
   (`feat/amazon-subscribe-and-save`).

Later, not now: Chrome Web Store publish (ask the user first), Firefox, the
Gmail helper.

### Checkpoints

- After 2: the extension loads unpacked, syncs the repo and runs `hello`.
  The user can try it.
- After 4: the API is live. `curl` with a bearer token shows a 409 on a
  stale PUT.
- After 6: a scheduled `hello` run opens and closes a tab and records a run.
- After 7: the dry run on the fixture is right. The user runs it by hand on
  the live page in dry run, then decides on `settings.cancel`.
