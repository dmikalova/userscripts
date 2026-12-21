/**
 * Browser is the only module that calls chrome.* directly, so a Firefox port
 * changes this file only. Nothing here touches chrome at import time, so the
 * other modules load in tests.
 */
import type { UserScriptsApi } from "./sync.ts";

/** Storage is the part of chrome.storage.local that the extension uses. */
export const storage = {
  get: (keys: string | string[]): Promise<Record<string, unknown>> =>
    chrome.storage.local.get(keys),
  set: (items: Record<string, unknown>): Promise<void> => chrome.storage.local.set(items),
  remove: (keys: string | string[]): Promise<void> => chrome.storage.local.remove(keys),
  /** onChanged calls f with the keys that changed in local storage. */
  onChanged: (f: (keys: string[]) => void): void => {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local") f(Object.keys(changes));
    });
  },
};

/** Alarms wakes the worker on a schedule. */
export const alarms = {
  /** set creates or replaces a repeating alarm. */
  set: (name: string, periodInMinutes: number): Promise<void> =>
    chrome.alarms.create(name, { periodInMinutes }),
  onAlarm: (f: (name: string) => void): void => chrome.alarms.onAlarm.addListener((a) => f(a.name)),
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
    // Since Chrome 138 the API is there but its calls throw while it is off.
    void chrome.userScripts.getScripts();
    return true;
  } catch {
    return false;
  }
}

/** userScripts gives the userScripts API, or null while it is off. */
export function userScripts(): UserScriptsApi | null {
  if (!userScriptsAvailable()) return null;
  return {
    getScripts: () => chrome.userScripts.getScripts(),
    register: (s) => chrome.userScripts.register(s),
    update: (s) => chrome.userScripts.update(s),
    unregister: (f) => chrome.userScripts.unregister(f),
  };
}

/**
/** Sender is the sender of a runtime message. */
export type Sender = { id: string | undefined; url: string | undefined };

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
  onStartup: (f: () => void): void => chrome.runtime.onStartup.addListener(f),
  /** pageUrl gives the URL prefix of the extension's own pages. */
  pageUrl: (): string => chrome.runtime.getURL(""),
  /**
   * onMessage answers a message with the promise that f gives, or ignores it
   * when f gives undefined.
   */
  onMessage: (f: (msg: unknown, sender: Sender) => Promise<unknown> | undefined): void => {
    chrome.runtime.onMessage.addListener((msg, sender, respond) => {
      const answer = f(msg, { id: sender.id, url: sender.url });
      if (answer === undefined) return false;
      answer.then(respond, () => respond(undefined));
      return true;
    });
  },
  sendMessage: (msg: unknown): Promise<unknown> => chrome.runtime.sendMessage(msg),
};
