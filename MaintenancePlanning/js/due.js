// Due list: every machine × task with % of interval used, projected due date and RAG
// (green below threshold, amber planned, red at risk / overdue / due but not planned,
// grey when it needs a "last done" baseline). Above it, the reported issues waiting for each machine's
// next service; anyone can report one from here.
const dueModule = (() => {
  let rows = [];
  let reported = [];   // open reported issues
  let ragFilter = "";

  function host() { return document.getElementById("dueContent"); }

  function trigger(r) {
    if (r.triggerType === "Hours") return `every ${fmt.hours(r.intervalHours, 0)} h`;
    if (r.triggerType === "Calendar") return `every ${r.intervalDays} days`;
    return `${fmt.hours(r.intervalHours, 0)} h or ${r.intervalDays} days`;
  }

  function dueText(r) {
    if (!r.dueDate) return "—";
    const d = r.daysToDue;
    const rel = d < 0 ? `${-d} day${d === -1 ? "" : "s"} overdue` : d === 0 ? "today" : `in ${d} day${d === 1 ? "" : "s"}`;
    return `${fmt.day(r.dueDate)}<small class="${d < 0 ? "text-red" : ""}">${rel}</small>`;
  }

  function planText(r) {
    if (!r.plan) return "—";
    const flags = [r.plan.status === "Missed" ? "Missed" : "", r.plan.atRisk ? "At risk" : "", r.plan.labourShort ? "Labour short" : ""]
      .filter(Boolean).join(" · ");
    return `<button type="button" class="link-btn" data-week="${escapeHtml(isoWeek(r.plan.plannedDate))}">${fmt.day(r.plan.plannedDate)}</button>
            ${flags ? `<small class="text-red">${escapeHtml(flags)}</small>` : ""}`;
  }

  function pctBar(r) {
    if (r.pctUsed == null) return "—";
    const pct = Math.min(Number(r.pctUsed), 120);
    const cls = r.pctUsed >= 100 ? "red" : r.pctUsed >= r.dueThresholdPct ? "amber" : "green";
    return `<div class="pct-cell"><div class="pct-bar"><span class="${cls}" style="width:${pct / 1.2}%"></span></div>${fmt.pct(r.pctUsed)}</div>`;
  }

  // Hours run over the last 7 days (SCADA machines): shows a machine that's stood idle
  function lastWeek(r) {
    if (r.last7Days == null) return `<span class="muted">—</span>`;
    return `${fmt.hours(r.last7Days, 0)} h${r.last7Days === 0 ? `<small>not running</small>` : ""}`;
  }

  // "2 issues" beside a machine that has reported issues waiting
  function issueBadge(machineId) {
    const n = reported.filter(i => i.machineId === machineId).length;
    return n ? ` <button type="button" class="issue-badge" data-issues="${machineId}" title="Reported issues for its next service">${n} issue${n === 1 ? "" : "s"}</button>` : "";
  }

  // Reported issues waiting for their machine's next service
  function issuesCard() {
    if (!reported.length) return "";
    const list = [...reported].sort((a, b) => a.machine.localeCompare(b.machine, "en", { numeric: true }));
    return `
      <div class="card" id="dueIssues">
        <h2 class="card-title">Reported issues for the next service (${reported.length})</h2>
        <table class="mnt-table compact">
          <thead><tr><th>Machine</th><th>Issue</th><th>Needs</th><th>Goes with</th><th>Reported</th><th></th></tr></thead>
          <tbody>${list.map(i => `
            <tr>
              <td><strong>${escapeHtml(i.machine)}</strong></td>
              <td class="issue-note">${escapeHtml(i.note)}</td>
              <td>${escapeHtml(mntIssues.need(i))}</td>
              <td>${i.planOpen ? `<button type="button" class="link-btn" data-week="${escapeHtml(isoWeek(i.plannedDate))}">${escapeHtml(mntIssues.goesWith(i))}</button>`
                                 : `<span class="muted">${escapeHtml(mntIssues.goesWith(i))}</span>`}</td>
              <td>${escapeHtml(i.reportedBy || "")}<small>${fmt.utc(i.reportedAt)}</small></td>
              <td>${i.canEdit ? `<button type="button" class="secondary-btn small" data-edit-issue="${i.issueId}">Edit</button>` : ""}</td>
            </tr>`).join("")}</tbody>
        </table>
      </div>`;
  }

  function wireIssues() {
    document.querySelectorAll("#dueIssues [data-week]").forEach(b =>
      b.addEventListener("click", () => navigateTo("plan", { week: b.dataset.week })));
    document.querySelectorAll("#dueIssues [data-edit-issue]").forEach(b =>
      b.addEventListener("click", () => mntIssues.open({ issue: reported.find(i => i.issueId === Number(b.dataset.editIssue)), done: load })));
  }

  function renderRows() {
    const search = (document.getElementById("dueSearch")?.value || "").trim().toLowerCase();
    const shown = rows
      .filter(r => !ragFilter || r.rag === ragFilter)
      .filter(r => !search || `${r.machine} ${r.machineName} ${r.task}`.toLowerCase().includes(search))
      .sort((a, b) => a.sort - b.sort || (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || a.machine.localeCompare(b.machine, "en", { numeric: true }));
    const manager = mntMeta.isManager();

    document.getElementById("dueRows").innerHTML = shown.map(r => `
      <tr>
        <td class="rag-cell"><span class="rag rag-${r.rag}" title="${escapeHtml(r.ragText)}"></span>${escapeHtml(r.ragText)}</td>
        <td><strong>${escapeHtml(r.machine)}</strong>${issueBadge(r.machineId)}<small>${escapeHtml(r.type)} · ${escapeHtml(r.group || r.department)}</small></td>
        <td>${escapeHtml(r.task)}<small>${escapeHtml(trigger(r))} · M ${fmt.hours(r.mechHours)} h / E ${fmt.hours(r.elecHours)} h</small></td>
        <td>${pctBar(r)}${r.hoursUsed != null ? `<small>${fmt.hours(r.hoursUsed, 0)} h used${r.ratePerDay ? ` · ${fmt.hours(r.ratePerDay)} h/day` : ""}</small>` : ""}</td>
        <td>${lastWeek(r)}</td>
        <td>${dueText(r)}</td>
        <td>${planText(r)}</td>
        <td class="due-notes">${r.issues.length ? `<span class="text-red">${escapeHtml(r.issues.join("; "))}</span>` : ""}
            ${r.blocked ? `<small>blocked: ${escapeHtml(r.blocked)}</small>` : ""}</td>
        <td class="due-actions">${manager ? `<button type="button" class="secondary-btn small" data-baseline="${r.machineId}:${r.taskId}">Last done</button>` : ""}
          <button type="button" class="secondary-btn small" data-report="${r.machineId}">Report issue</button></td>
      </tr>`).join("") || `<tr><td colspan="9" class="empty">Nothing to show.</td></tr>`;

    document.querySelectorAll("#dueRows [data-week]").forEach(b =>
      b.addEventListener("click", () => navigateTo("plan", { week: b.dataset.week })));
    document.querySelectorAll("#dueRows [data-report]").forEach(b =>
      b.addEventListener("click", () => mntIssues.open({ machineId: Number(b.dataset.report), done: load })));
    document.querySelectorAll("#dueRows [data-issues]").forEach(b =>
      b.addEventListener("click", () => document.getElementById("dueIssues")?.scrollIntoView({ behavior: "smooth" })));
    document.querySelectorAll("#dueRows [data-baseline]").forEach(b =>
      b.addEventListener("click", () => {
        const [m, t] = b.dataset.baseline.split(":").map(Number);
        baseline(rows.find(r => r.machineId === m && r.taskId === t));
      }));
  }

  function baseline(r) {
    const usesHours = r.triggerType !== "Calendar";
    mntModal.open({
      title: `Last done – ${r.machine} ${r.task}`,
      body: `
        <p class="modal-text">When this task was last done on ${escapeHtml(r.machine)}. The counter runs from here, and resets each time a planned job is completed.</p>
        <div class="form-grid">
          <label>Date last done <input name="lastDoneDate" type="date" value="${escapeHtml(r.lastDoneDate || "")}" max="${ymd(new Date())}" /></label>
          ${usesHours ? `<label>Run hours then <input name="lastDoneHours" type="number" step="0.1" min="0" value="${r.lastDoneHours ?? r.currentHours ?? ""}" />
             <small>Now: ${fmt.hours(r.currentHours)} h</small></label>` : ""}
        </div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Save", kind: "primary",
          onClick: async dlg => {
            const f = readForm(dlg);
            const res = await api.mntPut("/due/baseline", { machineId: r.machineId, taskId: r.taskId, ...f });
            showToast(res.message, "success");
            load();
          }
        }
      ]
    });
  }

  function summary() {
    const count = rag => rows.filter(r => r.rag === rag).length;
    const chip = (rag, label) =>
      `<button type="button" class="chip ${ragFilter === rag ? "active" : ""}" data-rag="${rag}">
         ${rag ? `<span class="rag rag-${rag}"></span>` : ""}${label} <strong>${rag ? count(rag) : rows.length}</strong></button>`;
    return chip("", "All") + chip("red", "At risk / overdue") + chip("amber", "Planned") + chip("green", "OK") + chip("grey", "Needs last done");
  }

  function render(data) {
    const manager = mntMeta.isManager();
    host().innerHTML = `
      <div class="card">
        <div class="page-tools">
          <div id="dueFilters"></div>
          <div class="tool-group">
            <input id="dueSearch" type="search" placeholder="Search machine or task…" />
            <button type="button" id="dueReport" class="secondary-btn">Report an issue</button>
            ${manager ? `<button type="button" id="dueRunPlanner" class="primary-btn">Run planner</button>` : ""}
          </div>
        </div>
        <div class="chips" id="dueChips">${summary()}</div>
        <div class="table-wrap">
          <table class="mnt-table">
            <thead><tr>
              <th>Status</th><th>Machine</th><th>Task</th><th>Interval used</th><th>Last 7 days</th><th>Projected due</th>
              <th>Planned</th><th>Notes</th><th></th>
            </tr></thead>
            <tbody id="dueRows"></tbody>
          </table>
        </div>
        <p class="hint">Found something that can wait for the next service? Report an issue: it goes with the machine's next planned job, adding its days and labour.
          Planning starts at each task's threshold (usually 90% of the interval), or ${data.horizonDays} days before a calendar due date.
          "Last 7 days" is the hours the machine ran this past week, from SCADA.</p>
      </div>
      ${issuesCard()}`;

    mntFilters.render(document.getElementById("dueFilters"), load);
    document.getElementById("dueSearch").addEventListener("input", renderRows);
    document.getElementById("dueChips").addEventListener("click", e => {
      const chip = e.target.closest("[data-rag]");
      if (!chip) return;
      ragFilter = chip.dataset.rag;
      document.getElementById("dueChips").innerHTML = summary();
      renderRows();
    });
    document.getElementById("dueRunPlanner")?.addEventListener("click", runPlanner);
    document.getElementById("dueReport").addEventListener("click", () => mntIssues.open({ done: load }));
    wireIssues();
    renderRows();
  }

  async function runPlanner() {
    const btn = document.getElementById("dueRunPlanner");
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

  async function load() {
    if (!host().innerHTML) host().innerHTML = `<div class="card">Loading due list…</div>`;
    try {
      await mntMeta.get();
      const data = await api.mntGet(`/due${mntFilters.query()}`);
      rows = data.rows;
      reported = data.issues || [];
      render(data);
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load the due list: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
