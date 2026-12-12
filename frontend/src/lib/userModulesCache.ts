import { getJson } from "./api";

export type UserModule = {
  id: string;
  parent_id: string | null;
  label: string;
  icon: string | null;
  route: string | null;
  module_type: "menu" | "tab" | "section";
  sort_order: string;
  permission_codes: string[];
  key: string | null; // NEW - from merged backend
};

// In-memory only, same as keyCache / accountsCache: no localStorage, no IndexedDB.
// Full reload on refresh is accepted — cache is refilled at login.
let moduleCache: UserModule[] | null = null;

export function getUserModulesCache(): UserModule[] | null {
  return moduleCache ? [...moduleCache] : null;
}

export function setUserModulesCache(rows: UserModule[]): void {
  moduleCache = [...rows];
}

export function clearUserModulesCache(): void {
  moduleCache = null;
}

// Sync: fetch once, fill cache. Called at login, like syncAccounts / syncKeyConfiguration.
// Never throws — a failed fetch just leaves cache empty, menu shows nothing.
export async function syncUserModules(): Promise<UserModule[]> {
  try {
    const d = (await getJson("/user_modules")) as { modules: UserModule[] };
    const rows = d.modules ?? [];
    setUserModulesCache(rows);
    return rows;
  } catch {
    return getUserModulesCache() ?? [];
  }
}
