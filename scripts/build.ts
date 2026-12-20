/**
 * Build bundles each entry of the extension to one classic script in dist/
 * and copies the pages next to them. With --pack it also writes
 * userscripts-<version>.zip for the browser stores.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "vite-plus";
import { zip } from "./zip.ts";

const entries = ["bg", "popup", "options"];
const pages = ["popup.html", "options.html", "page.css"];

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");

for (const name of entries) {
  await build({
    configFile: false,
    logLevel: "warn",
    build: {
      outDir: "dist",
      emptyOutDir: false,
      minify: false,
      sourcemap: true,
      target: "es2022",
      lib: {
        entry: `src/${name}.ts`,
        formats: ["iife"],
        name,
        fileName: () => `${name}.js`,
      },
    },
  });
}

for (const f of pages) {
  copyFileSync(`src/${f}`, `dist/${f}`);
}

if (process.argv.includes("--pack")) {
  const { version } = JSON.parse(readFileSync("manifest.json", "utf8")) as { version: string };
  const out = `userscripts-${version}.zip`;
  const names = [
    "manifest.json",
    ...readdirSync("dist")
      .sort()
      .map((f) => `dist/${f}`),
    "LICENSE",
  ];
  writeFileSync(out, zip(names.map((name) => ({ name, data: readFileSync(name) }))));
  console.log(out);
}
