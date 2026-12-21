/**
 * serial wraps fn so that one call runs at a time. A call during a run waits
 * for it, and then one more run starts, so the caller always sees a run that
 * began after its call. Calls that arrive while that follow-up waits share
 * it.
 */
export function serial<T>(fn: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  let queued: Promise<T> | null = null;
  const start = (): Promise<T> => {
    const p: Promise<T> = Promise.resolve()
      .then(fn)
      .finally(() => {
        if (running === p) running = null;
      });
    running = p;
    return p;
  };
  return () => {
    if (running === null) return start();
    queued ??= running
      .catch(() => undefined)
      .then(() => {
        queued = null;
        return start();
      });
    return queued;
  };
}
