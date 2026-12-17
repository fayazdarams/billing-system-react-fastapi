//KeyCache is no more used as keys are now stitched with menu

import { getJson } from "./api";

export type KeyRow = { key: string; functionality: string };

// In-memory only, same as accountsCache: no localStorage, no IndexedDB.
// Full reload on refresh is accepted — the cache is refilled at login.

// No owner: only one user is logged in at a time in this tab, and
// logout clears the cache — so the cache always belongs to the
// user who is currently logged in. No second user to guard against.
let keyCache: KeyRow[] | null = null;

export function getKeyCache(): KeyRow[] | null {
  return keyCache ? [...keyCache] : null;
}

export function setKeyCache(rows: KeyRow[]): void {
  keyCache = [...rows];
}

export function clearKeyCache(): void {
  keyCache = null;
}

// Sync: fetch once, fill the cache. Called at login, like syncAccounts.
// Never throws — a failed fetch just leaves the cache empty
// and the menu works without badges.
export async function syncKeyConfiguration(): Promise<KeyRow[]> {
  try {
    const d = (await getJson("/key_configuration")) as { rows: KeyRow[] };
    const rows = d.rows ?? [];
    setKeyCache(rows);
    return rows;
  } catch {
    return getKeyCache() ?? [];
  }
}
