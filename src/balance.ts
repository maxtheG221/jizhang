import type { Kind, OpeningBalance, Transaction } from "./types";

export function isFixedExpense(txn: Pick<Transaction, "kind" | "countsInWeeklyBudget">): boolean {
  return txn.kind === "expense" && txn.countsInWeeklyBudget === false;
}

export function isVariableExpense(txn: Pick<Transaction, "kind" | "countsInWeeklyBudget">): boolean {
  return txn.kind === "expense" && txn.countsInWeeklyBudget !== false;
}

export function totalBalanceCents(opening: OpeningBalance, transactions: readonly Transaction[]): number {
  let total = opening.amountCents;
  for (const txn of transactions) {
    if (txn.date < opening.date) continue;
    total += txn.kind === "income" ? txn.amountCents : -txn.amountCents;
  }
  return total;
}

/** Income since the start date, minus everyday spending. Fixed bills are left out. */
export function spendableIncomeCents(opening: OpeningBalance, transactions: readonly Transaction[]): number {
  let income = 0;
  let variable = 0;
  for (const txn of transactions) {
    if (txn.date < opening.date) continue;
    if (txn.kind === "income") income += txn.amountCents;
    else if (isVariableExpense(txn)) variable += txn.amountCents;
  }
  return income - variable;
}

export function monthTotals(transactions: readonly Transaction[], month: string): { income: number; expense: number } {
  let income = 0;
  let expense = 0;
  for (const txn of transactions) {
    if (!txn.date.startsWith(month)) continue;
    if (txn.kind === "income") income += txn.amountCents;
    else expense += txn.amountCents;
  }
  return { income, expense };
}

export function effectiveWeeklyRemaining(weeklyRemaining: number, spendable: number): number {
  return Math.min(weeklyRemaining, spendable);
}

export type SpendChange = {
  id?: string;
  kind: Kind;
  amountCents: number;
  date: string;
  recurringId?: string;
  countsInWeeklyBudget?: boolean;
};

/** How far a manual everyday expense would push 可花收入 below zero, or null if it stays covered. */
export function incomeOvershoot(opening: OpeningBalance | null, transactions: readonly Transaction[], next: SpendChange): number | null {
  if (!opening) return null;
  if (next.kind !== "expense" || next.recurringId || next.countsInWeeklyBudget === false) return null;
  if (next.date < opening.date) return null;
  const rest = next.id ? transactions.filter((txn) => txn.id !== next.id) : transactions;
  const after = spendableIncomeCents(opening, rest) - next.amountCents;
  if (after >= 0) return null;
  return -after;
}
