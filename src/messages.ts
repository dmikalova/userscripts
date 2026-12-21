/**
 * Messages are the requests that the extension pages send to the worker.
 * The worker answers only its own pages.
 */
import type { Sender } from "./browser.ts";

export type SyncRequest = { type: "sync" };

export function isSyncRequest(msg: unknown): msg is SyncRequest {
  return msg !== null && typeof msg === "object" && (msg as { type?: unknown }).type === "sync";
}

/** fromOwnPage tells whether a message comes from a page of this extension. */
export function fromOwnPage(sender: Sender, id: string, pagePrefix: string): boolean {
  return sender.id === id && sender.url !== undefined && sender.url.startsWith(pagePrefix);
}
