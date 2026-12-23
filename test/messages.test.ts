import { describe, expect, test } from "vite-plus/test";
import { fromOwnPage, isSyncRequest } from "../src/messages.ts";

const id = "abcdefghijklmnopabcdefghijklmnop";
const prefix = `chrome-extension://${id}/`;

describe("isSyncRequest", () => {
  test("accepts a sync request", () => {
    expect(isSyncRequest({ type: "sync" })).toBe(true);
  });

  test.each([null, undefined, "sync", { type: "other" }, {}, []])("rejects %j", (m) => {
    expect(isSyncRequest(m)).toBe(false);
  });
});

describe("fromOwnPage", () => {
  test("accepts the popup", () => {
    expect(fromOwnPage({ id, url: `${prefix}dist/popup.html` }, id, prefix)).toBe(true);
  });

  test.each([
    ["another extension", { id: "x".repeat(32), url: `${prefix}dist/popup.html` }],
    ["a content script on a page", { id, url: "https://example.com/" }],
    ["no URL", { id, url: undefined }],
    ["no id", { id: undefined, url: `${prefix}dist/popup.html` }],
    ["a look-alike origin", { id, url: `chrome-extension://${id}x/popup.html` }],
  ])("rejects %s", (_, sender) => {
    expect(fromOwnPage(sender, id, prefix)).toBe(false);
  });
});
