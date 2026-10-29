// ============================================================
// MY DAY — personal task list (My Tasks feature). Quick-add at the top, then Overdue,
// Today, This week, Later / No date (collapsed) and Blocked. Marking a task done offers
// to log its hours to the timesheet.
// Phase 5: managers can give tasks to people, who accept or push back (badge on the nav),
// and see them under "Assigned by me"; with EmailCapture, an Outlook email dropped anywhere
// on the page opens a card to turn it into a task.
// ============================================================

const mdState = {
  data: null,          // /api/tasks/my
  lookups: null,       // /api/tasks/lookups (people only for managers)
  openId: null,        // task whose popup is open
  tab: "details",      // the popup's tab
  detail: null,        // /api/tasks/{id}
  view: "mine",        // mine | assigned
  assigned: null,      // /api/tasks/assigned-by-me
  assignedFilter: { personId: "", status: "" }
};

function mdIsManager() {
  return Array.isArray(mdState.lookups?.people);
}

function mdPeopleOptions(selected) {
  const me = getCurrentUserId();
  const people = (mdState.lookups?.people || []).filter(p => p.userId !== me);
  return `<option value="${me}">Me</option>` + people.map(p =>
    `<option value="${p.userId}" ${String(p.userId) === String(selected ?? "") ? "selected" : ""} ${p.myTasks ? "" : "disabled"}>${mdEsc(p.name)}${p.myTasks ? "" : " (no My Tasks)"}</option>`).join("");
}

// The count of tasks given to me that I haven't answered, on the My Day nav button
function mdSetBadge(n) {
  const btn = document.querySelector('.nav-btn[data-page="myDay"]');
  if (!btn) return;
  let badge = btn.querySelector(".nav-badge");
  if (!n) { badge?.remove(); return; }
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "nav-badge";
    btn.appendChild(badge);
  }
  badge.textContent = n;
  badge.title = `${n} task${n === 1 ? "" : "s"} given to you to accept or push back`;
}

document.addEventListener("pd:login", async () => {
  await featuresReady();
  if (!hasFeature("MyTasks")) { mdSetBadge(0); return; }
  try { mdSetBadge((await apiRequest("/api/tasks/badge")).toRespond); } catch { /* the badge is a nicety */ }
});
document.addEventListener("pd:logout", () => mdSetBadge(0));

const MD_STATUSES = [
  { key: "ToDo",       label: "To do" },
  { key: "InProgress", label: "In progress" },
  { key: "Blocked",    label: "Blocked" },
  { key: "Done",       label: "Done" }
];

const MD_SECTIONS = [
  { key: "overdue", label: "Overdue",   tone: "red" },
  { key: "today",   label: "Today",     tone: "blue" },
  { key: "week",    label: "This week", tone: "slate" },
  { key: "later",   label: "Later",     tone: "slate" },
  { key: "noDate",  label: "No date",   tone: "slate" },
  { key: "blocked", label: "Blocked",   tone: "amber" }
];

function mdEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function mdYmd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function mdDate(ymd) {
  const [y, m, d] = String(ymd).split("T")[0].split("-").map(Number);
  return new Date(y, m - 1, d);
}
function mdUk(ymd) {
  return ymd ? mdDate(ymd).toLocaleDateString("en-GB") : "";
}
function mdHours(v) {
  const n = Number(v || 0);
  return `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}h`;
}
// API timestamps are UTC without a zone marker — read them as UTC
function mdUtc(v) {
  const s = String(v || "");
  return new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + "Z");
}
function mdWhen(v) {
  return mdUtc(v).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function mdDueText(task) {
  if (!task.dueDate) return "";
  const today = mdState.data?.today || mdYmd(new Date());
  const diff = Math.round((mdDate(task.dueDate) - mdDate(today)) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return mdDate(task.dueDate).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit" });
}

function mdFindTask(id) {
  const d = mdState.data;
  if (!d) return null;
  for (const list of Object.values(d.sections || {})) {
    const t = list.find(x => x.id === id);
    if (t) return t;
  }
  return (d.done || []).find(x => x.id === id) || null;
}

function mdProjectOptions(selected) {
  const projects = mdState.lookups?.projects || [];
  return `<option value="">No project</option>` + projects.map(p =>
    `<option value="${p.projectId}" ${String(p.projectId) === String(selected ?? "") ? "selected" : ""}>${mdEsc(p.name)}</option>`).join("");
}

// One "For" list: open projects, then departments (whose hours go to Department support).
// Values are "p:12" / "d:3"; mdForValue reads them back.
function mdForOptions(projectId, departmentId) {
  const projects = mdState.lookups?.projects || [];
  const depts = mdState.lookups?.departments || [];
  const sel = v => v ? "selected" : "";
  return `<option value="">No project or department</option>
    ${projects.length ? `<optgroup label="Projects">${projects.map(p =>
      `<option value="p:${p.projectId}" ${sel(String(p.projectId) === String(projectId ?? ""))}>${mdEsc(p.name)}</option>`).join("")}</optgroup>` : ""}
    ${depts.length ? `<optgroup label="Departments (department support)">${depts.map(d =>
      `<option value="d:${d.departmentId}" ${sel(String(d.departmentId) === String(departmentId ?? ""))}>${mdEsc(d.name)}</option>`).join("")}</optgroup>` : ""}`;
}

function mdForValue(v) {
  const [kind, id] = String(v || "").split(":");
  return { projectId: kind === "p" ? Number(id) : null, departmentId: kind === "d" ? Number(id) : null };
}

// The phase list follows the "For" pick: only a project has phases
function mdSyncPhase(form) {
  const phase = form?.phaseId;
  if (!phase || !form.elements.for) return;
  const { projectId } = mdForValue(form.elements.for.value);
  phase.innerHTML = mdPhaseOptions(projectId, null);
  phase.disabled = !projectId;
}

function mdPhaseOptions(projectId, selected) {
  const phases = (mdState.lookups?.phases || []).filter(p => String(p.projectId) === String(projectId ?? ""));
  return `<option value="">No phase</option>` + phases.map(p =>
    `<option value="${p.phaseId}" ${String(p.phaseId) === String(selected ?? "") ? "selected" : ""}>${mdEsc(p.name)}</option>`).join("");
}

// ── Rendering ────────────────────────────────────────────────────────────────

function mdRow(t) {
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const project = t.projectName
    ? `<span class="md-chip md-chip-project">${mdEsc(t.projectName)}${t.phaseName ? ` · ${mdEsc(t.phaseName)}` : ""}</span>`
    : t.departmentName
      ? `<span class="md-chip md-chip-dept" title="Hours go to Department support">Dept: ${mdEsc(t.departmentName)}</span>`
    : t.projectHint && t.canEdit
      ? `<label class="md-chip md-chip-pick" title="#${mdEsc(t.projectHint)} didn't match exactly one project">
           Pick a project for #${mdEsc(t.projectHint)}
           <select data-md-pick="${t.id}">${mdProjectOptions(null)}</select>
         </label>`
      : "";
  const due = t.dueDate
    ? `<span class="md-chip ${t.overdue ? "md-chip-overdue" : ""}" title="${mdUk(t.dueDate)}">${t.overdue ? "Overdue · " : ""}${mdDueText(t)}</span>` : "";
  const hours = t.estHours != null || t.loggedHours > 0
    ? `<span class="md-chip" title="Logged / estimated">${t.loggedHours > 0 ? `${mdHours(t.loggedHours)} / ` : ""}${t.estHours != null ? `${mdHours(t.estHours)} est` : "no estimate"}</span>` : "";
  const source = !t.sourceLabel ? ""
    : t.meetingId && hasFeature("Meetings")
      ? `<a class="md-chip md-chip-source" href="#meetings/${t.meetingId}" title="Open the meeting">${mdEsc(t.sourceLabel)}</a>`
      : `<span class="md-chip md-chip-source">${mdEsc(t.sourceLabel)}</span>`;
  const comments = t.commentCount ? `<span class="md-chip" title="Comments">💬 ${t.commentCount}</span>` : "";
  const mine = t.assigneeId === getCurrentUserId();
  const answer = t.awaitingAnswer && mine
    ? `<div class="md-answer"><span>${mdEsc(t.assignedByName || "Someone")} gave you this.</span>
         <button type="button" class="md-status-btn md-accept" data-md-accept="${t.id}">Accept</button>
         <button type="button" class="md-status-btn" data-md-pushback="${t.id}">Push back…</button></div>`
    : "";
  const pushed = t.accepted === false && isOpen
    ? `<span class="md-chip md-chip-pushed" title="${mine ? "You pushed this back" : "Pushed back"}">Pushed back</span>` : "";

  const buttons = isOpen && t.canEdit
    ? `<div class="md-status-btns" role="group" aria-label="Status">${MD_STATUSES.map(s =>
        `<button type="button" class="md-status-btn ${t.status === s.key ? "active md-s-" + s.key : ""}" data-md-status="${s.key}" data-id="${t.id}">${s.label}</button>`).join("")}</div>`
    : t.status === "Done"
      ? `<div class="md-status-btns"><span class="md-done-when">Done ${t.completedAt ? mdWhen(t.completedAt) : ""}</span>${t.canEdit ? `<button type="button" class="md-status-btn" data-md-status="ToDo" data-id="${t.id}">Reopen</button>` : ""}</div>`
      : "";

  const note = (t.notes || "").trim().split(/\r?\n/).find(l => l.trim());

  return `
    <div class="md-row ${t.overdue ? "md-row-overdue" : ""} ${answer ? "md-row-ask" : ""} md-row-${t.status}" data-md-row="${t.id}">
      <div class="md-row-main">
        <button type="button" class="md-title" data-md-open="${t.id}" aria-haspopup="dialog">${mdEsc(t.title)}</button>
        <div class="md-meta">${project}${due}${hours}${source}${pushed}${comments}</div>
        ${t.status === "Blocked" && t.blockedReason ? `<div class="md-blocked-reason">Blocked: ${mdEsc(t.blockedReason)}</div>`
          : note ? `<div class="md-note-line" title="${mdEsc(t.notes)}">${mdEsc(note)}</div>` : ""}
        ${answer}
      </div>
      ${buttons}
    </div>`;
}

// Every section is open; empty ones are left out apart from Today and This week
function mdSection(s, list) {
  if (!list.length && s.key !== "today" && s.key !== "week") return "";
  const body = list.length ? list.map(mdRow).join("") : `<div class="md-empty">Nothing here.</div>`;
  return `<section class="md-section md-tone-${s.tone}">
    <div class="md-sec-head"><span class="md-sec-title">${s.label}</span><span class="md-count">${list.length}</span></div>${body}</section>`;
}

function mdRender() {
  const host = document.getElementById("myDayLists");
  if (!host || !mdState.data) return;
  mdSetBadge(mdState.data.toRespond || 0);

  const tabs = document.getElementById("myDayTabs");
  tabs.innerHTML = mdIsManager() ? `
    <button type="button" class="md-tab ${mdState.view === "mine" ? "active" : ""}" data-md-view="mine">My tasks</button>
    <button type="button" class="md-tab ${mdState.view === "assigned" ? "active" : ""}" data-md-view="assigned">Assigned by me</button>` : "";
  if (mdState.view === "assigned" && mdIsManager()) {
    document.getElementById("myDaySummary").innerHTML = "";
    host.innerHTML = mdAssignedHtml();
    return;
  }

  const sec = mdState.data.sections || {};
  const done = mdState.data.done || [];
  const total = MD_SECTIONS.reduce((n, s) => n + (sec[s.key]?.length || 0), 0);

  document.getElementById("myDaySummary").innerHTML = `
    ${mdState.data.toRespond ? `<span class="md-sum md-sum-violet"><strong>${mdState.data.toRespond}</strong> to accept or push back</span>` : ""}
    <span class="md-sum ${sec.overdue?.length ? "md-sum-red" : ""}"><strong>${sec.overdue?.length || 0}</strong> overdue</span>
    <span class="md-sum"><strong>${sec.today?.length || 0}</strong> due today</span>
    <span class="md-sum"><strong>${sec.week?.length || 0}</strong> later this week</span>
    <span class="md-sum ${sec.blocked?.length ? "md-sum-amber" : ""}"><strong>${sec.blocked?.length || 0}</strong> blocked</span>
    <span class="md-sum"><strong>${done.length}</strong> done in the last 7 days</span>`;

  host.innerHTML = (total === 0 ? `<div class="card md-empty-all">No open tasks. Add one above — it's due today unless you say otherwise.</div>` : "")
    + MD_SECTIONS.map(s => mdSection(s, sec[s.key] || [])).join("")
    + (done.length ? `<details class="md-section md-tone-green" data-md-sec="done" ${mdState.open_done ? "open" : ""}>
        <summary class="md-sec-head"><span class="md-sec-title">Done (last 7 days)</span><span class="md-count">${done.length}</span></summary>
        ${done.map(mdRow).join("")}</details>` : "");
}

// Assigned by me: open tasks I gave to people, pushed back first
function mdAssignedHtml() {
  const a = mdState.assigned;
  if (!a) return `<div class="card md-muted">Loading…</div>`;
  const f = mdState.assignedFilter;
  const state = t => t.accepted === false ? `<span class="md-chip md-chip-pushed">Pushed back</span>`
    : t.accepted === true ? `<span class="md-chip md-chip-ok">Accepted</span>`
    : `<span class="md-chip">Not answered yet</span>`;
  const rows = a.tasks.map(({ task: t, latestComment }) => `
    <div class="md-row ${t.overdue ? "md-row-overdue" : ""} ${t.accepted === false ? "md-row-pushed" : ""}">
      <div class="md-row-main">
        <button type="button" class="md-title" data-md-open="${t.id}" aria-haspopup="dialog">${mdEsc(t.title)}</button>
        <div class="md-meta">
          <span class="md-chip md-chip-person">${mdEsc(t.assigneeName || "")}</span>
          ${state(t)}
          ${t.projectName ? `<span class="md-chip md-chip-project">${mdEsc(t.projectName)}</span>`
            : t.departmentName ? `<span class="md-chip md-chip-dept">Dept: ${mdEsc(t.departmentName)}</span>` : ""}
          ${t.dueDate ? `<span class="md-chip ${t.overdue ? "md-chip-overdue" : ""}">${t.overdue ? "Overdue · " : ""}${mdDueText(t)}</span>` : ""}
          <span class="md-chip">${mdEsc(MD_STATUSES.find(s => s.key === t.status)?.label || t.status)}</span>
        </div>
        ${latestComment ? `<div class="md-latest">“${mdEsc(latestComment)}”</div>` : ""}
      </div>
    </div>`).join("");
  return `
    <section class="md-section md-tone-violet">
      <div class="md-sec-head">
        <span class="md-sec-title">Assigned by me</span><span class="md-count">${a.tasks.length}</span>
        <span class="md-filters">
          <select data-md-afilter="personId" aria-label="Person"><option value="">Everyone</option>${a.people.map(p =>
            `<option value="${p.userId}" ${String(p.userId) === String(f.personId) ? "selected" : ""}>${mdEsc(p.name)}</option>`).join("")}</select>
          <select data-md-afilter="status" aria-label="Status"><option value="">Any status</option>${MD_STATUSES.filter(s => s.key !== "Done").map(s =>
            `<option value="${s.key}" ${s.key === f.status ? "selected" : ""}>${s.label}</option>`).join("")}</select>
        </span>
      </div>
      ${rows || `<div class="md-empty">${f.personId || f.status ? "Nothing matches those filters." : "You haven't given anyone a task that's still open. Use More options › Assign to."}</div>`}
    </section>`;
}

async function mdLoadAssigned() {
  const f = mdState.assignedFilter;
  const q = new URLSearchParams();
  if (f.personId) q.set("personId", f.personId);
  if (f.status) q.set("status", f.status);
  try {
    mdState.assigned = await apiRequest(`/api/tasks/assigned-by-me${q.toString() ? "?" + q : ""}`);
  } catch (e) {
    showToast(e.message, "error");
  }
  mdRender();
}

function mdSize(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// ── Task popup ───────────────────────────────────────────────────────────────
// Clicking a task opens it over the list: title, status and who gave it at the top, then tabs
// for Details, Comments, Time and (for emailed tasks) Files. Every tab is drawn at once and
// hidden, so switching never loses an unsaved edit.

const MD_TABS = [
  { key: "details",  label: () => "Details" },
  { key: "comments", label: d => `Comments${d.comments.filter(c => !c.isSystem).length ? ` (${d.comments.filter(c => !c.isSystem).length})` : ""}` },
  { key: "time",     label: d => `Time (${mdHours(d.task.loggedHours)})` },
  { key: "files",    label: d => `Files (${d.files?.length || 0})`, show: d => d.task.emailFrom || d.files?.length }
];

function mdTaskHtml() {
  const d = mdState.detail;
  if (!d) return `<div class="md-tm-loading md-muted">Loading…</div>`;
  const t = d.task;
  const ro = t.canEdit ? "" : "disabled";
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const mine = t.assigneeId === getCurrentUserId();
  const remaining = t.estHours != null ? Number(t.estHours) - Number(t.loggedHours || 0) : null;
  const tabs = MD_TABS.filter(x => !x.show || x.show(d));
  if (!tabs.some(x => x.key === mdState.tab)) mdState.tab = "details";
  const panel = (key, html) => `<div class="md-tm-panel" data-md-panel="${key}" role="tabpanel" ${mdState.tab === key ? "" : "hidden"}>${html}</div>`;

  const where = t.projectName ? `<span class="md-chip md-chip-project">${mdEsc(t.projectName)}${t.phaseName ? ` · ${mdEsc(t.phaseName)}` : ""}</span>`
    : t.departmentName ? `<span class="md-chip md-chip-dept">Dept: ${mdEsc(t.departmentName)}</span>` : "";
  const due = t.dueDate ? `<span class="md-chip ${t.overdue ? "md-chip-overdue" : ""}">${t.overdue ? "Overdue · " : "Due "}${mdUk(t.dueDate)}</span>` : `<span class="md-chip">No due date</span>`;
  const source = !t.sourceLabel ? ""
    : t.meetingId && hasFeature("Meetings")
      ? `<a class="md-chip md-chip-source" href="#meetings/${t.meetingId}" data-md-close>${mdEsc(t.sourceLabel)}</a>`
      : `<span class="md-chip md-chip-source">${mdEsc(t.sourceLabel)}</span>`;
  const statusBtns = isOpen && t.canEdit
    ? `<div class="md-status-btns" role="group" aria-label="Status">${MD_STATUSES.map(s =>
        `<button type="button" class="md-status-btn ${t.status === s.key ? "active md-s-" + s.key : ""}" data-md-status="${s.key}" data-id="${t.id}">${s.label}</button>`).join("")}</div>`
    : `<div class="md-status-btns"><span class="md-done-when">${t.status === "Done" ? `Done ${t.completedAt ? mdWhen(t.completedAt) : ""}` : "Cancelled"}</span>
        ${t.canEdit ? `<button type="button" class="md-status-btn" data-md-status="ToDo" data-id="${t.id}">Reopen</button>` : ""}</div>`;

  const assignBox = t.assignedById && t.assignedById !== t.assigneeId ? `<div class="md-assign-box">
      Given to ${mdEsc(t.assigneeName || "")} by ${mdEsc(t.assignedByName || "")}:
      <strong>${t.accepted === true ? "accepted" : t.accepted === false ? "pushed back" : "not answered yet"}</strong>
      ${t.awaitingAnswer && mine ? `<span class="md-actions">
        <button type="button" class="md-status-btn md-accept" data-md-accept="${t.id}">Accept</button>
        <button type="button" class="md-status-btn" data-md-pushback="${t.id}">Push back…</button></span>` : ""}
      ${t.accepted === false && t.assignedById === getCurrentUserId() ? `<div class="md-muted">Change anything and save to send it back to be accepted, or give it to someone else.</div>` : ""}
    </div>` : "";

  const details = `
    <form class="md-edit" data-md-edit="${t.id}" autocomplete="off">
      <label class="md-wide">Title<input name="title" maxlength="200" value="${mdEsc(t.title)}" ${ro} required /></label>
      <label>For<select name="for" ${ro}>${mdForOptions(t.projectId, t.departmentId)}</select></label>
      <label>Phase<select name="phaseId" ${ro || (t.projectId ? "" : "disabled")}>${mdPhaseOptions(t.projectId, t.phaseId)}</select></label>
      <label>Due<input type="date" name="dueDate" value="${t.dueDate || ""}" ${ro} /></label>
      <label>Estimated hours<input type="number" name="estHours" min="0.25" max="999" step="0.25" value="${t.estHours ?? ""}" ${ro} /></label>
      ${mdIsManager() && t.canEdit && !t.meetingId && isOpen
        ? `<label class="md-wide">Assigned to<select name="assigneeId">${mdPeopleOptions(t.assigneeId)}</select></label>`
        : !mine ? `<label class="md-wide">Assigned to<input value="${mdEsc(t.assigneeName || "")}" disabled /></label>` : ""}
      <label class="md-wide">Notes<textarea name="notes" rows="6" ${ro}>${mdEsc(t.notes || "")}</textarea></label>
      ${t.departmentId ? `<div class="md-wide md-muted">Hours logged on this task go on your timesheet as Department support for ${mdEsc(t.departmentName || "")}.</div>` : ""}
      ${t.canEdit ? `<div class="md-wide md-actions">
        <button type="submit" class="primary-btn">Save changes</button>
        ${isOpen ? `<button type="button" class="secondary-btn" data-md-cancel="${t.id}">Cancel task</button>` : ""}
      </div>` : ""}
    </form>
    <div class="md-muted md-created">Added ${mdWhen(t.createdAt)}${t.createdByName ? ` by ${mdEsc(t.createdByName)}` : ""}.</div>`;

  const comments = `
    ${t.canEdit ? `<form class="md-comment-form" data-md-comment="${t.id}">
      <textarea name="text" rows="2" maxlength="2000" placeholder="Add a progress note…"></textarea>
      <button type="submit" class="secondary-btn">Add comment</button>
    </form>` : ""}
    <div class="md-comments">
      ${d.comments.length ? [...d.comments].reverse().map(c => `
        <div class="md-comment ${c.isSystem ? "md-comment-sys" : ""}">
          <span class="md-comment-when">${mdWhen(c.createdAt)} · ${mdEsc(c.userName)}</span>
          <div>${mdEsc(c.text).replace(/\n/g, "<br>")}</div>
        </div>`).join("") : `<div class="md-muted">No comments yet.</div>`}
    </div>`;

  const time = `
    <div class="md-hours-box">
      <div><span>Estimated</span><strong>${t.estHours != null ? mdHours(t.estHours) : "—"}</strong></div>
      <div><span>Logged</span><strong>${mdHours(t.loggedHours)}</strong></div>
      <div><span>Left</span><strong class="${remaining != null && remaining < 0 ? "md-over" : ""}">${remaining != null ? mdHours(remaining) : "—"}</strong></div>
    </div>
    ${d.time.length ? `<table class="md-time"><thead><tr><th>Date</th><th>Hours</th><th>Who</th></tr></thead><tbody>${d.time.map(e =>
      `<tr><td>${mdUk(e.entryDate)}</td><td>${mdHours(e.hours)}</td><td>${mdEsc(e.userName)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="md-muted">No hours logged yet.</div>`}
    ${mine ? `<div class="md-actions"><button type="button" class="primary-btn" data-md-log="${t.id}">Log time…</button></div>` : ""}`;

  const files = `<div class="md-email-box">
      ${t.emailFrom ? `<div>Email from <strong>${mdEsc(t.emailFrom)}</strong>${t.emailDate ? `, ${mdEsc(new Date(t.emailDate).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }))}` : ""}</div>` : ""}
      ${(d.files || []).map(f => `<button type="button" class="md-file" data-md-file="${mdEsc(f.name)}" data-id="${t.id}">
        ${f.original ? "✉" : "📎"} ${mdEsc(f.name)} <span>${mdSize(f.size)}</span></button>`).join("") || `<div class="md-muted">No files kept.</div>`}
    </div>`;

  return `
    <header class="md-tm-head">
      <div class="md-tm-titles">
        <h3 id="mdTaskTitle">${mdEsc(t.title)}</h3>
        <div class="md-meta">${where}${due}${source}</div>
      </div>
      <button type="button" class="md-tm-x" data-md-close aria-label="Close">×</button>
    </header>
    <div class="md-tm-bar">${statusBtns}</div>
    ${t.status === "Blocked" && t.blockedReason ? `<div class="md-blocked-reason">Blocked: ${mdEsc(t.blockedReason)}</div>` : ""}
    ${assignBox}
    <nav class="md-tm-tabs" role="tablist">${tabs.map(x =>
      `<button type="button" role="tab" class="md-tm-tab ${mdState.tab === x.key ? "active" : ""}" aria-selected="${mdState.tab === x.key}" data-md-tab="${x.key}">${x.label(d)}</button>`).join("")}</nav>
    <div class="md-tm-body">
      ${panel("details", details)}${panel("comments", comments)}${panel("time", time)}${tabs.some(x => x.key === "files") ? panel("files", files) : ""}
    </div>`;
}

// The popup sits inside the My Day page, so the page's own click / submit / change handlers drive it
function mdShowTask() {
  let el = document.getElementById("mdTaskModal");
  if (!mdState.openId) { el?.remove(); return; }
  if (!el) {
    el = document.createElement("div");
    el.id = "mdTaskModal";
    el.className = "md-modal-backdrop md-task-backdrop";
    el.innerHTML = `<div class="md-modal md-task-modal" role="dialog" aria-modal="true" aria-labelledby="mdTaskTitle"></div>`;
    document.getElementById("myDayContent").appendChild(el);
  }
  el.querySelector(".md-task-modal").innerHTML = mdTaskHtml();
}

async function mdOpenTask(id) {
  mdState.openId = id;
  mdState.detail = null;
  mdState.tab = "details";
  mdShowTask();
  await mdLoadDetail(id);
  document.querySelector("#mdTaskModal .md-tm-x")?.focus();
}

function mdCloseTask() {
  mdState.openId = null;
  mdState.detail = null;
  document.getElementById("mdTaskModal")?.remove();
}

// ── Modal (blocked reason, log hours) ────────────────────────────────────────

function mdModal(html) {
  mdCloseModal();
  const el = document.createElement("div");
  el.className = "md-modal-backdrop";
  el.id = "mdModal";
  el.innerHTML = `<div class="md-modal" role="dialog" aria-modal="true">${html}</div>`;
  el.addEventListener("click", e => { if (e.target === el) mdCloseModal(); });
  document.body.appendChild(el);
  el.querySelector("input, select, textarea, button")?.focus();
  return el;
}

function mdCloseModal() {
  document.getElementById("mdModal")?.remove();
}

function mdAskBlocked(id) {
  const m = mdModal(`
    <h3>What's it blocked by?</h3>
    <form id="mdBlockedForm" class="form-stack">
      <label>Reason<textarea name="reason" rows="3" maxlength="500" required placeholder="e.g. Waiting for parts from the supplier"></textarea></label>
      <div class="md-actions"><button type="submit" class="primary-btn">Mark blocked</button><button type="button" class="secondary-btn" data-md-modal-close>Cancel</button></div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  m.querySelector("#mdBlockedForm").addEventListener("submit", async e => {
    e.preventDefault();
    const reason = e.target.reason.value.trim();
    if (!reason) return;
    if (await mdSetStatus(id, "Blocked", reason)) mdCloseModal();
  });
}

// Push back needs a reason, which whoever gave the task can read
function mdAskPushBack(id) {
  const t = mdFindTask(id) || mdState.detail?.task;
  const m = mdModal(`
    <h3>Push this back?</h3>
    <p class="md-muted">${mdEsc(t?.title || "")}${t?.assignedByName ? ` · ${mdEsc(t.assignedByName)} will see your reason` : ""}. It stays on your list until they change it or give it to someone else.</p>
    <form id="mdPushForm" class="form-stack">
      <label>Why?<textarea name="comment" rows="3" maxlength="2000" required placeholder="e.g. I'm on the coater trial all week — can it wait until Monday?"></textarea></label>
      <div class="md-push-msg form-message"></div>
      <div class="md-actions"><button type="submit" class="primary-btn">Push back</button><button type="button" class="secondary-btn" data-md-modal-close>Cancel</button></div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  m.querySelector("#mdPushForm").addEventListener("submit", async e => {
    e.preventDefault();
    const comment = e.target.comment.value.trim();
    if (!comment) return;
    try {
      const res = await apiRequest(`/api/tasks/${id}/push-back`, { method: "POST", body: JSON.stringify({ comment }) });
      mdCloseModal();
      showToast(res.message, "success");
      await mdRefresh();
    } catch (err) { e.target.querySelector(".md-push-msg").textContent = err.message; }
  });
}

// ── Email → task ─────────────────────────────────────────────────────────────

async function mdUploadEmail(file) {
  if (!file) return;
  if (!/\.(msg|eml)$/i.test(file.name)) { showToast(`${file.name} isn't an email. Drop a .msg or .eml file.`, "error"); return; }
  if (file.size > 25 * 1024 * 1024) { showToast("That email is over 25 MB.", "error"); return; }
  const fd = new FormData();
  fd.append("file", file, file.name);
  showToast("Reading the email…", "info");
  try {
    mdEmailCard(await apiRequest("/api/tasks/from-email", { method: "POST", body: fd }));
  } catch (e) { showToast(e.message, "error"); }
}

// The confirm card: nothing is created until Save
function mdEmailCard(em) {
  const received = em.date ? new Date(em.date).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const m = mdModal(`
    <h3>New task from email</h3>
    <p class="md-muted">${em.from ? `From ${mdEsc(em.from)}` : "Sender unknown"}${received ? ` · ${mdEsc(received)}` : ""}</p>
    <form id="mdEmailForm" class="md-edit md-email-form" autocomplete="off">
      <label class="md-wide">Title<input name="title" maxlength="200" value="${mdEsc(em.title)}" required /></label>
      <label>For<select name="for">${mdForOptions(null, null)}</select></label>
      <label>Phase<select name="phaseId" disabled>${mdPhaseOptions(null, null)}</select></label>
      <label>Due<input type="date" name="dueDate" value="${mdEsc(em.dueDate || mdYmd(new Date()))}" /></label>
      <label>Estimated hours<input type="number" name="estHours" min="0.25" max="999" step="0.25" /></label>
      ${mdIsManager() ? `<label class="md-wide">Assign to<select name="assigneeId">${mdPeopleOptions(getCurrentUserId())}</select></label>` : ""}
      <label class="md-wide">Notes<textarea name="notes" rows="5">${mdEsc(em.notes || "")}</textarea></label>
      <div class="md-wide md-muted">Saved with the task: ✉ ${mdEsc(em.file)}${em.attachments?.length ? ` and ${em.attachments.length} attachment${em.attachments.length === 1 ? "" : "s"} (${em.attachments.map(mdEsc).join(", ")})` : ""}</div>
      <div class="md-wide md-email-msg form-message"></div>
      <div class="md-wide md-actions"><button type="submit" class="primary-btn">Save task</button><button type="button" class="secondary-btn" data-md-email-cancel>Cancel</button></div>
    </form>`);
  m.querySelector(".md-modal").classList.add("md-modal-wide");
  let saved = false;
  const discard = () => { if (!saved) apiRequest(`/api/tasks/from-email/${em.token}`, { method: "DELETE" }).catch(() => {}); };
  m.querySelector("[data-md-email-cancel]").addEventListener("click", () => { discard(); mdCloseModal(); });
  m.addEventListener("click", e => { if (e.target === m) discard(); });
  m.addEventListener("change", e => {
    if (e.target.name === "for") mdSyncPhase(e.target.form);
  });
  m.querySelector("#mdEmailForm").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = await apiRequest(`/api/tasks/from-email/${em.token}`, {
        method: "POST",
        body: JSON.stringify({
          title: f.elements.title.value,
          ...mdForValue(f.elements.for.value),
          phaseId: f.phaseId.value ? Number(f.phaseId.value) : null,
          dueDate: f.dueDate.value || null,
          estHours: f.estHours.value ? Number(f.estHours.value) : null,
          assigneeId: f.assigneeId ? Number(f.assigneeId.value) : null,
          notes: f.notes.value
        })
      });
      saved = true;
      mdCloseModal();
      showToast(res.message, "success");
      await mdRefresh();
    } catch (err) {
      f.querySelector(".md-email-msg").textContent = err.message;
      btn.disabled = false;
    }
  });
}

// The whole My Day page takes a dropped email, with an overlay while one is dragged over it
function mdBindDrop() {
  const page = document.getElementById("myDayPage");
  if (!page || page.dataset.dropBound) return;
  page.dataset.dropBound = "1";
  let depth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
  const overlay = () => {
    let o = document.getElementById("mdDropOverlay");
    if (!o) {
      o = document.createElement("div");
      o.id = "mdDropOverlay";
      o.className = "md-drop-overlay";
      o.innerHTML = `<div><strong>Drop the email to make a task</strong><span>.msg or .eml, up to 25 MB</span></div>`;
      page.appendChild(o);
    }
    return o;
  };
  page.addEventListener("dragenter", e => {
    if (!hasFeature("EmailCapture") || !hasFiles(e)) return;
    e.preventDefault();
    depth++;
    overlay().classList.add("show");
  });
  page.addEventListener("dragover", e => {
    if (!hasFeature("EmailCapture") || !hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  page.addEventListener("dragleave", e => {
    if (!hasFeature("EmailCapture") || !hasFiles(e)) return;
    if (--depth <= 0) { depth = 0; overlay().classList.remove("show"); }
  });
  page.addEventListener("drop", e => {
    if (!hasFeature("EmailCapture") || !hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    overlay().classList.remove("show");
    const files = [...e.dataTransfer.files];
    const email = files.find(f => /\.(msg|eml)$/i.test(f.name));
    if (!email) {
      showToast(files.length ? `${files[0].name} isn't an email. Can't drag? Save the email to your desktop and drop the file.` : "Nothing came through. Can't drag? Save the email to your desktop and drop the file.", "error");
      return;
    }
    mdUploadEmail(email);
  });
}

// "Log hours against [project]?" — after Done, or from the task detail
function mdAskLogTime(task, afterDone) {
  const remaining = task.estHours != null ? Number(task.estHours) - Number(task.loggedHours || 0) : null;
  const hours = task.loggedHours > 0 ? (remaining > 0 ? remaining : "") : (task.estHours ?? "");
  const workTypes = mdState.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const m = mdModal(`
    <h3>${task.projectName ? `Log hours against ${mdEsc(task.projectName)}?`
      : task.departmentName ? `Log hours to department support for ${mdEsc(task.departmentName)}?` : "Log hours to your timesheet?"}</h3>
    <p class="md-muted">${mdEsc(task.title)}${task.loggedHours > 0 ? ` · ${mdHours(task.loggedHours)} logged so far` : ""}</p>
    <form id="mdLogForm" class="md-log-form">
      <label>Hours<input type="number" name="hours" min="0.25" max="15" step="0.25" value="${hours}" required /></label>
      <label>Date<input type="date" name="date" value="${mdYmd(new Date())}" max="${mdYmd(new Date())}" required /></label>
      ${task.projectId || task.departmentId ? "" : `<label>Work type<select name="workType">${workTypes.map(w => `<option ${w === "Other" ? "selected" : ""}>${w}</option>`).join("")}</select></label>`}
      <div class="md-log-msg form-message"></div>
      <div class="md-actions">
        <button type="submit" class="primary-btn">Log hours</button>
        <button type="button" class="secondary-btn" data-md-modal-close>${afterDone ? "Skip" : "Cancel"}</button>
      </div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  m.querySelector("#mdLogForm").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = await apiRequest(`/api/tasks/${task.id}/log-time`, {
        method: "POST",
        body: JSON.stringify({ hours: Number(f.hours.value), date: f.date.value, workType: f.workType?.value || null })
      });
      mdCloseModal();
      showToast(res.message, "success");
      await mdRefresh();
    } catch (err) {
      f.querySelector(".md-log-msg").textContent = err.message;
      btn.disabled = false;
    }
  });
}

// ── Actions ──────────────────────────────────────────────────────────────────

async function mdRefresh() {
  try {
    mdState.data = await apiRequest("/api/tasks/my");
    if (mdState.openId) await mdLoadDetail(mdState.openId);
    if (mdState.view === "assigned") { await mdLoadAssigned(); return; }
    mdRender();
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function mdLoadDetail(id) {
  try {
    mdState.detail = await apiRequest(`/api/tasks/${id}`);
  } catch (e) {
    mdCloseTask();
    showToast(e.message, "error");
    return;
  }
  if (mdState.openId === id) mdShowTask();
}

async function mdSetStatus(id, status, reason = null) {
  try {
    const res = await apiRequest(`/api/tasks/${id}/status`, { method: "POST", body: JSON.stringify({ status, reason }) });
    await mdRefresh();
    if (status === "Done") mdAskLogTime(res.task, true);
    else showToast(res.message, "success");
    return true;
  } catch (e) {
    showToast(e.message, "error");
    return false;
  }
}

async function mdPatch(id, body, message) {
  try {
    const res = await apiRequest(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
    showToast(message || res.message, "success");
    await mdRefresh();
    return true;
  } catch (e) {
    showToast(e.message, "error");
    return false;
  }
}

function mdBind() {
  const page = document.getElementById("myDayContent");
  if (page.dataset.bound) return;
  page.dataset.bound = "1";

  page.addEventListener("submit", async e => {
    const form = e.target;

    if (form.id === "mdQuickForm") {
      e.preventDefault();
      const input = form.querySelector("#mdQuickInput");
      const text = input.value.trim();
      if (!text) return;
      try {
        const res = await apiRequest("/api/tasks/quick", { method: "POST", body: JSON.stringify({ text }) });
        input.value = "";
        showToast(res.message, res.task?.projectHint ? "info" : "success");
        await mdRefresh();
      } catch (err) { showToast(err.message, "error"); }
      input.focus();
    }

    if (form.id === "mdFullForm") {
      e.preventDefault();
      try {
        const res = await apiRequest("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            title: form.elements.title.value,
            ...mdForValue(form.elements.for.value),
            phaseId: form.phaseId.value ? Number(form.phaseId.value) : null,
            dueDate: form.dueDate.value || null,
            estHours: form.estHours.value ? Number(form.estHours.value) : null,
            assigneeId: form.assigneeId && !form.assigneeId.disabled ? Number(form.assigneeId.value) : null,
            notes: form.notes.value
          })
        });
        form.reset();
        form.dueDate.value = mdYmd(new Date());
        mdSyncPhase(form);
        form.classList.add("hidden");
        showToast(res.message, "success");
        await mdRefresh();
      } catch (err) { showToast(err.message, "error"); }
    }

    if (form.dataset.mdEdit) {
      e.preventDefault();
      const id = Number(form.dataset.mdEdit);
      const body = {
        title: form.elements.title.value,
        ...mdForValue(form.elements.for.value),
        phaseId: form.phaseId.value ? Number(form.phaseId.value) : null,
        dueDate: form.dueDate.value || null,
        estHours: form.estHours.value ? Number(form.estHours.value) : null,
        notes: form.notes.value
      };
      if (form.assigneeId && !form.assigneeId.disabled) body.assigneeId = Number(form.assigneeId.value);
      await mdPatch(id, body);
    }

    if (form.dataset.mdComment) {
      e.preventDefault();
      const id = Number(form.dataset.mdComment);
      const text = form.text.value.trim();
      if (!text) return;
      try {
        await apiRequest(`/api/tasks/${id}/comments`, { method: "POST", body: JSON.stringify({ text }) });
        await mdRefresh();
      } catch (err) { showToast(err.message, "error"); }
    }
  });

  page.addEventListener("click", async e => {
    if (e.target.id === "mdTaskModal") { mdCloseTask(); return; }   // the backdrop
    const el = e.target.closest("button, a[data-md-close]");
    if (!el) return;

    if (el.dataset.mdTab) {
      mdState.tab = el.dataset.mdTab;
      document.querySelectorAll("#mdTaskModal [data-md-tab]").forEach(b => {
        b.classList.toggle("active", b === el);
        b.setAttribute("aria-selected", b === el);
      });
      document.querySelectorAll("#mdTaskModal [data-md-panel]").forEach(p => { p.hidden = p.dataset.mdPanel !== mdState.tab; });
      return;
    }

    if (el.dataset.mdView) {
      mdState.view = el.dataset.mdView;
      mdCloseTask();
      if (mdState.view === "assigned") { mdState.assigned = null; mdRender(); await mdLoadAssigned(); }
      else mdRender();
      return;
    }
    if (el.dataset.mdAccept) {
      try {
        const res = await apiRequest(`/api/tasks/${el.dataset.mdAccept}/accept`, { method: "POST" });
        showToast(res.message, "success");
        await mdRefresh();
      } catch (err) { showToast(err.message, "error"); }
      return;
    }
    if (el.dataset.mdPushback) {
      mdAskPushBack(Number(el.dataset.mdPushback));
      return;
    }
    if (el.dataset.mdFile) {
      try { await mtDownload(`/api/tasks/${el.dataset.id}/files/${encodeURIComponent(el.dataset.mdFile)}`); }
      catch (err) { showToast(err.message, "error"); }
      return;
    }
    if (el.id === "mdEmailBtn") {
      document.getElementById("mdEmailInput").click();
      return;
    }
    if (el.id === "mdMoreBtn") {
      document.getElementById("mdFullForm").classList.toggle("hidden");
      document.querySelector("#mdFullForm [name=title]")?.focus();
      return;
    }
    if (el.dataset.mdFullCancel !== undefined) {
      document.getElementById("mdFullForm").classList.add("hidden");
      return;
    }
    if (el.dataset.mdStatus) {
      const id = Number(el.dataset.id);
      const status = el.dataset.mdStatus;
      const task = mdFindTask(id);
      if (task && task.status === status) return;
      if (status === "Blocked") mdAskBlocked(id);
      else await mdSetStatus(id, status);
      return;
    }
    if (el.dataset.mdOpen) {
      await mdOpenTask(Number(el.dataset.mdOpen));
      return;
    }
    if (el.dataset.mdClose !== undefined) {
      mdCloseTask();
      return;
    }
    if (el.dataset.mdCancel) {
      if (!confirm("Cancel this task? It stays in the history but leaves your list.")) return;
      await mdSetStatus(Number(el.dataset.mdCancel), "Cancelled");
      return;
    }
    if (el.dataset.mdLog) {
      const t = mdState.detail?.task;
      if (t) mdAskLogTime(t, false);
    }
  });

  page.addEventListener("change", async e => {
    const el = e.target;
    if (el.id === "mdEmailInput") {
      const file = el.files?.[0];
      el.value = "";
      await mdUploadEmail(file);
      return;
    }
    if (el.dataset.mdAfilter) {
      mdState.assignedFilter[el.dataset.mdAfilter] = el.value;
      await mdLoadAssigned();
      return;
    }
    // Row prompt after quick-add matched no project / several
    if (el.dataset.mdPick && el.value) {
      await mdPatch(Number(el.dataset.mdPick), { projectId: Number(el.value) }, "Project set.");
      return;
    }
    // Picking a project or department refreshes that form's phase list
    if (el.name === "for") mdSyncPhase(el.form);
  });

  // Remember which collapsed sections are open across refreshes
  page.addEventListener("toggle", e => {
    const key = e.target.dataset?.mdSec;
    if (key) mdState[`open_${key}`] = e.target.open;
  }, true);

  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (document.getElementById("mdModal")) mdCloseModal();
    else if (document.getElementById("mdTaskModal")) mdCloseTask();
  });
}

const myDayModule = {
  async load() {
    const host = document.getElementById("myDayContent");
    await featuresReady();
    if (!hasFeature("MyTasks")) {
      host.innerHTML = featureNotEnabledHtml("My Tasks");
      return;
    }

    if (!host.querySelector("#mdQuickForm")) {
      host.innerHTML = `
        <section class="card md-quick">
          <form id="mdQuickForm" class="md-quick-row" autocomplete="off">
            <input id="mdQuickInput" maxlength="300" placeholder="Add a task… e.g. Check coater tension #coating @fri ~2h" aria-label="Quick add a task" />
            <button type="submit" class="primary-btn">Add</button>
            <button type="button" class="secondary-btn" id="mdMoreBtn">More options</button>
            <button type="button" class="secondary-btn hidden" id="mdEmailBtn" data-feature="EmailCapture" title="Turn a saved Outlook email (.msg or .eml) into a task">From email…</button>
            <input type="file" id="mdEmailInput" accept=".msg,.eml" hidden />
          </form>
          <p class="md-hint"><code>#word</code> project · <code>@today</code> <code>@tomorrow</code> <code>@fri</code> <code>@31/10</code> <code>@nodate</code> due · <code>~2h</code> <code>~30m</code> estimate. Due today unless you say.
            <span class="hidden" data-feature="EmailCapture"><br>Drag an email from Outlook anywhere onto this page to make it a task. Can't drag? Save the email to your desktop and drop the file.</span></p>
          <form id="mdFullForm" class="md-edit hidden" autocomplete="off">
            <label class="md-wide">Title<input name="title" maxlength="200" required /></label>
            <label>For<select name="for"></select></label>
            <label>Phase<select name="phaseId" disabled></select></label>
            <label>Due<input type="date" name="dueDate" /></label>
            <label>Estimated hours<input type="number" name="estHours" min="0.25" max="999" step="0.25" /></label>
            <label class="md-wide hidden" id="mdAssignLabel">Assign to<select name="assigneeId" disabled></select></label>
            <label class="md-wide">Notes<textarea name="notes" rows="2"></textarea></label>
            <div class="md-wide md-actions"><button type="submit" class="primary-btn">Add task</button><button type="button" class="secondary-btn" data-md-full-cancel>Cancel</button></div>
          </form>
        </section>
        <div id="myDayTabs" class="md-tabs"></div>
        <div id="myDaySummary" class="md-summary"></div>
        <div id="myDayLists"><div class="card md-muted">Loading your tasks…</div></div>`;
      mdBind();
      mdBindDrop();
    }
    applyFeatureVisibility();

    try {
      [mdState.lookups, mdState.data] = await Promise.all([
        apiRequest("/api/tasks/lookups"),
        apiRequest("/api/tasks/my")
      ]);
    } catch (e) {
      document.getElementById("myDayLists").innerHTML = `<div class="card"><h3>My Day failed to load</h3><p>${mdEsc(e.message)}</p></div>`;
      return;
    }

    const full = document.getElementById("mdFullForm");
    const keepFor = full.elements.for.value;
    full.elements.for.innerHTML = mdForOptions(mdForValue(keepFor).projectId, mdForValue(keepFor).departmentId);
    const keepPhase = full.phaseId.value;
    mdSyncPhase(full);
    full.phaseId.value = keepPhase;
    if (!full.dueDate.value) full.dueDate.value = mdYmd(new Date());
    // Managers can give a new task to someone else; the field is left out for everyone else
    const assign = full.assigneeId;
    document.getElementById("mdAssignLabel").classList.toggle("hidden", !mdIsManager());
    assign.disabled = !mdIsManager();
    if (mdIsManager()) assign.innerHTML = mdPeopleOptions(assign.value || getCurrentUserId());

    if (mdState.view === "assigned") await mdLoadAssigned();
    else mdRender();
    if (mdState.openId) await mdLoadDetail(mdState.openId);
  }
};

window.myDayModule = myDayModule;
