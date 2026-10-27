// Labour: one table per period. At the top, per trade per day, the hours needed for planned jobs
// against the hours available for planned work, and what's left (spare or short). Below it, who's
// in: each person's shift and hours, absences, overtime and contractors. Managers click a person's
// day (or drag across a row) to add an absence, click an absence to change it, and add overtime or
// contractor hours. The same table sits under the Plan board for the board's week. Saving an
// absence lists any jobs it left short or at risk.
const labourModule = (() => {
  let view = "week";
  let anchor = null;     // first day shown
  let data = null;
  let drag = null;       // { personId, from, to }
  let after = () => load();   // what to reload after a change: this page or the Plan board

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

  function cellHtml(d, person, cell) {
    const off = cell.rostered === 0;
    const half = cell.absenceType && (cell.portion === "AM" || cell.portion === "PM" || cell.portion === "Hours");
    const title = [
      cell.shift && !off ? `${cell.shift} ${fmt.hours(cell.rostered)} h` : "Not rostered",
      cell.absenceType ? `${TYPE_LABEL[cell.absenceType] || cell.absenceType}${cell.tentative ? " (requested)" : ""}${half ? ` – ${cell.portion}` : ""}${cell.openEnded ? " – still off" : ""}` : "",
      cell.additions ? `+${fmt.hours(cell.additions)} h extra` : "",
      person.isApprentice ? "Apprentice – not in the labour pool" : `${fmt.hours(cell.available)} h for planned work`
    ].filter(Boolean).join("\n");
    return `
      <td class="lab-cell ${off ? "off" : ""} ${absClass(cell)} ${cell.openEnded ? "open-ended" : ""} ${cell.date === d.today ? "today" : ""}"
          data-person="${person.personId}" data-date="${cell.date}" ${cell.absenceId ? `data-absence="${cell.absenceId}"` : ""} title="${escapeHtml(title)}">
        ${cell.absenceType && !off ? `<span class="lab-tag">${TYPE_TAG[cell.absenceType] || ""}${cell.tentative ? "?" : ""}</span>` : ""}
        ${cell.absenceType && !off && !half && !cell.tentative ? "" /* off all day: the tag says it */ :
          `<span class="lab-hours">${!off && shiftCode(cell.shift) ? `<span class="lab-shift shift-${shiftCode(cell.shift)}">${shiftCode(cell.shift)}</span>` : ""}${off ? "–" : fmt.hours(cell.rostered)}${half ? "<sup>½</sup>" : ""}</span>`}
        ${cell.additions ? `<span class="lab-extra">+${fmt.hours(cell.additions)}</span>` : ""}
      </td>`;
  }

  // How a trade's available hours are made up, for the cell's tooltip
  function availTitle(x) {
    return [`Rostered ${fmt.hours(x.rostered)} h`, x.absent > 0 ? `off ${fmt.hours(x.absent)} h` : "",
            `planned-work share ${fmt.hours(x.allocated)} h (the rest is breakdown cover)`,
            x.additions > 0 ? `+ ${fmt.hours(x.additions)} h overtime / contractors` : "",
            x.tentative > 0 ? `${fmt.hours(x.tentative)} h requested holiday not taken off yet` : ""]
      .filter(Boolean).join("\n") + `\n= ${fmt.hours(x.capacity)} h available`;
  }

  // Needed vs available per trade per day, under the day's result. Compact (month view) drops the
  // words so the columns stay narrow.
  function summaryRows(d, compact) {
    const t = d.totals;
    const cols = d.days.length + 1;
    const row = (label, cells, cls = "") => `<tr class="lab-sum ${cls}"><th>${label}</th>${cells.join("")}</tr>`;
    const h = n => compact ? fmt.hours(n) : `${fmt.hours(n)} h`;

    const trade = (key, name) =>
      `<tr class="lab-group"><th colspan="${cols}">${name}</th></tr>` +
      row("Needed <small>for planned jobs</small>", t.map(x => `<td>${x.load[key] > 0 ? h(x.load[key]) : `<span class="muted">–</span>`}</td>`)) +
      row("Available <small>for planned work</small>", t.map(x => {
        const c = x[key];
        const notes = compact ? "" : [
          c.absent > 0 ? `<small class="lab-off">${fmt.hours(c.absent)} h off</small>` : "",
          c.additions > 0 ? `<small class="lab-plus">+${fmt.hours(c.additions)} h extra</small>` : ""].join("");
        if (c.capacity <= 0 && c.rostered <= 0) return `<td><span class="muted">–</span></td>`;
        return `<td title="${escapeHtml(availTitle(c))}">${h(c.capacity)}${notes}</td>`;
      })) +
      row("Spare / short", t.map(x => {
        const left = x[key].capacity - x.load[key];
        if (left >= 0) return `<td>${x[key].capacity > 0 || x.load[key] > 0 ? `<span class="bal ok">+${h(left)}</span>` : ""}</td>`;
        // Over this trade's own hours: red unless the multi-skilled pool makes it up
        const covered = x.shortfall <= 0;
        return `<td><span class="bal ${covered ? "covered" : "short"}" title="${covered ? "Multi-skilled cover makes up the difference" : "Not enough hours"}">−${h(-left)}${covered && !compact ? " · multi" : ""}</span></td>`;
      }));

    return `
      ${row("Day", t.map(x => {
        if (x.shortfall > 0) return `<td><span class="bal short">${compact ? `−${fmt.hours(x.shortfall)}` : `Short ${fmt.hours(x.shortfall)} h`}</span></td>`;
        return `<td>${x.load.mech + x.load.elec > 0 ? `<span class="bal ok">${compact ? "✓" : "✓ Covered"}</span>` : `<span class="muted">${compact ? "" : "No jobs"}</span>`}</td>`;
      }), "overall")}
      ${trade("mech", "Mechanical")}
      ${trade("elec", "Electrical")}
      ${t.some(x => x.multi.capacity > 0) ? `<tr class="lab-group"><th colspan="${cols}">Multi-skilled</th></tr>` +
        row("Available <small>covers either trade</small>", t.map(x => `<td title="${escapeHtml(availTitle(x.multi))}">${x.multi.capacity > 0 ? h(x.multi.capacity) : `<span class="muted">–</span>`}</td>`)) : ""}`;
  }

  // Who's in: people by trade, apprentices (counted, not labour), overtime/contractors who aren't
  // on the people list, and heads per shift where there's more than one shift
  function peopleRows(d) {
    const cols = d.days.length + 1;
    const trades = [["Mech", "Mechanical"], ["Elec", "Electrical"], ["Multi", "Multi-skilled"]];
    const groups = [
      ...trades.map(([trade, name]) => [name, d.people.filter(p => p.trade === trade && !p.isApprentice)]),
      ["Apprentices – not counted as labour", d.people.filter(p => p.isApprentice)]
    ];
    const people = groups.map(([name, list]) => !list.length ? "" :
      `<tr class="lab-sub"><th colspan="${cols}">${name}</th></tr>` +
      list.map(p => `
        <tr class="${p.isApprentice ? "apprentice" : ""}">
          <th class="lab-person">${escapeHtml(p.name)}<small>${p.isApprentice ? `${escapeHtml(p.trade)} apprentice` : `${p.maintenanceAllocationPct}% planned work`}${p.site ? ` · ${escapeHtml(p.site)}` : ""}</small></th>
          ${p.cells.map(c => cellHtml(d, p, c)).join("")}
        </tr>`).join("")).join("");

    const others = (d.additions || []).filter(a => !a.personId && d.days.includes(a.date));
    const t = d.totals;
    return `
      <tr class="lab-group"><th colspan="${cols}">Who's in</th></tr>
      ${people || `<tr><td colspan="${cols}" class="empty">No people yet – add them on Setup → People.</td></tr>`}
      ${others.length ? `<tr class="lab-sum"><th>Overtime / contractors</th>${d.days.map(day =>
        `<td class="lab-names">${others.filter(a => a.date === day).map(a =>
          `<span class="lab-plus" title="${escapeHtml(`${a.additionType} – ${a.trade}`)}">${escapeHtml(a.name || a.additionType)} ${fmt.hours(a.hours)} h</span>`).join("")}</td>`).join("")}</tr>` : ""}
      ${t.some(x => (x.cover || []).length > 1) ? `<tr class="lab-sum"><th>Heads per shift <small>M mech · E elec · Mu multi</small></th>${t.map(x =>
        `<td><small class="cover-cell">${coverLines(x.cover).map(escapeHtml).join("<br>")}</small></td>`).join("")}</tr>` : ""}`;
  }

  function table(d, compact) {
    return `
      <table class="lab-grid ${d.isManager ? "editable" : ""} ${compact ? "compact" : ""}">
        <thead><tr><th></th>${d.days.map(day => {
          const dt = new Date(`${day}T00:00:00`);
          const weekend = dt.getDay() === 0 || dt.getDay() === 6;
          return `<th class="${day === d.today ? "today" : ""} ${weekend ? "weekend" : ""}">
            ${dt.toLocaleDateString("en-GB", { weekday: "short" })}<br>${dt.getDate()}</th>`;
        }).join("")}</tr></thead>
        <tbody>${summaryRows(d, compact)}${peopleRows(d)}</tbody>
      </table>`;
  }

  function legend(d) {
    return `
      <div class="legend">
        <span class="lg bal ok">+ spare</span><span class="lg bal short">− short</span>
        <span><span class="lab-shift shift-D">D</span>days <span class="lab-shift shift-A">A</span>afternoons</span>
        <span class="lg abs-holiday">Holiday</span><span class="lg abs-requested">Requested</span>
        <span class="lg abs-sickness">Sick</span><span class="lg abs-training">Training</span><span class="lg abs-other">Other</span>
        <span class="lg lg-extra">+ Overtime</span>
        <span class="muted small">${d.includeRequestedHolidays ? "Requested holidays are taken off." : "Requested holidays aren't taken off until approved."}</span>
      </div>`;
  }

  function stillOffHtml(d) {
    const stillOff = d.absences.filter(a => a.openEnded);
    if (!stillOff.length) return "";
    return `<div class="still-off">
      ${stillOff.map(a => `
        <div class="still-off-item">
          <span><strong>${escapeHtml(a.person)}</strong> ${d.isManager ? escapeHtml(TYPE_LABEL[a.absenceType] || a.absenceType).toLowerCase() : "unavailable"}
            since ${fmt.day(a.startDate)} – still off, planned back ${fmt.day(addDays(a.lastDayOff, 1))}</span>
          ${d.isManager ? `<button type="button" class="primary-btn small" data-returned="${a.absenceId}">Returned</button>` : ""}
        </div>`).join("")}
    </div>`;
  }

  function managerButtons(d) {
    return d.isManager ? `<div class="tool-group">
      <button type="button" class="secondary-btn" data-add-extra>Add overtime / contractor</button>
      <button type="button" class="primary-btn" data-add-absence>Add absence</button>
    </div>` : "";
  }

  // Buttons and clicks shared by the Labour page and the Plan board panel; done reloads whichever it is
  function wire(el, d, done) {
    const open = fn => (...args) => { after = done; return fn(...args); };
    el.querySelector("[data-add-absence]")?.addEventListener("click", open(() => absenceDialog({})));
    el.querySelector("[data-add-extra]")?.addEventListener("click", open(() => extraDialog()));
    el.querySelectorAll("[data-returned]").forEach(b => b.addEventListener("click",
      open(() => returnedDialog(d.absences.find(a => a.absenceId === Number(b.dataset.returned))))));
    if (d.isManager) wireGrid(el.querySelector(".lab-grid"), d, open);
  }

  function render() {
    const manager = data.isManager;
    const [from, to] = range();
    const label = view === "week"
      ? `${fmt.day(from)} – ${fmt.day(to)}`
      : new Date(`${from}T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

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
          ${managerButtons(data)}
        </div>
        <div id="labourFilters"></div>
        ${stillOffHtml(data)}
        ${legend(data)}
        <div class="table-wrap">${table(data, view === "month")}</div>
        <p class="hint">Needed = hours booked on planned jobs that day. Available = rostered hours less absences, times each person's
          planned-work share (the rest is kept for breakdowns), plus overtime and contractors. Hover a figure for how it's made up.
          ${manager ? "Click a person's day, or drag across days, to add an absence; click a coloured day to change it." : ""}</p>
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
    host().querySelectorAll("[data-del-extra]").forEach(b => b.addEventListener("click", async () => {
      try {
        const res = await api.mntDel(`/labour/additions/${b.dataset.delExtra}`);
        showToast(res.message, "success");
        showImpacts(res.impacts);
        load();
      } catch (error) { showToast(error.message, "error"); }
    }));
    wire(host(), data, load);
  }

  // Under the Plan board: the same table for the board's days, so the week's jobs and the people to
  // do them are on one page. Changes made here reload the Plan board.
  async function panel(el, from, to, done) {
    try {
      const d = await api.mntGet(`/labour/capacity${mntFilters.query({ from, to }, ["site", "trade"])}`);
      el.innerHTML = `
        <div class="page-tools">
          <h2 class="card-title">Labour – needed vs available</h2>
          ${managerButtons(d)}
        </div>
        ${stillOffHtml(d)}
        ${legend(d)}
        <div class="table-wrap">${table(d, false)}</div>
        <p class="hint">Needed = hours booked on the jobs above. Available = rostered hours less absences, times the planned-work share,
          plus overtime and contractors – hover a figure for how it's made up.
          ${d.isManager ? "Click a person's day to add or change an absence. The Labour page has the month view." : ""}</p>`;
      wire(el, d, done);
    } catch (error) {
      el.innerHTML = `<p class="error-text">Could not load labour: ${escapeHtml(error.message)}</p>`;
    }
  }

  // Click a cell, or press and drag along one person's row, to pick days. open() remembers which
  // view to reload once the dialog saves.
  function wireGrid(grid, d, open) {
    const paint = () => grid.querySelectorAll(".lab-cell").forEach(td => {
      const on = drag && Number(td.dataset.person) === drag.personId &&
        td.dataset.date >= (drag.from < drag.to ? drag.from : drag.to) && td.dataset.date <= (drag.from < drag.to ? drag.to : drag.from);
      td.classList.toggle("selecting", !!on);
    });
    const edit = open(a => absenceDialog(a));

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
      const x = drag;
      drag = null;
      paint();
      const [a, b] = x.from < x.to ? [x.from, x.to] : [x.to, x.from];
      if (a === b && x.absenceId) {
        const abs = d.absences.find(y => y.absenceId === Number(x.absenceId));
        if (abs) return edit(abs);
      }
      edit({ personId: x.personId, startDate: a, endDate: b });
    };
    grid.addEventListener("mouseup", finish);
    grid.addEventListener("mouseleave", () => { if (drag) finish(); });
    // Keyboard / touch: Enter or tap on a cell
    grid.querySelectorAll(".lab-cell").forEach(td => td.setAttribute("tabindex", "0"));
    grid.addEventListener("keydown", e => {
      const td = e.target.closest(".lab-cell");
      if (!td || e.key !== "Enter") return;
      const abs = td.dataset.absence && d.absences.find(x => x.absenceId === Number(td.dataset.absence));
      edit(abs || { personId: Number(td.dataset.person), startDate: td.dataset.date, endDate: td.dataset.date });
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
        ...(editing && a.openEnded ? [{ label: "Returned…", onClick: () => { setTimeout(() => returnedDialog(a)); } }] : []),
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
    after();
  }

  async function deleteAbsence(a) {
    const res = await api.mntDel(`/labour/absences/${a.absenceId}`);
    showToast(res.message, "success");
    after();
  }

  function returnedDialog(a) {
    const absenceId = a.absenceId;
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
            after();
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
            after();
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

  return { load, panel };
})();
