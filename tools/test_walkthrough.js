const { chromium, devices } = require("playwright");

const path = require("path");
const fs = require("fs");
const { start } = require("./dev-server");

const S = path.join(__dirname, "shots") + path.sep;
fs.mkdirSync(S, { recursive: true });

const PORT = Number(process.env.PORT) || 8123;
const EXTERNAL_BASE = process.env.BASE_URL;
const BASE = EXTERNAL_BASE || `http://localhost:${PORT}`;

(async () => {
  // BASE_URL 이 주어지지 않으면 개발 서버를 직접 띄운다
  let server = null;
  if (!EXTERNAL_BASE) {
    server = await start(PORT);
    console.log("dev server started on", BASE);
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
  await wait(600);
  await shot("01-empty.png");

  // --- goal 1, activated immediately ---
  await page.click("#btn-first-goal");
  await page.fill("#goal-name-input", "새 컴퓨터");
  await page.fill("#goal-price-input", "1500000");
  await shot("02-goal-form.png");
  await page.click("#goal-form button[type=submit]");
  await wait();
  await shot("03-home-active.png");

  // --- goal 2, NOT activated ---
  await page.click("#btn-add-goal");
  await page.fill("#goal-name-input", "새 신발");
  await page.fill("#goal-price-input", "120000");
  await page.uncheck("#goal-activate-check");
  await page.click("#goal-form button[type=submit]");
  await wait();
  await shot("04-home-waiting.png");

  // --- budget ---
  await page.click('.nav-btn[data-nav="settings"]');
  await page.fill("#settings-budget-input", "20000");
  await page.click("#settings-form button[type=submit]");
  await wait();
  await shot("05-settings.png");

  // --- SQL modal ---
  await page.click("#btn-show-sql");
  await wait(200);
  await shot("06-sql-modal.png");
  await page.click("#sql-close");

  // --- food entry (no goal selector expected) ---
  await page.click('.nav-btn[data-nav="home"]');
  await page.click("#fab-add");
  await page.click("#sheet-food");
  await wait(200);
  await page.fill("#food-spent-input", "15000");
  await shot("07-food-entry.png");
  const hasGoalSelect = await page.$("#food-goal-select");
  console.log("food goal selector present (should be null):", hasGoalSelect);
  await page.click("#food-form button[type=submit]");
  await wait();
  await shot("08-home-after-food.png");

  // --- extra entry ---
  await page.click("#fab-add");
  await page.click("#sheet-extra");
  await wait(200);
  await page.fill("#extra-desc-input", "택시 대신 버스 탐");
  await page.fill("#extra-planned-input", "10000");
  await page.fill("#extra-actual-input", "1500");
  await shot("09-extra-entry.png");
  await page.click("#extra-form button[type=submit]");
  await wait();
  await shot("10-home-after-extra.png");

  const heroAmount = await page.textContent("#hero-amount");
  console.log("hero amount after 5000+8500:", heroAmount);

  // --- calendar ---
  await page.click('.nav-btn[data-nav="calendar"]');
  await wait();
  await shot("11-calendar.png");
  const monthSummary = await page.textContent("#month-summary");
  console.log("month summary:", monthSummary);

  const todayCell = await page.$(".cal-day.today");
  if (todayCell) {
    await todayCell.click();
    await wait();
    await shot("12-day-detail.png");
  }

  // --- switch active goal ---
  await page.click('.nav-btn[data-nav="home"]');
  await wait();
  await page.click("#waiting-list .goal-card-action");
  await wait(250);
  await shot("13-switch-confirm.png");
  await page.click("#confirm-ok");
  await wait();
  await shot("14-home-switched.png");
  const heroAfterSwitch = await page.textContent("#hero-name");
  console.log("active goal after switch (expect 새 신발):", heroAfterSwitch);

  // old goal must keep its money
  await page.click("#waiting-list .goal-card");
  await wait();
  await shot("15-old-goal-detail.png");
  const oldSaved = await page.textContent("#detail-saved");
  const oldStatus = await page.textContent("#detail-status");
  console.log("old goal saved (expect 13,500원):", oldSaved, "| status:", oldStatus);

  // --- celebration flow: small goal ---
  await page.click('.nav-btn[data-nav="home"]');
  await page.click("#btn-add-goal");
  await page.fill("#goal-name-input", "커피 텀블러");
  await page.fill("#goal-price-input", "15000");
  await page.check("#goal-activate-check");
  await page.click("#goal-form button[type=submit]");
  await wait(250);
  await page.click("#confirm-ok"); // confirm switching away from 새 신발
  await wait();

  // add a food entry on another date to exceed 15000
  await page.click("#fab-add");
  await page.click("#sheet-food");
  await wait(200);
  await page.fill("#food-date-input", "2026-08-10");
  await page.fill("#food-spent-input", "0");
  await page.click("#food-form button[type=submit]");
  await wait(500);
  await shot("16-celebrate.png");
  const celebrateVisible = await page.isVisible("#view-celebrate");
  console.log("celebrate screen shown:", celebrateVisible);
  const celebrateText = await page.textContent("#celebrate-text");
  console.log("celebrate text:", celebrateText);

  // pick next goal from the waiting list
  await page.click("#celebrate-waiting-list .goal-card");
  await wait(400);
  await shot("17-home-after-celebrate.png");
  const heroAfterCelebrate = await page.textContent("#hero-name");
  console.log("active goal after celebrate:", heroAfterCelebrate);
  const completedVisible = await page.isVisible("#completed-section");
  console.log("completed section visible:", completedVisible);

  // --- reload persistence check ---
  await page.reload();
  await wait(700);
  await shot("18-after-reload.png");
  const heroAfterReload = await page.textContent("#hero-name");
  console.log("active goal after reload:", heroAfterReload);

  await browser.close();
  if (server) server.close();

  console.log("CONSOLE_ERRORS:", JSON.stringify(errors));
  if (errors.length > 0) {
    console.error("\n\u274c \ucf58\uc194 \uc5d0\ub7ec\uac00 \uac10\uc9c0\ub410\uc2b5\ub2c8\ub2e4.");
    process.exit(1);
  }
  console.log("\n\u2705 \uc804\uccb4 \ud50c\ub85c\uc6b0 \ud1b5\uacfc. \uc2a4\ud06c\ub9b0\uc0f7:", S);
})().catch((err) => {
  console.error("\ud14c\uc2a4\ud2b8 \uc2e4\ud328:", err);
  process.exit(1);
});
