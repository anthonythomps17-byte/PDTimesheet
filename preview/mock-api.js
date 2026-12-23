// ============================================================
// OFFLINE PREVIEW: a stand-in for the PD server, for looking at the app without it.
// Everything here is made up. It replaces fetch() completely, so nothing leaves the page, and
// changes last until the page is reloaded. build.py puts this in front of the real page scripts.
// It copies enough of the API for My Work and Timesheets (the other pages' data is in mock-pages.js);
// it is not a test of the API's rules.
// ============================================================
(() => {
  const real = window.PD_OFFLINE;   // your own data, only in the offline copy (offline-data.js)
  // Some viewers block storage and history for a local file; the app needs both to exist
  const memory = () => {
    const m = new Map();
    return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear() };
  };
  Object.defineProperty(window, "localStorage", { value: memory(), configurable: true });   // never the real app's sign-in
  const replace = history.replaceState.bind(history);
  history.replaceState = (...a) => { try { replace(...a); } catch { /* not allowed here */ } };

  // ── Dates ────────────────────────────────────────────────
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const day = s => { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
  const add = (s, n) => { const d = day(s); d.setDate(d.getDate() + n); return ymd(d); };
  const today = ymd(new Date());
  const monday = s => add(s, -((day(s).getDay() + 6) % 7));
  const workday = (s, step) => { while ([0, 6].includes(day(s).getDay())) s = add(s, step); return s; };
  const back = n => workday(add(today, -n), -1), ahead = n => workday(add(today, n), 1);
  const uk = s => day(s).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit" });
  const stamp = s => `${s}T14:30:00`;

  // ── Made-up people, projects and work ────────────────────
  const me = { userId: 1, username: "sample.user", fullName: real?.people[0].fullName || "Sam Sample", departmentId: 1, workingPatternId: 1, roles: ["Admin", "Manager"] };
  const people = real ? [me, ...real.people.slice(1)] : [me, ...["Alex Example", "Jo Placeholder", "Robin Demo"].map((fullName, i) => ({ userId: i + 2, fullName }))];
  const departments = real?.departments || ["Engineering", "Production", "Quality"].map((departmentName, i) => ({ departmentId: i + 1, departmentName, isActive: true }));
  const projects = real?.projects || ["Widget line upgrade", "Sample oven trial", "Demo packing cell", "Example dust extraction", "Sample label printer"]
    .map((projectName, i) => ({ projectId: i + 1, projectCode: `DEMO-${i + 1}`, projectName, isActive: true, status: i === 4 ? "Complete" : "Active" }));
  const phases = real?.phases || [[1, 1, "Design"], [2, 1, "Install"], [3, 2, "Trials"], [4, 3, "Specification"]]
    .map(([phaseId, projectId, name]) => ({ phaseId, projectId, name }));
  const bankHolidays = [["2026-12-25", "Christmas Day"], ["2026-12-28", "Boxing Day (substitute)"], ["2027-01-01", "New Year's Day"],
    ["2027-03-26", "Good Friday"], ["2027-03-29", "Easter Monday"], ["2027-05-03", "Early May bank holiday"],
    ["2027-05-31", "Spring bank holiday"], ["2027-08-30", "Summer bank holiday"]]
    .map(([holidayDate, holidayName]) => ({ holidayDate, holidayName }));
  const leaveDay = ahead(8);
  const holidays = real ? [] : [{ status: "Booked", startDate: leaveDay, endDate: leaveDay, usesExtraHoursWorked: false }];
  const extraHours = real ? [] : [
    { entryDate: back(9), entryType: "Accrued", hours: 2, reason: "Late finish for a sample trial" },
    { entryDate: back(16), entryType: "Accrued", hours: 1.5, reason: "Early start for a delivery" },
    { entryDate: back(23), entryType: "HolidayUsed", hours: -1, reason: "Left early" }
  ];

  let nextId = Math.max(100, ...(real?.tasks || []).map(t => (t.id || 0) + 1));
  const comments = {};
  const task = t => ({
    id: nextId++, notes: null, projectId: null, phaseId: null, departmentId: null, workType: null, projectHint: null,
    status: "ToDo", blockedReason: null, startDate: null, dueDate: null, estHours: null, remainingHours: null, source: "Manual",
    sourceLabel: null, assigneeId: 1, createdById: 1, meetingId: null, accepted: null, assignedById: null, completedAt: null,
    createdAt: stamp(back(5)), updatedAt: stamp(back(1)), repeat: null, priority: "Normal", withUserId: null, withName: null,
    handedOffAt: null, nextChaseDate: null, chaseEveryDays: null, chaseCount: 0, lastChasedAt: null, ...t
  });
  const tasks = real ? real.tasks.map(task) : [
    task({ title: "Send the revised guarding layout for comment", projectId: 1, phaseId: 1, dueDate: back(1), estHours: 2, priority: "High" }),
    task({ title: "Write up yesterday's oven trial", projectId: 2, phaseId: 3, dueDate: today, estHours: 5, status: "InProgress", notes: "Photos and temperature log are in the project folder." }),
    task({ title: "Check the packing cell layout against the floor markings", projectId: 3, phaseId: 4, dueDate: today, estHours: 1.5 }),
    task({ title: "Compare quotes for the replacement drive", projectId: 1, phaseId: 2, dueDate: ahead(1), estHours: 3, status: "InProgress" }),
    task({ title: "Help Quality with the sampling plan", departmentId: 3, dueDate: ahead(2), estHours: 1, assignedById: 2, source: "Assigned" }),
    task({ title: "Order filters for the extraction unit", projectId: 4, dueDate: ahead(3), estHours: 0.5, status: "Blocked", blockedReason: "Waiting for the supplier's part number" }),
    task({ title: "Weekly project report", workType: "Reporting", dueDate: ahead(2), estHours: 1, source: "Repeat",
      repeat: { id: 1, unit: "Week", every: 1, days: [5], monthDay: null, endDate: null, nextDate: ahead(9), text: "Every week" } }),
    task({ title: "Get the electrical drawings signed off", projectId: 1, phaseId: 1, dueDate: ahead(6), estHours: 1, status: "WithOthers",
      withName: "Pat (Sample Electrical)", handedOffAt: back(6), nextChaseDate: today, chaseCount: 1 }),
    task({ title: "Book the first-aid refresher", workType: "Training", estHours: 0.5, priority: "Low" }),
    task({ title: "Photograph the finished packing cell", projectId: 3, dueDate: ahead(4), estHours: 1, assigneeId: 3, assignedById: 1, accepted: true, source: "Assigned" }),
    task({ title: "Agree the trial recipe with Production", projectId: 2, phaseId: 3, dueDate: back(1), estHours: 2, remainingHours: 0, status: "Done", completedAt: stamp(back(1)) }),
    task({ title: "Measure up for the new conveyor", projectId: 3, dueDate: back(2), estHours: 1.5, remainingHours: 0, status: "Done", completedAt: stamp(back(2)) })
  ];

  // ── Timesheet weeks ──────────────────────────────────────
  const weeks = {};
  const week = start => weeks[start] ||= { submitted: false, submittedAt: null, entries: [] };
  const entry = (entryDate, hours, notes, on) =>
    week(monday(entryDate)).entries.push({ entryDate, hours, notes, workType: "Project", projectId: null, departmentId: null, taskId: null, ...on });
  const isOff = s => bankHolidays.some(b => b.holidayDate === s) || holidays.some(x => x.startDate === s);
  if (real) {
    real.entries.forEach(e => week(monday(e.entryDate)).entries.push(e));
    tasks.forEach(t => { if (t.said.length) comments[t.id] = t.said.map(c => ({ id: nextId++, isSystem: false, ...c })); });
  }
  for (let s = add(monday(today), -7); s < today && !real; s = add(s, 1)) {
    if ([0, 6].includes(day(s).getDay()) || isOff(s)) continue;
    const odd = day(s).getDay() % 2;
    entry(s, 4, odd ? "Guarding layout" : "Oven trial", { projectId: odd ? 1 : 2, taskId: s === back(1) ? tasks[odd ? 3 : 1].id : null });
    entry(s, 2, "Sampling plan", { workType: "DepartmentSupport", departmentId: 3 });
    entry(s, 1.5, odd ? "Weekly report" : "Emails and ordering", { workType: odd ? "Reporting" : "Admin" });
  }
  if (!real) Object.assign(week(add(monday(today), -7)), { submitted: true, submittedAt: stamp(back(1)) });
  const allocated = start => [0, 1, 2, 3, 4].filter(i => !isOff(add(start, i))).length * 7.5;

  // ── Working the task figures out, as the API does ────────
  const name = id => people.find(p => p.userId === id)?.fullName || null;
  const isOpen = t => t.status !== "Done" && t.status !== "Cancelled";
  const chaseDays = t => t.chaseEveryDays || { High: 2, Normal: 7, Low: 14 }[t.priority];
  const h = n => `${+Number(n).toFixed(2)}h`;
  function view(t) {
    const loggedHours = Object.values(weeks).flatMap(w => w.entries).filter(e => e.taskId === t.id).reduce((n, e) => n + e.hours, t.loggedElsewhere || 0);
    const remainingHours = !isOpen(t) ? 0 : t.remainingHours ?? (t.estHours != null ? Math.max(0, t.estHours - loggedHours) : null);
    const forecastHours = loggedHours + (remainingHours || 0);
    const varianceHours = t.estHours != null && loggedHours > 0 ? forecastHours - t.estHours : null;
    const variancePct = varianceHours != null && t.estHours ? Math.round(varianceHours / t.estHours * 100) : null;
    const over = varianceHours > 0;
    const estimateState = varianceHours == null ? null : isOpen(t) ? (over ? "Overrunning" : "OnTrack")
      : over ? "FinishedOver" : varianceHours < 0 ? "FinishedUnder" : "FinishedOn";
    const withOthers = t.status === "WithOthers";
    return {
      ...t, loggedHours, remainingHours, forecastHours, varianceHours, variancePct, estimateState,
      estimateText: varianceHours == null ? null : isOpen(t) ? (over ? `overrunning +${h(varianceHours)} (+${variancePct}%)` : "on track") : `${h(loggedHours)} vs ${h(t.estHours)} est`,
      estLocked: loggedHours > 0, canEdit: true,
      projectName: projects.find(p => p.projectId === t.projectId)?.projectName || null,
      phaseName: phases.find(p => p.phaseId === t.phaseId)?.name || null,
      departmentName: departments.find(d => d.departmentId === t.departmentId)?.departmentName || null,
      assigneeName: name(t.assigneeId), createdByName: name(t.createdById), assignedByName: name(t.assignedById),
      sourceLabel: t.source === "Assigned" ? `from ${name(t.assignedById)}` : t.source === "Repeat" ? "repeats" : null,
      awaitingAnswer: !!t.assignedById && t.assignedById !== t.assigneeId && t.accepted == null && isOpen(t),
      overdue: isOpen(t) && !!t.dueDate && t.dueDate < today, withName: t.withUserId ? name(t.withUserId) : t.withName,
      commentCount: (comments[t.id] || []).filter(c => !c.isSystem).length,
      chaseDays: withOthers ? chaseDays(t) : null,
      chaseDue: withOthers && !!t.nextChaseDate && t.nextChaseDate <= today,
      chaseText: withOthers && t.nextChaseDate ? (t.nextChaseDate <= today ? "chase due" : `next chase ${uk(t.nextChaseDate)}`) : null
    };
  }
  function bucket(t) {
    if (t.status === "WithOthers") return t.chaseDue ? "chase" : "withOthers";
    if (t.status === "Blocked") return "blocked";
    if (!t.dueDate) return "noDate";
    if (t.dueDate <= today) return t.dueDate < today ? "overdue" : "today";
    return t.dueDate <= add(monday(today), 6) ? "week" : "later";
  }
  function myTasks() {
    const mine = tasks.filter(t => t.assigneeId === 1).map(view);
    const sections = Object.fromEntries(["chase", "overdue", "today", "week", "later", "noDate", "blocked", "withOthers"].map(k => [k, []]));
    mine.filter(isOpen).sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999")).forEach(t => sections[bucket(t)].push(t));
    return { today, sections, done: mine.filter(t => t.status === "Done" && t.completedAt.slice(0, 10) >= add(today, -7)).sort((a, b) => b.completedAt.localeCompare(a.completedAt)),
      toRespond: mine.filter(t => t.awaitingAnswer).length, accuracy: { ratio: null, tasks: 0, days: 90 } };
  }

  // ── Changing tasks ───────────────────────────────────────
  const say = (t, text, isSystem = true) => (comments[t.id] ||= []).push({ id: nextId++, text, isSystem, createdAt: new Date().toISOString().slice(0, 19), userName: me.fullName });
  const saved = (t, message, more = {}) => ({ success: true, message, task: view(t), ...more });
  const oops = message => { throw Object.assign(new Error(message), { status: 400 }); };
  const LABELS = { ToDo: "To do", InProgress: "In progress", Blocked: "Blocked", Done: "Done", Cancelled: "Cancelled" };
  function setStatus(t, status, reason) {
    if (status === "Blocked" && !reason) oops("Say what's blocking it.");
    const was = LABELS[t.status] || "With others";
    if (t.status === status) return saved(t, "No change.", { freedBlocks: [] });
    t.status = status;
    t.blockedReason = status === "Blocked" ? reason : null;
    t.completedAt = status === "Done" ? new Date().toISOString().slice(0, 19) : null;
    say(t, `Status: ${was} → ${LABELS[status] || status}${reason && status === "Blocked" ? ` (${reason})` : ""}`);
    return saved(t, status === "Done" ? "Marked done." : `Moved to ${LABELS[status] || status}.`, { freedBlocks: [] });
  }
  const FIELDS = ["title", "notes", "projectId", "phaseId", "departmentId", "workType", "dueDate", "startDate", "estHours", "remainingHours", "priority", "assigneeId"];
  function patch(t, b) {
    if ("dueDate" in b && tasks.includes(t) && (b.dueDate || null) !== t.dueDate) say(t, `Due: ${t.dueDate ? uk(t.dueDate) : "none"} → ${b.dueDate ? uk(b.dueDate) : "none"}`);
    FIELDS.forEach(k => { if (k in b) t[k] = b[k] === "" ? null : b[k]; });
    if (b.projectId) { t.departmentId = null; t.workType = null; }
    else if (b.departmentId) { t.projectId = t.phaseId = t.workType = null; }
    else if (b.workType) { t.projectId = t.phaseId = t.departmentId = null; }
    if (b.projectId || b.departmentId || b.workType) t.projectHint = null;
    return saved(t, "Task updated.");
  }
  // "Check the sensor #oven @fri ~2h"
  function quickAdd(text) {
    let title = String(text || ""), tag = null, dueDate = today, estHours = null;
    title = title.replace(/(^|\s)#(\S+)/, (_, s, v) => { tag = v; return s; })
      .replace(/(^|\s)~(\d+(?:\.\d+)?)h?/i, (_, s, v) => { estHours = Number(v); return s; })
      .replace(/(^|\s)@(\S+)/, (all, s, v) => {
        const w = v.toLowerCase(), i = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(w.slice(0, 3));
        const dm = w.match(/^(\d{1,2})\/(\d{1,2})$/), y = day(today).getFullYear();
        if (w === "today") dueDate = today;
        else if (w === "nodate" || w === "none") dueDate = null;
        else if (dm) { dueDate = ymd(new Date(y, dm[2] - 1, dm[1])); if (dueDate < today) dueDate = ymd(new Date(y + 1, dm[2] - 1, dm[1])); }
        else if (w.startsWith("tom")) dueDate = add(today, 1);
        else if (i >= 0) dueDate = add(today, (i - day(today).getDay() + 7) % 7);
        else return all;
        return s;
      }).replace(/\s+/g, " ").trim();
    if (!title) oops("Type what needs doing, e.g. Check the sensor #oven @fri ~2h");
    const workType = ["Admin", "Training", "Reporting", "Other"].find(w => w.toLowerCase() === tag?.toLowerCase()) || null;
    const hits = tag && !workType ? projects.filter(p => p.projectName.toLowerCase().includes(tag.toLowerCase())) : [];
    const p = hits.length === 1 ? hits[0] : null;
    const t = task({ title, workType, projectId: p?.projectId || null, projectHint: tag && !p && !workType ? tag : null, dueDate, estHours, createdAt: new Date().toISOString().slice(0, 19) });
    tasks.push(t);
    return saved(t, `Added${p ? ` to ${p.projectName}` : workType ? ` as ${workType}` : ""}, ${dueDate ? `due ${uk(dueDate)}` : "no due date"}.`);
  }
  function logTime(t, b) {
    const w = week(monday(b.date));
    if (w.submitted) oops("That week's timesheet has been submitted. Reopen it first.");
    if (!(b.hours > 0)) oops("Enter the hours.");
    entry(b.date, b.hours, t.title, { taskId: t.id, projectId: t.projectId, departmentId: t.departmentId,
      workType: t.projectId ? "Project" : t.departmentId ? "DepartmentSupport" : t.workType || b.workType || "Other" });
    if (b.finished) setStatus(t, "Done"); else if (b.remainingHours != null) t.remainingHours = b.remainingHours;
    const total = w.entries.filter(e => e.entryDate === b.date).reduce((n, e) => n + e.hours, 0);
    return saved(t, `Logged ${h(b.hours)} on ${uk(b.date)}. You have ${h(total)} on the timesheet that day.`);
  }

  const find = id => tasks.find(t => t.id === Number(id)) || oops("Task not found.");
  const describe = r => ({ Day: r.every > 1 ? `Every ${r.every} days` : "Every day", Week: r.every > 1 ? `Every ${r.every} weeks` : "Every week", Month: "Every month" })[r.unit];

  // ── The routes My Work and Timesheets use ────────────────
  const more = window.previewPages({ ymd, day, add, today, monday, workday, back, ahead, stamp, me, people, departments, projects, phases,
    bankHolidays, holidays, extraHours, tasks, comments, weeks, view, isOpen, name, setStatus, say, oops, id: () => nextId++ });
  const routes = [
    ["GET", "/api/health", () => ({ status: "ok" })],
    ["GET", "/api/auth/me", () => me],
    ["POST", "/api/auth/login", () => ({ token: "preview", user: me })],
    ["GET", "/api/me/features", () => ({ features: ["MyTasks", "Planner", "Meetings", "WorkBoard", "Copilot"] })],
    ["GET", "/api/admin/manager-message", () => ({ message: !real ? "Offline preview: all names and figures are made up" : real.empty ? "Offline copy: no data loaded yet"
      : `Offline copy: last known data${real.asOf ? ` from ${day(real.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : ""}. Changes here aren't kept` })],
    ["GET", "/api/projects", () => projects],
    ["GET", "/api/departments", () => departments],
    ["GET", "/api/bank-holidays", (_, __, q) => bankHolidays.filter(b => b.holidayDate >= q.get("from") && b.holidayDate <= q.get("to"))],
    ["GET", "/api/holidays/user/:id", ([id]) => holidays.filter(h => h.userId === Number(id))],
    ["GET", "/api/extra-hours/user/:id", () => ({ balance: extraHours.reduce((n, e) => n + e.hours, 0), ledger: extraHours })],
    ["GET", "/api/working-patterns/for-user/:id", () => ({ patternName: "Standard (Mon–Fri)", weeklyHours: 37.5, dailyHours: 7.5, workDays: [1, 2, 3, 4, 5] })],
    ["GET", "/api/notifications/timesheet/:id", () => ({ notifications: [] })],

    ["GET", "/api/timesheets/user/:id/week/:start", ([, start]) => {
      const w = week(start);
      w.entries.forEach(e => e.timesheetEntryId ||= nextId++);
      return { exists: w.entries.length > 0, weekStartDate: start, allocatedHours: allocated(start), submitted: w.submitted, submittedAt: w.submittedAt,
        entries: [...w.entries].sort((a, b) => a.entryDate.localeCompare(b.entryDate)) };
    }],
    ["POST", "/api/timesheets/save", (_, b) => {
      const w = week(b.weekStartDate), known = b.knownEntryIds;
      if (known && (known.length !== w.entries.length || w.entries.some(e => !known.includes(e.timesheetEntryId))))
        throw Object.assign(new Error("This week was changed somewhere else since you opened it. Load the week again before saving."), { status: 409 });
      w.entries = b.entries.map(e => ({ ...e, timesheetEntryId: nextId++ }));
      return { message: "Timesheet saved (preview only)." }; }],
    ["POST", "/api/timesheets/submit", (_, b) => { Object.assign(week(b.weekStartDate), { submitted: true, submittedAt: today }); return { message: "Timesheet submitted (preview only)." }; }],
    ["POST", "/api/timesheets/reopen", (_, b) => { week(b.weekStartDate).submitted = false; return { message: "Timesheet reopened." }; }],

    ["GET", "/api/tasks/my", myTasks],
    ["GET", "/api/tasks/badge", () => ({ toRespond: myTasks().toRespond })],
    ["GET", "/api/tasks/lookups", () => ({
      projects: projects.filter(p => (p.known || p).status !== "Complete").map(p => ({ projectId: p.projectId, name: p.projectName })), phases,
      departments: departments.map(d => ({ departmentId: d.departmentId, name: d.departmentName })),
      nonProjectWorkTypes: ["Admin", "Training", "Reporting", "Other"], people: people.map(p => ({ userId: p.userId, name: p.fullName, myTasks: true })) })],
    ["GET", "/api/tasks/assigned-by-me", (_, __, q) => {
      const given = tasks.filter(t => t.assigneeId !== 1 && isOpen(t));
      return {
        people: people.filter(p => given.some(t => t.assigneeId === p.userId)).map(p => ({ userId: p.userId, name: p.fullName })),
        tasks: given.filter(t => (!q.get("personId") || t.assigneeId === Number(q.get("personId"))) && (!q.get("status") || t.status === q.get("status")))
          .map(t => ({ task: view(t), latestComment: null }))
      };
    }],
    ["GET", "/api/tasks/repeats", () => tasks.filter(t => t.repeat).map(view).map(t => ({ id: t.repeat.id, title: t.title, text: t.repeat.text,
      forName: t.projectName || t.workType, assigneeId: t.assigneeId, assigneeName: t.assigneeName, nextDate: t.repeat.nextDate, openCopies: 1, newestTaskId: t.id }))],
    ["POST", "/api/tasks/repeats/:id/stop", ([id]) => { tasks.forEach(t => { if (t.repeat?.id === Number(id)) t.repeat = null; }); return { message: "It won't repeat any more." }; }],
    ["POST", "/api/tasks/quick", (_, b) => quickAdd(b.text)],
    ["POST", "/api/tasks", (_, b) => {
      const t = task({ createdAt: new Date().toISOString().slice(0, 19) });
      patch(t, b);
      if (!t.assigneeId) t.assigneeId = 1;
      if (t.assigneeId !== 1) Object.assign(t, { assignedById: 1, source: "Assigned" });
      tasks.push(t);
      return saved(t, "Task added.");
    }],
    ["GET", "/api/tasks/:id", ([id]) => { const t = find(id); return { task: view(t), comments: comments[t.id] || [], files: [], plan: [],
      time: Object.values(weeks).flatMap(w => w.entries).filter(e => e.taskId === t.id).map((e, i) => ({ timesheetEntryId: i, entryDate: e.entryDate, hours: e.hours, workType: e.workType, notes: e.notes, userName: me.fullName })) }; }],
    ["PATCH", "/api/tasks/:id", ([id], b) => patch(find(id), b)],
    ["PUT", "/api/tasks/:id/repeat", ([id], b) => {
      const t = find(id);
      t.repeat = b.unit ? { days: [], monthDay: null, endDate: null, ...b, id: nextId++, text: describe(b), nextDate: add(t.dueDate || today, (b.every || 1) * { Day: 1, Week: 7, Month: 30 }[b.unit]) } : null;
      return saved(t, t.repeat ? `${t.repeat.text}.` : "It no longer repeats.");
    }],
    ["POST", "/api/tasks/:id/status", ([id], b) => setStatus(find(id), b.status, b.reason)],
    ["POST", "/api/tasks/:id/comments", ([id], b) => { say(find(id), b.text, false); return { message: "Comment added." }; }],
    ["POST", "/api/tasks/:id/log-time", ([id], b) => logTime(find(id), b)],
    ["POST", "/api/tasks/:id/accept", ([id]) => { const t = find(id); t.accepted = true; return saved(t, "Accepted."); }],
    ["POST", "/api/tasks/:id/push-back", ([id], b) => { const t = find(id); t.accepted = false; say(t, b.comment, false); return saved(t, "Pushed back."); }],
    ["POST", "/api/tasks/:id/hand-off", ([id], b) => {
      const t = find(id);
      Object.assign(t, { status: "WithOthers", withUserId: b.withUserId, withName: b.withName, handedOffAt: b.contactedOn || today, chaseEveryDays: b.chaseEveryDays });
      t.nextChaseDate = b.nextChase || workday(add(t.handedOffAt, chaseDays(t)), 1);
      say(t, `Status: With others (${b.withName || name(b.withUserId)}); next chase ${uk(t.nextChaseDate)}`);
      return saved(t, `Handed off. Next chase ${uk(t.nextChaseDate)}.`);
    }],
    ["POST", "/api/tasks/:id/chase", ([id], b) => {
      const t = find(id);
      if (b.note) say(t, b.note, false);
      if (b.outcome === "done") return setStatus(t, "Done");
      if (b.outcome === "back") return setStatus(t, "ToDo");
      Object.assign(t, { chaseCount: t.chaseCount + 1, nextChaseDate: b.nextChase || workday(add(today, chaseDays(t)), 1) });
      return saved(t, `Chase recorded. Next one ${uk(t.nextChaseDate)}.`);
    }],
    ...more
  ].map(([method, path, run]) => ({ method, run, re: new RegExp(`^${path.replace(/:\w+/g, "([^/]+)")}$`) }));

  window.fetch = async (url, options = {}) => {
    const u = new URL(String(url), "http://preview.invalid"), method = (options.method || "GET").toUpperCase();
    let status = 200, data;
    try {
      const route = routes.find(r => r.method === method && r.re.test(u.pathname));
      if (!route) throw Object.assign(new Error("This isn't part of the offline preview."), { status: 404 });
      const args = u.pathname.match(route.re).slice(1).map(decodeURIComponent);
      data = await route.run(args, typeof options.body === "string" ? JSON.parse(options.body) : {}, u.searchParams);
    } catch (e) {
      if (!e.status) console.error("Preview:", e);
      status = e.status || 500;
      data = { success: false, message: e.message };
    }
    return new Response(JSON.stringify(data ?? null), { status, headers: { "Content-Type": "application/json" } });
  };

  // Signed in from the start, on My Work
  localStorage.setItem("pd_token", "preview");
  localStorage.setItem("pd_user", JSON.stringify(me));
})();
