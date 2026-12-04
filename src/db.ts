import { defaultCategories, ensureIncomeCategories } from "./categories";
import { sanitizeOffer, sanitizePosted, sanitizeRecurringItem, sanitizeWeeklyBudget } from "./recurring";
import type { Category, OpeningBalance, RecurringItem, Snapshot, Transaction } from "./types";
import { DEFAULT_WEEKLY_BUDGET_CENTS } from "./week";
import { isRealDate } from "./time";

const DB_NAME = "jizhang";
const DB_VERSION = 3;
const SNAPSHOT_KEY = "snapshot";
const LOCAL_KEY = "jizhang.v1";

export function emptySnapshot(): Snapshot {
  return {
    categories: [],
    transactions: [],
    budgets: {},
    defaultBudgetCents: null,
    lastExportAt: null,
    weeklyBudgetCents: DEFAULT_WEEKLY_BUDGET_CENTS,
    recurring: [],
    recurringPosted: [],
    openingBalance: null,
    suggestions: { fixed: "pending", income: "pending" },
  };
}

function readOpening(value: unknown): OpeningBalance | null {
  if (!isRecord(value)) return null;
  if (typeof value.amountCents !== "number" || !Number.isInteger(value.amountCents) || value.amountCents < 0 || value.amountCents > 100_000_000_00) return null;
  if (typeof value.date !== "string" || !isRealDate(value.date)) return null;
  return { amountCents: value.amountCents, date: value.date };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function migrateSnapshot(raw: unknown): Snapshot | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.categories) || !Array.isArray(raw.transactions)) return null;
  const budgets = isRecord(raw.budgets) ? (raw.budgets as Record<string, number>) : {};
  const recurring = Array.isArray(raw.recurring)
    ? raw.recurring.map((item) => sanitizeRecurringItem(item)).filter((item): item is RecurringItem => item !== null)
    : [];
  const suggestions = isRecord(raw.suggestions) ? raw.suggestions : {};
  return {
    categories: raw.categories as Category[],
    transactions: raw.transactions as Transaction[],
    budgets,
    defaultBudgetCents: typeof raw.defaultBudgetCents === "number" ? raw.defaultBudgetCents : null,
    lastExportAt: typeof raw.lastExportAt === "number" ? raw.lastExportAt : null,
    weeklyBudgetCents: sanitizeWeeklyBudget(raw.weeklyBudgetCents) ?? DEFAULT_WEEKLY_BUDGET_CENTS,
    recurring,
    recurringPosted: sanitizePosted(raw.recurringPosted) ?? [],
    openingBalance: readOpening(raw.openingBalance),
    suggestions: { fixed: sanitizeOffer(suggestions.fixed), income: sanitizeOffer(suggestions.income) },
  };
}

function isLegacy(raw: unknown): boolean {
  if (!isRecord(raw)) return true;
  const suggestions = isRecord(raw.suggestions) ? raw.suggestions : null;
  return (
    typeof raw.weeklyBudgetCents !== "number" ||
    !Array.isArray(raw.recurring) ||
    !Array.isArray(raw.recurringPosted) ||
    !suggestions ||
    !("income" in suggestions) ||
    !("openingBalance" in raw)
  );
}

type Loaded = { snapshot: Snapshot | null; rewrite: boolean };

type Store = {
  read: () => Promise<Loaded>;
  write: (snapshot: Snapshot) => Promise<void>;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "key" });
      const tx = request.transaction;
      if (!tx || event.oldVersion < 1) return;
      const store = tx.objectStore("kv");
      const getReq = store.get(SNAPSHOT_KEY);
      getReq.onsuccess = () => {
        const row = getReq.result as { value?: unknown } | undefined;
        if (!row || !isLegacy(row.value)) return;
        const migrated = migrateSnapshot(row.value);
        if (migrated) store.put({ key: SNAPSHOT_KEY, value: migrated });
      };
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function fromStored(raw: unknown): Loaded {
  if (raw == null) return { snapshot: null, rewrite: false };
  return { snapshot: migrateSnapshot(raw), rewrite: isLegacy(raw) };
}

function idbStore(db: IDBDatabase): Store {
  return {
    read: () =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readonly");
        const request = tx.objectStore("kv").get(SNAPSHOT_KEY);
        request.onsuccess = () => {
          const row = request.result as { value?: unknown } | undefined;
          resolve(fromStored(row?.value));
        };
        request.onerror = () => reject(request.error);
      }),
    write: (snapshot) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put({ key: SNAPSHOT_KEY, value: snapshot });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  };
}

function localStore(): Store {
  return {
    read: async () => {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        if (!raw) return { snapshot: null, rewrite: false };
        return fromStored(JSON.parse(raw) as unknown);
      } catch {
        return { snapshot: null, rewrite: false };
      }
    },
    write: async (snapshot) => {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(snapshot));
    },
  };
}

let store: Store | null = null;
let chain: Promise<unknown> = Promise.resolve();

async function getStore(): Promise<Store> {
  if (store) return store;
  try {
    if (typeof indexedDB === "undefined") throw new Error("no idb");
    const db = await openDb();
    store = idbStore(db);
    await store.read();
    return store;
  } catch {
    store = localStore();
    return store;
  }
}

export async function loadSnapshot(): Promise<Snapshot> {
  const active = await getStore();
  const loaded = await active.read();
  const snapshot = loaded.snapshot ?? emptySnapshot();
  let rewrite = loaded.rewrite || loaded.snapshot == null;
  if (snapshot.categories.length === 0) {
    snapshot.categories = defaultCategories();
    rewrite = true;
  } else {
    const ensured = ensureIncomeCategories(snapshot.categories);
    if (ensured.changed) {
      snapshot.categories = ensured.categories;
      rewrite = true;
    }
  }
  if (rewrite) await active.write(snapshot);
  return snapshot;
}

export function persist(snapshot: Snapshot): Promise<void> {
  const copy = structuredClone(snapshot);
  const run = chain.then(async () => {
    const active = await getStore();
    await active.write(copy);
  });
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run.then(() => undefined);
}
