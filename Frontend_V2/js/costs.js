const costState = {
  reports: [],
  projects: [],
  departments: [],
  accountCodes: [],
  summary: null,
  editingId: null,
  filters: {
    from: "",
    to: "",
    costType: "",
    search: "",
    project: "",   // client-side, case-insensitive "contains" on project code/name
    supplier: ""   // client-side, case-insensitive "contains" on supplier name
  },
  sort: { key: "date", dir: "desc" }   // ledger column sort
};

// After saving a cost, if the supplier name isn't already in the database,
// offer to save it (with an optional vendor code) so it's available next time.
async function costMaybeSaveNewSupplier(name) {
  const clean = (name || "").trim();
  if (!clean) return;
  try {
    // Look up exact (case-insensitive) match among existing suppliers
    const results = await apiRequest(`/api/costs/suppliers?search=${encodeURIComponent(clean)}`);
    const exists = Array.isArray(results) && results.some(s =>
      (s.supplierName || s.SupplierName || "").trim().toLowerCase() === clean.toLowerCase());
    if (exists) return; // already known — nothing to do

    if (!confirm(`"${clean}" isn't in your supplier list yet.\n\nSave it as a new supplier so you can pick it next time?`)) return;

    let vendorCode = window.prompt(`Optional: enter a vendor code for "${clean}"\n(leave blank if none)`, "");
    if (vendorCode === null) vendorCode = ""; // treat Cancel on the code prompt as "no code" but still save

    const res = await apiRequest("/api/costs/suppliers/save", {
      method: "POST",
      body: JSON.stringify({ supplierName: clean, vendorCode: vendorCode.trim() || null })
    });
    if (res && res.success) {
      showToast(res.alreadyExisted ? "Supplier already existed." : `"${clean}" added to suppliers.`, "success");
    }
  } catch (e) {
    // Non-fatal — the cost already saved; just log
    console.error("Save supplier error:", e);
  }
}

function costFillEditForm(row) {
  costState.editingId = costNumber(costPick(row, "costReportId", "CostReportId"));
  const form = document.getElementById("costForm");
  if (!form) return;
  const set = (name, val) => { const el = form.querySelector(`[name="${name}"]`); if (el) el.value = val ?? ""; };
  set("costType",          costPick(row, "costType",          "CostType"));
  set("requisitionNumber", costPick(row, "requisitionNumber", "RequisitionNumber"));
  set("requisitionDate",   (costPick(row, "requisitionDate",  "RequisitionDate") || "").split("T")[0]);
  set("supplierName",      costPick(row, "supplierName",      "SupplierName"));
  set("amount",            costNumber(costPick(row, "amount", "Amount")));
  set("notes",             costPick(row, "notes",             "Notes"));
  const pid = costPick(row,"projectId","ProjectId");
  const psearch = document.getElementById("costProjectSearch");
  const phidden = document.getElementById("costProjectId");
  if (psearch) psearch.value = costProjectLabel(pid);
  if (phidden) phidden.value = pid || "";
  const title  = document.getElementById("costFormTitle");
  const submit = document.getElementById("costFormSubmitBtn");
  if (title)  title.textContent  = "Edit Cost";
  if (submit) submit.textContent = "Update cost";
}

function costClearForm() {
  costState.editingId = null;
  const form = document.getElementById("costForm");
  form?.reset();
  const df = form?.querySelector("[name='requisitionDate']");
  if (df) df.value = costToday();
  const title  = document.getElementById("costFormTitle");
  const submit = document.getElementById("costFormSubmitBtn");
  if (title)  title.textContent  = "New Cost";
  if (submit) submit.textContent = "Save cost";
}

function costToday() {
  return pdYmd();
}

function costMonthStart() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function costPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function costAsArray(value, ...keys) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function costMoney(value) {
  const n = Number(value || 0);
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function costDate(value) {
  const d = String(value || "").split("T")[0];
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function costNumber(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function costProjectOptions(selectedId = "") {
  return `<option value="">No project / general cost</option>` + costState.projects.map(p => {
    const id = costPick(p, "projectId", "ProjectId");
    const code = costPick(p, "projectCode", "ProjectCode") || "";
    const name = costPick(p, "projectName", "ProjectName") || "";
    return `<option value="${id}" ${String(id) === String(selectedId) ? "selected" : ""}>${costEsc(name)}</option>`;
  }).join("");
}

// Datalist options for the searchable project field
function costProjectDatalistOptions() {
  return costState.projects.map(p => {
    const code = costPick(p, "projectCode", "ProjectCode") || "";
    const name = costPick(p, "projectName", "ProjectName") || "";
    return `<option value="${costEsc(name)}"></option>`;
  }).join("");
}

// Resolve typed/selected project text back to an id (forgiving match)
function costResolveProjectId(label) {
  if (!label) return "";
  const want = label.trim().toLowerCase();
  let match = costState.projects.find(p => {
    const code = costPick(p, "projectCode", "ProjectCode") || "";
    const name = costPick(p, "projectName", "ProjectName") || "";
    return `${code ? code + " - " : ""}${name}`.toLowerCase() === want;
  });
  if (!match) {
    match = costState.projects.find(p => {
      const code = (costPick(p, "projectCode", "ProjectCode") || "").toLowerCase();
      const name = (costPick(p, "projectName", "ProjectName") || "").toLowerCase();
      return code === want || name === want;
    });
  }
  if (!match) {
    match = costState.projects.find(p => {
      const code = (costPick(p, "projectCode", "ProjectCode") || "").toLowerCase();
      const name = (costPick(p, "projectName", "ProjectName") || "").toLowerCase();
      return (code && want.includes(code)) || (name && want.includes(name));
    });
  }
  return match ? costPick(match, "projectId", "ProjectId") : "";
}

// Resolve an id back to its display label (for editing pre-fill)
function costProjectLabel(projectId) {
  if (!projectId) return "";
  const p = costState.projects.find(pp => String(costPick(pp,"projectId","ProjectId")) === String(projectId));
  if (!p) return "";
  const code = costPick(p, "projectCode", "ProjectCode") || "";
  const name = costPick(p, "projectName", "ProjectName") || "";
  return `${name}`;
}

function costDepartmentOptions(selectedId = "") {
  return `<option value="">No department</option>` + costState.departments.map(d => {
    const id = costPick(d, "departmentId", "DepartmentId");
    const name = costPick(d, "departmentName", "DepartmentName") || "";
    return `<option value="${id}" ${String(id) === String(selectedId) ? "selected" : ""}>${costEsc(name)}</option>`;
  }).join("");
}

// Tiles reflect exactly what the ledger is showing (date range, type, project,
// supplier and search), so the totals always match the table.
function costRenderSummary() {
  const rows = costFilteredReports();
  const amountOf = r => costNumber(costPick(r, "amount", "Amount"));
  const typeOf = r => String(costPick(r, "costType", "CostType") || "").toUpperCase();
  const total = rows.reduce((s, r) => s + amountOf(r), 0);
  const capex = rows.filter(r => typeOf(r) === "CAPEX").reduce((s, r) => s + amountOf(r), 0);
  const opex = rows.filter(r => typeOf(r) === "OPEX").reduce((s, r) => s + amountOf(r), 0);
  const count = rows.length;

  const host = document.getElementById("costSummaryTiles");
  if (!host) return;

  host.innerHTML = `
    <article class="cost-summary-tile"><span>Total spend</span><strong>${costMoney(total)}</strong><small>${count} cost line(s)</small></article>
    <article class="cost-summary-tile"><span>CAPEX</span><strong>${costMoney(capex)}</strong><small>${total ? ((capex / total) * 100).toFixed(0) : 0}% of spend</small></article>
    <article class="cost-summary-tile"><span>OPEX</span><strong>${costMoney(opex)}</strong><small>${total ? ((opex / total) * 100).toFixed(0) : 0}% of spend</small></article>
    <article class="cost-summary-tile"><span>Average line</span><strong>${costMoney(count ? total / count : 0)}</strong><small>Mean cost entry</small></article>
  `;
}

// Ledger columns: header label + the value each column sorts by
const COST_COLUMNS = [
  { key: "type",     label: "Type",           value: r => costPick(r, "costType", "CostType") },
  { key: "date",     label: "Date",           value: r => String(costPick(r, "requisitionDate", "RequisitionDate") || "").slice(0, 10) },
  { key: "req",      label: "Req / PO",       value: r => costPick(r, "requisitionNumber", "RequisitionNumber") },
  { key: "supplier", label: "Supplier",       value: r => costPick(r, "supplierName", "SupplierName") },
  { key: "amount",   label: "Amount",         value: r => costNumber(costPick(r, "amount", "Amount")), numeric: true },
  { key: "project",  label: "Project",        value: r => costPick(r, "projectName", "ProjectName") },
  { key: "order",    label: "Internal order", value: r => costPick(r, "internalAccountNumber", "InternalAccountNumber") },
  { key: "opex",     label: "OPEX account",   value: r => costPick(r, "opexAccountNumber", "OpexAccountNumber") },
  { key: "centre",   label: "Cost centre",    value: r => costPick(r, "costCentreCode", "CostCentreCode") },
  { key: "notes",    label: "Notes",          value: r => costPick(r, "notes", "Notes") }
];

function costEsc(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

// Sort the filtered rows by the chosen column. Blank values always go last;
// text compares naturally (PO 9 before PO 10); ties fall back to newest first.
function costSortedRows(rows) {
  const col = COST_COLUMNS.find(c => c.key === costState.sort.key) || COST_COLUMNS[1];
  const dir = costState.sort.dir === "asc" ? 1 : -1;
  const dateOf = r => String(costPick(r, "requisitionDate", "RequisitionDate") || "");
  const isBlank = v => v === "" || v === null || v === undefined;

  return [...rows].sort((a, b) => {
    const va = col.value(a), vb = col.value(b);
    if (isBlank(va) !== isBlank(vb)) return isBlank(va) ? 1 : -1;
    let cmp = 0;
    if (!isBlank(va)) {
      cmp = col.numeric
        ? va - vb
        : String(va).localeCompare(String(vb), "en-GB", { numeric: true, sensitivity: "base" });
    }
    if (cmp !== 0) return cmp * dir;
    return dateOf(b).localeCompare(dateOf(a));
  });
}

function costRenderLedgerHead() {
  const head = document.getElementById("costLedgerHead");
  if (!head) return;
  const { key, dir } = costState.sort;
  head.innerHTML = `<tr>${COST_COLUMNS.map(c => {
    const active = c.key === key;
    const arrow = active ? (dir === "asc" ? "▲" : "▼") : "↕";
    return `<th aria-sort="${active ? (dir === "asc" ? "ascending" : "descending") : "none"}">
      <button type="button" class="cost-sort-btn ${active ? "active" : ""}" data-cost-sort="${c.key}" title="Sort by ${c.label}">
        ${c.label}<span class="cost-sort-ind">${arrow}</span>
      </button></th>`;
  }).join("")}<th></th></tr>`;
}

// Re-render everything that depends on the client-side filters / sort
function costRefreshView() {
  costRenderSummary();
  costRenderLedgerHead();
  costRenderLedger();
  costRenderInsights();
}

// Suggestions for the Project / Supplier filter boxes, from the loaded rows
function costPopulateFilterOptions() {
  const uniq = values => [...new Set(values.map(v => String(v || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "en-GB", { sensitivity: "base" }));
  const projects = uniq(costState.reports.map(r => costPick(r, "projectName", "ProjectName")));
  const suppliers = uniq(costState.reports.map(r => costPick(r, "supplierName", "SupplierName")));
  const pl = document.getElementById("costFilterProjectList");
  const sl = document.getElementById("costFilterSupplierList");
  if (pl) pl.innerHTML = projects.map(p => `<option value="${costEsc(p)}"></option>`).join("");
  if (sl) sl.innerHTML = suppliers.map(s => `<option value="${costEsc(s)}"></option>`).join("");
}

function costFilteredReports() {
  const q = String(costState.filters.search || "").toLowerCase();
  const pq = String(costState.filters.project || "").trim().toLowerCase();
  const sq = String(costState.filters.supplier || "").trim().toLowerCase();

  return costState.reports.filter(row => {
    if (pq) {
      const proj = `${costPick(row, "projectCode", "ProjectCode") || ""} ${costPick(row, "projectName", "ProjectName") || ""}`.toLowerCase();
      if (!proj.includes(pq)) return false;
    }
    if (sq && !String(costPick(row, "supplierName", "SupplierName") || "").toLowerCase().includes(sq)) return false;
    if (!q) return true;
    return [
      costPick(row, "costType", "CostType"),
      costPick(row, "requisitionNumber", "RequisitionNumber"),
      costPick(row, "supplierName", "SupplierName"),
      costPick(row, "projectCode", "ProjectCode"),
      costPick(row, "projectName", "ProjectName"),
      costPick(row, "internalAccountNumber", "InternalAccountNumber"),
      costPick(row, "opexAccountNumber", "OpexAccountNumber"),
      costPick(row, "costCentreCode", "CostCentreCode"),
      costPick(row, "departmentName", "DepartmentName"),
      costPick(row, "createdByName", "CreatedByName"),
      costPick(row, "notes", "Notes")
    ].join(" ").toLowerCase().includes(q);
  });
}

function costRenderLedger() {
  const host = document.getElementById("costLedgerRows");
  if (!host) return;

  const rows = costSortedRows(costFilteredReports());

  // "Showing X of Y · £total" in the ledger header
  const countEl = document.getElementById("costLedgerCount");
  if (countEl) {
    const shownTotal = rows.reduce((s, r) => s + costNumber(costPick(r, "amount", "Amount")), 0);
    countEl.textContent = `Showing ${rows.length} of ${costState.reports.length} · ${costMoney(shownTotal)}`;
  }

  if (!rows.length) {
    host.innerHTML = `<tr><td colspan="11" class="empty-state">No cost reports match the current filters.</td></tr>`;
    return;
  }

  host.innerHTML = rows.map(row => {
    const type = String(costPick(row, "costType", "CostType") || "");
    const amount = costNumber(costPick(row, "amount", "Amount"));
    const id = costNumber(costPick(row, "costReportId", "CostReportId"));
    return `
      <tr>
        <td><span class="risk-pill ${type === "CAPEX" ? "amber" : "green"}">${costEsc(type)}</span></td>
        <td>${costDate(costPick(row, "requisitionDate", "RequisitionDate"))}</td>
        <td>${costEsc(costPick(row, "requisitionNumber", "RequisitionNumber") || "")}</td>
        <td>${costEsc(costPick(row, "supplierName", "SupplierName") || "")}</td>
        <td><b>${costMoney(amount)}</b></td>
        <td>${costEsc(costPick(row, "projectName", "ProjectName") || "")}</td>
        <td>${costEsc(costPick(row, "internalAccountNumber", "InternalAccountNumber") || "")}</td>
        <td>${costEsc(costPick(row, "opexAccountNumber", "OpexAccountNumber") || "")}</td>
        <td>${costEsc(costPick(row, "costCentreCode", "CostCentreCode") || "")}</td>
        <td>${costEsc(costPick(row, "notes", "Notes") || "")}</td>
        <td style="white-space:nowrap;">
          <button type="button" class="table-action-btn" data-edit-cost="${id}">Edit</button>
          <button type="button" class="table-action-btn danger" style="margin-left:4px;" data-delete-cost="${id}">Delete</button>
        </td>
      </tr>
    `;
  }).join("");

  // Edit handler — fill form with existing values
  host.querySelectorAll("[data-edit-cost]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id  = Number(btn.dataset.editCost);
      const row = costState.reports.find(r => costNumber(costPick(r, "costReportId", "CostReportId")) === id);
      if (!row) return;
      costFillEditForm(row);
      document.getElementById("costFormCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  // Delete handler — confirm then call API
  host.querySelectorAll("[data-delete-cost]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const id       = Number(btn.dataset.deleteCost);
      const row      = costState.reports.find(r => costNumber(costPick(r, "costReportId", "CostReportId")) === id);
      const supplier = costPick(row, "supplierName", "SupplierName") || "this entry";
      const amount   = costMoney(costNumber(costPick(row, "amount", "Amount")));
      if (!confirm(`Delete cost entry?\n\n${supplier} — ${amount}\n\nThis cannot be undone.`)) return;
      try {
        await apiRequest("/api/costs/reports/delete", {
          method: "POST",
          body: JSON.stringify({ costReportId: id })
        });
        showToast("Cost report deleted.", "success");
        if (costState.editingId === id) costClearForm();
        await costLoadData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });
}

function costRenderInsights() {
  const host = document.getElementById("costInsights");
  if (!host) return;

  const rows = costFilteredReports();
  const total = rows.reduce((s, r) => s + costNumber(costPick(r, "amount", "Amount")), 0);

  const byProject = new Map();
  const bySupplier = new Map();

  rows.forEach(row => {
    const project = `${costPick(row, "projectCode", "ProjectCode") || ""} ${costPick(row, "projectName", "ProjectName") || "No project"}`.trim();
    const supplier = costPick(row, "supplierName", "SupplierName") || "Not specified";
    byProject.set(project, (byProject.get(project) || 0) + costNumber(costPick(row, "amount", "Amount")));
    bySupplier.set(supplier, (bySupplier.get(supplier) || 0) + costNumber(costPick(row, "amount", "Amount")));
  });

  const topProject = [...byProject.entries()].sort((a, b) => b[1] - a[1])[0];
  const topSupplier = [...bySupplier.entries()].sort((a, b) => b[1] - a[1])[0];

  host.innerHTML = `
    <div class="cost-insight"><b>Largest project spend:</b> ${topProject ? `${costEsc(topProject[0])} at ${costMoney(topProject[1])}` : "No project spend recorded"}.</div>
    <div class="cost-insight"><b>Largest supplier spend:</b> ${topSupplier ? `${costEsc(topSupplier[0])} at ${costMoney(topSupplier[1])}` : "No supplier spend recorded"}.</div>
    <div class="cost-insight"><b>Filtered total:</b> ${costMoney(total)} across ${rows.length} cost line(s).</div>
  `;
}

async function costLoadData() {
  // Summary tiles are worked out from the loaded rows (see costRenderSummary),
  // so the separate summary endpoint isn't needed here.
  const [reports, projects, departments, accountCodes] = await Promise.all([
    api.costReports(costState.filters.from, costState.filters.to, costState.filters.costType),
    api.projects(),
    api.departments(),
    api.costAccountCodes ? api.costAccountCodes() : Promise.resolve([])
  ]);

  costState.reports = costAsArray(reports, "reports", "data", "items");
  costState.projects = costAsArray(projects, "projects", "data", "items");
  costState.departments = costAsArray(departments, "departments", "data", "items");
  costState.accountCodes = costAsArray(accountCodes, "codes", "data", "items");

  costPopulateFilterOptions();
  costRefreshView();
}

function costBuildLayout() {
  const host = document.getElementById("costContent");
  host.classList.remove("placeholder-panel");

  if (!costState.filters.from) costState.filters.from = costMonthStart();
  if (!costState.filters.to) costState.filters.to = costToday();

  host.innerHTML = `
    <section class="cost-control-card" style="margin-bottom:16px;">
      <details id="costImportPanel">
        <summary style="cursor:pointer;font-size:15px;font-weight:700;color:var(--blue-dark);">📥 Monthly cost import — drag &amp; drop the two SAP export sheets</summary>
        <div style="margin-top:12px;">
          <p style="color:var(--muted);font-size:12px;margin:0 0 10px;">
            Drop both sheets: the <b>value</b> sheet (Total Value, Supplier) and the <b>accounts</b> sheet (Order, G/L). They're linked by purchase requisition; costs are matched to projects by internal order number. Only costs for orders that match a project are imported, and any requisition already in the ledger is skipped so nothing is double-counted.
          </p>
          <div id="costDropZone" style="border:2px dashed var(--border-strong);border-radius:12px;padding:24px;text-align:center;background:var(--surface-soft);cursor:pointer;transition:all .15s;">
            <div style="font-size:13px;color:var(--muted);font-weight:700;">Drag both .xlsx files here, or click to choose</div>
            <div id="costDropFiles" style="font-size:12px;color:var(--slate);margin-top:6px;">No files selected</div>
            <input type="file" id="costFileInput" accept=".xlsx" multiple style="display:none;" />
          </div>
          <div style="display:flex;gap:8px;margin-top:10px;align-items:center;">
            <button type="button" id="costImportBtn" class="primary-btn" disabled>Import costs</button>
            <span id="costImportStatus" style="font-size:12px;color:var(--muted);"></span>
          </div>
          <div id="costImportResult" style="margin-top:12px;"></div>
        </div>
      </details>
    </section>

    <section id="costSummaryTiles" class="cost-summary-grid"></section>

    <section id="costInsights" class="cost-insights-card"></section>

    <div class="cost-controls-grid">
      <section class="cost-control-card">
        <h3>New Cost</h3>
        <form id="costForm" class="cost-form-grid">
          <label>Cost type
            <select name="costType" required>
              <option value="">Select</option>
              <option value="CAPEX">CAPEX</option>
              <option value="OPEX">OPEX</option>
            </select>
          </label>

          <label>Requisition / PO
            <input name="requisitionNumber" placeholder="PR / PO number" />
          </label>

          <label>Date
            <input name="requisitionDate" type="date" required value="${costToday()}" />
          </label>

          <label>Supplier
            <div style="position:relative;">
              <input name="supplierName" id="supplierNameInput" placeholder="Type to search suppliers…" autocomplete="off" />
              <div id="supplierDropdown" style="display:none;position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 24px rgba(27, 43, 61,0.12);max-height:200px;overflow-y:auto;z-index:999;"></div>
            </div>
          </label>

          <label>Amount
            <input name="amount" type="number" min="0" step="0.01" required placeholder="0.00" />
          </label>

          <label>Project
            <input name="projectSearch" id="costProjectSearch" list="costProjectList" placeholder="Type to search project…" autocomplete="off" />
            <input type="hidden" name="projectId" id="costProjectId" />
            <datalist id="costProjectList"></datalist>
          </label>

          <label>Internal order / CAPEX account
            <input name="internalAccountNumber" placeholder="Required for CAPEX" />
          </label>

          <label>OPEX account
            <div style="position:relative;">
              <input name="opexAccountNumber" id="accountCodeInput" placeholder="Type to search account codes…" autocomplete="off" />
              <div id="accountCodeDropdown" style="display:none;position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 24px rgba(27, 43, 61,0.12);max-height:200px;overflow-y:auto;z-index:999;"></div>
            </div>
          </label>

          <label>Cost centre
            <div style="position:relative;">
              <input name="costCentreCode" id="costCentreInput" placeholder="Type to search cost centres…" autocomplete="off" />
              <div id="costCentreDropdown" style="display:none;position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 24px rgba(27, 43, 61,0.12);max-height:200px;overflow-y:auto;z-index:999;"></div>
            </div>
          </label>

          <label>Department
            <select name="departmentId" id="costDepartmentSelect"><option value="">Loading departments...</option></select>
          </label>

          <label class="wide">Notes
            <input name="notes" placeholder="Notes / reason for cost" />
          </label>

          <div class="cost-form-actions wide">
            <button type="submit" class="primary-btn">Save cost</button>
            <button type="button" id="costClearFormBtn" class="secondary-btn">Clear</button>
          </div>
        </form>
      </section>

      <section class="cost-control-card">
        <h3>Cost Report Filters</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <button class="dash-slicer-btn" data-cost-slicer="month">This month</button>
          <button class="dash-slicer-btn" data-cost-slicer="fy">This year (FY)</button>
          <button class="dash-slicer-btn" data-cost-slicer="all">All time</button>
        </div>
        <div class="cost-filter-grid">
          <label>From
            <input id="costFilterFrom" type="date" value="${costState.filters.from}" />
          </label>
          <label>To
            <input id="costFilterTo" type="date" value="${costState.filters.to}" />
          </label>
          <label>Cost type
            <select id="costFilterType">
              <option value="">All</option>
              <option value="CAPEX" ${costState.filters.costType === "CAPEX" ? "selected" : ""}>CAPEX</option>
              <option value="OPEX" ${costState.filters.costType === "OPEX" ? "selected" : ""}>OPEX</option>
            </select>
          </label>
          <label>Project
            <input id="costFilterProject" type="search" list="costFilterProjectList" value="${costEsc(costState.filters.project)}" placeholder="All projects — type to search" autocomplete="off" />
            <datalist id="costFilterProjectList"></datalist>
          </label>
          <label class="wide">Supplier
            <input id="costFilterSupplier" type="search" list="costFilterSupplierList" value="${costEsc(costState.filters.supplier)}" placeholder="All suppliers — type to search" autocomplete="off" />
            <datalist id="costFilterSupplierList"></datalist>
          </label>
          <label class="wide">Search ledger
            <input id="costLedgerSearch" type="search" value="${costEsc(costState.filters.search)}" placeholder="Search supplier, project, order, account, notes..." />
          </label>
          <div class="wide cost-filter-actions">
            <button id="costApplyFiltersBtn" class="primary-btn" type="button">Apply filters</button>
            <button id="costClearFiltersBtn" class="secondary-btn" type="button">Clear filters</button>
          </div>
        </div>
      </section>
    </div>

    <section class="cost-ledger-card">
      <div class="cost-ledger-head">
        <h3>Cost Report Ledger</h3>
        <div style="display:flex;align-items:center;gap:12px;">
          <span id="costLedgerCount" class="cost-ledger-count"></span>
          <button id="costRefreshBtn" class="secondary-btn" type="button">Refresh</button>
        </div>
      </div>
      <div class="cost-ledger-scroll">
        <table class="ledger-table">
          <thead id="costLedgerHead"></thead>
          <tbody id="costLedgerRows">
            <tr><td colspan="11">Loading...</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function costPopulateSelects() {
  const projectList = document.getElementById("costProjectList");
  const department  = document.getElementById("costDepartmentSelect");
  if (projectList) projectList.innerHTML = costProjectDatalistOptions();
  if (department)  department.innerHTML  = costDepartmentOptions();

  // Wire project search → hidden id
  const search = document.getElementById("costProjectSearch");
  const hidden = document.getElementById("costProjectId");
  if (search && hidden && !search.dataset.bound) {
    search.dataset.bound = "1";
    const resolve = () => { hidden.value = costResolveProjectId(search.value.trim()); };
    search.addEventListener("change", resolve);
    search.addEventListener("input",  resolve);
  }
}

function costWireImport() {
  const zone   = document.getElementById("costDropZone");
  const input  = document.getElementById("costFileInput");
  const filesL = document.getElementById("costDropFiles");
  const btn    = document.getElementById("costImportBtn");
  const statusEl = document.getElementById("costImportStatus");
  const resultEl = document.getElementById("costImportResult");
  if (!zone || !input || !btn) return;

  let chosen = [];

  const showFiles = () => {
    if (!chosen.length) { filesL.textContent = "No files selected"; btn.disabled = true; return; }
    filesL.textContent = chosen.map(f => f.name).join("  +  ");
    btn.disabled = chosen.length !== 2;
    if (chosen.length !== 2) statusEl.textContent = "Please select exactly two files (value sheet + accounts sheet).";
    else statusEl.textContent = "";
  };

  const takeFiles = list => {
    chosen = Array.from(list).filter(f => f.name.toLowerCase().endsWith(".xlsx")).slice(0, 2);
    showFiles();
  };

  zone.addEventListener("click", () => input.click());
  input.addEventListener("change", () => takeFiles(input.files));
  ["dragover","dragenter"].forEach(ev => zone.addEventListener(ev, e => {
    e.preventDefault(); zone.style.borderColor = "#0a7b8e"; zone.style.background = "#e4f7fa";
  }));
  ["dragleave","drop"].forEach(ev => zone.addEventListener(ev, e => {
    e.preventDefault(); zone.style.borderColor = "#c9d7e5"; zone.style.background = "#f7fafd";
  }));
  zone.addEventListener("drop", e => { if (e.dataTransfer?.files) takeFiles(e.dataTransfer.files); });

  btn.addEventListener("click", async () => {
    if (chosen.length !== 2) return;
    btn.disabled = true; statusEl.textContent = "Importing… this can take a moment.";
    resultEl.innerHTML = "";
    try {
      const fd = new FormData();
      // Order doesn't matter — the backend detects which sheet is which.
      fd.append("basicFile", chosen[0]);
      fd.append("accFile",   chosen[1]);
      const res = await apiRequest("/api/costs/import", { method: "POST", body: fd, isFormData: true });
      statusEl.textContent = "";
      const rows = (res.breakdown || []).map(b =>
        `<tr><td style="padding:3px 10px;">${costEsc(b.project)}</td><td style="padding:3px 10px;text-align:right;">${b.count}</td><td style="padding:3px 10px;text-align:right;">£${Number(b.total).toLocaleString("en-GB",{minimumFractionDigits:2})}</td></tr>`
      ).join("");
      resultEl.innerHTML = `
        <div style="background:var(--green-soft);border:1px solid var(--green-line);border-radius:10px;padding:12px;">
          <div style="font-weight:700;color:var(--green-dark);margin-bottom:6px;">✓ ${costEsc(res.message)}</div>
          <div style="font-size:12px;color:var(--muted);display:flex;gap:14px;flex-wrap:wrap;">
            <span><b>${res.imported}</b> imported</span>
            <span><b>£${Number(res.importedTotal).toLocaleString("en-GB",{minimumFractionDigits:2})}</b> total</span>
            <span><b>${res.skippedDuplicate}</b> already recorded</span>
            <span><b>${res.skippedNoProject}</b> no matching project</span>
            ${res.currencyConverted ? `<span><b>${res.currencyConverted}</b> currency-converted</span>` : ""}
            ${res.suppliersAdded ? `<span><b>${res.suppliersAdded}</b> new suppliers</span>` : ""}
          </div>
          ${rows ? `<table style="margin-top:10px;font-size:12px;border-collapse:collapse;width:100%;">
            <thead><tr style="color:var(--muted);text-align:left;"><th style="padding:3px 10px;">Project</th><th style="padding:3px 10px;text-align:right;">Lines</th><th style="padding:3px 10px;text-align:right;">Total</th></tr></thead>
            <tbody>${rows}</tbody></table>` : ""}
          ${(res.notImported || []).length ? `<div style="margin-top:10px;font-size:12px;color:var(--red-dark);font-weight:700;">Not imported. Put these right in the sheet and import it again: lines already in are skipped.</div>
            <table style="margin-top:4px;font-size:12px;border-collapse:collapse;width:100%;">
            <thead><tr style="color:var(--muted);text-align:left;"><th style="padding:3px 10px;">PO</th><th style="padding:3px 10px;">Line</th><th style="padding:3px 10px;">Why</th></tr></thead>
            <tbody>${res.notImported.map(v => `<tr><td style="padding:3px 10px;">${costEsc(v.po)}</td><td style="padding:3px 10px;">${costEsc(v.text)}</td><td style="padding:3px 10px;">${costEsc(v.reason)}</td></tr>`).join("")}</tbody></table>` : ""}
          ${(res.valueChanged || []).length ? `<div style="margin-top:10px;font-size:12px;color:var(--amber-dark);font-weight:700;">Already recorded, but SAP now shows a different value. Not imported again: edit the ledger line if the new value is right.</div>
            <table style="margin-top:4px;font-size:12px;border-collapse:collapse;width:100%;">
            <thead><tr style="color:var(--muted);text-align:left;"><th style="padding:3px 10px;">PO</th><th style="padding:3px 10px;">Line</th><th style="padding:3px 10px;text-align:right;">In ledger</th><th style="padding:3px 10px;text-align:right;">In SAP</th></tr></thead>
            <tbody>${res.valueChanged.map(v => `<tr><td style="padding:3px 10px;">${costEsc(v.po)}</td><td style="padding:3px 10px;">${costEsc(v.text)}</td><td style="padding:3px 10px;text-align:right;">£${Number(v.ledgerAmount).toLocaleString("en-GB",{minimumFractionDigits:2})}</td><td style="padding:3px 10px;text-align:right;">£${Number(v.sapAmount).toLocaleString("en-GB",{minimumFractionDigits:2})}</td></tr>`).join("")}</tbody></table>` : ""}
        </div>`;
      // refresh the ledger so the new costs appear
      chosen = []; showFiles(); input.value = "";
      await costLoadData();
    } catch (err) {
      statusEl.textContent = "";
      resultEl.innerHTML = `<div style="background:var(--red-soft);border:1px solid var(--red-line);border-radius:10px;padding:12px;color:var(--red-dark);font-size:13px;">Import failed: ${costEsc(err.message)}</div>`;
      btn.disabled = false;
    }
  });
}

function costBindEvents() {
  costWireImport();

  // ── Supplier typeahead ─────────────────────────────────────────────────────
  const supplierInput    = document.getElementById("supplierNameInput");
  const supplierDropdown = document.getElementById("supplierDropdown");

  if (supplierInput && supplierDropdown) {
    let supplierTimer = null;

    supplierInput.addEventListener("input", () => {
      const q = supplierInput.value.trim();
      clearTimeout(supplierTimer);

      if (q.length < 1) {
        supplierDropdown.style.display = "none";
        return;
      }

      supplierTimer = setTimeout(async () => {
        try {
          const results = await apiRequest(`/api/costs/suppliers?search=${encodeURIComponent(q)}`);
          if (!results.length) {
            supplierDropdown.style.display = "none";
            return;
          }
          supplierDropdown.innerHTML = results.map(s =>
            `<div class="supplier-option" data-name="${costEsc(s.supplierName)}"
              style="padding:8px 12px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--surface-soft);">
              ${costEsc(s.supplierName)}${s.vendorCode ? `<span style="color:var(--muted);font-size:11px;margin-left:8px;">${costEsc(s.vendorCode)}</span>` : ""}
            </div>`
          ).join("");
          supplierDropdown.style.display = "block";

          supplierDropdown.querySelectorAll(".supplier-option").forEach(opt => {
            opt.addEventListener("mousedown", e => {
              e.preventDefault();
              supplierInput.value = opt.dataset.name;
              supplierDropdown.style.display = "none";
            });
            opt.addEventListener("mouseover", () => opt.style.background = "#f7fafd");
            opt.addEventListener("mouseout",  () => opt.style.background = "");
          });
        } catch {
          supplierDropdown.style.display = "none";
        }
      }, 200);
    });

    supplierInput.addEventListener("blur", () => {
      setTimeout(() => { supplierDropdown.style.display = "none"; }, 200);
    });
  }

  // ── Account code typeahead ─────────────────────────────────────────────────
  const acInput    = document.getElementById("accountCodeInput");
  const acDropdown = document.getElementById("accountCodeDropdown");

  if (acInput && acDropdown) {
    let acTimer = null;
    acInput.addEventListener("input", () => {
      const q = acInput.value.trim();
      clearTimeout(acTimer);
      if (q.length < 1) { acDropdown.style.display = "none"; return; }
      acTimer = setTimeout(async () => {
        try {
          const results = await apiRequest(`/api/costs/account-codes?search=${encodeURIComponent(q)}`);
          const items = Array.isArray(results) ? results : results.codes || results.data || [];
          if (!items.length) { acDropdown.style.display = "none"; return; }
          acDropdown.innerHTML = items.map(a => {
            const code = a.code || a.Code || a.accountCode || a.AccountCode || "";
            const desc = a.accountDescription || a.AccountDescription || "";
            return `<div class="ac-option" data-code="${costEsc(code)}"
              style="padding:8px 12px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--surface-soft);">
              <b>${costEsc(code)}</b>${desc ? `<span style="color:var(--muted);font-size:11px;margin-left:8px;">${costEsc(desc)}</span>` : ""}
            </div>`;
          }).join("");
          acDropdown.style.display = "block";
          acDropdown.querySelectorAll(".ac-option").forEach(opt => {
            opt.addEventListener("mousedown", e => { e.preventDefault(); acInput.value = opt.dataset.code; acDropdown.style.display = "none"; });
            opt.addEventListener("mouseover", () => opt.style.background = "#f7fafd");
            opt.addEventListener("mouseout",  () => opt.style.background = "");
          });
        } catch { acDropdown.style.display = "none"; }
      }, 200);
    });
    acInput.addEventListener("blur", () => setTimeout(() => { acDropdown.style.display = "none"; }, 200));
  }

  // ── Cost centre typeahead ──────────────────────────────────────────────────
  const ccInput    = document.getElementById("costCentreInput");
  const ccDropdown = document.getElementById("costCentreDropdown");

  if (ccInput && ccDropdown) {
    let ccTimer = null;
    ccInput.addEventListener("input", () => {
      const q = ccInput.value.trim();
      clearTimeout(ccTimer);
      if (q.length < 1) { ccDropdown.style.display = "none"; return; }
      ccTimer = setTimeout(async () => {
        try {
          const results = await apiRequest(`/api/costs/cost-centres?search=${encodeURIComponent(q)}`);
          const items = Array.isArray(results) ? results : results.centres || results.data || [];
          if (!items.length) { ccDropdown.style.display = "none"; return; }
          ccDropdown.innerHTML = items.map(c => {
            const code = c.costCentreCode || c.CostCentreCode || "";
            const desc = c.costCentreDescription || c.CostCentreDescription || "";
            return `<div class="cc-option" data-code="${costEsc(code)}"
              style="padding:8px 12px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--surface-soft);">
              <b>${costEsc(code)}</b>${desc ? `<span style="color:var(--muted);font-size:11px;margin-left:8px;">${costEsc(desc)}</span>` : ""}
            </div>`;
          }).join("");
          ccDropdown.style.display = "block";
          ccDropdown.querySelectorAll(".cc-option").forEach(opt => {
            opt.addEventListener("mousedown", e => { e.preventDefault(); ccInput.value = opt.dataset.code; ccDropdown.style.display = "none"; });
            opt.addEventListener("mouseover", () => opt.style.background = "#f7fafd");
            opt.addEventListener("mouseout",  () => opt.style.background = "");
          });
        } catch { ccDropdown.style.display = "none"; }
      }, 200);
    });
    ccInput.addEventListener("blur", () => setTimeout(() => { ccDropdown.style.display = "none"; }, 200));
  }

  document.getElementById("costForm")?.addEventListener("submit", async event => {
    event.preventDefault();

    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());

    // Fallback: resolve project id from the search text if the hidden field is empty
    if (!data.projectId && data.projectSearch) {
      data.projectId = costResolveProjectId(String(data.projectSearch).trim());
    }

    // Ensure date is full ISO format so .NET DateTime deserialises correctly
    const reqDate = data.requisitionDate
      ? (data.requisitionDate.length === 10 ? data.requisitionDate + "T00:00:00" : data.requisitionDate)
      : costToday() + "T00:00:00";

    const costType = data.costType || "OPEX";

    const payload = {
      costType: costType,
      requisitionNumber: data.requisitionNumber || "N/A",
      requisitionDate: reqDate,
      supplierName: data.supplierName || null,
      amount: Number(data.amount || 0),
      projectId: data.projectId ? Number(data.projectId) : null,
      accountCode: data.opexAccountNumber || null,
      internalAccountNumber: costType === "CAPEX" ? (data.internalAccountNumber || null) : null,
      opexAccountNumber:     costType === "OPEX"  ? (data.opexAccountNumber || null)     : null,
      costCentreCode:        costType === "OPEX"  ? (data.costCentreCode || "78")        : null,
      departmentId: data.departmentId ? Number(data.departmentId) : null,
      createdByUserId: window.getCurrentUserId ? window.getCurrentUserId() : null,
      notes: data.notes || null
    };

    try {
      if (costState.editingId) {
        // Updating an existing record
        payload.costReportId = costState.editingId;
        await api.updateCostReport(payload);
        showToast("Cost report updated.", "success");
        costClearForm();
      } else {
        // Creating a new record
        await api.createCostReport(payload);
        showToast("Cost report saved.", "success");
        form.reset();
        form.requisitionDate.value = costToday();
      }
      await costLoadData();
      costPopulateSelects();

      // Offer to remember a brand-new supplier name
      if (payload.supplierName) {
        await costMaybeSaveNewSupplier(payload.supplierName);
      }
    } catch (error) {
      console.error("Cost save error:", error);
      showToast(error.message || "Failed to save cost report.", "error");
    }
  });

  document.getElementById("costClearFormBtn")?.addEventListener("click", () => {
    const form = document.getElementById("costForm");
    form?.reset();
    if (form?.requisitionDate) form.requisitionDate.value = costToday();
  });

  // ── Time slicers ───────────────────────────────────────────────────────────
  function costSlicerRange(mode) {
    const today = new Date();
    const pad   = n => String(n).padStart(2, "0");
    const fmt   = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;

    if (mode === "month") {
      const from = new Date(today.getFullYear(), today.getMonth(), 1);
      return { from: fmt(from), to: fmt(today) };
    }
    if (mode === "fy") {
      // Financial year: 1 Apr → 31 Mar
      const y    = today.getMonth() + 1 >= 4 ? today.getFullYear() : today.getFullYear() - 1;
      const from = new Date(y, 3, 1);         // 1 Apr
      const to   = new Date(y + 1, 2, 31);    // 31 Mar next year
      return { from: fmt(from), to: fmt(to) };
    }
    // all — no date filter
    return { from: "", to: "" };
  }

  document.querySelectorAll("[data-cost-slicer]").forEach(btn => {
    btn.addEventListener("click", async () => {
      // Highlight active slicer
      document.querySelectorAll("[data-cost-slicer]").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");

      const range = costSlicerRange(btn.dataset.costSlicer);
      const fromEl = document.getElementById("costFilterFrom");
      const toEl   = document.getElementById("costFilterTo");
      if (fromEl) fromEl.value = range.from;
      if (toEl)   toEl.value   = range.to;

      costState.filters.from     = range.from;
      costState.filters.to       = range.to;
      costState.filters.costType = document.getElementById("costFilterType")?.value || "";
      costState.filters.search   = document.getElementById("costLedgerSearch")?.value || "";

      await costLoadData();
    });
  });

  document.getElementById("costApplyFiltersBtn")?.addEventListener("click", async () => {
    costState.filters.from = document.getElementById("costFilterFrom")?.value || "";
    costState.filters.to = document.getElementById("costFilterTo")?.value || "";
    costState.filters.costType = document.getElementById("costFilterType")?.value || "";
    costState.filters.search = document.getElementById("costLedgerSearch")?.value || "";
    await costLoadData();
  });

  // Search / project / supplier filter the loaded rows instantly — no reload needed
  [["costLedgerSearch", "search"], ["costFilterProject", "project"], ["costFilterSupplier", "supplier"]].forEach(([id, key]) => {
    document.getElementById(id)?.addEventListener("input", event => {
      costState.filters[key] = event.target.value || "";
      costRefreshView();
    });
  });

  // Click a column header to sort; click again to flip the direction.
  // Date and amount start newest/largest first, text columns start A→Z.
  document.getElementById("costLedgerHead")?.addEventListener("click", event => {
    const btn = event.target.closest("[data-cost-sort]");
    if (!btn) return;
    const key = btn.dataset.costSort;
    if (costState.sort.key === key) {
      costState.sort.dir = costState.sort.dir === "asc" ? "desc" : "asc";
    } else {
      costState.sort = { key, dir: key === "date" || key === "amount" ? "desc" : "asc" };
    }
    costRenderLedgerHead();
    costRenderLedger();
  });

  document.getElementById("costClearFiltersBtn")?.addEventListener("click", async () => {
    ["costFilterProject", "costFilterSupplier", "costLedgerSearch"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    const typeEl = document.getElementById("costFilterType");
    const typeChanged = Boolean(typeEl && typeEl.value);
    if (typeEl) typeEl.value = "";
    Object.assign(costState.filters, { project: "", supplier: "", search: "", costType: "" });
    // Cost type is applied by the API, so only reload if it was set
    if (typeChanged) await costLoadData(); else costRefreshView();
  });

  document.getElementById("costRefreshBtn")?.addEventListener("click", costLoadData);
}

const costsModule = {
  async load() {
    costBuildLayout();
    costBindEvents();

    try {
      await costLoadData();
      costPopulateSelects();
    } catch (error) {
      const host = document.getElementById("costContent");
      host.innerHTML = `<section class="cost-ledger-card"><h3>Cost Reporting failed to load</h3><p>${costEsc(error.message)}</p></section>`;
    }
  }
};
