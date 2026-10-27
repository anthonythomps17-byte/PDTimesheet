// Setup: departments, machine groups, machine types, machines, the task library, maintenance
// people, shift patterns and planner settings. Simple lists share one table + form helper.
const setupModule = (() => {
  let tab = "machines";
  let meta = null;
  let patterns = [];

  const yes = v => (v ? "Yes" : `<span class="muted">No</span>`);
  const opt = (v, l, cur) => `<option value="${escapeHtml(v ?? "")}" ${String(v ?? "") === String(cur ?? "") ? "selected" : ""}>${escapeHtml(l)}</option>`;
  const deptName = id => meta.departments.find(d => d.departmentId === id)?.name || "";
  // Task labour cell: "8 h · 2 people" (crew only when set)
  const labour = (hours, people) =>
    `${fmt.hours(hours)} h${people > 0 ? ` <span class="muted">· ${people} ${people === 1 ? "person" : "people"}</span>` : ""}`;

  // ── Field rendering ───────────────────────────────────────────────────────
  // field: { name, label, type, options?, span?, hint?, min?, max?, step?, show?(form) }
  function fieldHtml(f, value) {
    const attrs = `name="${f.name}" ${f.min != null ? `min="${f.min}"` : ""} ${f.max != null ? `max="${f.max}"` : ""} ${f.step ? `step="${f.step}"` : ""}`;
    let input;
    switch (f.type) {
      case "select":
        input = `<select ${attrs}>${(f.blank ? opt("", f.blank, value) : "") + f.options().map(([v, l]) => opt(v, l, value)).join("")}</select>`;
        break;
      case "checkbox":
        return `<label class="check-line ${f.span ? "span-2" : ""}" data-field="${f.name}"><input type="checkbox" ${attrs} ${value ? "checked" : ""} /> <span>${escapeHtml(f.label)}</span></label>`;
      case "days": {
        // One row per day of a multi-day task (rows past the chosen number of days are hidden)
        const days = value || [];
        const num = (n, v, step, max) => `<input name="${n}" type="number" min="0" ${max ? `max="${max}"` : ""} step="${step}" value="${v ?? 0}" />`;
        return `<div class="span-2 days-editor" data-field="${f.name}">
          <span class="field-label">${escapeHtml(f.label)}</span>
          <table class="mnt-table compact">
            <thead><tr><th>Day</th><th>Name</th><th>Mech h</th><th>Mech people</th><th>Elec h</th><th>Elec people</th></tr></thead>
            <tbody>${[0, 1, 2, 3, 4].map(i => `
              <tr data-day-row="${i}">
                <td>${i + 1}</td>
                <td><input name="dayName_${i}" maxlength="40" value="${escapeHtml(days[i]?.name || "")}" placeholder="${["e.g. Oven", "e.g. Twister", "", "", ""][i]}" /></td>
                <td>${num(`dayMech_${i}`, days[i]?.mechHours, 0.25)}</td>
                <td>${num(`dayMechPeople_${i}`, days[i]?.mechPeople, 1, 20)}</td>
                <td>${num(`dayElec_${i}`, days[i]?.elecHours, 0.25)}</td>
                <td>${num(`dayElecPeople_${i}`, days[i]?.elecPeople, 1, 20)}</td>
              </tr>`).join("")}</tbody>
          </table>
          ${f.hint ? `<small>${escapeHtml(f.hint)}</small>` : ""}
        </div>`;
      }
      case "textarea":
        input = `<textarea ${attrs} rows="${f.rows || 4}">${escapeHtml(value ?? "")}</textarea>`;
        break;
      default:
        input = `<input type="${f.type || "text"}" ${attrs} value="${escapeHtml(value ?? "")}" ${f.maxlength ? `maxlength="${f.maxlength}"` : ""} />`;
    }
    return `<label class="${f.span ? "span-2" : ""}" data-field="${f.name}">${escapeHtml(f.label)} ${input}${f.hint ? `<small>${escapeHtml(f.hint)}</small>` : ""}</label>`;
  }

  // ── Entities ──────────────────────────────────────────────────────────────

  const entities = {
    departments: {
      label: "Departments", one: "department", path: "/departments", id: "departmentId", title: r => r.name,
      columns: [["Department", r => `<strong>${escapeHtml(r.name)}</strong>`], ["Site", r => escapeHtml(r.site || "")], ["Order", r => r.sortOrder], ["Active", r => yes(r.active)]],
      fields: () => [
        { name: "name", label: "Name", maxlength: 100 },
        { name: "site", label: "Site", maxlength: 100, hint: "Machines in it take this site unless set." },
        { name: "sortOrder", label: "Sort order", type: "number", step: 1 },
        { name: "active", label: "Active", type: "checkbox" }
      ],
      blank: { active: true, sortOrder: 0 }
    },
    groups: {
      label: "Machine groups", one: "machine group", path: "/groups", id: "machineGroupId", title: r => r.name,
      columns: [["Group", r => `<strong>${escapeHtml(r.name)}</strong>`], ["Department", r => escapeHtml(deptName(r.departmentId))], ["Order", r => r.sortOrder], ["Active", r => yes(r.active)]],
      fields: () => [
        { name: "name", label: "Name", maxlength: 100, hint: "e.g. 4SP Plying, Coating Lines" },
        { name: "departmentId", label: "Department", type: "select", options: () => meta.departments.map(d => [d.departmentId, d.name]) },
        { name: "sortOrder", label: "Sort order", type: "number", step: 1 },
        { name: "active", label: "Active", type: "checkbox" }
      ],
      blank: { active: true, sortOrder: 0 },
      toBody: f => ({ ...f, departmentId: Number(f.departmentId) })
    },
    types: {
      label: "Machine types", one: "machine type", path: "/machine-types", id: "machineTypeId", title: r => r.name,
      columns: [["Type", r => `<strong>${escapeHtml(r.name)}</strong>`], ["Active", r => yes(r.active)]],
      fields: () => [{ name: "name", label: "Name", maxlength: 100, hint: "e.g. 4SP, 12SP" }, { name: "active", label: "Active", type: "checkbox" }],
      blank: { active: true }
    },
    machines: {
      label: "Machines", one: "machine", path: "/machines", id: "machineId", title: r => `${r.code} – ${r.name}`,
      columns: [
        ["Code", r => `<strong>${escapeHtml(r.code)}</strong>`], ["Name", r => escapeHtml(r.name)],
        ["Type", r => escapeHtml(mntMeta.typeName(r.machineTypeId))], ["Department / group", r => escapeHtml([deptName(r.departmentId), mntMeta.groupName(r.machineGroupId)].filter(Boolean).join(" / "))],
        ["Site", r => escapeHtml(r.site || "")],
        ["Hours from", r => escapeHtml(r.hoursSource === "Scada" ? `SCADA ${r.scadaKey}`
          : r.hoursSource === "ScadaShift" ? `SCADA shift report ${r.scadaKey}`
          : r.hoursSource === "Manual" && r.hoursResetOnService ? "Manual (since service)" : r.hoursSource)],
        ["Active", r => yes(r.active)]
      ],
      fields: () => [
        { name: "code", label: "Code", maxlength: 50 },
        { name: "name", label: "Name", maxlength: 150 },
        { name: "machineTypeId", label: "Type", type: "select", options: () => meta.types.map(t => [t.machineTypeId, t.name]) },
        { name: "departmentId", label: "Department", type: "select", options: () => meta.departments.map(d => [d.departmentId, d.name]) },
        { name: "machineGroupId", label: "Group", type: "select", blank: "— none —", options: () => meta.groups.map(g => [g.machineGroupId, `${g.name} (${deptName(g.departmentId)})`]) },
        { name: "site", label: "Site", maxlength: 100, hint: "Blank = the department's site" },
        { name: "hoursSource", label: "Run hours from", type: "select", options: () => [["Scada", "SCADA (TOTAL_RUN_HOURS)"], ["ScadaShift", "SCADA shift report (hours since maintenance)"], ["Manual", "Manual meter readings"], ["None", "None (calendar tasks only)"]] },
        { name: "scadaKey", label: "SCADA name", maxlength: 128, hint: "TOTAL_RUN_HOURS: the column, e.g. H12. Shift report: the MACHINE, e.g. PC1, T1A or R2", show: f => f.hoursSource === "Scada" || f.hoursSource === "ScadaShift" },
        { name: "hoursResetOnService", label: "Meter shows hours since service (back to 0 at each service)", type: "checkbox", span: true, show: f => f.hoursSource === "Manual" },
        { name: "active", label: "Active", type: "checkbox" }
      ],
      blank: { active: true, hoursSource: "Scada" },
      toBody: f => ({ ...f, machineTypeId: Number(f.machineTypeId), departmentId: Number(f.departmentId), machineGroupId: f.machineGroupId ? Number(f.machineGroupId) : null })
    },
    tasks: {
      label: "Task library", one: "task", path: "/tasks", id: "taskId", title: r => r.name,
      columns: [
        ["Task", r => `<strong>${escapeHtml(r.name)}</strong>${r.description ? `<small>${escapeHtml(r.description)}</small>` : ""}`],
        ["Machine type", r => escapeHtml(mntMeta.typeName(r.machineTypeId))],
        ["Interval", r => escapeHtml(r.triggerType === "Hours" ? `${fmt.hours(r.intervalHours, 0)} h` : r.triggerType === "Calendar" ? `${r.intervalDays} days` : `${fmt.hours(r.intervalHours, 0)} h or ${r.intervalDays} days`)],
        ["Plan from", r => `${r.dueThresholdPct}%`],
        ["Days", r => r.days ? escapeHtml(r.days.map(d => d.name).join(" → ")) : "1"],
        ["Mech", r => labour(r.mechHours, r.mechPeople)], ["Elec", r => labour(r.elecHours, r.elecPeople)],
        ["Checklist", r => `${r.checklist.length} item${r.checklist.length === 1 ? "" : "s"}`], ["Active", r => yes(r.active)]
      ],
      fields: () => [
        { name: "name", label: "Task", maxlength: 150 },
        { name: "machineTypeId", label: "For machine type", type: "select", options: () => meta.types.map(t => [t.machineTypeId, t.name]) },
        { name: "description", label: "Description", type: "textarea", rows: 2, span: true },
        { name: "triggerType", label: "Due by", type: "select", options: () => [["Hours", "Run hours"], ["Calendar", "Calendar days"], ["HoursOrCalendar", "Run hours or days, whichever first"]] },
        { name: "dueThresholdPct", label: "Start planning at (% of interval)", type: "number", min: 1, max: 100, step: 1 },
        { name: "intervalHours", label: "Every (run hours)", type: "number", min: 1, step: 1, show: f => f.triggerType !== "Calendar" },
        { name: "intervalDays", label: "Every (days)", type: "number", min: 1, step: 1, show: f => f.triggerType !== "Hours" },
        { name: "dayCount", label: "Done over", type: "select", options: () => [[1, "1 day"], [2, "2 days (e.g. Oven, then Twister)"], [3, "3 days"], [4, "4 days"], [5, "5 days"]] },
        { name: "mechHours", label: "Mech hours", type: "number", min: 0, step: 0.25, hint: "Total person-hours, e.g. 2 people × 4 h = 8", show: f => Number(f.dayCount) <= 1 },
        { name: "mechPeople", label: "Mech people needed at once", type: "number", min: 0, max: 20, step: 1, hint: "0 = don't check", show: f => Number(f.dayCount) <= 1 },
        { name: "elecHours", label: "Elec hours", type: "number", min: 0, step: 0.25, hint: "Total person-hours", show: f => Number(f.dayCount) <= 1 },
        { name: "elecPeople", label: "Elec people needed at once", type: "number", min: 0, max: 20, step: 1, hint: "Multi-skilled people count for either trade", show: f => Number(f.dayCount) <= 1 },
        { name: "days", label: "Days – each planned on the next day the machine is allowed down", type: "days", show: f => Number(f.dayCount) > 1,
          hint: "Hours are person-hours for that day; people = crew needed at once (0 = don't check). The weekly plan shows e.g. \"PC5 Oven Maintenance\"." },
        { name: "checklistText", label: "Checklist (one item per line)", type: "textarea", rows: 5, span: true },
        { name: "active", label: "Active", type: "checkbox" }
      ],
      blank: { active: true, triggerType: "Hours", dueThresholdPct: 90, mechHours: 0, elecHours: 0, mechPeople: 0, elecPeople: 0, dayCount: 1 },
      prepare: r => ({ ...r, dayCount: r.days ? r.days.length : 1, checklistText: (r.checklist || []).join("\n") }),
      // Show a row for each chosen day and hide the rest
      sync: (dlg, f) => dlg.querySelectorAll("[data-day-row]").forEach(row =>
        row.classList.toggle("hidden", Number(row.dataset.dayRow) >= Number(f.dayCount))),
      toBody: f => {
        const n = Number(f.dayCount) || 1;
        const days = n > 1
          ? Array.from({ length: n }, (_, i) => ({
              name: f[`dayName_${i}`], mechHours: f[`dayMech_${i}`] ?? 0, elecHours: f[`dayElec_${i}`] ?? 0,
              mechPeople: f[`dayMechPeople_${i}`] ?? 0, elecPeople: f[`dayElecPeople_${i}`] ?? 0 }))
          : null;
        return {
          name: f.name, machineTypeId: Number(f.machineTypeId), description: f.description, triggerType: f.triggerType,
          dueThresholdPct: f.dueThresholdPct, intervalHours: f.intervalHours, intervalDays: f.intervalDays,
          mechHours: f.mechHours ?? 0, elecHours: f.elecHours ?? 0, mechPeople: f.mechPeople ?? 0, elecPeople: f.elecPeople ?? 0,
          days, active: f.active,
          checklist: (f.checklistText || "").split("\n").map(x => x.trim()).filter(Boolean)
        };
      }
    },
    people: {
      label: "People", one: "person", path: "/labour/people", id: "personId", title: r => r.name,
      columns: [
        ["Name", r => `<strong>${escapeHtml(r.name)}</strong>`],
        ["Trade", r => escapeHtml(r.trade) + (r.isApprentice ? ` <span class="muted">apprentice</span>` : "")], ["Site", r => escapeHtml(r.site || "")],
        ["Shift pattern", r => escapeHtml(r.shiftPattern || "— none —")],
        ["Planned work", r => r.isApprentice ? `<span class="muted">not labour</span>` : `${r.maintenanceAllocationPct}%`],
        ["Dates", r => r.startDate || r.endDate ? `${fmt.day(r.startDate)} – ${fmt.day(r.endDate)}` : ""], ["Active", r => yes(r.active)]
      ],
      fields: () => [
        { name: "name", label: "Name", maxlength: 150 },
        { name: "trade", label: "Trade", type: "select", options: () => [["Mech", "Mech"], ["Elec", "Elec"], ["Multi", "Multi-skilled"]] },
        { name: "site", label: "Site", maxlength: 100 },
        { name: "shiftPatternId", label: "Shift pattern", type: "select", blank: "— none —", options: () => patterns.map(p => [p.shiftPatternId, `${p.name} (${fmt.hours(p.weeklyHours)} h/wk)`]) },
        { name: "isApprentice", label: "Apprentice – counted each day, but not in the labour pool (the planner never relies on them)", type: "checkbox", span: true },
        { name: "maintenanceAllocationPct", label: "Time for planned maintenance (%)", type: "number", min: 0, max: 100, step: 5, hint: "The rest is breakdown cover.", show: f => !f.isApprentice },
        { name: "startDate", label: "Start date", type: "date" },
        { name: "endDate", label: "Leaving date", type: "date" },
        { name: "active", label: "Active", type: "checkbox" }
      ],
      blank: { active: true, trade: "Mech", maintenanceAllocationPct: 100 },
      toBody: f => ({ ...f, shiftPatternId: f.shiftPatternId ? Number(f.shiftPatternId) : null, maintenanceAllocationPct: f.maintenanceAllocationPct ?? 100 })
    },
    // Repeat jobs (mostly contractor work) picked from when adding a one-off job on the Plan board
    jobs: {
      label: "Job list", one: "job", path: "/one-off/templates", listPath: "/one-off/templates?all=true", id: "templateId", title: r => r.title,
      columns: [
        ["Job", r => `<strong>${escapeHtml(r.title)}</strong>${r.notes ? `<small>${escapeHtml(r.notes)}</small>` : ""}`],
        ["Contractor", r => escapeHtml(r.contractor || "")],
        ["Weekly plan", r => r.category === "Planned" ? "Planned Work" : "PM Maintenance"],
        ["Machine", r => escapeHtml(r.machineId ? (meta.machines.find(m => m.machineId === r.machineId)?.code || "") : "")],
        ["Days", r => r.days],
        ["Labour / day", r => [r.mechHours > 0 ? `Mech ${fmt.hours(r.mechHours)} h` : "", r.elecHours > 0 ? `Elec ${fmt.hours(r.elecHours)} h` : ""].filter(Boolean).join(" · ") || "<span class=\"muted\">–</span>"],
        ["Active", r => yes(r.active)]
      ],
      fields: () => [
        { name: "title", label: "Job", maxlength: 200, span: true, hint: "e.g. Environ – RTO Heat recovery system" },
        { name: "contractor", label: "Contractor", maxlength: 150 },
        { name: "category", label: "Shows on the weekly plan as", type: "select", options: () => [["Planned", "Planned Work"], ["PM", "PM Maintenance"]] },
        { name: "machineId", label: "Machine (optional)", type: "select", blank: "— none —",
          options: () => meta.machines.filter(m => m.active).map(m => [m.machineId, m.code]) },
        { name: "days", label: "Days it takes", type: "number", min: 1, max: 60, step: 1 },
        { name: "mechHours", label: "Mech hours per day", type: "number", min: 0, step: 0.25 },
        { name: "elecHours", label: "Elec hours per day", type: "number", min: 0, step: 0.25 },
        { name: "notes", label: "Notes", maxlength: 500, span: true },
        { name: "active", label: "Active (shown in the list)", type: "checkbox" }
      ],
      blank: { active: true, category: "Planned", days: 1, mechHours: 0, elecHours: 0 },
      toBody: f => ({ ...f, machineId: f.machineId ? Number(f.machineId) : null, days: f.days ?? 1, mechHours: f.mechHours ?? 0, elecHours: f.elecHours ?? 0 })
    }
  };

  const TABS = [
    ["machines", "Machines"], ["tasks", "Task library"], ["jobs", "Job list"], ["departments", "Departments"], ["groups", "Groups"],
    ["types", "Machine types"], ["people", "People"], ["patterns", "Shift patterns"], ["settings", "Settings"]
  ];

  function host() { return document.getElementById("setupContent"); }

  async function render() {
    host().innerHTML = `
      <div class="card">
        <div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" class="${k === tab ? "active" : ""}" data-tab="${k}">${l}</button>`).join("")}</div>
        <div id="setupBody"><p class="muted">Loading…</p></div>
      </div>`;
    host().querySelectorAll("[data-tab]").forEach(b => b.addEventListener("click", () => { tab = b.dataset.tab; render(); }));
    try {
      if (entities[tab]) await renderEntity(entities[tab]);
      else if (tab === "patterns") await renderPatterns();
      else await renderSettings();
    } catch (error) {
      document.getElementById("setupBody").innerHTML = `<p class="error-text">${escapeHtml(error.message)}</p>`;
    }
  }

  async function renderEntity(e) {
    const manager = mntMeta.isManager();
    const rows = await api.mntGet(e.listPath || e.path);
    if (e === entities.people) patterns = await api.mntGet("/labour/shift-patterns");
    const body = document.getElementById("setupBody");
    body.innerHTML = `
      <div class="page-tools">
        <p class="muted small">${rows.length} ${escapeHtml(e.label.toLowerCase())}</p>
        ${manager ? `<button type="button" class="primary-btn" data-add>Add</button>` : ""}
      </div>
      ${e === entities.machines ? `<div id="scadaKeys"></div>` : ""}
      <div class="table-wrap"><table class="mnt-table">
        <thead><tr>${e.columns.map(([h]) => `<th>${escapeHtml(h)}</th>`).join("")}<th></th></tr></thead>
        <tbody>${rows.map(r => `<tr class="${r.active === false ? "inactive" : ""}">${e.columns.map(([, f]) => `<td>${f(r)}</td>`).join("")}
          <td>${manager ? `<button type="button" class="link-btn" data-edit="${r[e.id]}">Edit</button>` : ""}</td></tr>`).join("")
          || `<tr><td colspan="${e.columns.length + 1}" class="empty">None yet.</td></tr>`}</tbody>
      </table></div>`;
    body.querySelector("[data-add]")?.addEventListener("click", () => editDialog(e, null));
    body.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => editDialog(e, rows.find(r => String(r[e.id]) === b.dataset.edit))));
    if (e === entities.machines && manager) scadaHelper();
  }

  // SCADA columns not yet mapped to a machine, with a quick add
  async function scadaHelper() {
    const box = document.getElementById("scadaKeys");
    try {
      const keys = await api.mntGet("/machines/scada-keys");
      const unmapped = keys.filter(k => !k.machineId);
      if (!unmapped.length) return;
      box.innerHTML = `<div class="notice">
        <strong>${unmapped.length} SCADA machine${unmapped.length === 1 ? "" : "s"} not set up yet:</strong>
        ${unmapped.map(k => `<button type="button" class="chip" data-key="${escapeHtml(k.scadaKey)}">${escapeHtml(k.scadaKey)} <span class="muted">${fmt.hours(k.hours, 0)} h</span></button>`).join("")}
        <button type="button" class="primary-btn small" data-add-all>Add all ${unmapped.length}…</button>
      </div>`;
      box.querySelectorAll("[data-key]").forEach(b => b.addEventListener("click", () =>
        editDialog(entities.machines, null, { code: b.dataset.key, name: b.dataset.key, hoursSource: "Scada", scadaKey: b.dataset.key, active: true })));
      box.querySelector("[data-add-all]").addEventListener("click", () => addFromScadaDialog(unmapped));
    } catch { /* no SCADA on this server */ }
  }

  // Add the SCADA columns as machines in one go: one department and type for all of them
  // (change any machine afterwards with Edit). Code and name are the SCADA column.
  function addFromScadaDialog(unmapped) {
    if (!meta.departments.length || !meta.types.length) {
      mntModal.open({
        title: "Add machines from SCADA",
        body: `<p class="modal-text">Add at least one department and one machine type first (the Departments and Machine types tabs above). Every machine needs both.</p>`,
        actions: [{ label: "OK" }]
      });
      return;
    }

    const fields = entities.machines.fields().filter(f => ["machineTypeId", "departmentId", "machineGroupId"].includes(f.name));
    mntModal.open({
      title: `Add ${unmapped.length} machine${unmapped.length === 1 ? "" : "s"} from SCADA`,
      wide: true,
      body: `
        <p class="modal-text">Each ticked SCADA column becomes a machine, with the column as its code and name and its run hours from SCADA. Choose the department and type they share; you can edit any machine afterwards.</p>
        <div class="form-grid">${fields.map(f => fieldHtml(f, null)).join("")}</div>
        <h3>SCADA machines <button type="button" class="link-btn" data-tick="1">All</button> <button type="button" class="link-btn" data-tick="0">None</button></h3>
        <div class="key-ticks">${unmapped.map(k => `
          <label class="check-line"><input type="checkbox" data-scada-key="${escapeHtml(k.scadaKey)}" checked /> <span>${escapeHtml(k.scadaKey)} <span class="muted small">${fmt.hours(k.hours, 0)} h</span></span></label>`).join("")}
        </div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Add machines", kind: "primary",
          onClick: async dlg => {
            const f = readForm(dlg);
            const scadaKeys = [...dlg.querySelectorAll("[data-scada-key]:checked")].map(c => c.dataset.scadaKey);
            const res = await api.mntPost("/machines/from-scada", {
              departmentId:   Number(f.departmentId),
              machineTypeId:  Number(f.machineTypeId),
              machineGroupId: f.machineGroupId ? Number(f.machineGroupId) : null,
              scadaKeys
            });
            showToast(res.message, "success");
            mntMeta.invalidate();
            meta = await mntMeta.get(true);
            render();
          }
        }
      ]
    }).querySelectorAll("[data-tick]").forEach(b => b.addEventListener("click", () =>
      b.closest(".modal").querySelectorAll("[data-scada-key]").forEach(c => { c.checked = b.dataset.tick === "1"; })));
  }

  function editDialog(e, row, preset) {
    const record = row ? (e.prepare ? e.prepare(row) : row) : { ...(e.blank || {}), ...(preset || {}) };
    const fields = e.fields();
    const dlg = mntModal.open({
      title: row ? `Edit ${e.title(row)}` : `Add ${e.one}`,
      wide: fields.length > 6,
      body: `<div class="form-grid">${fields.map(f => fieldHtml(f, record[f.name])).join("")}</div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Save", kind: "primary",
          onClick: async dlg => {
            const f = readForm(dlg);
            const body = e.toBody ? e.toBody(f) : f;
            const res = row ? await api.mntPut(`${e.path}/${row[e.id]}`, body) : await api.mntPost(e.path, body);
            showToast(res.message, "success");
            showImpacts(res.impacts);
            mntMeta.invalidate();
            meta = await mntMeta.get(true);
            render();
          }
        }
      ]
    });
    const sync = () => {
      const f = readForm(dlg);
      fields.filter(x => x.show).forEach(x => dlg.querySelector(`[data-field="${x.name}"]`).classList.toggle("hidden", !x.show(f)));
      e.sync?.(dlg, f);
    };
    dlg.querySelectorAll("select, input[type=checkbox]").forEach(s => s.addEventListener("change", sync));
    sync();
  }

  // ── Shift patterns ────────────────────────────────────────────────────────

  async function renderPatterns() {
    patterns = await api.mntGet("/labour/shift-patterns");
    const manager = mntMeta.isManager();
    const body = document.getElementById("setupBody");
    const strip = p => p.days.map((d, i) => `<span class="cycle-day ${d.hours > 0 ? "on" : ""}" title="Day ${i + 1}: ${escapeHtml(d.shift)} ${fmt.hours(d.hours)} h">${d.hours > 0 ? fmt.hours(d.hours) : "–"}</span>`).join("");
    body.innerHTML = `
      <div class="page-tools">
        <p class="muted small">A pattern repeats every cycle from its start date (the first day of the cycle).</p>
        ${manager ? `<button type="button" class="primary-btn" data-add>Add</button>` : ""}
      </div>
      <div class="table-wrap"><table class="mnt-table">
        <thead><tr><th>Pattern</th><th>Cycle</th><th>Days (from cycle start)</th><th class="num">Avg h/week</th><th></th></tr></thead>
        <tbody>${patterns.map(p => `<tr>
          <td><strong>${escapeHtml(p.name)}</strong></td>
          <td>${p.cycleLengthDays} days from ${fmt.day(p.cycleStartDate)}</td>
          <td><div class="cycle">${strip(p)}</div></td>
          <td class="num">${fmt.hours(p.weeklyHours)}</td>
          <td>${manager ? `<button type="button" class="link-btn" data-edit="${p.shiftPatternId}">Edit</button>` : ""}</td></tr>`).join("")
          || `<tr><td colspan="5" class="empty">None yet.</td></tr>`}</tbody>
      </table></div>`;
    body.querySelector("[data-add]")?.addEventListener("click", () => patternDialog(null));
    body.querySelectorAll("[data-edit]").forEach(b => b.addEventListener("click", () => patternDialog(patterns.find(p => p.shiftPatternId === Number(b.dataset.edit)))));
  }

  function patternDialog(p) {
    let days = p ? p.days.map(d => ({ ...d })) : Array.from({ length: 7 }, (_, i) => ({ shift: i < 5 ? "Days" : "Off", hours: i < 5 ? 7.5 : 0 }));
    const dlg = mntModal.open({
      title: p ? `Edit ${p.name}` : "Add shift pattern",
      wide: true,
      body: `
        <div class="form-grid">
          <label class="span-2">Name <input name="name" maxlength="100" value="${escapeHtml(p?.name || "")}" placeholder="e.g. 4-on-4-off days (12h)" /></label>
          <label>Cycle length (days) <input name="cycleLengthDays" type="number" min="1" max="366" value="${days.length}" /></label>
          <label>Cycle starts on <input name="cycleStartDate" type="date" value="${escapeHtml(p?.cycleStartDate || mondayOf(ymd(new Date())))}" />
            <small>The date of day 1 of the cycle.</small></label>
        </div>
        <div class="pattern-days" id="patternDays"></div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Save", kind: "primary",
          onClick: async dlg => {
            const f = readForm(dlg);
            const body = { name: f.name, cycleLengthDays: f.cycleLengthDays, cycleStartDate: f.cycleStartDate, days };
            const res = p ? await api.mntPut(`/labour/shift-patterns/${p.shiftPatternId}`, body) : await api.mntPost("/labour/shift-patterns", body);
            showToast(res.message, "success");
            showImpacts(res.impacts);
            render();
          }
        }
      ]
    });

    const drawDays = () => {
      const start = dlg.querySelector("[name=cycleStartDate]").value;
      document.getElementById("patternDays").innerHTML = days.map((d, i) => `
        <div class="pattern-day">
          <span class="muted small">Day ${i + 1}${start ? ` · ${fmt.day(addDays(start, i))}` : ""}</span>
          <input data-shift="${i}" value="${escapeHtml(d.hours > 0 ? d.shift : "")}" placeholder="Off" maxlength="30" />
          <input data-hours="${i}" type="number" min="0" max="24" step="0.5" value="${d.hours}" />
        </div>`).join("");
      dlg.querySelectorAll("[data-shift]").forEach(inp => inp.addEventListener("input", () => { days[Number(inp.dataset.shift)].shift = inp.value || "Days"; }));
      dlg.querySelectorAll("[data-hours]").forEach(inp => inp.addEventListener("input", () => { days[Number(inp.dataset.hours)].hours = Number(inp.value) || 0; }));
    };
    dlg.querySelector("[name=cycleLengthDays]").addEventListener("change", e => {
      const n = Math.max(1, Math.min(366, Number(e.target.value) || 1));
      days = Array.from({ length: n }, (_, i) => days[i] || { shift: "Off", hours: 0 });
      drawDays();
    });
    dlg.querySelector("[name=cycleStartDate]").addEventListener("change", drawDays);
    drawDays();
  }

  // ── Settings ──────────────────────────────────────────────────────────────

  async function renderSettings() {
    const s = await api.mntGet("/settings");
    const manager = mntMeta.isManager();
    const body = document.getElementById("setupBody");
    body.innerHTML = `
      <form id="settingsForm" class="settings-form">
        <div class="form-grid">
          <label>Plan calendar tasks due within (days) <input name="horizonDays" type="number" min="1" max="365" value="${s.horizonDays}" /></label>
          <label>Run rate averaged over (days) <input name="runRateDays" type="number" min="1" max="365" value="${s.runRateDays}" /></label>
          <label>Open sickness: planned back after (days) <input name="sicknessDefaultReturnDays" type="number" min="1" max="90" value="${s.sicknessDefaultReturnDays}" />
            <small>When no expected return is given; rolled on nightly until they're marked returned.</small></label>
          <label>Look this far past the due date for a late slot (days) <input name="searchAfterDueDays" type="number" min="7" max="365" value="${s.searchAfterDueDays}" /></label>
          <div class="span-2">
            <span class="field-label">Days allowed when a machine has no "Allowed days" rule</span>
            <div class="day-ticks">${DAY_BITS.map(([d, bit]) => `<label class="check-line"><input type="checkbox" data-bit="${bit}" ${s.defaultAllowedDaysMask & bit ? "checked" : ""} /> ${d}</label>`).join("")}</div>
          </div>
          <label class="check-line span-2"><input type="checkbox" name="includeRequestedHolidays" ${s.includeRequestedHolidays ? "checked" : ""} />
            <span>Deduct requested (not yet approved) holidays from available labour</span></label>
        </div>
        ${manager ? `<div class="tool-group">
          <button type="submit" class="primary-btn">Save settings</button>
          <button type="button" class="secondary-btn" id="runNightly">Run nightly steps now</button>
        </div>
        <p class="hint">The nightly run (about 2am) rolls on open-ended sickness, marks jobs not done by the end of their planned week as Missed, then runs the planner.</p>` : ""}
      </form>`;
    if (!manager) body.querySelectorAll("input").forEach(i => { i.disabled = true; });

    const form = document.getElementById("settingsForm");
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const f = readForm(form);
      f.defaultAllowedDaysMask = [...form.querySelectorAll("[data-bit]")].filter(c => c.checked).reduce((m, c) => m | Number(c.dataset.bit), 0);
      try {
        const res = await api.mntPut("/settings", f);
        showToast(res.message, "success");
        mntMeta.invalidate();
      } catch (error) {
        showToast(error.message, "error");
      }
    });
    document.getElementById("runNightly")?.addEventListener("click", async e => {
      e.target.disabled = true;
      try {
        const res = await api.mntPost("/plan/nightly");
        const r = res.result;
        showToast(`Nightly run: ${r.missed} marked missed, ${r.run.created} planned (${r.run.atRisk} at risk).`, "success");
        showImpacts(r.impacts);
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        e.target.disabled = false;
      }
    });
  }

  async function load() {
    host().innerHTML = `<div class="card">Loading…</div>`;
    try {
      meta = await mntMeta.get(true);
      await render();
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load setup: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
