// Reports: schedule adherence (against the week each job was first planned in) with labour
// availability alongside, plus the weekly plan and adherence PDFs.
const reportsModule = (() => {
  let from = null;
  let to = null;
  let data = null;

  function host() { return document.getElementById("reportsContent"); }

  const pctClass = p => (p == null ? "" : p >= 90 ? "good" : p >= 75 ? "warn" : "bad");

  function groupTable(title, groups) {
    return `
      <div>
        <h3 class="card-title">${escapeHtml(title)}</h3>
        <table class="mnt-table compact">
          <thead><tr><th></th><th class="num">Planned</th><th class="num">On time</th><th class="num">Late</th><th class="num">Missed</th><th class="num">Adherence</th></tr></thead>
          <tbody>${groups.map(g => `<tr><td><strong>${escapeHtml(g.key)}</strong></td><td class="num">${g.planned}</td><td class="num">${g.onTime}</td>
            <td class="num">${g.late}</td><td class="num">${g.missed}</td><td class="num ${pctClass(g.adherencePct)}">${fmt.pct(g.adherencePct)}</td></tr>`).join("")
            || `<tr><td colspan="6" class="empty">No jobs.</td></tr>`}</tbody>
        </table>
      </div>`;
  }

  function render() {
    const h = data.headline;
    const manager = mntMeta.isManager();
    const tile = (label, value, cls = "") => `<div class="tile ${cls}"><span>${escapeHtml(label)}</span><strong>${value}</strong></div>`;

    host().innerHTML = `
      <div class="card">
        <div class="page-tools">
          <div class="tool-group">
            <label class="inline">Planned weeks from <input type="date" id="repFrom" value="${from}" /></label>
            <label class="inline">to <input type="date" id="repTo" value="${to}" /></label>
          </div>
          <div class="tool-group">
            <button type="button" class="secondary-btn" id="repPlanPdf">Weekly plan PDF</button>
            <button type="button" class="primary-btn" id="repAdhPdf">Adherence PDF</button>
          </div>
        </div>
        <div id="repFilters"></div>

        <div class="tiles">
          ${tile("Adherence", fmt.pct(h.adherencePct), pctClass(h.adherencePct))}
          ${tile("Planned", h.planned)}
          ${tile("On time", h.onTime, "good")}
          ${tile("Late", h.late, "warn")}
          ${tile("Missed", h.missed, "bad")}
          ${tile("Still open", h.open)}
          ${tile("Cancelled", data.cancelled, "muted")}
        </div>
        <p class="hint">Adherence = on time ÷ (on time + late + missed), measured against the week each job was first planned in.
          Jobs whose week hasn't finished are "still open"; cancelled jobs don't count.</p>

        <h3 class="card-title">Trend by week</h3>
        <div class="table-wrap"><table class="mnt-table compact trend">
          <thead><tr><th>Week</th><th class="num">Planned</th><th class="num">On time</th><th class="num">Late</th><th class="num">Missed</th>
            <th class="num">Open</th><th>Adherence</th><th>Labour available</th></tr></thead>
          <tbody>${data.byWeek.map(w => `<tr>
            <td>${escapeHtml(w.week)} <span class="muted">${fmt.day(w.monday)}</span></td>
            <td class="num">${w.planned}</td><td class="num">${w.onTime}</td><td class="num">${w.late}</td><td class="num">${w.missed}</td><td class="num">${w.open}</td>
            <td><div class="pct-cell"><div class="pct-bar wide"><span class="${pctClass(w.adherencePct) === "good" ? "green" : pctClass(w.adherencePct) === "warn" ? "amber" : "red"}" style="width:${w.adherencePct ?? 0}%"></span></div>${fmt.pct(w.adherencePct)}</div></td>
            <td><div class="pct-cell"><div class="pct-bar wide"><span class="blue" style="width:${w.labourAvailabilityPct ?? 0}%"></span></div>${fmt.pct(w.labourAvailabilityPct)}</div></td>
          </tr>`).join("")}</tbody>
        </table></div>
        <p class="hint">Labour available = rostered hours less holiday, sickness and other absence – read a poor week against it.</p>

        <div class="grid-2">
          ${groupTable("By trade", data.byTrade)}
          ${groupTable("By machine type", data.byType)}
        </div>
        <div class="grid-2">
          ${groupTable("By machine", data.byMachine)}
          <div>
            <h3 class="card-title">Late and missed – reasons</h3>
            <table class="mnt-table compact"><thead><tr><th>Reason</th><th class="num">Late</th><th class="num">Missed</th></tr></thead>
              <tbody>${data.byReason.map(r => `<tr><td>${escapeHtml(r.key)}</td><td class="num">${r.late}</td><td class="num">${r.missed}</td></tr>`).join("")
                || `<tr><td colspan="3" class="empty">None.</td></tr>`}</tbody></table>
          </div>
        </div>

        <h3 class="card-title">Late and missed jobs (${data.lateMissed.length})</h3>
        <div class="table-wrap"><table class="mnt-table compact">
          <thead><tr><th>Week</th><th>Machine</th><th>Task</th><th>Outcome</th><th>Completed</th><th>Reason</th><th>Notes</th></tr></thead>
          <tbody>${data.lateMissed.map(r => `<tr>
            <td>${escapeHtml(r.plannedWeek)}</td><td><strong>${escapeHtml(r.machine)}</strong></td><td>${escapeHtml(r.task)}</td>
            <td class="${r.outcome === "Missed" ? "bad" : "warn"}">${escapeHtml(r.outcome)}</td><td>${fmt.day(r.completedDate)}</td>
            <td>${manager ? `<select data-reason="${r.planId}">${reasonOptions(r.reasonCode || "", "No reason given")}</select>` : escapeHtml(r.reason)}</td>
            <td>${escapeHtml(r.notes || "")}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">None.</td></tr>`}</tbody>
        </table></div>
      </div>`;

    mntFilters.render(document.getElementById("repFilters"), load);
    const dates = () => { from = document.getElementById("repFrom").value || from; to = document.getElementById("repTo").value || to; load(); };
    document.getElementById("repFrom").addEventListener("change", dates);
    document.getElementById("repTo").addEventListener("change", dates);
    document.getElementById("repAdhPdf").addEventListener("click", async () => {
      try { await downloadFile(`/api/mnt/reports/adherence.pdf${mntFilters.query({ from, to })}`, "Schedule_Adherence.pdf"); }
      catch (error) { showToast(error.message, "error"); }
    });
    document.getElementById("repPlanPdf").addEventListener("click", planPdfDialog);
    host().querySelectorAll("[data-reason]").forEach(sel => sel.addEventListener("change", async () => {
      if (!sel.value) return;
      try {
        const res = await api.mntPut(`/plan/${sel.dataset.reason}/reason`, { reasonCode: sel.value });
        showToast(res.message, "success");
        load();
      } catch (error) {
        showToast(error.message, "error");
      }
    }));
  }

  function planPdfDialog() {
    const thisMonday = mondayOf(ymd(new Date()));
    mntModal.open({
      title: "Weekly maintenance plan PDF",
      body: `<div class="form-grid">
               <label>Any day in the week <input name="day" type="date" value="${thisMonday}" /></label>
               <label>Layout
                 <select name="layout">
                   <option value="week">Engineering weekly plan (Saturday – Friday)</option>
                   <option value="detail">Detailed plan with labour (Monday – Sunday)</option>
                 </select></label>
             </div>
             <p class="muted small">Uses the filters above.</p>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Download", kind: "primary",
          onClick: async dlg => {
            const f = readForm(dlg);
            const day = f.day || thisMonday;
            if (f.layout === "week") {
              await downloadFile(`/api/mnt/reports/week.pdf${mntFilters.query({ start: day })}`, "Weekly_Maintenance_Plan.pdf");
              return;
            }
            const week = isoWeek(day);
            await downloadFile(`/api/mnt/reports/plan.pdf${mntFilters.query({ week })}`, `Maintenance_Plan_${week}.pdf`);
          }
        }
      ]
    });
  }

  async function load() {
    if (!from) {
      const monday = mondayOf(ymd(new Date()));
      from = addDays(monday, -77);
      to = addDays(monday, 6);
    }
    if (!host().innerHTML) host().innerHTML = `<div class="card">Loading report…</div>`;
    try {
      await mntMeta.get();
      data = await api.mntGet(`/reports/adherence${mntFilters.query({ from, to })}`);
      render();
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load the report: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
