import { bind } from "./actions";
import { loadSnapshot, persist } from "./db";
import { registerSW } from "./pwa";
import { materializeRecurring } from "./recurring";
import { render } from "./render";
import { assignSnapshot, state } from "./state";
import { parisMonth, parisToday, parisWeekStart } from "./time";
import "./styles.css";

async function boot(): Promise<void> {
  try {
    const snapshot = await loadSnapshot();
    const today = parisToday();
    const materialized = materializeRecurring(snapshot, today, Date.now());
    if (materialized.changed) await persist(materialized.snapshot);
    assignSnapshot(materialized.snapshot);
    state.month = parisMonth();
    state.week = parisWeekStart();
    state.period = "week";
    state.ready = true;
  } catch {
    state.ready = true;
    state.error = "無法讀取這台裝置上的帳本。請確認沒有開啟無痕瀏覽，然後重新開啟。";
  }
  const root = document.querySelector("#app");
  if (root instanceof HTMLElement) bind(root);
  render();
  registerSW();
}

void boot();
