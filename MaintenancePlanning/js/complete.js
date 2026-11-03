// Complete: phone-friendly. Pick a planned job → work through its checklist → hours at
// completion (prefilled from SCADA / the last meter reading) → sign off. Managers also see
// completed jobs waiting for their sign-off.
const completeModule = (() => {
  let data = null;

  function host() { return document.getElementById("completeContent"); }

  function jobButton(p) {
    const late = p.status === "Missed" || p.plannedDate < data.today;
    return `
      <button type="button" class="job-btn ${late ? "late" : ""}" data-plan="${p.planId}">
        <span class="job-main"><strong>${escapeHtml(p.machine)}</strong> ${escapeHtml(p.task)}</span>
        <span class="job-sub">${fmt.day(p.plannedDate)}${p.status === "Missed" ? " · Missed" : ""}${p.atRisk ? " · At risk" : ""}
          · ${[p.mechHours > 0 ? `Mech ${fmt.hours(p.mechHours)} h` : "", p.elecHours > 0 ? `Elec ${fmt.hours(p.elecHours)} h` : "",
               p.issueCount ? `+${p.issueCount} reported issue${p.issueCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}</span>
      </button>`;
  }

  function renderList() {
    const today = data.today;
    const weekEnd = addDays(mondayOf(today), 6);
    const groups = [
      ["Overdue / missed", data.open.filter(p => p.plannedDate < today || p.status === "Missed")],
      ["Today", data.open.filter(p => p.plannedDate === today && p.status !== "Missed")],
      ["Rest of this week", data.open.filter(p => p.plannedDate > today && p.plannedDate <= weekEnd && p.status !== "Missed")],
      ["Later", data.open.filter(p => p.plannedDate > weekEnd && p.status !== "Missed")]
    ];
    const manager = mntMeta.isManager();

    host().innerHTML = `
      <div class="complete-wrap">
        <div class="card">
          <div id="completeFilters"></div>
          ${groups.map(([title, jobs], i) => jobs.length || i < 2 ? `
            <details class="job-group" ${i < 3 ? "open" : ""}>
              <summary>${escapeHtml(title)} <span class="muted">(${jobs.length})</span></summary>
              ${jobs.map(jobButton).join("") || `<p class="muted">None.</p>`}
            </details>` : "").join("")}
        </div>
        ${manager && data.awaitingSignOff.length ? `
          <div class="card">
            <h3 class="card-title">Waiting for sign-off (${data.awaitingSignOff.length})</h3>
            ${data.awaitingSignOff.map(p => `
              <div class="signoff-row">
                <span><strong>${escapeHtml(p.machine)}</strong> ${escapeHtml(p.task)} <span class="muted">· done ${fmt.day(p.completedDate)}</span></span>
                <button type="button" class="link-btn" data-view="${p.planId}">View</button>
                <button type="button" class="primary-btn small" data-signoff="${p.planId}">Sign off</button>
              </div>`).join("")}
          </div>` : ""}
      </div>`;

    mntFilters.render(document.getElementById("completeFilters"), () => load());
    host().querySelectorAll("[data-plan]").forEach(b => b.addEventListener("click", () => openJob(Number(b.dataset.plan))));
    host().querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => viewDone(Number(b.dataset.view))));
    host().querySelectorAll("[data-signoff]").forEach(b => b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const res = await api.mntPost(`/plan/${b.dataset.signoff}/sign-off`);
        showToast(res.message, "success");
        load();
      } catch (error) {
        showToast(error.message, "error");
        b.disabled = false;
      }
    }));
  }

  async function openJob(planId) {
    let d;
    try { d = await api.mntGet(`/plan/${planId}`); } catch (error) { showToast(error.message, "error"); return; }
    const p = d.plan;
    const manager = mntMeta.isManager();
    const checklist = d.task.checklist || [];
    const usesHours = d.machine.hoursSource !== "None";
    const today = data.today;

    host().innerHTML = `
      <div class="complete-wrap">
        <form class="card complete-form" id="completeForm">
          <button type="button" class="link-btn" id="completeBack">← All jobs</button>
          <h2>${escapeHtml(d.machine.code)} – ${escapeHtml(d.task.name)}</h2>
          <p class="muted">${escapeHtml(d.machine.name)} · planned ${fmt.day(p.plannedDate)} · due ${fmt.day(p.dueDate)}</p>
          ${d.task.description ? `<p>${escapeHtml(d.task.description)}</p>` : ""}

          <h3>1. Checklist</h3>
          ${checklist.length ? `<ol class="checklist">${checklist.map((item, i) => `
            <li>
              <label class="check-line"><input type="checkbox" data-item="${i}" /> <span>${escapeHtml(item)}</span></label>
              <input type="text" class="check-note" data-note="${i}" placeholder="Note (optional)" maxlength="300" />
            </li>`).join("")}</ol>` : `<p class="muted">This task has no checklist.</p>`}

          ${d.issues?.length ? `
            <h3>Reported issues</h3>
            <p class="muted small">Tick the ones fixed on this job. Any left unticked go on to ${escapeHtml(d.machine.code)}'s next planned job.</p>
            <ul class="checklist issue-checks">${d.issues.map(i => `
              <li><label class="check-line"><input type="checkbox" data-fixed="${i.issueId}" />
                <span>${escapeHtml(i.note)} <span class="muted">· ${escapeHtml(mntIssues.need(i))}${i.reportedBy ? ` · ${escapeHtml(i.reportedBy)}` : ""}</span></span></label></li>`).join("")}</ul>` : ""}

          <h3>2. Hours and date</h3>
          <div class="form-grid">
            ${usesHours && d.machine.hoursSource === "ScadaShift" ? `<label>Hours since last maintenance (SCADA)
              <input name="hoursAtCompletion" type="number" step="0.1" min="0" inputmode="decimal" value="${d.currentHours ?? ""}" />
              <small>For the record. Reset the counter in SCADA as usual – the hours here restart from 0 when you complete.</small></label>`
            : usesHours && d.machine.hoursResetOnService ? `<label>Hours on the meter before the service
              <input name="hoursAtCompletion" type="number" step="0.1" min="0" inputmode="decimal" value="${d.currentHours ?? ""}" />
              <small>For the record. This meter shows hours since service, so the hours restart from 0 when you complete.</small></label>`
            : usesHours ? `<label>Run hours at completion
              <input name="hoursAtCompletion" type="number" step="0.1" min="0" inputmode="decimal" value="${d.currentHours ?? ""}" />
              <small>${d.currentHours != null ? `From ${d.machine.hoursSource === "Scada" ? "SCADA" : "the last meter reading"}, ${fmt.dateTime(d.readingAt)}` : "No reading – enter the meter hours"}</small></label>` : ""}
            <label>Completed on <input name="completedDate" type="date" value="${today}" max="${today}" /></label>
          </div>

          <div id="lateBox" class="late-box hidden">
            <p class="text-red">This is after its planned week (ended ${fmt.day(d.plannedWeekEnds)}), so it counts as late.</p>
            <div class="form-grid">
              <label>Reason <select name="delayReasonCode">${reasonOptions(d.suggestedDelayReason || "")}</select></label>
              <label class="span-2">Reason notes <input name="delayNotes" maxlength="500" /></label>
            </div>
          </div>

          <h3>3. Sign off</h3>
          <label>Notes <textarea name="notes" maxlength="1000" placeholder="Anything found, parts used…"></textarea></label>
          ${manager ? `<label class="check-line"><input type="checkbox" name="signOff" checked /> <span>Sign off as manager</span></label>` : ""}
          <div class="form-message" id="completeMessage"></div>
          <button type="submit" class="primary-btn big">Sign off and complete</button>
        </form>
      </div>`;

    const form = document.getElementById("completeForm");
    const dateInput = form.querySelector("[name=completedDate]");
    const lateCheck = () => document.getElementById("lateBox").classList.toggle("hidden", dateInput.value <= d.plannedWeekEnds);
    dateInput.addEventListener("change", lateCheck);
    lateCheck();
    document.getElementById("completeBack").addEventListener("click", () => load());

    form.addEventListener("submit", async e => {
      e.preventDefault();
      const f = readForm(form);
      const items = checklist.map((item, i) => ({
        item,
        done: form.querySelector(`[data-item="${i}"]`).checked,
        note: form.querySelector(`[data-note="${i}"]`).value.trim() || null
      }));
      const notDone = items.filter(x => !x.done).length;
      if (notDone && !(await mntModal.confirm("Checklist not finished", `${notDone} checklist item${notDone === 1 ? " isn't" : "s aren't"} ticked. Complete the job anyway?`, "Complete anyway"))) return;
      const submit = form.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        const res = await api.mntPost(`/plan/${planId}/complete`, {
          completedDate: f.completedDate, hoursAtCompletion: f.hoursAtCompletion, checklist: items, notes: f.notes,
          delayReasonCode: f.completedDate > d.plannedWeekEnds ? f.delayReasonCode : null, delayNotes: f.delayNotes,
          signOff: !!f.signOff,
          fixedIssueIds: [...form.querySelectorAll("[data-fixed]:checked")].map(x => Number(x.dataset.fixed))
        });
        showToast(res.message, "success");
        load();
      } catch (error) {
        document.getElementById("completeMessage").textContent = error.message;
        submit.disabled = false;
      }
    });
  }

  async function viewDone(planId) {
    let d;
    try { d = await api.mntGet(`/plan/${planId}`); } catch (error) { showToast(error.message, "error"); return; }
    const c = d.completion;
    const items = Array.isArray(c?.checklist) ? c.checklist : [];
    mntModal.open({
      title: `${d.machine.code} – ${d.task.name}`,
      body: `
        <dl class="detail-list">
          <dt>Completed</dt><dd>${fmt.day(c.completedDate)} by ${escapeHtml(c.completedBy)}</dd>
          <dt>Hours</dt><dd>${fmt.hours(c.hoursAtCompletion)}</dd>
          ${c.notes ? `<dt>Notes</dt><dd>${escapeHtml(c.notes)}</dd>` : ""}
        </dl>
        ${items.length ? `<ul class="plain">${items.map(x => `<li>${x.done ? "✔" : "✘"} ${escapeHtml(x.item)}${x.note ? ` – <em>${escapeHtml(x.note)}</em>` : ""}</li>`).join("")}</ul>` : ""}
        ${d.issues?.length ? `<h3>Issues fixed</h3><ul class="plain">${d.issues.map(i => `<li>✔ ${escapeHtml(i.note)}</li>`).join("")}</ul>` : ""}`,
      actions: [{ label: "Close" }]
    });
  }

  async function load(params) {
    host().innerHTML = `<div class="card">Loading jobs…</div>`;
    try {
      await mntMeta.get();
      data = await api.mntGet(`/plan/open${mntFilters.query()}`);
      if (params?.planId) openJob(params.planId);
      else renderList();
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load jobs: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
