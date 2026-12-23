/**
 * PRELUDE runs before each USER_SCRIPT script, in the same world. It is a
 * stub for now; the state API (userscripts.state, run, log) replaces it in
 * child task 5 of docs/plans/userscripts-loader.md.
 */
export const PRELUDE = "globalThis.userscripts = Object.freeze({ version: 0 });";
