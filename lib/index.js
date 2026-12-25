/**
 * Host half of dsh-apple-sidebar.
 *
 * The sidebar is deliberately client-only: usage, live balance and session
 * activity all have first-party browser APIs, so this plugin needs no host
 * routes, no secrets and no extra background process.
 */

export const name = 'dsh-apple-sidebar';
export const inject = [];

/** Register the bundle. The browser half is loaded from `exports["./client"]`. */
export function apply() {}
