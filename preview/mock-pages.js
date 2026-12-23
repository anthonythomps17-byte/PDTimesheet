// ============================================================
// OFFLINE PREVIEW: made-up data for the pages other than My Work and Timesheets.
// mock-api.js calls this with its own dates, people and tasks, and adds the routes it returns.
// Most of these pages are here to look at: a few buttons work, the rest say they aren't in the preview.
// ============================================================
window.previewPages = ({ ymd, day, add, today, monday, workday, back, ahead, stamp, me, people, departments, projects, phases,
  bankHolidays, holidays, extraHours, tasks, comments, weeks, view, isOpen, name, setStatus, say, oops, id }) => {
  const real = window.PD_OFFLINE;   // your own data, only in the offline copy: nothing below is made up then
  const sum = (list, f) => +list.reduce((n, x) => n + Number(f(x) || 0), 0).toFixed(2);
  const thisWeek = monday(today), wk = n => add(thisWeek, 7 * n);
  const monthOf = n => { const d = day(today); return ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
  const group = (list, key, f) => [...list.reduce((m, x) => m.set(key(x), (m.get(key(x)) || 0) + f(x)), new Map())].sort((a, b) => b[1] - a[1]);
  const TYPES = { Project: "projectHours", DepartmentSupport: "supportHours", Training: "trainingHours", Admin: "adminHours", Reporting: "reportingHours", Other: "otherHours" };

  // ── Projects ─────────────────────────────────────────────
  // start and end in weeks from now; budget and booked hours and pounds
  const facts = real ? [] : [
    [-14, 10, 320, 238, 48000, 31250, "Delivery", "Capital Investment", 1, "No risk"],
    [-8, 6, 140, 126, 9000, 7840, "Development", "R&D / Innovation", 1, "Potential risk"],
    [-20, -1, 210, 236, 22000, 23910, "Delivery", "Process Improvement", 2, "At risk"],
    [-2, 22, 180, 24, 15000, 1120, "Concept", "Safety & Compliance", 3, "No risk"],
    [-12, -1, 60, 54, 6000, 5480, "Delivery", "Process Improvement", 1, "No risk"]];
  const shares = real ? real.projects.flatMap(p => (p.known.team || []).map(t => ({ userId: t.userId, projectId: p.projectId, allocatedHours: t.hours, userName: name(t.userId) }))) : [[1, 1, 120], [1, 2, 60], [1, 4, 90], [2, 1, 110], [2, 3, 140], [3, 3, 70], [3, 4, 90], [4, 1, 90], [4, 2, 80], [4, 5, 60]]
    .map(([userId, projectId, allocatedHours]) => ({ userId, projectId, allocatedHours, userName: name(userId) }));
  // ── Hours, everyone's: the timesheets here for you, and made up for the rest ──
  const booked = [];
  for (let s = wk(-52); s < today && !real; s = add(s, 1)) {
    const d = day(s).getDay();
    if ([0, 6].includes(d) || bankHolidays.some(b => b.holidayDate === s)) continue;
    people.forEach(p => {
      if (p.userId === 1 && s >= wk(-1)) return;
      const mine = shares.filter(x => x.userId === p.userId).filter(x => { const [from, to] = facts[x.projectId - 1]; return s >= wk(from) && s <= add(wk(to), 4); });
      const on = mine.length ? mine[(d + p.userId) % mine.length].projectId : null;
      if (on) booked.push({ userId: p.userId, entryDate: s, workType: "Project", projectId: on, hours: 4.5, notes: "Sample entry" });
      booked.push({ userId: p.userId, entryDate: s, workType: d === 5 ? "Reporting" : d === 1 ? "Admin" : d === 3 && p.userId > 2 ? "Training" : "DepartmentSupport", departmentId: 1 + (d + p.userId) % 3, hours: on ? 3 : 7.5, notes: "Sample entry" });
    });
  }
  const allHours = () => [...booked, ...Object.values(weeks).flatMap(w => w.entries).map(e => ({ ...e, userId: 1 }))];
  // Budgets and shares sized to match those hours, so the pages agree with each other
  facts.forEach((f, i) => {
    const done = sum(allHours().filter(e => e.projectId === i + 1), e => e.hours), scale = done / f[3];
    f[2] = Math.round(f[2] * scale / 10) * 10; f[3] = done;
    shares.filter(s => s.projectId === i + 1).forEach(s => { s.allocatedHours = Math.round(s.allocatedHours * scale / 5) * 5; });
  });

  // ── Project figures ──
  const money = real ? projects.map(p => {
    const k = p.known, left = sum(tasks.filter(t => t.projectId === p.projectId && isOpen(t)).map(view), t => t.remainingHours), done = k.loggedHours || 0;
    return { ...p, projectNumber: p.projectCode, internalOrderNumber: "", startDate: k.start || null, targetEndDate: k.finish || null, status: k.status || "Active", projectFolderUrl: "", lifecycleStage: k.stage || null, projectType: k.type || null,
      startFY: null, endFY: null, projectManagerUserId: k.manager || null, projectManagerName: name(k.manager), budgetHours: k.budgetHours || 0, actualHours: done, remainingHours: (k.budgetHours || 0) - done, taskHoursLeft: left, forecastHours: done + left,
      hoursPercentUsed: k.budgetHours ? Math.round(done / k.budgetHours * 100) : 0, budgetCost: 0, actualCost: 0, linkedCost: 0, internalOrderCost: 0, remainingCost: 0, costPercentUsed: 0, riskLevel: null, riskColour: null, currentMonthUpdated: k.update?.month === monthOf(0).slice(0, 7) };
  }) : projects.map((p, i) => {
    const [s, e, budgetHours, actualHours, budgetCost, actualCost, lifecycleStage, projectType, pm, riskLevel] = facts[i];
    const left = sum(tasks.filter(t => t.projectId === p.projectId && isOpen(t)).map(view), t => t.remainingHours);
    const fy = d => { const y = day(d).getFullYear() - (day(d).getMonth() < 3 ? 1 : 0); return `${y}/${String((y + 1) % 100).padStart(2, "0")}`; };
    return { ...p, projectNumber: p.projectCode, internalOrderNumber: `90000${i + 1}`, startDate: wk(s), targetEndDate: add(wk(e), 4), status: p.status, projectFolderUrl: "",
      lifecycleStage, projectType, startFY: fy(wk(s)), endFY: fy(wk(e)), projectManagerUserId: pm, projectManagerName: name(pm), budgetHours, actualHours,
      remainingHours: budgetHours - actualHours, taskHoursLeft: left, forecastHours: actualHours + left, hoursPercentUsed: Math.round(actualHours / budgetHours * 100),
      budgetCost, actualCost, linkedCost: actualCost, internalOrderCost: 0, remainingCost: budgetCost - actualCost, costPercentUsed: Math.round(actualCost / budgetCost * 100),
      riskLevel, riskColour: { "No risk": "green", "Potential risk": "amber", "At risk": "red" }[riskLevel], currentMonthUpdated: i !== 2 };
  });
  const standing = real ? [] : [[1, "Management", 20], [2, "Personal development", 10], [3, "Health and safety", 5]]
    .map(([userId, label, percentage], i) => ({ standingAllocationId: i + 1, userId, userName: name(userId), label, percentage }));
  const plan = real ? phases.map((f, i) => ({ id: f.phaseId, projectId: f.projectId, name: f.name, start: f.start || null, end: f.end || null, sortOrder: i, members: [], memberDates: [] })) : [[1, 1, "Design", -14, -4, [1, 2]], [2, 1, "Install", -3, 6, [2, 4]], [5, 1, "Handover", 7, 10, [1]],
    [3, 2, "Trials", -8, 6, [1, 4]], [4, 3, "Specification", -20, -12, [2]], [6, 3, "Build", -11, -1, [2, 3]], [7, 4, "Survey", -2, 4, [3]], [8, 4, "Design", 5, 22, [1, 3]]]
    .map(([phaseId, projectId, phaseName, s, e, members], i) => ({ id: phaseId, projectId, name: phaseName, start: wk(s), end: add(wk(e), 4), sortOrder: i, members, memberDates: [] }));
  const load = real ? [] : people.map(p => {
    const lines = shares.filter(s => s.userId === p.userId).map(s => ({ kind: "project", label: projects[s.projectId - 1].projectName, planned: s.allocatedHours,
      actual: Math.round(s.allocatedHours * facts[s.projectId - 1][3] / facts[s.projectId - 1][2]) }));
    standing.filter(s => s.userId === p.userId).forEach(s => lines.push({ kind: "standing", label: s.label, planned: Math.round(16.95 * s.percentage), actual: Math.round(11 * s.percentage) }));
    lines.push({ kind: "worktype", label: "Department support", planned: 0, actual: 90 + p.userId * 35 }, { kind: "leave", label: "Holiday", planned: 195, actual: 112 });
    return { userId: p.userId, userName: p.fullName, availableHours: 1695, elapsedCapacity: 1230, planned: sum(lines, l => l.planned), actual: sum(lines, l => l.actual), lines };
  });

  // ── Costs ────────────────────────────────────────────────
  const costs = real ? [] : [
    [2, "OPEX", "Sample Filters Ltd", 184.5, 4, "13701", "Filter cartridges"], [5, "CAPEX", "Example Drives Co", 4250, 1, null, "Replacement drive, deposit"],
    [9, "OPEX", "Demo Tools", 96.2, 3, "13701", "Hand tools"], [13, "OPEX", "Sample Filters Ltd", 412, 4, "13701", "Pre-filters"],
    [19, "CAPEX", "Placeholder Electrical", 2875, 1, null, "Panel changes"], [34, "OPEX", "Demo Tools", 238.4, 2, "14200", "Thermocouples"],
    [41, "CAPEX", "Example Drives Co", 6100, 1, null, "Drive and gearbox"], [48, "OPEX", "Example Safety Supplies", 319.99, 3, "14200", "Guard switches"],
    [66, "CAPEX", "Placeholder Electrical", 3640, 3, null, "Cell wiring"], [73, "OPEX", "Sample Filters Ltd", 205, 2, "13701", "Oven filters"],
    [95, "CAPEX", "Example Fabrications", 7900, 3, null, "Packing cell frame"], [102, "OPEX", "Demo Tools", 148, 1, "14200", "Fixings"], [128, "CAPEX", "Example Fabrications", 5200, 1, null, "Guarding"]
  ].map(([ago, costType, supplierName, amount, projectId, opex, notes], i) => ({ costReportId: i + 1, costType, requisitionNumber: `REQ-${2000 + i}`, requisitionDate: back(ago), supplierName, amount,
    projectId, projectCode: projects[projectId - 1].projectCode, projectName: projects[projectId - 1].projectName, accountCode: opex, internalAccountNumber: opex ? null : `90000${projectId}`, opexAccountNumber: opex,
    costCentreCode: "CC-100", departmentId: 1, departmentName: "Engineering", createdByUserId: 1, createdByName: me.fullName, notes, createdAt: stamp(back(ago)) }));

  // ── Time off and where people are ────────────────────────
  if (!real) Object.assign(holidays[0], { holidayRequestId: 1, userId: 1, fullName: me.fullName, isHalfDay: false, notes: "" });
  const teamOff = real ? [] : [[2, ahead(9), ahead(12)], [3, back(1), ahead(1)], [4, ahead(20), ahead(24)], [2, back(30), back(28)]]
    .map(([userId, startDate, endDate], i) => ({ holidayRequestId: 10 + i, userId, fullName: name(userId), startDate, endDate, isHalfDay: false, usesExtraHoursWorked: i === 2, status: "Booked", notes: "" }));
  const allOff = () => [...holidays, ...teamOff];
  const where = real ? [] : [[1, "WFH", ahead(2), ahead(2)], [2, "Business", today, today], [4, "Training", ahead(1), ahead(2)], [1, "OnSite", ahead(6), ahead(6)], [3, "WFH", ahead(5), ahead(5)]]
    .map(([userId, presenceType, startDate, endDate], i) => ({ presenceEntryId: i + 1, userId, fullName: name(userId), startDate, endDate, presenceType, notes: "", createdAt: stamp(back(2)) }));
  extraHours.forEach(e => Object.assign(e, { userId: 1, fullName: me.fullName }));

  // ── Priorities ───────────────────────────────────────────
  const month = n => monthOf(n).slice(0, 7);
  const priorities = real ? [] : [
    { title: "Finish the widget line guarding", monthYear: month(0), updates: [["Green", "Layout agreed with Production.", 3]] },
    { title: "Decide on the oven trial recipe", monthYear: month(0), updates: [["Amber", "Waiting for one more set of samples.", 2], ["Green", "First trial done.", 9]] },
    { title: "Close out the packing cell snags", monthYear: month(-1), updates: [["Red", "Over its hours: two snags still open.", 4]] },
    { title: "Refresh the risk assessments", monthYear: month(0), closed: true, updates: [] }
  ].map((p, i) => ({ userPriorityId: i + 1, monthYear: p.monthYear, title: p.title, status: p.closed ? "Closed" : "Open", closingNote: p.closed ? "All signed." : null, createdAt: stamp(back(20)),
    closedAt: p.closed ? stamp(back(1)) : null, updates: p.updates.map(([ragStatus, updateText, ago], j) => ({ userPriorityUpdateId: i * 10 + j, ragStatus, updateText, createdAt: stamp(back(ago)) })) }));
  const priority = b => priorities.find(p => p.userPriorityId === Number(b.userPriorityId ?? b.priorityId ?? b.id)) || oops("Priority not found.");

  // ── Overtime ─────────────────────────────────────────────
  const overtime = real ? [] : [[2, 1, 3, "Pay Hours", "Primary Coating", "Breakdown Maintenance", "Pending"], [4, 2, 2, "Credit Hours", "Mixing", "Planned work", "Pending"],
    [3, 4, 4.5, "Pay Hours", "Warehouse", "Routine Maintenance", "Approved"], [2, 6, 2, "Pay Hours", "Mixing", "Breakdown Maintenance", "Approved"], [4, 8, 6, "Pay Hours", "Primary Coating", "Project Work", "Approved"],
    [2, 10, 1.5, "Credit Hours", "Project", "Project Work", "Approved"], [3, 12, 2, "Pay Hours", "Fibre Forming", "Meeting", "Rejected"], [4, 13, 3.5, "Pay Hours", "Secondary Coating", "Routine Maintenance", "Approved"]]
    .map(([userId, ago, hours, timeType, areaName, activityCategory, status], i) => ({ overtimeEntryId: i + 1, userId, userName: name(userId), salaryNo: `S00${userId}`, workDate: back(ago), hours, reason: "Sample overtime",
      timeType, startDateTime: `${back(ago)}T16:30:00`, endDateTime: `${back(ago)}T${String(16 + Math.floor(hours)).padStart(2, "0")}:30:00`, areaName, chargeCode: "CC-100", activityName: activityCategory, activityCategory,
      hourlyRate: 20, pay: timeType === "Pay Hours" ? hours * 20 : 0, status, approvalType: status === "Approved" ? "Manager" : null, auth: null, rejectionReason: status === "Rejected" ? "Already on the timesheet" : null,
      approvedAt: status === "Approved" ? stamp(back(1)) : null, createdAt: stamp(back(ago)) }));
  const within = (q, f = "workDate") => o => (!q.get("from") || o[f] >= q.get("from")) && (!q.get("to") || o[f] <= q.get("to"));

  // ── Meetings and actions ─────────────────────────────────
  const meetings = real?.meetings || [
    { id: 1, title: "Widget line weekly", meetingDate: `${back(2)}T10:00`, location: "Meeting room 1", projectId: 1, status: "Issued", revision: 0, with: [1, 2, 4], decisions: ["Fit the guarding before the drive."],
      background: "Guarding layout version 2 is in the project folder.", minutes: "## Progress\n- Guarding layout is with Production for comment\n- Drive quotes are in\n\n## Next\n- Agree the install date" },
    { id: 2, title: "Oven trial review", meetingDate: `${today}T14:00`, location: "Teams", projectId: 2, status: "Draft", revision: 0, with: [1, 3], decisions: [], background: "", minutes: "- First trial ran to temperature\n- Two samples to repeat" },
    { id: 3, title: "Department catch-up", meetingDate: `${back(8)}T09:00`, location: "Canteen", projectId: null, status: "Issued", revision: 1, with: [1, 2, 3, 4], decisions: ["Trial a shared tool store."], background: "", minutes: "Round the table." }];
  if (!real) tasks.forEach((t, i) => { t.meetingId = [0, 3, 7].includes(i) ? 1 : [1, 10].includes(i) ? 2 : t.meetingId; });
  const meetingOf = t => meetings.find(m => m.id === t.meetingId);
  const action = t => { const v = view(t), m = meetingOf(t); return { projectId: v.projectId, completedAt: v.completedAt, taskId: v.id, text: v.title, ownerUserId: v.assigneeId, externalOwnerName: null, ownerName: v.assigneeName,
    dueDate: v.dueDate, status: v.status, blockedReason: v.blockedReason, sourceMeetingId: m?.id ?? null, sourceMeetingTitle: m?.title ?? null, sourceMeetingDate: m?.meetingDate ?? v.createdAt.slice(0, 16),
    latestComment: null, noMyTasks: false, overdue: v.overdue, canEdit: true, priority: v.priority, withName: v.withName, chaseCount: v.chaseCount, chaseDue: v.chaseDue, handedOffAt: v.handedOffAt, nextChaseDate: v.nextChaseDate,
    estHours: v.estHours, loggedHours: v.loggedHours, remainingHours: v.remainingHours, forecastHours: v.forecastHours, varianceHours: v.varianceHours, variancePct: v.variancePct, estimateState: v.estimateState }; };
  const onBoard = t => (t.projectId || t.meetingId) && t.status !== "Cancelled";
  const listed = m => { const a = tasks.filter(t => t.meetingId === m.id); return { id: m.id, title: m.title, meetingDate: m.meetingDate, location: m.location, status: m.status, revision: m.revision, projectId: m.projectId,
    projectName: projects[m.projectId - 1]?.projectName || null, attendeeCount: m.with.length, openActions: a.filter(isOpen).length, totalActions: a.length, emailDraftGeneratedAt: null }; };
  const notes = real ? {} : { 1: [{ id: 1, projectId: 1, meetingId: 1, meetingTitle: "Widget line weekly", title: "Drive options", body: "Two suppliers can meet the dates.", links: [], source: "Manual", createdByName: me.fullName, createdAt: stamp(back(3)), canEdit: true }] };
  const detail = m => ({ carried: [], notes: (notes[m.projectId] || []).filter(n => n.meetingId === m.id), carriedFrozen: m.status === "Issued",
    meeting: { id: m.id, title: m.title, meetingDate: m.meetingDate, location: m.location, minutes: m.minutes, background: m.background, status: m.status, revision: m.revision, projectId: m.projectId,
      projectName: projects[m.projectId - 1]?.projectName || null, projectFolderUrl: null, phaseId: null, phaseName: null, createdByName: me.fullName, createdAt: stamp(m.meetingDate.slice(0, 10)), updatedAt: null,
      issuedAt: m.status === "Issued" ? stamp(m.meetingDate.slice(0, 10)) : null, issuedByName: m.status === "Issued" ? me.fullName : null, emailDraftGeneratedAt: null, emailDraftGeneratedByName: null, pdfFile: null, canEdit: true },
    attendees: m.with.map((u, i) => ({ id: i + 1, userId: u, name: name(u), externalName: null, externalEmail: null, email: "someone@example.com", attendance: !real && i === 2 ? "Apologies" : "Attended" })),
    decisions: m.decisions, revisions: [], actions: tasks.filter(t => t.meetingId === m.id).map(view).map(v => ({ id: v.id, text: v.title, ownerUserId: v.assigneeId, ownerName: v.assigneeName, withName: v.withName, externalOwnerName: null,
      dueDate: v.dueDate, estHours: v.estHours, status: v.status, blockedReason: v.blockedReason, overdue: v.overdue, isDraft: false, noMyTasks: false })) });
  const changeAction = (t, b) => {
    const now = String(b.do || "").toLowerCase();
    if (now === "close") setStatus(t, "Done");
    else if (now === "status") setStatus(t, b.status, b.text);
    else if (now === "redate") { say(t, `Due: ${t.dueDate || "none"} → ${b.dueDate || "none"}`); t.dueDate = b.dueDate || null; }
    else if (now === "reassign") { say(t, `Owner: ${name(t.assigneeId)} → ${name(b.ownerUserId) || b.externalOwnerName}`); t.assigneeId = b.ownerUserId || t.assigneeId; }
    else if (now === "comment") say(t, b.text, false);
    else oops("This isn't part of the offline preview.");
    return { success: true, message: "Action updated (preview only).", action: action(t) };
  };
  const task = n => tasks.find(t => t.id === Number(n)) || oops("Action not found.");

  // ── Week planner ─────────────────────────────────────────
  const at = (d, h) => `${d}T${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round(h % 1 * 60)).padStart(2, "0")}`;
  const blocks = [];
  const clock = s => Number(s.slice(0, 2)) + Number(s.slice(3)) / 60;
  if (real) real.plan.forEach(b => blocks.push({ id: id(), task: tasks[b.task], day: b.day, s: clock(b.from), e: clock(b.to), pinned: true }));
  else for (const n of [0, 1]) [[0, 0, 8, 10], [1, 1, 8.5, 11], [1, 3, 13, 15], [2, 2, 9, 10.5], [3, 1, 8, 10], [3, 5, 13, 13.5], [4, 6, 10, 11]].forEach(([d, t, s, e]) => blocks.push({ id: id(), task: tasks[t], day: add(wk(n), d), s, e, pinned: t === 1 }));
  const plannerWeek = q => {
    const start = monday(q.get("start") || today), days = [0, 1, 2, 3, 4].map(i => add(start, i)), now = `${today}T${new Date().toTimeString().slice(0, 5)}`;
    const off = d => bankHolidays.find(b => b.holidayDate === d)?.holidayName || (allOff().some(h => h.userId === 1 && d >= h.startDate && d <= h.endDate) ? "Holiday" : null);
    const mine = blocks.filter(b => days.includes(b.day) && !off(b.day)), busy = (real ? [] : days).filter(d => !off(d)).filter((_, i) => i % 2 === 0).map((d, i) => ({ id: 900 + i, start: at(d, 11), end: at(d, 12), label: "Team meeting", source: "Outlook",
      loggedHours: null, taskId: null, projectId: null, departmentId: null, workType: null, hours: 1, loggedTo: null, allocatedTo: null }));
    const planned = t => sum(blocks.filter(b => b.task === t && at(b.day, b.s) > now), b => b.e - b.s);
    const tray = tasks.filter(t => t.assigneeId === 1 && isOpen(t) && t.status !== "WithOthers").map(view).map(v => ({ taskId: v.id, title: v.title, projectId: v.projectId, forName: v.projectName || (v.departmentName ? `Dept: ${v.departmentName}` : v.workType),
      status: v.status, startDate: null, dueDate: v.dueDate, overdue: v.overdue, estHours: v.estHours, remainingHours: v.remainingHours, loggedHours: v.loggedHours, plannedHours: planned(tasks.find(t => t.id === v.id)), meetingHours: 0, defaultHours: 1 }))
      .map(t => ({ ...t, toPlan: Math.max(0, (t.remainingHours || 0) - t.plannedHours) })).filter(t => t.toPlan > 0);
    const free = days.filter(d => !off(d)).length * 7.5, demand = sum(mine, b => b.e - b.s) + busy.length;
    const state = b => at(b.day, b.e) <= now ? "missed" : at(b.day, b.s) <= now ? "now" : "planned";
    return { start, now, readOnly: false, personName: null, reflow: [], catchUp: [], meetingsToLog: [], busy, meetingTasks: [], tray, dayStart: "08:00", dayEnd: "16:30",
      capacity: { personId: 1, weekStart: start, projectHours: 0, projects: [], plannedHours: demand - busy.length, busyHours: busy.length, availableHours: free, demandHours: demand, over: demand > free, shortBy: Math.max(0, demand - free) },
      taskBlocks: Object.fromEntries([...new Set(mine.map(b => b.task))].map(t => [t.id, blocks.filter(b => b.task === t).map(b => ({ id: b.id, start: at(b.day, b.s), end: at(b.day, b.e), hours: b.e - b.s, loggedHours: null, state: state(b) }))])),
      days: days.map(d => ({ date: d, working: !off(d), availableHours: off(d) ? 0 : 7.5, plannedHours: sum(mine.filter(b => b.day === d), b => b.e - b.s), busyHours: busy.filter(b => b.start.startsWith(d)).length,
        off: off(d) ? [{ start: at(d, 8), end: at(d, 16.5), label: off(d), kind: off(d) === "Holiday" ? "holiday" : "bank" }] : [{ start: at(d, 12.5), end: at(d, 13), label: "Lunch", kind: "lunch" }],
        dueCount: tasks.filter(t => t.assigneeId === 1 && isOpen(t) && t.dueDate === d).length })),
      blocks: mine.map(b => { const v = view(b.task), all = blocks.filter(x => x.task === b.task); return { part: all.indexOf(b) + 1, parts: all.length, id: b.id, taskId: v.id, title: v.title, projectId: v.projectId, forName: v.projectName || v.departmentName || v.workType,
        start: at(b.day, b.s), end: at(b.day, b.e), hours: b.e - b.s, status: state(b) === "missed" ? "Missed" : "Planned", pinned: b.pinned, loggedHours: null, taskStatus: v.status, dueDate: v.dueDate, afterDue: !!v.dueDate && b.day > v.dueDate, startDate: null, beforeStart: false,
        past: state(b) === "missed", estHours: v.estHours, remainingHours: v.remainingHours, taskLoggedHours: v.loggedHours, phaseName: v.phaseName, outsidePhase: false }; }) };
  };

  // ── Team overview ────────────────────────────────────────
  const teamOverview = q => ({ today, from: q.get("from"), to: q.get("to"), canEdit: true, projectsWithoutDates: 0,
    people: people.map(p => ({ id: p.userId, name: p.fullName, weeklyHours: 37.5, daysPerWeek: 5 })),
    projects: money.map(p => ({ id: p.projectId, code: p.projectCode, name: p.projectName, start: p.startDate, end: p.targetEndDate, stage: p.lifecycleStage, status: p.projectId === 3 ? "On Hold" : "Active",
      team: shares.filter(s => s.projectId === p.projectId).map(s => s.userId), canEdit: true, phases: plan.filter(f => f.projectId === p.projectId), forecastEnd: p.projectId === 2 ? add(p.targetEndDate, 21) : null })),
    actuals: group(allHours().filter(e => e.projectId), e => `${e.userId}|${e.projectId}|${monday(e.entryDate)}`, e => e.hours).map(([k, hours]) => { const [u, p, w] = k.split("|"); return { personId: +u, projectId: +p, weekStart: w, hours }; }).sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
    holidays: allOff().map(o => ({ personId: o.userId, start: o.startDate, end: o.endDate, isHalfDay: false })) });
  const capacity = () => {
    const out = [], budgets = shares.filter(s => s.projectId !== 3).map(s => {
      const p = money[s.projectId - 1], remaining = Math.round(s.allocatedHours * (1 - p.actualHours / p.budgetHours)), weeksLeft = facts[s.projectId - 1][1] + 1, perWeek = +(remaining / weeksLeft).toFixed(1);
      return { personId: s.userId, projectId: s.projectId, phaseId: null, phaseName: null, budget: s.allocatedHours, booked: s.allocatedHours - remaining, remaining, overrun: 0, thisWeek: perWeek, thisWeekLeft: perWeek, weeksLeft, pastEnd: false,
        estimateAsOf: null, perWeekAfter: perWeek, weekly: Object.fromEntries(Array.from({ length: weeksLeft }, (_, i) => [wk(i), perWeek])) };
    });
    people.forEach(p => { for (let i = 0; i < 10; i++) {
      const on = budgets.filter(b => b.personId === p.userId && b.weekly[wk(i)]).map(b => ({ projectId: b.projectId, code: projects[b.projectId - 1].projectCode, name: projects[b.projectId - 1].projectName, hours: b.weekly[wk(i)] }));
      const projectHours = sum(on, x => x.hours), plannedHours = p.userId === 2 && i === 3 ? 34 : 14 + p.userId * 3, demandHours = +(projectHours + plannedHours + 3).toFixed(1);
      const free = [0, 1, 2, 3, 4].filter(d => { const x = add(wk(i), d); return !bankHolidays.some(b => b.holidayDate === x) && !allOff().some(h => h.userId === p.userId && x >= h.startDate && x <= h.endDate); }).length * 7.5;
      out.push({ personId: p.userId, weekStart: wk(i), projectHours, projects: on, plannedHours, busyHours: 3, availableHours: free, demandHours, over: demandHours > free, shortBy: +Math.max(0, demandHours - free).toFixed(1) });
    } });
    const short = people.map(p => [p, out.filter(w => w.personId === p.userId && w.over && w.weekStart < wk(8))]).filter(x => x[1].length);
    return { today, maxWeeklyHours: 25, weeks: out, budgets, risks: [
      { kind: "overrun", level: "info", personId: 2, projectId: 3, code: "DEMO-3", name: projects[2].projectName, hours: 26, remaining: 0, weeks: 0, firstWeek: null, estimate: false },
      ...short.map(([p, w]) => ({ kind: "capacity", level: "medium", personId: p.userId, projectId: null, code: null, name: null, hours: Math.max(...w.map(x => x.shortBy)), remaining: 0, weeks: w.length, firstWeek: w[0].weekStart, estimate: false }))].reverse() };
  };
  const phaseView = n => { const p = money[n - 1], on = shares.filter(s => s.projectId === n).map(s => s.userId); return {
    project: { id: n, code: p.projectCode, name: p.projectName, status: p.status, start: p.startDate, end: p.targetEndDate, startFY: p.startFY, endFY: p.endFY, datesSetByPhases: true }, canEdit: true, phaseHours: true, memberDates: true,
    phases: plan.filter(f => f.projectId === n).map(f => ({ id: f.id, name: f.name, start: f.start, end: f.end, sortOrder: f.sortOrder, notes: null, members: f.members.map(u => ({ id: u, name: name(u), hours: 40, start: null, end: null })) })),
    people: people.map(u => ({ id: u.userId, name: u.fullName, allocated: on.includes(u.userId) })) }; };
  const estimate = n => { const p = money[n - 1]; return { project: { id: n, code: p.projectCode, name: p.projectName, start: p.startDate, end: p.targetEndDate, forecastEnd: null, ended: p.targetEndDate < today, budgetHours: p.budgetHours },
    canEdit: true, today, maxWeeklyHours: 25, history: [], people: shares.filter(s => s.projectId === n).map(s => { const done = Math.round(s.allocatedHours * p.actualHours / p.budgetHours); return { id: s.userId, name: s.userName, planned: s.allocatedHours,
      phaseHours: 40, booked: done, estimate: null, weeksLeft: 8, thisWeek: 3, perWeek: +(Math.max(0, s.allocatedHours - done) / 8).toFixed(1), pastEnd: p.targetEndDate < today }; }) }; };

  // ── Dashboard ────────────────────────────────────────────
  const inRange = q => { const u = Number(q.get("userId")) || 0; return e => e.entryDate >= q.get("from") && e.entryDate <= q.get("to") && (!u || e.userId === u); };
  const deptName = n => departments.find(d => d.departmentId === n)?.departmentName || "Other";
  const dashboard = q => {
    const list = allHours().filter(inRange(q)), spend = costs.filter(within(q, "requisitionDate")), totalWorked = sum(list, e => e.hours), of = t => list.filter(e => e.workType === t);
    const hours = Object.fromEntries(Object.entries(TYPES).map(([t, k]) => [k, sum(of(t), e => e.hours)])), pct = n => totalWorked ? +(n / totalWorked * 100).toFixed(1) : 0;
    const split = (l, key, field) => group(l, key, x => x[field]).map(([a, b]) => [a, +b.toFixed(2)]);
    const byP = split(of("Project"), e => projects[e.projectId - 1].projectName, "hours"), byD = split(of("DepartmentSupport"), e => deptName(e.departmentId), "hours"), byS = split(spend, c => c.supplierName, "amount");
    const totalCost = sum(spend, c => c.amount), capexTotal = sum(spend.filter(c => c.costType === "CAPEX"), c => c.amount), off = allOff().filter(o => o.endDate >= q.get("from") && o.startDate <= q.get("to"));
    return { from: q.get("from"), to: q.get("to"), totalWorked, totalAllocated: totalWorked, utilisationPct: 96, ...hours, projectPct: pct(hours.projectHours), supportPct: pct(hours.supportHours), targetUtilisation: 60,
      projectSplit: byP.map(([n, h]) => ({ name: n, hours: h })), departmentSplit: byD.map(([n, h]) => ({ name: n, hours: h })), weeklyTrend: [],
      perPerson: people.map(p => { const l = list.filter(e => e.userId === p.userId); return { fullName: p.fullName, worked: sum(l, e => e.hours), project: sum(l.filter(e => e.workType === "Project"), e => e.hours), support: sum(l.filter(e => e.workType === "DepartmentSupport"), e => e.hours) }; }).filter(p => p.worked),
      totalCost, capexTotal, opexTotal: totalCost - capexTotal, acct13701: sum(spend.filter(c => c.accountCode === "13701"), c => c.amount), bySupplier: byS.map(([n, a]) => ({ name: n, amount: a })), byProject: [],
      byAccount: split(spend, c => c.accountCode || c.internalAccountNumber, "amount").map(([code, amount]) => ({ code, amount })),
      costTrend: [-5, -4, -3, -2, -1, 0].map(n => ({ month: day(monthOf(n)).toLocaleDateString("en-GB", { month: "short", year: "2-digit" }), amount: sum(costs.filter(c => c.requisitionDate.startsWith(month(n))), c => c.amount) })),
      costCount: spend.length, holidayCount: off.length, holidays: off, extraHoursBalance: sum(extraHours, e => e.hours), extraHours,
      insights: { utilisation: `${totalWorked}h worked in this period.`, projectSplit: `${pct(hours.projectHours)}% of time went on projects.`, topProject: byP[0] && `Most project time: ${byP[0][0]} (${byP[0][1]}h).`, topSupport: byD[0] && `Most support time: ${byD[0][0]} (${byD[0][1]}h).`,
        topSupplier: byS[0] && `Highest spend: ${byS[0][0]}.`, capexVsOpex: totalCost ? `CAPEX is ${Math.round(capexTotal / totalCost * 100)}% of spend.` : null, holidayMsg: `${off.length} holiday booking(s) in this period.` } };
  };

  const users = people.map(p => ({ username: p.fullName.toLowerCase().replace(" ", "."), email: "someone@example.com", departmentId: 1, workingPatternId: 1, isActive: true, createdAt: stamp(back(200)), roles: ["User"], ...p }));
  const groups = [{ departmentHolidayCapId: 1, holidayGroupName: "Process Development", maxPeopleOff: 2, isActive: true, members: users, userIds: users.map(u => u.userId) }];
  const patterns = [["Standard (Mon–Fri)", 37.5, true], ["Four days (Mon–Thu)", 30, false]].map(([patternName, weeklyHours, friday], i) => ({ workingPatternId: i + 1, patternName, weeklyHours, monday: true, tuesday: true, wednesday: true, thursday: true, friday, saturday: false, sunday: false, isDefault: !i, isActive: true }));
  const ok = message => ({ success: true, message: `${message} (preview only).` });

  // ── The My Work board: diary, risks, focus and the facts for Copilot ──
  const month0 = today.slice(0, 7), said = {};
  const known = p => (real ? projects[p.projectId - 1].known.update : null) || (real ? null : { month: month0, progress: "On plan. Layout agreed.", planned: "Start the install.", submitted: true });
  const updatesOf = p => { const l = Object.values(said[p.projectId] || {}), k = known(p); return (k && !l.some(u => u.month === k.month) ? [...l, k] : l).sort((a, b) => b.month.localeCompare(a.month)); };
  const saidOn = p => updatesOf(p)[0] || null;
  const diary = real ? {} : {
    [today]: { text: "Drive supplier phoned: Alex Example has the revised price and it should be here on Friday.\nSample oven trial write-up 1.5h, then 30 mins admin.\nNote: canteen is closed next week.", log: [] },
    [back(1)]: { text: "Trial recipe agreed with Production. Second run looks better than the first.", log: ["Oven trial recipe agreed"] }
  };
  const focus = real ? {} : { [today]: [{ label: "Oven trial", text: "Finish the write-up" }, { label: "Widget line", text: "Get comments back on the guarding layout" }, { label: "Packing cell", text: "Check the floor markings" }] };
  const risks = real ? [] : [
    { id: 1, title: "Replacement drive may arrive late", rating: "Red", projectId: 1, note: "No firm delivery date yet. Asking a second supplier for stock.", closed: false },
    { id: 2, title: "Oven trial needs a second shift", rating: "Amber", projectId: 2, note: "Production can only release the oven on two mornings.", closed: false },
    { id: 3, title: "Only one person trained on the new cell", rating: "Green", projectId: null, note: null, closed: false }];
  const proj = n => projects.find(p => p.projectId === n)?.projectName || null;
  const openRisks = () => risks.filter(r => !r.closed).sort((a, b) => ["Red", "Amber", "Green"].indexOf(a.rating) - ["Red", "Amber", "Green"].indexOf(b.rating)).map(r => ({ ...r, projectName: proj(r.projectId) }));
  const isDone = p => money[p.projectId - 1].status === "Complete";
  // Marked Complete, and still going in these dates (WorkBoard.cs, Finished)
  const finishedIn = (p, from, to) => { const has = d => !!d && d >= from && d <= to; return isDone(p) && (has(finishOf(p.projectId)) || allHours().some(e => e.projectId === p.projectId && has(e.entryDate)) || updatesOf(p).some(u => has(u.on))
    || tasks.some(t => t.projectId === p.projectId && t.status === "Done" && has((t.completedAt || "").slice(0, 10)))); };
  const finishOf = n => money[n - 1].targetEndDate;
  const coming = days => { const to = add(today, days); return [
    ...meetings.filter(m => m.with.includes(1)).map(m => ({ date: m.meetingDate.slice(0, 10), time: m.meetingDate.slice(11, 16), title: m.title, kind: "Meeting", id: m.id })),
    ...holidays.map(h => ({ date: h.startDate, time: null, title: "Your holiday", kind: "Holiday", id: null })),
    ...bankHolidays.map(b => ({ date: b.holidayDate, time: null, title: b.holidayName, kind: "BankHoliday", id: null })),
    ...projects.filter(p => !isDone(p)).map(p => ({ date: finishOf(p.projectId), time: null, title: `${p.projectName}: planned finish`, kind: "Project", id: p.projectId }))
  ].filter(c => c.date && c.date >= today && c.date <= to).sort((a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || "")); };
  const mineOrGiven = t => t.assigneeId === 1 || t.assignedById === 1;
  function workBoard() {
    const given = tasks.filter(t => t.assignedById === 1 && t.assigneeId !== 1).map(view).filter(isOpen), day = Object.keys(focus).sort().pop();
    return { today, focus: day ? { date: day, items: focus[day] } : null, risks: openRisks(), comingUp: coming(42).slice(0, 12),
      team: people.filter(p => given.some(t => t.assigneeId === p.userId)).map(p => { const l = given.filter(t => t.assigneeId === p.userId); return { userId: p.userId, name: p.fullName, open: l.length,
        overdue: l.filter(t => t.overdue).length, pushedBack: l.filter(t => t.accepted === false).length, ask: l.slice(0, 4).map(t => ({ id: t.id, title: t.title, dueDate: t.dueDate, overdue: t.overdue, pushedBack: t.accepted === false })) }; }) };
  }
  const news = c => !(c.isSystem && c.text.includes("→ Done"));   // finished tasks are listed as finished
  const on = (at, d) => (at || "").slice(0, 10) === d;
  // My timesheet lines, and my working days before today with no notes or no hours
  const myTime = (from, to) => Object.values(weeks).flatMap(w => w.entries).filter(e => e.entryDate >= from && e.entryDate <= to).sort((a, b) => a.entryDate.localeCompare(b.entryDate)).map(e => ({ date: e.entryDate,
    what: proj(e.projectId) || (e.workType === "DepartmentSupport" ? `Department support: ${departments.find(x => x.departmentId === e.departmentId)?.departmentName || "?"}` : e.workType), projectId: e.projectId, departmentId: e.departmentId, workType: e.workType, hours: e.hours, notes: e.notes }));
  function gaps(from, to) {
    const noNotes = [], noHours = [], has = new Set(myTime(from, to).map(l => l.date));
    for (let s = from; s <= to && s < today; s = add(s, 1)) {
      if ([0, 6].includes(day(s).getDay()) || bankHolidays.some(b => b.holidayDate === s) || holidays.some(h => h.startDate <= s && (h.endDate || h.startDate) >= s && !h.isHalfDay)) continue;
      if (!diary[s]?.text && !diary[s]?.log.length) noNotes.push(s);
      if (!has.has(s)) noHours.push(s);
    }
    return { noNotes, noHours };
  }
  function diaryTime(d, b) {
    const w = weeks[monday(d)] ||= { submitted: false, submittedAt: null, entries: [] }, lines = myTime(d, d), what = proj(b.projectId) || b.workType || "Department support";
    const workType = b.projectId ? "Project" : b.departmentId ? "DepartmentSupport" : b.workType;
    if (w.submitted) oops("That week's timesheet is submitted. Reopen it on the Timesheets page before logging more time.");
    if (!(b.hours > 0) || b.hours > 15) oops("Enter the hours to log.");
    if (lines.some(l => l.workType === workType && l.projectId === (b.projectId || null) && l.departmentId === (b.departmentId || null) && l.hours === b.hours && (l.notes || "") === (b.notes || ""))) oops(`${b.hours}h to ${what} is already on the timesheet for that day, with the same note.`);
    w.entries.push({ entryDate: d, hours: b.hours, notes: b.notes || null, workType, projectId: b.projectId || null, departmentId: b.departmentId || null, taskId: null });
    return ok(`Added ${b.hours}h to ${what}. You have ${sum(lines, l => l.hours) + b.hours}h on the timesheet that day.`);
  }
  function diaryDay(d) {
    const all = tasks.filter(mineOrGiven).map(view), row = t => ({ id: t.id, title: t.title, projectName: t.projectName, person: t.assigneeId === 1 ? null : t.assigneeName });
    const done = all.filter(t => t.status === "Done" && on(t.completedAt, d)), hrs = Object.values(weeks).flatMap(w => w.entries).filter(e => e.entryDate === d);
    const days = [...new Set([today, d, ...Object.keys(diary).filter(k => diary[k].text || diary[k].log.length), ...all.filter(t => t.completedAt).map(t => t.completedAt.slice(0, 10))])].sort().reverse();
    return { date: d, today, text: diary[d]?.text || null, log: diary[d]?.log || [], done: done.map(row), projectUpdates: projects.map(p => [p, saidOn(p)]).filter(([, u]) => u?.on === d).map(([p, u]) => ({ projectName: p.projectName, text: u.progress })),
      meetings: meetings.filter(m => m.with.includes(1) && on(m.meetingDate, d)).map(m => ({ id: m.id, title: m.title, time: m.meetingDate.slice(11, 16) })),
      updates: tasks.flatMap(t => (comments[t.id] || []).filter(c => c.userName === me.fullName && news(c) && on(c.createdAt, d)).map(c => ({ id: t.id, title: t.title, text: c.text }))),
      added: all.filter(t => !t.addedUnknown && on(t.createdAt, d) && !done.includes(t)).map(row), lines: myTime(d, d), hours: sum(hrs, e => e.hours), submitted: !!weeks[monday(d)]?.submitted, ...gaps(`${d.slice(0, 7)}-01`, ymd(new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0))), time: group(hrs, e => proj(e.projectId) || e.workType, e => e.hours).map(([what, hours]) => ({ what, hours })),
      days: days.map(x => ({ date: x, notes: !!(diary[x]?.text || diary[x]?.log.length), done: all.filter(t => t.assigneeId === 1 && t.status === "Done" && on(t.completedAt, x)).length })) };
  }
  // What CopilotFacts.cs adds when it's ticked
  function more4Copilot(include, { from, to, who, pid, ps, some, all, onePerson }) {
    const has = k => include.includes(k), ids = ps.map(p => p.projectId), within = d => d >= from && d <= to, r2 = n => Math.round(n * 100) / 100;
    const days = Math.round((day(to) - day(from)) / 864e5) + 1, before = add(from, -days), beforeTo = add(from, -1);
    const what = e => e.projectId ? proj(e.projectId) || "Unknown project" : e.workType === "DepartmentSupport" ? "Department support" : e.workType;
    const spend = l => ({ total: r2(sum(l, c => c.amount)), capex: r2(sum(l.filter(c => c.costType === "CAPEX"), c => c.amount)), opex: r2(sum(l.filter(c => c.costType === "OPEX"), c => c.amount)), lines: l.length,
      suppliers: group(l, c => c.supplierName, c => c.amount).slice(0, 5).map(([n, amount]) => ({ name: n, amount: r2(amount) })) });
    const out = { timesheets: null, projects: null, costs: null, team: null };
    if (has("timesheets")) {
      const rows = allHours().filter(e => (pid || e.userId === who) && (!some || some.includes(e.projectId)) && e.entryDate >= before && e.entryDate <= to), now = rows.filter(e => within(e.entryDate)), was = rows.filter(e => e.entryDate < from);
      const a = new Map(group(now, what, e => e.hours)), b = new Map(group(was, what, e => e.hours)), notes = now.filter(e => e.notes).sort((x, y) => x.entryDate.localeCompare(y.entryDate));
      out.timesheets = { everyone: !!pid, before, beforeTo, total: r2(sum(now, e => e.hours)), totalBefore: r2(sum(was, e => e.hours)),
        lines: [...new Set([...a.keys(), ...b.keys()])].map(k => ({ what: k, hours: r2(a.get(k) || 0), before: r2(b.get(k) || 0) })), people: pid ? group(now, e => name(e.userId), e => e.hours).map(([person, hours]) => ({ person, hours })) : null,
        notes: notes.slice(-200).map(e => ({ date: e.entryDate, person: pid ? name(e.userId) : null, what: what(e), hours: e.hours, text: e.notes })), notesLeftOut: Math.max(0, notes.length - 200) };
    }
    if (has("projects")) out.projects = ps.map(p => { const m = money[p.projectId - 1]; return { projectId: p.projectId, start: m.startDate, target: m.targetEndDate, budgetHours: m.budgetHours, bookedHours: r2(m.actualHours), hoursLeft: r2(m.taskHoursLeft), forecastHours: r2(m.forecastHours),
      phases: plan.filter(f => f.projectId === p.projectId).sort((x, y) => (x.start || "").localeCompare(y.start || "")).map(f => ({ name: f.name, start: f.start, end: f.end })),
      decisions: meetings.filter(x => x.projectId === p.projectId && x.status === "Issued" && within(x.meetingDate.slice(0, 10))).flatMap(x => (x.decisions || []).map(text => ({ date: x.meetingDate.slice(0, 10), text }))) }; });
    if (has("costs") && !real) out.costs = { projects: ps.map(p => ({ projectId: p.projectId, budget: money[p.projectId - 1].budgetCost, spent: money[p.projectId - 1].actualCost, period: spend(costs.filter(c => c.projectId === p.projectId && within(c.requisitionDate))) })),
      elsewhere: all ? spend(costs.filter(c => !ids.includes(c.projectId) && within(c.requisitionDate))) : null };
    if (has("team") && !real) { const plans = capacity().weeks; out.team = people.filter(p => onePerson ? p.userId === who : !some || shares.some(s => s.userId === p.userId && some.includes(s.projectId))).map(p => {
      const e = allHours().filter(x => x.userId === p.userId && within(x.entryDate)), w = plans.filter(x => x.personId === p.userId).slice(0, 8);
      return { person: p.fullName, booked: r2(sum(e, x => x.hours)), onProjects: r2(sum(e.filter(x => x.projectId), x => x.hours)), weeks: w.map(x => ({ week: x.weekStart, planned: x.demandHours, available: x.availableHours, over: x.over })),
        work: group(w.flatMap(x => x.projects), x => x.name, x => x.hours).map(([n, hours]) => ({ name: n, hours: r2(hours) })) }; }); }
    return out;
  }

  function facts4Copilot(q) {
    const from = q.get("from"), to = q.get("to"), who = Number(q.get("personId")) || null, pid = Number(q.get("projectId")) || null;
    const picked = pid ? [pid] : who ? null : (q.get("projectIds") || "").split(",").map(Number).filter(Boolean), some = picked?.length ? picked : null, include = (q.get("include") || "").split(",");
    const within = at => (at || "").slice(0, 10) >= from && (at || "").slice(0, 10) <= to;
    const list = tasks.filter(t => some ? some.includes(t.projectId) : who ? t.assigneeId === who : mineOrGiven(t) || (comments[t.id] || []).some(c => c.userName === me.fullName && within(c.createdAt))).map(view).filter(t => t.status !== "Cancelled" && (t.status !== "Done" || within(t.completedAt)));
    const ps = projects.filter(p => !some && isDone(p) ? !!q.get("finishedFrom") && !who && finishedIn(p, q.get("finishedFrom"), to) : some ? some.includes(p.projectId) : who ? list.some(t => t.projectId === p.projectId) || money[p.projectId - 1].projectManagerUserId === who : real || q.get("scope") === "all" || money[p.projectId - 1].projectManagerUserId === 1 || shares.some(s => s.userId === 1 && s.projectId === p.projectId) || list.some(t => t.projectId === p.projectId));
    return { more: more4Copilot(include, { from, to, who: who || 1, pid, ps, some, all: q.get("scope") === "all" && !some && !who, onePerson: !!who }), logged: who ? [] : myTime(from, to), ...(who ? { noNotes: [], noHours: [] } : gaps(from, to)), today, from, to, me: me.fullName, person: name(who || 1), people: people.map(p => p.fullName),
      projects: ps.map(p => ({ projectId: p.projectId, name: p.projectName, lead: name(money[p.projectId - 1].projectManagerUserId), stage: money[p.projectId - 1].lifecycleStage, status: money[p.projectId - 1].status, finished: isDone(p), finish: finishOf(p.projectId), finishPassed: !isDone(p) && !!finishOf(p.projectId) && finishOf(p.projectId) < today,
        hours: sum(Object.values(weeks).flatMap(w => w.entries).filter(e => !who && e.projectId === p.projectId && within(e.entryDate)), e => e.hours), canUpdate: true, update: saidOn(p) && { ...saidOn(p), changed: !!saidOn(p).on && within(saidOn(p).on) }, updates: updatesOf(p).slice(0, 4) })),
      tasks: list.map(t => ({ id: t.id, title: t.title, person: t.assigneeName, projectName: t.projectName, priority: t.priority, status: t.status, dueDate: t.dueDate, overdue: t.overdue, doneOn: t.status === "Done" ? t.completedAt.slice(0, 10) : null,
        added: !t.addedUnknown && within(t.createdAt), blockedReason: t.blockedReason, with: t.status === "WithOthers" ? t.withName : null, chase: t.nextChaseDate, updates: (comments[t.id] || []).filter(c => news(c) && within(c.createdAt)).map(c => ({ date: c.createdAt.slice(0, 10), by: c.userName, text: c.text })) })),
      ...(() => { const team = q.get("teamTasks") === "true" && !who ? tasks.map(view).filter(t => ps.some(p => p.projectId === t.projectId) && !list.some(x => x.id === t.id)) : [], row = t => ({ title: t.title, person: t.assigneeName, projectName: t.projectName });
        return { teamDone: team.filter(t => t.status === "Done" && within(t.completedAt)).map(t => ({ ...row(t), doneOn: t.completedAt.slice(0, 10) })), teamOpen: team.filter(isOpen).map(t => ({ ...row(t), priority: t.priority, status: t.status, dueDate: t.dueDate, overdue: t.overdue })) }; })(),
      risks: openRisks().filter(r => some ? some.includes(r.projectId) : who ? ps.some(p => p.projectId === r.projectId) : true),
      diary: Object.keys(diary).filter(d => d >= from && d <= to && (diary[d].text || diary[d].log.length)).sort().map(d => ({ date: d, ...diary[d] })), comingUp: who || some ? [] : coming(14) };
  }

  return [
    ["POST", "/api/projects/updates/save", (_, b) => { (said[b.projectId] ||= {})[b.monthYear] = { month: b.monthYear, progress: b.updateText, planned: b.plannedText, submitted: b.isSubmitted, on: today }; return ok("Draft saved"); }],
    ["GET", "/api/users", () => users], ["GET", "/api/admin/users", () => users],
    ["GET", "/api/admin/users/:id", ([n]) => ({ ...users[n - 1], salaryNumber: `S00${n}`, hourlyRate: 20 })],
    ["GET", "/api/admin/roles", () => ["Admin", "Manager", "User"].map((roleName, i) => ({ roleId: i + 1, roleName }))],
    ["GET", "/api/working-patterns", () => patterns],
    ["GET", "/api/admin/overview", () => ({ apiInfo: { status: "ok", api: "Offline preview" }, users, groups, unassignedUsers: [] })],
    ["GET", "/api/admin/audit-log", () => ({ total: 0, rows: [] })],
    ["GET", "/api/admin/features", () => ({ features: [["MyTasks", "My Tasks"], ["Planner", "Week planner"], ["Meetings", "Meetings"]].map(([key, n]) => ({ key, name: n, description: `${n} for the people ticked`, defaultOn: false, enabledCount: users.length, overrideCount: users.length })),
      users: users.map(u => ({ userId: u.userId, fullName: u.fullName, username: u.username, overrides: { MyTasks: true, Planner: true, Meetings: true } })) })],
    ["GET", "/api/settings/target-utilisation", () => ({ targetUtilisation: 60 })],
    ["GET", "/api/standing-allocations", () => standing],

    ["GET", "/api/dashboard/overview", (_, __, q) => dashboard(q)],
    ["GET", "/api/timesheets/support-breakdown", (_, __, q) => { const l = allHours().filter(inRange(q)).filter(e => e.workType === "DepartmentSupport"); return { totalSupportHours: sum(l, e => e.hours), bySubCategory: [{ subCategory: "Problem solving", hours: sum(l, e => e.hours) }],
      byDeptAndCategory: departments.map(d => ({ department: d.departmentName, subCategory: "Problem solving", hours: sum(l.filter(e => e.departmentId === d.departmentId), e => e.hours) })) }; }],
    ["GET", "/api/timesheets/project/:id", ([n]) => allHours().filter(e => e.projectId === Number(n)).map((e, i) => ({ timesheetEntryId: i, entryDate: e.entryDate, hours: e.hours, notes: e.notes, userId: e.userId, fullName: name(e.userId), submitted: e.entryDate < thisWeek }))],

    ["GET", "/api/projects/financial-dashboard", () => ({ totalProjects: projects.length, totalBudgetHours: sum(money, p => p.budgetHours), totalActualHours: sum(money, p => p.actualHours), totalBudgetCost: sum(money, p => p.budgetCost), totalActualCost: sum(money, p => p.actualCost),
      atRiskCount: money.filter(p => p.riskColour === "red").length, potentialRiskCount: money.filter(p => p.riskColour === "amber").length, projects: money, userLoading: load.map(l => ({ userId: l.userId, fullName: l.userName, availableHours: 1695, allocatedHours: l.planned, loadingPercent: Math.round(l.planned / 16.95), unallocatedHours: 1695 - l.planned })) })],
    ["GET", "/api/resource-loading", () => load],
    ["GET", "/api/projects/:id/allocations", ([n]) => shares.filter(s => s.projectId === Number(n))],
    ["GET", "/api/projects/:id/updates", ([n]) => updatesOf({ projectId: Number(n) }).map(u => ({ projectUpdateId: 1, projectId: Number(n), monthYear: u.month, updateText: u.progress, plannedText: u.planned, isSubmitted: u.submitted, createdByUserId: 1, authorName: me.fullName, createdAt: stamp(back(4)), updatedAt: null }))],
    ["GET", "/api/projects/:id/phases", ([n]) => phaseView(Number(n))],
    ["GET", "/api/projects/:id/estimate", ([n]) => estimate(Number(n))],
    ["GET", "/api/projects/:id/notes", ([n]) => notes[n] || []],
    ["GET", "/api/projects/:id/meetings", ([n]) => meetings.filter(m => m.projectId === Number(n)).map(listed)],
    ["GET", "/api/projects/:id/actions", ([n]) => { const a = tasks.filter(t => t.projectId === Number(n)).map(action); return { open: a.filter(x => x.status !== "Done").length, overdue: a.filter(x => x.overdue).length, actions: a,
      hours: { est: sum(a, x => x.estHours), logged: sum(a, x => x.loggedHours), left: sum(a, x => x.remainingHours), forecast: sum(a, x => x.forecastHours), overrunning: a.filter(x => x.estimateState === "Overrunning").length } }; }],
    ["POST", "/api/projects/:id/actions/:task", ([, n], b) => changeAction(task(n), b)],

    ["GET", "/api/team-overview", (_, __, q) => teamOverview(q)], ["GET", "/api/team-overview/capacity", capacity],

    ["GET", "/api/costs/reports", (_, __, q) => costs.filter(within(q, "requisitionDate")).filter(c => !q.get("costType") || q.get("costType").toLowerCase() === "all" || c.costType === q.get("costType"))],
    ["GET", "/api/costs/account-codes", () => [["13701", "Consumable materials"], ["14200", "Small equipment"]].map(([accountCode, accountDescription]) => ({ accountCode, accountDescription, accountType: "OPEX", accountGroup: "OP", accountGroupDescription: "Operating" }))],
    ["GET", "/api/costs/cost-centres", () => [{ costCentreCode: "CC-100", costCentreDescription: "Sample cost centre" }]],
    ["GET", "/api/costs/suppliers", () => [...new Set(costs.map(c => c.supplierName))].map((supplierName, i) => ({ supplierId: i + 1, supplierName, vendorCode: `V${100 + i}` }))],

    ["GET", "/api/holidays/team", allOff],
    ["GET", "/api/presence/team", () => where], ["GET", "/api/presence/user/:id", ([n]) => where.filter(w => w.userId === Number(n))],
    ["POST", "/api/presence/delete", (_, b) => { const i = where.findIndex(w => w.presenceEntryId === b.presenceEntryId); if (i >= 0) where.splice(i, 1); return ok("Status removed"); }],

    ["GET", "/api/priorities/mine", () => priorities],
    ["POST", "/api/priorities/updates/add", (_, b) => { priority(b).updates.unshift({ userPriorityUpdateId: id(), ragStatus: b.ragStatus, updateText: b.updateText, createdAt: new Date().toISOString() }); return ok("Update added"); }],
    ["POST", "/api/priorities/close", (_, b) => { Object.assign(priority(b), { status: "Closed", closingNote: b.closingNote || null, closedAt: new Date().toISOString() }); return ok("Priority closed"); }],
    ["POST", "/api/priorities/reopen", (_, b) => { Object.assign(priority(b), { status: "Open", closedAt: null }); return ok("Priority reopened"); }],

    ["GET", "/api/overtime/pending", () => overtime.filter(o => o.status === "Pending")],
    ["GET", "/api/overtime/all", (_, __, q) => overtime.filter(within(q)).filter(o => !q.get("status") || o.status === q.get("status"))],
    ["GET", "/api/overtime/balances", () => people.slice(1).map((p, i) => ({ userId: p.userId, userName: p.fullName, balance: [4.5, -1, 7.5][i] }))],
    ["GET", "/api/overtime/stats", (_, __, q) => { const l = overtime.filter(within(q)).filter(o => o.status !== "Rejected"), a = group(l, o => o.areaName, o => o.hours)[0], p = group(l, o => o.userName, o => o.hours)[0];
      return { totalHours: sum(l, o => o.hours), entryCount: l.length, totalCost: sum(l, o => o.pay), topPerson: p ? { name: p[0], hours: p[1] } : null, biggestArea: a ? { area: a[0], hours: a[1] } : null, byType: group(l, o => o.timeType, o => o.hours).map(([timeType, hours]) => ({ timeType, hours })) }; }],
    ["GET", "/api/overtime/pay-summary", (_, __, q) => { const l = overtime.filter(within(q)).filter(o => o.status === "Approved" && o.pay), by = k => group(l, o => o[k], o => o.pay).map(([label, pay]) => ({ label, pay }));
      return { totalPay: sum(l, o => o.pay), totalHours: sum(l, o => o.hours), byArea: by("areaName"), byCategory: by("activityCategory"), byPerson: people.filter(p => l.some(o => o.userId === p.userId)).map(p => { const m = l.filter(o => o.userId === p.userId); return { userId: p.userId, name: p.fullName, salaryNo: `S00${p.userId}`, hours: sum(m, o => o.hours), pay: sum(m, o => o.pay) }; }) }; }],

    ["GET", "/api/meetings", (_, __, q) => meetings.filter(m => q.get("projectId") ? m.projectId === Number(q.get("projectId")) : q.get("general") === "true" ? !m.projectId : true).map(listed).sort((a, b) => b.meetingDate.localeCompare(a.meetingDate))],
    ["GET", "/api/meetings/lookups", () => ({ users: people.map(p => ({ userId: p.userId, name: p.fullName, hasEmail: true, hasMyTasks: true })), projects: projects.map(p => ({ projectId: p.projectId, name: p.projectName })), phases })],
    ["GET", "/api/meetings/:id", ([n]) => detail(meetings.find(m => m.id === Number(n)) || oops("Meeting not found."))],
    ["GET", "/api/actions", (_, __, q) => ({ me: 1, projects: money.map(p => ({ projectId: p.projectId, name: p.projectName, isOpen: true, managerUserId: p.projectManagerUserId, managerName: p.projectManagerName })), actions: tasks.filter(onBoard).filter(t => q.get("includeDone") === "true" || isOpen(t)).map(action) })],
    ["GET", "/api/actions/:id/history", ([n]) => comments[n] || []],
    ["POST", "/api/actions/:id", ([n], b) => changeAction(task(n), b)],

    ["GET", "/api/planner/week", (_, __, q) => plannerWeek(q)],

    ["GET", "/api/my-work/board", workBoard],
    ["PUT", "/api/my-work/focus/:date", ([d], b) => { const items = b.items.filter(i => i.text).slice(0, 4); if (items.length) focus[d] = items; else delete focus[d]; return ok("Focus saved."); }],
    ["GET", "/api/my-work/diary/:date", ([d]) => diaryDay(d)],
    ["PUT", "/api/my-work/diary/:date", ([d], b) => { Object.assign(diary[d] ||= { text: "", log: [] }, b); return ok("Diary saved."); }],
    ["POST", "/api/my-work/diary/:date/log", ([d], b) => { (diary[d] ||= { text: "", log: [] }).log.push(...b.lines); return ok("Added to the diary."); }],
    ["POST", "/api/my-work/diary/:date/time", ([d], b) => diaryTime(d, b)],
    ["POST", "/api/my-work/risks", (_, b) => { risks.push({ id: id(), ...b }); return ok("Risk added."); }],
    ["PUT", "/api/my-work/risks/:id", ([n], b) => { Object.assign(risks.find(r => r.id === Number(n)), b); return ok(b.closed ? "Risk closed." : "Risk saved."); }],
    ["DELETE", "/api/my-work/risks/:id", ([n]) => { risks.splice(risks.findIndex(r => r.id === Number(n)), 1); return ok("Risk deleted."); }],
    ["GET", "/api/my-work/facts", (_, __, q) => facts4Copilot(q)]
  ];
};
