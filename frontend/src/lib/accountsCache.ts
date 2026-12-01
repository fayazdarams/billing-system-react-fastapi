//Cache for account Master

import { getJson } from "./api";

export type AccountRow = {
  id: number;
  storenumber: number;
  name: string;
  address: string;
  mobile: string;
  whatsapp: string;
  email: string | null;
  aadhar: string | null;
  gstin: string | null;
  pan: string | null;
  openingBalance: string;
  openingBalanceType: string;
  category: string;
  createdAt: string | null;
  updatedAt: string | null;
};

type DeltaRow = AccountRow | { id: number; action: "delete" };

// Module state - NOT React state. Keeps data when AccountsTable unmounts.
let cache: AccountRow[] = [];
let lastMutationId = 0;
let seeded = false;
let syncing: Promise<void> | null = null;

export function getAccountCache() {
  return [...cache];
}
export function getLastMutationId() {
  return lastMutationId;
}

export function upsertAccountInCache(row: AccountRow) {
  const i = cache.findIndex((a) => a.id === row.id);
  if (i >= 0) {
    // New array, new object for changed row, same objects for others
    cache = cache.map((a) => (a.id === row.id ? { ...a, ...row } : a));
  } else {
    cache = [...cache, row].sort((a, b) => a.id - b.id);
  }
}

export function removeAccountFromCache(id: number) {
  cache = cache.filter((a) => a.id !== id);
}

export function isSeeded() {
  return seeded;
}

//Fill Cache. If cache already filled update it

export function syncAccounts(storenumber: number): Promise<void> {
  if (syncing) return syncing;
  syncing = (async () => {
    if (!seeded) {
      const res = await getJson(`/accounts?storenumber=${storenumber}`);
      cache = res.accounts ?? res;
      lastMutationId = res.lastMutationId ?? 0;
      seeded = true;
      return;
    }

    const res = await getJson(`/accounts/delta?since_id=${lastMutationId}&storenumber=${storenumber}`);
    const delta: DeltaRow[] = res.delta ?? [];
    if (delta.length === 0) return;

    // Process IN ORDER (backend returns ORDER BY mutation_id)
    for (const d of delta) {
      if ("action" in d && d.action === "delete") {
        removeAccountFromCache(d.id);
      } else {
        upsertAccountInCache(d as AccountRow);
      }
    }
    lastMutationId = res.lastMutationId;
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

export async function getFreshAccountForEdit(storenumber: number, id: number): Promise<AccountRow | null> {
  if (syncing) {
    await syncing;
    return cache.find((a) => a.id === id) ?? null;
  }

  // 1 hit: mutation + fresh account together, filtered to this id
  const res = await getJson(`/accounts/delta?since_id=${lastMutationId}&storenumber=${storenumber}&entityKey=${id}`);
  const delta: DeltaRow[] = res.delta ?? [];
  const d = delta[0];

  if (!d) {
    return cache.find((a) => a.id === id) ?? null;
  }

  if ("action" in d && d.action === "delete") {
    removeAccountFromCache(id);
    return null;
  }

  const fresh = d as AccountRow;
  upsertAccountInCache(fresh);
  return fresh;

  // lastMutationId NOT updated here beacuse We are fetching only one mutated account here
}
