// Plan board: one week, a column per day, a card per planned job. Managers drag a card to
// another day to reschedule it (a reason is required); days the machine's rules don't allow
// are greyed while dragging. Each day shows Mech/Elec labour planned against capacity.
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

  function labourBar(label, load, cap, short) {
    const pct = cap > 0 ? Math.min(100, (load / cap) * 100) : (load > 0 ? 100 : 0);
    return `
      <div class="labour-bar ${short ? "short" : ""}" title="${label}: ${fmt.hours(load)} h planned of ${fmt.hours(cap)} h">
        <span class="lb-label">${label}</span>
        <span class="lb-track"><span style="width:${pct}%"></span></span>
        <span class="lb-num">${fmt.hours(load)}/${fmt.hours(cap)}</span>
      </div>`;
  }

  function cardHtml(c, draggable) {
    const flags = [];
    if (c.status === "Done") flags.push(`<span class="flag done">Done</span>`);
    if (c.status === "Missed") flags.push(`<span class="flag red">Missed</span>`);
    if (c.atRisk && c.status !== "Done") flags.push(`<span class="flag red">At risk</span>`);
    if (c.labourShort && c.status !== "Done") flags.push(`<span class="flag amber">Labour short</span>`);
    const trades = [c.mechHours > 0 ? `M ${fmt.hours(c.mechHours)}h` : "", c.elecHours > 0 ? `E ${fmt.hours(c.elecHours)}h` : ""].filter(Boolean).join(" · ");
    return `
      <div class="plan-card ${c.status.toLowerCase()} ${c.atRisk && c.status !== "Done" ? "risk" : ""}"
           data-plan="${c.planId}" ${draggable ? `draggable="true"` : ""} tabindex="0">
        <div class="pc-top"><strong>${escapeHtml(c.machine)}</strong><span>${escapeHtml(trades)}</span></div>
        <div class="pc-task">${escapeHtml(c.task)}</div>
        <div class="pc-meta">${c.dueDate ? `due ${fmt.day(c.dueDate)}` : ""}${c.plannedDate && !board.days.some(d => d.date === c.plannedDate) ? ` · on ${fmt.day(c.plannedDate)}` : ""}</div>
        ${flags.length ? `<div class="pc-flags">${flags.join("")}</div>` : ""}
      </div>`;
  }

  function render() {
    const manager = mntMeta.isManager();
    const today = board.today;
    const canDrag = c => manager && (c.status === "Planned" || c.status === "Missed");
    const columns = board.days.map(d => {
      const cards = board.cards.filter(c => c.plannedDate === d.date);
      const past = d.date < today;
      return `
        <div class="day-col ${d.date === today ? "today" : ""} ${past ? "past" : ""}" data-date="${d.date}">
          <div class="day-head">
            <strong>${fmt.day(d.date)}</strong>
            ${labourBar("Mech", d.loadMech, d.capMech + (d.capMulti || 0), d.shortfall > 0 && d.loadMech > d.capMech)}
            ${labourBar("Elec", d.loadElec, d.capElec + (d.capMulti || 0), d.shortfall > 0 && d.loadElec > d.capElec)}
            ${d.shortfall > 0 ? `<div class="short-note">Short ${fmt.hours(d.shortfall)} h</div>` : ""}
            ${d.tentative > 0 ? `<div class="tentative-note">${fmt.hours(d.tentative)} h requested holiday</div>` : ""}
          </div>
          <div class="day-cards">${cards.map(c => cardHtml(c, canDrag(c))).join("") || `<div class="day-empty">—</div>`}</div>
        </div>`;
    }).join("");

    const sunday = board.sunday;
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
            <button type="button" class="secondary-btn" id="planPdf">Weekly plan PDF</button>
            <button type="button" class="secondary-btn" id="planChanges">Changes${board.pendingChanges ? ` <span class="badge">${board.pendingChanges}</span>` : ""}</button>
          </div>
        </div>
        <div id="planFilters"></div>
        ${board.backlog.length ? `
          <div class="backlog">
            <div class="backlog-head">Missed / overdue from earlier weeks – drag onto a day to rebook</div>
            <div class="backlog-cards">${board.backlog.map(c => cardHtml(c, canDrag(c))).join("")}</div>
          </div>` : ""}
        <div class="board">${columns}</div>
        <p class="hint">${manager ? "Drag a job to another day to reschedule it. Grey days aren't allowed for that machine (hover for why). " : ""}Bars show planned hours against available Mech/Elec hours (multi-skilled cover included).</p>
      </div>`;

    host().querySelectorAll("[data-w]").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.w === "0") { week = null; load(); } else shiftWeek(Number(b.dataset.w));
    }));
    document.getElementById("planRun")?.addEventListener("click", runPlanner);
    document.getElementById("planPdf").addEventListener("click", async () => {
      try { await downloadFile(`/api/mnt/reports/plan.pdf${mntFilters.query({ week: board.week })}`, `Maintenance_Plan_${board.week}.pdf`); }
      catch (error) { showToast(error.message, "error"); }
    });
    document.getElementById("planChanges").addEventListener("click", changesPanel);
    mntFilters.render(document.getElementById("planFilters"), load);
    wireCards();
  }

  function findCard(id) {
    return board.cards.find(c => c.planId === id) || board.backlog.find(c => c.planId === id);
  }

  function wireCards() {
    host().querySelectorAll(".plan-card").forEach(el => {
      const card = findCard(Number(el.dataset.plan));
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
        if (!dragging || col.classList.contains("blocked") || col.dataset.date === dragging.plannedDate) return;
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
        <p class="modal-text">From <strong>${fmt.day(card.plannedDate)}</strong> to <strong>${fmt.day(date)}</strong>.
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
          <dt>Planned</dt><dd>${fmt.day(p.plannedDate)} (planned week ${escapeHtml(p.plannedWeek)}, ends ${fmt.day(detail.plannedWeekEnds)})</dd>
          <dt>Due</dt><dd>${fmt.day(p.dueDate)}</dd>
          <dt>Machine</dt><dd>${escapeHtml(detail.machine.name)} · ${escapeHtml(detail.machine.type)} · ${escapeHtml(detail.machine.department)}</dd>
          <dt>Labour</dt><dd>Mech ${fmt.hours(detail.task.mechHours)} h · Elec ${fmt.hours(detail.task.elecHours)} h</dd>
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
      body: `<div class="form-grid"><label>New date <input name="date" type="date" min="${board.today}" value="${card.plannedDate >= board.today ? card.plannedDate : board.today}" /></label></div>`,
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
