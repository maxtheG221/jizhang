import { describe, expect, it } from "vitest";
import { effectiveWeeklyRemaining, incomeOvershoot, spendableIncomeCents, totalBalanceCents } from "../src/balance";
import { buildBackup, buildCsv, isBackupStale, mergeSnapshots, shouldWarnBackup, snapshotFromBackup, validateBackup } from "../src/backup";
import { addCategory, applyDeleteCategory, defaultCategories, planDeleteCategory } from "../src/categories";
import { migrateSnapshot } from "../src/db";
import { formatEUR, parseAmountToCents, sharePercents } from "../src/money";
import { dueDates, FIXED_PRESETS, incomePresetItem, materializeRecurring, missingPresets, monthlyFixedCents, presetItem } from "../src/recurring";
import { parisToday, parisWeekStart, shiftMonth, weekStartMonday } from "../src/time";
import type { RecurringItem, Snapshot, Transaction } from "../src/types";
import { daysLeftInWeek, discretionarySpent } from "../src/week";

function txn(partial: Partial<Transaction> & Pick<Transaction, "id" | "categoryId" | "kind" | "amountCents" | "date">): Transaction {
  return {
    note: "",
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

function baseSnapshot(): Snapshot {
  return {
    categories: defaultCategories(),
    transactions: [
      txn({ id: "a", kind: "expense", categoryId: "exp-0", amountCents: 1250, date: "2026-11-09", note: "咖啡" }),
      txn({ id: "b", kind: "income", categoryId: "inc-0", amountCents: 80000, date: "2026-11-01", note: "生活費" }),
    ],
    budgets: { "2026-11": 90000 },
    defaultBudgetCents: 90000,
    lastExportAt: 1,
    weeklyBudgetCents: 10_000,
    recurring: [],
    recurringPosted: [],
    openingBalance: null,
    suggestions: { fixed: "pending", income: "pending" },
  };
}

function recurringItem(partial: Partial<RecurringItem> & Pick<RecurringItem, "id" | "startDate" | "frequency">): RecurringItem {
  return {
    name: "健身房",
    amountCents: 899,
    categoryId: "exp-5",
    active: true,
    countsInWeeklyBudget: false,
    kind: "expense",
    ...partial,
  };
}

describe("money", () => {
  it("formats euros with a grouped comma decimal", () => {
    expect(formatEUR(0)).toBe("€0,00");
    expect(formatEUR(1250)).toBe("€12,50");
    expect(formatEUR(123456)).toBe(`€1\u00A0234,56`);
    expect(formatEUR(-50)).toBe("−€0,50");
  });

  it("parses French and international amounts", () => {
    expect(parseAmountToCents("12,50")).toBe(1250);
    expect(parseAmountToCents("12.5")).toBe(1250);
    expect(parseAmountToCents("12")).toBe(1200);
    expect(parseAmountToCents("€1 234,56")).toBe(123456);
    expect(parseAmountToCents("1.234,56")).toBe(123456);
    expect(parseAmountToCents("1,234.56")).toBe(123456);
    expect(parseAmountToCents(",5")).toBe(50);
    expect(parseAmountToCents("0")).toBeNull();
    expect(parseAmountToCents("12,345")).toBeNull();
    expect(parseAmountToCents("abc")).toBeNull();
  });

  it("rounds shares to 100", () => {
    expect(sharePercents([50, 50])).toEqual([50, 50]);
    const parts = sharePercents([1, 1, 1]);
    expect(parts.reduce((sum, value) => sum + value, 0)).toBe(100);
  });
});

describe("Europe/Paris dates", () => {
  it("uses the Paris calendar around midnight", () => {
    expect(parisToday(new Date("2026-01-14T23:30:00Z"))).toBe("2026-01-15");
    expect(parisToday(new Date("2026-07-14T23:30:00Z"))).toBe("2026-07-15");
    expect(parisToday(new Date("2026-11-09T22:30:00Z"))).toBe("2026-11-09");
    expect(parisToday(new Date("2026-11-09T23:30:00Z"))).toBe("2026-11-10");
  });

  it("shifts months across the year boundary", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("keeps Sunday 23:30 Paris in the same Monday week, including DST", () => {
    expect(weekStartMonday("2026-01-01")).toBe("2025-12-29");
    expect(weekStartMonday("2026-11-15")).toBe("2026-11-09");
    expect(daysLeftInWeek("2026-11-09", "2026-11-09")).toBe(7);
    expect(daysLeftInWeek("2026-11-15", "2026-11-09")).toBe(1);
    expect(daysLeftInWeek("2026-11-16", "2026-11-09")).toBe(0);

    expect(parisWeekStart(new Date("2026-01-11T22:30:00Z"))).toBe("2026-01-05");
    expect(parisWeekStart(new Date("2026-01-11T23:30:00Z"))).toBe("2026-01-12");
    expect(parisWeekStart(new Date("2026-07-12T21:30:00Z"))).toBe("2026-07-06");
    expect(parisWeekStart(new Date("2026-07-12T22:30:00Z"))).toBe("2026-07-13");
    expect(parisWeekStart(new Date("2026-03-29T21:30:00Z"))).toBe("2026-03-23");
    expect(parisWeekStart(new Date("2026-03-29T22:30:00Z"))).toBe("2026-03-30");
    expect(parisWeekStart(new Date("2026-10-25T22:30:00Z"))).toBe("2026-10-19");
    expect(parisWeekStart(new Date("2026-10-25T23:30:00Z"))).toBe("2026-10-26");
  });
});

describe("recurring fixed costs", () => {
  it("presets the five fixed costs outside the weekly budget", () => {
    const today = "2026-12-02";
    const items = FIXED_PRESETS.map((preset) => presetItem(preset, defaultCategories(), today));
    expect(items.map((item) => [item.name, item.amountCents, item.frequency, item.countsInWeeklyBudget])).toEqual([
      ["健身房", 899, "weekly", false],
      ["Revolut", 6000, "monthly", false],
      ["Grok", 3500, "monthly", false],
      ["電話費", 1999, "monthly", false],
      ["YouTube", 1299, "monthly", false],
    ]);
    expect(items[0]?.startDate).toBe("2026-11-30");
    expect(items[0]?.categoryId).toBe("exp-5");
    expect(monthlyFixedCents(items)).toBe(16_694);
    expect(missingPresets(items)).toEqual([]);
  });

  it("backfills missed dates once and does not recreate deleted ones", () => {
    const snapshot = baseSnapshot();
    snapshot.recurring = [recurringItem({ id: "gym", frequency: "weekly", startDate: "2026-11-02" })];
    const first = materializeRecurring(snapshot, "2026-11-16", 10);
    expect(first.added).toBe(3);
    expect(first.snapshot.transactions.map((item) => item.date)).toEqual(["2026-11-09", "2026-11-01", "2026-11-02", "2026-11-09", "2026-11-16"]);
    expect(first.snapshot.transactions.filter((item) => item.recurringId === "gym").every((item) => item.countsInWeeklyBudget === false)).toBe(true);

    const second = materializeRecurring(first.snapshot, "2026-11-16", 11);
    expect(second.added).toBe(0);
    expect(second.changed).toBe(false);

    const removed = structuredClone(first.snapshot);
    removed.transactions = removed.transactions.filter((item) => item.date !== "2026-11-02" || item.recurringId !== "gym");
    const third = materializeRecurring(removed, "2026-11-16", 12);
    expect(third.added).toBe(0);

    const inactive = baseSnapshot();
    inactive.recurring = [recurringItem({ id: "gym", frequency: "weekly", startDate: "2026-11-02", active: false })];
    const skipped = materializeRecurring(inactive, "2026-11-16", 13);
    expect(skipped.added).toBe(0);
    expect(skipped.snapshot.recurringPosted).toEqual(["gym|2026-11-02", "gym|2026-11-09"]);
    skipped.snapshot.recurring[0]!.active = true;
    const resumed = materializeRecurring(skipped.snapshot, "2026-11-16", 14);
    expect(resumed.added).toBe(1);
    expect(resumed.snapshot.transactions.filter((item) => item.recurringId === "gym").map((item) => item.date)).toEqual(["2026-11-16"]);
  });

  it("clamps monthly dates and keeps a weekly series across the new year", () => {
    expect(dueDates({ frequency: "monthly", startDate: "2026-01-31" }, "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(dueDates({ frequency: "monthly", startDate: "2024-01-31" }, "2024-03-31")).toEqual(["2024-01-31", "2024-02-29", "2024-03-31"]);
    expect(dueDates({ frequency: "weekly", startDate: "2025-12-29" }, "2026-01-12")).toEqual(["2025-12-29", "2026-01-05", "2026-01-12"]);
  });

  it("leaves excluded recurring expenses out of the weekly discretionary total", () => {
    const transactions = [
      txn({ id: "a", kind: "expense", categoryId: "exp-0", amountCents: 1500, date: "2026-12-02" }),
      txn({ id: "b", kind: "expense", categoryId: "exp-5", amountCents: 899, date: "2026-11-30", countsInWeeklyBudget: false }),
    ];
    expect(discretionarySpent(transactions, "2026-11-30")).toBe(1500);
  });
});

describe("backup", () => {
  it("round-trips through JSON", () => {
    const backup = buildBackup(baseSnapshot(), 1_700_000_000_000);
    const parsed = validateBackup(JSON.parse(JSON.stringify(backup)) as unknown);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(snapshotFromBackup(parsed.backup).transactions).toEqual(baseSnapshot().transactions);
    expect(parsed.backup.lastExportAt).toBe(1_700_000_000_000);
  });

  it("rejects a foreign file", () => {
    expect(validateBackup({ hello: "world" }).ok).toBe(false);
    expect(validateBackup({ app: "記帳", version: 3 }).ok).toBe(false);
  });

  it("imports a version 1 backup and round-trips the weekly fields", () => {
    const legacy = {
      app: "記帳",
      version: 1,
      exportedAt: "2026-11-09T12:00:00.000Z",
      categories: defaultCategories(),
      transactions: baseSnapshot().transactions,
      budgets: { "2026-11": 90000 },
      defaultBudgetCents: 90000,
      lastExportAt: 1,
    };
    const old = validateBackup(legacy);
    expect(old.ok).toBe(true);
    if (!old.ok) return;
    const restored = snapshotFromBackup(old.backup);
    expect(restored.transactions).toEqual(baseSnapshot().transactions);
    expect(restored.weeklyBudgetCents).toBe(10_000);
    expect(restored.recurring).toEqual([]);
    expect(restored.suggestions.fixed).toBe("pending");

    const current = baseSnapshot();
    current.weeklyBudgetCents = 8_000;
    current.suggestions = { fixed: "added", income: "pending" };
    current.recurring = [recurringItem({ id: "preset-gym", frequency: "weekly", startDate: "2026-11-30" })];
    current.recurringPosted = ["preset-gym|2026-11-30"];
    current.transactions.push(txn({ id: "rec-preset-gym-2026-11-30", kind: "expense", categoryId: "exp-5", amountCents: 899, date: "2026-11-30", recurringId: "preset-gym", countsInWeeklyBudget: false }));
    const file = JSON.parse(JSON.stringify(buildBackup(current, 1_700_000_000_000))) as unknown;
    const parsed = validateBackup(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.version).toBe(3);
    const roundTrip = snapshotFromBackup(parsed.backup);
    expect(roundTrip.weeklyBudgetCents).toBe(8_000);
    expect(roundTrip.recurring).toEqual(current.recurring);
    expect(roundTrip.recurringPosted).toEqual(["preset-gym|2026-11-30"]);
    expect(roundTrip.transactions.find((item) => item.id === "rec-preset-gym-2026-11-30")?.countsInWeeklyBudget).toBe(false);

    const merged = mergeSnapshots(current, old.backup);
    expect(merged.snapshot.weeklyBudgetCents).toBe(8_000);
    expect(merged.snapshot.recurring.map((item) => item.id)).toEqual(["preset-gym"]);
    expect(merged.snapshot.suggestions.fixed).toBe("added");
  });

  it("migrates a stored ledger that predates the weekly budget", () => {
    const migrated = migrateSnapshot({
      categories: defaultCategories(),
      transactions: baseSnapshot().transactions,
      budgets: { "2026-11": 90000 },
      defaultBudgetCents: 90000,
      lastExportAt: 1,
    });
    expect(migrated?.transactions).toEqual(baseSnapshot().transactions);
    expect(migrated?.budgets).toEqual({ "2026-11": 90000 });
    expect(migrated?.weeklyBudgetCents).toBe(10_000);
    expect(migrated?.recurring).toEqual([]);
    expect(migrated?.suggestions.fixed).toBe("pending");
    expect(migrated?.suggestions.income).toBe("pending");
    expect(migrated?.openingBalance).toBeNull();
  });

  it("merges without duplicating and replace drops local-only rows", () => {
    const local = baseSnapshot();
    local.transactions.push(txn({ id: "local", kind: "expense", categoryId: "exp-1", amountCents: 300, date: "2026-11-02" }));
    const incoming = buildBackup(baseSnapshot(), 50);
    const merged = mergeSnapshots(local, incoming);
    expect(merged.added).toBe(0);
    expect(merged.snapshot.transactions.some((item) => item.id === "local")).toBe(true);

    const extra = buildBackup(baseSnapshot(), 50);
    extra.transactions.push(txn({ id: "remote", kind: "expense", categoryId: "exp-2", amountCents: 215, date: "2026-11-03", note: "地鐵" }));
    const withRemote = mergeSnapshots(local, extra);
    expect(withRemote.added).toBe(1);
    expect(withRemote.snapshot.transactions.some((item) => item.id === "remote")).toBe(true);
    expect(withRemote.snapshot.transactions.some((item) => item.id === "local")).toBe(true);

    const replaced = snapshotFromBackup(extra);
    expect(replaced.transactions.some((item) => item.id === "local")).toBe(false);
    expect(replaced.transactions.some((item) => item.id === "remote")).toBe(true);
  });

  it("round-trips a phone backup through replace", () => {
    const original = baseSnapshot();
    const file = JSON.parse(JSON.stringify(buildBackup(original, 1_700_000_000_000))) as unknown;
    const parsed = validateBackup(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const restored = snapshotFromBackup(parsed.backup);
    expect(restored.transactions).toEqual(original.transactions);
    expect(restored.categories.map((category) => [category.id, category.name, category.kind, Boolean(category.locked)])).toEqual(
      original.categories.map((category) => [category.id, category.name, category.kind, Boolean(category.locked)]),
    );
    expect(restored.budgets).toEqual(original.budgets);
    expect(restored.defaultBudgetCents).toBe(original.defaultBudgetCents);
    expect(restored.lastExportAt).toBe(1_700_000_000_000);
  });

  it("warns when the last backup is missing or older than seven days", () => {
    const now = Date.parse("2026-11-09T12:00:00Z");
    const day = 24 * 60 * 60 * 1000;
    expect(isBackupStale(null, now)).toBe(true);
    expect(isBackupStale(now - 6 * day, now)).toBe(false);
    expect(isBackupStale(now - 8 * day, now)).toBe(true);
    expect(shouldWarnBackup(0, null, now)).toBe(false);
    expect(shouldWarnBackup(3, null, now)).toBe(true);
    expect(shouldWarnBackup(3, now - 2 * day, now)).toBe(false);
    expect(shouldWarnBackup(3, now - 8 * day, now)).toBe(true);
  });

  it("writes a spreadsheet-friendly CSV", () => {
    const csv = buildCsv(baseSnapshot());
    expect(csv.startsWith("\uFEFF日期;類型;分類;金額;備註")).toBe(true);
    expect(csv).toContain("2026-11-09;支出;餐飲;12,50;咖啡");
  });
});

describe("total balance and spendable income", () => {
  const opening = { amountCents: 200_000, date: "2026-12-01" };
  const rows = [
    txn({ id: "old", kind: "expense", categoryId: "exp-0", amountCents: 5_000, date: "2026-11-30" }),
    txn({ id: "pay", kind: "income", categoryId: "inc-family", amountCents: 122_500, date: "2026-12-01" }),
    txn({ id: "lunch", kind: "expense", categoryId: "exp-0", amountCents: 1_680, date: "2026-12-01" }),
    txn({ id: "gym", kind: "expense", categoryId: "exp-5", amountCents: 899, date: "2026-12-01", countsInWeeklyBudget: false, recurringId: "preset-gym" }),
  ];

  it("counts every euro after the start date, and leaves earlier ones out", () => {
    expect(totalBalanceCents(opening, rows)).toBe(200_000 + 122_500 - 1_680 - 899);
    expect(spendableIncomeCents(opening, rows)).toBe(122_500 - 1_680);
  });

  it("caps the week at whichever is smaller, the €100 remainder or spendable income", () => {
    expect(effectiveWeeklyRemaining(5_015, 119_655)).toBe(5_015);
    expect(effectiveWeeklyRemaining(5_015, 2_000)).toBe(2_000);
    expect(effectiveWeeklyRemaining(5_015, -400)).toBe(-400);
  });

  it("warns only for a manual everyday expense that would cross zero", () => {
    expect(incomeOvershoot(opening, rows, { kind: "expense", amountCents: 200_000, date: "2026-12-04" })).toBe(200_000 - (122_500 - 1_680));
    expect(incomeOvershoot(opening, rows, { kind: "expense", amountCents: 1_000, date: "2026-12-04" })).toBeNull();
    expect(incomeOvershoot(opening, rows, { kind: "expense", amountCents: 200_000, date: "2026-11-01" })).toBeNull();
    expect(incomeOvershoot(opening, rows, { kind: "income", amountCents: 200_000, date: "2026-12-04" })).toBeNull();
    expect(incomeOvershoot(opening, rows, { kind: "expense", amountCents: 200_000, date: "2026-12-04", recurringId: "preset-gym" })).toBeNull();
    expect(incomeOvershoot(opening, rows, { kind: "expense", amountCents: 200_000, date: "2026-12-04", countsInWeeklyBudget: false })).toBeNull();
    expect(incomeOvershoot(null, rows, { kind: "expense", amountCents: 200_000, date: "2026-12-04" })).toBeNull();
  });

  it("offers mum's transfer on the first of the month, outside the weekly budget", () => {
    const item = incomePresetItem(defaultCategories(), "2026-12-04");
    expect(item).toMatchObject({
      name: "媽媽匯款",
      amountCents: 122_500,
      frequency: "monthly",
      startDate: "2026-12-01",
      kind: "income",
      countsInWeeklyBudget: false,
      categoryId: "inc-family",
    });
    const snapshot = baseSnapshot();
    snapshot.categories = defaultCategories();
    snapshot.recurring = [item];
    const filled = materializeRecurring(snapshot, "2026-12-04", 20);
    expect(filled.added).toBe(1);
    expect(filled.snapshot.transactions.some((txn) => txn.kind === "income" && txn.date === "2026-12-01" && txn.amountCents === 122_500)).toBe(true);
    const again = materializeRecurring(filled.snapshot, "2026-12-04", 21);
    expect(again.added).toBe(0);
  });
});

describe("categories", () => {
  it("moves entries to the fallback category after deletion", () => {
    const categories = defaultCategories();
    const transactions = [txn({ id: "a", kind: "expense", categoryId: "exp-0", amountCents: 100, date: "2026-11-01" })];
    const plan = planDeleteCategory(categories, transactions, "exp-0");
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.count).toBe(1);
    expect(plan.fallback.name).toBe("其他");
    const next = applyDeleteCategory(categories, transactions, "exp-0", plan.fallback.id, 5);
    expect(next.transactions[0]?.categoryId).toBe("exp-9");
    expect(next.categories.some((category) => category.id === "exp-0")).toBe(false);
    expect(planDeleteCategory(categories, transactions, "exp-9").ok).toBe(false);
  });

  it("rejects a duplicate name and keeps 其他 last", () => {
    const added = addCategory(defaultCategories(), "expense", "訂閱");
    expect(added.error).toBeUndefined();
    const names = added.categories.filter((category) => category.kind === "expense").sort((a, b) => a.sort - b.sort);
    expect(names.at(-1)?.name).toBe("其他");
    expect(names.some((category) => category.name === "訂閱")).toBe(true);
    expect(addCategory(added.categories, "expense", "訂閱").error).toBe("dup");
  });
});
