import { getJson } from "../api";

export type UserModule = {
  id: string;
  parent_id: string | null;
  label: string;
  icon: string | null;
  route: string | null;
  module_type: "menu" | "tab" | "section";
  sort_order: string;
  permission_codes: string[];
  basic_permission_codes: string[];
  key: string | null; // NEW - from merged backend
};

// In-memory only, same as keyCache / accountsCache: no localStorage, no IndexedDB.
// Full reload on refresh is accepted — cache is refilled at login.
let moduleCache: UserModule[] | null = null;
let is_store_admin = false;

export function getUserModulesCache(): UserModule[] | null {
  return moduleCache ? [...moduleCache] : null;
}
export function getIsStoreAdmin(): boolean {
  return is_store_admin;
}

export function clearUserModulesCache(): void {
  moduleCache = null;
  is_store_admin = false;
}

export async function syncUserModules(): Promise<void> {
  const res = (await getJson("/user_modules")) as {
    modules: UserModule[];
    is_store_admin: boolean;
  };
  const rows = res.modules ?? [];
  moduleCache = [...rows];
  is_store_admin = res.is_store_admin ?? false;
}
