# userscripts

Userscripts is a personal Chrome extension (Manifest V3). It runs the user
scripts of a source repository. You set the source once in the options;
after that, a push to the repository changes the scripts in every browser
without a store release. The design is in
`docs/adr/0001-loader-design.md`.

This version is the extension shell: the popup, the options page and the
settings. Sync and the scripts come next (see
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
- `http://localhost` (any port) is allowed for tests. Other `http://` URLs,
  and URLs with a user name or password, are rejected.
- Leave the field empty to load no scripts.

The options page also sets how often to sync, from 15 to 1440 minutes with
a default of 30, and can pause scheduled runs.

## Add a script

Not yet. The manifest format and sync come with the next task. ADR 0001
describes the format: a `scripts/manifest.json` that lists each script file
with its ID, `sha256`, match patterns and an optional schedule.

## Development

```sh
corepack pnpm@12.29.0 install
export PATH=$PWD/node_modules/.bin:$PATH
vp run build              # dist/ for "Load unpacked"
vp run pack               # userscripts-<version>.zip
vp run release 1.2.3      # set the version in manifest.json and package.json
vp check                  # format, lint and type check
vp test                   # unit tests
project-standards fix && project-standards check   # the shared checks
```

`AGENTS.md` has the rules for code in this repository.
