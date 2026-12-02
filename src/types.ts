export type Kind = "expense" | "income";

export type Category = {
  id: string;
  kind: Kind;
  name: string;
  sort: number;
  locked?: boolean;
};

export type Transaction = {
  id: string;
  kind: Kind;
  amountCents: number;
  categoryId: string;
  note: string;
  date: string;
  createdAt: number;
  updatedAt: number;
  recurringId?: string;
  countsInWeeklyBudget?: boolean;
};

export type Frequency = "weekly" | "monthly";

export type RecurringItem = {
  id: string;
  name: string;
  amountCents: number;
  categoryId: string;
  frequency: Frequency;
  startDate: string;
  active: boolean;
  countsInWeeklyBudget: boolean;
};

export type OfferState = "pending" | "added" | "dismissed";

export type Snapshot = {
  categories: Category[];
  transactions: Transaction[];
  budgets: Record<string, number>;
  defaultBudgetCents: number | null;
  lastExportAt: number | null;
  weeklyBudgetCents: number;
  recurring: RecurringItem[];
  recurringPosted: string[];
  suggestions: { fixed: OfferState };
};

export type Backup = {
  app: "記帳";
  version: 1 | 2;
  exportedAt: string;
  categories: Category[];
  transactions: Transaction[];
  budgets: Record<string, number>;
  defaultBudgetCents: number | null;
  lastExportAt: number | null;
  weeklyBudgetCents: number;
  recurring: RecurringItem[];
  recurringPosted: string[];
  suggestions: { fixed: OfferState };
};
