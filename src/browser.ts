/**
 * Browser is the only module that calls chrome.* directly, so a Firefox port
 * changes this file only. Nothing here touches chrome at import time, so the
 * other modules load in tests.
 */

/** Storage is the part of chrome.storage.local that the extension uses. */
export const storage = {
  get: (keys: string | string[]): Promise<Record<string, unknown>> =>
    chrome.storage.local.get(keys),
  set: (items: Record<string, unknown>): Promise<void> => chrome.storage.local.set(items),
};

/** Permissions asks for and checks optional host permissions. */
export const permissions = {
  contains: (origins: string[]): Promise<boolean> => chrome.permissions.contains({ origins }),
  /** request must run inside a user gesture, such as a submit handler. */
  request: (origins: string[]): Promise<boolean> => chrome.permissions.request({ origins }),
};

/**
 * userScriptsAvailable tells whether "Allow User Scripts" is on. Some Chrome
 * versions throw on the access when it is off.
 */
export function userScriptsAvailable(): boolean {
  try {
    return chrome.userScripts !== undefined;
  } catch {
    return false;
  }
}

/** Extension describes this extension and opens its pages. */
export const extension = {
  id: (): string => chrome.runtime.id,
  version: (): string => chrome.runtime.getManifest().version,
  openOptions: (): Promise<void> => chrome.runtime.openOptionsPage(),
  /** openDetails opens the details page, which has "Allow User Scripts". */
  openDetails: async (): Promise<void> => {
    await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  },
  onInstalled: (f: () => void): void => chrome.runtime.onInstalled.addListener(f),
};
