"use strict";

/* =========================================================
   1. IndexedDB
========================================================= */
const DB_NAME = "yongdon-moa-db";
const DB_VERSION = 2;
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
  async del(name, id) { return reqToPromise((await store(name, "readwrite")).delete(id)); },
};

/* =========================================================
   2. State
========================================================= */
let GOALS = [];        // not-deleted goals
let ENTRIES = [];      // not-deleted entries
let SETTINGS = { key: "main", dailyBudget: 0, updatedAt: 0, dirty: false };
let CLOUD = {
  key: "cloud", url: "", anonKey: "",
  accessToken: "", refreshToken: "", userId: "", email: "", lastSyncAt: 0,
};

let currentGoalId = null;
let editingGoalId = null;
let currentDayDetailDate = null;
let celebratingGoalId = null;
let calYear, calMonth;
let navHistory = ["home"];

/* =========================================================
   3. Helpers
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
function placeholderPhoto() {
  return "data:image/svg+xml;utf8," + encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><rect width='100%' height='100%' fill='#f4e7dc'/><text x='50%' y='58%' font-size='56' text-anchor='middle'>🎯</text></svg>`
  );
}

/* local write helpers (mark dirty for sync) */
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
  const [goals, entries, settingsRow, cloudRow] = await Promise.all([
    DB.getAll("goals"), DB.getAll("entries"), DB.get("settings", "main"), DB.get("meta", "cloud"),
  ]);
  GOALS = goals.filter((g) => !g.deleted).sort((a, b) => a.createdAt - b.createdAt);
  ENTRIES = entries.filter((e) => !e.deleted);
  if (settingsRow) SETTINGS = settingsRow;
  if (cloudRow) CLOUD = Object.assign(CLOUD, cloudRow);
  await migrateGoalStatus();
}

/* v1 -> v2: goals had no status. Make the first one active. */
async function migrateGoalStatus() {
  const missing = GOALS.filter((g) => !g.status);
  if (missing.length === 0) return;
  const hasActive = GOALS.some((g) => g.status === "active");
  for (let i = 0; i < missing.length; i++) {
    missing[i].status = (!hasActive && i === 0) ? "active" : "waiting";
    await saveLocal("goals", missing[i]);
  }
}

/* =========================================================
   4. Toast / confirm
========================================================= */
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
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
   5. Cloud sync (Supabase REST, no SDK)
========================================================= */
const SQL_SCRIPT = `-- 용돈모아 테이블 생성 스크립트
create table if not exists public.goals (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  target bigint not null default 0,
  photo text,
  status text not null default 'waiting',
  celebrated_at bigint,
  completed_at bigint,
  created_at bigint not null default 0,
  updated_at bigint not null default 0,
  deleted boolean not null default false
);

create table if not exists public.entries (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id text,
  type text not null,
  date text not null,
  amount bigint not null default 0,
  spent bigint, budget bigint,
  description text, planned bigint, actual bigint,
  created_at bigint not null default 0,
  updated_at bigint not null default 0,
  deleted boolean not null default false
);

create table if not exists public.settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  daily_budget bigint not null default 0,
  updated_at bigint not null default 0
);

alter table public.goals enable row level security;
alter table public.entries enable row level security;
alter table public.settings enable row level security;

drop policy if exists "own goals" on public.goals;
drop policy if exists "own entries" on public.entries;
drop policy if exists "own settings" on public.settings;

create policy "own goals" on public.goals for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own entries" on public.entries for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own settings" on public.settings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists goals_user_updated on public.goals(user_id, updated_at);
create index if not exists entries_user_updated on public.entries(user_id, updated_at);`;

function cloudConfigured() { return !!(CLOUD.url && CLOUD.anonKey); }
function cloudLinked() { return cloudConfigured() && !!CLOUD.accessToken && !!CLOUD.userId; }

async function persistCloud() { await DB.put("meta", CLOUD); }

async function cloudFetch(path, options = {}, allowRetry = true) {
  const base = CLOUD.url.replace(/\/+$/, "");
  const headers = Object.assign(
    { apikey: CLOUD.anonKey, "Content-Type": "application/json" },
    options.headers || {}
  );
  if (CLOUD.accessToken) headers.Authorization = "Bearer " + CLOUD.accessToken;
  const res = await fetch(base + path, Object.assign({}, options, { headers }));
  if (res.status === 401 && allowRetry && CLOUD.refreshToken) {
    const ok = await refreshSession();
    if (ok) return cloudFetch(path, options, false);
  }
  return res;
}

async function refreshSession() {
  try {
    const base = CLOUD.url.replace(/\/+$/, "");
    const res = await fetch(base + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: { apikey: CLOUD.anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: CLOUD.refreshToken }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    applySession(data);
    await persistCloud();
    return true;
  } catch (e) { return false; }
}

function applySession(data) {
  CLOUD.accessToken = data.access_token || "";
  CLOUD.refreshToken = data.refresh_token || "";
  if (data.user) {
    CLOUD.userId = data.user.id || "";
    CLOUD.email = data.user.email || "";
  }
}

async function cloudSignUp(email, password) {
  const base = CLOUD.url.replace(/\/+$/, "");
  const res = await fetch(base + "/auth/v1/signup", {
    method: "POST",
    headers: { apikey: CLOUD.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.msg || data.error_description || data.message || "회원가입에 실패했어요");
  if (!data.access_token) {
    throw new Error("계정은 만들어졌지만 이메일 인증이 필요해요. Supabase에서 Confirm email을 끄거나 메일함을 확인해주세요.");
  }
  applySession(data);
  await persistCloud();
}

async function cloudSignIn(email, password) {
  const base = CLOUD.url.replace(/\/+$/, "");
  const res = await fetch(base + "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { apikey: CLOUD.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.msg || data.error_description || data.message || "로그인에 실패했어요");
  applySession(data);
  await persistCloud();
}

async function cloudSignOut() {
  CLOUD.accessToken = "";
  CLOUD.refreshToken = "";
  CLOUD.userId = "";
  CLOUD.email = "";
  CLOUD.lastSyncAt = 0;
  await persistCloud();
}

/* ---- record mapping ---- */
function goalToRemote(g) {
  return {
    id: g.id, user_id: CLOUD.userId, name: g.name, target: g.target,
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
    id: e.id, user_id: CLOUD.userId, goal_id: e.goalId || null, type: e.type,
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

async function syncNow({ silent = false } = {}) {
  if (!cloudLinked() || syncing) return false;
  if (!navigator.onLine) {
    if (!silent) showToast("오프라인이에요. 인터넷 연결 후 다시 시도해주세요");
    return false;
  }
  syncing = true;
  setSyncBadge("syncing", "동기화 중");
  const startedAt = Date.now();
  try {
    const since = Math.max(0, (CLOUD.lastSyncAt || 0) - 2000);

    /* ---- PULL ---- */
    const [goalsRes, entriesRes, settingsRes] = await Promise.all([
      cloudFetch(`/rest/v1/goals?select=*&updated_at=gt.${since}`),
      cloudFetch(`/rest/v1/entries?select=*&updated_at=gt.${since}`),
      cloudFetch(`/rest/v1/settings?select=*&user_id=eq.${CLOUD.userId}`),
    ]);
    if (!goalsRes.ok || !entriesRes.ok || !settingsRes.ok) {
      const bad = !goalsRes.ok ? goalsRes : !entriesRes.ok ? entriesRes : settingsRes;
      const msg = await bad.text().catch(() => "");
      throw new Error(`서버 응답 오류 (${bad.status}) ${msg.slice(0, 120)}`);
    }
    const remoteGoals = await goalsRes.json();
    const remoteEntries = await entriesRes.json();
    const remoteSettings = await settingsRes.json();

    for (const r of remoteGoals) {
      const incoming = goalFromRemote(r);
      const local = await DB.get("goals", incoming.id);
      if (!local || (incoming.updatedAt > (local.updatedAt || 0) && !local.dirty)) {
        await DB.put("goals", incoming);
      }
    }
    for (const r of remoteEntries) {
      const incoming = entryFromRemote(r);
      const local = await DB.get("entries", incoming.id);
      if (!local || (incoming.updatedAt > (local.updatedAt || 0) && !local.dirty)) {
        await DB.put("entries", incoming);
      }
    }
    if (remoteSettings.length > 0) {
      const r = remoteSettings[0];
      const remoteUpdated = Number(r.updated_at) || 0;
      const localSettings = (await DB.get("settings", "main")) || { key: "main", dailyBudget: 0, updatedAt: 0 };
      if (remoteUpdated > (localSettings.updatedAt || 0) && !localSettings.dirty) {
        await DB.put("settings", {
          key: "main", dailyBudget: Number(r.daily_budget) || 0,
          updatedAt: remoteUpdated, dirty: false,
        });
      }
    }

    /* ---- PUSH ---- */
    const allGoals = await DB.getAll("goals");
    const allEntries = await DB.getAll("entries");
    const dirtyGoals = allGoals.filter((g) => g.dirty);
    const dirtyEntries = allEntries.filter((e) => e.dirty);

    if (dirtyGoals.length) {
      const res = await cloudFetch("/rest/v1/goals", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(dirtyGoals.map(goalToRemote)),
      });
      if (!res.ok) throw new Error("목표 업로드 실패 (" + res.status + ") " + (await res.text().catch(() => "")).slice(0, 120));
      for (const g of dirtyGoals) { g.dirty = false; await DB.put("goals", g); }
    }
    if (dirtyEntries.length) {
      const res = await cloudFetch("/rest/v1/entries", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(dirtyEntries.map(entryToRemote)),
      });
      if (!res.ok) throw new Error("기록 업로드 실패 (" + res.status + ") " + (await res.text().catch(() => "")).slice(0, 120));
      for (const e of dirtyEntries) { e.dirty = false; await DB.put("entries", e); }
    }
    const localSettings = await DB.get("settings", "main");
    if (localSettings && localSettings.dirty) {
      const res = await cloudFetch("/rest/v1/settings", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{
          user_id: CLOUD.userId,
          daily_budget: localSettings.dailyBudget || 0,
          updated_at: localSettings.updatedAt || 0,
        }]),
      });
      if (!res.ok) throw new Error("설정 업로드 실패 (" + res.status + ")");
      localSettings.dirty = false;
      await DB.put("settings", localSettings);
    }

    CLOUD.lastSyncAt = startedAt;
    await persistCloud();
    await reloadData();
    setSyncBadge("idle", "동기화됨");
    setTimeout(() => setSyncBadge(null), 2500);
    if (!silent) showToast("동기화 완료");
    return true;
  } catch (err) {
    setSyncBadge("error", "동기화 실패");
    setTimeout(() => setSyncBadge(null), 4000);
    if (!silent) showToast(err.message || "동기화에 실패했어요");
    return false;
  } finally {
    syncing = false;
  }
}

function syncSoon() {
  if (!cloudLinked()) return;
  clearTimeout(syncSoon._t);
  syncSoon._t = setTimeout(() => syncNow({ silent: true }), 1200);
}

/* =========================================================
   6. View routing
========================================================= */
const VIEW_TITLES = {
  home: "용돈모아", "goal-form": "목표 등록", "goal-detail": "목표 상세",
  "food-entry": "식비 입력", "extra-entry": "추가 절약 입력",
  celebrate: "목표 달성", calendar: "기록", "day-detail": "날짜별 기록", settings: "설정",
};

function showView(name, opts = {}) {
  document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
  document.getElementById("view-" + name).classList.add("active");
  document.getElementById("topbar-title").textContent = VIEW_TITLES[name] || "용돈모아";

  const isRoot = name === "home" || name === "calendar" || name === "settings";
  document.getElementById("btn-back").classList.toggle("hidden", isRoot);
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.nav === name));
  document.getElementById("fab-add").style.display = name === "home" ? "flex" : "none";

  if (!opts.skipHistory) {
    if (isRoot) navHistory = [name];
    else navHistory.push(name);
  }
  window.scrollTo(0, 0);
}

async function renderAndShow(name, opts = {}) {
  if (name === "home") renderHome();
  else if (name === "calendar") renderCalendar();
  else if (name === "settings") renderSettings();
  showView(name, opts);
}

function goBack() {
  if (navHistory.length > 1) {
    navHistory.pop();
    renderAndShow(navHistory[navHistory.length - 1], { skipHistory: true });
  } else {
    renderAndShow("home", { skipHistory: true });
  }
}

async function goHome() {
  navHistory = ["home"];
  renderHome();
  showView("home", { skipHistory: true });
}

/* =========================================================
   7. Home
========================================================= */
function renderHome() {
  const active = activeGoal();
  const noActive = document.getElementById("home-no-active");
  const activeWrap = document.getElementById("home-active-wrap");

  if (!active) {
    noActive.classList.remove("hidden");
    activeWrap.classList.add("hidden");
  } else {
    noActive.classList.add("hidden");
    activeWrap.classList.remove("hidden");

    const saved = goalSaved(active.id);
    const pct = active.target > 0 ? Math.max(0, Math.min(100, (saved / active.target) * 100)) : 0;
    document.getElementById("hero-photo").src = active.photo || placeholderPhoto();
    document.getElementById("hero-name").textContent = active.name;
    document.getElementById("hero-amount").textContent = won(saved);
    document.getElementById("hero-bar-fill").style.width = pct + "%";
    const remaining = active.target - saved;
    document.getElementById("hero-meta").textContent =
      remaining > 0
        ? `목표 ${won(active.target)} · ${won(remaining)} 남았어요 (${pct.toFixed(0)}%)`
        : `목표 ${won(active.target)} · 달성! 🎉`;

    const today = todayStr();
    const todayEntries = ENTRIES.filter((e) => e.date === today);
    const todayTotal = todayEntries.reduce((s, e) => s + e.amount, 0);
    const amtEl = document.getElementById("today-strip-amount");
    if (todayEntries.length === 0) {
      amtEl.textContent = "아직 입력 전";
      amtEl.className = "today-strip-amount";
    } else {
      amtEl.textContent = signedWon(todayTotal);
      amtEl.className = "today-strip-amount " + (todayTotal >= 0 ? "pos" : "neg");
    }
  }

  const waiting = waitingGoals();
  const waitingSection = document.getElementById("waiting-section");
  const waitingList = document.getElementById("waiting-list");
  waitingList.innerHTML = "";
  if (waiting.length === 0) waitingSection.classList.add("hidden");
  else {
    waitingSection.classList.remove("hidden");
    waiting.forEach((g) => waitingList.appendChild(buildGoalCard(g, { showActivate: true })));
  }

  const done = completedGoals();
  const doneSection = document.getElementById("completed-section");
  const doneList = document.getElementById("completed-list");
  doneList.innerHTML = "";
  if (done.length === 0) doneSection.classList.add("hidden");
  else {
    doneSection.classList.remove("hidden");
    done.forEach((g) => doneList.appendChild(buildGoalCard(g, { done: true })));
  }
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
    </div>
  `;
  card.addEventListener("click", opts.onClick ? opts.onClick : () => openGoalDetail(goal.id));

  if (opts.showActivate) {
    const btn = document.createElement("button");
    btn.className = "goal-card-action";
    btn.textContent = "이거 모으기";
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await activateGoal(goal.id);
    });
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
   8. Goal form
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
  const activateCheck = document.getElementById("goal-activate-check");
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
    activateCheck.checked = opts.forceActivate || !activeGoal();
    deleteBtn.style.display = "none";
    VIEW_TITLES["goal-form"] = "목표 등록";
  }
  form.dataset.activateAfter = opts.activateAfter ? "1" : "";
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
  } catch {
    showToast("사진을 불러오지 못했어요");
  }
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
    id: uid(), name, target, photo,
    status: "waiting", createdAt: Date.now(), updatedAt: Date.now(),
    deleted: false, dirty: true,
  };
  await DB.put("goals", goal);
  await reloadData();
  showToast("목표를 등록했어요");

  if (wantActivate) {
    await activateGoal(goal.id);
  } else {
    syncSoon();
    goHome();
  }
});

document.getElementById("btn-goal-delete").addEventListener("click", async () => {
  if (!editingGoalId) return;
  const ok = await confirmDialog("이 목표를 삭제할까요? 이 목표로 모은 저축 내역도 함께 사라져요.", "삭제");
  if (!ok) return;
  for (const en of ENTRIES.filter((e) => e.goalId === editingGoalId)) {
    await softDelete("entries", en.id);
  }
  await softDelete("goals", editingGoalId);
  await reloadData();
  showToast("목표를 삭제했어요");
  syncSoon();
  goHome();
});

/* =========================================================
   9. Goal detail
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
  if (items.length === 0) empty.classList.remove("hidden");
  else {
    empty.classList.add("hidden");
    items.forEach((en) => list.appendChild(buildHistoryItem(en)));
  }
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
  `;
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
   10. Entry forms
========================================================= */
function requireActiveGoal() {
  const active = activeGoal();
  if (!active) {
    showToast("먼저 모을 목표를 하나 정해주세요");
    goHome();
    return null;
  }
  return active;
}

function openFoodEntry(dateStr) {
  const active = requireActiveGoal();
  if (!active) return;
  document.getElementById("food-target-banner").textContent = `🎯 ${active.name}에 저축돼요`;
  document.getElementById("food-target-banner").className = "target-banner";
  document.getElementById("food-date-input").value = dateStr || todayStr();
  document.getElementById("food-spent-input").value = "";
  updateFoodBudgetHint();
  updateFoodDiffPreview();
  updateFoodDupWarning();
  showView("food-entry");
}

function updateFoodBudgetHint() {
  const hint = document.getElementById("food-budget-hint");
  if (!SETTINGS.dailyBudget) {
    hint.innerHTML = `하루 평균 식비가 아직 없어요. <a href="#" id="link-to-settings" style="color:var(--primary);font-weight:700;">설정에서 등록하기</a>`;
    const link = document.getElementById("link-to-settings");
    if (link) link.addEventListener("click", (e) => { e.preventDefault(); renderAndShow("settings"); });
  } else {
    hint.textContent = `하루 평균 식비: ${won(SETTINGS.dailyBudget)}`;
  }
}

function updateFoodDupWarning() {
  const date = document.getElementById("food-date-input").value;
  const warn = document.getElementById("food-dup-warning");
  const existing = ENTRIES.find((e) => e.type === "food" && e.date === date);
  if (existing) {
    warn.textContent = `이 날짜에는 이미 식비 기록(${won(existing.spent ?? 0)})이 있어요. 저장하면 기존 기록을 덮어씁니다.`;
    warn.classList.remove("hidden");
  } else {
    warn.classList.add("hidden");
  }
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
  const active = requireActiveGoal();
  if (!active) return;
  if (!SETTINGS.dailyBudget) { showToast("먼저 설정에서 하루 평균 식비를 등록해주세요"); return; }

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

/* after saving: celebrate if the active goal just hit its target */
async function afterEntrySaved() {
  const active = activeGoal();
  if (active && !active.celebratedAt && goalSaved(active.id) >= active.target && active.target > 0) {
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
   11. Celebrate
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
  if (waiting.length === 0) empty.classList.remove("hidden");
  else {
    empty.classList.add("hidden");
    waiting.forEach((g) => {
      list.appendChild(buildGoalCard(g, { onClick: () => completeAndActivate(goalId, g.id) }));
    });
  }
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
  const finishedId = celebratingGoalId;
  const finished = await DB.get("goals", finishedId);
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
   12. Calendar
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
  if (items.length === 0) empty.classList.remove("hidden");
  else {
    empty.classList.add("hidden");
    items.forEach((en) => list.appendChild(buildHistoryItem(en)));
  }
  showView("day-detail", opts);
}
document.getElementById("btn-day-add-food").addEventListener("click", () => openFoodEntry(currentDayDetailDate));
document.getElementById("btn-day-add-extra").addEventListener("click", () => openExtraEntry(currentDayDetailDate));

/* =========================================================
   13. Settings
========================================================= */
function renderSettings() {
  document.getElementById("settings-budget-input").value = SETTINGS.dailyBudget || "";

  const stepConfig = document.getElementById("cloud-step-config");
  const stepLogin = document.getElementById("cloud-step-login");
  const stepLinked = document.getElementById("cloud-step-linked");
  stepConfig.classList.add("hidden");
  stepLogin.classList.add("hidden");
  stepLinked.classList.add("hidden");

  if (cloudLinked()) {
    stepLinked.classList.remove("hidden");
    document.getElementById("cloud-linked-email").textContent = CLOUD.email || "로그인됨";
    document.getElementById("cloud-last-sync").textContent = CLOUD.lastSyncAt
      ? "마지막 동기화: " + new Date(CLOUD.lastSyncAt).toLocaleString("ko-KR")
      : "아직 동기화 전";
  } else if (cloudConfigured()) {
    stepLogin.classList.remove("hidden");
  } else {
    stepConfig.classList.remove("hidden");
    document.getElementById("cloud-url-input").value = CLOUD.url || "";
    document.getElementById("cloud-key-input").value = CLOUD.anonKey || "";
  }
}

document.getElementById("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const val = Number(document.getElementById("settings-budget-input").value);
  if (isNaN(val) || val < 0) { showToast("금액을 확인해주세요"); return; }
  SETTINGS = { key: "main", dailyBudget: val, updatedAt: Date.now(), dirty: true };
  await DB.put("settings", SETTINGS);
  showToast("저장했어요");
  syncSoon();
});

document.getElementById("btn-cloud-save-config").addEventListener("click", async () => {
  const url = document.getElementById("cloud-url-input").value.trim();
  const key = document.getElementById("cloud-key-input").value.trim();
  if (!/^https:\/\/.+/.test(url)) { showToast("Project URL이 올바르지 않아요"); return; }
  if (key.length < 20) { showToast("anon key가 올바르지 않아요"); return; }
  CLOUD.url = url.replace(/\/+$/, "");
  CLOUD.anonKey = key;
  await persistCloud();
  showToast("연결 정보를 저장했어요");
  renderSettings();
});

document.getElementById("btn-cloud-reset-config").addEventListener("click", async () => {
  CLOUD.url = ""; CLOUD.anonKey = "";
  await persistCloud();
  renderSettings();
});

document.getElementById("btn-cloud-login").addEventListener("click", async () => {
  const email = document.getElementById("cloud-email-input").value.trim();
  const password = document.getElementById("cloud-password-input").value;
  if (!email || !password) { showToast("이메일과 비밀번호를 입력해주세요"); return; }
  try {
    showToast("로그인 중...");
    await cloudSignIn(email, password);
    renderSettings();
    showToast("로그인했어요");
    await syncNow({ silent: true });
    renderSettings();
  } catch (err) { showToast(err.message); }
});

document.getElementById("btn-cloud-signup").addEventListener("click", async () => {
  const email = document.getElementById("cloud-email-input").value.trim();
  const password = document.getElementById("cloud-password-input").value;
  if (!email || password.length < 6) { showToast("이메일과 6자 이상 비밀번호를 입력해주세요"); return; }
  try {
    showToast("가입 중...");
    await cloudSignUp(email, password);
    renderSettings();
    showToast("가입 완료! 동기화를 시작해요");
    /* first sync: everything local is pushed up */
    await markAllDirty();
    await syncNow({ silent: true });
    renderSettings();
  } catch (err) { showToast(err.message); }
});

document.getElementById("btn-cloud-sync").addEventListener("click", async () => {
  await syncNow();
  renderSettings();
});

document.getElementById("btn-cloud-logout").addEventListener("click", async () => {
  const ok = await confirmDialog("로그아웃할까요? 이 기기에 저장된 기록은 그대로 남아있어요.", "로그아웃");
  if (!ok) return;
  await cloudSignOut();
  renderSettings();
  showToast("로그아웃했어요");
});

async function markAllDirty() {
  for (const g of await DB.getAll("goals")) { g.dirty = true; await DB.put("goals", g); }
  for (const e of await DB.getAll("entries")) { e.dirty = true; await DB.put("entries", e); }
  const s = await DB.get("settings", "main");
  if (s) { s.dirty = true; await DB.put("settings", s); }
}

document.getElementById("btn-show-sql").addEventListener("click", () => {
  document.getElementById("sql-text").value = SQL_SCRIPT;
  document.getElementById("sql-overlay").classList.remove("hidden");
});
document.getElementById("sql-close").addEventListener("click", () => {
  document.getElementById("sql-overlay").classList.add("hidden");
});
document.getElementById("sql-copy").addEventListener("click", async () => {
  const ta = document.getElementById("sql-text");
  try {
    await navigator.clipboard.writeText(ta.value);
    showToast("복사했어요");
  } catch {
    ta.select();
    showToast("길게 눌러서 복사해주세요");
  }
});

document.getElementById("btn-export").addEventListener("click", async () => {
  const data = {
    goals: await DB.getAll("goals"),
    entries: await DB.getAll("entries"),
    settings: SETTINGS,
    exportedAt: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `yongdon-moa-backup-${todayStr()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  showToast("백업 파일을 내려받았어요");
});

document.getElementById("import-file-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const ok = await confirmDialog("기존 데이터에 새 데이터가 합쳐져요. 계속할까요?", "가져오기");
    if (ok) {
      for (const g of data.goals || []) { g.dirty = true; await DB.put("goals", g); }
      for (const en of data.entries || []) { en.dirty = true; await DB.put("entries", en); }
      if (data.settings) await DB.put("settings", Object.assign({}, data.settings, { key: "main", dirty: true }));
      await reloadData();
      showToast("데이터를 가져왔어요");
      syncSoon();
      goHome();
    }
  } catch {
    showToast("파일을 읽을 수 없어요");
  }
  e.target.value = "";
});

/* =========================================================
   14. Global wiring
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
document.getElementById("btn-today-input").addEventListener("click", () => openSheet());

function openSheet() {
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
   15. Init
========================================================= */
async function init() {
  await openDB();
  await reloadData();
  renderHome();
  showView("home", { skipHistory: true });

  if (cloudLinked()) syncNow({ silent: true }).then(() => renderHome());

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("service-worker.js").catch(() => {});
  }
}

init();
