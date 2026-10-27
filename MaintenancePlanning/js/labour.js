// Labour: people × days grid of rostered hours from shift patterns. Managers click a cell (or
// drag across a row) to add an absence, click an absence to edit it, and add overtime or
// contractor hours. The footer shows available hours per trade against the planned load,
// red where short. Saving an absence lists any jobs it left short or at risk.
const labourModule = (() => {
  let view = "week";
  let anchor = null;     // first day shown
  let data = null;
  let drag = null;       // { personId, from, to }

  const TYPE_LABEL = { Holiday: "Holiday", Sickness: "Sickness", Training: "Training", OtherWork: "Other work", Other: "Other", Unavailable: "Unavailable" };
  const TYPE_TAG   = { Holiday: "Hol", Sickness: "Sick", Training: "Trn", OtherWork: "Work", Other: "Oth", Unavailable: "Off" };

  function host() { return document.getElementById("labourContent"); }

  function range() {
    if (view === "week") return [anchor, addDays(anchor, 6)];
    const d = new Date(`${anchor}T00:00:00`);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return [anchor, ymd(last)];
  }

  function move(step) {
    if (view === "week") anchor = addDays(anchor, 7 * step);
    else {
      const d = new Date(`${anchor}T00:00:00`);
      anchor = ymd(new Date(d.getFullYear(), d.getMonth() + step, 1));
    }
    load();
  }

  function setView(next) {
    view = next;
    const today = ymd(new Date());
    anchor = view === "week" ? mondayOf(anchor || today) : `${(anchor || today).slice(0, 7)}-01`;
    load();
  }

  function absClass(cell) {
    if (!cell.absenceType) return "";
    if (cell.tentative) return "abs-requested";
    return { Holiday: "abs-holiday", Sickness: "abs-sickness", Training: "abs-training" }[cell.absenceType] || "abs-other";
  }

  function cellHtml(person, cell) {
    const off = cell.rostered === 0;
    const half = cell.absenceType && (cell.portion === "AM" || cell.portion === "PM" || cell.portion === "Hours");
    const title = [
      cell.shift && !off ? `${cell.shift} ${fmt.hours(cell.rostered)} h` : "Not rostered",
      cell.absenceType ? `${TYPE_LABEL[cell.absenceType] || cell.absenceType}${cell.tentative ? " (requested)" : ""}${half ? ` – ${cell.portion}` : ""}${cell.openEnded ? " – still off" : ""}` : "",
      cell.additions ? `+${fmt.hours(cell.additions)} h extra` : "",
      person.isApprentice ? "Apprentice – not in the labour pool" : `${fmt.hours(cell.available)} h for planned work`
    ].filter(Boolean).join("\n");
    return `
      <td class="lab-cell ${off ? "off" : ""} ${absClass(cell)} ${cell.openEnded ? "open-ended" : ""} ${cell.date === data.today ? "today" : ""}"
          data-person="${person.personId}" data-date="${cell.date}" ${cell.absenceId ? `data-absence="${cell.absenceId}"` : ""} title="${escapeHtml(title)}">
        ${cell.absenceType && !off ? `<span class="lab-tag">${TYPE_TAG[cell.absenceType] || ""}${cell.tentative ? "?" : ""}</span>` : ""}
        <span class="lab-hours">${!off && shiftCode(cell.shift) ? `<span class="lab-shift shift-${shiftCode(cell.shift)}">${shiftCode(cell.shift)}</span>` : ""}${off ? "–" : fmt.hours(cell.rostered)}${half ? "<sup>½</sup>" : ""}</span>
        ${cell.additions ? `<span class="lab-extra">+${fmt.hours(cell.additions)}</span>` : ""}
      </td>`;
  }

  function footer() {
    const t = data.totals;
    const row = (label, fn, cls = () => "") =>
      `<tr class="lab-total"><th>${label}</th>${t.map(x => `<td class="${cls(x)}">${fn(x)}</td>`).join("")}</tr>`;
    return `
      ${row("Mech available / planned", x => `${fmt.hours(x.mech.capacity)} / ${fmt.hours(x.load.mech)}`,
            x => x.shortfall > 0 && x.load.mech > x.mech.capacity ? "short" : "")}
      ${row("Elec available / planned", x => `${fmt.hours(x.elec.capacity)} / ${fmt.hours(x.load.elec)}`,
            x => x.shortfall > 0 && x.load.elec > x.elec.capacity ? "short" : "")}
      ${t.some(x => x.multi.capacity > 0) ? row("Multi-skilled cover", x => fmt.hours(x.multi.capacity)) : ""}
      ${row("Short by", x => x.shortfall > 0 ? fmt.hours(x.shortfall) : "", x => x.shortfall > 0 ? "short" : "")}
      ${t.some(x => (x.cover || []).length > 1) ? row("Shift cover (heads)", x => `<small class="cover-cell">${coverLines(x.cover).map(escapeHtml).join("<br>")}</small>`) : ""}
      ${data.people.some(p => p.isApprentice) ? row("Apprentices in (not labour)", x => x.apprentices || "") : ""}`;
  }

  function render() {
    const manager = data.isManager;
    const [from, to] = range();
    const days = data.days;
    const trades = [["Mech", "Mechanical"], ["Elec", "Electrical"], ["Multi", "Multi-skilled"]];
    const stillOff = data.absences.filter(a => a.openEnded);
    const label = view === "week"
      ? `${fmt.day(from)} – ${fmt.day(to)}`
      : new Date(`${from}T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

    // Labour by trade, then apprentices on their own (shown and counted, but not in the pool)
    const groups = [
      ...trades.map(([trade, name]) => [name, data.people.filter(p => p.trade === trade && !p.isApprentice)]),
      ["Apprentices – not in the labour pool", data.people.filter(p => p.isApprentice)]
    ];
    const body = groups.map(([name, people]) => {
      if (!people.length) return "";
      return `<tr class="lab-group"><th colspan="${days.length + 1}">${name}</th></tr>` +
        people.map(p => `
          <tr class="${p.isApprentice ? "apprentice" : ""}">
            <th class="lab-person">${escapeHtml(p.name)}<small>${p.isApprentice ? `${escapeHtml(p.trade)} apprentice` : `${p.maintenanceAllocationPct}% planned work`}${p.site ? ` · ${escapeHtml(p.site)}` : ""}</small></th>
            ${p.cells.map(c => cellHtml(p, c)).join("")}
          </tr>`).join("");
    }).join("");

    host().innerHTML = `
      <div class="card">
        <div class="page-tools">
          <div class="week-nav">
            <button type="button" class="secondary-btn small" data-move="-1" aria-label="Previous">◀</button>
            <button type="button" class="secondary-btn small" data-move="0">Today</button>
            <button type="button" class="secondary-btn small" data-move="1" aria-label="Next">▶</button>
            <span class="week-label">${escapeHtml(label)}</span>
            <span class="seg">
              <button type="button" class="${view === "week" ? "active" : ""}" data-view="week">Week</button>
              <button type="button" class="${view === "month" ? "active" : ""}" data-view="month">Month</button>
            </span>
          </div>
          ${manager ? `<div class="tool-group">
            <button type="button" class="secondary-btn" id="labAddExtra">Add overtime / contractor</button>
            <button type="button" class="primary-btn" id="labAddAbsence">Add absence</button>
          </div>` : ""}
        </div>
        <div id="labourFilters"></div>

        ${stillOff.length ? `<div class="still-off">
          ${stillOff.map(a => `
            <div class="still-off-item">
              <span><strong>${escapeHtml(a.person)}</strong> ${manager ? escapeHtml(TYPE_LABEL[a.absenceType] || a.absenceType).toLowerCase() : "unavailable"}
                since ${fmt.day(a.startDate)} – still off, planned back ${fmt.day(addDays(a.lastDayOff, 1))}</span>
              ${manager ? `<button type="button" class="primary-btn small" data-returned="${a.absenceId}">Returned</button>` : ""}
            </div>`).join("")}
        </div>` : ""}

        <div class="legend">
          <span class="lg abs-holiday">Holiday</span><span class="lg abs-requested">Requested holiday</span>
          <span class="lg abs-sickness">Sickness</span><span class="lg abs-training">Training</span>
          <span class="lg abs-other">Other / other work</span><span class="lg lg-extra">+ Overtime / contractor</span>
          ${data.includeRequestedHolidays ? `<span class="muted small">Requested holidays are deducted (setting).</span>` : `<span class="muted small">Requested holidays aren't deducted until approved.</span>`}
        </div>

        <div class="table-wrap">
          <table class="lab-grid ${manager ? "editable" : ""}">
            <thead><tr><th></th>${days.map(d => {
              const dt = new Date(`${d}T00:00:00`);
              const weekend = dt.getDay() === 0 || dt.getDay() === 6;
              return `<th class="${d === data.today ? "today" : ""} ${weekend ? "weekend" : ""}">
                ${dt.toLocaleDateString("en-GB", { weekday: "short" })}<br>${dt.getDate()}</th>`;
            }).join("")}</tr></thead>
            <tbody>${body || `<tr><td colspan="${days.length + 1}" class="empty">No people yet – add them on Setup → People.</td></tr>`}</tbody>
            <tfoot>${footer()}</tfoot>
          </table>
        </div>
        ${manager ? `<p class="hint">Click a day, or drag across days, to add an absence. Click a coloured day to change it.</p>` : ""}
        ${manager && data.additions.length ? `
          <h3 class="card-title">Extra hours in this period</h3>
          <table class="mnt-table compact"><tbody>
            ${data.additions.map(a => `<tr>
              <td>${fmt.day(a.date)}</td><td>${escapeHtml(a.name || a.person || "")}</td><td>${escapeHtml(a.trade)}</td>
              <td>${escapeHtml(a.additionType)}</td><td>${fmt.hours(a.hours)} h</td>
              <td><button type="button" class="link-btn" data-del-extra="${a.id}">Remove</button></td></tr>`).join("")}
          </tbody></table>` : ""}
      </div>`;

    host().querySelectorAll("[data-move]").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.move === "0") { anchor = null; setView(view); } else move(Number(b.dataset.move));
    }));
    host().querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => setView(b.dataset.view)));
    mntFilters.render(document.getElementById("labourFilters"), load, ["site", "trade"]);
    document.getElementById("labAddAbsence")?.addEventListener("click", () => absenceDialog({}));
    document.getElementById("labAddExtra")?.addEventListener("click", () => extraDialog());
    host().querySelectorAll("[data-returned]").forEach(b => b.addEventListener("click", () => returnedDialog(Number(b.dataset.returned))));
    host().querySelectorAll("[data-del-extra]").forEach(b => b.addEventListener("click", async () => {
      try {
        const res = await api.mntDel(`/labour/additions/${b.dataset.delExtra}`);
        showToast(res.message, "success");
        showImpacts(res.impacts);
        load();
      } catch (error) { showToast(error.message, "error"); }
    }));
    if (manager) wireGrid();
  }

  // Click a cell, or press and drag along one person's row, to pick days
  function wireGrid() {
    const grid = host().querySelector(".lab-grid");
    const paint = () => grid.querySelectorAll(".lab-cell").forEach(td => {
      const on = drag && Number(td.dataset.person) === drag.personId &&
        td.dataset.date >= (drag.from < drag.to ? drag.from : drag.to) && td.dataset.date <= (drag.from < drag.to ? drag.to : drag.from);
      td.classList.toggle("selecting", !!on);
    });

    grid.addEventListener("mousedown", e => {
      const td = e.target.closest(".lab-cell");
      if (!td || e.button !== 0) return;
      e.preventDefault();
      drag = { personId: Number(td.dataset.person), from: td.dataset.date, to: td.dataset.date, absenceId: td.dataset.absence };
      paint();
    });
    grid.addEventListener("mouseover", e => {
      const td = e.target.closest(".lab-cell");
      if (!drag || !td || Number(td.dataset.person) !== drag.personId) return;
      drag.to = td.dataset.date;
      paint();
    });
    const finish = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      paint();
      const [a, b] = d.from < d.to ? [d.from, d.to] : [d.to, d.from];
      if (a === b && d.absenceId) {
        const abs = data.absences.find(x => x.absenceId === Number(d.absenceId));
        if (abs) return absenceDialog(abs);
      }
      absenceDialog({ personId: d.personId, startDate: a, endDate: b });
    };
    grid.addEventListener("mouseup", finish);
    grid.addEventListener("mouseleave", () => { if (drag) finish(); });
    // Keyboard / touch: Enter or tap on a cell
    grid.querySelectorAll(".lab-cell").forEach(td => td.setAttribute("tabindex", "0"));
    grid.addEventListener("keydown", e => {
      const td = e.target.closest(".lab-cell");
      if (!td || e.key !== "Enter") return;
      const abs = td.dataset.absence && data.absences.find(x => x.absenceId === Number(td.dataset.absence));
      absenceDialog(abs || { personId: Number(td.dataset.person), startDate: td.dataset.date, endDate: td.dataset.date });
    });
  }

  async function peopleOptions(selected) {
    const people = await api.mntGet("/labour/people");
    return people.filter(p => p.active || p.personId === selected).map(p =>
      `<option value="${p.personId}" ${p.personId === selected ? "selected" : ""}>${escapeHtml(p.name)} (${escapeHtml(p.trade)})</option>`).join("");
  }

  async function absenceDialog(a) {
    const editing = !!a.absenceId;
    const type = a.absenceType || "Holiday";
    const opt = (v, l, cur) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`;
    const dlg = mntModal.open({
      title: editing ? `Absence – ${a.person}` : "Add absence",
      body: `
        <div class="form-grid">
          <label class="span-2">Person <select name="personId" ${editing ? "disabled" : ""}>${await peopleOptions(a.personId)}</select></label>
          <label>Type <select name="absenceType">${["Holiday", "Sickness", "Training", "OtherWork", "Other"].map(t => opt(t, TYPE_LABEL[t], type)).join("")}</select></label>
          <label data-holiday>Status <select name="status">${["Approved", "Requested", "Cancelled"].map(s => opt(s, s, a.status || "Approved")).join("")}</select></label>
          <label>First day off <input name="startDate" type="date" value="${escapeHtml(a.startDate || "")}" /></label>
          <label data-end>Last day off <input name="endDate" type="date" value="${escapeHtml(a.endDate || "")}" /></label>
          <label class="check-line span-2" data-sick><input type="checkbox" name="stillOff" ${a.openEnded ? "checked" : ""} /> <span>Still off – no end date yet</span></label>
          <label data-back>Expected back (optional) <input name="expectedReturnDate" type="date" value="${escapeHtml(a.expectedReturnDate || "")}" />
            <small>Blank = planned back in a few days (setting), rolled on each night until marked returned.</small></label>
          <label>Portion <select name="portion">${[["Full", "Full day"], ["AM", "AM"], ["PM", "PM"], ["Hours", "Hours"]].map(([v, l]) => opt(v, l, a.portion || "Full")).join("")}</select></label>
          <label data-hours>Hours off <input name="hours" type="number" min="0.5" max="24" step="0.5" value="${a.hours ?? ""}" /></label>
          <label class="span-2">Notes <input name="notes" maxlength="500" value="${escapeHtml(a.notes || "")}" />
            <small>Dates only – no medical details here; those stay with HR.</small></label>
        </div>`,
      actions: [
        { label: "Cancel" },
        ...(editing ? [{ label: "Delete", kind: "danger", onClick: () => deleteAbsence(a) }] : []),
        ...(editing && a.openEnded ? [{ label: "Returned…", onClick: () => { setTimeout(() => returnedDialog(a.absenceId)); } }] : []),
        { label: "Save", kind: "primary", onClick: dlg => saveAbsence(a, dlg) }
      ]
    });

    const sync = () => {
      const f = readForm(dlg);
      const sick = f.absenceType === "Sickness";
      dlg.querySelector("[data-holiday]").classList.toggle("hidden", f.absenceType !== "Holiday");
      dlg.querySelector("[data-sick]").classList.toggle("hidden", !sick);
      const still = sick && f.stillOff;
      dlg.querySelector("[data-end]").classList.toggle("hidden", still);
      dlg.querySelector("[data-back]").classList.toggle("hidden", !still);
      dlg.querySelector("[data-hours]").classList.toggle("hidden", f.portion !== "Hours");
    };
    dlg.querySelectorAll("select, input[type=checkbox]").forEach(el => el.addEventListener("change", sync));
    sync();
  }

  async function saveAbsence(a, dlg) {
    const f = readForm(dlg);
    const still = f.absenceType === "Sickness" && f.stillOff;
    const body = {
      personId: Number(f.personId ?? a.personId), absenceType: f.absenceType, startDate: f.startDate,
      endDate: still ? null : (f.endDate || f.startDate), expectedReturnDate: still ? f.expectedReturnDate : null,
      portion: f.portion, hours: f.portion === "Hours" ? f.hours : null, status: f.status, notes: f.notes
    };
    const res = a.absenceId
      ? await api.mntPut(`/labour/absences/${a.absenceId}`, body)
      : await api.mntPost("/labour/absences", body);
    showToast(res.message, res.impacts?.length ? "error" : "success");
    showImpacts(res.impacts);
    load();
  }

  async function deleteAbsence(a) {
    const res = await api.mntDel(`/labour/absences/${a.absenceId}`);
    showToast(res.message, "success");
    load();
  }

  function returnedDialog(absenceId) {
    const a = data.absences.find(x => x.absenceId === absenceId);
    mntModal.open({
      title: `${a?.person || "Absence"} – returned`,
      body: `<div class="form-grid"><label>First day back <input name="returnDate" type="date" value="${ymd(new Date())}" /></label></div>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Save", kind: "primary",
          onClick: async dlg => {
            const res = await api.mntPut(`/labour/absences/${absenceId}/return`, readForm(dlg));
            showToast(res.message, "success");
            showImpacts(res.impacts);
            load();
          }
        }
      ]
    });
  }

  // Overtime, cover or contractor time. A contractor is either extra hands for our planned jobs (adds to
  // labour, as overtime does) or a specialist doing their own job – that goes on the plan as a one-off
  // job (Planned Work, with the contractor's name) and adds no labour.
  async function extraDialog() {
    const today = ymd(new Date());
    const meta = await mntMeta.get();
    let templates = [];
    try { templates = await api.mntGet("/one-off/templates"); } catch { /* list not available */ }
    const machines = (meta.machines || []).filter(m => m.active).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
    const dlg = mntModal.open({
      title: "Add overtime / contractor time",
      wide: true,
      body: `
        <div class="form-grid">
          <label>Type <select name="additionType"><option>Overtime</option><option>Contractor</option><option>Cover</option></select></label>
          <label data-purpose>Here for
            <select name="purpose">
              <option value="job">Their own specialist job – put it on the plan</option>
              <option value="labour">Extra hands for our planned jobs</option>
            </select></label>
          ${templates.length ? `<label class="span-2" data-job>From the job list
            <select name="templateId"><option value="">— a new job (type it below) —</option>${templates.map(t =>
              `<option value="${t.templateId}">${escapeHtml(t.title)}${t.contractor && !t.title.toLowerCase().includes(t.contractor.toLowerCase()) ? ` (${escapeHtml(t.contractor)})` : ""}</option>`).join("")}</select></label>` : ""}
          <label class="span-2" data-job>Job <input name="title" maxlength="200" placeholder="e.g. RTO Heat recovery system" /></label>
          <label data-person>Person <select name="personId"><option value="">— contractor / someone else —</option>${await peopleOptions(null)}</select></label>
          <label data-name>Contractor / name <input name="name" maxlength="150" placeholder="e.g. Environ" /></label>
          <label data-job>Shows on the weekly plan as <select name="category"><option value="Planned">Planned Work</option><option value="PM">PM Maintenance</option></select></label>
          <label data-job>Machine (optional) <select name="machineId"><option value="">— none —</option>${machines.map(m => `<option value="${m.machineId}">${escapeHtml(m.code)}</option>`).join("")}</select></label>
          <label data-trade>Trade <select name="trade"><option>Mech</option><option>Elec</option><option>Multi</option></select></label>
          <label>From <input name="date" type="date" value="${today}" /></label>
          <label>To (optional) <input name="dateTo" type="date" /></label>
          <label data-hours>Hours per day <input name="hours" type="number" min="0.5" max="200" step="0.5" /></label>
          <label class="check-line span-2" data-job data-save-list><input type="checkbox" name="saveToList" /> <span>Add to the job list for next time</span></label>
        </div>
        <p class="hint" data-job>A specialist's own job shows on the Plan board and weekly plan, and doesn't add to our labour. Edit it on the Plan board to add any of our hours it needs.</p>`,
      actions: [
        { label: "Cancel" },
        {
          label: "Add", kind: "primary",
          onClick: async dlg => {
            const f = readForm(dlg);
            if (f.additionType === "Contractor" && f.purpose === "job") {
              const res = await api.mntPost("/one-off", {
                title: f.title || f.name, contractor: f.name, category: f.category, machineId: f.machineId ? Number(f.machineId) : null,
                startDate: f.date, endDate: f.dateTo || f.date, mechHours: 0, elecHours: 0, saveToList: !!f.saveToList && !f.templateId
              });
              showToast(`${res.message} It's on the Plan board.`, "success");
            } else {
              const res = await api.mntPost("/labour/additions", {
                additionType: f.additionType, personId: f.personId ? Number(f.personId) : null, name: f.name,
                trade: f.personId ? null : f.trade, date: f.date, dateTo: f.dateTo, hours: f.hours, site: mntFilters.current().site || null
              });
              showToast(res.message, "success");
            }
            load();
          }
        }
      ]
    });
    const show = (sel, on) => dlg.querySelectorAll(sel).forEach(el => el.classList.toggle("hidden", !on));
    const sync = () => {
      const f = readForm(dlg);
      const job = f.additionType === "Contractor" && f.purpose === "job";
      const person = !job && !!f.personId;
      show("[data-purpose]", f.additionType === "Contractor");
      show("[data-job]", job);
      show("[data-person]", !job);
      show("[data-name]", !person);
      show("[data-trade]", !job && !person);
      show("[data-hours]", !job);
      if (job) show("[data-save-list]", !f.templateId);
    };
    // Picking from the job list fills the job (a job of N days ends N-1 days after the first day)
    dlg.querySelector("[name=templateId]")?.addEventListener("change", e => {
      const t = templates.find(x => String(x.templateId) === e.target.value);
      if (t) {
        const set = (name, value) => { dlg.querySelector(`[name=${name}]`).value = value ?? ""; };
        set("title", t.title); set("name", t.contractor); set("category", t.category); set("machineId", t.machineId ?? "");
        const start = dlg.querySelector("[name=date]").value;
        if (start) set("dateTo", t.days > 1 ? addDays(start, t.days - 1) : "");
      }
      sync();
    });
    dlg.querySelectorAll("select").forEach(s => s.addEventListener("change", sync));
    sync();
  }

  async function load() {
    if (!anchor) anchor = view === "week" ? mondayOf(ymd(new Date())) : `${ymd(new Date()).slice(0, 7)}-01`;
    if (!host().innerHTML) host().innerHTML = `<div class="card">Loading labour…</div>`;
    const [from, to] = range();
    try {
      await mntMeta.get();
      data = await api.mntGet(`/labour/capacity${mntFilters.query({ from, to }, ["site", "trade"])}`);
      render();
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load labour: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
