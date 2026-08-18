const { chromium, devices } = require("playwright");
const path = require("path");
const fs = require("fs");
const { start } = require("./dev-server");

const S = path.join(__dirname, "shots") + path.sep;
fs.mkdirSync(S, { recursive: true });

const PORT = Number(process.env.PORT) || 8123;
const EXTERNAL_BASE = process.env.BASE_URL;
const BASE = EXTERNAL_BASE || `http://localhost:${PORT}`;

const checks = [];
function check(label, actual, expected) {
  const ok = String(actual) === String(expected);
  checks.push({ label, actual, expected, ok });
  console.log(`${ok ? "  ok" : "FAIL"}  ${label}: ${actual}${ok ? "" : ` (기대: ${expected})`}`);
}

(async () => {
  let server = null;
  if (!EXTERNAL_BASE) {
    server = await start(PORT);
    console.log("dev server started on", BASE, "\n");
  }

  const launchOpts = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};
  const browser = await chromium.launch(launchOpts);
  const context = await browser.newContext({ ...devices["Pixel 5"] });
  const page = await context.newPage();

  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

  const shot = (n) => page.screenshot({ path: S + n });
  const wait = (ms = 350) => page.waitForTimeout(ms);

  await page.goto(BASE + "/index.html");
  await wait(700);

  /* ---------- 1. 예산 입력이 먼저 강제되는가 ---------- */
  await shot("01-budget-onboarding.png");
  check("첫 실행 시 예산 설정 화면", await page.isVisible("#view-budget-setup"), true);
  check("첫 실행 시 홈 숨김", await page.isVisible("#view-home"), false);
  check("온보딩 중 하단 탭 숨김", await page.isVisible(".bottom-nav"), false);
  check("앱 제목", await page.textContent("#topbar-title"), "시작하기");

  await page.fill("#budget-setup-input", "20000");
  await page.click("#budget-setup-form button[type=submit]");
  await wait(500);
  check("예산 저장 후 홈 진입", await page.isVisible("#view-home"), true);
  check("예산 경고 배너 숨김", await page.isVisible("#home-budget-warning"), false);
  await shot("02-home-empty.png");

  /* ---------- 2. 목표 등록 ---------- */
  await page.click("#btn-first-goal");
  await page.fill("#goal-name-input", "새 컴퓨터");
  await page.fill("#goal-price-input", "1500000");
  await page.click("#goal-form button[type=submit]");
  await wait();
  check("활성 목표 이름", await page.textContent("#hero-name"), "새 컴퓨터");
  await shot("03-home-active.png");

  await page.click("#btn-add-goal");
  await page.fill("#goal-name-input", "새 신발");
  await page.fill("#goal-price-input", "120000");
  await page.uncheck("#goal-activate-check");
  await page.click("#goal-form button[type=submit]");
  await wait();
  check("대기 목표 섹션 표시", await page.isVisible("#waiting-section"), true);
  await shot("04-home-waiting.png");

  /* ---------- 3. 식비 입력 (홈 경로는 목표 선택 비활성) ---------- */
  await page.click("#fab-add");
  await page.click("#sheet-food");
  await wait(250);
  check("홈 경로 - 목표 선택 비활성화", await page.isDisabled("#food-goal-select"), true);
  check("홈 경로 - 선택된 목표", await page.$eval("#food-goal-select", (el) => el.options[el.selectedIndex].textContent), "새 컴퓨터");
  await page.fill("#food-spent-input", "15000");
  await shot("05-food-entry.png");
  await page.click("#food-form button[type=submit]");
  await wait();

  /* ---------- 4. 추가 절약 ---------- */
  await page.click("#fab-add");
  await page.click("#sheet-extra");
  await wait(250);
  check("홈 경로 - 추가 절약도 목표 선택 비활성화", await page.isDisabled("#extra-goal-select"), true);
  await page.fill("#extra-desc-input", "택시 대신 버스 탐");
  await page.fill("#extra-planned-input", "10000");
  await page.fill("#extra-actual-input", "1500");
  await page.click("#extra-form button[type=submit]");
  await wait();
  check("적립 합계 (5000+8500)", await page.textContent("#hero-amount"), "13,500원");
  check("오늘의 절약 항목 수", await page.locator(".today-strip-item").count(), 2);
  const todayListText = await page.textContent("#today-strip-list");
  check("오늘의 절약 목록 - 식비 표시", todayListText.includes("식비") && todayListText.includes("15,000"), true);
  check("오늘의 절약 목록 - 추가 절약 표시", todayListText.includes("택시 대신 버스 탐"), true);
  await shot("06-home-after-entries.png");

  /* ---------- 5. 캘린더 ---------- */
  await page.click('.nav-btn[data-nav="calendar"]');
  await wait();
  check("이번 달 합계", await page.textContent("#month-summary"), "이번 달 합계: +13,500원");
  check("전체 합계", await page.textContent("#total-summary"), "전체 합계: +13,500원");
  await shot("07-calendar.png");

  /* ---------- 6. 목표 전환 시 금액 보존 ---------- */
  await page.click('.nav-btn[data-nav="home"]');
  await wait();
  await page.click("#waiting-list .goal-card-action");
  await wait(300);
  await page.click("#confirm-ok");
  await wait(400);
  check("전환 후 활성 목표", await page.textContent("#hero-name"), "새 신발");
  await page.click("#waiting-list .goal-card");
  await wait();
  check("이전 목표 금액 보존", await page.textContent("#detail-saved"), "13,500원");
  check("이전 목표 상태", await page.textContent("#detail-status"), "대기 중");
  await shot("08-old-goal-preserved.png");

  /* ---------- 7. 달성 축하 ---------- */
  await page.click('.nav-btn[data-nav="home"]');
  await page.click("#btn-add-goal");
  await page.fill("#goal-name-input", "커피 텀블러");
  await page.fill("#goal-price-input", "15000");
  await page.check("#goal-activate-check");
  await page.click("#goal-form button[type=submit]");
  await wait(300);
  await page.click("#confirm-ok");
  await wait(400);

  await page.click("#fab-add");
  await page.click("#sheet-food");
  await wait(250);
  await page.fill("#food-date-input", "2026-08-10");
  await page.fill("#food-spent-input", "0");
  await page.click("#food-form button[type=submit]");
  await wait(600);
  check("축하 화면 표시", await page.isVisible("#view-celebrate"), true);
  await shot("09-celebrate.png");

  await page.click("#celebrate-waiting-list .goal-card");
  await wait(500);
  check("축하 후 새 활성 목표", await page.textContent("#hero-name"), "새 컴퓨터");
  check("완료 목표 섹션 표시", await page.isVisible("#completed-section"), true);
  await shot("10-home-after-celebrate.png");

  /* ---------- 7.5 기록 경유 입력에서 목표 선택 & 수정 버튼으로 목표 변경 ---------- */
  await page.click('.nav-btn[data-nav="calendar"]');
  await wait();
  await page.click(".cal-day.today");
  await wait(300);
  check("날짜별 기록 초기 항목 수", await page.locator("#day-detail-list .history-item").count(), 2);

  await page.click("#btn-day-add-extra");
  await wait(250);
  check("기록 경유 입력 - 목표 선택 활성화", await page.isDisabled("#extra-goal-select"), false);
  check("기록 경유 입력 - 선택지 수", await page.locator("#extra-goal-select option").count(), 2);
  await page.selectOption("#extra-goal-select", { label: "새 신발 (대기 중)" });
  await page.fill("#extra-desc-input", "책 안 삼");
  await page.fill("#extra-planned-input", "5000");
  await page.fill("#extra-actual-input", "0");
  await page.click("#extra-form button[type=submit]");
  await wait(400);

  await page.click('.nav-btn[data-nav="home"]');
  await wait();
  await page.click("#waiting-list .goal-card");
  await wait();
  check("기록 경유 입력 - 대기 목표에 적립됨", await page.textContent("#detail-saved"), "5,000원");
  await shot("10b-record-entry-goal-select.png");

  await page.click('.nav-btn[data-nav="calendar"]');
  await wait();
  await page.click(".cal-day.today");
  await wait(300);
  check("날짜별 기록 - 새 항목 반영", await page.locator("#day-detail-list .history-item").count(), 3);

  const bookItem = page.locator("#day-detail-list .history-item", { hasText: "책 안 삼" });
  check("새 항목 초기 목표 표기", (await bookItem.locator(".history-item-date").textContent()).includes("새 신발"), true);
  await bookItem.locator(".history-item-edit").click();
  await wait(250);
  check("목표 변경 시트 표시", await page.isVisible("#goal-picker-overlay"), true);
  await page.click('#goal-picker-list button:has-text("새 컴퓨터")');
  await wait(400);
  check("기록 수정으로 목표 변경됨", (await bookItem.locator(".history-item-date").textContent()).includes("새 컴퓨터"), true);
  await shot("10c-day-detail-goal-edit.png");

  /* ---------- 7.6 완료 목표의 기록을 지우면 자동으로 대기 상태로 돌아온다 ---------- */
  await page.click('.nav-btn[data-nav="home"]');
  await wait();
  check("완료 목표 목록에 커피 텀블러 있음", (await page.textContent("#completed-list")).includes("커피 텀블러"), true);
  await page.click("#completed-list .goal-card");
  await wait();
  check("완료 목표 상세 상태 표시", await page.textContent("#detail-status"), "완료");
  await page.click("#detail-history .history-item-delete");
  await wait(300);
  await page.click("#confirm-ok");
  await wait(400);
  check("기록 삭제 후 목표 상태 자동 복귀", await page.textContent("#detail-status"), "대기 중");
  await page.click('.nav-btn[data-nav="home"]');
  await wait();
  check("완료 목표 없어지면 완료 섹션 숨김", await page.isVisible("#completed-section"), false);
  check("대기 목표 목록에 다시 들어감", (await page.textContent("#waiting-list")).includes("커피 텀블러"), true);
  await shot("10d-completed-goal-demoted.png");

  /* ---------- 8. 설정 화면 ---------- */
  await page.click('.nav-btn[data-nav="settings"]');
  await wait();
  check("파일 백업 제거됨", await page.$("#btn-export"), null);
  check("가져오기 제거됨", await page.$("#import-file-input"), null);
  check("Supabase URL 입력칸 제거됨", await page.$("#cloud-url-input"), null);
  check("동기화 UI 제거됨", await page.$("#btn-cloud-sync"), null);
  check("저장 상태 섹션 제거됨", await page.$("#sync-state-title"), null);
  check("알림 UI 제거됨", await page.$("#notify-toggle"), null);
  check("기기 저장 안내", (await page.textContent(".app-info")).includes("이 기기 안에만"), true);
  check("개발자 표기", (await page.textContent(".info-list")).includes("윤대현"), true);
  check("문의 전화", await page.getAttribute(".info-link", "href"), "tel:01095643580");
  await shot("11-settings.png");

  /* ---------- 8.5 테마 팔레트 선택 ---------- */
  check("기본 테마는 속성 없음", await page.getAttribute("html", "data-theme"), null);
  await page.click('.theme-swatch[aria-label="라벤더"]');
  await wait(300);
  check("테마 속성 반영", await page.getAttribute("html", "data-theme"), "lavender");
  check("선택된 스와치 표시", await page.$eval('.theme-swatch[aria-label="라벤더"]', (el) => el.classList.contains("active")), true);
  await shot("11b-theme-lavender.png");
  await page.reload();
  await wait(700);
  await page.click('.nav-btn[data-nav="settings"]');
  await wait(400);
  check("새로고침 후 테마 유지", await page.getAttribute("html", "data-theme"), "lavender");

  /* ---------- 9. 예산 게이트 재확인 ---------- */
  await page.evaluate(async () => {
    // 예산을 지운 뒤 절약 입력을 시도하면 예산 화면으로 유도되어야 한다
    const req = indexedDB.open("tikkeul-moa-db");
    await new Promise((res) => { req.onsuccess = res; });
    const db = req.result;
    const tx = db.transaction("settings", "readwrite");
    const store = tx.objectStore("settings");
    const cur = await new Promise((res) => { const r = store.get("main"); r.onsuccess = () => res(r.result); });
    cur.dailyBudget = 0;
    store.put(cur);
    await new Promise((res) => { tx.oncomplete = res; });
  });
  await page.reload();
  await wait(700);
  check("예산 없으면 다시 온보딩", await page.isVisible("#view-budget-setup"), true);
  await shot("13-budget-gate-again.png");

  await page.fill("#budget-setup-input", "20000");
  await page.click("#budget-setup-form button[type=submit]");
  await wait(500);

  /* ---------- 10. 새로고침 후 데이터 유지 ---------- */
  await page.reload();
  await wait(700);
  check("새로고침 후 활성 목표 유지", await page.textContent("#hero-name"), "새 컴퓨터");
  await shot("14-after-reload.png");

  await browser.close();
  if (server) server.close();

  const failed = checks.filter((c) => !c.ok);
  console.log("\nCONSOLE_ERRORS:", JSON.stringify(errors));
  if (errors.length > 0 || failed.length > 0) {
    console.error(`\n❌ 실패 ${failed.length}건, 콘솔 에러 ${errors.length}건`);
    process.exit(1);
  }
  console.log(`\n✅ 검증 ${checks.length}건 전부 통과. 스크린샷: ${S}`);
})().catch((err) => {
  console.error("테스트 실패:", err);
  process.exit(1);
});
