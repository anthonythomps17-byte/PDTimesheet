// ============================================================
// ACTIONS — every open action and project task across all projects on one page, so none get lost.
// Filter by project, owner, status, due date, where it came from or any text; group by project, owner
// or due date; change status, owner and due date, close, comment, read the history, add one, or print
// what's showing. Same rules as a project's Actions tab (the API checks who can change what).
// Opens at #actions, #actions/{projectId} (one project), #actions/general or #actions/mine (your own).
// Uses meetings.js helpers (mtEsc, mtUkDate, mtYmd, mtH, mtOwnerOptions, mtLoadLookups) and my-day.js's modal.
// Rows are quiet at rest: owner, due date and status are changed where they sit, ✓ and ⋯ appear on
// hover (⋯ or a right-click has the rest), and changes show at once and save behind (ui-kit.js).
// ============================================================

const AC_STATUS = [["ToDo", "To do"], ["InProgress", "In progress"], ["Blocked", "Blocked"], ["Done", "Done"]];
const AC_STATUS_FILTERS = [["open", "Open"], ["ToDo", "To do"], ["InProgress", "In progress"], ["Blocked", "Blocked"], ["WithOthers", "With others"],
  ["chase", "Chases due"], ["Done", "Done"], ["all", "All, including done"]];
const AC_PRIORITY_RANK = { High: 0, Normal: 1, Low: 2 };
const AC_CHASE_DAYS = { High: 2, Normal: 7, Low: 14 };
const AC_DUE_FILTERS = [["", "Any time"], ["overdue", "Overdue"], ["today", "Due by today"], ["week", "Due by Sunday"], ["next14", "Due in the next 14 days"], ["nodate", "No due date"]];
const AC_DUE_GROUPS = ["Overdue", "Today", "This week", "Next week", "Later", "No due date", "Done"];

const acState = {
  data: null,               // /api/actions
  withDone: false,          // data includes done ones
  f: { project: "", owner: "", status: "open", due: "", from: "", q: "", group: "project", closed: false },
  collapsed: new Set(),     // group keys folded away
  open: new Set(),          // task ids showing their history
  history: new Map(),       // task id → history rows
  shown: false,
  view: "list",             // list | board (remembered in this browser)
  sel: new Set(),           // picked task ids
  selLast: null,
  shownIds: [],             // what's on screen, in order (for Shift-click runs)
  panelId: null             // the action open in the side panel
};
const AC_VIEW_KEY = "pd_actions_view";
try { if (localStorage.getItem(AC_VIEW_KEY) === "board") acState.view = "board"; } catch { /* list */ }

// ── The address ─────────────────────────────────────────────────────────────

function acReadHash() {
  const m = location.hash.match(/^#actions(?:\/([\w-]+))?/);
  if (!m) return;
  const f = acState.f;
  if (m[1] === "mine") Object.assign(f, { owner: "me", project: "" });
  else if (m[1] === "general") Object.assign(f, { project: "general", owner: "" });
  else if (m[1] && /^\d+$/.test(m[1])) Object.assign(f, { project: m[1], owner: "" });
}
function acSetHash() {
  const f = acState.f;
  const tail = f.project ? `/${f.project}` : f.owner === "me" ? "/mine" : "";
  history.replaceState(null, "", `#actions${tail}`);
}
acReadHash();
window.addEventListener("hashchange", () => {
  if (!location.hash.startsWith("#actions")) return;
  acReadHash();
  navigateTo("actions");
});

// Open the page on one project (from a project's Actions tab, or anywhere else)
function actionsOpenProject(projectId) {
  document.getElementById("projDetailClose")?.click();
  Object.assign(acState.f, { project: projectId ? String(projectId) : "", owner: "" });
  acSetHash();
  navigateTo("actions");
}

// ── Dates ───────────────────────────────────────────────────────────────────

function acDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return mtYmd(d);
}
function acDates() {
  const today = mtYmd(new Date());
  const toSunday = (7 - new Date().getDay()) % 7;
  return { today, sunday: acDays(toSunday), nextSunday: acDays(toSunday + 7), in14: acDays(14) };
}
function acDueGroup(a, d) {
  if (a.status === "Done") return "Done";
  if (!a.dueDate) return "No due date";
  if (a.overdue) return "Overdue";
  if (a.dueDate <= d.today) return "Today";
  if (a.dueDate <= d.sunday) return "This week";
  if (a.dueDate <= d.nextSunday) return "Next week";
  return "Later";
}

// ── Filtering ───────────────────────────────────────────────────────────────

function acProject(id) {
  return (acState.data?.projects || []).find(p => p.projectId === id);
}
function acOwnerKey(a) {
  return a.ownerUserId ? `u:${a.ownerUserId}` : `x:${a.ownerName}`;
}
// Nobody in PD will see it on My Day, so it needs chasing by hand
function acChase(a) {
  return a.status !== "Done" && (!a.ownerUserId || a.noMyTasks);
}

// Everything except the status and due filters (the tiles count within these)
function acBase() {
  const f = acState.f, me = acState.data.me;
  const q = f.q.trim().toLowerCase();
  return acState.data.actions.filter(a => {
    const p = a.projectId != null ? acProject(a.projectId) : null;
    if (f.project === "general" ? a.projectId != null : f.project ? String(a.projectId) !== f.project : (p && !p.isOpen && !f.closed)) return false;
    if (f.owner === "me" ? a.ownerUserId !== me : f.owner === "chase" ? !acChase(a) : f.owner && acOwnerKey(a) !== f.owner) return false;
    if (f.from === "meeting" ? !a.sourceMeetingId : f.from === "task" ? !!a.sourceMeetingId : false) return false;
    if (q) {
      const hay = [a.text, a.ownerName, p?.name, a.sourceMeetingTitle, a.latestComment, a.blockedReason, `#${a.taskId}`].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
function acMatches(a, d) {
  const f = acState.f;
  if (f.status === "chase" ? !a.chaseDue : f.status === "open" ? a.status === "Done" : f.status !== "all" && a.status !== f.status) return false;
  switch (f.due) {
    case "overdue": return a.overdue;
    case "today":   return !!a.dueDate && a.dueDate <= d.today && a.status !== "Done";
    case "week":    return !!a.dueDate && a.dueDate <= d.sunday && a.status !== "Done";
    case "next14":  return !!a.dueDate && a.dueDate <= d.in14 && a.status !== "Done";
    case "nodate":  return !a.dueDate;
    default:        return true;
  }
}
function acSort(a, b) {
  return (b.overdue - a.overdue) || ((a.dueDate || "9999") < (b.dueDate || "9999") ? -1 : (a.dueDate || "9999") > (b.dueDate || "9999") ? 1 : 0)
    || (AC_PRIORITY_RANK[a.priority] ?? 1) - (AC_PRIORITY_RANK[b.priority] ?? 1) || a.taskId - b.taskId;
}

// Groups in order, each { key, title, sub, projectId, rows }
function acGroups(rows, d) {
  const by = acState.f.group;
  const map = new Map();
  for (const a of rows) {
    let key, title, sub = "", projectId = null;
    if (by === "owner") {
      key = acOwnerKey(a); title = a.ownerName;
      sub = !a.ownerUserId ? "outside PD" : a.noMyTasks ? "no My Tasks" : "";
    } else if (by === "with") {
      const w = a.status === "WithOthers" ? a.withName || "Someone" : null;
      key = w ? `w:${w}` : "~none"; title = w ? `With ${w}` : "Not handed off";
    } else if (by === "priority") {
      key = a.priority || "Normal"; title = `${key} priority`;
    } else if (by === "due") {
      key = title = acDueGroup(a, d);
    } else {
      const p = a.projectId != null ? acProject(a.projectId) : null;
      key = p ? `p${p.projectId}` : "general";
      title = p ? p.name : "General / team meetings";
      sub = p ? [p.managerName ? `PM ${p.managerName}` : "", p.isOpen ? "" : "closed"].filter(Boolean).join(" · ") : "";
      projectId = p?.projectId ?? null;
    }
    if (!map.has(key)) map.set(key, { key, title, sub, projectId, rows: [] });
    map.get(key).rows.push(a);
  }
  const groups = [...map.values()];
  groups.forEach(g => g.rows.sort(acSort));
  if (by === "due") groups.sort((a, b) => AC_DUE_GROUPS.indexOf(a.key) - AC_DUE_GROUPS.indexOf(b.key));
  else if (by === "priority") groups.sort((a, b) => AC_PRIORITY_RANK[a.key] - AC_PRIORITY_RANK[b.key]);
  else if (by === "with") groups.sort((a, b) => (a.key === "~none") - (b.key === "~none") || a.key.localeCompare(b.key));
  else groups.sort((a, b) => (a.key === "general") - (b.key === "general") || a.title.localeCompare(b.title));
  return groups;
}

// ── Drawing ─────────────────────────────────────────────────────────────────

// Anything other than the opening view (open actions, everyone, every project)?
function acFiltered() {
  const f = acState.f;
  return !!(f.project || f.owner || f.status !== "open" || f.due || f.from || f.q.trim() || f.closed);
}

function acToolbarHtml() {
  const f = acState.f, data = acState.data;
  const projects = data.projects.filter(p => p.isOpen || f.closed || String(p.projectId) === f.project);
  const owners = [...new Map(data.actions.map(a => [acOwnerKey(a), a.ownerName])).entries()]
    .filter(([k]) => k !== `u:${data.me}`).sort((a, b) => a[1].localeCompare(b[1]));
  const opt = (v, t, cur) => `<option value="${mtEsc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${mtEsc(t)}</option>`;
  return `
    <section class="card ac-toolbar">
      <div class="ac-filters">
        <label class="ac-search">Search<input type="search" data-ac="q" value="${mtEsc(f.q)}" placeholder="Words, a name, #123…" /></label>
        <label>Project<select data-ac="project">
          ${opt("", "All projects", f.project)}${data.actions.some(a => a.projectId == null) ? opt("general", "General / team meetings", f.project) : ""}
          ${projects.map(p => opt(p.projectId, p.name + (p.isOpen ? "" : " (closed)"), f.project)).join("")}</select></label>
        <label>Owner<select data-ac="owner">
          ${opt("", "Everyone", f.owner)}${opt("me", "Me", f.owner)}${opt("chase", "Not on anyone's My Day", f.owner)}
          ${owners.map(([k, n]) => opt(k, n, f.owner)).join("")}</select></label>
        <label>Status<select data-ac="status">${AC_STATUS_FILTERS.map(([v, t]) => opt(v, t, f.status)).join("")}</select></label>
        <label>Due<select data-ac="due">${AC_DUE_FILTERS.map(([v, t]) => opt(v, t, f.due)).join("")}</select></label>
        <label>From<select data-ac="from">${opt("", "Meetings and tasks", f.from)}${opt("meeting", "Meeting actions", f.from)}${opt("task", "Other project tasks", f.from)}</select></label>
        <label class="${acState.view === "board" ? "ac-off" : ""}" title="${acState.view === "board" ? "The board is always by status" : ""}">Group by<select data-ac="group" ${acState.view === "board" ? "disabled" : ""}>${opt("project", "Project", f.group)}${opt("owner", "Owner", f.group)}${opt("due", "Due date", f.group)}${opt("priority", "Priority", f.group)}${opt("with", "Who has it", f.group)}</select></label>
      </div>
      <div class="ac-buttons">
        <div class="md-seg ac-seg" role="group" aria-label="Show as">${[["list", "List"], ["board", "Board"]].map(([v, t]) =>
          `<button type="button" class="${acState.view === v ? "active" : ""}" data-ac-view="${v}" aria-pressed="${acState.view === v}">${t}</button>`).join("")}</div>
        <label class="ac-check"><input type="checkbox" data-ac="closed" ${f.closed ? "checked" : ""} /> Closed projects too</label>
        <button type="button" class="ac-ghost ${acFiltered() ? "" : "hidden"}" data-ac-reset>Clear filters</button>
        <button type="button" class="ac-ghost" data-ac-print title="What's showing, to print or save as PDF">Print / PDF</button>
        <button type="button" class="primary-btn" data-ac-add>+ Add action</button>
      </div>
    </section>
    <div id="acSummary" class="ac-summary"></div>
    <div id="acList"></div>`;
}

function acSummaryHtml(base, d) {
  const f = acState.f;
  const open = base.filter(a => a.status !== "Done");
  const tiles = [
    ["open", "Open", open.length, f.status === "open" && !f.due && f.owner !== "chase"],
    ["overdue", "Overdue", open.filter(a => a.overdue).length, f.due === "overdue"],
    ["week", "Due by Sunday", open.filter(a => a.dueDate && a.dueDate <= d.sunday).length, f.due === "week"],
    ["blocked", "Blocked", open.filter(a => a.status === "Blocked").length, f.status === "Blocked"],
    ["with", "With others", open.filter(a => a.status === "WithOthers").length, f.status === "WithOthers"],
    ["chasedue", "Chases due", open.filter(a => a.chaseDue).length, f.status === "chase"],
    ["chase", "Not on anyone's My Day", open.filter(acChase).length, f.owner === "chase"]
  ];
  return tiles.map(([k, t, n, on]) => `
    <button type="button" class="ac-tile ac-tile-${k} ${on ? "ac-tile-on" : ""}" data-ac-tile="${k}">
      <strong>${n}</strong><span>${t}</span></button>`).join("");
}

function acOwnerCell(a) {
  if (!a.canEdit) return `<span class="ac-ro">${mtEsc(a.ownerName)}</span>`;
  const ext = !a.ownerUserId && a.externalOwnerName;
  return `<select data-ac-owner aria-label="Owner">${mtOwnerOptions(a.ownerUserId, ext)}</select>
    <input data-ac-external class="${ext ? "" : "hidden"}" value="${mtEsc(a.externalOwnerName || "")}" placeholder="Name and company" maxlength="200" />`;
}

function acHistoryHtml(id) {
  const rows = acState.history.get(id);
  if (!rows) return `<div class="ac-history mt-muted">Loading the history…</div>`;
  if (!rows.length) return `<div class="ac-history mt-muted">Nothing recorded yet.</div>`;
  return `<ol class="ac-history">${rows.map(h => `
    <li class="${h.isSystem ? "ac-h-system" : ""}"><span class="ac-h-when">${mtStamp(h.createdAt)} · ${mtEsc(h.userName)}</span>
      <span>${mtEsc(h.text)}</span></li>`).join("")}</ol>`;
}

// High and Low show as a tag (Normal shows nothing); click it to change
function acPriorityTag(a) {
  if (a.priority !== "High" && a.priority !== "Low") return "";
  const cls = a.priority === "High" ? "mt-tag mt-tag-bad" : "mt-tag";
  return a.canEdit && a.status !== "Done"
    ? `<button type="button" class="${cls} ac-tag-btn" data-ac-prio aria-haspopup="menu" title="${a.priority} priority: click to change">${a.priority}</button>`
    : `<span class="${cls}">${a.priority}</span>`;
}

// The status and due-date boxes (a row and the side panel share them)
function acStatusCell(a) {
  const label = AC_STATUS.find(s => s[0] === a.status)?.[1] || a.status;
  return a.canEdit
    ? `<select data-ac-status class="mt-pa-status mt-pa-s-${a.status}" aria-label="Status">${AC_STATUS.map(([v, t]) =>
        `<option value="${v}" ${v === a.status ? "selected" : ""}>${t}</option>`).join("")}
        ${a.status !== "Done" && a.ownerUserId ? `<option value="WithOthers" ${a.status === "WithOthers" ? "selected" : ""}>${a.status === "WithOthers" ? "With others" : "Hand off…"}</option>` : ""}</select>`
    : `<span class="mt-tag">${a.status === "WithOthers" ? "With others" : label}</span>`;
}
function acDueCell(a) {
  return a.canEdit
    ? `<input type="date" data-ac-due value="${a.dueDate || ""}" aria-label="Due date" />`
    : `<span class="ac-ro">${a.dueDate ? mtUkDate(a.dueDate) : "No date"}</span>`;
}
function acSelBox(a) {
  return a.canEdit ? `<input type="checkbox" class="pd-sel" data-ac-sel="${a.taskId}" ${acState.sel.has(a.taskId) ? "checked" : ""} aria-label="Pick #${a.taskId}" />` : "";
}
function acToolsHtml(a, chase = true) {
  return `${chase && a.canEdit && a.status === "WithOthers" && a.chaseDue ? `<button type="button" class="secondary-btn ac-chase-now" data-ac-chase="still" title="The chase date has come: record the chase">Chase…</button>` : ""}
    <span class="pd-hover-tools">
      ${a.canEdit && a.status !== "Done" ? `<button type="button" class="pd-icon-btn pd-done" data-ac-close title="Mark done" aria-label="Mark done">✓</button>` : ""}
      <button type="button" class="pd-icon-btn" data-ac-menu aria-haspopup="menu" aria-expanded="false" title="Comment, history, hand off, priority… (or right-click)" aria-label="More actions">⋯</button>
    </span>`;
}

function acRowHtml(a, showProject) {
  const p = a.projectId != null ? acProject(a.projectId) : null;
  const status = acStatusCell(a);
  const due = acDueCell(a);
  const hours = a.estHours != null || a.loggedHours > 0
    ? `<span title="Logged / estimate">${a.loggedHours > 0 ? `${mtH(a.loggedHours)} / ` : ""}${a.estHours != null ? `${mtH(a.estHours)} est` : "no estimate"}</span>${a.estimateState === "Overrunning" ? ` <span class="mt-tag mt-tag-warn">overrunning</span>` : ""}`
    : "";
  const from = a.sourceMeetingId
    ? `From <a href="#meetings/${a.sourceMeetingId}" data-ac-meeting="${a.sourceMeetingId}">${mtEsc(a.sourceMeetingTitle)}</a> · ${mtUkDate(a.sourceMeetingDate)}`
    : `Task added ${mtUkDate(a.sourceMeetingDate)}`;
  const open = acState.open.has(a.taskId);
  return `
    <div class="ac-row pd-row-host ${a.overdue ? "ac-overdue" : ""} ${a.status === "Done" ? "ac-done" : ""} ${acState.sel.has(a.taskId) ? "pd-selected" : ""} ${acState.panelId === a.taskId ? "pd-row-open" : ""}" data-ac-task="${a.taskId}">
      <div class="ac-main">
        <div class="ac-text">${acSelBox(a)}<span class="ac-id">#${a.taskId}</span> <button type="button" class="ac-open" data-ac-open aria-haspopup="dialog">${mtEsc(a.text)}</button>
          ${a.overdue ? `<span class="mt-tag mt-tag-bad">Overdue</span>` : ""}
          ${acChase(a) ? `<span class="mt-tag mt-tag-warn" title="Owned outside PD or without My Tasks, so it's on nobody's My Day">not on My Day</span>` : ""}
          ${acPriorityTag(a)}</div>
        ${a.status === "Blocked" && a.blockedReason ? `<div class="mt-pa-blocked">Blocked: ${mtEsc(a.blockedReason)}</div>` : ""}
        ${a.status === "WithOthers" ? `<div class="ac-with ${a.chaseDue ? "ac-with-due" : ""}">With <b>${mtEsc(a.withName || "someone")}</b>${a.handedOffAt ? ` since ${mtUkDate(a.handedOffAt)}` : ""}
          · ${a.chaseDue ? "chase due" : a.nextChaseDate ? `next chase ${mtUkDate(a.nextChaseDate)}` : "no chase date"}${a.chaseCount ? ` · chased ${a.chaseCount}×` : ""}</div>` : ""}
        <div class="ac-sub">${showProject && p ? `<b>${mtEsc(p.name)}</b> · ` : showProject && a.projectId == null ? `<b>General</b> · ` : ""}${from}${hours ? ` · ${hours}` : ""}
          ${a.status === "Done" && a.completedAt ? ` · done ${mtUkDate(a.completedAt)}` : ""}</div>
        ${a.latestComment && a.latestComment !== a.blockedReason ? `<div class="ac-sub mt-latest">Latest: ${mtEsc(a.latestComment)}</div>` : ""}
      </div>
      <div class="ac-cell ac-owner"><span class="ac-label">Owner</span>${acOwnerCell(a)}</div>
      <div class="ac-cell ac-due"><span class="ac-label">Due</span>${due}</div>
      <div class="ac-cell ac-status"><span class="ac-label">Status</span>${status}</div>
      <div class="ac-tools">${acToolsHtml(a)}</div>
      ${open ? acHistoryHtml(a.taskId) : ""}
    </div>`;
}

function acDrawBody() {
  const host = document.getElementById("actionsContent");
  const sum = host.querySelector("#acSummary"), list = host.querySelector("#acList");
  if (!sum || !list) return;
  host.querySelector("[data-ac-reset]")?.classList.toggle("hidden", !acFiltered());
  const d = acDates();
  const base = acBase();
  const rows = base.filter(a => acMatches(a, d));
  sum.innerHTML = acSummaryHtml(base, d);
  acDrawList(list, rows, d);
  acState.shownIds = [...list.querySelectorAll("[data-ac-task]")].map(r => Number(r.dataset.acTask));
  acSelSync();
  acRenderPanel();
}

function acDrawList(list, rows, d) {
  if (acState.view === "board") { list.innerHTML = acBoardHtml(rows); return; }
  const groups = acGroups(rows, d);
  const showProject = acState.f.group !== "project";
  if (!groups.length) {
    list.innerHTML = `<div class="card mt-muted ac-empty">No actions match these filters.</div>`;
    return;
  }
  list.innerHTML = `<div class="mt-muted ac-count">${rows.length} action${rows.length === 1 ? "" : "s"} in ${groups.length} group${groups.length === 1 ? "" : "s"}</div>` +
    groups.map(g => {
      const shut = acState.collapsed.has(g.key);
      const open = g.rows.filter(a => a.status !== "Done").length, late = g.rows.filter(a => a.overdue).length;
      const canAdd = g.projectId != null && acProject(g.projectId)?.isOpen;
      return `
        <section class="card ac-group" data-ac-group="${mtEsc(g.key)}">
          <header class="ac-group-head pd-row-host">
            <button type="button" class="ac-fold" data-ac-fold aria-expanded="${!shut}">${shut ? "▸" : "▾"} ${mtEsc(g.title)}</button>
            ${g.sub ? `<span class="mt-muted">${mtEsc(g.sub)}</span>` : ""}
            <span class="ac-group-counts">${open} open${late ? ` · <b class="ac-late">${late} overdue</b>` : ""}${g.rows.length > open ? ` · ${g.rows.length - open} done` : ""}</span>
            ${canAdd ? `<span class="pd-hover-tools"><button type="button" class="ac-ghost ac-group-add" data-ac-add="${g.projectId}" title="Add an action to this project">+ Add</button></span>` : ""}
          </header>
          ${shut ? "" : `<div class="ac-rows">${g.rows.map(a => acRowHtml(a, showProject)).join("")}</div>`}
        </section>`;
    }).join("");
}

function acDraw() {
  const host = document.getElementById("actionsContent");
  host.innerHTML = acToolbarHtml();
  acDrawBody();
}

// ── Loading ─────────────────────────────────────────────────────────────────

function acNeedsDone() {
  return acState.f.status === "all" || acState.f.status === "Done";
}
async function acFetch() {
  const withDone = acNeedsDone();
  acState.data = await apiRequest(`/api/actions${withDone ? "?includeDone=true" : ""}`);
  acState.withDone = withDone;
}

// ── Changes ─────────────────────────────────────────────────────────────────

function acFind(id) {
  return acState.data.actions.find(a => a.taskId === id);
}
// A change to an action. With `local` (what it will look like) it shows at once and saves behind,
// putting itself back if the save fails; without it (hand-offs, chases, comments) it waits and then
// says what happened. The server's answer replaces the row either way.
async function acChange(id, body, local = null) {
  let was = null;
  const res = await pdSave({
    apply: () => {
      const a = acFind(id);
      if (!a || !local) return;
      was = { ...a };
      Object.assign(a, local);
      a.overdue = a.status !== "Done" && !!a.dueDate && a.dueDate < acDates().today;
      acDrawBody();
      pdFlash(document.querySelector(`#acList [data-ac-task="${id}"]`));
    },
    save: () => apiRequest(`/api/actions/${id}`, { method: "POST", body: JSON.stringify(body) }),
    revert: () => {
      const i = acState.data.actions.findIndex(a => a.taskId === id);
      if (was && i >= 0) acState.data.actions[i] = was;
      acDrawBody();
    },
    done: r => {
      const i = acState.data.actions.findIndex(a => a.taskId === id);
      if (i >= 0 && r?.action) acState.data.actions[i] = r.action;
      acState.history.delete(id);
      if (!local) showToast(r.message, "success");
      acDrawBody();
      if (acState.open.has(id)) acLoadHistory(id);
    }
  });
  return !!res;
}

// Shorthands for the instant changes
function acSetStatus(a, status) {
  if (a.status === status) return;
  if (status === "Blocked") {
    acAsk(a, "What's it blocked by?", "e.g. Waiting for parts from the supplier", "Mark blocked",
      text => { mdCloseModal(); acChange(a.taskId, { do: "status", status: "Blocked", text }, { status: "Blocked", blockedReason: text }); return false; });
    return;
  }
  if (status === "Done") { acClose(a); return; }
  acChange(a.taskId, { do: "status", status }, { status, completedAt: null });
}
// Done goes at once; Undo puts the status back (not for a hand-off, which only a hand-off can set)
async function acClose(a) {
  const prev = a.status, reason = a.blockedReason;
  const ok = await acChange(a.taskId, { do: "close" }, { status: "Done", completedAt: new Date().toISOString().slice(0, 19) });
  if (ok) showToast(`Done: #${a.taskId}`, "success", prev === "WithOthers" ? {} : {
    action: { label: "Undo", run: () => acChange(a.taskId, { do: "status", status: prev, text: prev === "Blocked" ? reason : null }, { status: prev, completedAt: null }) }
  });
}
function acSetPriority(a, priority) {
  if ((a.priority || "Normal") === priority) return;
  acChange(a.taskId, { do: "priority", priority }, { priority });
}
// A past date is allowed (it shows as overdue), with an Undo in case it was a slip
async function acRedate(a, dueDate) {
  const prev = a.dueDate || null;
  if ((dueDate || null) === prev) return;
  const ok = await acChange(a.taskId, { do: "redate", dueDate: dueDate || null }, { dueDate: dueDate || null });
  if (ok && dueDate && dueDate < acDates().today)
    showToast("That date is in the past, so it shows as overdue.", "info", {
      action: { label: "Undo", run: () => acChange(a.taskId, { do: "redate", dueDate: prev }, { dueDate: prev }) }
    });
}

// The ⋯ / right-click menu for an action
function acMenu(at, a) {
  const edit = a.canEdit, isOpen = a.status !== "Done";
  return pdMenu(at, [
    { label: "Open", hint: "click the text", run: () => acOpenPanel(a.taskId) },
    edit && { label: "Comment…", run: () => acAsk(a, "Comment on this action", "e.g. Supplier has confirmed delivery for next week", "Add comment", text => acChange(a.taskId, { do: "comment", text })) },
    { label: acState.open.has(a.taskId) ? "Hide history" : "Show history", run: () => acToggleHistory(a.taskId) },
    a.sourceMeetingId && { label: "Open the meeting", hint: mtUkDate(a.sourceMeetingDate), run: () => acOpenMeeting(a.sourceMeetingId) },
    "-",
    ...(edit && isOpen && a.status !== "WithOthers" ? [
      { heading: "Status" },
      ...AC_STATUS.filter(s => s[0] !== "Done").map(([v, t]) => ({ label: v === "Blocked" ? "Blocked…" : t, checked: a.status === v, run: () => acSetStatus(a, v) })),
      a.ownerUserId && { label: "Hand off…", run: () => acAskHandOff(a) }
    ] : []),
    ...(edit && a.status === "WithOthers" ? [
      { heading: `With ${a.withName || "someone"}` },
      { label: "Chased: still with them…", run: () => acAskChase(a, "still") },
      { label: `Back with ${a.ownerName}`, run: () => acAskChase(a, "back") },
      { label: "Change the hand-off…", run: () => acAskHandOff(a) }
    ] : []),
    "-",
    ...(edit && isOpen ? [{ heading: "Priority" }, ...["High", "Normal", "Low"].map(p => ({ label: p, checked: (a.priority || "Normal") === p, run: () => acSetPriority(a, p) }))] : []),
    "-",
    edit && isOpen && { label: "Mark done", run: () => acClose(a) },
    edit && !isOpen && { label: "Reopen", run: () => acSetStatus(a, "ToDo") }
  ], { label: `Action #${a.taskId}` });
}

function acToggleHistory(id) {
  const a = acFind(id);
  const rowEl = document.querySelector(`#acList .ac-row[data-ac-task="${id}"]`);
  if (!a) return;
  if (!rowEl) { acOpenPanel(id); return; }   // the board has no room for it: the panel shows it
  if (acState.open.has(id)) acState.open.delete(id);
  else { acState.open.add(id); acLoadHistory(id); }
  if (rowEl) rowEl.outerHTML = acRowHtml(a, acState.f.group !== "project");
}

function acOpenMeeting(id) {
  mtState.pendingId = Number(id);
  history.replaceState(null, "", `#meetings/${mtState.pendingId}`);
  navigateTo("meetings");
}

async function acLoadHistory(id) {
  try {
    acState.history.set(id, await apiRequest(`/api/actions/${id}/history`));
  } catch (e) {
    acState.history.set(id, [{ text: e.message, userName: "", createdAt: null, isSystem: true }]);
  }
  const row = document.querySelector(`#acList .ac-row[data-ac-task="${id}"]`);
  const a = acFind(id);
  if (row && a && acState.open.has(id)) row.outerHTML = acRowHtml(a, acState.f.group !== "project");
  if (acState.panelId === id) acRenderPanel(true);
}

// A small prompt for a comment or a blocked reason
function acAsk(a, title, placeholder, button, send) {
  const modal = mdModal(`
    <h3>${title}</h3>
    <p class="mt-muted">#${a.taskId} ${mtEsc(a.text)}</p>
    <form class="form-stack" data-ac-ask>
      <textarea name="text" rows="3" maxlength="2000" required placeholder="${placeholder}"></textarea>
      <div class="md-actions"><button type="submit" class="primary-btn">${button}</button><button type="button" class="secondary-btn" data-no>Cancel</button></div>
    </form>`);
  modal.querySelector("[data-no]").addEventListener("click", () => { mdCloseModal(); acDrawBody(); });
  modal.querySelector("[data-ac-ask]").addEventListener("submit", async ev => {
    ev.preventDefault();
    const text = ev.target.elements.text.value.trim();
    if (text && await send(text)) mdCloseModal();
  });
}

// `days` after a date, off the weekend (as HandOffRules.NextChase)
function acChaseFrom(ymd, days) {
  const [y, m, dd] = ymd.split("-").map(Number);
  const d = new Date(y, m - 1, dd + days);
  if (d.getDay() === 6) d.setDate(d.getDate() + 2);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return mtYmd(d);
}

// Hand an action off: its owner stays accountable, someone else does it, and the owner chases it
function acAskHandOff(a) {
  const today = acDates().today;
  const already = a.status === "WithOthers";
  const people = (mtState.lookups?.users || []).filter(u => u.userId !== a.ownerUserId);
  const modal = mdModal(`
    <h3>${already ? "Change the hand-off" : "Hand this off"}</h3>
    <p class="mt-muted">#${a.taskId} ${mtEsc(a.text)}. ${mtEsc(a.ownerName)} stays accountable and chases it; someone else does the work.</p>
    <form class="form-stack" data-ac-hand autocomplete="off">
      <label>Who has it?<input name="who" list="acHandPeople" maxlength="200" required value="${mtEsc(already ? a.withName || "" : "")}"
        placeholder="A colleague, or name and company, e.g. Dave (Acme Cranes)" /></label>
      <datalist id="acHandPeople">${people.map(p => `<option value="${mtEsc(p.name)}"></option>`).join("")}</datalist>
      <div class="ac-hand-grid">
        <label>Contacted on<input type="date" name="contacted" max="${today}" value="${already && a.handedOffAt ? a.handedOffAt : today}" /></label>
        <label>Chase every<select name="every"><option value="">Usual for ${mtEsc((a.priority || "Normal").toLowerCase())} priority (${AC_CHASE_DAYS[a.priority] || 7} days)</option>
          ${[1, 2, 3, 5, 7, 10, 14, 21, 28].map(n => `<option value="${n}">${n} day${n === 1 ? "" : "s"}</option>`).join("")}</select></label>
      </div>
      <div class="mt-muted" data-ac-hint></div>
      <label>Note (optional)<textarea name="note" rows="2" maxlength="2000" placeholder="e.g. Sent the spec, quote promised by Friday"></textarea></label>
      <div class="md-actions"><button type="submit" class="primary-btn">${already ? "Save" : "Hand off"}</button><button type="button" class="secondary-btn" data-no>Cancel</button></div>
    </form>`);
  const form = modal.querySelector("[data-ac-hand]");
  const hint = () => {
    const days = Number(form.elements.every.value) || AC_CHASE_DAYS[a.priority] || 7;
    let next = acChaseFrom(form.elements.contacted.value || today, days);
    if (next < today) next = acChaseFrom(today, 0);
    form.querySelector("[data-ac-hint]").textContent = `First chase ${mtUkDate(next)}.`;
  };
  form.addEventListener("change", hint);
  hint();
  modal.querySelector("[data-no]").addEventListener("click", () => { mdCloseModal(); acDrawBody(); });
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    const f = form.elements;
    const who = f.who.value.trim();
    if (!who) return;
    const person = people.find(p => p.name.toLowerCase() === who.toLowerCase());
    const ok = await acChange(a.taskId, {
      do: "handoff", withUserId: person ? person.userId : null, withName: person ? null : who,
      contactedOn: f.contacted.value || null, chaseEveryDays: Number(f.every.value) || null, text: f.note.value.trim() || null
    });
    if (ok) mdCloseModal();
  });
}

// A chase: still with them (note, and when to chase next), or back with the owner
function acAskChase(a, outcome) {
  const today = acDates().today;
  const usual = acChaseFrom(today, AC_CHASE_DAYS[a.priority] || 7);
  const modal = mdModal(`
    <h3>${outcome === "still" ? `Chased ${mtEsc(a.withName || "them")}` : `Back with ${mtEsc(a.ownerName)}`}</h3>
    <p class="mt-muted">#${a.taskId} ${mtEsc(a.text)}${outcome === "still" ? ` · chased ${a.chaseCount || 0}× so far` : ""}</p>
    <form class="form-stack" data-ac-chaseform>
      <label>What did they say? (optional)<textarea name="note" rows="3" maxlength="1800" placeholder="${outcome === "still" ? "e.g. Rang Dave: delivery now Thursday" : "e.g. Quote received, reviewing it"}"></textarea></label>
      ${outcome === "still" ? `<label>Chase again<input type="date" name="next" min="${today}" value="${usual}" /></label>` : ""}
      <div class="md-actions"><button type="submit" class="primary-btn">${outcome === "still" ? "Save chase" : "Bring it back"}</button><button type="button" class="secondary-btn" data-no>Cancel</button></div>
    </form>`);
  modal.querySelector("[data-no]").addEventListener("click", mdCloseModal);
  modal.querySelector("[data-ac-chaseform]").addEventListener("submit", async ev => {
    ev.preventDefault();
    const f = ev.target.elements;
    if (await acChange(a.taskId, { do: "chase", outcome, text: f.note.value.trim() || null, nextChase: f.next?.value || null })) mdCloseModal();
  });
}

function acAddAction(projectId) {
  const lk = mtState.lookups || { users: [], projects: [] };
  const me = acState.data.me;
  const pick = projectId ?? (acState.f.project && acState.f.project !== "general" ? Number(acState.f.project) : null);
  const modal = mdModal(`
    <h3>Add an action</h3>
    <form class="form-stack" data-ac-new>
      <label>Project<select name="projectId" required><option value="">— Project —</option>${lk.projects.map(p =>
        `<option value="${p.projectId}" ${p.projectId === pick ? "selected" : ""}>${mtEsc(p.name)}</option>`).join("")}</select></label>
      <label>Action<input name="text" maxlength="200" required placeholder="e.g. Get a quote for the new rollers" /></label>
      <label>Owner<select name="ownerUserId">${lk.users.filter(u => u.hasMyTasks || u.userId === me).map(u =>
        `<option value="${u.userId}" ${u.userId === me ? "selected" : ""}>${mtEsc(u.name)}${u.userId === me ? " (me)" : ""}</option>`).join("")}</select></label>
      <label>Due<input type="date" name="dueDate" /></label>
      <label>Priority<select name="priority"><option>High</option><option selected>Normal</option><option>Low</option></select></label>
      <label>Notes<textarea name="notes" rows="2" maxlength="20000" placeholder="Optional"></textarea></label>
      <p class="mt-muted">It goes on the owner's My Day. Giving it to someone else needs a manager or the project's manager; they can accept it or push it back.</p>
      <div class="md-actions"><button type="submit" class="primary-btn">Add action</button><button type="button" class="secondary-btn" data-no>Cancel</button></div>
    </form>`);
  modal.querySelector("[data-no]").addEventListener("click", mdCloseModal);
  modal.querySelector("[data-ac-new]").addEventListener("submit", async ev => {
    ev.preventDefault();
    const el = ev.target.elements;
    const btn = ev.target.querySelector("[type=submit]");
    btn.disabled = true;
    try {
      const r = await apiRequest("/api/actions", { method: "POST", body: JSON.stringify({
        projectId: Number(el.projectId.value) || null, text: el.text.value, notes: el.notes.value || null,
        ownerUserId: Number(el.ownerUserId.value) || null, dueDate: el.dueDate.value || null, priority: el.priority.value
      }) });
      acState.data.actions.push(r.action);
      if (!acProject(r.action.projectId)) {
        const p = lk.projects.find(x => x.projectId === r.action.projectId);
        acState.data.projects.push({ projectId: r.action.projectId, name: p?.name || "Project", isOpen: true, managerName: null });
        acState.data.projects.sort((a, b) => a.name.localeCompare(b.name));
        acDraw();
      } else acDrawBody();
      mdCloseModal();
      showToast(r.message, "success");
    } catch (e) {
      showToast(e.message, "error");
      btn.disabled = false;
    }
  });
}

// What's showing, as a plain table in a new window to print or save as PDF
function acPrint() {
  const d = acDates();
  const f = acState.f;
  const rows = acBase().filter(a => acMatches(a, d));
  const groups = acGroups(rows, d);
  const showProject = f.group !== "project";
  const bits = [
    f.project === "general" ? "General / team meetings" : f.project ? acProject(Number(f.project))?.name : "All projects",
    f.owner === "me" ? "my actions" : f.owner === "chase" ? "to chase by hand" : f.owner ? rows[0]?.ownerName : "",
    AC_STATUS_FILTERS.find(s => s[0] === f.status)?.[1].toLowerCase(),
    f.due ? AC_DUE_FILTERS.find(s => s[0] === f.due)?.[1].toLowerCase() : "",
    f.q ? `matching "${f.q}"` : ""
  ].filter(Boolean).join(" · ");
  const w = window.open("", "_blank");
  if (!w) { showToast("Allow pop-ups for this site to print.", "error"); return; }
  const label = s => s === "WithOthers" ? "With others" : AC_STATUS.find(x => x[0] === s)?.[1] || s;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Actions · ${mtEsc(bits)}</title>
    <style>
      body { font: 12px/1.4 "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 24px; }
      h1 { font-size: 18px; margin: 0 0 2px; } .sub { color: #64748b; margin-bottom: 16px; }
      h2 { font-size: 14px; margin: 18px 0 6px; } h2 span { color: #64748b; font-weight: 400; font-size: 12px; }
      table { width: 100%; border-collapse: collapse; page-break-inside: auto; } tr { page-break-inside: avoid; }
      th, td { border-bottom: 1px solid #e2e8f0; padding: 5px 6px; text-align: left; vertical-align: top; }
      th { font-size: 11px; color: #64748b; text-transform: uppercase; }
      .late { color: #b91c1c; font-weight: 700; } .note { color: #64748b; font-style: italic; }
      .done td { color: #94a3b8; }
    </style></head><body>
    <h1>Actions</h1><div class="sub">${mtEsc(bits)} · ${rows.length} action${rows.length === 1 ? "" : "s"} · printed ${mtUkDate(d.today)}</div>
    ${groups.map(g => `<h2>${mtEsc(g.title)} <span>${mtEsc(g.sub)}</span></h2>
      <table><thead><tr><th style="width:5%">#</th><th>Action</th>${showProject ? "<th>Project</th>" : ""}<th style="width:16%">Owner</th><th style="width:10%">Due</th><th style="width:10%">Status</th><th style="width:20%">From</th></tr></thead><tbody>
      ${g.rows.map(a => `<tr class="${a.status === "Done" ? "done" : ""}"><td>${a.taskId}</td>
        <td>${mtEsc(a.text)}${a.status === "Blocked" && a.blockedReason ? `<div class="note">Blocked: ${mtEsc(a.blockedReason)}</div>` : a.latestComment ? `<div class="note">${mtEsc(a.latestComment)}</div>` : ""}</td>
        ${showProject ? `<td>${mtEsc(a.projectId != null ? acProject(a.projectId)?.name : "General")}</td>` : ""}
        <td>${mtEsc(a.ownerName)}${a.status === "WithOthers" ? `<div class="note">with ${mtEsc(a.withName || "someone")}${a.nextChaseDate ? `, chase ${mtUkDate(a.nextChaseDate)}` : ""}${a.chaseCount ? `, chased ${a.chaseCount}×` : ""}</div>` : ""}${a.priority === "High" ? `<div class="late">High priority</div>` : ""}</td><td class="${a.overdue ? "late" : ""}">${a.dueDate ? mtUkDate(a.dueDate) : "–"}${a.overdue ? " (overdue)" : ""}</td>
        <td>${label(a.status)}</td><td>${a.sourceMeetingId ? `${mtEsc(a.sourceMeetingTitle)}, ${mtUkDate(a.sourceMeetingDate)}` : `Task, ${mtUkDate(a.sourceMeetingDate)}`}</td></tr>`).join("")}
      </tbody></table>`).join("") || "<p>No actions match.</p>"}
    <script>window.onload = () => window.print();<\/script></body></html>`);
  w.document.close();
}

// ── Board (Phase 2): one column per status; drag a card to change it ────────

const AC_BOARD = [
  { key: "ToDo", label: "To do", tone: "slate" }, { key: "InProgress", label: "In progress", tone: "blue" },
  { key: "Blocked", label: "Blocked", tone: "amber" }, { key: "WithOthers", label: "With others", tone: "violet" },
  { key: "Done", label: "Done", tone: "green" }
];

function acCardHtml(a) {
  const p = a.projectId != null ? acProject(a.projectId) : null;
  return `
    <article class="ac-card pd-row-host ${a.overdue ? "ac-card-late" : ""} ${acState.sel.has(a.taskId) ? "pd-selected" : ""} ${acState.panelId === a.taskId ? "pd-row-open" : ""}"
      data-ac-task="${a.taskId}" data-ac-card ${a.canEdit ? `draggable="true"` : ""}>
      <div class="ac-card-top">${acSelBox(a)}<span class="ac-id">#${a.taskId}</span>${acPriorityTag(a)}
        ${a.overdue ? `<span class="mt-tag mt-tag-bad">Overdue</span>` : ""}<span class="ac-card-tools">${acToolsHtml(a, false)}</span></div>
      <button type="button" class="ac-open ac-card-title" data-ac-open aria-haspopup="dialog">${mtEsc(a.text)}</button>
      ${a.status === "WithOthers" ? `<div class="ac-with ${a.chaseDue ? "ac-with-due" : ""}">With <b>${mtEsc(a.withName || "someone")}</b>${a.chaseDue ? " · chase due" : ""}</div>` : ""}
      ${a.canEdit && a.status === "WithOthers" && a.chaseDue ? `<div><button type="button" class="secondary-btn ac-chase-now ac-card-chase" data-ac-chase="still">Chase…</button></div>` : ""}
      ${a.status === "Blocked" && a.blockedReason ? `<div class="mt-pa-blocked">${mtEsc(a.blockedReason)}</div>` : ""}
      <div class="ac-card-foot"><span>${mtEsc(p ? p.name : a.projectId == null ? "General" : "")}</span>
        <span>${mtEsc(a.ownerName)}</span>
        <span class="${a.overdue ? "ac-late" : ""}">${a.dueDate ? mtUkDate(a.dueDate) : "No date"}</span></div>
    </article>`;
}

function acBoardHtml(rows) {
  const done = acState.f.status === "all" || acState.f.status === "Done";
  return `<div class="ac-board">${AC_BOARD.map(c => {
    const cards = rows.filter(a => a.status === c.key).sort(acSort);
    const hint = c.key === "Done" && !done ? "Drop here to mark done" : c.key === "WithOthers" ? "Drop here to hand off" : "Nothing here.";
    return `<section class="ac-col md-tone-${c.tone}" data-ac-col="${c.key}">
      <header class="ac-col-head"><span>${c.label}</span><span class="md-count">${cards.length}</span></header>
      <div class="ac-col-body">${cards.map(acCardHtml).join("") || `<div class="ac-col-empty">${hint}</div>`}</div>
    </section>`;
  }).join("")}</div>`;
}

// A card dropped on a column: Blocked asks why, With others asks who has it, Done closes it
function acMoveTo(a, status) {
  if (a.status === status) return;
  if (!a.canEdit) { showToast("You can't change this one.", "info"); return; }
  if (status === "WithOthers") {
    if (!a.ownerUserId) { showToast("Only an action owned by someone in PD can be handed off.", "info"); return; }
    acAskHandOff(a);
    return;
  }
  acSetStatus(a, status);
}

// ── Picking several (Phase 2) ───────────────────────────────────────────────

function acSelToggle(id, shift) {
  if (shift && acState.selLast != null) {
    const on = !acState.sel.has(id) || acState.sel.has(acState.selLast);
    pdRange(acState.shownIds, acState.selLast, id).forEach(x => { if (acFind(x)?.canEdit) on ? acState.sel.add(x) : acState.sel.delete(x); });
  } else if (acState.sel.has(id)) acState.sel.delete(id);
  else acState.sel.add(id);
  acState.selLast = id;
  acSelSync();
}
function acSelClear() {
  acState.sel.clear();
  acState.selLast = null;
  acSelSync();
}
function acSelected() {
  return [...acState.sel].map(acFind).filter(a => a && a.canEdit);
}

function acSelSync() {
  const shown = new Set(acState.shownIds);
  const page = document.getElementById("actionsContent");
  [...acState.sel].forEach(id => { if (!shown.has(id) || !acFind(id)?.canEdit) acState.sel.delete(id); });
  document.querySelectorAll("#acList [data-ac-sel]").forEach(b => {
    const on = acState.sel.has(Number(b.dataset.acSel));
    b.checked = on;
    b.closest("[data-ac-task]")?.classList.toggle("pd-selected", on);
  });
  const users = (mtState.lookups?.users || []).filter(u => u.hasMyTasks || u.userId === acState.data?.me);
  pdSelectionBar(page && page.offsetParent !== null ? acState.sel.size : 0, [
    { label: "Status ▾", run: b => pdMenu(b, AC_STATUS.map(([v, t]) => ({ label: v === "Blocked" ? "Blocked…" : t, run: () => v === "Blocked" ? acAskBulkBlocked() : acBulkStatus(v) }))) },
    { label: "Priority ▾", run: b => pdMenu(b, ["High", "Normal", "Low"].map(p => ({ label: p, run: () => acBulkField("priority", p) }))) },
    { label: "Due date ▾", run: b => pdDatePick(b, null, v => acBulkField("dueDate", v)) },
    { label: "Owner ▾", run: b => pdMenu(b, [{ heading: "Give them to" }, ...users.map(u => ({ label: u.userId === acState.data.me ? `${u.name} (me)` : u.name, run: () => acBulkOwner(u.userId, u.name) }))]) },
    { label: "✓ Done", run: () => acBulkStatus("Done") }
  ], acSelClear);
}

// Run the same kind of change on several actions: items [{ id, body, local }]; undoOf(okIds, was) gives
// the items that put them back, for the Undo on the toast. Without `local` an item waits for the server.
function acBulkRun(items, message, undoOf = null) {
  if (!items.length) { showToast("Nothing to change: those are already like that.", "info"); return; }
  const byId = new Map(items.map(i => [i.id, i]));
  const was = new Map();
  const idx = id => acState.data.actions.findIndex(a => a.taskId === id);
  const p = pdBulk({
    ids: items.map(i => i.id),
    apply: id => {
      const a = acFind(id), it = byId.get(id);
      if (!a) return;
      was.set(id, { ...a });
      if (it.local) { Object.assign(a, it.local); a.overdue = a.status !== "Done" && !!a.dueDate && a.dueDate < acDates().today; }
    },
    revert: id => { const i = idx(id); if (i >= 0 && was.has(id)) acState.data.actions[i] = was.get(id); },
    save: id => apiRequest(`/api/actions/${id}`, { method: "POST", body: JSON.stringify(byId.get(id).body) }).then(r => {
      const i = idx(id);
      if (i >= 0 && r?.action) acState.data.actions[i] = r.action;
      acState.history.delete(id);
      return r;
    }),
    done: () => acDrawBody(),
    message,
    undo: undoOf ? ok => { const back = undoOf(ok, was); if (back.length) acBulkRun(back, n => `Put ${n} back`); } : null
  });
  acDrawBody();
  return p;
}

const acPlural = n => `${n} action${n === 1 ? "" : "s"}`;

// Undo puts each status back, except hand-offs (only a hand-off sets that)
function acBulkStatus(status, text = null) {
  const list = acSelected().filter(a => a.status !== status);
  const now = new Date().toISOString().slice(0, 19);
  const item = (a, s, t) => s === "Done"
    ? { id: a.taskId, body: { do: "close" }, local: { status: "Done", completedAt: now } }
    : { id: a.taskId, body: { do: "status", status: s, text: t }, local: { status: s, blockedReason: s === "Blocked" ? t : null, completedAt: null } };
  return acBulkRun(list.map(a => item(a, status, text)),
    n => `${acPlural(n)} ${status === "Done" ? "done" : `now ${(AC_STATUS.find(s => s[0] === status)?.[1] || status).toLowerCase()}`}`,
    (ok, was) => ok.map(id => was.get(id)).filter(w => w && w.status !== "WithOthers")
      .map(w => item(w, w.status, w.status === "Blocked" ? w.blockedReason : null)));
}
function acAskBulkBlocked() {
  const n = acSelected().length;
  const modal = mdModal(`
    <h3>What are ${n === 1 ? "it" : `these ${n}`} blocked by?</h3>
    <form class="form-stack" data-ac-ask>
      <textarea name="text" rows="3" maxlength="2000" required placeholder="e.g. Waiting for the shutdown dates"></textarea>
      <div class="md-actions"><button type="submit" class="primary-btn">Mark blocked</button><button type="button" class="secondary-btn" data-no>Cancel</button></div>
    </form>`);
  modal.querySelector("[data-no]").addEventListener("click", mdCloseModal);
  modal.querySelector("[data-ac-ask]").addEventListener("submit", ev => {
    ev.preventDefault();
    const text = ev.target.elements.text.value.trim();
    if (!text) return;
    mdCloseModal();
    acBulkStatus("Blocked", text);
  });
}
// Priority or due date on every picked open action
function acBulkField(key, value) {
  const verb = key === "priority" ? "priority" : "redate";
  const list = acSelected().filter(a => a.status !== "Done" && (key === "priority" ? (a.priority || "Normal") !== value : (a.dueDate || null) !== (value || null)));
  const item = (id, v) => ({ id, body: key === "priority" ? { do: verb, priority: v } : { do: verb, dueDate: v }, local: { [key]: v } });
  return acBulkRun(list.map(a => item(a.taskId, value)),
    n => `${acPlural(n)}: ${key === "priority" ? `${value.toLowerCase()} priority` : value ? `due ${mtUkDate(value)}` : "no due date"}`,
    (ok, was) => ok.map(id => item(id, was.get(id)?.[key] ?? (key === "priority" ? "Normal" : null))));
}
// A new owner for each: waits for the server (someone else is asked to accept it)
function acBulkOwner(userId, name) {
  const list = acSelected().filter(a => a.ownerUserId !== userId);
  return acBulkRun(list.map(a => ({ id: a.taskId, body: { do: "reassign", ownerUserId: userId } })), n => `${acPlural(n)} given to ${name}`);
}

// ── Side panel (Phase 2) ────────────────────────────────────────────────────
// Click an action's text to open it on the right: every field to change where it sits, who has it,
// and its activity (comments and changes) with a box to add a comment. The list stays usable.

function acOpenPanel(id) {
  const a = acFind(id);
  if (!a) return;
  acState.panelId = id;
  let el = document.getElementById("acPanel");
  if (!el) {
    el = document.createElement("aside");
    el.id = "acPanel";
    el.className = "pd-panel ac-panel";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-labelledby", "acPanelTitle");
    el.addEventListener("click", e => {
      if (e.target.closest("[data-acp-close]")) { acClosePanel(); return; }
      const full = e.target.closest("[data-acp-full]");
      if (full) { acOpenInMyWork(Number(full.dataset.acpFull)); return; }
      acRowClick(e);
    });
    el.addEventListener("change", e => acRowChange(e.target));
    el.addEventListener("submit", async e => {
      if (!e.target.matches("[data-acp-comment]")) return;
      e.preventDefault();
      const box = e.target.elements.text;
      const text = box.value.trim();
      if (!text) return;
      const id = acState.panelId;
      box.value = "";
      if (!(await acChange(id, { do: "comment", text }))) {
        const again = document.querySelector("#acPanel [data-acp-comment] textarea");
        if (again && !again.value) again.value = text;   // not saved: keep what was typed
      }
      acLoadHistory(id);
    });
    el.addEventListener("contextmenu", e => {
      if (e.target.closest("a, input, select, textarea") || String(window.getSelection()).trim()) return;
      const x = acFind(acState.panelId);
      if (!x) return;
      e.preventDefault();
      acMenu({ x: e.clientX, y: e.clientY }, x);
    });
    document.body.appendChild(el);
  }
  el.dataset.acTask = id;
  acRenderPanel(true);
  document.querySelectorAll("#acList .pd-row-open").forEach(r => r.classList.remove("pd-row-open"));
  document.querySelectorAll(`#acList [data-ac-task="${id}"]`).forEach(r => r.classList.add("pd-row-open"));
  if (!acState.history.has(id)) acLoadHistory(id);
  el.querySelector(".pd-panel-x")?.focus();
}

function acClosePanel() {
  const id = acState.panelId;
  acState.panelId = null;
  document.getElementById("acPanel")?.remove();
  document.querySelectorAll("#acList .pd-row-open").forEach(r => r.classList.remove("pd-row-open"));
  if (id != null) document.querySelector(`#acList [data-ac-task="${id}"] [data-ac-open]`)?.focus();
}

// Redraw the panel when its action (or history) changed; a comment being typed is kept
function acRenderPanel(force = false) {
  const el = document.getElementById("acPanel");
  if (!el || acState.panelId == null) return;
  const a = acFind(acState.panelId);
  if (!a) { acClosePanel(); return; }
  const hist = acState.history.get(a.taskId);
  const sig = JSON.stringify(a) + (hist ? hist.length : "-");
  if (!force && sig === el.dataset.sig) return;
  el.dataset.sig = sig;
  const typed = el.querySelector("[data-acp-comment] textarea")?.value || "";
  const scroll = el.querySelector(".pd-panel-body")?.scrollTop || 0;
  el.dataset.acTask = a.taskId;
  el.innerHTML = acPanelHtml(a);
  const box = el.querySelector("[data-acp-comment] textarea");
  if (box) box.value = typed;
  const body = el.querySelector(".pd-panel-body");
  if (body) body.scrollTop = scroll;
}

function acPanelHtml(a) {
  const p = a.projectId != null ? acProject(a.projectId) : null;
  const hist = acState.history.get(a.taskId);
  const field = (label, html) => `<div class="ac-pf"><span class="ac-pf-label">${label}</span><div class="ac-pf-value">${html}</div></div>`;
  const priority = a.canEdit && a.status !== "Done"
    ? `<select data-acp-priority aria-label="Priority">${["High", "Normal", "Low"].map(x => `<option ${x === (a.priority || "Normal") ? "selected" : ""}>${x}</option>`).join("")}</select>`
    : `<span class="ac-ro">${mtEsc(a.priority || "Normal")}</span>`;
  const hours = a.estHours != null || a.loggedHours > 0
    ? `${a.loggedHours > 0 ? `${mtH(a.loggedHours)} logged` : "None logged"}${a.estHours != null ? ` of ${mtH(a.estHours)} estimated` : ""}${a.estimateState === "Overrunning" ? ` <span class="mt-tag mt-tag-warn">overrunning</span>` : ""}` : "";
  return `
    <header class="pd-panel-head">
      <div class="pd-panel-titles">
        <div class="ac-panel-where"><span class="ac-id">#${a.taskId}</span> ${mtEsc(p ? p.name : a.projectId == null ? "General / team meetings" : "")}</div>
        <h3 id="acPanelTitle">${mtEsc(a.text)}</h3>
        <div class="ac-panel-tags">${a.overdue ? `<span class="mt-tag mt-tag-bad">Overdue</span>` : ""}${acPriorityTag(a)}
          ${acChase(a) ? `<span class="mt-tag mt-tag-warn" title="Owned outside PD or without My Tasks, so it's on nobody's My Day">not on My Day</span>` : ""}</div>
      </div>
      <button type="button" class="pd-panel-x" data-acp-close aria-label="Close (Esc)">×</button>
    </header>
    <div class="pd-panel-bar"><div class="ac-cell">${acStatusCell(a)}</div><span class="ac-panel-tools">${acToolsHtml(a)}</span></div>
    <div class="pd-panel-body">
      ${a.status === "Blocked" && a.blockedReason ? `<div class="mt-pa-blocked">Blocked: ${mtEsc(a.blockedReason)}</div>` : ""}
      ${a.status === "WithOthers" ? `<div class="ac-panel-with">
          <div>With <b>${mtEsc(a.withName || "someone")}</b>${a.handedOffAt ? ` since ${mtUkDate(a.handedOffAt)}` : ""}</div>
          <div class="${a.chaseDue ? "ac-with-due" : "mt-muted"}">${a.chaseDue ? "Chase due now" : a.nextChaseDate ? `Next chase ${mtUkDate(a.nextChaseDate)}` : "No chase date"}${a.chaseCount ? ` · chased ${a.chaseCount}×` : ""}</div>
          ${a.canEdit ? `<div class="ac-panel-with-btns"><button type="button" class="secondary-btn" data-ac-chase="still">Chased…</button>
            <button type="button" class="ac-ghost" data-ac-chase="back">Back with ${mtEsc(a.ownerName)}</button></div>` : ""}
        </div>` : ""}
      <div class="ac-pfields">
        ${field("Owner", `<div class="ac-cell">${acOwnerCell(a)}</div>`)}
        ${field("Due", `<div class="ac-cell">${acDueCell(a)}</div>`)}
        ${field("Priority", `<div class="ac-cell">${priority}</div>`)}
        ${field("From", a.sourceMeetingId
          ? `<a href="#meetings/${a.sourceMeetingId}" data-ac-meeting="${a.sourceMeetingId}">${mtEsc(a.sourceMeetingTitle)}</a>, ${mtUkDate(a.sourceMeetingDate)}`
          : `Task added ${mtUkDate(a.sourceMeetingDate)}`)}
        ${hours ? field("Hours", hours) : ""}
        ${a.status === "Done" && a.completedAt ? field("Done", mtUkDate(a.completedAt)) : ""}
      </div>
      ${a.ownerUserId === acState.data.me ? `<button type="button" class="ac-ghost ac-full" data-acp-full="${a.taskId}">Open the whole task in My Work →</button>` : ""}
      <h4 class="ac-panel-h">Activity</h4>
      ${a.canEdit ? `<form class="ac-panel-comment" data-acp-comment>
          <textarea name="text" rows="2" maxlength="2000" placeholder="Add a comment… e.g. Supplier confirmed delivery for next week"></textarea>
          <button type="submit" class="secondary-btn">Add comment</button></form>` : ""}
      ${!hist ? `<div class="mt-muted">Loading…</div>` : !hist.length ? `<div class="mt-muted">Nothing recorded yet.</div>`
        : `<ol class="ac-activity">${[...hist].reverse().map(h => `
          <li class="${h.isSystem ? "ac-h-system" : ""}"><span class="ac-h-when">${mtStamp(h.createdAt)} · ${mtEsc(h.userName)}</span>
            <span>${mtEsc(h.text)}</span></li>`).join("")}</ol>`}
    </div>`;
}

// Your own task: open it in My Work's panel for notes, time, files and the rest
function acOpenInMyWork(id) {
  acClosePanel();
  if (typeof mdState !== "undefined") { mdState.openId = id; mdState.tab = "details"; mdState.detail = null; mdState.panelDirty = false; }
  history.replaceState(null, "", "#myDay");
  navigateTo("myDay");
}

// Esc closes the panel, then clears the picks; leaving the page does both
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || document.getElementById("mdModal") || document.getElementById("pdMenu")) return;
  if (!document.getElementById("actionsContent")?.offsetParent) return;
  if (acState.panelId != null) acClosePanel();
  else if (acState.sel.size) acSelClear();
});
document.addEventListener("pd:page", e => {
  if (e.detail === "actions") return;
  if (acState.panelId != null) acClosePanel();
  acState.sel.clear();
  acState.selLast = null;
});

// ── Events ──────────────────────────────────────────────────────────────────

function acBind(host) {
  let typing;
  host.oninput = e => {
    if (e.target.dataset.ac !== "q") return;
    clearTimeout(typing);
    typing = setTimeout(() => { acState.f.q = e.target.value; acDrawBody(); }, 200);
  };

  host.onchange = async e => {
    const el = e.target;
    const k = el.dataset.ac;
    if (k && k !== "q") {
      acState.f[k] = k === "closed" ? el.checked : el.value;
      if (k === "project" || k === "owner") acSetHash();
      if (acNeedsDone() && !acState.withDone) {
        document.getElementById("acList").innerHTML = pdSkeleton(4);
        try { await acFetch(); } catch (err) { showToast(err.message, "error"); }
      }
      if (k === "closed") acDraw(); else acDrawBody();
      return;
    }
    await acRowChange(el);
  };

  host.onclick = e => {
    const t = e.target;
    const tile = t.closest("[data-ac-tile]");
    if (tile) {
      const f = acState.f;
      const k = tile.dataset.acTile;
      if (f.owner === "chase" && k !== "chase") f.owner = "";
      if (k === "open")    Object.assign(f, { status: "open", due: "" });
      if (k === "overdue") Object.assign(f, { status: "open", due: f.due === "overdue" ? "" : "overdue" });
      if (k === "week")    Object.assign(f, { status: "open", due: f.due === "week" ? "" : "week" });
      if (k === "blocked") Object.assign(f, { status: f.status === "Blocked" ? "open" : "Blocked", due: "" });
      if (k === "with")    Object.assign(f, { status: f.status === "WithOthers" ? "open" : "WithOthers", due: "" });
      if (k === "chasedue") Object.assign(f, { status: f.status === "chase" ? "open" : "chase", due: "" });
      if (k === "chase")   Object.assign(f, { owner: f.owner === "chase" ? "" : "chase", status: "open", due: "" });
      acDraw();
      return;
    }
    if (t.closest("[data-ac-reset]")) {
      Object.assign(acState.f, { project: "", owner: "", status: "open", due: "", from: "", q: "", closed: false });
      acSetHash();
      acDraw();
      return;
    }
    const view = t.closest("[data-ac-view]");
    if (view) {
      acState.view = view.dataset.acView;
      try { localStorage.setItem(AC_VIEW_KEY, acState.view); } catch { /* not kept */ }
      acDraw();
      return;
    }
    if (t.closest("[data-ac-print]")) { acPrint(); return; }
    const add = t.closest("[data-ac-add]");
    if (add) { acAddAction(add.dataset.acAdd ? Number(add.dataset.acAdd) : null); return; }
    const fold = t.closest("[data-ac-fold]");
    if (fold) {
      const key = fold.closest("[data-ac-group]").dataset.acGroup;
      acState.collapsed.has(key) ? acState.collapsed.delete(key) : acState.collapsed.add(key);
      acDrawBody();
      return;
    }
    acRowClick(e);
  };

  // Right-click a row or card: the same menu as ⋯ (not on its boxes or links, or with text selected)
  host.oncontextmenu = e => {
    const rowEl = e.target.closest("[data-ac-task]");
    if (!rowEl || e.target.closest("a, input, select, textarea") || String(window.getSelection()).trim()) return;
    const a = acFind(Number(rowEl.dataset.acTask));
    if (!a) return;
    e.preventDefault();
    acMenu({ x: e.clientX, y: e.clientY }, a);
  };

  // Board: drag a card to another column to change its status
  const cardType = "text/x-pd-action";
  host.ondragstart = e => {
    const card = e.target.closest?.("[data-ac-card]");
    if (!card) return;
    e.dataTransfer.setData(cardType, card.dataset.acTask);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("ac-dragging");
  };
  host.ondragend = e => {
    e.target.closest?.("[data-ac-card]")?.classList.remove("ac-dragging");
    host.querySelectorAll(".ac-col-over").forEach(c => c.classList.remove("ac-col-over"));
  };
  host.ondragover = e => {
    const col = e.target.closest?.("[data-ac-col]");
    if (!col || ![...e.dataTransfer.types].includes(cardType)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    host.querySelectorAll(".ac-col-over").forEach(c => c !== col && c.classList.remove("ac-col-over"));
    col.classList.add("ac-col-over");
  };
  host.ondrop = e => {
    const col = e.target.closest?.("[data-ac-col]");
    const id = Number(e.dataTransfer?.getData(cardType));
    if (!col || !id) return;
    e.preventDefault();
    col.classList.remove("ac-col-over");
    const a = acFind(id);
    if (a) acMoveTo(a, col.dataset.acCol);
  };

  // Picking: the tick box (Shift for a run), or Ctrl-, Cmd- or Shift-click on a plain part of a row
  host.addEventListener("click", e => {
    const box = e.target.closest?.("[data-ac-sel]");
    if (box) { e.stopPropagation(); acSelToggle(Number(box.dataset.acSel), e.shiftKey); return; }
    if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;
    const row = e.target.closest?.("#acList [data-ac-task]");
    if (!row || e.target.closest("button, a, input, select, textarea, label")) return;
    const id = Number(row.dataset.acTask);
    if (!acFind(id)?.canEdit) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    acSelToggle(id, e.shiftKey);
  }, true);
}

// A change to an owner, due date or status box, in a row or in the side panel
async function acRowChange(el) {
    const rowEl = el.closest("[data-ac-task]");
    if (!rowEl) return;
    const id = Number(rowEl.dataset.acTask);
    const a = acFind(id);
    if (!a) return;
    if (el.matches("[data-acp-priority]")) { acSetPriority(a, el.value); return; }
    if (el.matches("[data-ac-status]")) {
      if (el.value === "WithOthers") { acAskHandOff(a); acDrawBody(); }
      else acSetStatus(a, el.value);
    } else if (el.matches("[data-ac-due]")) {
      acRedate(a, el.value || null);
    } else if (el.matches("[data-ac-owner]")) {
      const box = rowEl.querySelector("[data-ac-external]");
      box.classList.toggle("hidden", el.value !== "ext");
      if (el.value === "ext") box.focus();
      // A new owner waits for the server: its message says what happens next (they accept it, or it's on nobody's My Day)
      else if (el.value) await acChange(id, { do: "reassign", ownerUserId: Number(el.value) });
    } else if (el.matches("[data-ac-external]") && el.value.trim()) {
      await acChange(id, { do: "reassign", externalOwnerName: el.value });
    }
}

// A click on a row, a board card or the side panel: open it, its menus, chase, done
function acRowClick(e) {
  const t = e.target;
  const meeting = t.closest("[data-ac-meeting]");
  if (meeting) {
    e.preventDefault();
    acOpenMeeting(meeting.dataset.acMeeting);
    return;
  }
  const rowEl = t.closest("[data-ac-task]");
  if (!rowEl) return;
  const id = Number(rowEl.dataset.acTask);
  const a = acFind(id);
  if (!a) return;
  if (t.closest("[data-ac-open]")) acOpenPanel(id);
  else if (t.closest("[data-ac-menu]")) acMenu(t.closest("[data-ac-menu]"), a);
  else if (t.closest("[data-ac-prio]")) {
    const at = t.closest("[data-ac-prio]");
    pdMenu(at, [{ heading: "Priority" }, ...["High", "Normal", "Low"].map(p => ({ label: p, checked: (a.priority || "Normal") === p, run: () => acSetPriority(a, p) }))]);
  }
  else if (t.closest("[data-ac-chase]")) acAskChase(a, t.closest("[data-ac-chase]").dataset.acChase);
  else if (t.closest("[data-ac-close]")) acClose(a);
}

const actionsModule = {
  // False when it last said "not enabled", so features.js loads it again after sign-in
  shown: false,
  async load() {
    const host = document.getElementById("actionsContent");
    this.shown = true;
    await featuresReady();
    if (!hasFeature("Meetings")) {
      host.innerHTML = featureNotEnabledHtml("Meetings");
      this.shown = false;
      return;
    }
    if (!acState.data) host.innerHTML = pdSkeleton(6);
    try {
      await Promise.all([acFetch(), mtLoadLookups()]);
    } catch (e) {
      host.innerHTML = `<div class="card"><h3>Actions failed to load</h3><p>${mtEsc(e.message)}</p></div>`;
      return;
    }
    acState.history.clear();
    acBind(host);
    acDraw();
  }
};

window.actionsModule = actionsModule;
window.actionsOpenProject = actionsOpenProject;
