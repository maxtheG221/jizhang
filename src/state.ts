import type { Backup, Category, Frequency, Kind, OpeningBalance, RecurringItem, Snapshot, Transaction } from "./types";
import { DEFAULT_WEEKLY_BUDGET_CENTS } from "./week";

export type EntrySheet = {
  type: "entry";
  mode: "create" | "edit";
  id?: string;
  kind: Kind;
  amount: string;
  categoryId: string;
  note: string;
  date: string;
  error: string;
};

export type BudgetSheet = {
  type: "budget";
  amount: string;
  error: string;
};

export type WeeklyBudgetSheet = {
  type: "weekly-budget";
  amount: string;
  error: string;
};

export type RecurringSheet = {
  type: "recurring";
  mode: "create" | "edit";
  id?: string;
  name: string;
  amount: string;
  categoryId: string;
  frequency: Frequency;
  startDate: string;
  active: boolean;
  countsInWeeklyBudget: boolean;
  kind: Kind;
  error: string;
};

export type OpeningSheet = {
  type: "opening";
  amount: string;
  date: string;
  error: string;
};

export type Sheet = EntrySheet | BudgetSheet | WeeklyBudgetSheet | RecurringSheet | OpeningSheet | null;

export type Dialog =
  | null
  | { type: "delete-txn"; id: string }
  | { type: "delete-cat"; id: string; count: number; fallbackName: string; name: string }
  | { type: "delete-recur"; id: string; name: string }
  | { type: "over-income"; overCents: number }
  | { type: "import-choice"; backup: Backup }
  | { type: "alert"; title: string; text: string };

export type ViewName = "month" | "categories" | "settings" | "recurring";

export type AppState = {
  ready: boolean;
  error: string;
  view: ViewName;
  period: "week" | "month";
  month: string;
  week: string;
  categories: Category[];
  transactions: Transaction[];
  budgets: Record<string, number>;
  defaultBudgetCents: number | null;
  lastExportAt: number | null;
  weeklyBudgetCents: number;
  recurring: RecurringItem[];
  recurringPosted: string[];
  openingBalance: OpeningBalance | null;
  suggestions: Snapshot["suggestions"];
  sheet: Sheet;
  dialog: Dialog;
  notice: string;
  catError: string;
  catErrorKind: "" | "expense" | "income";
};

export const state: AppState = {
  ready: false,
  error: "",
  view: "month",
  period: "week",
  month: "",
  week: "",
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
  sheet: null,
  dialog: null,
  notice: "",
  catError: "",
  catErrorKind: "",
};

export function assignSnapshot(snapshot: Snapshot): void {
  state.categories = snapshot.categories;
  state.transactions = snapshot.transactions;
  state.budgets = snapshot.budgets;
  state.defaultBudgetCents = snapshot.defaultBudgetCents;
  state.lastExportAt = snapshot.lastExportAt;
  state.weeklyBudgetCents = snapshot.weeklyBudgetCents;
  state.recurring = snapshot.recurring;
  state.recurringPosted = snapshot.recurringPosted;
  state.openingBalance = snapshot.openingBalance;
  state.suggestions = snapshot.suggestions;
}

export function snapshotFromState(): Snapshot {
  return {
    categories: state.categories,
    transactions: state.transactions,
    budgets: state.budgets,
    defaultBudgetCents: state.defaultBudgetCents,
    lastExportAt: state.lastExportAt,
    weeklyBudgetCents: state.weeklyBudgetCents,
    recurring: state.recurring,
    recurringPosted: state.recurringPosted,
    openingBalance: state.openingBalance,
    suggestions: state.suggestions,
  };
}
