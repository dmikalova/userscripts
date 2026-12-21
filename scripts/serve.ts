/**
 * Serve is a dev server for a browser check of sync (vp run serve). It
 * serves the script manifest and the script files at /scripts/ and a plain
 * test page at /, on 127.0.0.1 only. It reads the files on each request, so
 * an edit shows at the next "Sync now". Set PORT to change the port (8080).
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 8080);
const fileRe = /^\/scripts\/(manifest\.json|[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.js)$/;

const page = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Userscripts test page</title></head>
  <body>
    <h1>Userscripts test page</h1>
    <p>The hello script sets data-userscripts-hello on the html element.</p>
  </body>
</html>
`;

const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  const send = (status: number, type: string, body: string | Buffer): void => {
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain", "GET only\n");
  if (path === "/") return send(200, "text/html; charset=utf-8", page);
  const m = fileRe.exec(path);
  if (!m) return send(404, "text/plain", "not found\n");
  const name = m[1] ?? "";
  const type = name.endsWith(".json") ? "application/json" : "text/javascript";
  readFile(new URL(name, import.meta.url)).then(
    (body) => send(200, `${type}; charset=utf-8`, body),
    () => send(404, "text/plain", "not found\n"),
  );
});

server.listen(port, "127.0.0.1", () => {
  console.log(
    `serve: http://localhost:${port}/ and http://localhost:${port}/scripts/manifest.json`,
  );
});
