import { sumCents } from "./money";
import { shiftISO } from "./time";
import type { Transaction } from "./types";

export const DEFAULT_WEEKLY_BUDGET_CENTS = 10_000;

export function weekEnd(start: string): string {
  return shiftISO(start, 6);
}

export function daysLeftInWeek(today: string, start: string): number {
  const end = weekEnd(start);
  if (today < start) return 7;
  if (today > end) return 0;
  let count = 0;
  let cursor = today;
  while (cursor <= end) {
    count += 1;
    cursor = shiftISO(cursor, 1);
  }
  return count;
}

export function discretionarySpent(transactions: Transaction[], start: string): number {
  const end = weekEnd(start);
  return sumCents(
    transactions
      .filter((txn) => txn.kind === "expense" && txn.countsInWeeklyBudget !== false && txn.date >= start && txn.date <= end)
      .map((txn) => txn.amountCents),
  );
}

export function fixedSpent(transactions: Transaction[], start: string): number {
  const end = weekEnd(start);
  return sumCents(
    transactions
      .filter((txn) => txn.kind === "expense" && txn.countsInWeeklyBudget === false && txn.date >= start && txn.date <= end)
      .map((txn) => txn.amountCents),
  );
}

/** Whole cents, rounded down so daily × days never promises more than what is left. */
export function dailyAllowanceCents(remainingCents: number, days: number): number | null {
  if (days <= 0 || remainingCents <= 0) return null;
  return Math.floor(remainingCents / days);
}
