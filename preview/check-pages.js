// Drives the real pages in the offline preview (made-up data) and checks the faults found in the code review
// stay fixed. Needs Playwright.
//   python preview/build.py && node preview/check-pages.js
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const page0 = "file://" + require("node:path").resolve(process.argv[2] || `${__dirname}/pd-preview.html`);

// A Wednesday in July: UK clocks are an hour ahead of UTC
const NOW = new Date("2026-07-15T10:00:00Z"), MON = "2026-07-13", SAT = "2026-07-18";
const checks = {
  async "Weekend hours show, and survive Save"(p) {
    await add(p, { entryDate: SAT, workType: "Admin", hours: 4, notes: "SAT" });
    await open(p, "timesheets", "#tsSaveBtn");
    assert.ok((await notes(p)).includes("SAT"));
    await p.click("#tsToggleSatBtn");                       // a day with hours can't be hidden
    assert.ok((await notes(p)).includes("SAT"));
    await save(p);
    assert.ok((await saved(p)).some(e => e.notes === "SAT"));
  },
  async "Adding a weekend day keeps what's typed"(p) {
    await open(p, "timesheets", "#tsSaveBtn");
    await p.locator("[data-field=notes]").first().fill("TYPED");
    await p.locator("[data-action=add-entry]").first().click();
    const blank = p.locator("[data-ts-entry-row]").filter({ has: p.locator("[data-field=hours]") });
    const rows = await blank.count();
    await p.click("#tsToggleSatBtn");
    await p.click("#tsToggleSunBtn");
    assert.ok((await notes(p)).includes("TYPED"));
    assert.equal(await blank.count(), rows);                // the row not filled in yet is still there
    assert.equal(await p.locator(`[data-day-block="${SAT}"]`).count(), 1);
    await p.click("#tsToggleSatBtn");
    assert.equal(await p.locator(`[data-day-block="${SAT}"]`).count(), 0);
  },
  async "Only an exact project name is accepted"(p) {
    await open(p, "timesheets", "#tsSaveBtn");
    const r = await p.evaluate(() => {
      const [a, b] = timesheetState.projects;
      const name = a.projectName, out = { id: a.projectId, exact: tsResolveProjectId(name.toUpperCase()), longer: tsResolveProjectId(`Old ${name} phase 2`), typo: tsResolveProjectId(name.slice(0, -1)) };
      b.projectName = name;                                 // two projects with one name
      return { ...out, same: tsResolveProjectId(name), labels: [tsResolveProjectId(tsProjectLabel(a)), tsResolveProjectId(tsProjectLabel(b))], ids: [a.projectId, b.projectId] };
    });
    assert.deepEqual([r.exact, r.longer, r.typo, r.same], [r.id, "", "", ""]);
    assert.deepEqual(r.labels, r.ids);
  },
  async "Hours logged elsewhere aren't written over"(p) {
    await open(p, "timesheets", "#tsSaveBtn");
    const typed = p.locator("[data-field=notes]").first();
    await typed.fill("TYPED");
    const before = (await saved(p)).length;
    const title = await p.evaluate(async () => {           // as My Work does it
      const task = Object.values((await apiRequest("/api/tasks/my")).sections).flat()[0];
      await apiRequest(`/api/tasks/${task.id}/log-time`, { method: "POST", body: JSON.stringify({ hours: 1, date: "2026-07-15" }) });
      return task.title;
    });
    assert.equal((await saved(p)).length, before + 1);
    await p.click("#tsSubmitBtn");                          // submit saves first: neither may happen
    await p.waitForTimeout(400);
    assert.ok(!(await saved(p)).some(e => e.notes === "TYPED"));
    assert.equal((await week(p)).submitted, false);
    const shown = await notes(p);
    assert.ok(shown.includes("TYPED") && shown.includes(title));
    await save(p);
    const now = (await saved(p)).map(e => e.notes);
    assert.ok(now.includes("TYPED") && now.includes(title));
  },
  async "Leave left matches the Holidays page"(p) {
    const r = await p.evaluate(async () => {
      const bank = new Set(["2026-05-04"]), week = [1, 2, 3, 4, 5], year = ["2026-04-01", "2027-03-31"];
      const days = (startDate, endDate, on = {}, work = week) => meLeaveDays({ startDate, endDate, ...on }, work, bank, ...year);
      return [days("2026-05-01", "2026-05-08"), days("2026-05-05", "2026-05-08", { isHalfDay: true }), days("2026-03-30", "2026-04-02"), days("2026-05-05", "2026-05-08", {}, [1, 2, 3, 4])];
    });
    assert.deepEqual(r, [5, 2, 2, 3]);                      // round a bank holiday; half days; over the year end; a 4-day week
    await open(p, "holidays", "#holidayBalanceGrid");
    const taken = await p.evaluate(() => holAnnualTakenDays());
    await open(p, "me", "dt:has-text('Leave left')");
    const left = await p.locator("dt:has-text('Leave left') + dd").innerText();
    assert.equal(left, `${26 - taken}d`);
  },
  async "Summer dates start on the right day"(p) {
    const r = await p.evaluate(() => ({ first: pdYmd(new Date(2026, 6, 1)), month: dashMonthStart(), monday: tsMonday(), today: meToday() }));
    assert.deepEqual(r, { first: "2026-07-01", month: "2026-07-01", monday: MON, today: "2026-07-15" });
    await open(p, "overtimeAdmin", "#otPending");
    const dates = await p.locator("input[type=date]").evaluateAll(l => l.map(i => i.value).filter(Boolean));
    assert.ok(dates.includes("2026-07-01") && !dates.includes("2026-06-30"), dates.join());
  }
};

const week = p => p.evaluate(m => apiRequest(`/api/timesheets/user/${getCurrentUserId()}/week/${m}`), MON);
const saved = async p => (await week(p)).entries;
const notes = p => p.locator("[data-field=notes]").evaluateAll(l => l.map(i => i.value));
const add = (p, entry) => p.evaluate(async ([m, e]) => {
  const { entries } = await apiRequest(`/api/timesheets/user/${getCurrentUserId()}/week/${m}`);
  await apiRequest("/api/timesheets/save", { method: "POST", body: JSON.stringify({ userId: getCurrentUserId(), weekStartDate: m, entries: [...entries, e] }) });
}, [MON, entry]);
const save = async p => { await p.click("#tsSaveBtn"); await p.waitForTimeout(400); };
const open = async (p, name, ready) => { await p.click(`[data-page="${name}"]`); await p.locator(ready).first().waitFor({ state: "attached" }); await p.waitForTimeout(500); };

(async () => {
  const browser = await chromium.launch();
  const results = await Promise.all(Object.entries(checks).map(async ([name, check]) => {
    const p = await (await browser.newContext({ locale: "en-GB", timezoneId: "Europe/London", viewport: { width: 1440, height: 900 } })).newPage();
    const errors = [];
    p.on("pageerror", e => errors.push(e.message));
    try {
      p.setDefaultTimeout(10000);
      await p.clock.setFixedTime(NOW);
      await p.goto(page0);
      await p.waitForTimeout(800);
      await check(p);
      assert.deepEqual(errors, []);
      return console.log("ok    " + name), true;
    } catch (e) { return console.log(`FAIL  ${name}\n      ${e.message.split("\n").slice(0, 12).join("\n      ")}`), false; }
  }));
  await browser.close();
  process.exitCode = results.every(Boolean) ? 0 : 1;
})();
