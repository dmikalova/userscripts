/**
 * Source turns the source URL from the settings into the URLs that a sync
 * reads. A raw GitHub URL is pinned to the commit of its ref, so the
 * manifest and the files come from the same commit and the CDN cache cannot
 * mix two versions. Other URLs are read as they are.
 */

export type Fetch = typeof fetch;

export type Source = {
  /** commit is the SHA, or null when the URLs are not pinned. */
  commit: string | null;
  /** note says why a GitHub source is not pinned, or is null. */
  note: string | null;
  manifestUrl: string;
  /** fileUrl gives the URL of a script file next to the manifest. */
  fileUrl(file: string): string;
  /** cache is "default" at a SHA, which never changes, else "no-store". */
  cache: RequestCache;
};

export const apiNote = "GitHub API unavailable; read the branch";

const apiTimeoutMs = 10_000;
const readTimeoutMs = 30_000;
const shaRe = /^[0-9a-f]{40}$/;
const nameRe = /^[A-Za-z0-9_.-]+$/;

/**
 * fetchSafe fetches with no cookies and no redirect, and gives the response
 * to use. The timeout covers the body too.
 */
async function fetchSafe<T>(
  f: Fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  use: (res: Response) => Promise<T>,
): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(
    () => ctl.abort(new Error(`timed out after ${timeoutMs / 1000} s`)),
    timeoutMs,
  );
  try {
    const res = await f(url, {
      ...init,
      credentials: "omit",
      redirect: "error",
      signal: ctl.signal,
    });
    return await use(res);
  } finally {
    clearTimeout(timer);
  }
}

/** source builds a Source whose files sit next to the manifest. */
function source(manifestUrl: string, commit: string | null, note: string | null): Source {
  const base = new URL(".", manifestUrl).href;
  return {
    commit,
    note,
    manifestUrl,
    cache: commit ? "default" : "no-store",
    fileUrl(file: string): string {
      const url = new URL(file, manifestUrl).href;
      if (!url.startsWith(base) || url.slice(base.length).includes("/")) {
        throw new Error("a script file must sit next to the manifest");
      }
      return url;
    },
  };
}

/** commitOf asks the GitHub API for the SHA of a ref, or gives null. */
async function commitOf(
  f: Fetch,
  owner: string,
  repo: string,
  ref: string,
): Promise<string | null> {
  try {
    return await fetchSafe(
      f,
      `https://api.github.com/repos/${owner}/${repo}/commits/${ref}`,
      { headers: { Accept: "application/vnd.github.sha" }, cache: "no-store" },
      apiTimeoutMs,
      async (res) => {
        if (res.status !== 200) return null;
        const body = (await res.text()).trim();
        return shaRe.test(body) ? body : null;
      },
    );
  } catch {
    return null;
  }
}

/** resolve pins a raw GitHub URL to a commit; other URLs pass through. */
export async function resolve(sourceUrl: string, f: Fetch): Promise<Source> {
  const url = new URL(sourceUrl);
  const parts = url.pathname.split("/").slice(1);
  if (
    url.hostname !== "raw.githubusercontent.com" ||
    url.protocol !== "https:" ||
    parts.length < 4
  ) {
    return source(url.href, null, null);
  }
  const [owner = "", repo = "", ref = "", ...rest] = parts;
  const at = (r: string): string =>
    `https://raw.githubusercontent.com/${owner}/${repo}/${r}/${rest.join("/")}`;
  if (shaRe.test(ref)) return source(at(ref), ref, null);
  const sha = nameRe.test(owner) && nameRe.test(repo) ? await commitOf(f, owner, repo, ref) : null;
  return sha ? source(at(sha), sha, null) : source(at(ref), null, apiNote);
}

/** readText fetches a text file with a size cap in bytes and a timeout. */
export async function readText(
  url: string,
  cache: RequestCache,
  f: Fetch,
  max: number,
): Promise<string> {
  return fetchSafe(f, url, { cache }, readTimeoutMs, (res) => readBody(res, max));
}

async function readBody(res: Response, max: number): Promise<string> {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const tooBig = `larger than ${max} bytes`;
  if (Number(res.headers.get("content-length") ?? 0) > max) throw new Error(tooBig);
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new Error(tooBig);
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  // ignoreBOM keeps a byte order mark, so the text hashes to the file's bytes.
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}
