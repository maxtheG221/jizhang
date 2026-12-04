import { effectiveWeeklyRemaining, monthTotals, spendableIncomeCents, totalBalanceCents } from "./balance";
import { shouldWarnBackup } from "./backup";
import { categoriesOf } from "./categories";
import { icons } from "./icons";
import { formatEUR, sharePercents, sumCents } from "./money";
import { frequencyLabel, missingPresets, MOM_AMOUNT_CENTS, monthlyFixedCents } from "./recurring";
import { state } from "./state";
import type { EntrySheet, RecurringSheet } from "./state";
import type { Kind, RecurringItem, Transaction } from "./types";
import { dayLabel, monthLabel, parisToday, parisWeekStart, weekHeading, weekPhase } from "./time";
import { formatStamp } from "./time";
import { dailyAllowanceCents, daysLeftInWeek, discretionarySpent, fixedSpent, weekEnd } from "./week";

let sheetWasOpen = false;
let stickyObserver: IntersectionObserver | null = null;

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

function fitAmount(input: HTMLInputElement): void {
  const text = input.value.length > 0 ? input.value : input.placeholder;
  input.style.width = `${Math.max(text.length, 4) + 0.5}ch`;
}

function watchSticky(root: ParentNode): void {
  stickyObserver?.disconnect();
  const sentinel = root.querySelector("[data-sentinel]");
  const header = root.querySelector(".top");
  const scroll = root.querySelector(".scroll");
  if (!(sentinel instanceof Element) || !(header instanceof HTMLElement) || !(scroll instanceof Element)) return;
  stickyObserver = new IntersectionObserver(
    ([entry]) => {
      header.classList.toggle("is-stuck", entry ? !entry.isIntersecting : false);
    },
    { root: scroll, threshold: 0 },
  );
  stickyObserver.observe(sentinel);
}

export function render(scrollTop?: number): void {
  const root = document.querySelector("#app");
  if (!(root instanceof HTMLElement)) return;
  const previous = root.querySelector(".scroll");
  const top = scrollTop ?? (previous instanceof HTMLElement ? previous.scrollTop : 0);
  const opening = Boolean(state.sheet) && !sheetWasOpen;
  root.innerHTML = markup(opening);
  sheetWasOpen = Boolean(state.sheet);
  const next = root.querySelector(".scroll");
  if (next instanceof HTMLElement) next.scrollTop = top;
  if (opening) {
    const sheet = root.querySelector(".sheet");
    const backdrop = root.querySelector(".sheet-layer .backdrop");
    requestAnimationFrame(() => {
      sheet?.classList.add("is-open");
      backdrop?.classList.add("is-open");
      root.querySelector<HTMLElement>("[data-open-focus]")?.focus();
    });
  }
  const amount = root.querySelector<HTMLInputElement>('[data-field="amount"]');
  if (amount) fitAmount(amount);
  watchSticky(root);
  if (state.dialog) root.querySelector<HTMLElement>("[data-autofocus]")?.focus();
}

export function resizeAmount(input: HTMLInputElement): void {
  fitAmount(input);
}

function markup(opening: boolean): string {
  if (!state.ready) {
    return `<div class="app"><div class="boot"><p class="brand">記帳</p><div class="brand-rule"></div></div></div>`;
  }
  if (state.error) {
    return `<div class="app"><div class="boot"><p class="brand">記帳</p><div class="brand-rule"></div><h1>無法開啟帳本</h1><p>${esc(state.error)}</p></div></div>`;
  }
  const modal = state.sheet || state.dialog ? "is-modal" : "";
  const page =
    state.view === "categories"
      ? categoriesView()
      : state.view === "settings"
        ? settingsView()
        : state.view === "recurring"
          ? recurringView()
          : state.period === "week"
            ? weekView()
            : monthView();
  return `
    <div class="app ${modal}" data-ready data-view="${state.view}" data-period="${state.period}">
      ${page}
      ${tabs()}
      ${sheetLayer(opening)}
      ${dialogLayer()}
    </div>
  `;
}

function periodToggle(): string {
  const week = state.period === "week";
  return `
    <div class="period-switch" role="group" aria-label="期間">
      <button type="button" data-action="period" data-period="week" aria-pressed="${week}">週</button>
      <button type="button" data-action="period" data-period="month" aria-pressed="${!week}">月</button>
    </div>
  `;
}

function monthView(): string {
  const today = parisToday();
  const label = monthLabel(state.month);
  const txns = state.transactions
    .filter((transaction) => transaction.date.startsWith(state.month))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const onThisMonth = state.month === today.slice(0, 7);
  return `
    <main class="scroll">
      <div data-sentinel></div>
      <header class="top">
        <p class="brand">記帳</p>
        <div class="brand-rule"></div>
        ${periodToggle()}
        <div class="month-switch">
          <button type="button" class="icon-btn" data-action="prev-month" aria-label="上個月">${icons.chevronLeft}</button>
          <div>
            <h1>${label.month}</h1>
            <p class="year">${label.year}</p>
          </div>
          <button type="button" class="icon-btn" data-action="next-month" aria-label="下個月">${icons.chevronRight}</button>
        </div>
        ${onThisMonth ? "" : `<button type="button" class="back-today" data-action="this-month">回到本月</button>`}
      </header>
      ${backupBanner()}
      ${balanceBlock(today)}
      ${txns.length === 0 ? emptyMonth() : dashboard(txns, today)}
    </main>
  `;
}

function weekView(): string {
  const today = parisToday();
  const heading = weekHeading(state.week || parisWeekStart(), today);
  const txns = weekTransactions();
  const onThisWeek = state.week === parisWeekStart();
  return `
    <main class="scroll">
      <div data-sentinel></div>
      <header class="top">
        <p class="brand">記帳</p>
        <div class="brand-rule"></div>
        ${periodToggle()}
        <div class="month-switch">
          <button type="button" class="icon-btn" data-action="prev-week" aria-label="上週">${icons.chevronLeft}</button>
          <div>
            <h1>${heading.title}</h1>
            <p class="week-range">${heading.detail}</p>
          </div>
          <button type="button" class="icon-btn" data-action="next-week" aria-label="下週">${icons.chevronRight}</button>
        </div>
        ${onThisWeek ? "" : `<button type="button" class="back-today" data-action="this-week">回到本週</button>`}
      </header>
      ${backupBanner()}
      ${balanceBlock(today)}
      ${weekSummary(today)}
      ${txns.length === 0 ? emptyWeek() : weekLedger(txns, today)}
    </main>
  `;
}

function weekTransactions(): Transaction[] {
  const end = weekEnd(state.week);
  return state.transactions
    .filter((transaction) => transaction.date >= state.week && transaction.date <= end)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}

function weekSummary(today: string): string {
  const spent = discretionarySpent(state.transactions, state.week);
  const fixed = fixedSpent(state.transactions, state.week);
  const budget = state.weeklyBudgetCents;
  const remaining = budget - spent;
  const over = remaining < 0;
  const ratio = budget > 0 ? Math.min(spent / budget, 1) : 0;
  const used = budget > 0 ? Math.round((spent / budget) * 100) : 0;
  const phase = weekPhase(state.week, today);
  const days = phase === "current" ? daysLeftInWeek(today, state.week) : phase === "future" ? 7 : 0;
  const allowance = dailyAllowanceCents(remaining, days);
  return `
    <section class="hero week-hero ${over ? "is-over" : ""}">
      <p class="kicker">${over ? "本週超出" : "本週剩餘"}</p>
      <p class="hero-amount num ${over ? "is-neg" : ""}">${formatEUR(over ? spent - budget : remaining)}</p>
      <div class="meter ${over ? "is-over" : ""}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(used, 100)}" aria-label="本週預算">
        <div class="meter-fill" style="width:${(ratio * 100).toFixed(1)}%"></div>
      </div>
      <div class="budget-foot">
        <span>已用 ${formatEUR(spent)}</span>
        <button type="button" class="text-link compact" data-action="edit-weekly-budget">預算 ${formatEUR(budget)}</button>
      </div>
      ${dailyCopy(phase, remaining, days, allowance)}
      ${fixedNote(fixed)}
      ${spendableLine(budget - spent)}
    </section>
  `;
}

function balanceBlock(today: string): string {
  const opening = state.openingBalance;
  if (!opening) {
    return `
      <button type="button" class="balance-prompt" data-action="edit-opening">
        <span class="kicker">總餘額</span>
        <span class="balance-prompt-title">設定起始餘額</span>
        <span class="hint">記下今天手上有多少。之後的收入和支出，都會從這天算起。</span>
      </button>
    `;
  }
  const balance = totalBalanceCents(opening, state.transactions);
  const spendable = spendableIncomeCents(opening, state.transactions);
  const month = monthTotals(state.transactions, today.slice(0, 7));
  return `
    <section class="totals">
      <div>
        <p class="kicker">總餘額</p>
        <p class="num total-amt ${balance < 0 ? "is-neg" : ""}">${formatEUR(balance)}</p>
      </div>
      <div>
        <p class="kicker">可花收入</p>
        <p class="num total-amt ${spendable < 0 ? "is-neg" : ""}">${formatEUR(spendable)}</p>
      </div>
      <p class="balance-flow">本月收入 ${formatEUR(month.income)} · 本月支出 ${formatEUR(month.expense)}</p>
    </section>
  `;
}

function spendableLine(weeklyRemaining: number): string {
  if (!state.openingBalance) return "";
  const spendable = spendableIncomeCents(state.openingBalance, state.transactions);
  const effective = effectiveWeeklyRemaining(weeklyRemaining, spendable);
  return `
    <p class="cap-line">
      <span>
        <span class="kicker">本週還能花</span>
        <span class="hint">每週剩 ${formatEUR(weeklyRemaining)} · 可花收入 ${formatEUR(spendable)}</span>
      </span>
      <span class="num ${effective < 0 ? "is-neg" : ""}">${formatEUR(effective)}</span>
    </p>
  `;
}

function dailyCopy(phase: "past" | "current" | "future", remaining: number, days: number, allowance: number | null): string {
  if (phase === "past") return `<p class="gentle">這一週已經結束。</p>`;
  if (remaining < 0) return `<p class="gentle">已經超出本週可支配的額度。</p>`;
  if (allowance == null) return `<p class="gentle">${phase === "future" ? "這一週還沒開始。" : "本週可支配的額度已經用完。"}</p>`;
  const hint = phase === "future" ? "這一週還沒開始" : days <= 1 ? "只剩今天" : `剩下 ${days} 天，含今天`;
  return `
    <p class="daily">
      <span>
        <span class="kicker">每日可用</span>
        <span class="hint">${hint}</span>
      </span>
      <span class="num">${formatEUR(allowance)}</span>
    </p>
  `;
}

function fixedNote(fixed: number): string {
  if (fixed > 0) return `<button type="button" class="quiet-link" data-action="nav" data-view="recurring">固定 ${formatEUR(fixed)} 不計入</button>`;
  if (state.suggestions.fixed === "pending" && state.recurring.length === 0) {
    return `<button type="button" class="quiet-link" data-action="nav" data-view="recurring">固定支出另計</button>`;
  }
  return "";
}

function weekLedger(txns: Transaction[], today: string): string {
  const discretionary = txns.filter((transaction) => transaction.kind !== "expense" || transaction.countsInWeeklyBudget !== false);
  return `
    ${categoryShare(discretionary)}
    <section class="section ledger">
      <h2 class="section-label">明細</h2>
      ${dayGroups(txns, today, true)}
    </section>
  `;
}

function emptyWeek(): string {
  return `
    <div class="empty compact" data-empty>
      <div class="empty-mark"></div>
      <h2>這一週還沒有紀錄</h2>
      <p>午餐、交通，或其他支出，都會從每週預算裡扣。</p>
      <button type="button" class="btn btn-inline" data-action="add">記一筆</button>
    </div>
  `;
}

function budgetValue(): { cents: number | null; inherited: boolean } {
  if (Object.prototype.hasOwnProperty.call(state.budgets, state.month)) {
    return { cents: state.budgets[state.month] ?? null, inherited: false };
  }
  return { cents: state.defaultBudgetCents, inherited: state.defaultBudgetCents != null };
}

function budgetCard(expense: number): string {
  const { cents, inherited } = budgetValue();
  if (cents == null) {
    return `
      <button type="button" class="budget budget-empty" data-action="edit-budget">
        <span>
          <span class="kicker">本月預算</span>
          <span class="budget-empty-title">尚未設定</span>
        </span>
        <span class="text-link">設定</span>
      </button>
    `;
  }
  const over = expense > cents;
  const ratio = Math.min(expense / cents, 1);
  const used = Math.round((expense / cents) * 100);
  const remain = cents - expense;
  return `
    <section class="budget">
      <div class="budget-top">
        <div>
          <p class="kicker">本月預算</p>
          <p class="budget-amt num">${formatEUR(cents)}</p>
          ${inherited ? `<p class="hint">沿用上次設定</p>` : ""}
        </div>
        <button type="button" class="text-link" data-action="edit-budget">修改</button>
      </div>
      <div class="meter ${over ? "is-over" : ""}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(used, 100)}" aria-label="預算使用">
        <div class="meter-fill" style="width:${(ratio * 100).toFixed(1)}%"></div>
      </div>
      <div class="budget-foot">
        <span>已用 ${used}%</span>
        ${over ? `<span class="warn">已超出 ${formatEUR(expense - cents)}</span>` : `<span>剩餘 ${formatEUR(remain)}</span>`}
      </div>
    </section>
  `;
}

function dashboard(txns: Transaction[], today: string): string {
  const expense = sumCents(txns.filter((transaction) => transaction.kind === "expense").map((transaction) => transaction.amountCents));
  const income = sumCents(txns.filter((transaction) => transaction.kind === "income").map((transaction) => transaction.amountCents));
  const net = income - expense;
  return `
    <section class="hero">
      <p class="kicker">總支出</p>
      <p class="hero-amount num">${formatEUR(expense)}</p>
      <div class="hero-split">
        <div>
          <p class="kicker">總收入</p>
          <p class="sub-amount num">${formatEUR(income)}</p>
        </div>
        <div>
          <p class="kicker">淨額</p>
          <p class="sub-amount num ${net < 0 ? "is-neg" : ""}">${formatEUR(net)}</p>
        </div>
      </div>
    </section>
    ${budgetCard(expense)}
    ${categoryShare(txns)}
    <section class="section ledger">
      <h2 class="section-label">明細</h2>
      ${dayGroups(txns, today)}
    </section>
  `;
}

function categoryShare(txns: Transaction[]): string {
  const totals = new Map<string, number>();
  for (const transaction of txns) {
    if (transaction.kind !== "expense") continue;
    totals.set(transaction.categoryId, (totals.get(transaction.categoryId) ?? 0) + transaction.amountCents);
  }
  const rows = [...totals.entries()]
    .map(([id, cents]) => ({
      id,
      cents,
      name: state.categories.find((category) => category.id === id)?.name ?? "未分類",
    }))
    .sort((a, b) => b.cents - a.cents);
  if (rows.length === 0) return "";
  const total = sumCents(rows.map((row) => row.cents));
  const percents = sharePercents(rows.map((row) => row.cents));
  const bars = rows
    .map((row, index) => {
      const width = total > 0 ? (row.cents / total) * 100 : 0;
      const tone = index === 3 ? "seg-3" : `seg-${Math.min(index, 4)}`;
      return `<span class="${tone}" style="width:${width}%"></span>`;
    })
    .join("");
  const list = rows
    .map((row, index) => {
      const tone = index === 3 ? "seg-3" : `seg-${Math.min(index, 4)}`;
      return `
        <div class="share-row">
          <span class="swatch ${tone}"></span>
          <span class="share-name">${esc(row.name)}</span>
          <span class="share-amt num">${formatEUR(row.cents)}</span>
          <span class="share-pct">${percents[index] ?? 0}%</span>
        </div>
      `;
    })
    .join("");
  return `
    <section class="section">
      <h2 class="section-label">分類佔比</h2>
      <div class="stack" aria-hidden="true">${bars}</div>
      ${list}
    </section>
  `;
}

function dayGroups(txns: Transaction[], today: string, splitFixed = false): string {
  const groups = new Map<string, Transaction[]>();
  for (const transaction of txns) {
    const list = groups.get(transaction.date) ?? [];
    list.push(transaction);
    groups.set(transaction.date, list);
  }
  return [...groups.entries()]
    .map(([date, list]) => {
      const label = dayLabel(date, today);
      const expense = sumCents(list.filter((item) => item.kind === "expense").map((item) => item.amountCents));
      const fixed = sumCents(list.filter((item) => item.kind === "expense" && item.countsInWeeklyBudget === false).map((item) => item.amountCents));
      const income = sumCents(list.filter((item) => item.kind === "income").map((item) => item.amountCents));
      const counted = expense - fixed;
      const parts: string[] = [];
      if (splitFixed && fixed > 0) {
        if (counted > 0) parts.push(`<span><i>小計</i><b class="num">${formatEUR(counted)}</b></span>`);
        parts.push(`<span><i>固定</i><b class="num">${formatEUR(fixed)}</b></span>`);
      } else if (expense > 0) {
        parts.push(`<span><i>${income > 0 ? "支出" : "小計"}</i><b class="num">${formatEUR(expense)}</b></span>`);
      }
      if (income > 0) parts.push(`<span><i>收入</i><b class="num">${formatEUR(income)}</b></span>`);
      const subtotal = parts.join("");
      const items = list
        .map((transaction) => {
          const name = state.categories.find((category) => category.id === transaction.categoryId)?.name ?? "未分類";
          const amount = `${transaction.kind === "income" ? `<span class="plus">+</span>` : ""}${formatEUR(transaction.amountCents)}`;
          const fixed = transaction.countsInWeeklyBudget === false;
          return `
            <button type="button" class="txn" data-action="edit-txn" data-id="${esc(transaction.id)}" aria-label="${esc(`${name} ${transaction.note} ${formatEUR(transaction.amountCents)}`)}">
              <span class="txn-main">
                <span class="txn-cat">${esc(name)}${fixed ? `<span class="tag">固定</span>` : ""}</span>
                ${transaction.note ? `<span class="txn-note">${esc(transaction.note)}</span>` : ""}
              </span>
              <span class="txn-amt num">${amount}</span>
            </button>
          `;
        })
        .join("");
      return `
        <article class="day">
          <header class="day-head">
            <div>
              <span class="day-date">${label.date}</span>
              <span class="day-week">${label.week}</span>
              ${label.tag ? `<span class="tag">${label.tag}</span>` : ""}
            </div>
            <div class="day-sub">${subtotal}</div>
          </header>
          ${items}
        </article>
      `;
    })
    .join("");
}

function emptyMonth(): string {
  const { cents } = budgetValue();
  const budget = cents == null ? "" : budgetCard(0);
  return `
    ${budget}
    <div class="empty ${cents == null ? "" : "compact"}" data-empty>
      <div class="empty-mark"></div>
      <h2>這個月還沒有紀錄</h2>
      <p>從一筆早餐、一張月票，或生活費開始。</p>
      <button type="button" class="btn btn-inline" data-action="add">記一筆</button>
      ${cents == null ? `<button type="button" class="text-link" data-action="edit-budget">設定本月預算</button>` : ""}
    </div>
  `;
}

function categoriesView(): string {
  return `
    <main class="scroll">
      <div data-sentinel></div>
      <header class="top">
        <p class="brand">記帳</p>
        <div class="brand-rule"></div>
      </header>
      <p class="page-kicker">管理</p>
      <h1 class="page-title">分類</h1>
      <p class="page-lead">可以改名、新增或刪除。刪除仍有紀錄的分類時，那些紀錄會改歸到「其他」或「其他收入」。</p>
      ${categoryEditor("expense", "支出")}
      ${categoryEditor("income", "收入")}
    </main>
  `;
}

function categoryEditor(kind: Kind, title: string): string {
  const rows = categoriesOf(state.categories, kind)
    .map((category) => {
      return `
        <div class="cat-row">
          <input data-field="rename" data-id="${esc(category.id)}" value="${esc(category.name)}" maxlength="16" aria-label="分類名稱" autocomplete="off" />
          ${category.locked ? "" : `<button type="button" class="row-action" data-action="ask-delete-cat" data-id="${esc(category.id)}">刪除</button>`}
        </div>
      `;
    })
    .join("");
  return `
    <section class="cat-block">
      <h2>${title}</h2>
      ${rows}
      <form class="add-row" data-action="add-cat" data-kind="${kind}">
        <input name="name" maxlength="16" placeholder="新的${title}分類" aria-label="新的${title}分類" autocomplete="off" />
        <button type="submit">加入</button>
      </form>
      ${state.catError && state.catErrorKind === kind ? `<p class="form-note">${esc(state.catError)}</p>` : ""}
    </section>
  `;
}

function backupBanner(): string {
  if (!shouldWarnBackup(state.transactions.length, state.lastExportAt)) return "";
  const text =
    state.lastExportAt == null
      ? "還沒有備份。換手機前，請先存到 iCloud 或檔案。"
      : "上次備份已超過 7 天。換手機前，請再備份一次。";
  return `
    <button type="button" class="backup-banner" data-action="nav" data-view="settings">
      <span>${text}</span>
      <span class="banner-go">前往備份</span>
    </button>
  `;
}

function settingsView(): string {
  const backedUp = state.lastExportAt == null ? "尚未備份" : formatStamp(state.lastExportAt);
  return `
    <main class="scroll">
      <div data-sentinel></div>
      <header class="top">
        <p class="brand">記帳</p>
        <div class="brand-rule"></div>
      </header>
      <p class="page-kicker">設定</p>
      <h1 class="page-title">帳本</h1>
      ${openingRow()}
      ${incomeSettings()}
      <h2 class="section-label backup-label">備份</h2>
      <div class="callout">換手機時，帳本不會跟著走。請把備份存到 iCloud 或檔案，到新手機再還原。iPhone 的 Safari 若一段時間沒有打開這個網頁，也可能清掉網站資料。</div>
      ${state.notice ? `<p class="notice">${esc(state.notice)}</p>` : ""}
      <button type="button" class="btn backup-cta" data-action="backup-share">備份到 iCloud／檔案</button>
      <p class="backup-hint">在 iPhone 的分享畫面選擇「儲存到檔案」，就能放進 iCloud 雲碟。若這台裝置沒有分享，會改為下載 JSON。</p>
      <button type="button" class="btn-ghost backup-restore" data-action="import">從備份還原</button>
      <div class="settings-list">
        <button type="button" data-action="nav" data-view="recurring"><span>固定支出</span><span>${recurringSummary()}</span></button>
        <button type="button" data-action="edit-weekly-budget"><span>每週預算</span><span class="num">${formatEUR(state.weeklyBudgetCents)}</span></button>
        <div class="settings-row"><span>上次備份</span><span>${esc(backedUp)}</span></div>
        <button type="button" data-action="export-csv">匯出 CSV</button>
      </div>
      <p class="footnote">紀錄只存在這台裝置，不會上傳到伺服器。</p>
      <input id="import-file" type="file" accept="application/json,.json" hidden />
    </main>
  `;
}

function openingRow(): string {
  const opening = state.openingBalance;
  const detail = opening ? `${formatEUR(opening.amountCents)} · ${opening.date}` : "尚未設定";
  return `
    <button type="button" class="settings-row opening-row" data-action="edit-opening">
      <span>起始餘額</span>
      <span class="num">${detail}</span>
    </button>
  `;
}

function incomeSettings(): string {
  const offer =
    state.suggestions.income === "pending"
      ? `
        <section class="suggest">
          <p class="kicker">可以加入</p>
          <h2>媽媽匯款</h2>
          <p>每月 ${formatEUR(MOM_AMOUNT_CENTS)}，每月 1 日。這是收入，不計入每週預算，可以之後再改。</p>
          <div class="suggest-actions">
            <button type="button" class="btn" data-action="accept-income">加入</button>
            <button type="button" class="btn-ghost" data-action="dismiss-income">先不要</button>
          </div>
        </section>
      `
      : "";
  return `
    <section class="income-block">
      <h2 class="section-label">收入</h2>
      ${offer}
      <button type="button" class="btn-ghost" data-action="add-income">記一筆收入</button>
    </section>
  `;
}

function recurringSummary(): string {
  const active = state.recurring.filter((item) => item.active).length;
  if (state.recurring.length === 0) return "尚未設定";
  return active === state.recurring.length ? `${active} 項` : `${active} 項進行中`;
}

function recurringView(): string {
  const pending = state.suggestions.fixed === "pending" ? missingPresets(state.recurring) : [];
  return `
    <main class="scroll">
      <div data-sentinel></div>
      <header class="top">
        <p class="brand">記帳</p>
        <div class="brand-rule"></div>
      </header>
      <button type="button" class="back-link" data-action="nav" data-view="settings">${icons.chevronLeft}<span>設定</span></button>
      <h1 class="page-title">固定支出</h1>
      <p class="page-lead">到了日期會自動記上一筆，不會重複。這些項目預設不從每週預算裡扣。</p>
      ${state.recurring.length ? fixedTotal(state.recurring) : ""}
      ${pending.length ? fixedOffer(pending) : ""}
      ${state.recurring.length ? `<section class="section"><h2 class="section-label">已設定</h2>${state.recurring.map((item) => recurringRow(item)).join("")}</section>` : ""}
      <button type="button" class="btn-ghost recur-add" data-action="add-recurring">自己新增</button>
    </main>
  `;
}

function fixedTotal(items: RecurringItem[]): string {
  const expenses = items.filter((item) => item.kind !== "income");
  const weekly = expenses.some((item) => item.active && item.frequency === "weekly");
  if (expenses.length === 0) return "";
  items = expenses;
  return `
    <section class="fixed-total">
      <div>
        <p class="kicker">每月約</p>
        <p class="fixed-total-amt num">${formatEUR(monthlyFixedCents(items))}</p>
      </div>
      <p class="hint">${weekly ? "進行中的項目。每週的按一年 52 週換算。" : "進行中的每月固定支出。"}</p>
    </section>
  `;
}

function fixedOffer(presets: readonly { key: string; name: string; amountCents: number; frequency: RecurringItem["frequency"] }[]): string {
  const rows = presets
    .map(
      (preset) => `
        <li>
          <span>${esc(preset.name)}</span>
          <span class="num">${frequencyLabel(preset.frequency)} ${formatEUR(preset.amountCents)}</span>
        </li>
      `,
    )
    .join("");
  const preview = presets.map((preset) => ({ ...preset, active: true }));
  return `
    <section class="suggest">
      <p class="kicker">可以一次加入</p>
      <h2>這些固定支出</h2>
      <ul class="preset-lines">${rows}</ul>
      <p class="preset-sum"><span>每月約</span><span class="num">${formatEUR(monthlyFixedCents(preview))}</span></p>
      <p>都不計入每週預算。健身房從本週一開始，其餘從今天開始。</p>
      <div class="suggest-actions">
        <button type="button" class="btn" data-action="accept-fixed">全部加入</button>
        <button type="button" class="btn-ghost" data-action="dismiss-fixed">先不要</button>
      </div>
    </section>
  `;
}

function recurringRow(item: RecurringItem): string {
  const category = state.categories.find((entry) => entry.id === item.categoryId)?.name ?? "未分類";
  const status = `${item.kind === "income" ? "收入" : item.countsInWeeklyBudget ? "計入每週預算" : "不計入每週預算"}${item.active ? "" : " · 已暫停"}`;
  return `
    <article class="recur">
      <div class="recur-top">
        <div>
          <p class="recur-name">${esc(item.name)}</p>
          <p class="recur-meta">${frequencyLabel(item.frequency)} · <span class="num">${formatEUR(item.amountCents)}</span> · ${esc(category)}</p>
          <p class="recur-meta">${status}</p>
        </div>
        <button type="button" class="switch" data-action="toggle-recur" data-id="${esc(item.id)}" aria-pressed="${item.active}" aria-label="${item.active ? "暫停" : "啟用"}${esc(item.name)}"><span></span></button>
      </div>
      <div class="recur-actions">
        ${item.kind === "income" ? "" : `<button type="button" class="row-action" data-action="toggle-recur-count" data-id="${esc(item.id)}">${item.countsInWeeklyBudget ? "改為不計入" : "改為計入"}</button>`}
        <button type="button" class="row-action" data-action="edit-recur" data-id="${esc(item.id)}">修改</button>
      </div>
    </article>
  `;
}

function showQuickAdd(): boolean {
  if (state.view !== "month") return true;
  if (state.period === "week") return weekTransactions().length > 0;
  return state.transactions.some((transaction) => transaction.date.startsWith(state.month));
}

function tabs(): string {
  const item = (view: "month" | "categories" | "settings", label: string, icon: string) => {
    const current = state.view === view || (view === "settings" && state.view === "recurring") ? `aria-current="page"` : "";
    return `<button type="button" class="tab" data-action="nav" data-view="${view}" ${current}>${icon}<span>${label}</span></button>`;
  };
  const add = showQuickAdd()
    ? `<button type="button" class="tab-add" data-action="add">${icons.plus}<span>記一筆</span></button>`
    : "";
  return `
    <nav class="tabs" aria-label="主要">
      ${item("month", "總覽", icons.ledger)}
      ${item("categories", "分類", icons.tags)}
      ${item("settings", "設定", icons.settings)}
      ${add}
    </nav>
  `;
}

function sheetLayer(opening: boolean): string {
  if (!state.sheet) return "";
  const sheetClass = opening ? "sheet anim" : "sheet is-open";
  const backClass = opening ? "backdrop anim" : "backdrop is-open";
  const body =
    state.sheet.type === "entry"
      ? entrySheet(state.sheet)
      : state.sheet.type === "budget"
        ? budgetSheet()
        : state.sheet.type === "weekly-budget"
          ? weeklyBudgetSheet()
          : state.sheet.type === "opening"
            ? openingSheet()
            : recurringSheet(state.sheet);
  return `<div class="overlay sheet-layer"><div class="${backClass}" data-action="close-sheet"></div><div class="${sheetClass}" role="dialog" aria-modal="true">${body}</div></div>`;
}

function entrySheet(sheet: EntrySheet): string {
  const chips = categoriesOf(state.categories, sheet.kind)
    .map((category) => {
      const pressed = category.id === sheet.categoryId ? "true" : "false";
      return `<button type="button" class="chip" data-action="pick-cat" data-id="${esc(category.id)}" aria-pressed="${pressed}">${esc(category.name)}</button>`;
    })
    .join("");
  return `
    <div class="grabber"></div>
    <div class="sheet-bar">
      <h2 id="sheet-title">${sheet.mode === "create" ? "記一筆" : "編輯紀錄"}</h2>
      <button type="button" data-action="close-sheet">關閉</button>
    </div>
    <div class="amount-field">
      <span class="ccy">€</span>
      <input data-field="amount" data-open-focus inputmode="decimal" enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0,00" aria-label="金額" value="${esc(sheet.amount)}" />
    </div>
    <div class="segment" role="group" aria-label="類型">
      <button type="button" data-action="kind" data-kind="expense" aria-pressed="${sheet.kind === "expense"}">支出</button>
      <button type="button" data-action="kind" data-kind="income" aria-pressed="${sheet.kind === "income"}">收入</button>
    </div>
    <div class="chips">${chips}</div>
    <label class="field">
      <span>備註</span>
      <input data-field="note" maxlength="80" placeholder="選填" autocomplete="off" value="${esc(sheet.note)}" />
    </label>
    <label class="field">
      <span>日期</span>
      <input data-field="date" type="date" value="${esc(sheet.date)}" />
    </label>
    <p class="form-error" role="alert">${esc(sheet.error)}</p>
    <button type="button" class="btn" data-action="save-entry">儲存</button>
    ${sheet.mode === "edit" ? `<button type="button" class="btn-quiet" data-action="ask-delete-txn">刪除這筆紀錄</button>` : ""}
  `;
}

function weeklyBudgetSheet(): string {
  if (state.sheet?.type !== "weekly-budget") return "";
  return `
    <div class="grabber"></div>
    <div class="sheet-bar">
      <h2>每週預算</h2>
      <button type="button" data-action="close-sheet">關閉</button>
    </div>
    <div class="amount-field">
      <span class="ccy">€</span>
      <input data-field="amount" data-open-focus inputmode="decimal" enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0,00" aria-label="每週預算" value="${esc(state.sheet.amount)}" />
    </div>
    <p class="helper">這是每週可支配的支出，會一直沿用。固定訂閱可以另計，不從這裡扣。</p>
    <p class="form-error" role="alert">${esc(state.sheet.error)}</p>
    <button type="button" class="btn" data-action="save-weekly-budget">儲存</button>
  `;
}

function openingSheet(): string {
  if (state.sheet?.type !== "opening") return "";
  return `
    <div class="grabber"></div>
    <div class="sheet-bar">
      <h2>起始餘額</h2>
      <button type="button" data-action="close-sheet">關閉</button>
    </div>
    <div class="amount-field">
      <span class="ccy">€</span>
      <input data-field="amount" data-open-focus inputmode="decimal" enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0,00" aria-label="起始餘額" value="${esc(state.sheet.amount)}" />
    </div>
    <label class="field">
      <span>從這一天起算</span>
      <input data-field="date" type="date" value="${esc(state.sheet.date)}" />
    </label>
    <p class="helper">這天之前的紀錄不計入總餘額。收入會加上，所有支出，包括固定的，都會減去。</p>
    <p class="form-error" role="alert">${esc(state.sheet.error)}</p>
    <button type="button" class="btn" data-action="save-opening">儲存</button>
  `;
}

function recurringSheet(sheet: RecurringSheet): string {
  const chips = categoriesOf(state.categories, sheet.kind)
    .map((category) => {
      const pressed = category.id === sheet.categoryId ? "true" : "false";
      return `<button type="button" class="chip" data-action="pick-cat" data-id="${esc(category.id)}" aria-pressed="${pressed}">${esc(category.name)}</button>`;
    })
    .join("");
  const focusName = sheet.name.trim().length === 0;
  return `
    <div class="grabber"></div>
    <div class="sheet-bar">
      <h2>${sheet.mode === "create" ? (sheet.kind === "income" ? "固定收入" : "固定支出") : "修改固定項目"}</h2>
      <button type="button" data-action="close-sheet">關閉</button>
    </div>
    <label class="field">
      <span>名稱</span>
      <input data-field="name" ${focusName ? "data-open-focus" : ""} maxlength="40" autocomplete="off" aria-label="名稱" value="${esc(sheet.name)}" />
    </label>
    <div class="amount-field">
      <span class="ccy">€</span>
      <input data-field="amount" ${focusName ? "" : "data-open-focus"} inputmode="decimal" enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0,00" aria-label="金額" value="${esc(sheet.amount)}" />
    </div>
    <div class="segment" role="group" aria-label="類型">
      <button type="button" data-action="recur-kind" data-kind="expense" aria-pressed="${sheet.kind === "expense"}">支出</button>
      <button type="button" data-action="recur-kind" data-kind="income" aria-pressed="${sheet.kind === "income"}">收入</button>
    </div>
    <div class="segment" role="group" aria-label="頻率">
      <button type="button" data-action="recur-freq" data-freq="weekly" aria-pressed="${sheet.frequency === "weekly"}">每週</button>
      <button type="button" data-action="recur-freq" data-freq="monthly" aria-pressed="${sheet.frequency === "monthly"}">每月</button>
    </div>
    <div class="chips">${chips}</div>
    <label class="field">
      <span>開始日期</span>
      <input data-field="date" type="date" value="${esc(sheet.startDate)}" />
    </label>
    <p class="helper">每週從這天起算，每月則用這個日期。已經記過的不會重複。</p>
    ${sheet.kind === "income" ? "" : flagRow("counts", sheet.countsInWeeklyBudget, "計入每週預算", "關閉時，這筆不從每週預算裡扣。")}
    ${flagRow("active", sheet.active, "啟用", "暫停後就不再自動記帳。")}
    <p class="form-error" role="alert">${esc(sheet.error)}</p>
    <button type="button" class="btn" data-action="save-recurring">儲存</button>
    ${sheet.mode === "edit" ? `<button type="button" class="btn-quiet" data-action="ask-delete-recur">刪除這個項目</button>` : ""}
  `;
}

function flagRow(flag: string, pressed: boolean, title: string, help: string): string {
  return `
    <div class="toggle-row">
      <div>
        <p class="toggle-title">${title}</p>
        <p class="toggle-help">${help}</p>
      </div>
      <button type="button" class="switch" data-action="sheet-flag" data-flag="${flag}" aria-pressed="${pressed}" aria-label="${title}"><span></span></button>
    </div>
  `;
}

function budgetSheet(): string {
  if (state.sheet?.type !== "budget") return "";
  return `
    <div class="grabber"></div>
    <div class="sheet-bar">
      <h2>本月預算</h2>
      <button type="button" data-action="close-sheet">關閉</button>
    </div>
    <div class="amount-field">
      <span class="ccy">€</span>
      <input data-field="amount" data-open-focus inputmode="decimal" enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="0,00" aria-label="預算金額" value="${esc(state.sheet.amount)}" />
    </div>
    <p class="helper">之後還沒另外設定的月份，會沿用這個金額。</p>
    <p class="form-error" role="alert">${esc(state.sheet.error)}</p>
    <button type="button" class="btn" data-action="save-budget">儲存</button>
  `;
}

function dialogLayer(): string {
  const dialog = state.dialog;
  if (!dialog) return "";
  let title = "";
  let text = "";
  let actions = "";
  if (dialog.type === "delete-txn") {
    title = "刪除紀錄";
    text = "這筆紀錄會從這台裝置移除，無法復原。";
    actions = `
      <button type="button" class="btn" data-action="close-dialog" data-autofocus>取消</button>
      <button type="button" class="btn-quiet" data-action="confirm-delete-txn">刪除</button>
    `;
  } else if (dialog.type === "delete-cat") {
    title = "刪除分類";
    text =
      dialog.count > 0
        ? `「${dialog.name}」目前有 ${dialog.count} 筆紀錄。刪除後，這些紀錄會改歸到「${dialog.fallbackName}」。`
        : `要刪除「${dialog.name}」嗎？此動作無法復原。`;
    actions = `
      <button type="button" class="btn" data-action="close-dialog" data-autofocus>取消</button>
      <button type="button" class="btn-quiet" data-action="confirm-delete-cat">刪除</button>
    `;
  } else if (dialog.type === "delete-recur") {
    title = "刪除固定支出";
    text = `之後不會再自動記「${dialog.name}」。已經記上的紀錄會留著。`;
    actions = `
      <button type="button" class="btn" data-action="close-dialog" data-autofocus>取消</button>
      <button type="button" class="btn-quiet" data-action="confirm-delete-recur">刪除</button>
    `;
  } else if (dialog.type === "over-income") {
    title = "超過收入";
    text = `這筆會超過你的收入 ${formatEUR(dialog.overCents)}。仍要記下嗎？`;
    actions = `
      <button type="button" class="btn" data-action="confirm-over-income">仍要記下</button>
      <button type="button" class="btn-text" data-action="close-dialog" data-autofocus>取消</button>
    `;
  } else if (dialog.type === "import-choice") {
    title = "從備份還原";
    text = `這份備份有 ${dialog.backup.transactions.length} 筆紀錄。合併會保留這台裝置上的資料，只補上沒有的項目。取代會改以這份備份為準。`;
    actions = `
      <button type="button" class="btn" data-action="import-merge" data-autofocus>合併</button>
      <button type="button" class="btn-ghost is-warn" data-action="import-replace">取代</button>
      <button type="button" class="btn-text" data-action="close-dialog">取消</button>
    `;
  } else {
    title = dialog.title;
    text = dialog.text;
    actions = `<button type="button" class="btn" data-action="close-dialog" data-autofocus>關閉</button>`;
  }
  return `
    <div class="overlay dialog-layer">
      <div class="backdrop is-open" data-action="close-dialog"></div>
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">
        <h2 id="dialog-title">${esc(title)}</h2>
        <p>${esc(text)}</p>
        ${actions}
      </div>
    </div>
  `;
}
