// ── Overtime module ────────────────────────────────────────────────────────
// Two surfaces share this file:
//   • Engineer page (#overtimePage)      — log overtime, see own status + credit balance
//   • Manager tab   (#overtimeAdminPage) — approvals, all overtime, team balances, report
// Both call apiRequest directly so no changes to api.js are needed.

const overtimeState = { mine: [], balance: 0, ledger: [] };

function otFmtDate(v) {
  if (!v) return "";
  const d = new Date(v);
  return isNaN(d) ? v : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
function otStatusPill(status, type) {
  const label = status === "Approved" ? `Approved – ${type || ""}`.trim() : status;
  const colour = status === "Approved" ? "#15916f" : status === "Rejected" ? "#d63a47" : "#8a5a00";
  const bg     = status === "Approved" ? "#e3f8f3" : status === "Rejected" ? "#ffeff0" : "#fff6de";
  return `<span style="font-size:11px;font-weight:600;color:${colour};background:${bg};border:1px solid ${colour}33;border-radius:999px;padding:2px 9px;">${projEsc(label)}</span>`;
}

// ── Engineer page ──────────────────────────────────────────────────────────
const overtimeModule = {
  async load() {
    const host = document.getElementById("overtimeContent");
    if (!host) return;
    host.classList.remove("placeholder-panel");
    host.innerHTML = `
      <div class="cost-controls-grid">
        <section class="cost-control-card">
          <h3>Log overtime</h3>
          <form id="otForm" class="cost-form-grid">
            <label>Date worked<input type="date" id="otDate" required /></label>
            <label>Hours<input type="number" id="otHours" min="0" step="0.25" required /></label>
            <label style="grid-column:1 / -1;">Reason
              <textarea id="otReason" rows="3" required placeholder="What was the overtime for?" style="width:100%;border:1px solid var(--line);border-radius:10px;padding:8px;font-family:inherit;"></textarea>
            </label>
            <button type="submit" class="primary-btn" style="grid-column:1 / -1;">Submit for approval</button>
          </form>
          <div id="otFormMsg" class="form-message" style="margin-top:8px;"></div>
        </section>

        <section class="cost-control-card">
          <h3>My credit balance</h3>
          <div id="otBalance" style="font-size:32px;font-weight:700;color:var(--blue-dark);">–</div>
          <p style="color:var(--muted);font-size:12px;margin:2px 0 10px;">Banked credit hours available to take as time off.</p>
          <div id="otLedger" style="font-size:12px;"></div>
        </section>
      </div>

      <section class="cost-control-card" style="margin-top:16px;">
        <h3>My overtime</h3>
        <div id="otMine"></div>
      </section>
    `;

    document.getElementById("otForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("otFormMsg");
      try {
        const payload = {
          workDate: document.getElementById("otDate").value,
          hours: parseFloat(document.getElementById("otHours").value),
          reason: document.getElementById("otReason").value.trim()
        };
        if (!payload.workDate || !payload.hours || !payload.reason) {
          msg.textContent = "Date, hours and reason are all required."; return;
        }
        const res = await apiRequest("/api/overtime/log", { method: "POST", body: JSON.stringify(payload) });
        msg.style.color = "#15916f"; msg.textContent = res.message || "Submitted.";
        document.getElementById("otForm").reset();
        await overtimeModule.refresh();
      } catch (err) {
        msg.style.color = "#d63a47"; msg.textContent = err.message;
      }
    });

    await overtimeModule.refresh();
  },

  async refresh() {
    try {
      const [mine, bal] = await Promise.all([
        apiRequest("/api/overtime/mine").catch(() => []),
        apiRequest("/api/overtime/my-balance").catch(() => ({ balance: 0, ledger: [] }))
      ]);
      // Balance
      document.getElementById("otBalance").textContent = `${Number(bal.balance || 0).toFixed(2)}h`;
      const ledger = bal.ledger || [];
      document.getElementById("otLedger").innerHTML = ledger.length
        ? ledger.map(l => `<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid var(--surface-soft);">
             <span>${projEsc(l.entryType)}${l.notes ? " · " + projEsc(l.notes) : ""}</span>
             <span style="font-weight:600;color:${l.hours < 0 ? "#d63a47" : "#15916f"};">${l.hours > 0 ? "+" : ""}${Number(l.hours).toFixed(2)}h</span>
           </div>`).join("")
        : `<p style="color:var(--slate);">No credit activity yet.</p>`;
      // My entries
      document.getElementById("otMine").innerHTML = mine.length
        ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="text-align:left;color:var(--muted);">
              <th style="padding:4px 8px;">Date</th><th style="padding:4px 8px;">Hours</th>
              <th style="padding:4px 8px;">Reason</th><th style="padding:4px 8px;">Status</th></tr></thead>
            <tbody>${mine.map(o => `<tr style="border-top:1px solid var(--surface-soft);">
              <td style="padding:4px 8px;">${otFmtDate(o.workDate)}</td>
              <td style="padding:4px 8px;">${Number(o.hours).toFixed(2)}</td>
              <td style="padding:4px 8px;">${projEsc(o.reason || "")}${o.rejectionReason ? `<br><span style="color:var(--red);font-size:11px;">Rejected: ${projEsc(o.rejectionReason)}</span>` : ""}</td>
              <td style="padding:4px 8px;">${otStatusPill(o.status, o.approvalType)}</td>
            </tr>`).join("")}</tbody></table>`
        : `<p style="color:var(--slate);">No overtime logged yet.</p>`;
    } catch { /* leave as-is */ }
  }
};

// Palette + Chart.js helpers for the overtime admin pies
// Fixed order; anything past the eighth slice is grey (the key names them all)
const OT_PALETTE = ["#0f94a8","#d98a00","#6b5bc7","#5b8f1f","#c8457f","#3a74cc","#d2572f","#1a9c76"];
const otCharts = {};
async function otEnsureChart() {
  if (window.Chart) return true;
  try {
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "chart.umd.min.js"; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    return !!window.Chart;
  } catch { return false; }
}
function otPie(canvasId, labels, values) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart) return;
  if (otCharts[canvasId]) otCharts[canvasId].destroy();
  otCharts[canvasId] = new Chart(canvas, {
    type: "doughnut",
    data: { labels, datasets: [{ data: values, backgroundColor: labels.map((_, i) => OT_PALETTE[i] || "#a9b7c6"), borderWidth: 2, borderColor: "#fff" }] },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: "55%",
      plugins: {
        legend: { position: "right", labels: { boxWidth: 12, font: { size: 11 } } },
        tooltip: { callbacks: { label(ctx) {
          const t = ctx.dataset.data.reduce((s, v) => s + (v || 0), 0);
          const pct = t ? ((ctx.parsed / t) * 100).toFixed(1) : "0.0";
          return `  £${Number(ctx.parsed).toLocaleString("en-GB", { minimumFractionDigits: 2 })} (${pct}%)`;
        } } }
      }
    }
  });
}

// ── Manager tab ────────────────────────────────────────────────────────────
const overtimeAdminModule = {
  _allList: [],   // last fetched All-overtime rows (before client person/type/area filter)

  async load() {
    const host = document.getElementById("overtimeAdminContent");
    if (!host) return;
    host.classList.remove("placeholder-panel");
    host.innerHTML = `
      <section class="cost-control-card">
        <h3>Pending approvals</h3>
        <div id="otPending"></div>
      </section>

      <section class="cost-control-card" style="margin-top:16px;">
        <div class="ot-toolbar">
          <div class="ot-filter-grid" style="max-width:340px;">
            <label>From<input type="date" id="otStatFrom" /></label>
            <label>To<input type="date" id="otStatTo" /></label>
          </div>
          <div class="ot-filter-actions">
            <button type="button" id="otStatBtn" class="secondary-btn">Update summary</button>
          </div>
        </div>
        <div id="otStats" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:16px;"></div>
        <div id="otStatsByType" style="margin-top:12px;"></div>
      </section>

      <section class="cost-control-card" style="margin-top:16px;">
        <h3>Team credit balances</h3>
        <div id="otBalances"></div>
      </section>

      <section class="cost-control-card" style="margin-top:16px;">
        <h3 style="margin:0 0 12px;">All overtime</h3>
        <div class="ot-toolbar">
          <div class="ot-filter-grid">
            <label>From<input type="date" id="otFilterFrom" /></label>
            <label>To<input type="date" id="otFilterTo" /></label>
            <label>Status<select id="otFilterStatus">
              <option value="">All statuses</option>
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
            </select></label>
            <label>Person<select id="otFilterPerson"><option value="">All people</option></select></label>
            <label>Type<select id="otFilterType"><option value="">All types</option></select></label>
            <label>Area<select id="otFilterArea"><option value="">All areas</option></select></label>
          </div>
          <div class="ot-filter-actions">
            <button type="button" id="otFilterBtn" class="secondary-btn">Apply</button>
            <button type="button" id="otExportXlsx" class="secondary-btn" title="Export the current filter selection to Excel">⬇ Excel</button>
            <button type="button" id="otExportPdf" class="secondary-btn" title="Export the current filter selection to PDF">⬇ PDF</button>
          </div>
        </div>
        <div id="otAll" style="margin-top:14px;"></div>
      </section>

      <section class="cost-control-card" style="margin-top:16px;">
        <h3 style="margin:0 0 12px;">Pay hours for HR</h3>
        <div class="ot-toolbar">
          <div class="ot-filter-grid" style="max-width:340px;">
            <label>From<input type="date" id="otPayFrom" /></label>
            <label>To<input type="date" id="otPayTo" /></label>
          </div>
          <div class="ot-filter-actions">
            <button type="button" id="otPayBtn" class="secondary-btn">Update</button>
            <button type="button" id="otPayXlsx" class="secondary-btn" title="Export pay hours to Excel">⬇ Excel</button>
          </div>
        </div>
        <p style="color:var(--muted);font-size:12px;margin:10px 0 0;">Approved <b>Pay Hours</b> accrued per person over the selected period, for submission to HR.</p>
        <div id="otPayTable" style="margin-top:12px;"></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px;margin-top:16px;">
          <div>
            <div style="font-size:12px;font-weight:600;color:var(--slate);text-transform:uppercase;margin-bottom:6px;">Pay hours by area</div>
            <div style="height:260px;position:relative;"><canvas id="otPieArea"></canvas></div>
          </div>
          <div>
            <div style="font-size:12px;font-weight:600;color:var(--slate);text-transform:uppercase;margin-bottom:6px;">Pay hours by activity category</div>
            <div style="height:260px;position:relative;"><canvas id="otPieCategory"></canvas></div>
          </div>
        </div>
      </section>
    `;

    // Default all periods to the current month
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const firstStr = pdYmd(first);
    const nowStr = pdYmd(now);
    document.getElementById("otStatFrom").value = firstStr;
    document.getElementById("otStatTo").value = nowStr;
    document.getElementById("otPayFrom").value = firstStr;
    document.getElementById("otPayTo").value = nowStr;
    document.getElementById("otStatBtn").addEventListener("click", () => overtimeAdminModule.loadStats());
    document.getElementById("otPayBtn").addEventListener("click", () => overtimeAdminModule.loadPaySummary());
    document.getElementById("otPayXlsx").addEventListener("click", () => overtimeAdminModule.exportPaySummary());

    document.getElementById("otFilterBtn").addEventListener("click", () => overtimeAdminModule.loadAll());
    ["otFilterPerson","otFilterType","otFilterArea"].forEach(id =>
      document.getElementById(id).addEventListener("change", () => overtimeAdminModule.renderAll()));
    document.getElementById("otExportXlsx").addEventListener("click", () => overtimeAdminModule.exportReport("excel"));
    document.getElementById("otExportPdf").addEventListener("click", () => overtimeAdminModule.exportReport("pdf"));
    await Promise.all([
      overtimeAdminModule.loadPending(), overtimeAdminModule.loadStats(),
      overtimeAdminModule.loadBalances(), overtimeAdminModule.loadAll(),
      overtimeAdminModule.loadPaySummary()
    ]);
  },

  // Fetch a file endpoint with the auth header and trigger a browser download.
  async downloadFile(path, fallbackName, btn) {
    const original = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "…"; }
    try {
      const res = await fetch(`${API_BASE}${path}`, {
        headers: apiState && apiState.token ? { Authorization: `Bearer ${apiState.token}` } : {}
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const m = cd.match(/filename="?([^"]+)"?/i);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = m ? m[1] : fallbackName;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message, "error"); else alert(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = original; }
    }
  },

  // Export the All-overtime view — using the WHOLE filter selection (date, status,
  // person, type, area) so the file matches exactly what's on screen.
  async exportReport(format) {
    const p = new URLSearchParams();
    const set = (id, key) => { const v = document.getElementById(id).value; if (v) p.set(key, v); };
    set("otFilterFrom", "from");
    set("otFilterTo", "to");
    set("otFilterStatus", "status");
    set("otFilterPerson", "person");
    set("otFilterType", "type");
    set("otFilterArea", "area");
    const btn = document.getElementById(format === "excel" ? "otExportXlsx" : "otExportPdf");
    await overtimeAdminModule.downloadFile(
      `/api/overtime/report/${format}?${p.toString()}`,
      `Overtime.${format === "excel" ? "xlsx" : "pdf"}`, btn);
  },

  // Export the HR pay-hours summary to Excel
  async exportPaySummary() {
    const p = new URLSearchParams();
    const from = document.getElementById("otPayFrom").value;
    const to   = document.getElementById("otPayTo").value;
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    await overtimeAdminModule.downloadFile(
      `/api/overtime/pay-summary/excel?${p.toString()}`, "Overtime_PayHours.xlsx",
      document.getElementById("otPayXlsx"));
  },

  async loadStats() {
    const from = document.getElementById("otStatFrom").value;
    const to   = document.getElementById("otStatTo").value;
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    const el = document.getElementById("otStats");
    const byTypeEl = document.getElementById("otStatsByType");
    try {
      const s = await apiRequest(`/api/overtime/stats?${p.toString()}`).catch(() => null);
      if (!s) { el.innerHTML = ""; return; }
      const tile = (label, value, sub) => `
        <div style="background:var(--surface-soft);border:1px solid var(--line);border-radius:12px;padding:14px;">
          <div style="font-size:11px;font-weight:600;color:var(--slate);text-transform:uppercase;">${projEsc(label)}</div>
          <div style="font-size:24px;font-weight:700;color:var(--blue-dark);margin-top:4px;">${projEsc(value)}</div>
          ${sub ? `<div style="font-size:12px;color:var(--muted);margin-top:2px;">${projEsc(sub)}</div>` : ""}
        </div>`;
      el.innerHTML =
        tile("Overtime worked", `${Number(s.totalHours).toFixed(1)}h`, `${s.entryCount} entr${s.entryCount===1?"y":"ies"}`) +
        tile("Total cost (pay hours)", `£${Number(s.totalCost).toLocaleString("en-GB",{minimumFractionDigits:2})}`, "") +
        tile("Biggest area", s.biggestArea ? s.biggestArea.area : "—", s.biggestArea ? `${Number(s.biggestArea.hours).toFixed(1)}h` : "");
      byTypeEl.innerHTML = (s.byType||[]).length
        ? `<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--muted);">${s.byType.map(t=>`<span><b>${projEsc(t.timeType)}:</b> ${Number(t.hours).toFixed(1)}h</span>`).join("")}</div>`
        : "";
    } catch { el.innerHTML = ""; }
  },

  async loadPending() {
    const el = document.getElementById("otPending");
    try {
      const list = await apiRequest("/api/overtime/pending").catch(() => []);
      if (!list.length) { el.innerHTML = `<p style="color:var(--slate);">Nothing awaiting approval.</p>`; return; }
      el.innerHTML = list.map(o => `
        <div style="border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;font-weight:600;">
            <span>${projEsc(o.userName)}${o.salaryNo ? ` <span style="font-weight:400;color:var(--slate);">#${projEsc(o.salaryNo)}</span>` : ""}</span><span>${Number(o.hours).toFixed(2)}h · ${otFmtDate(o.workDate)}</span>
          </div>
          <div style="font-size:12px;color:var(--muted);margin:4px 0;">${projEsc([o.timeType, o.areaName, o.chargeCode, o.activityName].filter(Boolean).join(" · "))}${o.pay != null ? ` · £${Number(o.pay).toFixed(2)}` : ""}</div>
          <p style="color:var(--muted);font-size:13px;margin:6px 0;">${projEsc(o.reason || "")}</p>
          ${Number(o.userId) === getCurrentUserId() ? `<p style="margin:0;font-size:12px;color:var(--muted);">This is yours: another manager needs to decide it.</p>` : `<div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="primary-btn" style="font-size:12px;padding:4px 16px;" data-ot-approve="${o.overtimeEntryId}">Approve</button>
            <button class="danger-btn" style="font-size:12px;padding:4px 16px;" data-ot-reject="${o.overtimeEntryId}">Reject</button>
          </div>`}
        </div>`).join("");

      el.querySelectorAll("[data-ot-approve]").forEach(btn => btn.addEventListener("click", async () => {
        await overtimeAdminModule.decide(btn.dataset.otApprove, "approve", null, null);
      }));
      el.querySelectorAll("[data-ot-reject]").forEach(btn => btn.addEventListener("click", async () => {
        const reason = prompt("Reason for rejection:");
        if (reason === null) return;
        await overtimeAdminModule.decide(btn.dataset.otReject, "reject", null, reason);
      }));
    } catch { el.innerHTML = `<p style="color:var(--red);">Could not load approvals.</p>`; }
  },

  async decide(id, decision, approvalType, rejectionReason) {
    try {
      await apiRequest("/api/overtime/decide", {
        method: "POST",
        body: JSON.stringify({ overtimeEntryId: Number(id), decision, approvalType, rejectionReason })
      });
      await Promise.all([overtimeAdminModule.loadPending(), overtimeAdminModule.loadBalances(), overtimeAdminModule.loadAll()]);
    } catch (err) { showToast ? showToast(err.message, "error") : alert(err.message); }
  },

  async loadBalances() {
    const el = document.getElementById("otBalances");
    try {
      const rows = await apiRequest("/api/overtime/balances").catch(() => []);
      el.innerHTML = rows.length
        ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">
            <tbody>${rows.map(r => `<tr style="border-top:1px solid var(--surface-soft);">
              <td style="padding:4px 8px;">${projEsc(r.userName)}</td>
              <td style="padding:4px 8px;text-align:right;font-weight:600;color:${r.balance < 0 ? "#d63a47" : "#086575"};">${Number(r.balance).toFixed(2)}h</td>
            </tr>`).join("")}</tbody></table>`
        : `<p style="color:var(--slate);">No credit balances yet.</p>`;
    } catch { el.innerHTML = `<p style="color:var(--red);">Could not load balances.</p>`; }
  },

  async loadAll() {
    const from = document.getElementById("otFilterFrom").value;
    const to   = document.getElementById("otFilterTo").value;
    const status = document.getElementById("otFilterStatus").value;
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (status) p.set("status", status);
    try {
      overtimeAdminModule._allList = await apiRequest(`/api/overtime/all?${p.toString()}`).catch(() => []);
    } catch { overtimeAdminModule._allList = []; }
    overtimeAdminModule.populateFilterOptions();
    overtimeAdminModule.renderAll();
  },

  // Populate the person/type/area dropdowns from the fetched list, keeping current picks
  populateFilterOptions() {
    const list = overtimeAdminModule._allList || [];
    const fill = (id, values, allLabel) => {
      const sel = document.getElementById(id); if (!sel) return;
      const cur = sel.value;
      const opts = [...new Set(values.filter(Boolean))].sort();
      sel.innerHTML = `<option value="">${allLabel}</option>` + opts.map(v => `<option value="${projEsc(v)}">${projEsc(v)}</option>`).join("");
      if (opts.includes(cur)) sel.value = cur;
    };
    fill("otFilterPerson", list.map(o => o.userName), "All people");
    fill("otFilterType", list.map(o => o.timeType), "All types");
    fill("otFilterArea", list.map(o => o.areaName), "All areas");
  },

  renderAll() {
    const el = document.getElementById("otAll");
    if (!el) return;
    const person = document.getElementById("otFilterPerson").value;
    const type   = document.getElementById("otFilterType").value;
    const area   = document.getElementById("otFilterArea").value;
    const list = (overtimeAdminModule._allList || []).filter(o =>
      (!person || o.userName === person) &&
      (!type   || o.timeType === type) &&
      (!area   || o.areaName === area));
    if (!list.length) { el.innerHTML = `<p style="color:var(--slate);">No overtime for this filter.</p>`; return; }
    const paidTotal = list.filter(o => o.status === "Approved" && o.approvalType === "Paid").reduce((s, o) => s + Number(o.hours), 0);
    const creditTotal = list.filter(o => o.status === "Approved" && o.approvalType === "Credit").reduce((s, o) => s + Number(o.hours), 0);
    el.innerHTML = `
      <div style="display:flex;gap:16px;font-size:12px;color:var(--muted);margin-bottom:8px;">
        <span>Showing <b>${list.length}</b> entr${list.length===1?"y":"ies"}</span>
        <span>Approved paid: <b>${paidTotal.toFixed(2)}h</b></span>
        <span>Approved credit: <b>${creditTotal.toFixed(2)}h</b></span>
      </div>
      <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap;">
        <thead><tr style="text-align:left;color:var(--muted);">
          <th style="padding:4px 8px;">Date</th><th style="padding:4px 8px;">Who</th>
          <th style="padding:4px 8px;">Salary&nbsp;No</th>
          <th style="padding:4px 8px;">Type</th><th style="padding:4px 8px;">Hours</th>
          <th style="padding:4px 8px;">Pay&nbsp;£</th><th style="padding:4px 8px;">Area</th>
          <th style="padding:4px 8px;">Charge</th>
          <th style="padding:4px 8px;">Activity</th><th style="padding:4px 8px;">Reason</th>
          <th style="padding:4px 8px;">Auth</th>
          <th style="padding:4px 8px;">Status</th></tr></thead>
        <tbody>${list.map(o => `<tr style="border-top:1px solid var(--surface-soft);">
          <td style="padding:4px 8px;">${otFmtDate(o.workDate)}</td>
          <td style="padding:4px 8px;">${projEsc(o.userName)}</td>
          <td style="padding:4px 8px;">${projEsc(o.salaryNo || "")}</td>
          <td style="padding:4px 8px;">${projEsc(o.timeType || "")}</td>
          <td style="padding:4px 8px;">${Number(o.hours).toFixed(2)}</td>
          <td style="padding:4px 8px;">${o.pay != null ? Number(o.pay).toFixed(2) : ""}</td>
          <td style="padding:4px 8px;">${projEsc(o.areaName || "")}</td>
          <td style="padding:4px 8px;">${projEsc(o.chargeCode || "")}</td>
          <td style="padding:4px 8px;">${projEsc(o.activityName || "")}</td>
          <td style="padding:4px 8px;white-space:normal;">${projEsc(o.reason || "")}</td>
          <td style="padding:4px 8px;">${projEsc(o.auth || "")}</td>
          <td style="padding:4px 8px;">${otStatusPill(o.status, o.approvalType)}</td>
        </tr>`).join("")}</tbody></table></div>`;
  },

  // HR: Pay Hours accrued per person over a period, plus pay-by-area / pay-by-category pies
  async loadPaySummary() {
    const from = document.getElementById("otPayFrom").value;
    const to   = document.getElementById("otPayTo").value;
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    const tableEl = document.getElementById("otPayTable");
    let s;
    try { s = await apiRequest(`/api/overtime/pay-summary?${p.toString()}`); }
    catch { if (tableEl) tableEl.innerHTML = `<p style="color:var(--red);">Could not load pay hours.</p>`; return; }

    const people = s.byPerson || [];
    tableEl.innerHTML = people.length
      ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr style="text-align:left;color:var(--muted);">
            <th style="padding:4px 8px;">Name</th><th style="padding:4px 8px;">Salary&nbsp;No</th>
            <th style="padding:4px 8px;text-align:right;">Pay hours</th>
            <th style="padding:4px 8px;text-align:right;">Pay £</th></tr></thead>
          <tbody>${people.map(r => `<tr style="border-top:1px solid var(--surface-soft);">
            <td style="padding:4px 8px;">${projEsc(r.name)}</td>
            <td style="padding:4px 8px;">${projEsc(r.salaryNo || "")}</td>
            <td style="padding:4px 8px;text-align:right;font-weight:700;">${Number(r.hours).toFixed(2)}</td>
            <td style="padding:4px 8px;text-align:right;font-weight:600;color:var(--blue-dark);">£${Number(r.pay).toLocaleString("en-GB",{minimumFractionDigits:2})}</td>
          </tr>`).join("")}</tbody>
          <tfoot><tr style="border-top:2px solid var(--line);font-weight:600;">
            <td style="padding:6px 8px;" colspan="2">Total</td>
            <td style="padding:6px 8px;text-align:right;">${Number(s.totalHours).toFixed(2)}</td>
            <td style="padding:6px 8px;text-align:right;color:var(--blue-dark);">£${Number(s.totalPay).toLocaleString("en-GB",{minimumFractionDigits:2})}</td>
          </tr></tfoot></table>`
      : `<p style="color:var(--slate);">No approved pay hours in this period.</p>`;

    // Pies (pay £ by area / by category)
    if (await otEnsureChart()) {
      otPie("otPieArea", (s.byArea||[]).map(x => x.label), (s.byArea||[]).map(x => Number(x.pay)));
      otPie("otPieCategory", (s.byCategory||[]).map(x => x.label), (s.byCategory||[]).map(x => Number(x.pay)));
    }
  }
};

window.overtimeModule = overtimeModule;
window.overtimeAdminModule = overtimeAdminModule;
