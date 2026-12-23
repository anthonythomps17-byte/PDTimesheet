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
  async "Time is found in what's written"(p) {
    const r = await p.evaluate(() => {
      const o = [["p:1", "Widget line upgrade"], ["p:2", "Sample oven trial"], ["p:3", "Fans and motors"], ["w:Admin", "Admin"], ["w:Training", "Training"], ["d:2", "Department support: Production"]].map(([value, label]) => ({ value, label }));
      const f = t => wtFind(t, o).map(x => [x.hours, x.value, x.sure, x.note]);
      return ["4h on Sample oven trial", "spent 1.5 hours on the oven, new recipe", "4h on Fans and motors, 2h on widget line upgrade and 30 mins admin", "Sample oven trial 1h 20m, Admin 45 mins", "half an hour supporting Production",
        "2h with the supplier", "3 hrs on the trial line", "Call at 4pm about 30m of cable", "in 2 hours the oven needs 4h", "Note: 4h on Sample oven trial", "Tomorrow 3h on Sample oven trial", "24h test", "1h30 training. 2h on Fans and motors"].map(f);
    });
    assert.deepEqual(r, [[[4, "p:2", true, "Sample oven trial"]], [[1.5, "p:2", false, "the oven, new recipe"]],
      [[4, "p:3", true, "Fans and motors"], [2, "p:1", true, "widget line upgrade"], [0.5, "w:Admin", true, "admin"]], [[1.25, "p:2", true, "Sample oven trial"], [0.75, "w:Admin", true, "Admin"]], [[0.5, "d:2", true, "supporting Production"]],
      [[2, null, false, "with the supplier"]], [[3, null, false, "the trial line"]], [], [], [], [], [], [[1.5, "w:Training", true, "training"], [2, "p:3", true, "Fans and motors"]]]);
  },
  async "Diary time goes on the timesheet once, and only when added"(p) {
    await diary(p);
    const rows = p.locator(".wt-row:not([data-wt-row=new])");
    await p.fill("#wbDiary textarea", "4h on Widget line upgrade\n2h on oven write-up");
    await p.locator(".wt-row", { hasText: "right project" }).waitFor();
    assert.equal((await saved(p)).filter(e => e.entryDate === WED).length, 0);
    await rows.nth(1).locator("[data-wt=note]").fill("KEPT");     // changing one line, then adding the other
    await rows.nth(0).locator("[data-wt-add]").click();
    await p.locator(".wt-head", { hasText: "4h on the timesheet" }).waitFor();
    assert.equal(await rows.count(), 1);
    assert.equal(await rows.nth(0).locator("[data-wt=note]").inputValue(), "KEPT");
    await p.locator("#wbDiary textarea").pressSequentially(" done");
    await rows.nth(0).locator("[data-wt-add]").click();
    await p.locator(".wt-head", { hasText: "6h on the timesheet" }).waitFor();
    assert.equal(await p.inputValue("#wbDiary textarea"), "4h on Widget line upgrade\n2h on oven write-up done");
    assert.deepEqual((await saved(p)).filter(e => e.entryDate === WED).map(e => [e.hours, e.projectId, e.notes]), [[4, 1, "Widget line upgrade"], [2, 2, "KEPT"]]);
    await p.keyboard.press("Escape");
    await diary(p);                                          // it isn't offered again
    assert.equal(await rows.count(), 0);
    await p.click(".wt-new summary");
    const more = p.locator("[data-wt-row=new]");
    await more.locator("[data-wt=hours]").fill("0.5");
    await more.locator("[data-wt=value]").selectOption("w:Admin");
    await more.locator("[data-wt-add]").click();
    await p.locator(".wt-head", { hasText: "6.5h on the timesheet" }).waitFor();
  },
  async "Time logged on a task isn't offered again from the diary"(p) {
    await p.evaluate(d => apiRequest("/api/my-work/diary/" + d + "/time", { method: "POST", body: JSON.stringify({ hours: 3, projectId: 1, notes: "Some task" }) }), WED);
    await diary(p);
    await p.fill("#wbDiary textarea", "3h on Widget line upgrade");
    await p.waitForTimeout(1500);
    assert.equal(await p.locator(".wt-row:not([data-wt-row=new])").count(), 0);
    await p.fill("#wbDiary textarea", "3h on Widget line upgrade\n1h on Widget line upgrade");
    await p.locator(".wt-hint", { hasText: "3h is on the timesheet for this already" }).waitFor();
  },
  async "Copilot's hours are added up and go on the right day"(p) {
    await p.evaluate(d => apiRequest("/api/my-work/diary/" + d + "/time", { method: "POST", body: JSON.stringify({ hours: 2, projectId: 1, notes: "Before" }) }), TUE);
    const had = (await saved(p)).filter(e => e.entryDate === TUE).reduce((n, e) => n + e.hours, 0), lines = (await saved(p)).length;
    await copilot(p);
    assert.match(await p.inputValue("[data-wc-in=pack]"), /## My timesheet\n- 2026-07-15, total so far 0h/);
    await reply(p, { changes: [{ type: "time", date: TUE, total: 99, lines: [{ hours: 2, project: "Widget line upgrade", note: "again" }, { hours: "1.5", project: "Demo packing cell", note: "Floor markings" },
      { hours: 0.5, work: "Admin", note: "Orders" }, { hours: 1, project: "No such project" }, { hours: 0, work: "Admin" }] }, { type: "time", date: "2026-07-16", lines: [{ hours: 1, work: "Admin" }] }] });
    const plan = p.locator("[data-wc-plan]");
    const text = await plan.innerText();
    for (const t of [/It's on the timesheet already/, /nothing with this name/, /hours aren't right/, /can't be used/, /Copilot's total was 99h/]) assert.match(text, t);
    const boxes = p.locator("[data-wc-pick]");
    assert.equal(await boxes.count(), 2);
    assert.equal(await p.locator("[data-wc-pick]:checked").count(), 0);
    await boxes.nth(0).check();
    assert.match(await p.locator("[data-wc-total]").innerText(), new RegExp(`${had + 1.5}h \\(${had}h on the timesheet, 1.5h ticked of 2h suggested`));
    await p.click("[data-wc=apply]");
    await p.locator("#wcBox").waitFor({ state: "detached" });
    const now = await saved(p);
    assert.equal(now.length, lines + 1);
    assert.ok(now.some(e => e.entryDate === TUE && e.hours === 1.5 && e.projectId === 3 && e.notes === "Floor markings"));
  },
  async "The month's diary becomes project updates, saved to that month"(p) {
    await diary(p);
    await p.evaluate(() => wbDiary("2026-06-30"));
    await p.locator(".wt-month", { hasText: "June" }).locator("[data-wbd-updates]").click();
    await p.waitForFunction(() => /FACTS/.test(document.querySelector("[data-wc-in=pack]")?.value));
    assert.deepEqual([await p.inputValue("[data-wc-in=kind]"), await p.inputValue("[data-wc-in=from]"), await p.inputValue("[data-wc-in=to]")], ["progress", "2026-06-01", "2026-06-30"]);
    const pack = await p.inputValue("[data-wc-in=pack]");
    assert.match(pack, /Write the June 2026 update.*outstanding for July 2026/s);
    assert.ok(!/\{(MONTH|NEXT|YM)\}/.test(pack));
    assert.match(await p.locator("[data-wc-gaps]").innerText(), /isn't complete.*Tue 30 Jun|isn't complete/s);
    const july = () => p.evaluate(() => apiRequest("/api/projects/1/updates"));
    const before = (await july()).find(u => u.monthYear === "2026-07");
    await reply(p, { changes: [{ type: "project update", month: "2026-06", name: "Widget line upgrade", set: { progress: "Layout done.", planned: "Order the drive." } }, { type: "project update", month: "2026-08", name: "Sample oven trial", set: { progress: "x" } },
      { type: "project update", month: "2026-07", name: "Demo packing cell", set: { progress: "New words" } }] });
    const text = await p.locator("[data-wc-plan]").innerText();
    assert.match(text, /Widget line upgrade: update for June 2026/);
    assert.match(text, /doesn't say which month/);
    assert.match(text, /replaces the update/);
    await p.locator("[data-wc-pick]").first().check();
    await p.click("[data-wc=apply]");
    await p.locator("#wcBox").waitFor({ state: "detached" });
    const after = await july();
    assert.deepEqual(after.find(u => u.monthYear === "2026-07"), { ...before, projectUpdateId: after[0].projectUpdateId });
    const june = after.find(u => u.monthYear === "2026-06");
    assert.deepEqual([june.updateText, june.plannedText, june.isSubmitted], ["Layout done.", "Order the drive.", false]);
  },
  async "Project updates are drafts unless Submit is ticked"(p) {
    const update = (name, progress) => ({ changes: [{ type: "project update", month: "2026-06", name, set: { progress } }] });
    const state = id => p.evaluate(n => apiRequest(`/api/projects/${n}/updates`), id).then(l => l.find(u => u.monthYear === "2026-06")?.isSubmitted);
    const run = async (json, submit) => {
      await copilot(p);
      await reply(p, json);
      await p.locator("[data-wc-pick]").first().check();
      assert.equal(await p.locator("[data-wc-submit]").isChecked(), false);   // asked for each time
      if (submit) await p.check("[data-wc-submit]");
      await p.click("[data-wc=apply]");
      await p.locator("#wcBox").waitFor({ state: "detached" });
    };
    await run(update("Widget line upgrade", "One"), true);
    assert.equal(await state(1), true);
    await run(update("Sample oven trial", "Two"), false);
    assert.equal(await state(2), false);
    await run(update("Sample oven trial", "Two"), true);     // the same draft can still be submitted
    assert.equal(await state(2), true);
    await copilot(p);
    await reply(p, { changes: [{ type: "new action", name: "Something" }] });
    assert.equal(await p.locator("[data-wc-submit]").count(), 0);
  },
  async "The team's tasks are in the monthly updates only"(p) {
    // Stand in for the server, which decides whose tasks these are (DiaryTimeTests.cs)
    await p.evaluate(() => { const real = window.apiRequest; window.apiRequest = async (url, ...rest) => { const r = await real(url, ...rest);
      return url.includes("/my-work/facts") && url.includes("teamTasks=true") ? { ...r, teamOpen: [{ title: "Wire the panel", person: "Jo Placeholder", projectName: "Widget line upgrade", priority: "High", status: "Blocked", dueDate: "2026-07-10", overdue: true }],
        teamDone: [{ title: "Fit the guard", person: "Jo Placeholder", projectName: "Widget line upgrade", doneOn: "2026-07-09" }] } : r; }; });
    await copilot(p);
    assert.ok(!/Wire the panel|Fit the guard/.test(await p.inputValue("[data-wc-in=pack]")));
    await p.selectOption("[data-wc-in=kind]", "progress");
    await p.waitForFunction(() => /Wire the panel/.test(document.querySelector("[data-wc-in=pack]").value));
    const pack = await p.inputValue("[data-wc-in=pack]");
    assert.match(pack, /- Wire the panel \[JP; Widget line upgrade; high priority; blocked; OVERDUE, due 2026-07-10\]/);
    assert.match(pack, /- Fit the guard \[JP; Widget line upgrade; done 2026-07-09\]/);
    await reply(p, { changes: [{ type: "project update", month: "2026-07", name: "Widget line upgrade", set: { progress: "Guard fitted." } }, { type: "new action", name: "wire the panel" }] });
    assert.match(await p.locator("[data-wc-plan]").innerText(), /Already an open action with Jo Placeholder/);
    assert.equal(await p.locator("[data-wc-pick]").count(), 1);
  },
  async "A project finished in the month is in its updates, and nowhere else"(p) {
    await copilot(p);
    assert.ok(!(await p.inputValue("[data-wc-in=pack]")).includes("Sample label printer"));
    const progress = async (from, to) => {
      await p.selectOption("[data-wc-in=kind]", "progress");
      await p.evaluate(([a, b]) => { wcIn("from").value = a; wcIn("to").value = b; return wcBuild(); }, [from, to]);
      return p.inputValue("[data-wc-in=pack]");
    };
    assert.match(await progress("2026-07-01", "2026-07-15"), /- Sample label printer \[lead SS; now COMPLETE; [^\]]*\]/);
    assert.ok(!(await progress("2026-03-01", "2026-03-31")).includes("Sample label printer"));   // before it began
    await reply(p, { changes: [{ type: "project update", month: "2026-07", name: "Sample label printer", set: { progress: "Printer installed. Project complete." } }] });
    assert.match(await p.locator("[data-wc-plan]").innerText(), /This project is complete/);
    await p.locator("[data-wc-pick]").check();
    await p.click("[data-wc=apply]");
    await p.locator("#wcBox").waitFor({ state: "detached" });
    const saved = await p.evaluate(() => apiRequest("/api/projects/5/updates"));
    assert.equal(saved.find(u => u.monthYear === "2026-07").updateText, "Printer installed. Project complete.");
  },
  async "Summer dates start on the right day"(p) {
    const r = await p.evaluate(() => ({ first: pdYmd(new Date(2026, 6, 1)), month: dashMonthStart(), monday: tsMonday(), today: meToday() }));
    assert.deepEqual(r, { first: "2026-07-01", month: "2026-07-01", monday: MON, today: "2026-07-15" });
    await open(p, "overtimeAdmin", "#otPending");
    const dates = await p.locator("input[type=date]").evaluateAll(l => l.map(i => i.value).filter(Boolean));
    assert.ok(dates.includes("2026-07-01") && !dates.includes("2026-06-30"), dates.join());
  }
};

const TUE = "2026-07-14", WED = "2026-07-15";
const diary = async p => { await p.click("[data-wb=diary]"); await p.locator(".wt-head").waitFor(); };
const copilot = async p => { await p.click("[data-wb=copilot]"); await p.waitForFunction(() => /FACTS/.test(document.querySelector("[data-wc-in=pack]")?.value)); };
const reply = async (p, json) => { await p.click('[data-wc-tab="in"]'); await p.fill("[data-wc-in=reply]", JSON.stringify(json)); await p.click("[data-wc=check]"); await p.locator("[data-wc-plan] .wc-change").first().waitFor(); };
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
