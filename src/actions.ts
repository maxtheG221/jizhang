import { incomeOvershoot } from "./balance";
import { buildBackup, buildCsv, mergeSnapshots, snapshotFromBackup, validateBackup } from "./backup";
import { addCategory, applyDeleteCategory, categoriesOf, planDeleteCategory, renameCategory } from "./categories";
import { persist } from "./db";
import { formatInputFromCents, parseAmountToCents, parseOpeningCents } from "./money";
import { categoryIdByName, incomePresetItem, materializeRecurring, missingPresets, presetItem, setRecurringCounts } from "./recurring";
import { render, resizeAmount } from "./render";
import { assignSnapshot, snapshotFromState, state } from "./state";
import type { RecurringSheet } from "./state";
import type { Kind } from "./types";
import { isRealDate, parisMonth, parisToday, parisWeekStart, shiftMonth, shiftWeek, weekStartMonday } from "./time";

const nameError = {
  empty: "請輸入分類名稱。",
  long: "分類名稱請在 16 個字以內。",
  dup: "已經有相同的分類名稱。",
  missing: "找不到這個分類。",
} as const;

let writing = false;

function data() {
  return snapshotFromState();
}

function syncRecurring(): void {
  const result = materializeRecurring(data(), parisToday(), Date.now());
  assignSnapshot(result.snapshot);
}

async function commit(): Promise<void> {
  try {
    await persist(data());
  } catch {
    state.dialog = {
      type: "alert",
      title: "無法儲存",
      text: "這台裝置拒絕寫入資料。請先匯出備份，並確認瀏覽器沒有封鎖儲存空間。",
    };
    render();
  }
}

function recentCategory(kind: Kind): string {
  const recent = state.transactions
    .filter((transaction) => transaction.kind === kind)
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (recent && state.categories.some((category) => category.id === recent.categoryId && category.kind === kind)) {
    return recent.categoryId;
  }
  return categoriesOf(state.categories, kind)[0]?.id ?? "";
}

function openCreate(): void {
  state.sheet = {
    type: "entry",
    mode: "create",
    kind: "expense",
    amount: "",
    categoryId: recentCategory("expense"),
    note: "",
    date: parisToday(),
    error: "",
  };
  render();
}

function openEdit(id: string): void {
  const transaction = state.transactions.find((item) => item.id === id);
  if (!transaction) return;
  state.sheet = {
    type: "entry",
    mode: "edit",
    id,
    kind: transaction.kind,
    amount: formatInputFromCents(transaction.amountCents),
    categoryId: transaction.categoryId,
    note: transaction.note,
    date: transaction.date,
    error: "",
  };
  render();
}

function openBudget(): void {
  const current = state.budgets[state.month] ?? state.defaultBudgetCents;
  state.sheet = { type: "budget", amount: current ? formatInputFromCents(current) : "", error: "" };
  render();
}

function openWeeklyBudget(): void {
  state.sheet = { type: "weekly-budget", amount: formatInputFromCents(state.weeklyBudgetCents), error: "" };
  render();
}

function openRecurring(partial: Partial<RecurringSheet> = {}): void {
  state.sheet = {
    type: "recurring",
    mode: partial.mode ?? "create",
    id: partial.id,
    name: partial.name ?? "",
    amount: partial.amount ?? "",
    categoryId: partial.categoryId || categoryIdByName(state.categories, "其他"),
    frequency: partial.frequency ?? "monthly",
    startDate: partial.startDate ?? parisToday(),
    active: partial.active ?? true,
    countsInWeeklyBudget: partial.kind === "income" ? false : (partial.countsInWeeklyBudget ?? false),
    kind: partial.kind ?? "expense",
    error: "",
  };
  render();
}

function openRecurringEdit(id: string): void {
  const item = state.recurring.find((entry) => entry.id === id);
  if (!item) return;
  openRecurring({
    mode: "edit",
    id,
    name: item.name,
    amount: formatInputFromCents(item.amountCents),
    categoryId: item.categoryId,
    frequency: item.frequency,
    startDate: item.startDate,
    active: item.active,
    countsInWeeklyBudget: item.countsInWeeklyBudget,
    kind: item.kind,
  });
}

function openOpening(): void {
  const current = state.openingBalance;
  state.sheet = {
    type: "opening",
    amount: current ? formatInputFromCents(current.amountCents) : "",
    date: current?.date ?? parisToday(),
    error: "",
  };
  render();
}

function openIncome(): void {
  state.view = "month";
  state.sheet = {
    type: "entry",
    mode: "create",
    kind: "income",
    amount: "",
    categoryId: categoryIdByName(state.categories, "家人匯款", "income"),
    note: "",
    date: parisToday(),
    error: "",
  };
  render();
}

async function saveEntry(bypass = false): Promise<void> {
  if (writing || state.sheet?.type !== "entry") return;
  const sheet = state.sheet;
  const cents = parseAmountToCents(sheet.amount);
  if (cents == null) {
    sheet.error = "請輸入金額，例如 12,50。";
    render();
    return;
  }
  if (!state.categories.some((category) => category.id === sheet.categoryId && category.kind === sheet.kind)) {
    sheet.error = "請選擇分類。";
    render();
    return;
  }
  if (!isRealDate(sheet.date)) {
    sheet.error = "請選擇日期。";
    render();
    return;
  }
  const existing = sheet.mode === "edit" ? state.transactions.find((item) => item.id === sheet.id) : undefined;
  if (!bypass) {
    const over = incomeOvershoot(state.openingBalance, state.transactions, {
      id: sheet.id,
      kind: sheet.kind,
      amountCents: cents,
      date: sheet.date,
      recurringId: existing?.recurringId,
      countsInWeeklyBudget: existing?.countsInWeeklyBudget,
    });
    if (over != null) {
      state.dialog = { type: "over-income", overCents: over };
      render();
      return;
    }
  }
  writing = true;
  try {
    const now = Date.now();
    const note = sheet.note.trim();
    if (sheet.mode === "create") {
      state.transactions.push({
        id: crypto.randomUUID(),
        kind: sheet.kind,
        amountCents: cents,
        categoryId: sheet.categoryId,
        note,
        date: sheet.date,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const transaction = state.transactions.find((item) => item.id === sheet.id);
      if (!transaction) return;
      transaction.kind = sheet.kind;
      transaction.amountCents = cents;
      transaction.categoryId = sheet.categoryId;
      transaction.note = note;
      transaction.date = sheet.date;
      transaction.updatedAt = now;
    }
    state.month = sheet.date.slice(0, 7);
    state.week = weekStartMonday(sheet.date);
    state.view = "month";
    state.sheet = null;
    render(0);
    await commit();
  } finally {
    writing = false;
  }
}

async function acceptIncome(): Promise<void> {
  if (writing || state.suggestions.income === "added") return;
  writing = true;
  try {
    const today = parisToday();
    if (!state.recurring.some((item) => item.id === "preset-mom" || item.name === "媽媽匯款")) {
      state.recurring.push(incomePresetItem(state.categories, today));
    }
    state.suggestions = { ...state.suggestions, income: "added" };
    syncRecurring();
    render();
    await commit();
  } finally {
    writing = false;
  }
}

async function saveOpening(): Promise<void> {
  if (writing || state.sheet?.type !== "opening") return;
  const cents = parseOpeningCents(state.sheet.amount);
  if (cents == null) {
    state.sheet.error = "請輸入金額，例如 2.000,00。";
    render();
    return;
  }
  if (!isRealDate(state.sheet.date)) {
    state.sheet.error = "請選擇日期。";
    render();
    return;
  }
  writing = true;
  try {
    state.openingBalance = { amountCents: cents, date: state.sheet.date };
    state.sheet = null;
    render();
    await commit();
  } finally {
    writing = false;
  }
}

async function saveWeeklyBudget(): Promise<void> {
  if (writing || state.sheet?.type !== "weekly-budget") return;
  const cents = parseAmountToCents(state.sheet.amount);
  if (cents == null) {
    state.sheet.error = "請輸入金額，例如 100,00。";
    render();
    return;
  }
  writing = true;
  try {
    state.weeklyBudgetCents = cents;
    state.sheet = null;
    render();
    await commit();
  } finally {
    writing = false;
  }
}

async function saveRecurring(): Promise<void> {
  if (writing || state.sheet?.type !== "recurring") return;
  const sheet = state.sheet;
  const name = sheet.name.trim();
  if (!name) {
    sheet.error = "請輸入名稱。";
    render();
    return;
  }
  if (name.length > 40) {
    sheet.error = "名稱請在 40 個字以內。";
    render();
    return;
  }
  const cents = parseAmountToCents(sheet.amount);
  if (cents == null) {
    sheet.error = "請輸入金額，例如 8,99。";
    render();
    return;
  }
  if (!state.categories.some((category) => category.id === sheet.categoryId && category.kind === sheet.kind)) {
    sheet.error = "請選擇分類。";
    render();
    return;
  }
  if (!isRealDate(sheet.startDate)) {
    sheet.error = "請選擇開始日期。";
    render();
    return;
  }
  writing = true;
  try {
    if (sheet.mode === "create") {
      state.recurring.push({
        id: crypto.randomUUID(),
        name,
        amountCents: cents,
        categoryId: sheet.categoryId,
        frequency: sheet.frequency,
        startDate: sheet.startDate,
        active: sheet.active,
        countsInWeeklyBudget: sheet.kind === "income" ? false : sheet.countsInWeeklyBudget,
        kind: sheet.kind,
      });
    } else {
      const item = state.recurring.find((entry) => entry.id === sheet.id);
      if (!item) return;
      item.name = name;
      item.amountCents = cents;
      item.categoryId = sheet.categoryId;
      item.frequency = sheet.frequency;
      item.startDate = sheet.startDate;
      item.active = sheet.active;
      item.kind = sheet.kind;
      assignSnapshot(setRecurringCounts(data(), item.id, sheet.kind === "income" ? false : sheet.countsInWeeklyBudget));
    }
    syncRecurring();
    state.sheet = null;
    render();
    await commit();
  } finally {
    writing = false;
  }
}

async function acceptFixed(): Promise<void> {
  if (writing || state.suggestions.fixed === "added") return;
  writing = true;
  try {
    const today = parisToday();
    for (const preset of missingPresets(state.recurring)) {
      state.recurring.push(presetItem(preset, state.categories, today));
    }
    state.suggestions = { ...state.suggestions, fixed: "added" };
    syncRecurring();
    state.view = "recurring";
    render(0);
    await commit();
  } finally {
    writing = false;
  }
}

async function saveBudget(): Promise<void> {
  if (writing || state.sheet?.type !== "budget") return;
  const cents = parseAmountToCents(state.sheet.amount);
  if (cents == null) {
    state.sheet.error = "請輸入金額，例如 900,00。";
    render();
    return;
  }
  writing = true;
  try {
    state.budgets[state.month] = cents;
    state.defaultBudgetCents = cents;
    state.sheet = null;
    render();
    await commit();
  } finally {
    writing = false;
  }
}

function download(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function backupToFiles(): Promise<void> {
  const now = Date.now();
  const filename = `記帳-${parisToday()}.json`;
  const json = JSON.stringify(buildBackup(data(), now), null, 2);
  const file = new File([json], filename, { type: "application/json" });
  const blob = new Blob([json], { type: "application/json" });
  let shared = false;
  const canShareFiles =
    typeof navigator.share === "function" && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  if (canShareFiles) {
    try {
      await navigator.share({ files: [file], title: "記帳備份" });
      shared = true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      download(filename, blob);
    }
  } else {
    download(filename, blob);
  }
  state.lastExportAt = now;
  state.notice = shared
    ? "已開啟分享。請選擇「儲存到檔案」，即可放進 iCloud。"
    : "已下載 JSON 備份。請另外保存，換手機時再從備份還原。";
  render();
  await commit();
}

async function exportCsv(): Promise<void> {
  download(`記帳-${parisToday()}.csv`, new Blob([buildCsv(data())], { type: "text/csv;charset=utf-8" }));
  state.notice = "已匯出 CSV。這不是完整備份，換手機請用 JSON。";
  render();
}

function readSheetField(target: EventTarget | null): void {
  if (!(target instanceof HTMLInputElement) || !state.sheet) return;
  const field = target.dataset.field;
  if (field === "amount") {
    state.sheet.amount = target.value;
    resizeAmount(target);
  } else if (field === "note" && state.sheet.type === "entry") {
    state.sheet.note = target.value;
  } else if (field === "date" && state.sheet.type === "entry") {
    state.sheet.date = target.value;
  } else if (field === "name" && state.sheet.type === "recurring") {
    state.sheet.name = target.value;
  } else if (field === "date" && state.sheet.type === "recurring") {
    state.sheet.startDate = target.value;
  } else if (field === "date" && state.sheet.type === "opening") {
    state.sheet.date = target.value;
  }
}

export function bind(root: HTMLElement): void {
  root.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-action]") : null;
    if (!target || !root.contains(target)) return;
    const action = target.dataset.action ?? "";
    const view = target.dataset.view;

    if (action === "nav" && (view === "month" || view === "categories" || view === "settings" || view === "recurring")) {
      state.view = view;
      state.notice = view === "settings" ? state.notice : "";
      state.catError = "";
      state.sheet = null;
      state.dialog = null;
      render(0);
      return;
    }
    if (action === "period" && (target.dataset.period === "week" || target.dataset.period === "month")) {
      state.period = target.dataset.period;
      state.view = "month";
      render(0);
      return;
    }
    if (action === "prev-week") {
      state.week = shiftWeek(state.week, -1);
      render(0);
      return;
    }
    if (action === "next-week") {
      state.week = shiftWeek(state.week, 1);
      render(0);
      return;
    }
    if (action === "this-week") {
      state.week = parisWeekStart();
      render(0);
      return;
    }
    if (action === "prev-month") {
      state.month = shiftMonth(state.month, -1);
      render(0);
      return;
    }
    if (action === "next-month") {
      state.month = shiftMonth(state.month, 1);
      render(0);
      return;
    }
    if (action === "this-month") {
      state.month = parisMonth();
      render(0);
      return;
    }
    if (action === "add") return openCreate();
    if (action === "edit-txn" && target.dataset.id) return openEdit(target.dataset.id);
    if (action === "edit-budget") return openBudget();
    if (action === "edit-weekly-budget") return openWeeklyBudget();
    if (action === "edit-opening") return openOpening();
    if (action === "add-income") return openIncome();
    if (action === "add-recurring") return openRecurring();
    if (action === "edit-recur" && target.dataset.id) return openRecurringEdit(target.dataset.id);
    if (action === "accept-fixed") {
      void acceptFixed();
      return;
    }
    if (action === "dismiss-fixed") {
      state.suggestions = { ...state.suggestions, fixed: "dismissed" };
      render();
      void commit();
      return;
    }
    if (action === "accept-income") {
      void acceptIncome();
      return;
    }
    if (action === "dismiss-income") {
      state.suggestions = { ...state.suggestions, income: "dismissed" };
      render();
      void commit();
      return;
    }
    if (action === "recur-kind" && state.sheet?.type === "recurring") {
      const kind = target.dataset.kind;
      if (kind !== "expense" && kind !== "income") return;
      const sheet = state.sheet;
      sheet.kind = kind;
      if (kind === "income") sheet.countsInWeeklyBudget = false;
      if (!state.categories.some((category) => category.id === sheet.categoryId && category.kind === kind)) {
        sheet.categoryId = categoryIdByName(state.categories, kind === "income" ? "家人匯款" : "其他", kind);
      }
      render();
      return;
    }
    if (action === "toggle-recur" && target.dataset.id) {
      const item = state.recurring.find((entry) => entry.id === target.dataset.id);
      if (!item) return;
      item.active = !item.active;
      syncRecurring();
      render();
      void commit();
      return;
    }
    if (action === "toggle-recur-count" && target.dataset.id) {
      const item = state.recurring.find((entry) => entry.id === target.dataset.id);
      if (!item) return;
      assignSnapshot(setRecurringCounts(data(), item.id, !item.countsInWeeklyBudget));
      render();
      void commit();
      return;
    }
    if (action === "recur-freq" && state.sheet?.type === "recurring") {
      const frequency = target.dataset.freq;
      if (frequency !== "weekly" && frequency !== "monthly") return;
      state.sheet.frequency = frequency;
      render();
      return;
    }
    if (action === "sheet-flag" && state.sheet?.type === "recurring") {
      if (target.dataset.flag === "counts") state.sheet.countsInWeeklyBudget = !state.sheet.countsInWeeklyBudget;
      if (target.dataset.flag === "active") state.sheet.active = !state.sheet.active;
      render();
      return;
    }
    if (action === "close-sheet") {
      state.sheet = null;
      render();
      return;
    }
    if (action === "close-dialog") {
      state.dialog = null;
      render();
      return;
    }
    if (action === "kind" && state.sheet?.type === "entry") {
      const kind = target.dataset.kind;
      const sheet = state.sheet;
      if (kind !== "expense" && kind !== "income") return;
      sheet.kind = kind;
      if (!state.categories.some((category) => category.id === sheet.categoryId && category.kind === kind)) {
        sheet.categoryId = recentCategory(kind);
      }
      render();
      return;
    }
    if (action === "pick-cat" && (state.sheet?.type === "entry" || state.sheet?.type === "recurring") && target.dataset.id) {
      state.sheet.categoryId = target.dataset.id;
      render();
      return;
    }
    if (action === "save-entry") {
      void saveEntry();
      return;
    }
    if (action === "save-budget") {
      void saveBudget();
      return;
    }
    if (action === "save-weekly-budget") {
      void saveWeeklyBudget();
      return;
    }
    if (action === "save-opening") {
      void saveOpening();
      return;
    }
    if (action === "confirm-over-income") {
      state.dialog = null;
      void saveEntry(true);
      return;
    }
    if (action === "save-recurring") {
      void saveRecurring();
      return;
    }
    if (action === "ask-delete-txn" && state.sheet?.type === "entry" && state.sheet.id) {
      state.dialog = { type: "delete-txn", id: state.sheet.id };
      render();
      return;
    }
    if (action === "confirm-delete-txn" && state.dialog?.type === "delete-txn") {
      const id = state.dialog.id;
      state.transactions = state.transactions.filter((transaction) => transaction.id !== id);
      state.dialog = null;
      state.sheet = null;
      render();
      void commit();
      return;
    }
    if (action === "ask-delete-cat" && target.dataset.id) {
      const plan = planDeleteCategory(state.categories, state.transactions, target.dataset.id);
      if (!plan.ok) {
        state.catError = plan.message;
        state.catErrorKind = state.categories.find((category) => category.id === target.dataset.id)?.kind ?? "";
        render();
        return;
      }
      state.dialog = {
        type: "delete-cat",
        id: target.dataset.id,
        count: plan.count,
        fallbackName: plan.fallback.name,
        name: plan.name,
      };
      render();
      return;
    }
    if (action === "ask-delete-recur" && state.sheet?.type === "recurring") {
      const sheet = state.sheet;
      if (!sheet.id) return;
      const item = state.recurring.find((entry) => entry.id === sheet.id);
      if (!item) return;
      state.dialog = { type: "delete-recur", id: item.id, name: item.name };
      render();
      return;
    }
    if (action === "confirm-delete-recur" && state.dialog?.type === "delete-recur") {
      const id = state.dialog.id;
      state.recurring = state.recurring.filter((item) => item.id !== id);
      state.dialog = null;
      state.sheet = null;
      render();
      void commit();
      return;
    }
    if (action === "confirm-delete-cat" && state.dialog?.type === "delete-cat") {
      const dialog = state.dialog;
      const plan = planDeleteCategory(state.categories, state.transactions, dialog.id);
      state.dialog = null;
      if (plan.ok) {
        const next = applyDeleteCategory(state.categories, state.transactions, dialog.id, plan.fallback.id, Date.now());
        state.categories = next.categories;
        state.transactions = next.transactions;
        state.catError = "";
        render();
        void commit();
      } else {
        state.catError = plan.message;
        render();
      }
      return;
    }
    if (action === "backup-share" || action === "export-json") {
      void backupToFiles();
      return;
    }
    if (action === "export-csv") {
      void exportCsv();
      return;
    }
    if (action === "import") {
      root.querySelector<HTMLInputElement>("#import-file")?.click();
      return;
    }
    if (action === "import-merge" && state.dialog?.type === "import-choice") {
      const result = mergeSnapshots(data(), state.dialog.backup);
      assignSnapshot(result.snapshot);
      syncRecurring();
      state.dialog = null;
      state.notice = result.added > 0 ? `已合併 ${result.added} 筆紀錄。` : "沒有新的紀錄需要合併。";
      render();
      void commit();
      return;
    }
    if (action === "import-replace" && state.dialog?.type === "import-choice") {
      assignSnapshot(snapshotFromBackup(state.dialog.backup));
      syncRecurring();
      state.dialog = null;
      state.notice = "已用備份取代這台裝置上的資料。";
      render();
      void commit();
    }
  });

  root.addEventListener("input", (event) => {
    readSheetField(event.target);
  });

  root.addEventListener("change", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.dataset.field === "date") readSheetField(target);
    if (target instanceof HTMLInputElement && target.dataset.field === "rename" && target.dataset.id) {
      const id = target.dataset.id;
      const result = renameCategory(state.categories, id, target.value);
      if (result.error) {
        state.catError = nameError[result.error];
        state.catErrorKind = state.categories.find((category) => category.id === id)?.kind ?? "";
        render();
        return;
      }
      if (result.categories !== state.categories) {
        state.categories = result.categories;
        state.catError = "";
        render();
        void commit();
      }
      return;
    }
    if (target instanceof HTMLInputElement && target.id === "import-file" && target.files?.[0]) {
      const file = target.files[0];
      target.value = "";
      void file.text().then((text) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text) as unknown;
        } catch {
          state.dialog = { type: "alert", title: "無法匯入", text: "這份檔案不是有效的 JSON。" };
          render();
          return;
        }
        const result = validateBackup(parsed);
        if (!result.ok) {
          state.dialog = { type: "alert", title: "無法匯入", text: result.message };
          render();
          return;
        }
        state.dialog = { type: "import-choice", backup: result.backup };
        render();
      });
    }
  });

  root.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.action !== "add-cat") return;
    event.preventDefault();
    const kind: Kind = form.dataset.kind === "income" ? "income" : "expense";
    const field = form.elements.namedItem("name");
    const name = field instanceof HTMLInputElement ? field.value : "";
    const result = addCategory(state.categories, kind, name);
    if (result.error === "empty") return;
    if (result.error) {
      state.catError = nameError[result.error];
      state.catErrorKind = kind;
      render();
      return;
    }
    state.categories = result.categories;
    state.catError = "";
    render();
    void commit();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (state.dialog) state.dialog = null;
      else if (state.sheet) state.sheet = null;
      else return;
      render();
      return;
    }
    if (event.key !== "Enter") return;
    const target = event.target;
    if (target instanceof HTMLInputElement && target.dataset.field === "rename") {
      target.blur();
      return;
    }
    if (!state.sheet || state.dialog || !(target instanceof HTMLInputElement)) return;
    event.preventDefault();
    if (state.sheet.type === "entry") void saveEntry();
    else if (state.sheet.type === "budget") void saveBudget();
    else if (state.sheet.type === "weekly-budget") void saveWeeklyBudget();
    else if (state.sheet.type === "opening") void saveOpening();
    else void saveRecurring();
  });
}
