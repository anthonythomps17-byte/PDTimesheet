// Rules: when machines may be taken down for maintenance. Set per department, group, machine
// type or machine; the planner reads them every run. Preview shows a machine's effective rules
// and its next valid days. Every change is logged (History).
const rulesModule = (() => {
  let rules = [];
  let previewMachine = null;
  let metaCache = null;

  const KIND = {
    AllowedDays: "Allowed days",
    MaxConcurrentDown: "Max machines per day",
    MaxPerWeek: "Max machines per week",
    Blackout: "Blackout",
    MinGapDays: "Minimum gap",
    DoTogetherDays: "Do together (one stop)"
  };

  function host() { return document.getElementById("rulesContent"); }

  function render() {
    const manager = mntMeta.isManager();
    host().innerHTML = `
      <div class="rules-layout">
        <div class="card">
          <div class="page-tools">
            <div id="rulesFilters"></div>
            ${manager ? `<button type="button" class="primary-btn" id="ruleAdd">Add rule</button>` : ""}
          </div>
          <div class="table-wrap"><table class="mnt-table">
            <thead><tr><th>Kind</th><th>Applies to</th><th>Rule</th><th>Dates</th><th>Changed</th><th></th></tr></thead>
            <tbody>${rules.map(r => `
              <tr class="${r.active ? "" : "inactive"}">
                <td>${escapeHtml(KIND[r.ruleKind] || r.ruleKind)}</td>
                <td>${escapeHtml(r.scopeType)}: <strong>${escapeHtml(r.scopeName)}</strong></td>
                <td>${escapeHtml(r.name)}${r.name !== r.summary ? `<small>${escapeHtml(r.summary)}</small>` : ""}${r.active ? "" : `<small>Inactive</small>`}</td>
                <td>${r.dateFrom || r.dateTo ? `${fmt.day(r.dateFrom)} – ${fmt.day(r.dateTo)}` : "Always"}</td>
                <td><small>${escapeHtml(r.modifiedBy || r.createdBy || "")}</small><small>${fmt.utc(r.modifiedAt || r.createdAt)}</small></td>
                <td class="actions">
                  <button type="button" class="link-btn" data-history="${r.ruleId}">History</button>
                  ${manager ? `<button type="button" class="link-btn" data-edit="${r.ruleId}">Edit</button>
                               <button type="button" class="link-btn danger" data-delete="${r.ruleId}">Delete</button>` : ""}
                </td>
              </tr>`).join("") || `<tr><td colspan="6" class="empty">No rules${mntFilters.query() ? " for this filter" : ""}. With none, jobs can go on the default days (Setup → Settings).</td></tr>`}
            </tbody>
          </table></div>
        </div>

        <div class="card preview-card">
          <h3 class="card-title">Preview</h3>
          <label class="muted small">Machine <select id="previewMachine">${machineOptions(previewMachine)}</select></label>
          <div id="previewBody"><p class="muted">Pick a machine to see its effective rules and next valid days.</p></div>
        </div>
      </div>`;

    mntFilters.render(document.getElementById("rulesFilters"), load, ["site", "dept", "group", "type"]);
    document.getElementById("ruleAdd")?.addEventListener("click", () => ruleDialog(null));
    host().querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => ruleDialog(rules.find(r => r.ruleId === Number(b.dataset.edit)))));
    host().querySelectorAll("[data-delete]").forEach(b => b.addEventListener("click", () => deleteRule(rules.find(r => r.ruleId === Number(b.dataset.delete)))));
    host().querySelectorAll("[data-history]").forEach(b => b.addEventListener("click", () => history(rules.find(r => r.ruleId === Number(b.dataset.history)))));
    const sel = document.getElementById("previewMachine");
    sel.addEventListener("change", () => { previewMachine = Number(sel.value) || null; preview(); });
    if (previewMachine) preview();
  }

  function machineOptions(selected) {
    const meta = metaCache;
    return `<option value="">Choose…</option>` + meta.machines.filter(m => m.active).map(m =>
      `<option value="${m.machineId}" ${m.machineId === selected ? "selected" : ""}>${escapeHtml(m.code)} – ${escapeHtml(m.name)}</option>`).join("");
  }

  async function preview() {
    const body = document.getElementById("previewBody");
    if (!previewMachine) { body.innerHTML = `<p class="muted">Pick a machine.</p>`; return; }
    body.innerHTML = `<p class="muted">Loading…</p>`;
    try {
      const p = await api.mntGet(`/rules/preview?machineId=${previewMachine}&days=10`);
      body.innerHTML = `
        <p><strong>${escapeHtml(p.machine.code)}</strong> · ${escapeHtml(p.machine.type)} · ${escapeHtml(p.machine.group || "")} · ${escapeHtml(p.machine.department)}</p>
        <p class="muted small">Allowed days today: <strong>${escapeHtml(p.allowedDays)}</strong></p>
        <h4>Effective rules</h4>
        ${p.effective.length ? `<ul class="plain rule-list">${p.effective.map(e => `
          <li class="${e.status === "Applies" ? "" : "muted"}">${escapeHtml(KIND[e.ruleKind] || e.ruleKind)} · ${escapeHtml(e.scopeType)} ${escapeHtml(e.scopeName)}:
            ${escapeHtml(e.name)} <span class="status-tag">${escapeHtml(e.status)}</span></li>`).join("")}</ul>`
          : `<p class="muted">No rules – default days apply.</p>`}
        <h4>Next valid days</h4>
        <table class="mnt-table compact">
          <thead><tr><th>Day</th><th class="num">Mech free</th><th class="num">Elec free</th></tr></thead>
          <tbody>${p.nextValidDays.map(d => `<tr><td>${fmt.day(d.date)}</td><td class="num">${fmt.hours(d.freeMech)}</td><td class="num">${fmt.hours(d.freeElec)}</td></tr>`).join("")
            || `<tr><td colspan="3" class="empty">None in the next six months.</td></tr>`}</tbody>
        </table>
        ${p.rejectedDays.length ? `<details><summary class="muted small">Days skipped (${p.rejectedDays.length})</summary>
          <ul class="plain small">${p.rejectedDays.map(d => `<li>${fmt.day(d.date)}: ${escapeHtml(d.reasons.join("; "))}</li>`).join("")}</ul></details>` : ""}`;
    } catch (error) {
      body.innerHTML = `<p class="error-text">${escapeHtml(error.message)}</p>`;
    }
  }

  function scopeItems(scopeType) {
    const meta = metaCache;
    const dept = id => meta.departments.find(d => d.departmentId === id)?.name || "";
    switch (scopeType) {
      case "Department": return meta.departments.map(d => [d.departmentId, `${d.name}${d.site ? ` (${d.site})` : ""}`, d.active]);
      case "Group":      return meta.groups.map(g => [g.machineGroupId, `${g.name} (${dept(g.departmentId)})`, g.active]);
      case "Type":       return meta.types.map(t => [t.machineTypeId, t.name, t.active]);
      default:           return meta.machines.map(m => [m.machineId, `${m.code} – ${m.name} (${mntMeta.typeName(m.machineTypeId)}, ${dept(m.departmentId)})`, m.active]);
    }
  }

  function ruleDialog(r) {
    const editing = !!r;
    const rule = r || { scopeType: "Type", ruleKind: "AllowedDays", daysMask: 31, active: true };
    const opt = (v, l, cur) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${escapeHtml(l)}</option>`;
    const dlg = mntModal.open({
      title: editing ? "Edit rule" : "Add rule",
      wide: true,
      body: `
        <div class="form-grid">
          <label>Applies to <select name="scopeType">${["Department", "Group", "Type", "Machine"].map(s => opt(s, s === "Type" ? "Machine type" : s, rule.scopeType)).join("")}</select></label>
          <label class="span-2">Which <select name="scopeId"></select></label>
          <label>Kind <select name="ruleKind">${Object.entries(KIND).map(([k, l]) => opt(k, l, rule.ruleKind)).join("")}</select></label>
          <div class="span-2" data-k="AllowedDays">
            <span class="field-label">Allowed days</span>
            <div class="day-ticks">${DAY_BITS.map(([d, bit]) =>
              `<label class="check-line"><input type="checkbox" data-bit="${bit}" ${((rule.daysMask ?? 0) & bit) ? "checked" : ""} /> ${d}</label>`).join("")}</div>
          </div>
          <label data-k="MaxConcurrentDown">Machines in maintenance on one day (max) <input name="maxDown" type="number" min="1" max="999" value="${rule.ruleKind === "MaxConcurrentDown" ? rule.intValue ?? "" : ""}" />
            <small>e.g. 1 = never two PC lines down on the same day. A job over several days counts on each of them.</small></label>
          <label data-k="MaxPerWeek">Machines serviced in one week (max) <input name="maxWeek" type="number" min="1" max="999" value="${rule.ruleKind === "MaxPerWeek" ? rule.intValue ?? "" : ""}" />
            <small>Week = Saturday to Friday, e.g. 1 for Primary Coating lines, 2 for 4sp machines.</small></label>
          <label data-k="DoTogetherDays">Window (days) <input name="together" type="number" min="1" max="90" value="${rule.ruleKind === "DoTogetherDays" ? rule.intValue ?? "" : ""}" />
            <small>When a machine is booked, its other tasks due within this many days go on the same stop (if the labour fits).</small></label>
          <label data-k="MinGapDays">Days between jobs on a machine (min) <input name="minGap" type="number" min="1" max="365" value="${rule.ruleKind === "MinGapDays" ? rule.intValue ?? "" : ""}" /></label>
          <label>From <input name="dateFrom" type="date" value="${escapeHtml(rule.dateFrom || "")}" /></label>
          <label>To <input name="dateTo" type="date" value="${escapeHtml(rule.dateTo || "")}" /></label>
          <p class="muted small span-2" data-dates-hint></p>
          <label class="span-2">Name (optional) <input name="name" maxlength="150" value="${escapeHtml(editing && rule.name !== rule.summary ? rule.name : "")}" placeholder="e.g. Shutdown week, Peak orders" /></label>
          <label class="check-line"><input type="checkbox" name="active" ${rule.active ? "checked" : ""} /> <span>Active</span></label>
        </div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Save", kind: "primary",
          onClick: async dlg => {
            const f = readForm(dlg);
            const mask = [...dlg.querySelectorAll("[data-bit]")].filter(c => c.checked).reduce((m, c) => m | Number(c.dataset.bit), 0);
            const body = {
              name: f.name, scopeType: f.scopeType, scopeId: Number(f.scopeId), ruleKind: f.ruleKind,
              daysMask: f.ruleKind === "AllowedDays" ? mask : null,
              intValue: { MaxConcurrentDown: f.maxDown, MaxPerWeek: f.maxWeek, MinGapDays: f.minGap, DoTogetherDays: f.together }[f.ruleKind] ?? null,
              dateFrom: f.dateFrom, dateTo: f.dateTo, active: f.active
            };
            const res = editing ? await api.mntPut(`/rules/${rule.ruleId}`, body) : await api.mntPost("/rules", body);
            showToast(res.message, "success");
            load();
          }
        }
      ]
    });

    const scopeSel = dlg.querySelector("[name=scopeId]");
    const fillScope = () => {
      const type = dlg.querySelector("[name=scopeType]").value;
      scopeSel.innerHTML = scopeItems(type)
        .filter(([id, , active]) => active || id === rule.scopeId)
        .map(([id, label]) => opt(id, label, type === rule.scopeType ? rule.scopeId : "")).join("");
    };
    const sync = () => {
      const kind = dlg.querySelector("[name=ruleKind]").value;
      dlg.querySelectorAll("[data-k]").forEach(el => el.classList.toggle("hidden", el.dataset.k !== kind));
      dlg.querySelector("[data-dates-hint]").textContent = kind === "Blackout"
        ? "A blackout needs both dates (inclusive): no maintenance in that range."
        : "Optional: leave blank for a permanent rule, or set dates for a temporary one (it overrides the permanent rule at the same level while it lasts).";
    };
    dlg.querySelector("[name=scopeType]").addEventListener("change", fillScope);
    dlg.querySelector("[name=ruleKind]").addEventListener("change", sync);
    fillScope();
    sync();
  }

  async function deleteRule(r) {
    if (!(await mntModal.confirm("Delete rule", `Delete "${r.name}"? The planner stops using it on its next run. (Set it inactive instead to keep it for later.)`, "Delete", "danger"))) return;
    try {
      const res = await api.mntDel(`/rules/${r.ruleId}`);
      showToast(res.message, "success");
      load();
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  async function history(r) {
    let rows;
    try { rows = await api.mntGet(`/rules/${r.ruleId}/audit`); } catch (error) { showToast(error.message, "error"); return; }
    const show = json => {
      if (!json) return "<em>deleted</em>";
      const o = JSON.parse(json);
      const days = o.DaysMask != null ? DAY_BITS.filter(([, b]) => o.DaysMask & b).map(([d]) => d).join("/") : null;
      return escapeHtml([o.Name, `${o.ScopeType} #${o.ScopeId}`, o.RuleKind, days, o.IntValue,
        o.DateFrom || o.DateTo ? `${o.DateFrom || "…"} – ${o.DateTo || "…"}` : null, o.Active ? null : "inactive"]
        .filter(x => x != null && x !== "").join(" · "));
    };
    mntModal.open({
      title: `History – ${r.name}`,
      wide: true,
      body: rows.length ? `<table class="mnt-table compact"><thead><tr><th>When</th><th>Who</th><th>Before</th><th>After</th></tr></thead><tbody>
        ${rows.map(a => `<tr><td>${fmt.utc(a.changedAt)}</td><td>${escapeHtml(a.changedBy || "")}</td>
          <td>${a.beforeJson ? show(a.beforeJson) : "<em>created</em>"}</td><td>${show(a.afterJson)}</td></tr>`).join("")}
        </tbody></table>` : `<p class="muted">No changes logged.</p>`,
      actions: [{ label: "Close" }]
    });
  }

  async function load() {
    if (!host().innerHTML) host().innerHTML = `<div class="card">Loading rules…</div>`;
    try {
      metaCache = await mntMeta.get();
      rules = await api.mntGet(`/rules${mntFilters.query({}, ["site", "dept", "group", "type"])}`);
      render();
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load rules: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
