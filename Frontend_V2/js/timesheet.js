const timesheetState = {
  users: [],
  projects: [],
  departments: [],
  bankHolidays: [],
  holidays: [],
  extraHours: [],
  timesheet: null,
  selectedUserId: 0,
  weekStart: "",
  includeSaturday: false,
  includeSunday: false,
  workDays: [1, 2, 3, 4, 5],   // JS day numbers the person works, from their working pattern
  patternName: "",
  knownIds: null,   // the entries the server had when the week was read (null: it didn't say)
  tableBound: false
};

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function tsDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function tsAsArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  if (Array.isArray(value.ledger)) return value.ledger;
  if (Array.isArray(value.entries)) return value.entries;
  if (Array.isArray(value.extraHoursLedger)) return value.extraHoursLedger;
  if (Array.isArray(value.extraHours)) return value.extraHours;
  if (Array.isArray(value.items)) return value.items;
  if (Array.isArray(value.data)) return value.data;
  if (Array.isArray(value.rows)) return value.rows;
  if (Array.isArray(value.result)) return value.result;
  return [];
}

function tsAddDays(dateText, days) {
  const d = new Date(`${dateText}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function tsMonday(date = new Date()) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = (day + 6) % 7;
  d.setDate(d.getDate() - diff);
  return pdYmd(d);
}

function tsToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function tsUkDate(value) {
  const d = tsDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function tsNum(value, digits = 2) {
  const n = Number(value || 0);
  return n.toFixed(digits);
}

function tsPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function tsCurrentUserId() {
  let storedUser = {};
  try {
    storedUser = JSON.parse(localStorage.getItem("pd_user") || localStorage.getItem("currentUser") || "null") || {};
  } catch {
    storedUser = {};
  }

  const user =
    (window.getSessionUser ? window.getSessionUser() : null) ||
    (window.apiState ? window.apiState.user : null) ||
    storedUser ||
    {};

  return Number(user.userId || user.UserId || user.id || user.Id || 0);
}

function tsCurrentUserName() {
  let storedUser = {};
  try {
    storedUser = JSON.parse(localStorage.getItem("pd_user") || localStorage.getItem("currentUser") || "null") || {};
  } catch {
    storedUser = {};
  }

  const user =
    (window.getSessionUser ? window.getSessionUser() : null) ||
    (window.apiState ? window.apiState.user : null) ||
    storedUser ||
    {};

  return user.fullName || user.FullName || user.username || user.Username || "Logged-in user";
}

function tsProjectOptions(selectedId) {
  return `<option value="">Select project</option>` + timesheetState.projects.map(p => {
    const id = tsPick(p, "projectId", "ProjectId");
    const code = tsPick(p, "projectCode", "ProjectCode") || "";
    const name = tsPick(p, "projectName", "ProjectName") || "";
    return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${projEsc(name)}</option>`;
  }).join("");
}

// Datalist options for searchable project input.
// The option value is the displayed text; a hidden field stores the real id.
function tsProjectDatalistOptions() {
  return timesheetState.projects.map(p => {
    const id   = tsPick(p, "projectId", "ProjectId");
    return `<option data-id="${id}" value="${projEsc(tsProjectLabel(p))}"></option>`;
  }).join("");
}

// What a project is called in the list: its name, with its code in front when another project has the same name
function tsProjectLabel(p) {
  const name = tsPick(p, "projectName", "ProjectName") || "";
  const same = timesheetState.projects.filter(q => (tsPick(q, "projectName", "ProjectName") || "").toLowerCase() === name.toLowerCase());
  return same.length > 1 ? `${tsPick(p, "projectCode", "ProjectCode") || "#" + tsPick(p, "projectId", "ProjectId")} - ${name}` : name;
}

// The id of the project typed or picked: by its label, name or code. Only an exact match, and only one:
// anything else is left for the person to pick, so hours never go to a project they didn't choose.
function tsResolveProjectId(label) {
  const want = String(label || "").trim().toLowerCase();
  if (!want) return "";
  const lower = v => String(v || "").toLowerCase();
  const found = test => { const m = timesheetState.projects.filter(test); return m.length === 1 ? tsPick(m[0], "projectId", "ProjectId") : ""; };
  const code = p => lower(tsPick(p, "projectCode", "ProjectCode")), name = p => lower(tsPick(p, "projectName", "ProjectName"));
  return found(p => lower(tsProjectLabel(p)) === want) || found(p => `${code(p)} - ${name(p)}` === want) || found(p => code(p) === want || name(p) === want);
}

function tsDepartmentOptions(selectedId) {
  return `<option value="">Select department</option>` + timesheetState.departments.map(d => {
    const id = tsPick(d, "departmentId", "DepartmentId");
    const name = tsPick(d, "departmentName", "DepartmentName");
    return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${projEsc(name)}</option>`;
  }).join("");
}

function tsIsBankHoliday(dateText) {
  return timesheetState.bankHolidays.find(b => tsDateOnly(tsPick(b, "holidayDate", "HolidayDate")) === dateText);
}

function tsHolidayForDate(dateText) {
  return timesheetState.holidays.find(h => {
    const status = String(tsPick(h, "status", "Status") || "").toLowerCase();
    if (status !== "booked") return false;
    const start = tsDateOnly(tsPick(h, "startDate", "StartDate"));
    const end = tsDateOnly(tsPick(h, "endDate", "EndDate"));
    return dateText >= start && dateText <= end;
  });
}

function tsIsWeekend(dateText) {
  const day = new Date(`${dateText}T12:00:00`).getDay();
  return day === 0 || day === 6;
}

// Is this one of the person's working days (per their working pattern)?
function tsIsWorkDay(dateText) {
  return timesheetState.workDays.includes(new Date(`${dateText}T12:00:00`).getDay());
}

function tsVisibleDates() {
  const start = timesheetState.weekStart;
  const dates = [0, 1, 2, 3, 4].map(i => tsAddDays(start, i));
  if (timesheetState.includeSaturday) dates.push(tsAddDays(start, 5));
  if (timesheetState.includeSunday) dates.push(tsAddDays(start, 6));
  return dates;
}

function tsGetRows() {
  return [...document.querySelectorAll("[data-ts-entry-row]")];
}

// Every row on screen, as typed
function tsReadRows() {
  return tsGetRows().map(row => {
    const field = name => row.querySelector(`[data-field='${name}']`)?.value || "";
    const workType = field("workType");
    const projectText = field("projectSearch").trim();
    // Some browsers don't fire change/input on a datalist pick, so the hidden id may not be set yet
    const projectId = field("projectId") || (workType === "Project" ? tsResolveProjectId(projectText) : "");
    return {
      entryDate: row.dataset.date,
      workType,
      projectId: projectId ? Number(projectId) : null,
      departmentId: field("departmentId") ? Number(field("departmentId")) : null,
      hours: Number(field("hours") || 0),
      notes: field("notes"),
      taskId: field("taskId") ? Number(field("taskId")) : null,
      projectText
    };
  });
}

function tsGetEntries() {
  return tsReadRows().filter(e => e.entryDate && e.hours > 0).map(({ projectText, ...entry }) => entry);
}

function tsDayTotal(dateText) {
  return tsGetEntries()
    .filter(e => e.entryDate === dateText)
    .reduce((sum, e) => sum + Number(e.hours || 0), 0);
}

function tsTotals() {
  const entries = tsGetEntries();
  const total = entries.reduce((sum, e) => sum + Number(e.hours || 0), 0);
  const project  = entries.filter(e => e.workType === "Project").reduce((sum, e) => sum + Number(e.hours || 0), 0);
  const support  = entries.filter(e => e.workType === "DepartmentSupport").reduce((sum, e) => sum + Number(e.hours || 0), 0);
  const training = entries.filter(e => e.workType === "Training").reduce((sum, e) => sum + Number(e.hours || 0), 0);
  const other    = entries.filter(e => e.workType === "Other").reduce((sum, e) => sum + Number(e.hours || 0), 0);
  const admin     = entries.filter(e => e.workType === "Admin").reduce((sum, e) => sum + Number(e.hours || 0), 0);
  const reporting = entries.filter(e => e.workType === "Reporting").reduce((sum, e) => sum + Number(e.hours || 0), 0);
  return { total, project, support, training, other, admin, reporting, count: entries.length };
}

function tsUpdateDayTotals() {
  tsVisibleDates().forEach(dateText => {
    const pill = document.querySelector(`[data-day-total="${dateText}"]`);
    if (!pill) return;
    const total = tsDayTotal(dateText);
    pill.textContent = `Day total: ${tsNum(total)}h`;
    pill.classList.toggle("zero", total === 0);
    pill.classList.toggle("extra", total > 7.5 || tsIsBankHoliday(dateText) || tsHolidayForDate(dateText) || tsIsWeekend(dateText));
  });
}

function tsUpdateSummary() {
  const totals = tsTotals();
  const allocated = Number(tsPick(timesheetState.timesheet, "allocatedHours", "AllocatedHours") || 0);
  const balance = totals.total - allocated;

  document.getElementById("tsWorkedValue").textContent = `${tsNum(totals.total)}h`;
  document.getElementById("tsProjectValue").textContent  = `${tsNum(totals.project)}h`;
  document.getElementById("tsSupportValue").textContent  = `${tsNum(totals.support)}h`;
  document.getElementById("tsTrainingValue").textContent = `${tsNum(totals.training||0)}h`;
  const otherEl = document.getElementById("tsOtherValue");
  if (otherEl) otherEl.textContent = `${tsNum(totals.other||0)}h`;
  const adminEl = document.getElementById("tsAdminValue");
  if (adminEl) adminEl.textContent = `${tsNum(totals.admin||0)}h`;
  const reportingEl = document.getElementById("tsReportingValue");
  if (reportingEl) reportingEl.textContent = `${tsNum(totals.reporting||0)}h`;
  document.getElementById("tsBalanceValue").textContent = `${balance >= 0 ? "+" : ""}${tsNum(balance)}h`;
  tsUpdateDayTotals();
}

function tsEntryRow(entry = {}, dateText) {
  const date       = tsDateOnly(tsPick(entry, "entryDate", "EntryDate") || dateText);
  const workType   = tsPick(entry, "workType", "WorkType") || "Project";
  const projectId  = tsPick(entry, "projectId", "ProjectId");
  const departmentId = tsPick(entry, "departmentId", "DepartmentId");
  const hours      = tsPick(entry, "hours", "Hours") || "";
  const notes      = tsPick(entry, "notes", "Notes") || "";
  const taskId     = tsPick(entry, "taskId", "TaskId") || "";
  const isProject   = workType === "Project";
  const isTraining  = workType === "Training";
  const isOther     = workType === "Other";
  const isAdmin     = workType === "Admin";
  const isReporting = workType === "Reporting";
  const noProjDept  = isProject || isTraining || isOther || isAdmin || isReporting;
  const isSupport   = !noProjDept;

  // Unique id for the datalist so each row's project search works independently
  const rowUid = "proj_" + Math.random().toString(36).slice(2, 9);

  // Resolve the selected project's display text for the search input
  let projectLabel = "";
  if (projectId) {
    const p = timesheetState.projects.find(pp =>
      String(tsPick(pp, "projectId", "ProjectId")) === String(projectId));
    if (p) {
      projectLabel = tsProjectLabel(p);
    }
  } else {
    projectLabel = entry.projectText || "";   // typed but not matched yet
  }

  return `
    <tr data-ts-entry-row data-date="${date}">
      <td>
        <select data-field="workType">
          <option value="Project"          ${isProject  ? "selected" : ""}>Project work</option>
          <option value="DepartmentSupport"${isSupport  ? "selected" : ""}>Department support</option>
          <option value="Training"         ${isTraining ? "selected" : ""}>Training</option>
          <option value="Admin"            ${isAdmin    ? "selected" : ""}>Admin</option>
          <option value="Reporting"        ${isReporting? "selected" : ""}>Reporting</option>
          <option value="Other"            ${isOther    ? "selected" : ""}>Other</option>
        </select>
      </td>
      <td>
        <input data-field="projectSearch" list="${rowUid}" placeholder="Type to search project…"
          value="${projEsc(projectLabel)}"
          ${isProject ? "" : "disabled"}
          autocomplete="off"
          style="min-width:160px;" />
        <input type="hidden" data-field="projectId" value="${projectId || ""}" />
        <datalist id="${rowUid}">${tsProjectDatalistOptions()}</datalist>
      </td>
      <td>
        <select data-field="departmentId" ${noProjDept ? "disabled" : ""}>${tsDepartmentOptions(departmentId)}</select>
      </td>
      <td><input data-field="hours" type="number" min="0" max="15" step="0.25" value="${hours}" /></td>
      <td><input data-field="notes" value="${projEsc(notes)}" /><input type="hidden" data-field="taskId" value="${taskId}" /></td>
      <td><button type="button" class="table-action-btn danger" data-action="remove-entry">Delete</button></td>
    </tr>
  `;
}

function tsDayBlock(dateText, entries) {
  const date = new Date(`${dateText}T12:00:00`);
  const day = dayNames[date.getDay()];
  const bank = tsIsBankHoliday(dateText);
  const holiday = tsHolidayForDate(dateText);
  const workDay = tsIsWorkDay(dateText);
  const weekend = tsIsWeekend(dateText) && !workDay;
  // A weekday outside the person's pattern (e.g. Friday on a Mon–Thu week).
  // Still editable — any hours logged here count as extra hours.
  const nonWorking = !workDay && !tsIsWeekend(dateText);
  const locked = Boolean(bank || holiday);

  const badges = [
    bank ? `<span class="day-badge bank">${projEsc(tsPick(bank, "holidayName", "HolidayName") || "Bank Holiday")}</span>` : "",
    holiday ? `<span class="day-badge holiday">${tsPick(holiday, "usesExtraHoursWorked", "UsesExtraHoursWorked") ? "Extra Hours Leave" : "Annual Leave"}</span>` : "",
    weekend ? `<span class="day-badge weekend">Weekend</span>` : "",
    nonWorking ? `<span class="day-badge nonwork" title="Not a working day on ${projEsc(timesheetState.patternName || "your pattern")} — hours here count as extra">Non-working day</span>` : ""
  ].join("");

  return `
    <tbody class="${locked ? "locked-day" : ""} ${nonWorking ? "non-working-day" : ""} ${dateText === tsToday() ? "is-today" : ""}" data-day-block="${dateText}">
      <tr class="day-header-row">
        <td colspan="6">
          <div class="day-header-strip">
            <div class="day-label">
              <strong>${day}</strong>
              <span>${tsUkDate(dateText)}</span>
              ${badges}
            </div>
            <span class="day-total-pill zero" data-day-total="${dateText}">Day total: 0.00h</span>
          </div>
        </td>
      </tr>
      ${entries.length ? entries.map(e => tsEntryRow(e, dateText)).join("") : ""}
      <tr class="day-add-row">
        <td colspan="6">
          <button type="button" class="table-action-btn" data-action="add-entry" data-date="${dateText}">
            ${locked || nonWorking ? "Add extra-hours entry" : "Add entry"}
          </button>
        </td>
      </tr>
    </tbody>
  `;
}

// Put what's on screen (or other entries) into the table again, for a change of days shown
function tsRedraw(rows = tsReadRows()) {
  timesheetState.timesheet = { ...timesheetState.timesheet, entries: rows };
  tsRenderTable();
}

function tsWeekendButtons() {
  document.getElementById("tsToggleSatBtn").textContent = timesheetState.includeSaturday ? "Hide Saturday" : "Add Saturday";
  document.getElementById("tsToggleSunBtn").textContent = timesheetState.includeSunday ? "Hide Sunday" : "Add Sunday";
}

// Show or hide Saturday (5) or Sunday (6). A day with hours stays on screen: saving keeps only what's shown
function tsToggleWeekend(offset) {
  const key = offset === 5 ? "includeSaturday" : "includeSunday";
  const date = tsAddDays(timesheetState.weekStart, offset);
  if (timesheetState[key] && tsDayTotal(date) > 0) {
    showToast(`${offset === 5 ? "Saturday" : "Sunday"} has hours on it. Delete them first if you don't want them.`, "error");
    return;
  }
  timesheetState[key] = !timesheetState[key];
  tsWeekendButtons();
  tsRedraw(tsReadRows().filter(e => timesheetState[key] || e.entryDate !== date));
}

// Weekend days that have hours are always shown
function tsShowWeekendsWithHours() {
  const entries = tsPick(timesheetState.timesheet || {}, "entries", "Entries") || [];
  const has = offset => entries.some(e => tsDateOnly(tsPick(e, "entryDate", "EntryDate")) === tsAddDays(timesheetState.weekStart, offset));
  if (has(5)) timesheetState.includeSaturday = true;
  if (has(6)) timesheetState.includeSunday = true;
  tsWeekendButtons();
}

function tsEntryIds(timesheet) {
  const ids = (tsPick(timesheet || {}, "entries", "Entries") || []).map(e => Number(tsPick(e, "timesheetEntryId", "TimesheetEntryId")));
  return ids.every(id => id > 0) ? ids : null;
}

function tsRenderTable() {
  const entries = tsPick(timesheetState.timesheet || {}, "entries", "Entries") || [];
  // Each day is its own <tbody>, straight under the table (inside another one the browser drops it, and its classes)
  const table = document.getElementById("timesheetTable");
  table.querySelectorAll("tbody").forEach(b => b.remove());
  table.insertAdjacentHTML("beforeend", tsVisibleDates().map(dateText => {
    const dayEntries = entries.filter(e => tsDateOnly(tsPick(e, "entryDate", "EntryDate")) === dateText);
    return tsDayBlock(dateText, dayEntries);
  }).join(""));
  tsUpdateSummary();
}

function tsBindTableEventsOnce() {
  if (timesheetState.tableBound) return;
  const tableBody = document.getElementById("timesheetTable");
  if (!tableBody) return;

  timesheetState.tableBound = true;

  tableBody.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]");
    if (!action) return;

    if (action.dataset.action === "remove-entry") {
      action.closest("[data-ts-entry-row]").remove();
      tsUpdateSummary();
      return;
    }

    if (action.dataset.action === "add-entry") {
      const date = action.dataset.date;
      action.closest("tr").insertAdjacentHTML("beforebegin", tsEntryRow({}, date));
      tsUpdateSummary();
    }
  });

  tableBody.addEventListener("change", (event) => {
    const field = event.target.closest("[data-field]");
    if (!field) return;

    if (field.dataset.field === "workType") {
      const row           = field.closest("[data-ts-entry-row]");
      const projectSearch = row.querySelector("[data-field='projectSearch']");
      const projectId     = row.querySelector("[data-field='projectId']");
      const department    = row.querySelector("[data-field='departmentId']");
      const isProject     = field.value === "Project";
      const isSupport     = field.value === "DepartmentSupport";

      // Project: enable project search, disable department
      // Support: disable project, enable department
      // Training / Other: disable both
      if (projectSearch) projectSearch.disabled = !isProject;
      department.disabled = !isSupport;
      if (!isProject && projectSearch) { projectSearch.value = ""; projectId.value = ""; }
      if (!isSupport) department.value = "";
    }

    // Resolve typed project text → hidden id
    if (field.dataset.field === "projectSearch") {
      const row       = field.closest("[data-ts-entry-row]");
      const projectId = row.querySelector("[data-field='projectId']");
      projectId.value = tsResolveProjectId(field.value.trim());
    }

    tsUpdateSummary();
  });

  // Also resolve on input (datalist selection fires input not change in some browsers)
  tableBody.addEventListener("input", (event) => {
    const field = event.target.closest("[data-field='projectSearch']");
    if (!field) return;
    const row       = field.closest("[data-ts-entry-row]");
    const projectId = row.querySelector("[data-field='projectId']");
    projectId.value = tsResolveProjectId(field.value.trim());
  });

  tableBody.addEventListener("input", (event) => {
    if (event.target.closest("[data-field]")) tsUpdateSummary();
  });
}

async function tsLoadReferenceData() {
  const [users, projects, departments] = await Promise.all([api.users(), api.projects(), api.departments()]);
  timesheetState.users = users || [];
  timesheetState.projects = (projects || []).filter(p => tsPick(p, "isActive", "IsActive") !== false);
  timesheetState.departments = (departments || []).filter(d => tsPick(d, "isActive", "IsActive") !== false);
}

async function tsLoadWeek() {
  const userId = tsCurrentUserId();
  const weekStart = document.getElementById("tsWeekStart").value;

  if (!userId || !weekStart) {
    showToast("Cannot load timesheet: no logged-in user or week selected.", "error");
    return;
  }

  timesheetState.selectedUserId = userId;
  timesheetState.weekStart = weekStart;
  const weekEnd = tsAddDays(weekStart, 6);

  const [timesheet, bankHolidays, holidays, extraHours, pattern] = await Promise.all([
    api.timesheet(userId, weekStart),
    api.bankHolidays(weekStart, weekEnd),
    api.myHolidays(userId),
    api.extraHours(userId),
    api.workingPatternForUser(userId).catch(() => null)
  ]);

  if (pattern) {
    const workDays = tsPick(pattern, "workDays", "WorkDays");
    if (Array.isArray(workDays) && workDays.length) timesheetState.workDays = workDays.map(Number);
    timesheetState.patternName = tsPick(pattern, "patternName", "PatternName") || "";
  }

  const extraHoursRows = tsAsArray(extraHours);
  timesheetState.timesheet = timesheet;
  timesheetState.knownIds = tsEntryIds(timesheet);
  timesheetState.bankHolidays = bankHolidays || [];
  timesheetState.holidays = tsAsArray(holidays);
  timesheetState.extraHours = extraHoursRows;

  tsRenderStatusCards(timesheet, extraHoursRows);
  tsShowWeekendsWithHours();
  tsRenderTable();
  tsRenderExtraHours(extraHoursRows);
}

function tsRenderStatusCards(timesheet, extraHours) {
  extraHours = tsAsArray(extraHours);
  const allocated = Number(tsPick(timesheet, "allocatedHours", "AllocatedHours") || 0);
  const submitted = Boolean(tsPick(timesheet, "submitted", "Submitted"));
  const balance = extraHours.reduce((sum, e) => {
    return sum + Number(tsPick(e, "hours", "Hours") || 0);
  }, 0);

  document.getElementById("tsAllocatedValue").textContent = `${tsNum(allocated)}h`;

  const statusCard = document.getElementById("tsStatusCard");
  statusCard.classList.toggle("submitted", submitted);
  statusCard.classList.toggle("open", !submitted);
  document.getElementById("tsStatusValue").textContent = submitted ? "Submitted" : "Open";
  document.getElementById("tsStatusDetail").textContent = submitted
    ? `Submitted ${tsUkDate(tsPick(timesheet, "submittedAt", "SubmittedAt"))}`
    : "Editable";

  document.getElementById("tsExtraBalanceValue").textContent = `${tsNum(balance)}h`;
  document.getElementById("tsSaveBtn").disabled = submitted;
  document.getElementById("tsSubmitBtn").disabled = submitted;
  document.getElementById("tsReopenBtn").disabled = !submitted;
}

function tsFilterExtraLedger() {
  const q = String(document.getElementById("tsExtraSearch")?.value || "").toLowerCase();
  document.querySelectorAll("#tsExtraLedgerRows tr").forEach(row => {
    row.style.display = !q || String(row.innerText || "").toLowerCase().includes(q) ? "" : "none";
  });
}

function tsRenderExtraHours(extraHours) {
  extraHours = tsAsArray(extraHours);
  const host = document.getElementById("tsExtraHoursLedger");

  host.innerHTML = `
    <details class="extra-ledger-details">
      <summary>Extra Hours Ledger (${extraHours.length} rows)</summary>
      <div class="extra-ledger-inner">
        <input id="tsExtraSearch" class="extra-ledger-search" type="search" placeholder="Search extra-hours ledger..." />
        ${extraHours.length ? `
          <div style="overflow-x:auto;">
            <table class="ledger-table">
              <thead><tr><th>Date</th><th>Type</th><th>Hours</th><th>Reason</th></tr></thead>
              <tbody id="tsExtraLedgerRows">
                ${extraHours.map(row => `
                  <tr>
                    <td>${tsUkDate(tsPick(row, "entryDate", "EntryDate"))}</td>
                    <td>${projEsc(tsPick(row, "entryType", "EntryType"))}</td>
                    <td>${tsNum(tsPick(row, "hours", "Hours"))}</td>
                    <td>${projEsc(tsPick(row, "reason", "Reason") || "")}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>` : `<div class="empty-state">No extra-hours ledger entries for this user.</div>`}
      </div>
    </details>
  `;

  const search = document.getElementById("tsExtraSearch");
  if (search) search.addEventListener("input", tsFilterExtraLedger);
}

// Hours were added to this week elsewhere (My Work, Claude) while it was open here: bring them in beside what's
// typed, and say so. False when it was changed some other way, so the two can't be put together.
async function tsBringInNewEntries(userId, weekStart) {
  const now = await api.timesheet(userId, weekStart);
  const ids = tsEntryIds(now), known = timesheetState.knownIds;
  if (!ids || !known || !known.every(id => ids.includes(id))) return false;
  const added = (tsPick(now, "entries", "Entries") || []).filter(e => !known.includes(Number(tsPick(e, "timesheetEntryId", "TimesheetEntryId"))));
  const rows = [...tsReadRows(), ...added];
  timesheetState.timesheet = now;
  timesheetState.knownIds = ids;
  timesheetState.timesheet.entries = rows;
  tsShowWeekendsWithHours();
  tsRenderTable();
  return true;
}

// True once it's saved
async function tsSaveWeek() {
  const userId = timesheetState.selectedUserId || tsCurrentUserId();
  const weekStart = timesheetState.weekStart || document.getElementById("tsWeekStart").value;
  const entries = tsGetEntries();

  // Catch project-work rows where the project didn't resolve to an id
  const unresolved = entries.filter(e => e.workType === "Project" && !e.projectId);
  if (unresolved.length) {
    showToast("One or more project rows don't match a project. Pick a project from the list.", "error");
    return false;
  }

  let result;
  try {
    result = await api.replaceTimesheetWeek({
      userId,
      weekStartDate: weekStart,
      allocatedHours: Number(tsPick(timesheetState.timesheet, "allocatedHours", "AllocatedHours") || 0),
      entries,
      knownEntryIds: timesheetState.knownIds
    });
  } catch (err) {
    if (err.status !== 409 || !await tsBringInNewEntries(userId, weekStart)) throw err;
    showToast("Not saved yet: hours were added to this week somewhere else. They're now shown with yours. Check them, then save again.", "error");
    return false;
  }

  showToast(result.message || "Timesheet saved.", "success");
  await tsLoadWeek();
  return true;
}

async function tsSubmitWeek() {
  const userId = timesheetState.selectedUserId;
  const weekStart = timesheetState.weekStart;
  if (!await tsSaveWeek()) return;   // never submit a week that didn't save
  const result = await api.submitTimesheet({ userId, weekStartDate: weekStart });
  showToast(result.message || "Timesheet submitted.", "success");
  await tsLoadWeek();
}

async function tsReopenWeek() {
  const result = await api.reopenTimesheet({
    userId: timesheetState.selectedUserId,
    weekStartDate: timesheetState.weekStart
  });
  showToast(result.message || "Timesheet reopened.", "success");
  await tsLoadWeek();
}

function tsSetWeek(offsetWeeks) {
  const d = new Date();
  d.setDate(d.getDate() + offsetWeeks * 7);
  document.getElementById("tsWeekStart").value = tsMonday(d);
}

function tsRenderShell() {
  const host = document.getElementById("timesheetContent");
  host.classList.remove("placeholder-panel");

  timesheetState.selectedUserId = tsCurrentUserId();
  timesheetState.weekStart = tsMonday();
  timesheetState.tableBound = false;

  host.innerHTML = `
    <div class="timesheet-shell">
      <div id="tsNotifications" class="ts-notifs" style="display:none;"></div>
      <section class="timesheet-control-card">
        <div class="timesheet-control-grid login-only">
          <label>User<div class="login-user-chip">${projEsc(tsCurrentUserName())}</div></label>
          <label>Week start<input id="tsWeekStart" type="date" value="${timesheetState.weekStart}" /></label>
          <div class="week-toggle-row">
            <button type="button" class="secondary-btn" id="tsThisWeekBtn">This week</button>
            <button type="button" class="secondary-btn" id="tsLastWeekBtn">Last week</button>
          </div>
          <div class="week-toggle-row">
            <button type="button" class="secondary-btn" id="tsToggleSatBtn">Add Saturday</button>
            <button type="button" class="secondary-btn" id="tsToggleSunBtn">Add Sunday</button>
          </div>
          <button type="button" class="primary-btn" id="tsLoadBtn">Load week</button>
        </div>
      </section>

      <section class="timesheet-summary-grid" aria-label="This week">
        <article class="timesheet-summary-card"><span>Allocated</span><strong id="tsAllocatedValue">0.00h</strong><small>After bank holidays and booked leave</small></article>
        <article class="timesheet-summary-card"><span>Worked</span><strong id="tsWorkedValue">0.00h</strong><small>All entries below</small></article>
        <article class="timesheet-summary-card"><span>Worked vs allocated</span><strong id="tsBalanceValue">0.00h</strong><small>A guide: extra hours are worked out per day</small></article>
        <article class="timesheet-summary-card"><span>Extra hours balance</span><strong id="tsExtraBalanceValue">0.00h</strong><small>Updates when you submit</small></article>
        <article class="timesheet-summary-card open" id="tsStatusCard"><span>Status</span><strong id="tsStatusValue">Open</strong><small id="tsStatusDetail">Editable</small></article>
      </section>
      <p class="ts-split"><b>Hours by type</b>
        <span>Project<strong id="tsProjectValue">0.00h</strong></span>
        <span>Support<strong id="tsSupportValue">0.00h</strong></span>
        <span>Training<strong id="tsTrainingValue">0.00h</strong></span>
        <span>Admin<strong id="tsAdminValue">0.00h</strong></span>
        <span>Reporting<strong id="tsReportingValue">0.00h</strong></span>
        <span>Other<strong id="tsOtherValue">0.00h</strong></span></p>

      <section class="timesheet-entry-card">
        <div class="timesheet-entry-header">
          <div>
            <h3>Daily entries</h3>
            <p>Totals update as you type. Nothing is kept until you save.</p>
          </div>
        </div>
        <div class="timesheet-table-wrap">
          <table class="timesheet-table" id="timesheetTable">
            <thead><tr><th>Work type</th><th>Project</th><th>Department</th><th>Hours</th><th>Notes</th><th>Action</th></tr></thead>
          </table>
        </div>
        <div class="timesheet-actions">
          <button type="button" class="secondary-btn" id="tsReopenBtn" disabled>Reopen</button>
          <button type="button" class="primary-btn" id="tsSaveBtn">Save</button>
          <button type="button" class="primary-btn" id="tsSubmitBtn">Submit</button>
        </div>
      </section>

      <section class="extra-hours-panel">
        <h3>Extra Hours</h3>
        <div id="tsExtraHoursLedger"></div>
      </section>
    </div>
  `;

  tsBindTableEventsOnce();

  document.getElementById("tsLoadBtn").addEventListener("click", () => tsLoadWeek().catch(err => showToast(err.message, "error")));
  document.getElementById("tsThisWeekBtn").addEventListener("click", () => { tsSetWeek(0); tsLoadWeek().catch(err => showToast(err.message, "error")); });
  document.getElementById("tsLastWeekBtn").addEventListener("click", () => { tsSetWeek(-1); tsLoadWeek().catch(err => showToast(err.message, "error")); });
  document.getElementById("tsToggleSatBtn").addEventListener("click", () => tsToggleWeekend(5));
  document.getElementById("tsToggleSunBtn").addEventListener("click", () => tsToggleWeekend(6));
  document.getElementById("tsWeekStart").addEventListener("change", (event) => {
    // Snap any picked day back to that week's Monday, so mid-week selections
    // load the correct week (and its already-saved entries) rather than a
    // window starting on the chosen day.
    const picked = event.target.value;
    if (picked) {
      const monday = tsMonday(picked);
      if (monday !== picked) event.target.value = monday;
    }
    tsLoadWeek().catch(err => showToast(err.message, "error"));
  });
  document.getElementById("tsSaveBtn").addEventListener("click", () => tsSaveWeek().catch(err => showToast(err.message, "error")));
  document.getElementById("tsSubmitBtn").addEventListener("click", () => tsSubmitWeek().catch(err => showToast(err.message, "error")));
  document.getElementById("tsReopenBtn").addEventListener("click", () => tsReopenWeek().catch(err => showToast(err.message, "error")));
}

const timesheetModule = {
  async load() {
    if (!timesheetState.users.length) {
      await tsLoadReferenceData();
      tsRenderShell();
    }
    await tsLoadWeek();
    await tsLoadNotifications();
  }
};

// Load and display timesheet submittal warnings
async function tsLoadNotifications() {
  try {
    const userId = timesheetState.selectedUserId || getCurrentUserId();
    if (!userId) return;
    const result = await apiRequest(`/api/notifications/timesheet/${userId}`).catch(() => null);
    const notifications = result?.notifications || [];
    const host = document.getElementById("tsNotifications");
    if (!host) return;
    if (!notifications.length) { host.innerHTML = ""; host.style.display = "none"; return; }

    host.style.display = "";
    host.innerHTML = notifications.map(n => {
      const isError = n.level === "error";
      return `<div class="notif-item ${isError ? "notif-error" : "notif-warning"}"><span class="notif-icon">${isError ? "⚠" : "🔔"}</span><span class="notif-text">${projEsc(n.message)}</span></div>`;
    }).join("");
  } catch {}
}