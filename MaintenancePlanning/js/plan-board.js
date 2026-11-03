// Plan board: one week, a column per day, a card per planned job (one per day for a job done
// over several days, e.g. Oven then Twister). Managers drag a job's first-day card to another
// day to reschedule it (a reason is required; its later days follow); days the machine's rules
// don't allow are greyed while dragging. One-off jobs (PM Maintenance / Planned Work) are added
// and edited here too. Each day says whether its labour is covered; the labour panel under the
// board (labourModule.panel) shows the hours needed against those available, and who's in.
const planBoardModule = (() => {
  let week = null;
  let board = null;
  let dragging = null;

  function host() { return document.getElementById("planContent"); }

  function shiftWeek(weeks) {
    const monday = addDays(board.monday, 7 * weeks);
    week = isoWeek(monday);
    load();
  }

  // The day's labour at a glance; the panel under the board has the detail
  function labourChip(d) {
    const title = `Mech ${fmt.hours(d.loadMech)} of ${fmt.hours(d.capMech)} h · Elec ${fmt.hours(d.loadElec)} of ${fmt.hours(d.capElec)} h` +
      `${d.capMulti ? ` · multi-skilled ${fmt.hours(d.capMulti)} h` : ""} – see Labour below`;
    if (d.shortfall > 0) return `<button type="button" class="lab-chip short" data-to-labour title="${escapeHtml(title)}">Short ${fmt.hours(d.shortfall)} h</button>`;
    if (d.loadMech + d.loadElec > 0) return `<button type="button" class="lab-chip ok" data-to-labour title="${escapeHtml(title)}">✓ Labour</button>`;
    return "";
  }

  function cardHtml(c, draggable) {
    const flags = [];
    if (c.status === "Done") flags.push(`<span class="flag done">Done</span>`);
    if (c.status === "Missed") flags.push(`<span class="flag red">Missed</span>`);
    if (c.atRisk && c.status !== "Done") flags.push(`<span class="flag red">At risk</span>`);
    if (c.labourShort && c.status !== "Done") flags.push(`<span class="flag amber">Labour short</span>`);
    if (c.day === 0 && c.issues?.length) flags.push(`<span class="flag issue" title="${escapeHtml(c.issues.map(i => `${i.note} (${mntIssues.need(i)})`).join("\n"))}">+${c.issues.length} issue${c.issues.length === 1 ? "" : "s"}</span>`);
    const trades = [c.mechHours > 0 ? `M ${fmt.hours(c.mechHours)}h` : "", c.elecHours > 0 ? `E ${fmt.hours(c.elecHours)}h` : ""].filter(Boolean).join(" · ");
    const dayText = c.dayName ? ` – ${c.dayName} (${c.day + 1}/${c.dayCount})` : "";
    return `
      <div class="plan-card ${c.status.toLowerCase()} ${c.atRisk && c.status !== "Done" ? "risk" : ""} ${c.day > 0 ? "later-day" : ""}"
           data-plan="${c.planId}" data-day="${c.day}" ${draggable && c.day === 0 ? `draggable="true"` : ""} tabindex="0"
           ${c.day > 0 ? `title="Day ${c.day + 1} of ${c.dayCount} – move the job by its first day (${fmt.day(c.startDate)})"` : ""}>
        <div class="pc-top"><strong>${escapeHtml(c.machine)}</strong><span>${escapeHtml(trades)}</span></div>
        <div class="pc-task">${escapeHtml(c.task + dayText)}</div>
        <div class="pc-meta">${c.dueDate ? `due ${fmt.day(c.dueDate)}` : ""}${c.plannedDate && !board.days.some(d => d.date === c.plannedDate) ? ` · on ${fmt.day(c.plannedDate)}` : ""}</div>
        ${flags.length ? `<div class="pc-flags">${flags.join("")}</div>` : ""}
      </div>`;
  }

  function oneOffHtml(j) {
    const trades = [j.mechHours > 0 ? `M ${fmt.hours(j.mechHours)}h` : "", j.elecHours > 0 ? `E ${fmt.hours(j.elecHours)}h` : ""].filter(Boolean).join(" · ");
    return `
      <div class="oneoff-card ${j.category === "Planned" ? "planned-work" : ""} ${j.status.toLowerCase()}" data-oneoff="${j.jobId}" tabindex="0">
        <div class="pc-top"><span class="oneoff-tag">${j.category === "Planned" ? "Planned work" : "PM"}</span><span>${escapeHtml(trades)}</span></div>
        <div class="pc-task">${escapeHtml(j.title)}</div>
        ${j.machine || j.contractor || j.status === "Done" ? `<div class="pc-meta">${escapeHtml([j.contractor, j.machine, j.status === "Done" ? "Done" : ""].filter(Boolean).join(" · "))}</div>` : ""}
      </div>`;
  }

  function render() {
    const manager = mntMeta.isManager();
    const today = board.today;
    const canDrag = c => manager && (c.status === "Planned" || c.status === "Missed");
    const columns = board.days.map(d => {
      const cards = board.cards.filter(c => c.plannedDate === d.date);
      const oneOffs = (board.oneOffs || []).filter(j => j.date === d.date);
      const past = d.date < today;
      return `
        <div class="day-col ${d.date === today ? "today" : ""} ${past ? "past" : ""} ${d.issued ? "issued" : ""}" data-date="${d.date}">
          <div class="day-head">
            <strong>${fmt.day(d.date)}${d.issued ? ` <span class="issued-tag" title="This week's plan has been issued – the planner won't change it">🔒 Issued</span>` : ""}</strong>
            ${labourChip(d)}
          </div>
          <div class="day-cards">${cards.map(c => cardHtml(c, canDrag(c))).join("") + oneOffs.map(oneOffHtml).join("") || `<div class="day-empty">—</div>`}</div>
        </div>`;
    }).join("");

    const sunday = board.sunday;
    // The Engineering week (Saturday–Friday) this board's Monday–Friday belong to
    const weekStart = addDays(board.monday, -2);
    const issued = (board.issued || []).find(i => i.weekStart === weekStart);
    const issueBar = `
      <div class="issue-bar ${issued ? "issued" : ""}">
        ${issued
          ? `🔒 Week commencing <strong>${fmt.day(weekStart)}</strong> issued by ${escapeHtml(issued.issuedBy || "?")} · ${fmt.utc(issued.issuedAt)}.
             The planner won't change it; absences only propose moves (Changes).`
          : `Week commencing <strong>${fmt.day(weekStart)}</strong> is a draft – the planner and absences can still change it.`}
        ${manager && addDays(weekStart, 6) >= today ? `<button type="button" class="${issued ? "secondary-btn" : "primary-btn"} small" id="planIssue">${issued ? "Reopen week" : "Issue week"}</button>` : ""}
      </div>`;
    host().innerHTML = `
      <div class="card">
        <div class="page-tools">
          <div class="week-nav">
            <button type="button" class="secondary-btn small" data-w="-1" aria-label="Previous week">◀</button>
            <button type="button" class="secondary-btn small" data-w="0">This week</button>
            <button type="button" class="secondary-btn small" data-w="1" aria-label="Next week">▶</button>
            <span class="week-label">Week ${escapeHtml(board.week)} · ${fmt.day(board.monday)} – ${fmt.day(sunday)}</span>
          </div>
          <div class="tool-group">
            ${manager ? `<button type="button" class="primary-btn" id="planRun">Run planner</button>` : ""}
            ${manager ? `<button type="button" class="secondary-btn" id="planAddTask" title="Put a machine's task on the plan by hand, e.g. SC1–SC4">Plan a job</button>` : ""}
            ${manager ? `<button type="button" class="secondary-btn" id="planAddJob">Add one-off job</button>` : ""}
            <button type="button" class="secondary-btn" id="planWeekPdf" title="Engineering weekly maintenance plan, Saturday to Friday">Weekly plan (Sat–Fri)</button>
            <button type="button" class="secondary-btn" id="planPdf">Detailed plan PDF</button>
            <button type="button" class="secondary-btn" id="planChanges">Changes${board.pendingChanges ? ` <span class="badge">${board.pendingChanges}</span>` : ""}</button>
          </div>
        </div>
        <div id="planFilters"></div>
        ${issueBar}
        ${board.backlog.length ? `
          <div class="backlog">
            <div class="backlog-head">Missed / overdue from earlier weeks – drag onto a day to rebook</div>
            <div class="backlog-cards">${board.backlog.map(c => cardHtml(c, canDrag(c))).join("")}</div>
          </div>` : ""}
        <div class="board">${columns}</div>
        <p class="hint">${manager ? "Drag a job to another day to reschedule it (a multi-day job by its first day – the rest follow). Grey days aren't allowed for that machine (hover for why). " : ""}Each day shows whether there's enough labour for its jobs; the hours and who's in are below.</p>
      </div>
      <div class="card" id="planLabour"><p class="muted">Loading labour…</p></div>`;

    host().querySelectorAll("[data-w]").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.w === "0") { week = null; load(); } else shiftWeek(Number(b.dataset.w));
    }));
    document.getElementById("planRun")?.addEventListener("click", runPlanner);
    document.getElementById("planAddJob")?.addEventListener("click", () => oneOffDialog(null));
    document.getElementById("planAddTask")?.addEventListener("click", planJobDialog);
    document.getElementById("planPdf").addEventListener("click", async () => {
      try { await downloadFile(`/api/mnt/reports/plan.pdf${mntFilters.query({ week: board.week })}`, `Maintenance_Plan_${board.week}.pdf`); }
      catch (error) { showToast(error.message, "error"); }
    });
    // The Engineering week starts on the Saturday before this board's Monday
    document.getElementById("planWeekPdf").addEventListener("click", async () => {
      try { await downloadFile(`/api/mnt/reports/week.pdf${mntFilters.query({ start: board.monday })}`, "Weekly_Maintenance_Plan.pdf"); }
      catch (error) { showToast(error.message, "error"); }
    });
    document.getElementById("planChanges").addEventListener("click", changesPanel);
    document.getElementById("planIssue")?.addEventListener("click", async () => {
      const reopen = !!issued;
      const ok = await mntModal.confirm(reopen ? "Reopen week" : "Issue week",
        reopen
          ? `Reopen week commencing ${fmt.day(weekStart)}? The planner and absences can change it again.`
          : `Issue the plan for week commencing ${fmt.day(weekStart)}? From now on the planner won't add or move jobs in it – an absence only proposes moves for approval. You can still move jobs by hand.`,
        reopen ? "Reopen" : "Issue", reopen ? "danger" : "primary");
      if (!ok) return;
      try {
        const res = await api.mntPost(reopen ? "/plan/unissue" : "/plan/issue", { date: weekStart });
        showToast(res.message, "success");
        load();
      } catch (error) {
        showToast(error.message, "error");
      }
    });
    mntFilters.render(document.getElementById("planFilters"), load);
    wireCards();
    const labour = document.getElementById("planLabour");
    host().querySelectorAll("[data-to-labour]").forEach(b => b.addEventListener("click", () => labour.scrollIntoView({ behavior: "smooth" })));
    labourModule.panel(labour, board.days[0].date, board.days[board.days.length - 1].date, load);
  }

  function findCard(id, day = 0) {
    return board.cards.find(c => c.planId === id && c.day === day) || board.backlog.find(c => c.planId === id)
      || board.cards.find(c => c.planId === id);
  }

  function wireCards() {
    host().querySelectorAll(".oneoff-card").forEach(el => {
      const job = board.oneOffs.find(j => j.jobId === Number(el.dataset.oneoff));
      el.addEventListener("click", () => oneOffDialog(job));
      el.addEventListener("keydown", e => { if (e.key === "Enter") oneOffDialog(job); });
    });

    host().querySelectorAll(".plan-card").forEach(el => {
      const card = findCard(Number(el.dataset.plan), Number(el.dataset.day));
      el.addEventListener("click", () => details(card));
      el.addEventListener("keydown", e => { if (e.key === "Enter") details(card); });
      el.addEventListener("dragstart", e => {
        dragging = card;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(card.planId));
        host().querySelectorAll(".day-col").forEach(col => {
          const why = card.blockedDays[col.dataset.date];
          col.classList.toggle("blocked", !!why);
          col.title = why ? `Not allowed: ${why}` : "";
        });
      });
      el.addEventListener("dragend", () => {
        dragging = null;
        host().querySelectorAll(".day-col").forEach(col => { col.classList.remove("blocked", "drop-ok"); col.title = ""; });
      });
    });

    host().querySelectorAll(".day-col").forEach(col => {
      col.addEventListener("dragover", e => {
        if (!dragging || col.classList.contains("blocked") || col.dataset.date === dragging.startDate) return;
        e.preventDefault();
        col.classList.add("drop-ok");
      });
      col.addEventListener("dragleave", () => col.classList.remove("drop-ok"));
      col.addEventListener("drop", e => {
        e.preventDefault();
        col.classList.remove("drop-ok");
        if (dragging) reschedule(dragging, col.dataset.date);
      });
    });
  }

  // Move a job: reason required; a code is required when it leaves its planned week (it'll be late)
  function reschedule(card, date) {
    const weekEnds = addDays(isoWeekMonday(card.plannedWeek), 6);
    const late = date > weekEnds;
    mntModal.open({
      title: `Move ${card.machine} – ${card.task}`,
      body: `
        <p class="modal-text">From <strong>${fmt.day(card.startDate)}</strong> to <strong>${fmt.day(date)}</strong>.
          ${card.dayCount > 1 ? `<br>That's its first day; its other ${card.dayCount - 1} day${card.dayCount > 2 ? "s follow" : " follows"} on the next allowed day.` : ""}
          ${late ? `<br><span class="text-red">That's after its planned week (${escapeHtml(card.plannedWeek)}), so it will count as late.</span>` : ""}</p>
        <div class="form-grid">
          <label>Reason ${late ? "(required)" : ""}
            <select name="reasonCode">${reasonOptions(card.labourShort ? "LabourAbsence" : "", late ? "Choose…" : "No delay – same week")}</select></label>
          <label class="span-2">Notes <input name="notes" maxlength="400" placeholder="${late ? "Optional detail" : "Why is it moving?"}" /></label>
        </div>`,
      actions: [
        { label: "Cancel" },
        { label: "Move job", kind: "primary", onClick: dlg => sendMove(card, date, readForm(dlg), false) }
      ]
    });
  }

  async function sendMove(card, date, form, force) {
    try {
      const res = await api.mntPut(`/plan/${card.planId}/reschedule`, { date, reasonCode: form.reasonCode, notes: form.notes, force });
      showToast(res.message, "success");
      load();
    } catch (error) {
      if (error.status === 409 && error.data?.needsConfirm) {
        mntModal.close();
        if (await mntModal.confirm("Short of labour", error.data.message, "Book anyway", "danger")) {
          return sendMove(card, date, form, true);
        }
        return;
      }
      throw error;
    }
  }

  async function details(card) {
    const manager = mntMeta.isManager();
    let detail = null;
    try { detail = await api.mntGet(`/plan/${card.planId}`); } catch (error) { showToast(error.message, "error"); return; }
    const p = detail.plan;
    const open = p.status === "Planned" || p.status === "Missed";
    const history = detail.history.map(h => `<li>${fmt.day(h.plannedDate)}${h.rescheduleReason ? ` – ${escapeHtml(h.rescheduleReason)}` : ""}</li>`).join("");
    const actions = [{ label: "Close" }];
    if (open) actions.push({ label: "Report issue…", onClick: () => { setTimeout(() => mntIssues.open({ machineId: detail.machine.machineId, done: load })); } });
    if (open) actions.push({ label: "Complete…", kind: "secondary", onClick: () => navigateTo("complete", { planId: p.planId }) });
    if (open && manager) {
      actions.push({ label: "Cancel job…", kind: "danger", onClick: () => { cancelJob(card); return false; } });
      actions.push({ label: "Move…", kind: "primary", onClick: () => { moveTo(card); return false; } });
    }
    if (manager && (p.status === "Missed" || (p.status === "Done" && detail.completion && detail.completion.completedDate > detail.plannedWeekEnds))) {
      actions.splice(1, 0, { label: "Late reason…", onClick: () => { setReason(card, p); return false; } });
    }

    mntModal.open({
      title: `${detail.machine.code} – ${detail.task.name}`,
      wide: true,
      body: `
        <dl class="detail-list">
          <dt>Status</dt><dd>${escapeHtml(p.status)}${p.atRisk ? ` · <span class="text-red">At risk</span>` : ""}${p.labourShort ? ` · <span class="text-amber">Labour short</span>` : ""}</dd>
          <dt>Planned</dt><dd>${(p.dates || [p.plannedDate]).length > 1
            ? p.dates.map((d, i) => `${escapeHtml(detail.task.days?.[i]?.name || `Day ${i + 1}`)} ${fmt.day(d)}`).join(" · ")
            : fmt.day(p.plannedDate)} (planned week ${escapeHtml(p.plannedWeek)}, ends ${fmt.day(detail.plannedWeekEnds)})</dd>
          <dt>Due</dt><dd>${fmt.day(p.dueDate)}</dd>
          <dt>Machine</dt><dd>${escapeHtml(detail.machine.name)} · ${escapeHtml(detail.machine.type)} · ${escapeHtml(detail.machine.department)}</dd>
          <dt>Labour</dt><dd>${detail.days?.length > 1
            ? detail.days.map(d => `${escapeHtml(d.name)}: Mech ${fmt.hours(d.mechHours)} h · Elec ${fmt.hours(d.elecHours)} h`).join("<br>")
            : `Mech ${fmt.hours(detail.days?.[0]?.mechHours ?? detail.task.mechHours)} h · Elec ${fmt.hours(detail.days?.[0]?.elecHours ?? detail.task.elecHours)} h`}
            ${detail.issues?.length && open ? `<small class="muted">Reported issues included.</small>` : ""}</dd>
          ${detail.issues?.length ? `<dt>${open ? "Reported issues" : "Issues fixed"}</dt><dd><ul class="plain">${detail.issues.map(i =>
            `<li>${escapeHtml(i.note)} <span class="muted">· ${escapeHtml(mntIssues.need(i))}${i.reportedBy ? ` · ${escapeHtml(i.reportedBy)}` : ""}</span></li>`).join("")}</ul></dd>` : ""}
          ${p.blockedReason ? `<dt>Planner</dt><dd>${escapeHtml(p.blockedReason)}</dd>` : ""}
          ${p.rescheduleReason ? `<dt>Moved because</dt><dd>${escapeHtml(p.rescheduleReason)}</dd>` : ""}
          ${p.delayReason ? `<dt>Late reason</dt><dd>${escapeHtml(p.delayReason)}${p.delayNotes ? ` – ${escapeHtml(p.delayNotes)}` : ""}</dd>` : ""}
          ${detail.completion ? `<dt>Completed</dt><dd>${fmt.day(detail.completion.completedDate)} by ${escapeHtml(detail.completion.completedBy)}${detail.completion.signedOffBy ? ` · signed off by ${escapeHtml(detail.completion.signedOffBy)}` : " · not signed off"}</dd>` : ""}
          ${history ? `<dt>Earlier dates</dt><dd><ul class="plain">${history}</ul></dd>` : ""}
        </dl>`,
      actions
    });
  }

  function moveTo(card) {
    mntModal.open({
      title: `Move ${card.machine} – ${card.task}`,
      body: `<div class="form-grid"><label>New ${card.dayCount > 1 ? "first day" : "date"} <input name="date" type="date" min="${board.today}" value="${card.startDate >= board.today ? card.startDate : board.today}" /></label></div>`,
      actions: [
        { label: "Cancel" },
        { label: "Next", kind: "primary", onClick: dlg => { const d = readForm(dlg).date; if (d) setTimeout(() => reschedule(card, d)); } }
      ]
    });
  }

  function cancelJob(card) {
    mntModal.open({
      title: `Cancel ${card.machine} – ${card.task}`,
      body: `<p class="modal-text">Cancelled jobs don't count against adherence. The planner plans the task again when it's next due.</p>
             <div class="form-grid"><label class="span-2">Reason <input name="notes" maxlength="500" /></label></div>`,
      actions: [
        { label: "Keep job" },
        {
          label: "Cancel job", kind: "danger",
          onClick: async dlg => {
            const res = await api.mntPost(`/plan/${card.planId}/cancel`, { notes: readForm(dlg).notes });
            showToast(res.message, "success");
            load();
          }
        }
      ]
    });
  }

  function setReason(card, p) {
    mntModal.open({
      title: `Late / missed reason – ${card.machine}`,
      body: `<div class="form-grid">
               <label>Reason <select name="reasonCode">${reasonOptions(p.delayReasonCode || (p.labourShort ? "LabourAbsence" : ""))}</select></label>
               <label class="span-2">Notes <input name="notes" maxlength="500" value="${escapeHtml(p.delayNotes || "")}" /></label>
             </div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Save", kind: "primary",
          onClick: async dlg => {
            const res = await api.mntPut(`/plan/${card.planId}/reason`, readForm(dlg));
            showToast(res.message, "success");
            load();
          }
        }
      ]
    });
  }

  // Plan a machine's task by hand on a chosen first day (e.g. SC1–SC4 before their last-done dates are
  // known). The rules must allow the day; short labour asks for confirmation.
  async function planJobDialog() {
    const meta = await mntMeta.get();
    let tasks;
    try { tasks = (await api.mntGet("/tasks")).filter(t => t.active); } catch (error) { showToast(error.message, "error"); return; }
    const machines = (meta.machines || []).filter(m => m.active && tasks.some(t => t.machineTypeId === m.machineTypeId))
      .sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
    const first = board.today >= board.monday && board.today <= board.sunday ? board.today : board.monday;

    const dlg = mntModal.open({
      title: "Plan a job",
      body: `
        <div class="form-grid">
          <label>Machine <select name="machineId">${machines.map(m => `<option value="${m.machineId}">${escapeHtml(m.code)}${m.name !== m.code ? ` – ${escapeHtml(m.name)}` : ""}</option>`).join("")}</select></label>
          <label>Task <select name="taskId"></select></label>
          <label>Day <input name="date" type="date" min="${board.today}" value="${first}" /><small data-days-hint></small></label>
        </div>
        <p class="hint">The machine's rules must allow the day. When the job is completed, that date becomes its last done date and it's planned automatically after that.</p>`,
      actions: [
        { label: "Cancel" },
        { label: "Plan job", kind: "primary", onClick: dlg => sendPlan(readForm(dlg), false) }
      ]
    });
    const fillTasks = () => {
      const m = machines.find(x => String(x.machineId) === dlg.querySelector("[name=machineId]").value);
      const list = tasks.filter(t => t.machineTypeId === m?.machineTypeId);
      dlg.querySelector("[name=taskId]").innerHTML = list.map(t => `<option value="${t.taskId}">${escapeHtml(t.name)} – ${escapeHtml(
        t.triggerType === "Calendar" ? `every ${t.intervalDays} days` : t.triggerType === "Hours" ? `every ${fmt.hours(t.intervalHours, 0)} h` : `${fmt.hours(t.intervalHours, 0)} h or ${t.intervalDays} days`)}</option>`).join("");
      fillHint();
    };
    const fillHint = () => {
      const t = tasks.find(x => String(x.taskId) === dlg.querySelector("[name=taskId]").value);
      dlg.querySelector("[data-days-hint]").textContent = t?.days ? `First day – ${t.days.map(d => d.name).join(", then ")} on the next allowed days` : "";
    };
    dlg.querySelector("[name=machineId]").addEventListener("change", fillTasks);
    dlg.querySelector("[name=taskId]").addEventListener("change", fillHint);
    fillTasks();
  }

  async function sendPlan(form, force) {
    try {
      const res = await api.mntPost("/plan/add", { machineId: Number(form.machineId), taskId: Number(form.taskId), date: form.date, force });
      showToast(res.message, "success");
      load();
    } catch (error) {
      if (error.status === 409 && error.data?.needsConfirm) {
        mntModal.close();
        if (await mntModal.confirm("Short of labour", error.data.message, "Book anyway", "danger")) return sendPlan(form, true);
        return;
      }
      throw error;
    }
  }

  // Add or edit a one-off job: PM Maintenance or Planned Work, one or more days, optional machine,
  // Mech/Elec hours per day (they count against labour, and the machine counts as down)
  async function oneOffDialog(job) {
    const manager = mntMeta.isManager();
    const meta = await mntMeta.get();
    const opt = (v, l, cur) => `<option value="${escapeHtml(v ?? "")}" ${String(v ?? "") === String(cur ?? "") ? "selected" : ""}>${escapeHtml(l)}</option>`;
    const j = job || { category: "PM", startDate: board.today >= board.monday && board.today <= board.sunday ? board.today : board.monday, mechHours: 0, elecHours: 0, status: "Planned" };
    const machines = [...(meta.machines || [])].filter(m => m.active).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
    const ro = manager ? "" : "disabled";
    // Repeat jobs (mostly contractor work) to pick from when adding one
    let templates = [];
    if (!job && manager) { try { templates = await api.mntGet("/one-off/templates"); } catch { /* list not available */ } }

    const actions = [{ label: manager ? "Cancel" : "Close" }];
    if (manager && job) {
      const setStatus = status => async () => {
        const res = await api.mntPost(`/one-off/${job.jobId}/status`, { status });
        showToast(res.message, "success");
        load();
      };
      if (job.status === "Planned") actions.push({ label: "Mark done", onClick: setStatus("Done") });
      if (job.status === "Done") actions.push({ label: "Not done", onClick: setStatus("Planned") });
      actions.push({ label: "Remove job", kind: "danger", onClick: async () => {
        if (await mntModal.confirm("Remove job", `Take "${job.title}" off the plan?`, "Remove", "danger")) await setStatus("Cancelled")();
      } });
    }
    if (manager) actions.push({
      label: "Save", kind: "primary",
      onClick: async dlg => {
        const f = readForm(dlg);
        const body = { title: f.title, category: f.category, contractor: f.contractor, machineId: f.machineId ? Number(f.machineId) : null,
                       startDate: f.startDate, endDate: f.endDate || f.startDate,
                       mechHours: f.mechHours ?? 0, elecHours: f.elecHours ?? 0, notes: f.notes, saveToList: !!f.saveToList };
        const res = job ? await api.mntPut(`/one-off/${job.jobId}`, body) : await api.mntPost("/one-off", body);
        showToast(res.message, res.warnings?.length ? "error" : "success");
        load();
      }
    });

    const dlg = mntModal.open({
      title: job ? (manager ? `Edit ${job.title}` : job.title) : "Add one-off job",
      wide: true,
      body: `
        <div class="form-grid">
          ${templates.length ? `<label class="span-2">From the job list
            <select name="templateId">${opt("", "— a new job (type it below) —", "")}${templates.map(t =>
              opt(t.templateId, `${t.title}${t.contractor && !t.title.toLowerCase().includes(t.contractor.toLowerCase()) ? ` (${t.contractor})` : ""}`, "")).join("")}</select>
            <small>Picks up its contractor, days, machine and labour – change anything before saving.</small></label>` : ""}
          <label class="span-2">Job <input name="title" maxlength="200" value="${escapeHtml(j.title || "")}" placeholder="e.g. Workshop Pump Repairs, PC4 Ram install" ${ro} /></label>
          <label>Contractor (optional) <input name="contractor" maxlength="150" value="${escapeHtml(j.contractor || "")}" placeholder="e.g. Environ" ${ro} /></label>
          <label>Shows on the weekly plan as
            <select name="category" ${ro}>${opt("PM", "PM Maintenance", j.category)}${opt("Planned", "Planned Work", j.category)}</select></label>
          <label>Machine (optional)
            <select name="machineId" ${ro}>${opt("", "— none —", j.machineId)}${machines.map(m => opt(m.machineId, `${m.code}${m.name !== m.code ? ` – ${m.name}` : ""}`, j.machineId)).join("")}</select>
            <small>A machine set here counts as down on these days.</small></label>
          <label>First day <input name="startDate" type="date" value="${escapeHtml(j.startDate || "")}" ${ro} /></label>
          <label>Last day <input name="endDate" type="date" value="${escapeHtml(j.endDate && j.endDate !== j.startDate ? j.endDate : "")}" ${ro} />
            <small>Blank = one day</small></label>
          <label>Mech hours per day <input name="mechHours" type="number" min="0" step="0.25" value="${j.mechHours ?? 0}" ${ro} /></label>
          <label>Elec hours per day <input name="elecHours" type="number" min="0" step="0.25" value="${j.elecHours ?? 0}" ${ro} />
            <small>Counted against labour, like planned jobs.</small></label>
          <label class="span-2">Notes <input name="notes" maxlength="500" value="${escapeHtml(j.notes || "")}" ${ro} /></label>
          ${!job && manager ? `<label class="check-line span-2" data-save-list><input type="checkbox" name="saveToList" /> <span>Add to the job list for next time</span></label>` : ""}
        </div>
        ${job && job.status !== "Planned" ? `<p class="hint">Status: ${escapeHtml(job.status)}</p>` : ""}`,
      actions
    });

    // Picking from the list fills the form (a job of N days ends N-1 days after the first day)
    const pick = dlg.querySelector("[name=templateId]");
    if (!pick) return;
    const set = (name, value) => { dlg.querySelector(`[name=${name}]`).value = value ?? ""; };
    const fillEnd = () => {
      const t = templates.find(x => String(x.templateId) === pick.value);
      const start = dlg.querySelector("[name=startDate]").value;
      if (t && start) set("endDate", t.days > 1 ? addDays(start, t.days - 1) : "");
    };
    pick.addEventListener("change", () => {
      const t = templates.find(x => String(x.templateId) === pick.value);
      dlg.querySelector("[data-save-list]").classList.toggle("hidden", !!t);
      if (!t) return;
      set("title", t.title); set("contractor", t.contractor); set("category", t.category);
      set("machineId", t.machineId ?? ""); set("mechHours", t.mechHours); set("elecHours", t.elecHours); set("notes", t.notes);
      fillEnd();
    });
    dlg.querySelector("[name=startDate]").addEventListener("change", () => { if (pick.value) fillEnd(); });
  }

  // "Changes since last plan": moves waiting for approval, and what changed recently
  async function changesPanel() {
    let data;
    try { data = await api.mntGet("/plan/changes"); } catch (error) { showToast(error.message, "error"); return; }
    const manager = mntMeta.isManager();
    const pending = data.changes.filter(c => c.status === "Pending");
    const recent = data.changes.filter(c => c.status !== "Pending");
    const typeText = { Created: "Planned", Moved: "Moved", ProposedMove: "Proposed move", AtRisk: "Planned late (at risk)" };
    const line = c => `
      <li class="change ${c.status.toLowerCase()}">
        <div><strong>${escapeHtml(c.machine || "?")}</strong> ${escapeHtml(c.task || "")}
          <span class="muted">· ${escapeHtml(typeText[c.changeType] || c.changeType)}${c.fromDate ? ` ${fmt.day(c.fromDate)} →` : ""} ${fmt.day(c.toDate)}</span></div>
        ${c.reason ? `<div class="muted small">${escapeHtml(c.reason)}</div>` : ""}
        <div class="muted small">${escapeHtml(c.source)} · ${escapeHtml(c.createdBy || "")} · ${fmt.utc(c.createdAt)}${c.status !== "Applied" && c.status !== "Pending" ? ` · ${escapeHtml(c.status)}${c.decidedBy ? ` by ${escapeHtml(c.decidedBy)}` : ""}` : ""}</div>
        ${c.status === "Pending" && manager ? `<div class="change-actions">
            <button type="button" class="primary-btn small" data-approve="${c.changeId}">Approve</button>
            <button type="button" class="secondary-btn small" data-reject="${c.changeId}">Reject</button></div>` : ""}
      </li>`;

    const dlg = mntModal.open({
      title: "Changes since last plan",
      wide: true,
      body: `
        <p class="muted small">Nightly planner last ran: ${escapeHtml(data.lastNightlyRun ? fmt.date(data.lastNightlyRun) : "not yet")}</p>
        <h3>Waiting for approval (${pending.length})</h3>
        ${pending.length ? `<ul class="changes">${pending.map(line).join("")}</ul>` : `<p class="muted">Nothing waiting. Jobs are only moved to another week once a manager approves it here.</p>`}
        <h3>Last 7 days</h3>
        ${recent.length ? `<ul class="changes">${recent.map(line).join("")}</ul>` : `<p class="muted">No changes.</p>`}`,
      actions: [{ label: "Close" }]
    });

    const decide = async (id, verb, force = false) => {
      try {
        const res = await api.mntPost(`/plan/changes/${id}/${verb}${force ? "?force=true" : ""}`);
        showToast(res.message, "success");
        await load();
        changesPanel();
      } catch (error) {
        if (error.status === 409 && error.data?.needsConfirm) {
          if (await mntModal.confirm("Short of labour", error.data.message, "Move anyway", "danger")) return decide(id, verb, true);
          return changesPanel();
        }
        mntModal.message(error.message);
      }
    };
    dlg.querySelectorAll("[data-approve]").forEach(b => b.addEventListener("click", () => decide(b.dataset.approve, "approve")));
    dlg.querySelectorAll("[data-reject]").forEach(b => b.addEventListener("click", () => decide(b.dataset.reject, "reject")));
  }

  async function runPlanner() {
    const btn = document.getElementById("planRun");
    btn.disabled = true;
    try {
      const res = await api.mntPost("/plan/run");
      showToast(res.message, res.result.unplanned.length ? "error" : "success");
      await load();
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      btn.disabled = false;
    }
  }

  async function load(params) {
    if (params?.week) week = params.week;
    if (!host().innerHTML) host().innerHTML = `<div class="card">Loading plan…</div>`;
    try {
      await mntMeta.get();
      board = await api.mntGet(`/plan${mntFilters.query({ week })}`);
      render();
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load the plan: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
