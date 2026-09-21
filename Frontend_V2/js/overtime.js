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
  const colour = status === "Approved" ? "#16a34a" : status === "Rejected" ? "#c0392b" : "#b45309";
  const bg     = status === "Approved" ? "#f0fdf4" : status === "Rejected" ? "#fef2f2" : "#fff7ed";
  return `<span style="font-size:11px;font-weight:800;color:${colour};background:${bg};border:1px solid ${colour}33;border-radius:999px;padding:2px 9px;">${label}</span>`;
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
              <textarea id="otReason" rows="3" required placeholder="What was the overtime for?" style="width:100%;border:1px solid #e2e8f0;border-radius:10px;padding:8px;font-family:inherit;"></textarea>
            </label>
            <button type="submit" class="primary-btn" style="grid-column:1 / -1;">Submit for approval</button>
          </form>
          <div id="otFormMsg" class="form-message" style="margin-top:8px;"></div>
        </section>

        <section class="cost-control-card">
          <h3>My credit balance</h3>
          <div id="otBalance" style="font-size:32px;font-weight:900;color:#1e3a5f;">–</div>
          <p style="color:#64748b;font-size:12px;margin:2px 0 10px;">Banked credit hours available to take as time off.</p>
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
        msg.style.color = "#16a34a"; msg.textContent = res.message || "Submitted.";
        document.getElementById("otForm").reset();
        await overtimeModule.refresh();
      } catch (err) {
        msg.style.color = "#c0392b"; msg.textContent = err.message;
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
        ? ledger.map(l => `<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid #f1f5f9;">
             <span>${l.entryType}${l.notes ? " · " + l.notes : ""}</span>
             <span style="font-weight:800;color:${l.hours < 0 ? "#c0392b" : "#16a34a"};">${l.hours > 0 ? "+" : ""}${Number(l.hours).toFixed(2)}h</span>
           </div>`).join("")
        : `<p style="color:#94a3b8;">No credit activity yet.</p>`;
      // My entries
      document.getElementById("otMine").innerHTML = mine.length
        ? `<table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="text-align:left;color:#64748b;">
              <th style="padding:4px 8px;">Date</th><th style="padding:4px 8px;">Hours</th>
              <th style="padding:4px 8px;">Reason</th><th style="padding:4px 8px;">Status</th></tr></thead>
            <tbody>${mine.map(o => `<tr style="border-top:1px solid #f1f5f9;">
              <td style="padding:4px 8px;">${otFmtDate(o.workDate)}</td>
              <td style="padding:4px 8px;">${Number(o.hours).toFixed(2)}</td>
              <td style="padding:4px 8px;">${o.reason || ""}${o.rejectionReason ? `<br><span style="color:#c0392b;font-size:11px;">Rejected: ${o.rejectionReason}</span>` : ""}</td>
              <td style="padding:4px 8px;">${otStatusPill(o.status, o.approvalType)}</td>
            </tr>`).join("")}</tbody></table>`
        : `<p style="color:#94a3b8;">No overtime logged yet.</p>`;
    } catch { /* leave as-is */ }
  }
};

// ── Manager tab ────────────────────────────────────────────────────────────
const overtimeAdminModule = {
  async load() {
    const host = document.getElementById("overtimeAdminContent");
    if (!host) return;
    host.classList.remove("placeholder-panel");
    host.innerHTML = `
      <section class="cost-control-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <h3 style="margin:0;">Overtime summary</h3>
          <div style="display:flex;gap:6px;align-items:center;">
            <input type="date" id="otStatFrom" style="border:1px solid #e2e8f0;border-radius:8px;padding:4px 8px;" />
            <input type="date" id="otStatTo" style="border:1px solid #e2e8f0;border-radius:8px;padding:4px 8px;" />
            <button type="button" id="otStatBtn" class="secondary-btn">Update</button>
          </div>
        </div>
        <div id="otStats" style="display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:14px;"></div>
        <div id="otStatsByType" style="margin-top:12px;"></div>
      </section>

      <section class="cost-control-card" style="margin-top:16px;">
        <h3>Pending approvals</h3>
        <div id="otPending"></div>
      </section>

      <section class="cost-control-card" style="margin-top:16px;">
        <h3>Team credit balances</h3>
        <div id="otBalances"></div>
      </section>

      <section class="cost-control-card" style="margin-top:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <h3 style="margin:0;">All overtime</h3>
          <div style="display:flex;gap:6px;align-items:center;">
            <input type="date" id="otFilterFrom" style="border:1px solid #e2e8f0;border-radius:8px;padding:4px 8px;" />
            <input type="date" id="otFilterTo" style="border:1px solid #e2e8f0;border-radius:8px;padding:4px 8px;" />
            <select id="otFilterStatus" style="border:1px solid #e2e8f0;border-radius:8px;padding:4px 8px;">
              <option value="">All statuses</option>
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
            </select>
            <button type="button" id="otFilterBtn" class="secondary-btn">Filter</button>
            <button type="button" id="otExportXlsx" class="secondary-btn" title="Download the filtered overtime as Excel">⬇ Excel</button>
            <button type="button" id="otExportPdf" class="secondary-btn" title="Download the filtered overtime as PDF">⬇ PDF</button>
          </div>
        </div>
        <div id="otAll" style="margin-top:10px;"></div>
      </section>
    `;

    // Default the summary period to the current month
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    document.getElementById("otStatFrom").value = first.toISOString().slice(0,10);
    document.getElementById("otStatTo").value = now.toISOString().slice(0,10);
    document.getElementById("otStatBtn").addEventListener("click", () => overtimeAdminModule.loadStats());

    document.getElementById("otFilterBtn").addEventListener("click", () => overtimeAdminModule.loadAll());
    document.getElementById("otExportXlsx").addEventListener("click", () => overtimeAdminModule.exportReport("excel"));
    document.getElementById("otExportPdf").addEventListener("click", () => overtimeAdminModule.exportReport("pdf"));
    await Promise.all([overtimeAdminModule.loadStats(), overtimeAdminModule.loadPending(), overtimeAdminModule.loadBalances(), overtimeAdminModule.loadAll()]);
  },

  // Download the current filtered overtime as an Excel or PDF file.
  // File downloads need the auth header, so we fetch a blob rather than navigating.
  async exportReport(format) {
    const from = document.getElementById("otFilterFrom").value;
    const to   = document.getElementById("otFilterTo").value;
    const status = document.getElementById("otFilterStatus").value;
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (status) p.set("status", status);
    const btn = document.getElementById(format === "excel" ? "otExportXlsx" : "otExportPdf");
    const original = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "…"; }
    try {
      const res = await fetch(`${API_BASE}/api/overtime/report/${format}?${p.toString()}`, {
        headers: apiState && apiState.token ? { Authorization: `Bearer ${apiState.token}` } : {}
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") || "";
      const m = cd.match(/filename="?([^"]+)"?/i);
      const fname = m ? m[1] : `Overtime.${format === "excel" ? "xlsx" : "pdf"}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fname;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message, "error"); else alert(err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = original; }
    }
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
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;">
          <div style="font-size:11px;font-weight:800;color:#94a3b8;text-transform:uppercase;">${label}</div>
          <div style="font-size:24px;font-weight:900;color:#1e3a5f;margin-top:4px;">${value}</div>
          ${sub ? `<div style="font-size:12px;color:#64748b;margin-top:2px;">${sub}</div>` : ""}
        </div>`;
      el.innerHTML =
        tile("Overtime worked", `${Number(s.totalHours).toFixed(1)}h`, `${s.entryCount} entr${s.entryCount===1?"y":"ies"}`) +
        tile("Highest", s.topPerson ? s.topPerson.name : "—", s.topPerson ? `${Number(s.topPerson.hours).toFixed(1)}h` : "") +
        tile("Total cost (pay hours)", `£${Number(s.totalCost).toLocaleString("en-GB",{minimumFractionDigits:2})}`, "") +
        tile("Biggest area", s.biggestArea ? s.biggestArea.area : "—", s.biggestArea ? `${Number(s.biggestArea.hours).toFixed(1)}h` : "");
      byTypeEl.innerHTML = (s.byType||[]).length
        ? `<div style="display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:#475569;">${s.byType.map(t=>`<span><b>${t.timeType}:</b> ${Number(t.hours).toFixed(1)}h</span>`).join("")}</div>`
        : "";
    } catch { el.innerHTML = ""; }
  },

  async loadPending() {
    const el = document.getElementById("otPending");
    try {
      const list = await apiRequest("/api/overtime/pending").catch(() => []);
      if (!list.length) { el.innerHTML = `<p style="color:#94a3b8;">Nothing awaiting approval.</p>`; return; }
      el.innerHTML = list.map(o => `
        <div style="border:1px solid #e2e8f0;border-radius:12px;padding:12px;margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;font-weight:800;">
            <span>${o.userName}${o.salaryNo ? ` <span style="font-weight:400;color:#94a3b8;">#${o.salaryNo}</span>` : ""}</span><span>${Number(o.hours).toFixed(2)}h · ${otFmtDate(o.workDate)}</span>
          </div>
          <div style="font-size:12px;color:#64748b;margin:4px 0;">${[o.timeType, o.areaName, o.chargeCode, o.activityName].filter(Boolean).join(" · ")}${o.pay != null ? ` · £${Number(o.pay).toFixed(2)}` : ""}</div>
          <p style="color:#475569;font-size:13px;margin:6px 0;">${o.reason || ""}</p>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="primary-btn" style="font-size:12px;padding:4px 16px;" data-ot-approve="${o.overtimeEntryId}">Approve</button>
            <button class="danger-btn" style="font-size:12px;padding:4px 16px;" data-ot-reject="${o.overtimeEntryId}">Reject</button>
          </div>
        </div>`).join("");

      el.querySelectorAll("[data-ot-approve]").forEach(btn => btn.addEventListener("click", async () => {
        await overtimeAdminModule.decide(btn.dataset.otApprove, "approve", null, null);
      }));
      el.querySelectorAll("[data-ot-reject]").forEach(btn => btn.addEventListener("click", async () => {
        const reason = prompt("Reason for rejection:");
        if (reason === null) return;
        await overtimeAdminModule.decide(btn.dataset.otReject, "reject", null, reason);
      }));
    } catch { el.innerHTML = `<p style="color:#c0392b;">Could not load approvals.</p>`; }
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
            <tbody>${rows.map(r => `<tr style="border-top:1px solid #f1f5f9;">
              <td style="padding:4px 8px;">${r.userName}</td>
              <td style="padding:4px 8px;text-align:right;font-weight:800;color:${r.balance < 0 ? "#c0392b" : "#1e3a5f"};">${Number(r.balance).toFixed(2)}h</td>
            </tr>`).join("")}</tbody></table>`
        : `<p style="color:#94a3b8;">No credit balances yet.</p>`;
    } catch { el.innerHTML = `<p style="color:#c0392b;">Could not load balances.</p>`; }
  },

  async loadAll() {
    const el = document.getElementById("otAll");
    const from = document.getElementById("otFilterFrom").value;
    const to   = document.getElementById("otFilterTo").value;
    const status = document.getElementById("otFilterStatus").value;
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    if (status) p.set("status", status);
    try {
      const list = await apiRequest(`/api/overtime/all?${p.toString()}`).catch(() => []);
      if (!list.length) { el.innerHTML = `<p style="color:#94a3b8;">No overtime for this filter.</p>`; return; }
      const paidTotal = list.filter(o => o.status === "Approved" && o.approvalType === "Paid").reduce((s, o) => s + Number(o.hours), 0);
      const creditTotal = list.filter(o => o.status === "Approved" && o.approvalType === "Credit").reduce((s, o) => s + Number(o.hours), 0);
      el.innerHTML = `
        <div style="display:flex;gap:16px;font-size:12px;color:#475569;margin-bottom:8px;">
          <span>Approved paid: <b>${paidTotal.toFixed(2)}h</b></span>
          <span>Approved credit: <b>${creditTotal.toFixed(2)}h</b></span>
        </div>
        <div style="overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap;">
          <thead><tr style="text-align:left;color:#64748b;">
            <th style="padding:4px 8px;">Date</th><th style="padding:4px 8px;">Who</th>
            <th style="padding:4px 8px;">Salary&nbsp;No</th>
            <th style="padding:4px 8px;">Type</th><th style="padding:4px 8px;">Hours</th>
            <th style="padding:4px 8px;">Pay&nbsp;£</th><th style="padding:4px 8px;">Area</th>
            <th style="padding:4px 8px;">Charge</th>
            <th style="padding:4px 8px;">Activity</th><th style="padding:4px 8px;">Reason</th>
            <th style="padding:4px 8px;">Auth</th>
            <th style="padding:4px 8px;">Status</th></tr></thead>
          <tbody>${list.map(o => `<tr style="border-top:1px solid #f1f5f9;">
            <td style="padding:4px 8px;">${otFmtDate(o.workDate)}</td>
            <td style="padding:4px 8px;">${o.userName}</td>
            <td style="padding:4px 8px;">${o.salaryNo || ""}</td>
            <td style="padding:4px 8px;">${o.timeType || ""}</td>
            <td style="padding:4px 8px;">${Number(o.hours).toFixed(2)}</td>
            <td style="padding:4px 8px;">${o.pay != null ? Number(o.pay).toFixed(2) : ""}</td>
            <td style="padding:4px 8px;">${o.areaName || ""}</td>
            <td style="padding:4px 8px;">${o.chargeCode || ""}</td>
            <td style="padding:4px 8px;">${o.activityName || ""}</td>
            <td style="padding:4px 8px;white-space:normal;">${o.reason || ""}</td>
            <td style="padding:4px 8px;">${o.auth || ""}</td>
            <td style="padding:4px 8px;">${otStatusPill(o.status, o.approvalType)}</td>
          </tr>`).join("")}</tbody></table></div>`;
    } catch { el.innerHTML = `<p style="color:#c0392b;">Could not load overtime.</p>`; }
  }
};

window.overtimeModule = overtimeModule;
window.overtimeAdminModule = overtimeAdminModule;
