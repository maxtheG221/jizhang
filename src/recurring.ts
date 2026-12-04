import { fallbackCategory } from "./categories";
import { isRealDate, weekStartMonday, shiftISO } from "./time";
import type { Category, Frequency, Kind, OfferState, RecurringItem, Snapshot, Transaction } from "./types";

export type FixedPreset = {
  key: "gym" | "revolut" | "grok" | "phone" | "youtube";
  name: string;
  amountCents: number;
  frequency: Frequency;
  categoryName: string;
};

export const FIXED_PRESETS: readonly FixedPreset[] = [
  { key: "gym", name: "健身房", amountCents: 899, frequency: "weekly", categoryName: "健身" },
  { key: "revolut", name: "Revolut", amountCents: 6_000, frequency: "monthly", categoryName: "其他" },
  { key: "grok", name: "Grok", amountCents: 3_500, frequency: "monthly", categoryName: "娛樂" },
  { key: "phone", name: "電話費", amountCents: 1_999, frequency: "monthly", categoryName: "其他" },
  { key: "youtube", name: "YouTube", amountCents: 1_299, frequency: "monthly", categoryName: "娛樂" },
];

const WEEKLY_CAP = 1040;
const MONTHLY_CAP = 240;

export function recurringKey(id: string, date: string): string {
  return `${id}|${date}`;
}

export function recurringTxnId(id: string, date: string): string {
  return `rec-${id}-${date}`;
}

export function sanitizeOffer(value: unknown): OfferState {
  return value === "added" || value === "dismissed" || value === "pending" ? value : "pending";
}

export function sanitizeWeeklyBudget(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 100_000_000_00) return null;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function sanitizeRecurringItem(value: unknown): RecurringItem | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !value.id || value.id.length > 80) return null;
  if (typeof value.name !== "string") return null;
  const name = value.name.trim();
  if (!name || name.length > 40) return null;
  if (typeof value.amountCents !== "number" || !Number.isInteger(value.amountCents) || value.amountCents <= 0 || value.amountCents > 100_000_000_00) {
    return null;
  }
  if (typeof value.categoryId !== "string" || !value.categoryId || value.categoryId.length > 80) return null;
  if (value.frequency !== "weekly" && value.frequency !== "monthly") return null;
  if (typeof value.startDate !== "string" || !isRealDate(value.startDate)) return null;
  if (typeof value.active !== "boolean") return null;
  if (value.kind !== undefined && value.kind !== "expense" && value.kind !== "income") return null;
  const kind: Kind = value.kind === "income" ? "income" : "expense";
  if (kind === "expense" && typeof value.countsInWeeklyBudget !== "boolean") return null;
  return {
    id: value.id,
    name,
    amountCents: value.amountCents,
    categoryId: value.categoryId,
    frequency: value.frequency,
    startDate: value.startDate,
    active: value.active,
    countsInWeeklyBudget: kind === "income" ? false : value.countsInWeeklyBudget === true,
    kind,
  };
}

export function sanitizePosted(value: unknown): string[] | null {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const keys: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || item.length < 3 || item.length > 160 || !item.includes("|")) return null;
    keys.push(item);
  }
  return [...new Set(keys)].sort();
}

function monthShift(iso: string, months: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const cursor = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1 + months, 1));
  const y = cursor.getUTCFullYear();
  const m = cursor.getUTCMonth();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const d = Math.min(day ?? 1, last);
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function dueDates(item: Pick<RecurringItem, "frequency" | "startDate">, todayIso: string): string[] {
  if (!isRealDate(item.startDate) || !isRealDate(todayIso) || item.startDate > todayIso) return [];
  if (item.frequency === "weekly") {
    const startMs = Date.parse(`${item.startDate}T00:00:00Z`);
    const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
    const periods = Math.floor(Math.round((todayMs - startMs) / 86_400_000) / 7);
    if (periods < 0) return [];
    const begin = Math.max(0, periods - (WEEKLY_CAP - 1));
    const dates: string[] = [];
    for (let index = begin; index <= periods; index += 1) dates.push(shiftISO(item.startDate, index * 7));
    return dates;
  }
  const [sy, sm] = item.startDate.split("-").map(Number);
  const [ty, tm] = todayIso.split("-").map(Number);
  let months = (ty! - sy!) * 12 + (tm! - sm!);
  if (monthShift(item.startDate, months) > todayIso) months -= 1;
  if (months < 0) return [];
  const begin = Math.max(0, months - (MONTHLY_CAP - 1));
  const dates: string[] = [];
  for (let index = begin; index <= months; index += 1) {
    const due = monthShift(item.startDate, index);
    if (due >= item.startDate && due <= todayIso) dates.push(due);
  }
  return dates;
}

export function categoryIdByName(categories: Category[], name: string, kind: Kind = "expense"): string {
  return categories.find((category) => category.kind === kind && category.name === name)?.id ?? fallbackCategory(categories, kind)?.id ?? "";
}

export const MOM_AMOUNT_CENTS = 122_500;

export function incomePresetItem(categories: Category[], todayIso: string): RecurringItem {
  return {
    id: "preset-mom",
    name: "媽媽匯款",
    amountCents: MOM_AMOUNT_CENTS,
    categoryId: categoryIdByName(categories, "家人匯款", "income"),
    frequency: "monthly",
    startDate: `${todayIso.slice(0, 7)}-01`,
    active: true,
    countsInWeeklyBudget: false,
    kind: "income",
  };
}

export function presetItem(preset: FixedPreset, categories: Category[], todayIso: string): RecurringItem {
  const namedGym = categories.find((category) => category.kind === "expense" && category.name === "健身");
  const originalGym = categories.find((category) => category.id === "exp-5" && category.kind === "expense");
  const categoryId =
    preset.key === "gym" ? namedGym?.id ?? originalGym?.id ?? categoryIdByName(categories, "其他") : categoryIdByName(categories, preset.categoryName);
  return {
    id: `preset-${preset.key}`,
    name: preset.name,
    amountCents: preset.amountCents,
    categoryId,
    frequency: preset.frequency,
    startDate: preset.frequency === "weekly" ? weekStartMonday(todayIso) : todayIso,
    active: true,
    countsInWeeklyBudget: false,
    kind: "expense",
  };
}

export function missingPresets(recurring: readonly RecurringItem[]): readonly FixedPreset[] {
  const names = new Set(recurring.map((item) => item.name));
  const ids = new Set(recurring.map((item) => item.id));
  return FIXED_PRESETS.filter((preset) => !names.has(preset.name) && !ids.has(`preset-${preset.key}`));
}

/** Weekly amounts are spread across a 52-week year so the recurring screen can show one monthly figure. */
export function monthlyEquivalentCents(item: Pick<RecurringItem, "amountCents" | "frequency">): number {
  if (item.frequency === "monthly") return item.amountCents;
  return Math.round((item.amountCents * 52) / 12);
}

export function monthlyFixedCents(items: readonly (Pick<RecurringItem, "amountCents" | "frequency" | "active"> & { kind?: Kind })[]): number {
  return items.filter((item) => item.active && item.kind !== "income").reduce((sum, item) => sum + monthlyEquivalentCents(item), 0);
}

export function setRecurringCounts(snapshot: Snapshot, id: string, counts: boolean): Snapshot {
  const next = structuredClone(snapshot);
  const item = next.recurring.find((entry) => entry.id === id);
  if (!item || item.countsInWeeklyBudget === counts) return next;
  item.countsInWeeklyBudget = counts;
  for (const txn of next.transactions) {
    if (txn.recurringId === id) txn.countsInWeeklyBudget = counts;
  }
  return next;
}

export function materializeRecurring(snapshot: Snapshot, todayIso: string, now: number): { snapshot: Snapshot; added: number; changed: boolean } {
  const next = structuredClone(snapshot);
  const posted = new Set(next.recurringPosted);
  const ids = new Set(next.transactions.map((txn) => txn.id));
  let added = 0;
  let changed = false;
  const remember = (key: string): void => {
    if (posted.has(key)) return;
    posted.add(key);
    changed = true;
  };
  for (const item of next.recurring) {
    for (const date of dueDates(item, todayIso)) {
      const key = recurringKey(item.id, date);
      const txnId = recurringTxnId(item.id, date);
      if (posted.has(key) || ids.has(txnId)) {
        remember(key);
        continue;
      }
      if (!item.active) {
        if (date < todayIso) remember(key);
        continue;
      }
      const kind: Kind = item.kind === "income" ? "income" : "expense";
      const categoryOk = next.categories.some((category) => category.id === item.categoryId && category.kind === kind);
      const categoryId = categoryOk ? item.categoryId : fallbackCategory(next.categories, kind)?.id;
      if (!categoryId) {
        remember(key);
        continue;
      }
      const txn: Transaction = {
        id: txnId,
        kind,
        amountCents: item.amountCents,
        categoryId,
        note: item.name,
        date,
        createdAt: now,
        updatedAt: now,
        recurringId: item.id,
        countsInWeeklyBudget: kind === "income" ? false : item.countsInWeeklyBudget,
      };
      next.transactions.push(txn);
      ids.add(txnId);
      remember(key);
      added += 1;
    }
  }
  if (changed) next.recurringPosted = [...posted].sort();
  return { snapshot: next, added, changed };
}

export function frequencyLabel(frequency: Frequency): string {
  return frequency === "weekly" ? "每週" : "每月";
}
