"use strict";

/* =========================================================
   티끌모아 — 아낀 만큼 모이는 저축 앱
   모든 데이터는 이 기기의 IndexedDB 에만 저장됩니다.
========================================================= */

/* =========================================================
   1. IndexedDB
========================================================= */
const DB_NAME = "tikkeul-moa-db";
const DB_VERSION = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains("goals")) db.createObjectStore("goals", { keyPath: "id" });
      if (!db.objectStoreNames.contains("entries")) {
        const s = db.createObjectStore("entries", { keyPath: "id" });
        s.createIndex("date", "date", { unique: false });
        s.createIndex("goalId", "goalId", { unique: false });
      }
      if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
  return dbPromise;
}
function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function store(name, mode) {
  const db = await openDB();
  return db.transaction(name, mode).objectStore(name);
}
const DB = {
  async getAll(name) { return reqToPromise((await store(name, "readonly")).getAll()); },
  async get(name, id) { return reqToPromise((await store(name, "readonly")).get(id)); },
  async put(name, val) { return reqToPromise((await store(name, "readwrite")).put(val)); },
  async del(name, id) { return reqToPromise((await store(name, "readwrite")).delete(id)); },
};

/* =========================================================
   2. 상태
========================================================= */
let GOALS = [];
let ENTRIES = [];
let SETTINGS = {
  key: "main",
  dailyBudget: 0,
  theme: "peach",
};

const THEMES = [
  { id: "peach", label: "피치", swatch: "#ff8a5b" },
  { id: "lavender", label: "라벤더", swatch: "#8c7ae6" },
  { id: "blueberry", label: "블루베리", swatch: "#4a90e2" },
  { id: "mint", label: "민트", swatch: "#2bb3a3" },
];
function applyTheme(themeId) {
  const theme = THEMES.find((t) => t.id === themeId) || THEMES[0];
  if (theme.id === "peach") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme.id);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme.swatch);
}

let currentGoalId = null;
let editingGoalId = null;
let currentDayDetailDate = null;
let celebratingGoalId = null;
let calYear, calMonth;
let navHistory = ["home"];

/* =========================================================
   3. 유틸
========================================================= */
function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function pad2(n) { return String(n).padStart(2, "0"); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function won(n) { return Math.round(Number(n) || 0).toLocaleString("ko-KR") + "원"; }
function signedWon(n) {
  const v = Math.round(Number(n) || 0);
  return (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toLocaleString("ko-KR") + "원";
}
function fmtDateLabel(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const week = ["일", "월", "화", "수", "목", "금", "토"][dt.getDay()];
  return `${y}년 ${m}월 ${d}일 (${week})`;
}
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}
function goalSaved(goalId) {
  return ENTRIES.filter((e) => e.goalId === goalId).reduce((s, e) => s + e.amount, 0);
}
function activeGoal() { return GOALS.find((g) => g.status === "active") || null; }
function waitingGoals() { return GOALS.filter((g) => g.status === "waiting"); }
function completedGoals() { return GOALS.filter((g) => g.status === "completed"); }
function ongoingGoals() { return GOALS.filter((g) => g.status === "active" || g.status === "waiting"); }
function needsBudget() { return !SETTINGS.dailyBudget || SETTINGS.dailyBudget <= 0; }
function placeholderPhoto() {
  return "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><rect width='100%' height='100%' fill='#f4e7dc'/><text x='50%' y='58%' font-size='56' text-anchor='middle'>🎯</text></svg>`
  );
}

async function reloadData() {
  const [goals, entries, settingsRow] = await Promise.all([
    DB.getAll("goals"), DB.getAll("entries"), DB.get("settings", "main"),
  ]);
  GOALS = goals.sort((a, b) => a.createdAt - b.createdAt);
  ENTRIES = entries;
  if (settingsRow) SETTINGS = Object.assign(SETTINGS, settingsRow);
  await syncCompletedGoals();
  applyTheme(SETTINGS.theme);
}

/**
 * 목표의 완료 상태를 적립액과 다시 맞춘다.
 * - 대기 중인데 목표 금액을 이미 다 모았다면 완료로 올린다.
 * - 완료 처리됐는데 기록 삭제/수정으로 목표 금액에 못 미치게 됐다면 대기로 되돌린다.
 * (활성 목표는 축하 화면 흐름에서 별도로 처리하므로 건드리지 않는다)
 */
async function syncCompletedGoals() {
  const changed = [];
  for (const g of GOALS) {
    if (g.status === "active" || g.target <= 0) continue;
    const isFull = goalSaved(g.id) >= g.target;
    if (g.status === "waiting" && isFull) {
      g.status = "completed";
      g.completedAt = g.completedAt || Date.now();
      changed.push(g);
    } else if (g.status === "completed" && !isFull) {
      g.status = "waiting";
      g.completedAt = null;
      g.celebratedAt = null;
      changed.push(g);
    }
  }
  if (changed.length === 0) return;
  for (const g of changed) await DB.put("goals", g);
  GOALS = (await DB.getAll("goals")).sort((a, b) => a.createdAt - b.createdAt);
}

async function writeSettings(patch) {
  const current = (await DB.get("settings", "main")) || {
    key: "main", dailyBudget: 0, theme: "peach",
  };
  Object.assign(current, patch, { key: "main" });
  await DB.put("settings", current);
  await reloadData();
}

/* =========================================================
   4. 토스트 / 확인창
========================================================= */
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2400);
}
function confirmDialog(message, okLabel = "확인") {
  return new Promise((resolve) => {
    const overlay = document.getElementById("confirm-overlay");
    const okBtn = document.getElementById("confirm-ok");
    const cancelBtn = document.getElementById("confirm-cancel");
    document.getElementById("confirm-message").textContent = message;
    okBtn.textContent = okLabel;
    overlay.classList.remove("hidden");
    const done = (v) => {
      overlay.classList.add("hidden");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      resolve(v);
    };
    const onOk = () => done(true);
    const onCancel = () => done(false);
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
  });
}

/* =========================================================
   5. 화면 전환
========================================================= */
const VIEW_TITLES = {
  home: "티끌모아", "budget-setup": "시작하기", "goal-form": "목표 등록",
  "goal-detail": "목표 상세", "food-entry": "식비 입력", "extra-entry": "추가 절약 입력",
  celebrate: "목표 달성", calendar: "기록", "day-detail": "날짜별 기록", settings: "설정",
};

function showView(name, opts = {}) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.getElementById("view-" + name).classList.add("active");
  document.getElementById("topbar-title").textContent = VIEW_TITLES[name] || "티끌모아";
  document.getElementById("topbar-logo").classList.toggle("hidden", name !== "home");

  const isRoot = name === "home" || name === "calendar" || name === "settings";
  const isOnboarding = name === "budget-setup" && needsBudget();
  document.getElementById("btn-back").classList.toggle("hidden", isRoot || isOnboarding);
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
  document.getElementById("fab-add").style.display = name === "home" ? "flex" : "none";
  document.querySelector(".bottom-nav").style.display = isOnboarding ? "none" : "flex";

  if (!opts.skipHistory) {
    if (isRoot) navHistory = [name];
    else navHistory.push(name);
  }
  window.scrollTo(0, 0);
}

function renderAndShow(name, opts = {}) {
  if (name === "home") renderHome();
  else if (name === "calendar") renderCalendar();
  else if (name === "settings") renderSettings();
  else if (name === "budget-setup") renderBudgetSetup();
  showView(name, opts);
}
function goBack() {
  if (navHistory.length > 1) {
    navHistory.pop();
    renderAndShow(navHistory[navHistory.length - 1], { skipHistory: true });
  } else renderAndShow("home", { skipHistory: true });
}
function goHome() {
  navHistory = ["home"];
  renderHome();
  showView("home", { skipHistory: true });
}

/* =========================================================
   6. 예산 설정 (필수)
========================================================= */
function renderBudgetSetup() {
  document.getElementById("budget-setup-input").value = SETTINGS.dailyBudget || "";
}

document.getElementById("budget-setup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const val = Number(document.getElementById("budget-setup-input").value);
  if (!val || val <= 0) { showToast("하루 평균 식비를 입력해주세요"); return; }
  await writeSettings({ dailyBudget: val });
  showToast("좋아요! 이제 목표를 정해볼까요?");
  goHome();
});

/** 예산이 없으면 입력 화면으로 보낸다. 진행 가능하면 true */
function requireBudget() {
  if (needsBudget()) {
    showToast("먼저 하루 평균 식비를 정해주세요");
    renderAndShow("budget-setup");
    return false;
  }
  return true;
}

document.getElementById("btn-goto-budget").addEventListener("click", () => renderAndShow("budget-setup"));

/* =========================================================
   7. 홈
========================================================= */
function renderHome() {
  document.getElementById("home-budget-warning").classList.toggle("hidden", !needsBudget());

  const active = activeGoal();
  document.getElementById("home-no-active").classList.toggle("hidden", !!active);
  document.getElementById("home-active-wrap").classList.toggle("hidden", !active);

  if (active) {
    const saved = goalSaved(active.id);
    const pct = active.target > 0 ? Math.max(0, Math.min(100, (saved / active.target) * 100)) : 0;
    document.getElementById("hero-photo").src = active.photo || placeholderPhoto();
    document.getElementById("hero-name").textContent = active.name;
    document.getElementById("hero-amount").textContent = won(saved);
    document.getElementById("hero-bar-fill").style.width = pct + "%";
    const remaining = active.target - saved;
    document.getElementById("hero-meta").textContent = remaining > 0
      ? `목표 ${won(active.target)} · ${won(remaining)} 남았어요 (${pct.toFixed(0)}%)`
      : `목표 ${won(active.target)} · 달성! 🎉`;

    const today = todayStr();
    const todayEntries = ENTRIES.filter((e) => e.date === today);
    const total = todayEntries.reduce((s, e) => s + e.amount, 0);
    const amtEl = document.getElementById("today-strip-amount");
    if (todayEntries.length === 0) {
      amtEl.textContent = "아직 입력 전";
      amtEl.className = "today-strip-amount";
    } else {
      amtEl.textContent = signedWon(total);
      amtEl.className = "today-strip-amount " + (total >= 0 ? "pos" : "neg");
    }

    const listEl = document.getElementById("today-strip-list");
    listEl.innerHTML = "";
    listEl.classList.toggle("hidden", todayEntries.length === 0);
    todayEntries.forEach((en) => {
      const label = en.type === "food"
        ? `🍚 식비 ${en.spent !== undefined ? won(en.spent) : ""} 사용`
        : `💡 ${escapeHtml(en.description || "")}`;
      const row = document.createElement("div");
      row.className = "today-strip-item";
      row.innerHTML = `
        <span class="today-strip-item-label">${label}</span>
        <span class="today-strip-item-amount ${en.amount >= 0 ? "pos" : "neg"}">${signedWon(en.amount)}</span>`;
      listEl.appendChild(row);
    });
  }

  const waiting = waitingGoals();
  const wList = document.getElementById("waiting-list");
  wList.innerHTML = "";
  document.getElementById("waiting-section").classList.toggle("hidden", waiting.length === 0);
  waiting.forEach((g) => wList.appendChild(buildGoalCard(g, { showActivate: true })));

  const done = completedGoals();
  const dList = document.getElementById("completed-list");
  dList.innerHTML = "";
  document.getElementById("completed-section").classList.toggle("hidden", done.length === 0);
  done.forEach((g) => dList.appendChild(buildGoalCard(g, { done: true })));
}

function buildGoalCard(goal, opts = {}) {
  const saved = goalSaved(goal.id);
  const pct = goal.target > 0 ? Math.max(0, Math.min(100, (saved / goal.target) * 100)) : 0;
  const card = document.createElement("div");
  card.className = "goal-card" + (opts.done ? " done" : "");
  const photo = goal.photo
    ? `<img class="goal-card-photo" src="${goal.photo}" alt="">`
    : `<div class="goal-card-photo">🎯</div>`;
  card.innerHTML = `
    ${photo}
    <div class="goal-card-body">
      <div class="goal-card-name">${escapeHtml(goal.name)}</div>
      <div class="goal-card-bar-bg"><div class="goal-card-bar-fill" style="width:${pct}%"></div></div>
      <div class="goal-card-meta">${won(saved)} / ${won(goal.target)} (${pct.toFixed(0)}%)</div>
    </div>`;
  card.addEventListener("click", opts.onClick ? opts.onClick : () => openGoalDetail(goal.id));
  if (opts.showActivate) {
    const btn = document.createElement("button");
    btn.className = "goal-card-action";
    btn.textContent = "이거 모으기";
    btn.addEventListener("click", (e) => { e.stopPropagation(); activateGoal(goal.id); });
    card.appendChild(btn);
  }
  return card;
}

async function activateGoal(goalId) {
  const target = GOALS.find((g) => g.id === goalId);
  if (!target) return;
  const current = activeGoal();
  if (current && current.id === goalId) return;
  if (current) {
    const ok = await confirmDialog(
      `지금 모으는 중인 "${current.name}"은(는) 잠시 멈추고 "${target.name}"을(를) 모으기 시작할까요? 지금까지 "${current.name}"에 모은 돈은 그대로 남아있어요.`,
      "바꾸기"
    );
    if (!ok) return;
    const cur = await DB.get("goals", current.id);
    cur.status = "waiting";
    await DB.put("goals", cur);
  }
  const t = await DB.get("goals", goalId);
  t.status = "active";
  await DB.put("goals", t);
  await reloadData();
  showToast(`이제 "${target.name}"을(를) 모아요`);
  goHome();
}

/* =========================================================
   8. 목표 등록 / 수정
========================================================= */
function openGoalForm(goalId, opts = {}) {
  editingGoalId = goalId || null;
  const form = document.getElementById("goal-form");
  form.reset();
  form.dataset.photo = "";
  const preview = document.getElementById("goal-photo-preview");
  const placeholder = document.getElementById("goal-photo-placeholder");
  preview.classList.add("hidden");
  preview.removeAttribute("src");
  placeholder.classList.remove("hidden");

  const activateRow = document.getElementById("goal-activate-row");
  const deleteBtn = document.getElementById("btn-goal-delete");

  if (editingGoalId) {
    const goal = GOALS.find((g) => g.id === editingGoalId);
    document.getElementById("goal-name-input").value = goal.name;
    document.getElementById("goal-price-input").value = goal.target;
    if (goal.photo) {
      preview.src = goal.photo;
      preview.classList.remove("hidden");
      placeholder.classList.add("hidden");
      form.dataset.photo = goal.photo;
    }
    activateRow.classList.add("hidden");
    deleteBtn.style.display = "";
    VIEW_TITLES["goal-form"] = "목표 수정";
  } else {
    activateRow.classList.remove("hidden");
    document.getElementById("goal-activate-check").checked = opts.forceActivate || !activeGoal();
    deleteBtn.style.display = "none";
    VIEW_TITLES["goal-form"] = "목표 등록";
  }
  showView("goal-form");
}

document.getElementById("goal-photo-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const dataUrl = await resizeImageToDataUrl(file, 640);
    document.getElementById("goal-form").dataset.photo = dataUrl;
    const preview = document.getElementById("goal-photo-preview");
    preview.src = dataUrl;
    preview.classList.remove("hidden");
    document.getElementById("goal-photo-placeholder").classList.add("hidden");
  } catch { showToast("사진을 불러오지 못했어요"); }
});

function resizeImageToDataUrl(file, maxSize) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxSize) {
          height = Math.round((height * maxSize) / width); width = maxSize;
        } else if (height > maxSize) {
          width = Math.round((width * maxSize) / height); height = maxSize;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

document.getElementById("goal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("goal-name-input").value.trim();
  const target = Number(document.getElementById("goal-price-input").value);
  const photo = e.target.dataset.photo || "";
  if (!name || !target || target <= 0) { showToast("이름과 목표 금액을 입력해주세요"); return; }

  if (editingGoalId) {
    const goal = await DB.get("goals", editingGoalId);
    goal.name = name; goal.target = target; goal.photo = photo;
    await DB.put("goals", goal);
    await reloadData();
    showToast("목표를 수정했어요");
    openGoalDetail(editingGoalId, { skipHistory: true });
    return;
  }

  const wantActivate = document.getElementById("goal-activate-check").checked;
  const goal = {
    id: uid(), name, target, photo, status: "waiting", createdAt: Date.now(),
  };
  await DB.put("goals", goal);
  await reloadData();
  showToast("목표를 등록했어요");
  if (wantActivate) await activateGoal(goal.id);
  else goHome();
});

document.getElementById("btn-goal-delete").addEventListener("click", async () => {
  if (!editingGoalId) return;
  const ok = await confirmDialog("이 목표를 삭제할까요? 이 목표로 모은 저축 내역도 함께 사라져요.", "삭제");
  if (!ok) return;
  for (const en of ENTRIES.filter((e) => e.goalId === editingGoalId)) await DB.del("entries", en.id);
  await DB.del("goals", editingGoalId);
  await reloadData();
  showToast("목표를 삭제했어요");
  goHome();
});

/* =========================================================
   9. 목표 상세
========================================================= */
function openGoalDetail(goalId, opts = {}) {
  currentGoalId = goalId;
  const goal = GOALS.find((g) => g.id === goalId);
  if (!goal) { goHome(); return; }

  document.getElementById("detail-photo").src = goal.photo || placeholderPhoto();
  document.getElementById("detail-name").textContent = goal.name;

  const chip = document.getElementById("detail-status");
  chip.className = "status-chip";
  if (goal.status === "active") { chip.textContent = "모으는 중"; chip.classList.add("chip-active"); }
  else if (goal.status === "completed") { chip.textContent = "완료"; chip.classList.add("chip-done"); }
  else chip.textContent = "대기 중";

  const saved = goalSaved(goal.id);
  const pct = goal.target > 0 ? Math.max(0, Math.min(100, (saved / goal.target) * 100)) : 0;
  document.getElementById("detail-progress-fill").style.width = pct + "%";
  document.getElementById("detail-saved").textContent = won(saved);
  document.getElementById("detail-target").textContent = "/ " + won(goal.target);
  const remaining = goal.target - saved;
  document.getElementById("detail-remaining").textContent =
    remaining > 0 ? `${won(remaining)} 더 모으면 목표 달성이에요!` : "🎉 목표 금액을 다 모았어요!";

  const activateBtn = document.getElementById("btn-goal-activate");
  activateBtn.style.display = goal.status === "waiting" ? "" : "none";
  activateBtn.onclick = () => activateGoal(goal.id);
  document.getElementById("btn-goal-edit").onclick = () => openGoalForm(goal.id);

  const list = document.getElementById("detail-history");
  const empty = document.getElementById("detail-history-empty");
  const items = ENTRIES.filter((e) => e.goalId === goal.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  list.innerHTML = "";
  empty.classList.toggle("hidden", items.length > 0);
  items.forEach((en) => list.appendChild(buildHistoryItem(en)));
  showView("goal-detail", opts);
}

function buildHistoryItem(en) {
  const item = document.createElement("div");
  item.className = "history-item";
  const goal = GOALS.find((g) => g.id === en.goalId);
  const title = en.type === "food"
    ? `🍚 식비 ${en.spent !== undefined ? won(en.spent) : ""}`
    : `💡 ${escapeHtml(en.description || "")}`;
  const sub = `${fmtDateLabel(en.date)}${goal ? " · " + escapeHtml(goal.name) : ""}`;
  item.innerHTML = `
    <div class="history-item-left">
      <div class="history-item-date">${sub}</div>
      <div class="history-item-desc">${title}</div>
    </div>
    <div class="history-item-amount ${en.amount >= 0 ? "pos" : "neg"}">${signedWon(en.amount)}</div>
    <div class="history-item-actions">
      <button type="button" class="history-item-edit" aria-label="목표 변경">✏️</button>
      <button type="button" class="history-item-delete" aria-label="기록 삭제">🗑</button>
    </div>`;
  item.querySelector(".history-item-edit").addEventListener("click", (e) => {
    e.stopPropagation();
    openGoalPicker(en);
  });
  item.querySelector(".history-item-delete").addEventListener("click", async (e) => {
    e.stopPropagation();
    const ok = await confirmDialog("이 기록을 삭제할까요?", "삭제");
    if (!ok) return;
    await DB.del("entries", en.id);
    await reloadData();
    showToast("삭제했어요");
    if (document.getElementById("view-goal-detail").classList.contains("active")) {
      openGoalDetail(currentGoalId, { skipHistory: true });
    } else if (document.getElementById("view-day-detail").classList.contains("active")) {
      renderDayDetail(currentDayDetailDate, { skipHistory: true });
    }
  });
  return item;
}

/** 기록 카드의 '수정' 버튼 — 이 기록이 적립되는 목표를 바꾼다 */
function openGoalPicker(entry) {
  const options = ongoingGoals();
  if (options.length === 0) { showToast("옮길 수 있는 목표가 없어요"); return; }
  const list = document.getElementById("goal-picker-list");
  list.innerHTML = "";
  options.forEach((g) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sheet-btn";
    btn.textContent = (g.id === entry.goalId ? "✓ " : "") + g.name + (g.status === "waiting" ? " (대기 중)" : "");
    btn.addEventListener("click", async () => {
      closeGoalPicker();
      if (g.id === entry.goalId) return;
      const rec = await DB.get("entries", entry.id);
      rec.goalId = g.id;
      await DB.put("entries", rec);
      await reloadData();
      showToast("목표를 변경했어요");
      if (document.getElementById("view-goal-detail").classList.contains("active")) {
        openGoalDetail(currentGoalId, { skipHistory: true });
      } else if (document.getElementById("view-day-detail").classList.contains("active")) {
        renderDayDetail(currentDayDetailDate, { skipHistory: true });
      }
    });
    list.appendChild(btn);
  });
  document.getElementById("goal-picker-overlay").classList.remove("hidden");
}
function closeGoalPicker() { document.getElementById("goal-picker-overlay").classList.add("hidden"); }
document.getElementById("goal-picker-cancel").addEventListener("click", closeGoalPicker);
document.getElementById("goal-picker-overlay").addEventListener("click", (e) => {
  if (e.target.id === "goal-picker-overlay") closeGoalPicker();
});

/* =========================================================
   10. 절약 입력
========================================================= */
function requireActiveGoal() {
  const active = activeGoal();
  if (!active) { showToast("먼저 모을 목표를 하나 정해주세요"); goHome(); return null; }
  return active;
}

/** 절약 입력 화면의 목표 선택 select를 채운다. allowSelect가 false면 활성 목표로 고정하고 비활성화한다 */
function populateGoalSelect(selectEl, activeGoalId, allowSelect) {
  const options = ongoingGoals();
  selectEl.innerHTML = options
    .map((g) => `<option value="${g.id}">${escapeHtml(g.name)}${g.status === "waiting" ? " (대기 중)" : ""}</option>`)
    .join("");
  selectEl.value = activeGoalId;
  selectEl.disabled = !allowSelect;
}

function openFoodEntry(dateStr, opts = {}) {
  if (!requireBudget()) return;
  const active = requireActiveGoal();
  if (!active) return;
  populateGoalSelect(document.getElementById("food-goal-select"), active.id, !!opts.allowGoalSelect);
  document.getElementById("food-date-input").value = dateStr || todayStr();
  document.getElementById("food-spent-input").value = "";
  document.getElementById("food-budget-hint").textContent = `하루 평균 식비: ${won(SETTINGS.dailyBudget)}`;
  updateFoodDiffPreview();
  updateFoodDupWarning();
  showView("food-entry");
}

function updateFoodDupWarning() {
  const date = document.getElementById("food-date-input").value;
  const warn = document.getElementById("food-dup-warning");
  const existing = ENTRIES.find((e) => e.type === "food" && e.date === date);
  if (existing) {
    warn.textContent = `이 날짜에는 이미 식비 기록(${won(existing.spent ?? 0)})이 있어요. 저장하면 기존 기록을 덮어씁니다.`;
    warn.classList.remove("hidden");
  } else warn.classList.add("hidden");
}

function updateFoodDiffPreview() {
  const input = document.getElementById("food-spent-input");
  const el = document.getElementById("food-diff-preview");
  if (input.value === "") {
    el.textContent = "식비를 입력하면 절약/초과 금액이 계산돼요";
    el.className = "diff-preview";
    return;
  }
  const diff = (SETTINGS.dailyBudget || 0) - (Number(input.value) || 0);
  el.textContent = diff >= 0 ? `${won(diff)} 절약했어요!` : `${won(Math.abs(diff))} 초과했어요`;
  el.className = "diff-preview " + (diff >= 0 ? "pos" : "neg");
}
document.getElementById("food-spent-input").addEventListener("input", updateFoodDiffPreview);
document.getElementById("food-date-input").addEventListener("change", updateFoodDupWarning);

document.getElementById("food-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireBudget()) return;
  const active = requireActiveGoal();
  if (!active) return;
  const goalId = document.getElementById("food-goal-select").value || active.id;

  const date = document.getElementById("food-date-input").value || todayStr();
  const spent = Number(document.getElementById("food-spent-input").value);
  if (isNaN(spent) || spent < 0) { showToast("금액을 확인해주세요"); return; }

  const diff = SETTINGS.dailyBudget - spent;
  const existing = ENTRIES.find((en) => en.type === "food" && en.date === date);
  if (existing) {
    const rec = await DB.get("entries", existing.id);
    rec.amount = diff; rec.spent = spent; rec.budget = SETTINGS.dailyBudget; rec.goalId = goalId;
    await DB.put("entries", rec);
  } else {
    await DB.put("entries", {
      id: uid(), type: "food", date, goalId, amount: diff,
      spent, budget: SETTINGS.dailyBudget, createdAt: Date.now(),
    });
  }
  await reloadData();
  showToast("저장했어요");
  await afterEntrySaved();
});

function openExtraEntry(dateStr, opts = {}) {
  if (!requireBudget()) return;
  const active = requireActiveGoal();
  if (!active) return;
  populateGoalSelect(document.getElementById("extra-goal-select"), active.id, !!opts.allowGoalSelect);
  document.getElementById("extra-date-input").value = dateStr || todayStr();
  document.getElementById("extra-desc-input").value = "";
  document.getElementById("extra-planned-input").value = "";
  document.getElementById("extra-actual-input").value = "0";
  updateExtraDiffPreview();
  showView("extra-entry");
}

function updateExtraDiffPreview() {
  const planned = Number(document.getElementById("extra-planned-input").value) || 0;
  const actual = Number(document.getElementById("extra-actual-input").value) || 0;
  const diff = planned - actual;
  const el = document.getElementById("extra-diff-preview");
  el.textContent = `절약 금액: ${signedWon(diff)}`;
  el.className = "diff-preview " + (diff >= 0 ? "pos" : "neg");
}
document.getElementById("extra-planned-input").addEventListener("input", updateExtraDiffPreview);
document.getElementById("extra-actual-input").addEventListener("input", updateExtraDiffPreview);

document.getElementById("extra-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!requireBudget()) return;
  const active = requireActiveGoal();
  if (!active) return;
  const goalId = document.getElementById("extra-goal-select").value || active.id;
  const date = document.getElementById("extra-date-input").value || todayStr();
  const description = document.getElementById("extra-desc-input").value.trim();
  const planned = Number(document.getElementById("extra-planned-input").value);
  const actual = Number(document.getElementById("extra-actual-input").value) || 0;
  if (!description || isNaN(planned) || planned < 0) { showToast("내용을 확인해주세요"); return; }

  await DB.put("entries", {
    id: uid(), type: "extra", date, goalId, amount: planned - actual,
    description, planned, actual, createdAt: Date.now(),
  });
  await reloadData();
  showToast("저장했어요");
  await afterEntrySaved();
});

/** 저장 직후, 활성 목표가 방금 목표액에 도달했다면 축하 화면으로 */
async function afterEntrySaved() {
  const active = activeGoal();
  if (active && !active.celebratedAt && active.target > 0 && goalSaved(active.id) >= active.target) {
    const rec = await DB.get("goals", active.id);
    rec.celebratedAt = Date.now();
    await DB.put("goals", rec);
    await reloadData();
    openCelebrate(active.id);
    return;
  }
  goHome();
}

/* =========================================================
   11. 축하
========================================================= */
function openCelebrate(goalId) {
  celebratingGoalId = goalId;
  const goal = GOALS.find((g) => g.id === goalId);
  if (!goal) { goHome(); return; }
  document.getElementById("celebrate-text").textContent =
    `"${goal.name}" 목표인 ${won(goal.target)}을 다 모았어요! 정말 대단해요.`;

  const list = document.getElementById("celebrate-waiting-list");
  const waiting = waitingGoals();
  list.innerHTML = "";
  document.getElementById("celebrate-no-waiting").classList.toggle("hidden", waiting.length > 0);
  waiting.forEach((g) => {
    list.appendChild(buildGoalCard(g, { onClick: () => completeAndActivate(goalId, g.id) }));
  });
  showView("celebrate");
}

async function completeAndActivate(finishedGoalId, nextGoalId) {
  const finished = await DB.get("goals", finishedGoalId);
  if (finished) {
    finished.status = "completed";
    finished.completedAt = Date.now();
    await DB.put("goals", finished);
  }
  if (nextGoalId) {
    const next = await DB.get("goals", nextGoalId);
    next.status = "active";
    await DB.put("goals", next);
  }
  await reloadData();
  if (nextGoalId) {
    const n = GOALS.find((g) => g.id === nextGoalId);
    showToast(`이제 "${n ? n.name : ""}"을(를) 모아요`);
  }
  goHome();
}

document.getElementById("btn-celebrate-new").addEventListener("click", async () => {
  const finished = await DB.get("goals", celebratingGoalId);
  if (finished) {
    finished.status = "completed";
    finished.completedAt = Date.now();
    await DB.put("goals", finished);
  }
  await reloadData();
  openGoalForm(null, { forceActivate: true });
});
document.getElementById("btn-celebrate-later").addEventListener("click", () => goHome());

/* =========================================================
   12. 캘린더
========================================================= */
function renderCalendar() {
  if (calYear === undefined) {
    const now = new Date();
    calYear = now.getFullYear(); calMonth = now.getMonth();
  }
  document.getElementById("cal-month-label").textContent = `${calYear}년 ${calMonth + 1}월`;

  const byDate = {};
  ENTRIES.forEach((e) => { byDate[e.date] = (byDate[e.date] || 0) + e.amount; });

  const grid = document.getElementById("cal-grid");
  grid.innerHTML = "";
  const firstDay = new Date(calYear, calMonth, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const today = todayStr();

  for (let i = 0; i < firstDay; i++) {
    const c = document.createElement("div");
    c.className = "cal-day empty";
    grid.appendChild(c);
  }
  let monthTotal = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${calYear}-${pad2(calMonth + 1)}-${pad2(d)}`;
    const net = byDate[dateStr];
    if (net !== undefined) monthTotal += net;
    const cell = document.createElement("div");
    cell.className = "cal-day" + (dateStr === today ? " today" : "");
    const dotClass = net === undefined ? "dot-none" : net >= 0 ? "dot-pos" : "dot-neg";
    cell.innerHTML = `<span>${d}</span><span class="dot ${dotClass}"></span>`;
    cell.addEventListener("click", () => renderDayDetail(dateStr));
    grid.appendChild(cell);
  }
  const summary = document.getElementById("month-summary");
  summary.textContent = `이번 달 합계: ${signedWon(monthTotal)}`;
  summary.style.color = monthTotal >= 0 ? "var(--pos)" : "var(--neg)";

  const allTimeTotal = ENTRIES.reduce((s, e) => s + e.amount, 0);
  const total = document.getElementById("total-summary");
  total.textContent = `전체 합계: ${signedWon(allTimeTotal)}`;
  total.style.color = allTimeTotal >= 0 ? "var(--pos)" : "var(--neg)";
}

document.getElementById("cal-prev").addEventListener("click", () => {
  calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; }
  renderCalendar();
});
document.getElementById("cal-next").addEventListener("click", () => {
  calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; }
  renderCalendar();
});

function renderDayDetail(dateStr, opts = {}) {
  currentDayDetailDate = dateStr;
  document.getElementById("day-detail-title").textContent = fmtDateLabel(dateStr);
  const list = document.getElementById("day-detail-list");
  const items = ENTRIES.filter((e) => e.date === dateStr).sort((a, b) => b.createdAt - a.createdAt);
  list.innerHTML = "";
  document.getElementById("day-detail-empty").classList.toggle("hidden", items.length > 0);
  items.forEach((en) => list.appendChild(buildHistoryItem(en)));
  showView("day-detail", opts);
}
document.getElementById("btn-day-add-food").addEventListener("click", () => openFoodEntry(currentDayDetailDate, { allowGoalSelect: true }));
document.getElementById("btn-day-add-extra").addEventListener("click", () => openExtraEntry(currentDayDetailDate, { allowGoalSelect: true }));

/* =========================================================
   13. 설정
========================================================= */
function renderSettings() {
  document.getElementById("settings-budget-input").value = SETTINGS.dailyBudget || "";
  renderThemeSwatches();
}

function renderThemeSwatches() {
  const wrap = document.getElementById("theme-swatches");
  wrap.innerHTML = "";
  const current = SETTINGS.theme || "peach";
  THEMES.forEach((theme) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-swatch" + (theme.id === current ? " active" : "");
    btn.style.setProperty("--swatch-color", theme.swatch);
    btn.setAttribute("aria-label", theme.label);
    btn.innerHTML = `<span class="theme-swatch-dot"></span><span class="theme-swatch-label">${escapeHtml(theme.label)}</span>`;
    btn.addEventListener("click", async () => {
      if (theme.id === current) return;
      await writeSettings({ theme: theme.id });
      renderSettings();
      showToast(`${theme.label} 테마로 바꿨어요`);
    });
    wrap.appendChild(btn);
  });
}

document.getElementById("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const val = Number(document.getElementById("settings-budget-input").value);
  if (!val || val <= 0) { showToast("하루 평균 식비는 반드시 입력해야 해요"); return; }
  await writeSettings({ dailyBudget: val });
  showToast("저장했어요");
  renderSettings();
});

/* =========================================================
   14. 전역 연결
========================================================= */
document.getElementById("btn-back").addEventListener("click", goBack);
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    navHistory = [btn.dataset.nav];
    renderAndShow(btn.dataset.nav, { skipHistory: true });
  });
});
document.getElementById("btn-add-goal").addEventListener("click", () => openGoalForm(null));
document.getElementById("btn-first-goal").addEventListener("click", () => openGoalForm(null, { forceActivate: true }));
document.getElementById("hero-card").addEventListener("click", () => {
  const a = activeGoal();
  if (a) openGoalDetail(a.id);
});
document.getElementById("btn-today-input").addEventListener("click", openSheet);

function openSheet() {
  if (!requireBudget()) return;
  if (!activeGoal()) { showToast("먼저 모을 목표를 하나 정해주세요"); return; }
  document.getElementById("fab-sheet").classList.remove("hidden");
}
function closeSheet() { document.getElementById("fab-sheet").classList.add("hidden"); }
document.getElementById("fab-add").addEventListener("click", openSheet);
document.getElementById("sheet-cancel").addEventListener("click", closeSheet);
document.getElementById("fab-sheet").addEventListener("click", (e) => {
  if (e.target.id === "fab-sheet") closeSheet();
});
document.getElementById("sheet-food").addEventListener("click", () => { closeSheet(); openFoodEntry(todayStr()); });
document.getElementById("sheet-extra").addEventListener("click", () => { closeSheet(); openExtraEntry(todayStr()); });

/* =========================================================
   15. 시작
========================================================= */
async function init() {
  await openDB();
  await reloadData();

  if (needsBudget()) {
    renderBudgetSetup();
    showView("budget-setup", { skipHistory: true });
  } else {
    goHome();
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("service-worker.js").catch(() => {});
  }
}

init();
