"use strict";

/* =========================================================
   0. 설정
========================================================= */
const CFG = Object.assign(
  { SUPABASE_URL: "", SUPABASE_ANON_KEY: "" },
  window.TIKKEUL_CONFIG || {}
);
function cloudEnabled() {
  return !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
}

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
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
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
};

/* =========================================================
   2. 상태
========================================================= */
let GOALS = [];
let ENTRIES = [];
let SETTINGS = {
  key: "main", dailyBudget: 0,
  notifyEnabled: false, notifyTime: "21:00",
  updatedAt: 0, dirty: false,
};
let SESSION = {
  key: "session", accessToken: "", refreshToken: "",
  userId: "", isAnonymous: true, lastSyncAt: 0,
};

let cloudStatus = "off";      // off | connecting | ok | error
let cloudStatusDetail = "";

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
function needsBudget() { return !SETTINGS.dailyBudget || SETTINGS.dailyBudget <= 0; }
function placeholderPhoto() {
  return "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><rect width='100%' height='100%' fill='#f4e7dc'/><text x='50%' y='58%' font-size='56' text-anchor='middle'>🎯</text></svg>`
  );
}

async function saveLocal(name, rec) {
  rec.updatedAt = Date.now();
  rec.dirty = true;
  await DB.put(name, rec);
}
async function softDelete(name, id) {
  const rec = await DB.get(name, id);
  if (!rec) return;
  rec.deleted = true;
  await saveLocal(name, rec);
}

async function reloadData() {
  const [goals, entries, settingsRow, sessionRow] = await Promise.all([
    DB.getAll("goals"), DB.getAll("entries"),
    DB.get("settings", "main"), DB.get("meta", "session"),
  ]);
  GOALS = goals.filter((g) => !g.deleted).sort((a, b) => a.createdAt - b.createdAt);
  ENTRIES = entries.filter((e) => !e.deleted);
  if (settingsRow) SETTINGS = Object.assign(SETTINGS, settingsRow);
  if (sessionRow) SESSION = Object.assign(SESSION, sessionRow);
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
   5. 클라우드 (익명 인증 자동 연결)
========================================================= */
async function persistSession() { await DB.put("meta", SESSION); }

function apiBase() { return CFG.SUPABASE_URL.replace(/\/+$/, ""); }

async function cloudFetch(path, options = {}, allowRetry = true) {
  const headers = Object.assign(
    { apikey: CFG.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    options.headers || {}
  );
  if (SESSION.accessToken) headers.Authorization = "Bearer " + SESSION.accessToken;
  const res = await fetch(apiBase() + path, Object.assign({}, options, { headers }));
  if (res.status === 401 && allowRetry) {
    const ok = (await refreshSession()) || (await signInAnonymously());
    if (ok) return cloudFetch(path, options, false);
  }
  return res;
}

function applySession(data) {
  SESSION.accessToken = data.access_token || "";
  SESSION.refreshToken = data.refresh_token || "";
  if (data.user) {
    SESSION.userId = data.user.id || "";
    SESSION.isAnonymous = data.user.is_anonymous !== false;
  }
}

async function refreshSession() {
  if (!SESSION.refreshToken) return false;
  try {
    const res = await fetch(apiBase() + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: { apikey: CFG.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: SESSION.refreshToken }),
    });
    if (!res.ok) return false;
    applySession(await res.json());
    await persistSession();
    return true;
  } catch { return false; }
}

/**
 * 익명 계정 자동 생성.
 * 사용자는 아무 것도 입력하지 않고, 기기마다 고유한 계정이 조용히 만들어진다.
 */
async function signInAnonymously() {
  try {
    const res = await fetch(apiBase() + "/auth/v1/signup", {
      method: "POST",
      headers: { apikey: CFG.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      cloudStatusDetail = data.msg || data.error_description || data.message ||
        "익명 로그인이 꺼져 있을 수 있어요 (Supabase → Authentication → Sign In / Providers)";
      return false;
    }
    applySession(data);
    SESSION.lastSyncAt = 0;
    await persistSession();
    return true;
  } catch (e) {
    cloudStatusDetail = "네트워크에 연결할 수 없어요";
    return false;
  }
}

async function ensureSession() {
  if (!cloudEnabled()) { cloudStatus = "off"; return false; }
  if (SESSION.accessToken && SESSION.userId) return true;
  cloudStatus = "connecting";
  const ok = await signInAnonymously();
  if (!ok) { cloudStatus = "error"; return false; }
  return true;
}

/* ---- 로컬 <-> 원격 매핑 ---- */
function goalToRemote(g) {
  return {
    id: g.id, user_id: SESSION.userId, name: g.name, target: g.target,
    photo: g.photo || null, status: g.status || "waiting",
    celebrated_at: g.celebratedAt || null, completed_at: g.completedAt || null,
    created_at: g.createdAt || 0, updated_at: g.updatedAt || 0, deleted: !!g.deleted,
  };
}
function goalFromRemote(r) {
  return {
    id: r.id, name: r.name, target: Number(r.target) || 0, photo: r.photo || "",
    status: r.status || "waiting",
    celebratedAt: r.celebrated_at ? Number(r.celebrated_at) : undefined,
    completedAt: r.completed_at ? Number(r.completed_at) : undefined,
    createdAt: Number(r.created_at) || 0, updatedAt: Number(r.updated_at) || 0,
    deleted: !!r.deleted, dirty: false,
  };
}
function entryToRemote(e) {
  return {
    id: e.id, user_id: SESSION.userId, goal_id: e.goalId || null, type: e.type,
    date: e.date, amount: e.amount,
    spent: e.spent ?? null, budget: e.budget ?? null,
    description: e.description || null, planned: e.planned ?? null, actual: e.actual ?? null,
    created_at: e.createdAt || 0, updated_at: e.updatedAt || 0, deleted: !!e.deleted,
  };
}
function entryFromRemote(r) {
  return {
    id: r.id, goalId: r.goal_id || null, type: r.type, date: r.date,
    amount: Number(r.amount) || 0,
    spent: r.spent === null ? undefined : Number(r.spent),
    budget: r.budget === null ? undefined : Number(r.budget),
    description: r.description || undefined,
    planned: r.planned === null ? undefined : Number(r.planned),
    actual: r.actual === null ? undefined : Number(r.actual),
    createdAt: Number(r.created_at) || 0, updatedAt: Number(r.updated_at) || 0,
    deleted: !!r.deleted, dirty: false,
  };
}

let syncing = false;
function setSyncBadge(state, text) {
  const el = document.getElementById("sync-badge");
  if (!state) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden", "syncing", "error");
  if (state !== "idle") el.classList.add(state);
  el.textContent = text;
}

async function syncNow({ silent = true } = {}) {
  if (!cloudEnabled()) { cloudStatus = "off"; return false; }
  if (syncing) return false;
  if (!navigator.onLine) {
    if (!silent) showToast("오프라인이에요. 연결되면 자동으로 백업됩니다");
    return false;
  }
  if (!(await ensureSession())) {
    if (!silent) showToast(cloudStatusDetail || "클라우드에 연결할 수 없어요");
    renderSyncState();
    return false;
  }

  syncing = true;
  setSyncBadge("syncing", "백업 중");
  const startedAt = Date.now();
  try {
    const since = Math.max(0, (SESSION.lastSyncAt || 0) - 2000);

    /* PULL */
    const [gRes, eRes, sRes] = await Promise.all([
      cloudFetch(`/rest/v1/goals?select=*&updated_at=gt.${since}`),
      cloudFetch(`/rest/v1/entries?select=*&updated_at=gt.${since}`),
      cloudFetch(`/rest/v1/settings?select=*&user_id=eq.${SESSION.userId}`),
    ]);
    if (!gRes.ok || !eRes.ok || !sRes.ok) {
      const bad = !gRes.ok ? gRes : !eRes.ok ? eRes : sRes;
      throw new Error(`서버 오류 ${bad.status} ${(await bad.text().catch(() => "")).slice(0, 100)}`);
    }
    for (const r of await gRes.json()) {
      const incoming = goalFromRemote(r);
      const local = await DB.get("goals", incoming.id);
      if (!local || (incoming.updatedAt > (local.updatedAt || 0) && !local.dirty)) {
        await DB.put("goals", incoming);
      }
    }
    for (const r of await eRes.json()) {
      const incoming = entryFromRemote(r);
      const local = await DB.get("entries", incoming.id);
      if (!local || (incoming.updatedAt > (local.updatedAt || 0) && !local.dirty)) {
        await DB.put("entries", incoming);
      }
    }
    const remoteSettings = await sRes.json();
    if (remoteSettings.length > 0) {
      const r = remoteSettings[0];
      const remoteUpdated = Number(r.updated_at) || 0;
      const local = (await DB.get("settings", "main")) || { key: "main", updatedAt: 0 };
      if (remoteUpdated > (local.updatedAt || 0) && !local.dirty) {
        await DB.put("settings", {
          key: "main",
          dailyBudget: Number(r.daily_budget) || 0,
          notifyEnabled: !!r.notify_enabled,
          notifyTime: r.notify_time || "21:00",
          updatedAt: remoteUpdated, dirty: false,
        });
      }
    }

    /* PUSH */
    const dirtyGoals = (await DB.getAll("goals")).filter((g) => g.dirty);
    const dirtyEntries = (await DB.getAll("entries")).filter((e) => e.dirty);
    if (dirtyGoals.length) {
      const res = await cloudFetch("/rest/v1/goals", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(dirtyGoals.map(goalToRemote)),
      });
      if (!res.ok) throw new Error("목표 업로드 실패 " + res.status);
      for (const g of dirtyGoals) { g.dirty = false; await DB.put("goals", g); }
    }
    if (dirtyEntries.length) {
      const res = await cloudFetch("/rest/v1/entries", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(dirtyEntries.map(entryToRemote)),
      });
      if (!res.ok) throw new Error("기록 업로드 실패 " + res.status);
      for (const e of dirtyEntries) { e.dirty = false; await DB.put("entries", e); }
    }
    const localSettings = await DB.get("settings", "main");
    if (localSettings && localSettings.dirty) {
      const res = await cloudFetch("/rest/v1/settings", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{
          user_id: SESSION.userId,
          daily_budget: localSettings.dailyBudget || 0,
          notify_enabled: !!localSettings.notifyEnabled,
          notify_time: localSettings.notifyTime || "21:00",
          updated_at: localSettings.updatedAt || 0,
        }]),
      });
      if (!res.ok) throw new Error("설정 업로드 실패 " + res.status);
      localSettings.dirty = false;
      await DB.put("settings", localSettings);
    }

    SESSION.lastSyncAt = startedAt;
    await persistSession();
    await reloadData();
    cloudStatus = "ok";
    cloudStatusDetail = "";
    setSyncBadge("idle", "백업됨");
    setTimeout(() => setSyncBadge(null), 2000);
    if (!silent) showToast("백업 완료");
    renderSyncState();
    return true;
  } catch (err) {
    cloudStatus = "error";
    cloudStatusDetail = err.message || "동기화 실패";
    setSyncBadge("error", "백업 실패");
    setTimeout(() => setSyncBadge(null), 3500);
    if (!silent) showToast(cloudStatusDetail);
    renderSyncState();
    return false;
  } finally {
    syncing = false;
  }
}

function syncSoon() {
  if (!cloudEnabled()) return;
  clearTimeout(syncSoon._t);
  syncSoon._t = setTimeout(() => syncNow({ silent: true }), 1200);
}

/* =========================================================
   6. 화면 전환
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
   7. 예산 설정 (필수)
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

async function writeSettings(patch) {
  const current = (await DB.get("settings", "main")) || {
    key: "main", dailyBudget: 0, notifyEnabled: false, notifyTime: "21:00",
  };
  Object.assign(current, patch, { key: "main" });
  await saveLocal("settings", current);
  await reloadData();
  syncSoon();
}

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
   8. 홈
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
  }

  const waiting = waitingGoals();
  const wSection = document.getElementById("waiting-section");
  const wList = document.getElementById("waiting-list");
  wList.innerHTML = "";
  wSection.classList.toggle("hidden", waiting.length === 0);
  waiting.forEach((g) => wList.appendChild(buildGoalCard(g, { showActivate: true })));

  const done = completedGoals();
  const dSection = document.getElementById("completed-section");
  const dList = document.getElementById("completed-list");
  dList.innerHTML = "";
  dSection.classList.toggle("hidden", done.length === 0);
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
    await saveLocal("goals", cur);
  }
  const t = await DB.get("goals", goalId);
  t.status = "active";
  await saveLocal("goals", t);
  await reloadData();
  showToast(`이제 "${target.name}"을(를) 모아요`);
  syncSoon();
  goHome();
}

/* =========================================================
   9. 목표 등록/수정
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
    await saveLocal("goals", goal);
    await reloadData();
    showToast("목표를 수정했어요");
    syncSoon();
    openGoalDetail(editingGoalId, { skipHistory: true });
    return;
  }

  const wantActivate = document.getElementById("goal-activate-check").checked;
  const goal = {
    id: uid(), name, target, photo, status: "waiting",
    createdAt: Date.now(), updatedAt: Date.now(), deleted: false, dirty: true,
  };
  await DB.put("goals", goal);
  await reloadData();
  showToast("목표를 등록했어요");
  if (wantActivate) await activateGoal(goal.id);
  else { syncSoon(); goHome(); }
});

document.getElementById("btn-goal-delete").addEventListener("click", async () => {
  if (!editingGoalId) return;
  const ok = await confirmDialog("이 목표를 삭제할까요? 이 목표로 모은 저축 내역도 함께 사라져요.", "삭제");
  if (!ok) return;
  for (const en of ENTRIES.filter((e) => e.goalId === editingGoalId)) await softDelete("entries", en.id);
  await softDelete("goals", editingGoalId);
  await reloadData();
  showToast("목표를 삭제했어요");
  syncSoon();
  goHome();
});

/* =========================================================
   10. 목표 상세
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
    <div class="history-item-amount ${en.amount >= 0 ? "pos" : "neg"}">${signedWon(en.amount)}</div>`;
  item.addEventListener("click", async () => {
    const ok = await confirmDialog("이 기록을 삭제할까요?", "삭제");
    if (!ok) return;
    await softDelete("entries", en.id);
    await reloadData();
    showToast("삭제했어요");
    syncSoon();
    if (document.getElementById("view-goal-detail").classList.contains("active")) {
      openGoalDetail(currentGoalId, { skipHistory: true });
    } else if (document.getElementById("view-day-detail").classList.contains("active")) {
      renderDayDetail(currentDayDetailDate, { skipHistory: true });
    }
  });
  return item;
}

/* =========================================================
   11. 절약 입력
========================================================= */
function requireActiveGoal() {
  const active = activeGoal();
  if (!active) { showToast("먼저 모을 목표를 하나 정해주세요"); goHome(); return null; }
  return active;
}

function openFoodEntry(dateStr) {
  if (!requireBudget()) return;
  const active = requireActiveGoal();
  if (!active) return;
  document.getElementById("food-target-banner").textContent = `🎯 ${active.name}에 저축돼요`;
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

  const date = document.getElementById("food-date-input").value || todayStr();
  const spent = Number(document.getElementById("food-spent-input").value);
  if (isNaN(spent) || spent < 0) { showToast("금액을 확인해주세요"); return; }

  const diff = SETTINGS.dailyBudget - spent;
  const existing = ENTRIES.find((en) => en.type === "food" && en.date === date);
  if (existing) {
    const rec = await DB.get("entries", existing.id);
    rec.amount = diff; rec.spent = spent; rec.budget = SETTINGS.dailyBudget; rec.goalId = active.id;
    await saveLocal("entries", rec);
  } else {
    await DB.put("entries", {
      id: uid(), type: "food", date, goalId: active.id, amount: diff,
      spent, budget: SETTINGS.dailyBudget,
      createdAt: Date.now(), updatedAt: Date.now(), deleted: false, dirty: true,
    });
  }
  await reloadData();
  showToast("저장했어요");
  syncSoon();
  await afterEntrySaved();
});

function openExtraEntry(dateStr) {
  if (!requireBudget()) return;
  const active = requireActiveGoal();
  if (!active) return;
  document.getElementById("extra-target-banner").textContent = `🎯 ${active.name}에 저축돼요`;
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
  const date = document.getElementById("extra-date-input").value || todayStr();
  const description = document.getElementById("extra-desc-input").value.trim();
  const planned = Number(document.getElementById("extra-planned-input").value);
  const actual = Number(document.getElementById("extra-actual-input").value) || 0;
  if (!description || isNaN(planned) || planned < 0) { showToast("내용을 확인해주세요"); return; }

  await DB.put("entries", {
    id: uid(), type: "extra", date, goalId: active.id, amount: planned - actual,
    description, planned, actual,
    createdAt: Date.now(), updatedAt: Date.now(), deleted: false, dirty: true,
  });
  await reloadData();
  showToast("저장했어요");
  syncSoon();
  await afterEntrySaved();
});

async function afterEntrySaved() {
  const active = activeGoal();
  if (active && !active.celebratedAt && active.target > 0 && goalSaved(active.id) >= active.target) {
    const rec = await DB.get("goals", active.id);
    rec.celebratedAt = Date.now();
    await saveLocal("goals", rec);
    await reloadData();
    syncSoon();
    openCelebrate(active.id);
    return;
  }
  goHome();
}

/* =========================================================
   12. 축하
========================================================= */
function openCelebrate(goalId) {
  celebratingGoalId = goalId;
  const goal = GOALS.find((g) => g.id === goalId);
  if (!goal) { goHome(); return; }
  document.getElementById("celebrate-text").textContent =
    `"${goal.name}" 목표인 ${won(goal.target)}을 다 모았어요! 정말 대단해요.`;

  const list = document.getElementById("celebrate-waiting-list");
  const empty = document.getElementById("celebrate-no-waiting");
  const waiting = waitingGoals();
  list.innerHTML = "";
  empty.classList.toggle("hidden", waiting.length > 0);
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
    await saveLocal("goals", finished);
  }
  if (nextGoalId) {
    const next = await DB.get("goals", nextGoalId);
    next.status = "active";
    await saveLocal("goals", next);
  }
  await reloadData();
  syncSoon();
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
    await saveLocal("goals", finished);
  }
  await reloadData();
  syncSoon();
  openGoalForm(null, { forceActivate: true });
});
document.getElementById("btn-celebrate-later").addEventListener("click", () => goHome());

/* =========================================================
   13. 캘린더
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
  const empty = document.getElementById("day-detail-empty");
  const items = ENTRIES.filter((e) => e.date === dateStr).sort((a, b) => b.createdAt - a.createdAt);
  list.innerHTML = "";
  empty.classList.toggle("hidden", items.length > 0);
  items.forEach((en) => list.appendChild(buildHistoryItem(en)));
  showView("day-detail", opts);
}
document.getElementById("btn-day-add-food").addEventListener("click", () => openFoodEntry(currentDayDetailDate));
document.getElementById("btn-day-add-extra").addEventListener("click", () => openExtraEntry(currentDayDetailDate));

/* =========================================================
   14. 설정
========================================================= */
function renderSettings() {
  document.getElementById("settings-budget-input").value = SETTINGS.dailyBudget || "";
  document.getElementById("notify-toggle").checked = !!SETTINGS.notifyEnabled;
  document.getElementById("notify-time").value = SETTINGS.notifyTime || "21:00";
  document.getElementById("notify-time-row").classList.toggle("disabled", !SETTINGS.notifyEnabled);
  document.getElementById("notify-time").disabled = !SETTINGS.notifyEnabled;
  renderNotifyStatus();
  renderSyncState();
}

function renderNotifyStatus() {
  const el = document.getElementById("notify-status");
  if (!("Notification" in window)) {
    el.textContent = "이 브라우저는 알림을 지원하지 않아요.";
    return;
  }
  if (!SETTINGS.notifyEnabled) {
    el.textContent = "알림을 켜면 설정한 시간이 지났는데도 입력을 안 했을 때 알려드려요.";
    return;
  }
  if (Notification.permission === "granted") {
    el.textContent = `알림 켜짐 · ${SETTINGS.notifyTime} 이후에 앱을 열면 미입력 상태를 알려드려요. 앱을 닫아둔 상태에서도 울리는 정시 알림은 준비 중이에요.`;
  } else if (Notification.permission === "denied") {
    el.textContent = "브라우저에서 알림이 차단돼 있어요. 사이트 설정에서 알림을 허용해주세요.";
  } else {
    el.textContent = "알림 권한이 아직 허용되지 않았어요.";
  }
}

function renderSyncState() {
  const title = document.getElementById("sync-state-title");
  const sub = document.getElementById("sync-state-sub");
  const chip = document.getElementById("sync-state-chip");
  const syncBtn = document.getElementById("btn-cloud-sync");
  if (!title) return;
  chip.className = "status-chip";

  if (!cloudEnabled()) {
    title.textContent = "이 기기에만 저장";
    sub.textContent = "클라우드 설정이 없어 기록이 이 기기 안에만 저장돼요.";
    chip.textContent = "로컬";
    syncBtn.style.display = "none";
    return;
  }
  syncBtn.style.display = "";
  if (cloudStatus === "ok" || SESSION.lastSyncAt) {
    title.textContent = "자동 백업 중";
    sub.textContent = SESSION.lastSyncAt
      ? "마지막 백업: " + new Date(SESSION.lastSyncAt).toLocaleString("ko-KR")
      : "곧 백업됩니다";
    chip.textContent = "연결됨";
    chip.classList.add("chip-ok");
  } else if (cloudStatus === "error") {
    title.textContent = "백업 실패";
    sub.textContent = cloudStatusDetail || "잠시 후 다시 시도해요";
    chip.textContent = "오류";
  } else {
    title.textContent = "연결 중…";
    sub.textContent = "기록은 기기에 먼저 저장되니 걱정하지 않아도 돼요.";
    chip.textContent = "대기";
  }
}

document.getElementById("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const val = Number(document.getElementById("settings-budget-input").value);
  if (!val || val <= 0) { showToast("하루 평균 식비는 반드시 입력해야 해요"); return; }
  await writeSettings({ dailyBudget: val });
  showToast("저장했어요");
  renderSettings();
});

document.getElementById("notify-toggle").addEventListener("change", async (e) => {
  const on = e.target.checked;
  if (on && "Notification" in window && Notification.permission === "default") {
    try { await Notification.requestPermission(); } catch { /* 무시 */ }
  }
  /* 권한이 거부돼 있어도 사용자의 선택 자체는 저장한다.
     스위치를 마음대로 되돌리지 않고, 상태 문구로 무엇이 막혀 있는지 알려준다. */
  await writeSettings({ notifyEnabled: on });
  renderSettings();
  if (on && "Notification" in window && Notification.permission !== "granted") {
    showToast("알림을 실제로 받으려면 브라우저에서 알림을 허용해주세요");
  }
});

document.getElementById("notify-time").addEventListener("change", async (e) => {
  await writeSettings({ notifyTime: e.target.value || "21:00" });
  renderSettings();
});

document.getElementById("btn-cloud-sync").addEventListener("click", async () => {
  await syncNow({ silent: false });
  renderSettings();
});

/* 설정한 시간이 지났는데 오늘 입력이 없으면 알려준다 */
function maybeRemind() {
  if (!SETTINGS.notifyEnabled) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const [h, m] = (SETTINGS.notifyTime || "21:00").split(":").map(Number);
  const now = new Date();
  if (now.getHours() < h || (now.getHours() === h && now.getMinutes() < m)) return;
  if (ENTRIES.some((e) => e.date === todayStr())) return;
  try {
    new Notification("티끌모아", {
      body: "오늘 쓴 식비를 아직 입력하지 않았어요. 지금 기록해볼까요?",
      icon: "icons/icon-192.png",
      tag: "tikkeul-daily-" + todayStr(),
    });
  } catch { /* 무시 */ }
}

/* =========================================================
   15. 전역 연결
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

window.addEventListener("online", () => syncSoon());

/* =========================================================
   16. 시작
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

  /* 클라우드는 조용히 뒤에서 붙는다. 실패해도 앱은 그대로 동작한다. */
  if (cloudEnabled()) {
    syncNow({ silent: true }).then(() => {
      if (!needsBudget() && document.getElementById("view-home").classList.contains("active")) {
        renderHome();
      }
      if (document.getElementById("view-settings").classList.contains("active")) renderSettings();
      maybeRemind();
    });
  } else {
    cloudStatus = "off";
    maybeRemind();
  }
}

init();
