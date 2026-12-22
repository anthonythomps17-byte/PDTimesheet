// ============================================================
// DASHBOARD MODULE — Chart.js powered, drill-down modals
// ============================================================

const dashState = {
  data:            null,
  breakdown:       null,
  slicerMode:      "month",
  from:            "",
  to:              "",
  selectedUserId:  null,
  selectedGroupId: 0,
  allUsers:        [],
  allGroups:       [],
  usersLoaded:     false,
  charts:          {}     // Chart.js instances keyed by canvas id
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function dashToday() { return pdYmd(); }

function dashWeekStart(d = new Date()) {
  const x = new Date(d);
  x.setDate(x.getDate() - (x.getDay()+6)%7);
  return pdYmd(x);
}

function dashMonthStart() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-01`;
}

function dashFinancialYearStart() {
  // Financial year runs 1 Apr → 31 Mar
  const now = new Date();
  const y   = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  return `${y}-04-01`;
}

function dashFinancialYearEnd() {
  const now = new Date();
  const y   = now.getMonth() + 1 >= 4 ? now.getFullYear() + 1 : now.getFullYear();
  return `${y}-03-31`;
}

function dashRangeForMode(mode) {
  const t = dashToday();
  if (mode === "week") {   // to Sunday: hours count by the day worked, and are set against the whole week's allocated hours
    const sunday = new Date();
    sunday.setDate(sunday.getDate() - (sunday.getDay() + 6) % 7 + 6);
    return { from: dashWeekStart(), to: pdYmd(sunday) };
  }
  if (mode === "month") return { from: dashMonthStart(), to: t };
  if (mode === "year")  return { from: dashFinancialYearStart(), to: dashFinancialYearEnd() };
  return { from: dashState.from || dashMonthStart(), to: dashState.to || t };
}

function dashCurrentUserId() {
  const u = window.getSessionUser?.();
  return Number(u?.userId || u?.UserId || 0);
}

function dashCurrentUserName() {
  const u = window.getSessionUser?.();
  return u?.fullName || u?.FullName || u?.username || u?.Username || "Me";
}

function dashCanViewAll() {
  return !!(window.isAdmin?.() || window.isManager?.());
}

function dashMoney(v) {
  return "£" + Number(v||0).toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2});
}

function dashNum(v, dp=1) { return Number(v||0).toFixed(dp); }
function dashPct(v)       { return Number(v||0).toFixed(1) + "%"; }

function dashUkDate(v) {
  const s = String(v||"").split("T")[0];
  const p = s.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s;
}

// ── Destroy all Chart.js instances before re-render ───────────────────────────

function dashDestroyCharts() {
  Object.values(dashState.charts).forEach(c => { try { c.destroy(); } catch {} });
  dashState.charts = {};
}

// ── Colour palettes ───────────────────────────────────────────────────────────

const DP = {
  // Projects: fixed order, never repeated; from the eighth on they're grey (the names are in the key)
  project: ["#0f94a8","#6b5bc7","#5b8f1f","#c8457f","#3a74cc","#d2572f","#1a9c76"],
  // Departments: one family of ambers, as parts of "Department support"
  support: ["#b87400","#d98a00","#e5a63d","#edbe74","#f3d5a4"],
  rest:    "#a9b7c6",
  // Work types, the same colours as on My Dashboard
  type:    { project: "#0a7b8e", support: "#d98a00", training: "#6b5bc7", admin: "#5b8f1f", reporting: "#c8457f", other: "#8fa1b5" }
};
const dpColour = (list, i) => list[i] || DP.rest;

// ── Chart.js default config ───────────────────────────────────────────────────

function dashChartDefaults() {
  if (!window.Chart) return;
  Chart.defaults.font.family = "ui-sans-serif, system-ui, Segoe UI, Roboto, Arial, sans-serif";
  Chart.defaults.font.size   = 12;
  Chart.defaults.color       = "#5b6e84";
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.padding       = 16;
  Chart.defaults.plugins.tooltip.backgroundColor     = "#1b2b3d";
  Chart.defaults.plugins.tooltip.titleColor          = "#f7fafd";
  Chart.defaults.plugins.tooltip.bodyColor           = "#c9d7e5";
  Chart.defaults.plugins.tooltip.cornerRadius        = 10;
  Chart.defaults.plugins.tooltip.padding             = 12;
  Chart.defaults.plugins.tooltip.displayColors       = true;
}

// ── Modal system ──────────────────────────────────────────────────────────────

function dashShowModal(title, bodyHtml) {
  // Remove existing modal
  document.getElementById("dashModal")?.remove();

  const modal = document.createElement("div");
  modal.id = "dashModal";
  modal.innerHTML = `
    <div class="dash-modal-backdrop" id="dashModalBackdrop"></div>
    <div class="dash-modal-panel">
      <div class="dash-modal-header">
        <h3 class="dash-modal-title">${projEsc(title)}</h3>
        <button class="dash-modal-close" id="dashModalClose">✕</button>
      </div>
      <div class="dash-modal-body">${bodyHtml}</div>
    </div>
  `;
  document.body.appendChild(modal);

  // Animate in
  requestAnimationFrame(() => modal.classList.add("dash-modal-open"));

  const close = () => {
    modal.classList.remove("dash-modal-open");
    setTimeout(() => modal.remove(), 280);
  };

  document.getElementById("dashModalClose").addEventListener("click", close);
  document.getElementById("dashModalBackdrop").addEventListener("click", close);
  document.addEventListener("keydown", function esc(e) {
    if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc); }
  });
}

// ── Detail panel (side panel for supplier / account drill-down) ───────────────

function dashShowPanel(title, bodyHtml) {
  document.getElementById("dashPanel")?.remove();

  const panel = document.createElement("div");
  panel.id = "dashPanel";
  panel.innerHTML = `
    <div class="dash-panel-backdrop" id="dashPanelBackdrop"></div>
    <div class="dash-panel-drawer">
      <div class="dash-modal-header">
        <h3 class="dash-modal-title">${projEsc(title)}</h3>
        <button class="dash-modal-close" id="dashPanelClose">✕</button>
      </div>
      <div class="dash-modal-body">${bodyHtml}</div>
    </div>
  `;
  document.body.appendChild(panel);

  requestAnimationFrame(() => panel.classList.add("dash-panel-open"));

  const close = () => {
    panel.classList.remove("dash-panel-open");
    setTimeout(() => panel.remove(), 300);
  };

  document.getElementById("dashPanelClose").addEventListener("click", close);
  document.getElementById("dashPanelBackdrop").addEventListener("click", close);
  document.addEventListener("keydown", function esc(e) {
    if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc); }
  });
}

// ── Donut drill-down content ──────────────────────────────────────────────────

function dashDonutDrillDown(label, isProject, d) {
  if (isProject) {
    const project = (d.projectSplit || []).find(p => p.name === label);
    const hours   = project?.hours || 0;
    const entries = (d.perPerson || []).map(p => ({
      name:    p.FullName || p.fullName,
      worked:  p.worked,
      project: p.project,
      support: p.support
    }));

    const rows = entries.filter(e => e.project > 0).map(e => `
      <tr>
        <td><b>${projEsc(e.name)}</b></td>
        <td>${dashNum(e.project)}h</td>
        <td>${e.worked > 0 ? dashNum((e.project/e.worked)*100) : "0.0"}%</td>
      </tr>`).join("");

    dashShowModal(`${label}`, `
      <div class="dash-drill-summary">
        <div class="dash-drill-kpi"><span>Total hours</span><strong>${dashNum(hours)}h</strong></div>
        <div class="dash-drill-kpi"><span>Category</span><strong>Project work</strong></div>
      </div>
      <p style="color:var(--muted);font-size:12px;margin:0 0 12px;">
        Per-person breakdown of project hours in the selected period.
      </p>
      <table class="ledger-table">
        <thead><tr><th>Person</th><th>Project hours</th><th>% of their time</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="3" style="color:var(--muted);">No per-person data available.</td></tr>'}</tbody>
      </table>
    `);
  } else {
    // Department support segment
    const dept  = (d.departmentSplit || []).find(x => x.name === label);
    const hours = dept?.hours || 0;
    const bd    = dashState.breakdown;
    const cats  = (bd?.byDeptAndCategory || []).filter(x => x.department === label);

    const catRows = cats.map(c => `
      <tr>
        <td>${projEsc(c.subCategory)}</td>
        <td>${dashNum(c.hours)}h</td>
        <td>${hours > 0 ? dashNum((c.hours/hours)*100) : "0.0"}%</td>
      </tr>`).join("");

    dashShowModal(`${label}`, `
      <div class="dash-drill-summary">
        <div class="dash-drill-kpi"><span>Support hours</span><strong>${dashNum(hours)}h</strong></div>
        <div class="dash-drill-kpi"><span>Category</span><strong>Department support</strong></div>
      </div>
      <p style="color:var(--muted);font-size:12px;margin:0 0 12px;">
        Activity breakdown for this department in the selected period.
      </p>
      <table class="ledger-table">
        <thead><tr><th>Activity</th><th>Hours</th><th>% of dept support</th></tr></thead>
        <tbody>${catRows || '<tr><td colspan="3" style="color:var(--muted);">No sub-category data. Add activity categories when recording timesheet entries.</td></tr>'}</tbody>
      </table>
    `);
  }
}

// ── Supplier / account detail panel content ───────────────────────────────────

async function dashSupplierPanel(supplierName) {
  dashShowPanel(`${supplierName}`,
    `<div style="padding:24px;text-align:center;color:var(--muted);">Loading transactions…</div>`);

  try {
    // Fetch cost reports for the current date range
    const p = new URLSearchParams({ from: dashState.from, to: dashState.to });
    const result = await apiRequest(`/api/costs/reports?${p.toString()}`);
    const allCosts = Array.isArray(result) ? result : result.reports || result.data || result.items || [];

    const rows  = allCosts.filter(c =>
      (c.supplierName || c.SupplierName || "").toLowerCase() === supplierName.toLowerCase());
    const total = rows.reduce((s, r) => s + Number(r.amount || r.Amount || 0), 0);

    const tableRows = rows.map(r => `
      <tr>
        <td>${dashUkDate(r.requisitionDate || r.RequisitionDate)}</td>
        <td>${projEsc(r.requisitionNumber || r.RequisitionNumber || "")}</td>
        <td>${projEsc(r.notes || r.Notes || "")}</td>
        <td><span class="risk-pill ${(r.costType||r.CostType)==="CAPEX"?"amber":"green"}">${projEsc(r.costType||r.CostType||"")}</span></td>
        <td style="font-weight:700;">${dashMoney(r.amount||r.Amount)}</td>
      </tr>`).join("");

    // Update the already-open panel body
    const body = document.querySelector("#dashPanel .dash-modal-body");
    if (body) body.innerHTML = `
      <div class="dash-drill-summary" style="margin-bottom:16px;">
        <div class="dash-drill-kpi"><span>Total spend</span><strong>${dashMoney(total)}</strong></div>
        <div class="dash-drill-kpi"><span>Transactions</span><strong>${rows.length}</strong></div>
        <div class="dash-drill-kpi"><span>Period</span><strong style="font-size:13px;">${dashState.from} → ${dashState.to}</strong></div>
      </div>
      ${rows.length ? `
      <div style="overflow-x:auto;">
        <table class="ledger-table">
          <thead><tr><th>Date</th><th>Req / PO</th><th>Description</th><th>Type</th><th>Amount</th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>` : `<p style="color:var(--muted);">No transactions found for <b>${projEsc(supplierName)}</b> in this period.</p>`}
    `;
  } catch (err) {
    const body = document.querySelector("#dashPanel .dash-modal-body");
    if (body) body.innerHTML = `<p style="color:var(--red);">${projEsc(err.message)}</p>`;
  }
}

async function dashAccountPanel(accountCode) {
  dashShowPanel(`Account ${accountCode}`,
    `<div style="padding:24px;text-align:center;color:var(--muted);">Loading transactions…</div>`);

  try {
    const p = new URLSearchParams({ from: dashState.from, to: dashState.to });
    const result = await apiRequest(`/api/costs/reports?${p.toString()}`);
    const allCosts = Array.isArray(result) ? result : result.reports || result.data || result.items || [];

    // Match against all three account fields — OPEX costs use opexAccountNumber,
    // CAPEX costs use internalAccountNumber, general costs use accountCode
    const rows = allCosts.filter(c => {
      const ac  = String(c.accountCode          || c.AccountCode          || "").trim();
      const opx = String(c.opexAccountNumber     || c.OpexAccountNumber     || "").trim();
      const int = String(c.internalAccountNumber || c.InternalAccountNumber || "").trim();
      return ac === accountCode || opx === accountCode || int === accountCode;
    });
    const total = rows.reduce((s, r) => s + Number(r.amount || r.Amount || 0), 0);

    const tableRows = rows.map(r => `
      <tr>
        <td>${dashUkDate(r.requisitionDate || r.RequisitionDate)}</td>
        <td>${projEsc(r.supplierName || r.SupplierName || "")}</td>
        <td>${projEsc(r.notes || r.Notes || "")}</td>
        <td><span class="risk-pill ${(r.costType||r.CostType)==="CAPEX"?"amber":"green"}">${projEsc(r.costType||r.CostType||"")}</span></td>
        <td style="font-weight:700;">${dashMoney(r.amount||r.Amount)}</td>
      </tr>`).join("");

    const body = document.querySelector("#dashPanel .dash-modal-body");
    if (body) body.innerHTML = `
      <div class="dash-drill-summary" style="margin-bottom:16px;">
        <div class="dash-drill-kpi"><span>Total spend</span><strong>${dashMoney(total)}</strong></div>
        <div class="dash-drill-kpi"><span>Transactions</span><strong>${rows.length}</strong></div>
        <div class="dash-drill-kpi"><span>Period</span><strong style="font-size:13px;">${dashState.from} → ${dashState.to}</strong></div>
      </div>
      ${rows.length ? `
      <div style="overflow-x:auto;">
        <table class="ledger-table">
          <thead><tr><th>Date</th><th>Supplier</th><th>Description</th><th>Type</th><th>Amount</th></tr></thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>` : `<p style="color:var(--muted);">No transactions found for account <b>${projEsc(accountCode)}</b> in this period.</p>`}
    `;
  } catch (err) {
    const body = document.querySelector("#dashPanel .dash-modal-body");
    if (body) body.innerHTML = `<p style="color:var(--red);">${projEsc(err.message)}</p>`;
  }
}

// ── KPI tile ──────────────────────────────────────────────────────────────────

function dashKpi(label, value, sub, accent) {
  return `<article class="kpi-card" style="--kpi:${accent||"var(--blue)"};">
    <span>${label}</span><strong>${value}</strong>
    ${sub ? `<small style="display:block;margin-top:4px;color:var(--muted);font-size:11px;line-height:1.3;">${sub}</small>` : ""}
  </article>`;
}

function dashInsight(text) {
  if (!text) return "";
  return `<div class="dash-insight"><span>${projEsc(text)}</span></div>`;
}

function dashHolRow(h) {
  const name   = h.fullName  || h.FullName  || "";
  const start  = dashUkDate(h.startDate  || h.StartDate);
  const end    = dashUkDate(h.endDate    || h.EndDate);
  const half   = h.isHalfDay || h.IsHalfDay;
  const extra  = h.usesExtraHoursWorked || h.UsesExtraHoursWorked;
  const notes  = h.notes || h.Notes || "";
  const accent = extra ? "#6b5bc7" : "#15916f";
  const lbl    = extra ? "Extra Hrs" : "Annual";
  return `<tr>
    <td><b>${projEsc(name)}</b></td><td>${start}</td><td>${end}</td>
    <td><span style="display:inline-flex;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:700;background:${accent}1f;color:${accent};">${lbl}</span></td>
    <td>${half?'<span style="color:var(--amber-dark);font-weight:700;">Half day</span>':"Full day"}</td>
    <td style="color:var(--muted);">${projEsc(notes)}</td>
  </tr>`;
}

function dashExtraRow(e, running) {
  const date   = dashUkDate(e.entryDate || e.EntryDate);
  const name   = e.fullName  || e.FullName  || "";
  const hours  = Number(e.hours || e.Hours || 0);
  const type   = e.entryType || e.EntryType || "";
  const reason = e.reason    || e.Reason    || "";
  const col    = hours >= 0 ? "var(--green)" : "var(--red)";
  return `<tr>
    <td>${date}</td><td><b>${projEsc(name)}</b></td>
    <td style="color:${col};font-weight:700;">${hours>=0?"+":""}${hours.toFixed(2)}h</td>
    <td style="font-weight:700;">${running.toFixed(2)}h</td>
    <td>${projEsc(type)}</td><td style="color:var(--muted);">${projEsc(reason)}</td>
  </tr>`;
}

// ── Chart builders ────────────────────────────────────────────────────────────

function dashBuildDonut(d) {
  const canvas = document.getElementById("dashDonut");
  if (!canvas || !window.Chart) return;

  // Build the type-of-work (outer) ring dynamically — Project, Support always; others if present
  const trainingHours  = Number(d.trainingHours || 0);
  const otherHours     = Number(d.otherHours || 0);
  const adminHours     = Number(d.adminHours || 0);
  const reportingHours = Number(d.reportingHours || 0);
  const innerLabels   = ["Project work", "Department support"];
  const innerData     = [d.projectHours, d.supportHours];
  const innerColours  = [DP.type.project, DP.type.support];
  if (trainingHours > 0) {
    innerLabels.push("Training");
    innerData.push(trainingHours);
    innerColours.push(DP.type.training);
  }
  if (adminHours > 0) {
    innerLabels.push("Admin");
    innerData.push(adminHours);
    innerColours.push(DP.type.admin);
  }
  if (reportingHours > 0) {
    innerLabels.push("Reporting");
    innerData.push(reportingHours);
    innerColours.push(DP.type.reporting);
  }
  if (otherHours > 0) {
    innerLabels.push("Other");
    innerData.push(otherHours);
    innerColours.push(DP.type.other);
  }

  const projLabels  = (d.projectSplit   || []).map(x => x.name);
  const projData    = (d.projectSplit   || []).map(x => x.hours);
  const projColours = projLabels.map((_, i) => dpColour(DP.project, i));

  const suppLabels  = (d.departmentSplit || []).map(x => x.name);
  const suppData    = (d.departmentSplit || []).map(x => x.hours);
  const suppColours = suppLabels.map((_, i) => dpColour(DP.support, i));

  // Outer ring: the types of work — Project work total vs Department support total
  // Outer ring: breakdown into individual projects and departments
  // Using separate label arrays per dataset so Chart.js doesn't merge them
  const chart = new Chart(canvas, {
    type: "doughnut",
    data: {
      datasets: [
        {
          // The first dataset is the OUTER ring: types of work
          label:           "Overview",
          data:            innerData,
          backgroundColor: innerColours,
          borderWidth:     3,
          borderColor:     "#fff",
          hoverOffset:     8,
          weight:          0.8,
          _ring:           "inner",
          _labels:         innerLabels
        },
        {
          // OUTER ring: individual projects + departments
          label:           "Detail",
          data:            [...projData, ...suppData],
          backgroundColor: [...projColours, ...suppColours],
          borderWidth:     2,
          borderColor:     "#fff",
          hoverOffset:     12,
          weight:          1.6,
          _ring:           "outer",
          _projCount:      projLabels.length,
          _labels:         [...projLabels, ...suppLabels]
        }
      ]
    },
    options: {
      responsive:          true,
      maintainAspectRatio: true,
      cutout:             "48%",
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title(items) {
              const ds  = items[0]?.dataset;
              const idx = items[0]?.dataIndex;
              return ds?._labels?.[idx] || "";
            },
            label(ctx) {
              const ds    = ctx.dataset;
              const total = ds.data.reduce((s, v) => s + (v||0), 0);
              const pct   = total > 0 ? ((ctx.parsed / total) * 100).toFixed(1) : "0.0";
              return `  ${dashNum(ctx.parsed)}h  (${pct}%)`;
            }
          }
        }
      },
      onClick(event, elements) {
        if (!elements.length) return;
        const el  = elements[0];
        const ds  = chart.data.datasets[el.datasetIndex];
        const lbl = ds._labels?.[el.index] || "";
        if (ds._ring === "outer") {
          const isProject = el.index < ds._projCount;
          dashDonutDrillDown(lbl, isProject, d);
        } else {
          // Outer ring clicked — drill into first project or first dept
          if (el.index === 0 && projLabels.length) dashDonutDrillDown(projLabels[0], true,  d);
          if (el.index === 1 && suppLabels.length) dashDonutDrillDown(suppLabels[0], false, d);
        }
      },
      onHover(event, elements) {
        event.native.target.style.cursor = elements.length ? "pointer" : "default";
      }
    }
  });

  dashState.charts["dashDonut"] = chart;
}

// One series, so one colour: the length of the bar says it all
function dashBuildHBar(canvasId, labels, values, colour, unit, clickFn) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart) return;

  const chart = new Chart(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: [{
        data:            values,
        backgroundColor: colour,
        borderRadius:    4,
        maxBarThickness: 18,
        hoverBackgroundColor: colour
      }]
    },
    options: {
      indexAxis:          "y",
      responsive:         true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(ctx) {
              return `  ${unit === "£"
                ? "£" + Number(ctx.parsed.x).toLocaleString("en-GB", {minimumFractionDigits:2})
                : dashNum(ctx.parsed.x) + "h"}`;
            }
          }
        }
      },
      scales: {
        x: {
          grid: { color: "#f7fafd" },
          ticks: {
            callback(v) {
              return unit === "£"
                ? "£" + Number(v).toLocaleString("en-GB", {maximumFractionDigits:0})
                : v + "h";
            }
          }
        },
        y: {
          grid: { display: false },
          ticks: {
            font: { weight: "bold" },
            callback(v) {
              const lbl = this.getLabelForValue(v);
              return lbl.length > 26 ? lbl.slice(0,24)+"…" : lbl;
            }
          }
        }
      },
      onClick(event, elements) {
        if (!elements.length || !clickFn) return;
        const label = chart.data.labels[elements[0].index];
        clickFn(label);
      },
      onHover(event, elements) {
        event.native.target.style.cursor = (elements.length && clickFn) ? "pointer" : "default";
      }
    }
  });

  dashState.charts[canvasId] = chart;
}

function dashBuildLine(canvasId, seriesData, labels, colours, seriesNames) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart) return;

  const datasets = seriesData.map((data, i) => ({
    label:           seriesNames[i] || `Series ${i+1}`,
    data,
    borderColor:     colours[i],
    backgroundColor: colours[i] + "22",
    borderWidth:     2.5,
    pointBackgroundColor: "#fff",
    pointBorderColor:     colours[i],
    pointBorderWidth:     2,
    pointRadius:          4,
    pointHoverRadius:     6,
    fill:            true,
    tension:         0.35
  }));

  const chart = new Chart(canvas, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive:         true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          display:  true,
          position: "top",
          align:    "end"
        },
        tooltip: {
          callbacks: {
            label(ctx) {
              return `  ${ctx.dataset.label}: ${dashNum(ctx.parsed.y)}h`;
            }
          }
        }
      },
      scales: {
        x: { grid: { color: "#f7fafd" } },
        y: {
          grid:  { color: "#f7fafd" },
          ticks: { callback: v => v + "h" },
          beginAtZero: true
        }
      }
    }
  });

  dashState.charts[canvasId] = chart;
}

function dashBuildCostLine(canvasId, data, labels) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !window.Chart) return;

  const chart = new Chart(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: [{
        type:            "bar",
        label:           "Monthly spend",
        data,
        backgroundColor: "#6b5bc733",
        borderColor:     "#6b5bc7",
        borderWidth:     1.5,
        borderRadius:    6,
        order:           2
      },{
        type:            "line",
        label:           "Trend",
        data,
        borderColor:     "#6b5bc7",
        borderWidth:     2.5,
        pointRadius:     4,
        pointBackgroundColor: "#fff",
        pointBorderColor:     "#6b5bc7",
        pointBorderWidth:     2,
        fill:            false,
        tension:         0.35,
        order:           1
      }]
    },
    options: {
      responsive:         true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label(ctx) {
              return `  ${ctx.dataset.label}: £${Number(ctx.parsed.y).toLocaleString("en-GB",{minimumFractionDigits:2})}`;
            }
          }
        }
      },
      scales: {
        x: { grid: { color: "#f7fafd" } },
        y: {
          grid:  { color: "#f7fafd" },
          ticks: { callback: v => "£" + Number(v).toLocaleString("en-GB",{maximumFractionDigits:0}) },
          beginAtZero: true
        }
      }
    }
  });

  dashState.charts[canvasId] = chart;
}

// ── Legend HTML ───────────────────────────────────────────────────────────────

function dashLegend(items, total) {
  return items.slice(0,12).map(item => {
    const pct = total > 0 ? ((item.value/total)*100).toFixed(1) : "0.0";
    return `<div class="dash-legend-row" style="cursor:pointer;" title="Click donut segment for details">
      <span class="dash-legend-dot" style="background:${item.colour};"></span>
      <span class="dash-legend-label">${projEsc(item.label)}</span>
      <span class="dash-legend-pct">${pct}%</span>
      <span class="dash-legend-val">${item.value.toFixed(1)}h</span>
    </div>`;
  }).join("");
}

// ── Main render ───────────────────────────────────────────────────────────────

function dashRender() {
  const d = dashState.data;
  if (!d) return;

  dashDestroyCharts();

  const host = document.getElementById("dashboardContent");
  const sel  = dashState.selectedUserId;
  const grpId = dashState.selectedGroupId || 0;

  const viewName = !dashCanViewAll()
    ? dashCurrentUserName()
    : grpId > 0
      ? (dashState.allGroups.find(g => Number(g.departmentHolidayCapId||g.DepartmentHolidayCapId) === grpId)?.holidayGroupName || "Group")
      : sel === 0
        ? "All department"
        : (dashState.allUsers.find(u => Number(u.userId||u.UserId) === sel)?.fullName || "Selected user");

  // Data prep
  const projLabels  = (d.projectSplit    || []).map(x => x.name);
  const projData    = (d.projectSplit    || []).map(x => x.hours);

  const suppLabels  = (d.departmentSplit || []).map(x => x.name);
  const suppData    = (d.departmentSplit || []).map(x => x.hours);

  const supplierLabels  = (d.bySupplier || []).map(x => x.name);
  const supplierData    = (d.bySupplier || []).map(x => x.amount);

  const acctLabels  = (d.byAccount || []).map(x => x.code);
  const acctData    = (d.byAccount || []).map(x => x.amount);

  const wkL = [];

  const ctL = (d.costTrend || []).map(x => x.month);
  const ctA = (d.costTrend || []).map(x => x.amount);

  // Holidays
  const holidays = d.holidays || [];
  const extraRows = d.extraHours || [];
  let run = 0;
  const extraBalanced = [...extraRows].reverse().map(e => {
    run += Number(e.hours||e.Hours||0);
    return { ...e, _running: run };
  }).reverse();

  // Person selector
  const personCtrl = dashCanViewAll()
    ? `<select id="dashPersonSelect" class="dash-person-select">
        <option value="0" ${sel===0&&grpId===0?"selected":""}>All department</option>
        ${dashState.allGroups.length ? `
          <optgroup label="── Holiday Groups ──">
            ${dashState.allGroups.map(g => {
              const gid   = Number(g.departmentHolidayCapId||g.DepartmentHolidayCapId||0);
              const gname = g.holidayGroupName||g.HolidayGroupName||"Group";
              const mc    = (g.members||g.Members||g.userIds||[]).length;
              return `<option value="g${gid}" ${grpId===gid&&gid>0?"selected":""}>${projEsc(gname)} (${mc} members)</option>`;
            }).join("")}
          </optgroup>` : ""}
        <optgroup label="── Individuals ──">
          ${dashState.allUsers.map(u => {
            const uid = Number(u.userId||u.UserId);
            const nm  = u.fullName||u.FullName||u.username||u.Username;
            return `<option value="${uid}" ${uid===sel&&grpId===0?"selected":""}>${projEsc(nm)}</option>`;
          }).join("")}
        </optgroup>
       </select>`
    : `<span class="dash-person-chip">${projEsc(dashCurrentUserName())}</span>`;

  const isAllDept = sel === 0 && dashCanViewAll();

  // Target gauge uses worked/allocated utilisation; the KPI below uses project share of worked hours.
  const target = Number(d.targetUtilisation || 75);
  const actual = Number(d.utilisationPct    || 0);
  const projectShare = Number(d.projectPct  || 0);
  // Gauge tracks project share of worked hours (same figure as the KPI card) vs the admin target.
  const gaugeColour = projectShare >= target ? "var(--green)" : projectShare >= target*0.85 ? "var(--amber-dark)" : "var(--red)";
  const projShareColour = projectShare >= 60 ? "var(--green)" : projectShare >= 35 ? "var(--amber-dark)" : "var(--red)";

  host.innerHTML = `<div class="dash-shell">

    <!-- SLICER -->
    <section class="dash-slicer-card">
      <div class="dash-slicer-row">
        <button class="dash-slicer-btn ${dashState.slicerMode==="week"?"active":""}"  data-slicer="week">This week</button>
        <button class="dash-slicer-btn ${dashState.slicerMode==="month"?"active":""}" data-slicer="month">This month</button>
        <button class="dash-slicer-btn ${dashState.slicerMode==="year"?"active":""}"  data-slicer="year">This year (FY)</button>
        <button class="dash-slicer-btn ${dashState.slicerMode==="range"?"active":""}" data-slicer="range">Date range</button>
        ${dashState.slicerMode==="range" ? `
          <label class="dash-slicer-label">From<input id="dashFrom" type="date" value="${dashState.from}" class="dash-date-input"/></label>
          <label class="dash-slicer-label">To<input id="dashTo" type="date" value="${dashState.to}" class="dash-date-input"/></label>
          <button id="dashApplyRange" class="primary-btn" style="min-height:34px;padding:6px 14px;">Apply</button>
        ` : `<span class="dash-date-range">${dashState.from} → ${dashState.to}</span>`}
        <span class="dash-slicer-sep"></span>
        ${personCtrl}
      </div>
    </section>

    <!-- VIEWING BANNER -->
    <div class="dash-viewing-banner">Viewing: <strong>${projEsc(viewName)}</strong></div>

    <!-- KPIs -->
    <section class="dashboard-kpis">
      ${dashKpi("Hours worked",          `${dashNum(d.totalWorked)}h`,  `${dashNum(d.projectHours)}h project / ${dashNum(d.supportHours)}h support`, "var(--blue)")}
      ${dashKpi("Project utilisation",   dashPct(projectShare),         `${dashNum(d.projectHours)}h of ${dashNum(d.totalWorked)}h logged on projects`, projShareColour)}
      ${!dashCanViewAll() ? "" : dashKpi("Total spend",        dashMoney(d.totalCost),            `${d.costCount} cost line(s)`, "var(--purple)")}
      ${!dashCanViewAll() ? "" : dashKpi("Account 13701",      dashMoney(d.acct13701),            "Consumable Materials", "var(--amber)")}
      ${dashKpi("Extra hrs balance",  `${dashNum(d.extraHoursBalance||0,2)}h`, `${holidays.length} holiday booking(s)`, "var(--green)")}
    </section>

    <!-- TARGET UTILISATION GAUGE -->
    <section class="dash-chart-card" style="padding:16px 20px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
        <div>
          <h3 style="margin:0 0 2px;">Utilisation against target</h3>
          <p class="dash-sub" style="margin:0;">Target: <b id="dashTargetPct">${target}%</b> of logged hours on projects.
            ${dashCanViewAll() ? '<button id="editTargetBtn" class="secondary-btn" style="margin-left:8px;padding:3px 10px;font-size:12px;">Edit</button>' : ""}
          </p>
        </div>
        <div style="flex:1;min-width:220px;">
          <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;color:var(--muted);margin-bottom:4px;">
            <span>0%</span>
            <span style="color:${gaugeColour};font-size:14px;">${projectShare.toFixed(1)}%</span>
            <span>100%</span>
          </div>

          <!-- Segmented bar — each project as a coloured segment, support as grey -->
          <div style="height:18px;background:var(--line);border-radius:999px;overflow:hidden;position:relative;display:flex;">
            ${(() => {
              const segments = [];
              const colours  = DP.project;
              const total    = d.totalWorked || 1;

              // Project segments
              (d.projectSplit || []).forEach((p, i) => {
                const w   = Math.min((p.hours / total) * 100, 100);
                const col = dpColour(colours, i);
                segments.push(`<div class="dash-seg" data-label="${projEsc(p.name)}" data-hours="${p.hours.toFixed(1)}" data-pct="${((p.hours/total)*100).toFixed(1)}"
                  style="height:100%;width:${w}%;background:${col};transition:width .6s ease;position:relative;cursor:pointer;"
                  title="${projEsc(p.name)}: ${p.hours.toFixed(1)}h (${((p.hours/total)*100).toFixed(1)}%)"></div>`);
              });

              // Support segment
              if (d.supportHours > 0) {
                const w = Math.min((d.supportHours / total) * 100, 100);
                segments.push(`<div class="dash-seg" data-label="Department support" data-hours="${d.supportHours.toFixed(1)}" data-pct="${((d.supportHours/total)*100).toFixed(1)}"
                  style="height:100%;width:${w}%;background:${DP.type.support};cursor:pointer;"
                  title="Dept support: ${d.supportHours.toFixed(1)}h (${((d.supportHours/total)*100).toFixed(1)}%)"></div>`);
              }

              return segments.join("");
            })()}
            <!-- Target line -->
            <div style="position:absolute;top:0;left:${Math.min(target,100)}%;width:2px;height:100%;background:var(--text);transform:translateX(-50%);z-index:2;pointer-events:none;"></div>
          </div>

          <!-- Segment legend with hover tooltip -->
          <div id="dashSegTooltip" style="display:none;position:fixed;background:var(--text);color:var(--surface-soft);border-radius:10px;padding:6px 12px;font-size:12px;font-weight:700;pointer-events:none;z-index:9999;white-space:nowrap;"></div>

          <!-- Mini legend -->
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
            ${(d.projectSplit || []).map((p, i) => {
              const col = dpColour(DP.project, i);
              const pct = d.totalWorked > 0 ? ((p.hours/d.totalWorked)*100).toFixed(1) : "0.0";
              return `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:600;color:var(--muted);">
                <span style="width:8px;height:8px;border-radius:50%;background:${col};flex-shrink:0;"></span>
                ${projEsc(p.name)} ${pct}%
              </span>`;
            }).join("")}
            ${d.supportHours > 0 ? `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:600;color:var(--muted);">
              <span style="width:8px;height:8px;border-radius:50%;background:${DP.type.support};flex-shrink:0;"></span>
              Support ${d.totalWorked > 0 ? ((d.supportHours/d.totalWorked)*100).toFixed(1) : "0.0"}%
            </span>` : ""}
          </div>

          <div style="margin-top:4px;font-size:11px;color:var(--muted);">
            ${projectShare >= target
              ? `✓ On or above target (${dashNum(d.projectHours)}h of ${dashNum(d.totalWorked)}h worked on projects)`
              : `${(target-projectShare).toFixed(1)}% below target — ${dashNum(d.projectHours)}h of ${dashNum(d.totalWorked)}h worked on projects`}
          </div>
        </div>
      </div>
    </section>

    <!-- INSIGHTS -->
    <section class="dash-insights-card">
      <h3>Insights</h3>
      <div class="dash-insights-grid">
        ${dashInsight(d.insights?.utilisation)}
        ${dashInsight(d.insights?.projectSplit)}
        ${dashInsight(d.insights?.topProject)}
        ${dashInsight(d.insights?.topSupport)}
        ${dashCanViewAll() ? [d.insights?.topSupplier, d.insights?.acct13701Msg, d.insights?.capexVsOpex].map(dashInsight).join("\n        ") : ""}
        ${dashInsight(d.insights?.holidayMsg)}
        ${dashInsight(d.insights?.extraMsg)}
      </div>
    </section>

    <!-- DONUT -->
    <section class="dash-chart-card dash-donut-section">
      <h3>How time is spent <span style="font-size:11px;font-weight:700;color:var(--muted);margin-left:8px;">Click a segment to drill down →</span></h3>
      <p class="dash-sub">Outer ring: type of work. Inner ring: the projects and departments.</p>
      <div class="dash-donut-wrap">
        <div style="width:280px;height:280px;flex-shrink:0;position:relative;">
          <canvas id="dashDonut"></canvas>
          <div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);text-align:center;pointer-events:none;">
            <div style="font-size:22px;font-weight:700;color:var(--text);">${dashNum(d.totalWorked)}h</div>
            <div style="font-size:12px;color:var(--muted);">worked</div>
          </div>
        </div>
        <div class="dash-donut-legend">
          <div class="dash-legend-section">Type of work</div>
          <div class="dash-legend-row">
            <span class="dash-legend-dot" style="background:${DP.type.project};"></span>
            <span class="dash-legend-label">Project work</span>
            <span class="dash-legend-pct">${d.totalWorked>0?dashNum((d.projectHours/d.totalWorked)*100):"0.0"}%</span>
            <span class="dash-legend-val">${dashNum(d.projectHours)}h</span>
          </div>
          <div class="dash-legend-row">
            <span class="dash-legend-dot" style="background:${DP.type.support};"></span>
            <span class="dash-legend-label">Department support</span>
            <span class="dash-legend-pct">${d.totalWorked>0?dashNum((d.supportHours/d.totalWorked)*100):"0.0"}%</span>
            <span class="dash-legend-val">${dashNum(d.supportHours)}h</span>
          </div>
          ${Number(d.trainingHours||0)>0?`<div class="dash-legend-row">
            <span class="dash-legend-dot" style="background:${DP.type.training};"></span>
            <span class="dash-legend-label">Training</span>
            <span class="dash-legend-pct">${d.totalWorked>0?dashNum((d.trainingHours/d.totalWorked)*100):"0.0"}%</span>
            <span class="dash-legend-val">${dashNum(d.trainingHours)}h</span>
          </div>`:""}
          ${Number(d.adminHours||0)>0?`<div class="dash-legend-row">
            <span class="dash-legend-dot" style="background:${DP.type.admin};"></span>
            <span class="dash-legend-label">Admin</span>
            <span class="dash-legend-pct">${d.totalWorked>0?dashNum((d.adminHours/d.totalWorked)*100):"0.0"}%</span>
            <span class="dash-legend-val">${dashNum(d.adminHours)}h</span>
          </div>`:""}
          ${Number(d.reportingHours||0)>0?`<div class="dash-legend-row">
            <span class="dash-legend-dot" style="background:${DP.type.reporting};"></span>
            <span class="dash-legend-label">Reporting</span>
            <span class="dash-legend-pct">${d.totalWorked>0?dashNum((d.reportingHours/d.totalWorked)*100):"0.0"}%</span>
            <span class="dash-legend-val">${dashNum(d.reportingHours)}h</span>
          </div>`:""}
          ${Number(d.otherHours||0)>0?`<div class="dash-legend-row">
            <span class="dash-legend-dot" style="background:${DP.type.other};"></span>
            <span class="dash-legend-label">Other</span>
            <span class="dash-legend-pct">${d.totalWorked>0?dashNum((d.otherHours/d.totalWorked)*100):"0.0"}%</span>
            <span class="dash-legend-val">${dashNum(d.otherHours)}h</span>
          </div>`:""}
          ${projLabels.length ? `<div class="dash-legend-section" style="margin-top:10px;">Projects</div>
            ${projLabels.map((l,i)=>`<div class="dash-legend-row"><span class="dash-legend-dot" style="background:${dpColour(DP.project, i)};"></span><span class="dash-legend-label">${projEsc(l)}</span><span class="dash-legend-pct">${d.projectHours>0?dashNum((projData[i]/d.projectHours)*100):"0.0"}%</span><span class="dash-legend-val">${dashNum(projData[i])}h</span></div>`).join("")}` : ""}
          ${suppLabels.length ? `<div class="dash-legend-section" style="margin-top:10px;">Departments</div>
            ${suppLabels.map((l,i)=>`<div class="dash-legend-row"><span class="dash-legend-dot" style="background:${dpColour(DP.support, i)};"></span><span class="dash-legend-label">${projEsc(l)}</span><span class="dash-legend-pct">${d.supportHours>0?dashNum((suppData[i]/d.supportHours)*100):"0.0"}%</span><span class="dash-legend-val">${dashNum(suppData[i])}h</span></div>`).join("")}` : ""}
        </div>
      </div>
    </section>

    <!-- PROJECT + SUPPORT BARS -->
    <div class="dash-two-col">
      <section class="dash-chart-card">
        <h3>Hours by project</h3>
        <p class="dash-sub">Project work hours in period.</p>
        <div style="height:${Math.max(120,projLabels.length*36)}px;"><canvas id="dashProjectBars"></canvas></div>
      </section>
      <section class="dash-chart-card">
        <h3>Hours by department</h3>
        <p class="dash-sub">Department support hours in period.</p>
        <div style="height:${Math.max(120,suppLabels.length*36)}px;"><canvas id="dashSupportBars"></canvas></div>
      </section>
    </div>

    <!-- COST TREND -->
    <section class="dash-chart-card" data-costs>
      <h3>Monthly cost</h3>
      <p class="dash-sub">Total spend by month — bar + trend line.</p>
      <div style="height:200px;"><canvas id="dashCostTrend"></canvas></div>
    </section>

    <!-- SUPPLIER + ACCOUNT BARS -->
    <div class="dash-two-col" data-costs>
      <section class="dash-chart-card">
        <h3>Spend by supplier <span style="font-size:11px;font-weight:700;color:var(--muted);margin-left:4px;">Click bar for details →</span></h3>
        <p class="dash-sub">Top 10 suppliers. Click a bar to see all transactions.</p>
        <div style="height:${Math.max(100,Math.min(10,supplierLabels.length)*42)}px;"><canvas id="dashSupplierBars"></canvas></div>
      </section>
      <section class="dash-chart-card">
        <h3>Spend by account code <span style="font-size:11px;font-weight:700;color:var(--muted);margin-left:4px;">Click bar for details →</span></h3>
        <p class="dash-sub">Top account codes. Click a bar to see all transactions.</p>
        <div style="height:${Math.max(100,Math.min(10,acctLabels.length)*42)}px;"><canvas id="dashAccountBars"></canvas></div>
      </section>
    </div>

    <!-- HOLIDAYS COLLAPSIBLE -->
    <details class="dash-chart-card" ${holidays.length?"open":""}>
      <summary class="dash-details-summary">
        <span>Holiday bookings <span class="dash-detail-count">${holidays.length}</span></span>
        <span class="dash-details-arrow">▾</span>
      </summary>
      ${holidays.length ? `
      <div style="overflow-x:auto;margin-top:12px;">
        <table class="ledger-table">
          <thead><tr><th>Person</th><th>Start</th><th>End</th><th>Type</th><th>Duration</th><th>Notes</th></tr></thead>
          <tbody>${holidays.map(h=>dashHolRow(h)).join("")}</tbody>
        </table>
      </div>` : `<p class="dash-empty">No holiday bookings in this period.</p>`}
    </details>

    <!-- EXTRA HOURS COLLAPSIBLE -->
    <details class="dash-chart-card">
      <summary class="dash-details-summary">
        <span>Extra hours ledger
          <span class="dash-detail-count" style="background:${(d.extraHoursBalance||0)>=0?"#e3f8f3":"#ffeff0"};color:${(d.extraHoursBalance||0)>=0?"#0c6a51":"#ad2430"};">
            Balance: ${dashNum(d.extraHoursBalance||0,2)}h
          </span>
        </span>
        <span class="dash-details-arrow">▾</span>
      </summary>
      ${extraBalanced.length ? `
      <div style="overflow-x:auto;margin-top:12px;">
        <table class="ledger-table">
          <thead><tr><th>Date</th><th>Person</th><th>Hours</th><th>Running balance</th><th>Type</th><th>Reason</th></tr></thead>
          <tbody>${extraBalanced.map(e=>dashExtraRow(e,e._running)).join("")}</tbody>
        </table>
      </div>` : `<p class="dash-empty">No extra hours entries found.</p>`}
    </details>

    <!-- PER PERSON TABLE -->
    ${isAllDept && (d.perPerson||[]).length ? `
    <section class="dash-chart-card">
      <h3>Hours per person</h3>
      <div style="overflow-x:auto;">
        <table class="ledger-table">
          <thead><tr><th>Name</th><th>Total</th><th>Project</th><th>Support</th><th>Project %</th></tr></thead>
          <tbody>${(d.perPerson).map(p=>`<tr>
            <td><b>${projEsc(p.FullName||p.fullName)}</b></td>
            <td>${dashNum(p.worked)}h</td>
            <td>${dashNum(p.project)}h</td>
            <td>${dashNum(p.support)}h</td>
            <td>${p.worked>0?dashNum((p.project/p.worked)*100):"0.0"}%</td>
          </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>` : ""}

  </div>`;

  // ── Draw all charts ───────────────────────────────────────────────────────
  requestAnimationFrame(() => {
    dashChartDefaults();

    dashBuildDonut(d);

    dashBuildHBar("dashProjectBars", projLabels, projData, DP.project[0], "h", null);
    dashBuildHBar("dashSupportBars", suppLabels, suppData, DP.type.support, "h", null);

    dashBuildCostLine("dashCostTrend", ctA, ctL);

    dashBuildHBar("dashSupplierBars", supplierLabels, supplierData, "#6b5bc7", "£",
      label => dashSupplierPanel(label));

    dashBuildHBar("dashAccountBars", acctLabels, acctData, "#6b5bc7", "£",
      label => dashAccountPanel(label));
  });

  // ── Bind controls ─────────────────────────────────────────────────────────
  document.querySelectorAll(".dash-slicer-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      dashState.slicerMode = btn.dataset.slicer;
      dashState.slicerMode !== "range" ? dashLoadAndRender() : dashRender();
    });
  });

  document.getElementById("dashApplyRange")?.addEventListener("click", dashLoadAndRender);
  document.getElementById("dashFrom")?.addEventListener("change", e => { dashState.from = e.target.value; });
  document.getElementById("dashTo")?.addEventListener("change",   e => { dashState.to   = e.target.value; });

  document.getElementById("dashPersonSelect")?.addEventListener("change", e => {
    const val = e.target.value;
    if (String(val).startsWith("g")) {
      dashState.selectedGroupId = Number(val.slice(1));
      dashState.selectedUserId  = 0;
    } else {
      dashState.selectedGroupId = 0;
      dashState.selectedUserId  = Number(val);
    }
    dashLoadAndRender();
  });

  // ── Segmented bar tooltip ──────────────────────────────────────────────────
  const dashSegTip = document.getElementById("dashSegTooltip");
  document.querySelectorAll(".dash-seg").forEach(seg => {
    seg.addEventListener("mousemove", e => {
      if (!dashSegTip) return;
      dashSegTip.style.display = "block";
      dashSegTip.style.left    = (e.clientX + 14) + "px";
      dashSegTip.style.top     = (e.clientY - 36) + "px";
      dashSegTip.textContent   = `${seg.dataset.label}: ${seg.dataset.hours}h (${seg.dataset.pct}%)`;
    });
    seg.addEventListener("mouseleave", () => {
      if (dashSegTip) dashSegTip.style.display = "none";
    });
  });

  document.getElementById("editTargetBtn")?.addEventListener("click", () => {
    const current = Number(document.getElementById("dashTargetPct")?.textContent) || 75;
    const val = prompt("Set target utilisation % (1–100):", current);
    if (val === null) return;
    const num = Number(val);
    if (isNaN(num) || num < 1 || num > 100) { showToast("Enter a number between 1 and 100.", "error"); return; }
    apiRequest("/api/settings/target-utilisation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: num })
    }).then(() => {
      showToast(`Target set to ${num}%.`, "success");
      dashLoadAndRender();
    }).catch(e => showToast(e.message, "error"));
  });
}

// ── Load + render ─────────────────────────────────────────────────────────────

async function dashLoadAndRender() {
  const range = dashRangeForMode(dashState.slicerMode);
  dashState.from = range.from;
  dashState.to   = range.to;

  document.getElementById("dashboardContent").innerHTML =
    `<div style="padding:48px;text-align:center;color:var(--muted);font-weight:600;">Loading dashboard…</div>`;

  try {
    if (dashCanViewAll() && !dashState.usersLoaded) {
      const [usersResp, overviewResp] = await Promise.all([
        api.users().catch(() => []),
        api.adminOverview().catch(() => null)
      ]);
      dashState.allUsers    = Array.isArray(usersResp) ? usersResp : [];
      dashState.allGroups   = overviewResp?.groups || [];
      dashState.usersLoaded = true;
    }

    const sel    = dashState.selectedUserId;
    const grpId  = dashState.selectedGroupId || 0;
    const apiUid = sel === 0 || grpId > 0 ? undefined : (sel || dashCurrentUserId() || undefined);
    const apiGrp = grpId > 0 ? grpId : undefined;

    const [overviewData, breakdownData] = await Promise.all([
      api.dashboardOverview(range.from, range.to, apiUid, apiGrp),
      apiRequest(`/api/timesheets/support-breakdown?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}${apiUid?`&userId=${apiUid}`:""}`)
        .catch(() => null)
    ]);

    dashState.data      = overviewData;
    dashState.breakdown = breakdownData;
    dashRender();
  } catch (err) {
    document.getElementById("dashboardContent").innerHTML =
      `<div class="card"><h3>Dashboard failed to load</h3><p style="color:var(--red);">${projEsc(err.message)}</p></div>`;
  }
}

// ── Module entry ──────────────────────────────────────────────────────────────

const dashboardModule = {
  async load() {
    const host = document.getElementById("dashboardContent");
    host.classList.remove("placeholder-panel");
    if (!dashState.slicerMode) dashState.slicerMode = "month";
    if (dashState.selectedUserId === null) dashState.selectedUserId = dashCurrentUserId();

    // Load Chart.js from CDN if not already loaded
    if (!window.Chart) {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        // Serve Chart.js locally to avoid CDN tracking prevention blocks on internal networks
        s.src = "chart.umd.min.js";
        s.onload  = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }

    await dashLoadAndRender();
  }
};