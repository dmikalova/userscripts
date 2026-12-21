# userscripts

Userscripts is a Manifest V3 browser extension. It runs the user scripts of
a source repository that the user sets in the options page. The design is
in `docs/adr/0001-loader-design.md` and `docs/plans/userscripts-loader.md`.

## Rules

- Call `chrome.*` only in `src/browser.ts`. The other modules import it, so
  a Firefox port changes one file. A test fails when another file in `src/`
  uses `chrome.`.
- Do not use `eval`, `new Function`, `innerHTML` with data, or a remote
  `<script>`. Set text with `textContent`. Only `chrome.userScripts` runs
  fetched code.
- Do not hard-code a script URL in the bundle. The source URL is a
  setting.
- Keep tokens out of logs, user scripts and pages.
- Keep the pages plain DOM and TypeScript: labelled controls, keyboard
  access, visible focus, and light and dark colors from `src/page.css`.

## Development

- Install: `corepack pnpm@12.29.0 install`. It puts `vp` in
  `node_modules/.bin`, which is not on the PATH of den, so add it:
  `export PATH=$PWD/node_modules/.bin:$PATH`.
- Build: `vp run build` writes `dist/`. Pack: `vp run pack` writes
  `userscripts-<version>.zip`.
- Release: `vp run release <x.y.z>` sets the version in `manifest.json` and
  `package.json`. Commit with the message that it prints. There is no
  publish workflow yet.
- Check: `project-standards fix && project-standards check`, then
  `vp check` and `vp test`.
- To test, run `vp run build`, open `chrome://extensions`, turn on
  Developer mode, click "Load unpacked" and pick the repository folder (the
  one with `manifest.json`, not `dist/`).
