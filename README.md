# userscripts

Userscripts is a personal Chrome extension (Manifest V3). It runs the user
scripts of a source repository. You set the source once in the options;
after that, a push to the repository changes the scripts in every browser
without a store release. The design is in
`docs/adr/0001-loader-design.md`.

This version syncs the scripts from the source and registers them with
Chrome. The script state API and scheduled runs come next (see
`docs/plans/userscripts-loader.md`).

## Install

The extension is not in the Chrome Web Store. Build it and load it
unpacked. You need Node 22 and Chrome or Chromium 138 or later.

1. Install the tools and build:

   ```sh
   corepack pnpm@12.29.0 install
   node_modules/.bin/vp run build
   ```

2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the repository folder, the one with
   `manifest.json` (not `dist/`).

After a new build, click the reload button of Userscripts in
`chrome://extensions`.

## Allow User Scripts

Chrome runs user scripts only when you allow it for each extension. Until
then the popup shows "User scripts: off" and these steps:

1. Open `chrome://extensions`.
2. Find Userscripts and click **Details**.
3. Turn on **Allow User Scripts**.
4. Reopen the popup. It shows "User scripts: on".

The **Open extension details** button in the popup goes straight to step 3.

## Source URL

Open the options (the **Options** button in the popup, or **Extension
options** in the details page) and set the source URL: the URL of the script
manifest. For a GitHub repository, use the raw URL of the file, such as:

```text
https://raw.githubusercontent.com/OWNER/REPO/main/scripts/manifest.json
```

- The extension can read `raw.githubusercontent.com` and `api.github.com`
  without asking.
- Another host must be https. When you save, Chrome asks you to allow the
  extension to read that host. If you deny, nothing is saved.
- `http://localhost` (any port) is allowed for tests. When you save, Chrome
  asks you to allow the extension to read `http://localhost`. Other
  `http://` URLs, and URLs with a user name or password, are rejected.
- Leave the field empty to load no scripts.

The options page also sets how often to sync, from 15 to 1440 minutes with
a default of 30, and can pause scheduled runs.

## Sync

The extension syncs when the browser starts, when it is installed or
updated, when you save the options, every "sync minutes", and when you
click **Sync now** in the popup. A sync reads the manifest, fetches only the
new and changed files, checks each file against its `sha256`, and registers
the scripts. A file with a wrong `sha256` is not loaded; an older good
version stays.

For a `raw.githubusercontent.com` source, the extension asks the GitHub API
for the commit of the branch and reads every file at that commit. If the API
fails (for example past its limit of 60 calls an hour), it reads the branch,
which can be a few minutes stale, and the popup says so.

The popup shows the last sync, its commit and any errors, and the list of
scripts. A script runs on a site only when the extension may access it: when
a script needs a site that it may not access yet, the popup lists the site
and a **Grant access** button.

## Add a script

1. Write the script as a `.js` file in `scripts/`, such as
   `scripts/my-script.js`. It runs as is, with no build step.
2. Add an entry to `scripts/manifest.json`:

   ```json
   {
     "id": "my-script",
     "file": "my-script.js",
     "sha256": "",
     "matches": ["https://example.com/*"]
   }
   ```

   - `id`: lowercase letters, digits and `-`, unique.
   - `file`: a file name in `scripts/`, with no folder.
   - `matches`: Chrome match patterns for the pages to run on.
     `excludeMatches` (optional) lists pages to skip.
   - `runAt` (optional): `document_start`, `document_end` or
     `document_idle` (the default).
   - `world` (optional): `USER_SCRIPT` (the default) or `MAIN`, the page's
     own world.
   - `schedule` (optional): `{ "every": "6h", "url": "https://..." }`. It
     is checked now and runs in a later version.

3. Run `vp run manifest`. It writes the `sha256` of each file into the
   manifest. `vp test` fails while a hash is stale.
4. Commit and push.
5. Click **Sync now** in the popup, or wait for the next sync.
6. If the popup asks, click **Grant access** and allow the sites.

A bad entry is skipped and shown in the popup; the other scripts still load.
A manifest that cannot be read or has a bad `version` loads nothing, and the
scripts of the last good sync stay.

### Test with a local server

`vp run serve` serves `scripts/` at
`http://localhost:8080/scripts/manifest.json` and a test page at
`http://localhost:8080/`. Set that manifest URL as the source and allow
`localhost` when Chrome asks. The `hello` script sets
`data-userscripts-hello` on the `<html>` element of the test page. Edit
`scripts/hello.js`, run `vp run manifest`, click **Sync now** and reload
the page to see the change.

## Development

```sh
corepack pnpm@12.29.0 install
export PATH=$PWD/node_modules/.bin:$PATH
vp run build              # dist/ for "Load unpacked"
vp run pack               # userscripts-<version>.zip
vp run release 1.2.3      # set the version in manifest.json and package.json
vp run manifest           # write the sha256 of each script into the manifest
vp run serve              # serve scripts/ on http://localhost:8080
vp check                  # format, lint and type check
vp test                   # unit tests
project-standards fix && project-standards check   # the shared checks
```

`AGENTS.md` has the rules for code in this repository.
