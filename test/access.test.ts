import { describe, expect, test } from "vite-plus/test";
import { originsFor } from "../src/access.ts";

describe("originsFor", () => {
  test.each([
    [["https://example.com/a/*"], ["https://example.com/*"]],
    [["https://*.example.com/*"], ["https://*.example.com/*"]],
    [["https://example.com:8443/*"], ["https://example.com/*"]],
    [["<all_urls>"], ["https://*/*"]],
    [["*://*/*"], ["https://*/*"]],
    [["https://*/*"], ["https://*/*"]],
    [["*://example.com/*"], ["https://example.com/*"]],
    [["http://localhost/*"], ["http://localhost/*"]],
    [["http://localhost:8080/x"], ["http://localhost/*"]],
    [["*://localhost/*"], ["https://localhost/*", "http://localhost/*"]],
    [["http://example.com/*"], []],
    [["file:///home/*"], []],
    [
      ["https://a.com/1", "https://a.com/2", "https://b.com/*"],
      ["https://a.com/*", "https://b.com/*"],
    ],
  ])("%j asks for %j", (patterns, want) => {
    expect(originsFor(patterns)).toEqual(want);
  });
});
