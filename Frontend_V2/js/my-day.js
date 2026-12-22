// ============================================================
// MY DAY — personal task list (My Tasks feature). Quick-add at the top, then the tasks as a
// board, list or table, grouped by progress, due date or project (drag cards between board
// columns). Marking a task done offers to log its hours to the timesheet. Tasks can repeat
// on a schedule; the API makes a copy for each scheduled date.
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
  view: "mine",        // mine | assigned | repeats
  layout: { view: "board", group: "status", sort: "due", search: "" },   // board | list | table (remembered)
  repeats: null,       // /api/tasks/repeats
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
  { key: "chase",   label: "Chases due", tone: "red" },
  { key: "overdue", label: "Overdue",   tone: "red" },
  { key: "today",   label: "Today",     tone: "blue" },
  { key: "week",    label: "This week", tone: "slate" },
  { key: "later",   label: "Later",     tone: "slate" },
  { key: "noDate",  label: "No date",   tone: "slate" },
  { key: "blocked", label: "Blocked",   tone: "amber" },
  { key: "withOthers", label: "With others", tone: "violet" }
];

// ── Priority, handing off and chasing ────────────────────────────────────────
// A task handed off stays yours (you're accountable) but someone else does the work: status
// WithOthers, who has it, and when to chase next (from the priority unless set). Chasing records
// the chase and moves the next one on, brings it back to you, or closes it.

const MD_PRIORITIES = [["High", "High"], ["Normal", "Normal"], ["Low", "Low"]];
const MD_CHASE_DAYS = { High: 2, Normal: 7, Low: 14 };

// High and Low show as a chip (Normal shows nothing); click it to change
function mdPriorityChip(t) {
  if (t.priority !== "High" && t.priority !== "Low") return "";
  const cls = `md-chip md-chip-${t.priority.toLowerCase()}`;
  return t.canEdit && t.status !== "Done" && t.status !== "Cancelled"
    ? `<button type="button" class="${cls} md-chip-btn" data-md-prio="${t.id}" aria-haspopup="menu" title="${t.priority} priority: click to change">${t.priority}</button>`
    : `<span class="${cls}" title="${t.priority} priority">${t.priority}</span>`;
}

// The status, as a pill to click; "Done" and "Cancelled" are plain
function mdPill(t) {
  const label = t.status === "WithOthers" ? "With others" : MD_STATUSES.find(s => s.key === t.status)?.label || t.status;
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  return `<button type="button" class="pd-pill pd-pill-${t.status}" ${t.canEdit && isOpen ? `data-md-pill="${t.id}" aria-haspopup="menu" title="Change the status"` : "disabled"}>${mdEsc(label)}</button>`;
}
// ✓ and ⋯, shown when the pointer is on the row (always on touch screens)
function mdTools(t) {
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const done = t.canEdit && isOpen
    ? `<button type="button" class="pd-icon-btn pd-done" ${t.status === "WithOthers" ? `data-md-chase="done"` : `data-md-status="Done"`} data-id="${t.id}" title="Mark done" aria-label="Mark done">✓</button>` : "";
  return `<span class="pd-hover-tools">${done}<button type="button" class="pd-icon-btn" data-md-menu="${t.id}" aria-haspopup="menu" aria-expanded="false" title="More (or right-click the task)" aria-label="More actions">⋯</button></span>`;
}
// A chase that's due stays in view; the rest of the chase choices are in ⋯
function mdChaseNow(t) {
  return t.status === "WithOthers" && t.chaseDue && t.canEdit
    ? `<button type="button" class="md-status-btn md-chase-now" data-md-chase="still" data-id="${t.id}" title="The chase date has come: record the chase">Chase…</button>` : "";
}
// The due date, clickable to change it
function mdDueBtn(t, cls, html) {
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  return t.canEdit && isOpen
    ? `<button type="button" class="${cls} md-chip-btn" data-md-due="${t.id}" aria-haspopup="menu" title="${t.dueDate ? mdUk(t.dueDate) + ": " : ""}click to change the date">${html}</button>`
    : `<span class="${cls}" title="${mdUk(t.dueDate)}">${html}</span>`;
}
function mdPriorityOptions(selected) {
  return MD_PRIORITIES.map(([v, t]) => `<option value="${v}" ${v === (selected || "Normal") ? "selected" : ""}>${t}</option>`).join("");
}
// `days` after a date, moved off the weekend (same as HandOffRules.NextChase)
function mdChaseFrom(ymd, days) {
  const d = mdDate(ymd);
  d.setDate(d.getDate() + days);
  if (d.getDay() === 6) d.setDate(d.getDate() + 2);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return mdYmd(d);
}
function mdShortDay(ymd) {
  return ymd ? mdDate(ymd).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit" }) : "";
}
// "With Dave (Acme) since 03/11 · next chase Mon 24/11 · chased 2×"
function mdWithLine(t) {
  if (t.status !== "WithOthers") return "";
  return `<div class="md-with ${t.chaseDue ? "md-with-due" : ""}">
    <span>With <strong>${mdEsc(t.withName || "someone")}</strong>${t.handedOffAt ? ` since ${mdDate(t.handedOffAt).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit" })}` : ""}</span>
    <span>${mdEsc(t.chaseText || "")}</span>${t.chaseCount ? `<span>chased ${t.chaseCount}×</span>` : ""}</div>`;
}
// The chase buttons on a task with others
function mdChaseBtns(t) {
  if (t.status !== "WithOthers" || !t.canEdit) return "";
  return `<div class="md-status-btns md-chase-btns" role="group" aria-label="Chase">
    <button type="button" class="md-status-btn ${t.chaseDue ? "md-chase-now" : ""}" data-md-chase="still" data-id="${t.id}" title="You chased them and it's still with them">Chased…</button>
    <button type="button" class="md-status-btn" data-md-chase="back" data-id="${t.id}" title="It's back with you to do">Back with me</button>
    <button type="button" class="md-status-btn" data-md-chase="done" data-id="${t.id}">Done</button>
    <button type="button" class="md-status-btn" data-md-handoff="${t.id}" title="Change who has it or when to chase">Change…</button></div>`;
}

// The people to pick from: everyone for managers, else whatever the Meetings lookups know (names typed freely either way)
function mdPeopleNames() {
  const list = mdState.lookups?.people || (typeof mtState !== "undefined" ? mtState.lookups?.users : null) || [];
  return list.map(p => ({ userId: p.userId, name: p.name }));
}

function mdAskHandOff(id) {
  const t = mdFindTask(id) || mdState.detail?.task;
  if (!t) return;
  const today = mdState.data?.today || mdYmd(new Date());
  const already = t.status === "WithOthers";
  const people = mdPeopleNames().filter(p => p.userId !== getCurrentUserId());
  const every = t.chaseEveryDays || "";
  const m = mdModal(`
    <h3>${already ? "Change the hand-off" : "Hand this off"}</h3>
    <p class="md-muted">${mdEsc(t.title)}. It stays on your list as yours: someone else does the work and you chase it. Its planned time is freed.</p>
    <form id="mdHandForm" class="form-stack" autocomplete="off">
      <label>Who has it?<input name="who" list="mdHandPeople" maxlength="200" required value="${mdEsc(already ? t.withName || "" : "")}"
        placeholder="A colleague, or name and company, e.g. Dave (Acme Cranes)" /></label>
      <datalist id="mdHandPeople">${people.map(p => `<option value="${mdEsc(p.name)}"></option>`).join("")}</datalist>
      <div class="md-hand-grid">
        <label>Contacted on<input type="date" name="contacted" max="${today}" value="${already && t.handedOffAt ? t.handedOffAt : today}" /></label>
        <label>Priority<select name="priority">${mdPriorityOptions(t.priority)}</select></label>
        <label>Chase every<select name="every">
          <option value="">Usual for the priority</option>
          ${[1, 2, 3, 5, 7, 10, 14, 21, 28].map(n => `<option value="${n}" ${String(n) === String(every) ? "selected" : ""}>${n} day${n === 1 ? "" : "s"}</option>`).join("")}
        </select></label>
        <label>Next chase<input type="date" name="next" min="${today}" value="${already ? t.nextChaseDate || "" : ""}" /></label>
      </div>
      <div class="md-muted" data-md-hand-hint></div>
      <label>Note (optional)<textarea name="note" rows="2" maxlength="2000" placeholder="e.g. Sent the spec, quote promised by Friday"></textarea></label>
      <div class="md-actions"><button type="submit" class="primary-btn">${already ? "Save" : "Hand off"}</button><button type="button" class="secondary-btn" data-md-modal-close>Cancel</button></div>
    </form>`);
  const form = m.querySelector("#mdHandForm");
  const hint = () => {
    const f = form.elements;
    const days = Number(f.every.value) || MD_CHASE_DAYS[f.priority.value] || 7;
    let next = f.next.value || mdChaseFrom(f.contacted.value || today, days);
    if (next < today) next = mdChaseFrom(today, 0);
    form.querySelector("[data-md-hand-hint]").textContent = `${f.next.value ? "Next chase" : `Chased every ${days} day${days === 1 ? "" : "s"}: the first chase is`} ${mdShortDay(next)}.`;
  };
  form.addEventListener("input", hint);
  form.addEventListener("change", hint);
  hint();
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const f = form.elements;
    const who = f.who.value.trim();
    if (!who) return;
    const person = people.find(p => p.name.toLowerCase() === who.toLowerCase());
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    try {
      if (f.priority.value !== (t.priority || "Normal"))
        await apiRequest(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ priority: f.priority.value }) });
      const res = await apiRequest(`/api/tasks/${id}/hand-off`, { method: "POST", body: JSON.stringify({
        withUserId: person ? person.userId : null, withName: person ? null : who,
        contactedOn: f.contacted.value || null, chaseEveryDays: Number(f.every.value) || null,
        nextChase: f.next.value || null, note: f.note.value.trim() || null
      }) });
      mdCloseModal();
      showToast(res.message, "success");
      await mdRefresh();
    } catch (err) {
      showToast(err.message, "error");
      btn.disabled = false;
    }
  });
}

// A chase: still with them (with a note and when to chase next), back with me, or done
function mdAskChase(id, outcome) {
  const t = mdFindTask(id) || mdState.detail?.task;
  if (!t) return;
  const today = mdState.data?.today || mdYmd(new Date());
  const usual = mdChaseFrom(today, t.chaseDays || MD_CHASE_DAYS[t.priority] || 7);
  const title = { still: `Chased ${t.withName || "them"}`, back: "Back with you", done: "Done" }[outcome];
  const m = mdModal(`
    <h3>${mdEsc(title)}</h3>
    <p class="md-muted">${mdEsc(t.title)}${outcome === "still" ? ` · chased ${t.chaseCount || 0}× so far` : ""}</p>
    <form id="mdChaseForm" class="form-stack">
      <label>What did they say? (optional)<textarea name="note" rows="3" maxlength="1800" placeholder="${outcome === "still" ? "e.g. Rang Dave: delivery now Thursday" : outcome === "back" ? "e.g. Quote received, I'll review it" : "e.g. Installed and signed off"}"></textarea></label>
      ${outcome === "still" ? `<label>Chase again<input type="date" name="next" min="${today}" value="${usual}" /></label>` : ""}
      <div class="md-actions"><button type="submit" class="primary-btn">${outcome === "still" ? "Save chase" : outcome === "back" ? "Bring it back" : "Mark done"}</button>
        <button type="button" class="secondary-btn" data-md-modal-close>Cancel</button></div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  m.querySelector("#mdChaseForm").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target.elements;
    try {
      const res = await apiRequest(`/api/tasks/${id}/chase`, { method: "POST", body: JSON.stringify({
        outcome, note: f.note.value.trim() || null, nextChase: f.next?.value || null
      }) });
      mdCloseModal();
      await mdRefresh();
      if (outcome === "done") mdAskLogTime(res.task, true);
      else showToast(res.message, "success");
    } catch (err) { showToast(err.message, "error"); }
  });
}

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

// ── Instant changes ──────────────────────────────────────────────────────────
// A change shows on the list straight away (mdLocal), saves in the background (pdSave in ui-kit.js)
// and puts itself back if the save fails. After a good save the list quietly reloads, so sections,
// chips and the planner catch up with what the server worked out.

// A task on the list, or the one open in the panel (it may be on someone else's list)
function mdAnyTask(id) {
  return mdFindTask(id) || (mdState.detail?.task?.id === id ? mdState.detail.task : null);
}

function mdTodayYmd() { return mdState.data?.today || mdYmd(new Date()); }
function mdNowUtc() { return new Date().toISOString().slice(0, 19); }   // read back by mdUtc

// The section the API would put it in (TaskBuckets.For); null once it leaves the list
function mdBucket(t) {
  if (t.status === "Done") return "done";
  if (t.status === "Cancelled") return null;
  if (t.status === "WithOthers") return t.chaseDue ? "chase" : "withOthers";
  if (t.status === "Blocked") return "blocked";
  if (!t.dueDate) return "noDate";
  const d = String(t.dueDate).slice(0, 10), today = mdTodayYmd();
  if (d < today) return "overdue";
  if (d === today) return "today";
  const td = mdDate(today);
  const sunday = mdYmd(new Date(td.getFullYear(), td.getMonth(), td.getDate() + (7 - td.getDay()) % 7));
  return d <= sunday ? "week" : "later";
}

// Take a task off the list (returns it), or put one back where it belongs
function mdTake(id) {
  const d = mdState.data;
  if (!d) return null;
  for (const list of [...Object.values(d.sections || {}), d.done || []]) {
    const i = list.findIndex(x => x.id === id);
    if (i >= 0) return list.splice(i, 1)[0];
  }
  return null;
}
function mdPut(t) {
  const d = mdState.data;
  t.overdue = t.status !== "Done" && t.status !== "Cancelled" && !!t.dueDate && String(t.dueDate).slice(0, 10) < mdTodayYmd();
  const b = mdBucket(t);
  if (b === "done") (d.done ||= []).unshift(t);
  else if (b) ((d.sections ||= {})[b] ||= []).push(t);
}

// Change a task on screen now; returns what it was, to put back
function mdLocal(id, changes, render = true) {
  const dt = mdState.detail?.task?.id === id ? mdState.detail.task : null;   // open in the panel
  const t = mdTake(id);
  if (!t && !dt) return null;
  const was = { fields: { ...(t || dt) }, onList: !!t };
  if (t) { Object.assign(t, changes); mdPut(t); }
  if (dt && dt !== t) Object.assign(dt, changes);
  if (render) mdDrawChanged([id]);
  return was;
}
function mdRestore(id, was, render = true) {
  if (!was) return;
  if (was.onList) mdPut(Object.assign(mdTake(id) || {}, was.fields));
  const dt = mdState.detail?.task;
  if (dt?.id === id) Object.assign(dt, was.fields);
  if (render) mdDrawChanged([id]);
}
// Redraw the list (and the panel if it shows one of these) and flash what changed
function mdDrawChanged(ids) {
  mdRender();
  if (ids.includes(mdState.openId)) mdShowTask();
  ids.forEach(id => pdFlash(document.querySelector(`[data-md-row="${id}"], [data-md-card="${id}"], [data-md-tr="${id}"]`)));
}

// One quiet reload after a burst of saves
let mdQuietTimer = null;
function mdQuietRefresh() {
  clearTimeout(mdQuietTimer);
  mdQuietTimer = setTimeout(() => mdRefresh(), 350);
}

// ── The row menu (⋯ and right-click), the status pill and click-to-edit ─────

function mdStatusMenu(at, t) {
  if (t.status === "WithOthers") return pdMenu(at, mdChaseItems(t));
  return pdMenu(at, [
    { heading: "Status" },
    ...MD_STATUSES.map(s => ({ label: s.key === "Blocked" ? "Blocked…" : s.label, checked: t.status === s.key,
      run: () => mdChooseStatus(t.id, s.key) })),
    "-",
    { label: "Hand off…", hint: "someone else does it", run: () => mdAskHandOff(t.id) }
  ], { label: "Status" });
}

function mdChaseItems(t) {
  return [
    { heading: `With ${t.withName || "someone"}` },
    { label: "Chased: still with them…", run: () => mdAskChase(t.id, "still") },
    { label: "Back with me", run: () => mdAskChase(t.id, "back") },
    { label: "Done…", run: () => mdAskChase(t.id, "done") },
    { label: "Change the hand-off…", run: () => mdAskHandOff(t.id) }
  ];
}

function mdPriorityMenu(at, t) {
  return pdMenu(at, [{ heading: "Priority" }, ...MD_PRIORITIES.map(([v, label]) => ({
    label, checked: (t.priority || "Normal") === v, run: () => mdSetPriority(t.id, v) }))], { label: "Priority" });
}

function mdDueMenu(at, t) {
  return pdDatePick(at, t.dueDate, v => mdPatch(t.id, { dueDate: v }));
}

function mdTaskMenu(at, t) {
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const edit = t.canEdit;
  const mine = t.assigneeId === getCurrentUserId();
  return pdMenu(at, [
    { label: "Open", hint: "click the title", run: () => mdOpenTask(t.id) },
    edit && { label: "Rename", run: () => mdRename(t.id) },
    "-",
    ...(edit && isOpen && t.status !== "WithOthers" ? [
      { heading: "Status" },
      ...MD_STATUSES.map(s => ({ label: s.key === "Blocked" ? "Blocked…" : s.label, checked: t.status === s.key, run: () => mdChooseStatus(t.id, s.key) })),
      { label: "Hand off…", run: () => mdAskHandOff(t.id) }
    ] : []),
    ...(edit && t.status === "WithOthers" ? mdChaseItems(t) : []),
    edit && !isOpen && { label: "Reopen", run: () => mdSetStatus(t.id, "ToDo") },
    "-",
    ...(edit && isOpen ? [
      { heading: "Priority" },
      ...MD_PRIORITIES.map(([v, label]) => ({ label, checked: (t.priority || "Normal") === v, run: () => mdSetPriority(t.id, v) })),
      "-",
      { label: "Due date…", hint: t.dueDate ? mdDueText(t) : "none", run: () => mdDueMenu(at instanceof Element ? at : { x: at.x, y: at.y }, t) }
    ] : []),
    edit && { label: "Log time…", run: () => mdAskLogTime(t, false) },
    isOpen && mine && hasFeature("Planner") && { label: "Plan it", hint: "Week", run: () => myWorkTab("week", t.id) },
    "-",
    edit && isOpen && { label: "Cancel task", danger: true, run: () => mdCancelTask(t.id) }
  ], { label: "Task actions" });
}

// The status picked from a pill or menu: Blocked asks why first, Done also offers to log the hours
function mdChooseStatus(id, status) {
  const t = mdAnyTask(id);
  if (t && t.status === status) return;
  if (status === "Blocked") mdAskBlocked(id);
  else mdSetStatus(id, status);
}

function mdSetPriority(id, priority) {
  const t = mdAnyTask(id);
  if (!t || (t.priority || "Normal") === priority) return;
  mdPatch(id, { priority });
}

// Cancelling goes at once with Undo, instead of an "Are you sure?"
function mdCancelTask(id) {
  const t = mdFindTask(id) || mdState.detail?.task;
  if (!t) return;
  const was = t.status;
  if (mdState.openId === id) mdCloseTask();
  pdUndoable({
    message: `Cancelled “${t.title.length > 40 ? t.title.slice(0, 38) + "…" : t.title}”`,
    apply: () => { mdTake(id); mdRender(); },
    revert: () => { if (!mdFindTask(id)) { t.status = was; mdPut(t); mdRender(); } },
    commit: () => apiRequest(`/api/tasks/${id}/status`, { method: "POST", body: JSON.stringify({ status: "Cancelled" }) }),
    done: () => mdQuietRefresh()
  });
}

// Click-to-rename: the title turns into a box; Enter or clicking away saves, Esc puts it back
function mdRename(id) {
  const t = mdFindTask(id);
  const btn = document.querySelector(`[data-md-row="${id}"] [data-md-open], [data-md-card="${id}"] [data-md-open], tr [data-md-open="${id}"]`);
  if (!btn) {   // open in the panel: its title box
    const input = document.querySelector("#mdTaskModal form[data-md-edit] input[name=title]");
    if (input) { mdState.tab = "details"; input.focus(); input.select(); }
    return;
  }
  if (!t) return;
  const box = document.createElement("div");
  box.className = "md-inline-edit";
  box.innerHTML = `<input class="pd-inline-input" maxlength="200" aria-label="Task title" /><div class="pd-inline-error" hidden></div>`;
  const input = box.querySelector("input");
  input.value = t.title;
  btn.replaceWith(box);
  input.focus();
  input.select();
  let finished = false;
  const finish = save => {
    if (finished) return;
    const title = input.value.trim();
    if (save && !title) {
      const err = box.querySelector(".pd-inline-error");
      err.textContent = "A task needs a title.";
      err.hidden = false;
      input.focus();
      return;
    }
    finished = true;
    box.remove();
    mdState.renderHeld = false;
    if (save && title !== t.title) mdPatch(id, { title });
    else mdRender();
  };
  mdState.renderHeld = true;   // a quiet reload mustn't wipe the box mid-typing
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
}

// ── Picking several (Phase 2) ────────────────────────────────────────────────
// Tick boxes show on hover (always, once something is picked); Ctrl-click a task picks it, Shift-click
// picks a run. A bar at the bottom changes them all at once, with Undo; Esc clears the picks.

mdState.sel = new Set();
mdState.selLast = null;

function mdSelBox(t) {
  if (!t.canEdit || t.status === "Cancelled") return "";
  return `<input type="checkbox" class="pd-sel" data-md-sel="${t.id}" ${mdState.sel.has(t.id) ? "checked" : ""} aria-label="Pick “${mdEsc(t.title)}”" />`;
}
// The ids in the order they're on screen
function mdSelOrder() {
  return [...document.querySelectorAll("#myDayLists [data-md-sel]")].map(b => Number(b.dataset.mdSel));
}
function mdSelToggle(id, shift) {
  if (shift && mdState.selLast != null) {
    const on = !mdState.sel.has(id) || mdState.sel.has(mdState.selLast);
    pdRange(mdSelOrder(), mdState.selLast, id).forEach(x => on ? mdState.sel.add(x) : mdState.sel.delete(x));
  } else if (mdState.sel.has(id)) mdState.sel.delete(id);
  else mdState.sel.add(id);
  mdState.selLast = id;
  mdSelSync();
}
function mdSelClear() {
  mdState.sel.clear();
  mdState.selLast = null;
  mdSelSync();
}
function mdSelTasks() {
  return [...mdState.sel].map(id => mdFindTask(id)).filter(t => t && t.canEdit);
}

// Ticks, highlights and the bar, without redrawing the list
function mdSelSync() {
  const shown = mdState.view === "mine" && document.getElementById("myDayLists")?.offsetParent !== null;
  [...mdState.sel].forEach(id => { const t = mdFindTask(id); if (!t || !t.canEdit) mdState.sel.delete(id); });
  document.querySelectorAll("#myDayLists [data-md-sel]").forEach(b => {
    const on = mdState.sel.has(Number(b.dataset.mdSel));
    b.checked = on;
    b.closest("[data-md-row], [data-md-card], [data-md-tr]")?.classList.toggle("pd-selected", on);
  });
  const n = shown ? mdState.sel.size : 0;
  pdSelectionBar(n, [
    { label: "Status ▾", run: b => pdMenu(b, [
      ...MD_STATUSES.map(s => ({ label: s.key === "Blocked" ? "Blocked…" : s.label, run: () => s.key === "Blocked" ? mdAskBlocked(mdSelTasks().map(t => t.id)) : mdBulkStatus(s.key) }))
    ], { label: "Status for the picked tasks" }) },
    { label: "Priority ▾", run: b => pdMenu(b, MD_PRIORITIES.map(([v, label]) => ({ label, run: () => mdBulkPatch({ priority: v }, `priority ${label.toLowerCase()}`) }))) },
    { label: "Due date ▾", run: b => pdDatePick(b, null, v => mdBulkPatch({ dueDate: v }, v ? `due ${mdShortDay(v)}` : "no due date")) },
    { label: "✓ Done", run: () => mdBulkStatus("Done") },
    { label: "Cancel", danger: true, run: () => mdBulkCancel() }
  ], mdSelClear);
}

// Run the same kind of change on several: items [{ id, local, req }]. undoOf(okIds, was) gives the items
// that put them back, for the Undo on the toast.
function mdBulkRun(items, message, undoOf = null) {
  const byId = new Map(items.map(i => [i.id, i]));
  const ids = items.map(i => i.id);
  const was = new Map();
  if (!ids.length) { showToast("Nothing to change: those are already like that.", "info"); return; }
  const p = pdBulk({
    ids,
    apply: id => was.set(id, mdLocal(id, byId.get(id).local, false)),
    revert: id => mdRestore(id, was.get(id), false),
    save: id => byId.get(id).req(),
    done: ok => { mdDrawChanged(ids); mdSelSync(); if (ok.length) mdQuietRefresh(); },
    message,
    undo: undoOf ? ok => { const back = undoOf(ok, was); if (back.length) mdBulkRun(back, n => `Put ${n} back`); } : null
  });
  mdDrawChanged(ids);
  return p;
}

const mdStatusReq = (id, status, reason = null) => () =>
  apiRequest(`/api/tasks/${id}/status`, { method: "POST", body: JSON.stringify({ status, reason }) });

// A status for every picked task (or `ids`); a task with others leaves the hand-off. Undo puts each
// back, except hand-offs (only a hand-off sets that) and repeating tasks marked done (the next copy's made).
function mdBulkStatus(status, reason = null, ids = null) {
  const tasks = (ids ? ids.map(mdFindTask).filter(Boolean) : mdSelTasks()).filter(t => t.status !== status);
  if (status === "Done" && !ids) mdSelClear();   // finished ones fold away under Done
  const label = MD_STATUSES.find(s => s.key === status)?.label.toLowerCase() || status;
  const now = mdNowUtc();
  return mdBulkRun(tasks.map(t => ({
    id: t.id,
    local: { status, blockedReason: status === "Blocked" ? reason : null, completedAt: status === "Done" ? now : null },
    req: mdStatusReq(t.id, status, reason)
  })), n => `${n} task${n === 1 ? "" : "s"} ${status === "Done" ? "done" : `now ${label}`}`, (ok, was) => ok
    .map(id => ({ id, f: was.get(id)?.fields }))
    .filter(x => x.f && x.f.status !== "WithOthers" && !(status === "Done" && x.f.repeat))
    .map(({ id, f }) => ({ id, local: { status: f.status, blockedReason: f.blockedReason, completedAt: f.completedAt },
      req: mdStatusReq(id, f.status, f.status === "Blocked" ? f.blockedReason : null) })));
}

// One field for every picked open task: { priority } or { dueDate }
function mdBulkPatch(change, what) {
  const [key] = Object.keys(change);
  const tasks = mdSelTasks().filter(t => t.status !== "Done" && (t[key] || null) !== (change[key] || null)
    && !(key === "priority" && (t.priority || "Normal") === change.priority));
  const patch = (id, body) => () => apiRequest(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
  return mdBulkRun(tasks.map(t => ({ id: t.id, local: change, req: patch(t.id, change) })),
    n => `${n} task${n === 1 ? "" : "s"}: ${what}`,
    (ok, was) => ok.map(id => { const back = { [key]: was.get(id)?.fields[key] ?? null }; return { id, local: back, req: patch(id, back) }; }));
}

// Cancel the picked open tasks: gone at once, Undo for 5 s, then saved
function mdBulkCancel() {
  const tasks = mdSelTasks().filter(t => t.status !== "Done");
  if (!tasks.length) return;
  mdSelClear();
  const n = tasks.length;
  pdUndoable({
    message: `Cancelled ${n} task${n === 1 ? "" : "s"}`,
    apply: () => { tasks.forEach(t => mdTake(t.id)); mdRender(); },
    revert: () => { tasks.forEach(t => { if (!mdFindTask(t.id)) mdPut(t); }); mdRender(); },
    commit: async () => {
      const r = await Promise.allSettled(tasks.map(t => mdStatusReq(t.id, "Cancelled")()));
      const bad = tasks.filter((_, i) => r[i].status === "rejected");
      if (bad.length) {
        bad.forEach(t => { if (!mdFindTask(t.id)) mdPut(t); });
        mdRender();
        showToast(`Couldn't cancel ${bad.length} of ${n}: ${r.find(x => x.status === "rejected").reason.message}`, "error");
      }
    },
    done: () => mdQuietRefresh()
  });
}

function mdProjectOptions(selected) {
  const projects = mdState.lookups?.projects || [];
  return `<option value="">No project</option>` + projects.map(p =>
    `<option value="${p.projectId}" ${String(p.projectId) === String(selected ?? "") ? "selected" : ""}>${mdEsc(p.name)}</option>`).join("");
}

// One "For" list: open projects, then departments (whose hours go to Department support),
// then Admin / Training / Reporting / Other. Values are "p:12" / "d:3" / "w:Training"; mdForValue reads them back.
function mdForOptions(projectId, departmentId, workType) {
  const projects = mdState.lookups?.projects || [];
  const depts = mdState.lookups?.departments || [];
  const workTypes = mdState.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const sel = v => v ? "selected" : "";
  return `<option value="">Not set</option>
    ${projects.length ? `<optgroup label="Projects">${projects.map(p =>
      `<option value="p:${p.projectId}" ${sel(String(p.projectId) === String(projectId ?? ""))}>${mdEsc(p.name)}</option>`).join("")}</optgroup>` : ""}
    ${depts.length ? `<optgroup label="Departments (department support)">${depts.map(d =>
      `<option value="d:${d.departmentId}" ${sel(String(d.departmentId) === String(departmentId ?? ""))}>${mdEsc(d.name)}</option>`).join("")}</optgroup>` : ""}
    <optgroup label="Other work">${workTypes.map(w =>
      `<option value="w:${mdEsc(w)}" ${sel(w === workType)}>${mdEsc(w)}</option>`).join("")}</optgroup>`;
}

function mdForValue(v) {
  const [kind, id] = String(v || "").split(":");
  return { projectId: kind === "p" ? Number(id) : null, departmentId: kind === "d" ? Number(id) : null, workType: kind === "w" ? id : null };
}

// The chip for a task's work type (Training…), when it has one instead of a project or department
function mdWorkChip(t) {
  return t.workType ? `<span class="md-chip md-chip-work" title="Hours go on your timesheet as ${mdEsc(t.workType)}">${mdEsc(t.workType)}</span>` : "";
}

// " · 3h left" on an open task once time is logged or the person has changed what's left
function mdLeftText(t) {
  const open = t.status !== "Done" && t.status !== "Cancelled";
  return open && t.remainingHours != null && (t.loggedHours > 0 || Number(t.remainingHours) !== Number(t.estHours))
    ? ` · ${mdHours(t.remainingHours)} left` : "";
}

// Amber "+2h (+50%)" when logged + hours left is over the estimate
function mdOverrunChip(t) {
  if (t.estimateState !== "Overrunning") return "";
  const pct = t.variancePct != null ? ` (+${t.variancePct}%)` : "";
  return ` <span class="md-chip md-chip-overrun" title="Logged ${mdHours(t.loggedHours)} + ${mdHours(t.remainingHours || 0)} left = ${mdHours(t.forecastHours)}, against an estimate of ${mdHours(t.estHours)}">+${mdHours(t.varianceHours)}${pct}</span>`;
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

// ── Repeat fields (task popup and More options) ──────────────────────────────
// Presets cover the usual schedules; Custom shows every N days / weeks (on chosen days) / months.
// Weekly, fortnightly and monthly presets take their day from the due date.

const MD_REPEAT_PRESETS = [["", "Doesn't repeat"], ["daily", "Every day"], ["weekdays", "Every weekday (Mon–Fri)"],
  ["weekly", "Every week"], ["fortnightly", "Every 2 weeks"], ["monthly", "Every month"], ["custom", "Custom…"]];
const MD_DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function mdIsoDay(ymd) { return ((mdDate(ymd).getDay() + 6) % 7) + 1; }

function mdRepeatPreset(r, due) {
  if (!r) return "";
  const days = (r.days || []).join(",");
  const dueDay = due ? mdIsoDay(due) : null;
  if (r.endDate) return "custom";
  if (r.unit === "Day" && r.every === 1) return "daily";
  if (r.unit === "Week" && r.every === 1 && days === "1,2,3,4,5") return "weekdays";
  if (r.unit === "Week" && (r.every === 1 || r.every === 2) && days === String(dueDay)) return r.every === 1 ? "weekly" : "fortnightly";
  if (r.unit === "Month" && r.every === 1 && due && r.monthDay === mdDate(due).getDate()) return "monthly";
  return "custom";
}

function mdRepeatHtml(r, due, ro = "") {
  const preset = mdRepeatPreset(r, due);
  const unit = r?.unit || "Week";
  const days = r?.days?.length ? r.days : [due ? mdIsoDay(due) : mdIsoDay(mdYmd(new Date()))];
  return `
    <div class="md-wide md-repeat" data-md-repeat data-was="${mdEsc(JSON.stringify(r ? { unit: r.unit, every: r.every, days: r.days, monthDay: r.monthDay, endDate: r.endDate } : null))}">
      <label>Repeat<select name="rpPreset" ${ro}>${MD_REPEAT_PRESETS.map(([v, t]) => `<option value="${v}" ${v === preset ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <div class="md-rp-custom ${preset === "custom" ? "" : "hidden"}">
        <label>Every<span class="md-rp-every"><input type="number" name="rpEvery" min="1" max="52" value="${r?.every || 1}" ${ro} />
          <select name="rpUnit" ${ro}>${[["Day", "day(s)"], ["Week", "week(s)"], ["Month", "month(s)"]].map(([v, t]) =>
            `<option value="${v}" ${v === unit ? "selected" : ""}>${t}</option>`).join("")}</select></span></label>
        <fieldset class="md-rp-days ${unit === "Week" ? "" : "hidden"}"><legend>On</legend>${MD_DAY_NAMES.map((n, i) =>
          `<label><input type="checkbox" name="rpDays" value="${i + 1}" ${days.includes(i + 1) ? "checked" : ""} ${ro} />${n}</label>`).join("")}</fieldset>
        <label class="md-rp-monthday ${unit === "Month" ? "" : "hidden"}">Day of the month<input type="number" name="rpMonthDay" min="1" max="31"
          value="${r?.monthDay || (due ? mdDate(due).getDate() : new Date().getDate())}" ${ro} /></label>
        <label>Ends (optional)<input type="date" name="rpEnd" value="${r?.endDate || ""}" ${ro} /></label>
      </div>
      ${r ? `<div class="md-muted md-rp-next">${mdEsc(r.text)}${r.nextDate ? ` · next copy ${mdDate(r.nextDate).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit" })}` : " · no more copies"}.
        A copy appears on each scheduled date; changes to the newest copy carry on to the next ones.</div>` : ""}
    </div>`;
}

function mdSyncRepeat(form) {
  const box = form?.querySelector("[data-md-repeat]");
  if (!box) return;
  box.querySelector(".md-rp-custom").classList.toggle("hidden", form.elements.rpPreset.value !== "custom");
  const unit = form.elements.rpUnit.value;
  box.querySelector(".md-rp-days").classList.toggle("hidden", unit !== "Week");
  box.querySelector(".md-rp-monthday").classList.toggle("hidden", unit !== "Month");
}

// The schedule to send, or null for "doesn't repeat"
function mdRepeatValue(form) {
  const f = form.elements;
  if (!f.rpPreset) return null;
  const due = f.dueDate?.value || mdYmd(new Date());
  const day = mdIsoDay(due);
  switch (f.rpPreset.value) {
    case "": return null;
    case "daily": return { unit: "Day", every: 1 };
    case "weekdays": return { unit: "Week", every: 1, days: [1, 2, 3, 4, 5] };
    case "weekly": return { unit: "Week", every: 1, days: [day] };
    case "fortnightly": return { unit: "Week", every: 2, days: [day] };
    case "monthly": return { unit: "Month", every: 1, monthDay: mdDate(due).getDate() };
  }
  const unit = f.rpUnit.value;
  return {
    unit, every: Number(f.rpEvery.value) || 1,
    days: unit === "Week" ? [...form.querySelectorAll("[name=rpDays]:checked")].map(c => Number(c.value)) : null,
    monthDay: unit === "Month" ? Number(f.rpMonthDay.value) || null : null,
    endDate: f.rpEnd.value || null
  };
}

// ── Rendering ────────────────────────────────────────────────────────────────

function mdRow(t) {
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const project = t.projectName
    ? `<span class="md-chip md-chip-project">${mdEsc(t.projectName)}${t.phaseName ? ` · ${mdEsc(t.phaseName)}` : ""}</span>`
    : t.departmentName
      ? `<span class="md-chip md-chip-dept" title="Hours go to Department support">Dept: ${mdEsc(t.departmentName)}</span>`
    : t.workType ? mdWorkChip(t)
    : t.projectHint && t.canEdit
      ? `<label class="md-chip md-chip-pick" title="#${mdEsc(t.projectHint)} didn't match exactly one project">
           Pick a project for #${mdEsc(t.projectHint)}
           <select data-md-pick="${t.id}">${mdProjectOptions(null)}</select>
         </label>`
      : "";
  const due = t.dueDate
    ? mdDueBtn(t, `md-chip ${t.overdue ? "md-chip-overdue" : ""}`, `${t.overdue ? "Overdue · " : ""}${mdDueText(t)}`) : "";
  const hours = t.estHours != null || t.loggedHours > 0
    ? `<span class="md-chip" title="Logged / estimated">${t.loggedHours > 0 ? `${mdHours(t.loggedHours)} / ` : ""}${t.estHours != null ? `${mdHours(t.estHours)} est` : "no estimate"}${mdLeftText(t)}</span>${mdOverrunChip(t)}` : "";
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

  // At rest: the status pill (and a chase that's due); ✓ and ⋯ on hover. Everything else is in ⋯ or a right-click.
  const buttons = `<div class="md-row-tools">${mdChaseNow(t)}${t.status === "Done"
      ? `<span class="md-done-when">Done ${t.completedAt ? mdWhen(t.completedAt) : ""}</span>` : mdPill(t)}${mdTools(t)}</div>`;

  const note = (t.notes || "").trim().split(/\r?\n/).find(l => l.trim());

  return `
    <div class="md-row pd-row-host ${t.overdue ? "md-row-overdue" : ""} ${answer ? "md-row-ask" : ""} md-row-${t.status}" data-md-row="${t.id}">
      ${mdSelBox(t)}
      <div class="md-row-main">
        <button type="button" class="md-title" data-md-open="${t.id}" aria-haspopup="dialog">${mdEsc(t.title)}</button>
        <div class="md-meta">${mdPriorityChip(t)}${project}${due}${hours}${mdRepeatChip(t)}${t.sourceLabel === "repeats" ? "" : source}${pushed}${comments}</div>
        ${mdWithLine(t)}
        ${t.status === "Blocked" && t.blockedReason ? `<div class="md-blocked-reason">Blocked: ${mdEsc(t.blockedReason)}</div>`
          : note ? `<div class="md-note-line" title="${mdEsc(t.notes)}">${mdEsc(note)}</div>` : ""}
        ${answer}
      </div>
      ${buttons}
    </div>`;
}

// ── Layouts: board, list or table, grouped by progress, due date or project ──
// The choice is remembered in this browser (a convenience: it falls back to the board).

const MD_LAYOUT_KEY = "pd_myday_layout";
// Overview (the list beside the panels) comes with the WorkBoard feature: see work-board.js
const mdLayouts = () => [...(hasFeature("WorkBoard") ? [["overview", "Overview"]] : []), ["board", "Board"], ["list", "List"], ["table", "Table"]];
const MD_GROUPS = [["status", "Progress"], ["due", "Due date"], ["project", "Project"]];
const MD_SORTS = [["due", "Due date"], ["priority", "Priority"], ["title", "Title"], ["for", "Project"], ["newest", "Newest first"], ["est", "Biggest estimate"]];
const MD_PRIORITY_RANK = { High: 0, Normal: 1, Low: 2 };
const MD_DONE_GROUP = { key: "done", label: "Done (last 7 days)", tone: "green" };

function mdLoadLayout() {
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(MD_LAYOUT_KEY) || "{}") || {}; } catch { /* defaults */ }
  Object.assign(mdState.layout, kept);
  // The first time someone has the overview, it opens on that, grouped by due date
  if (hasFeature("WorkBoard") && !kept.overview) { mdState.layout.view = "overview"; mdState.layout.group = "due"; }
  if (!mdLayouts().some(l => l[0] === mdState.layout.view)) mdState.layout.view = "board";
  if (!MD_GROUPS.some(g => g[0] === mdState.layout.group)) mdState.layout.group = "status";
  if (!MD_SORTS.some(s => s[0] === mdState.layout.sort)) mdState.layout.sort = "due";
}
function mdSaveLayout() {
  const { view, group, sort } = mdState.layout;
  try { localStorage.setItem(MD_LAYOUT_KEY, JSON.stringify({ view, group, sort, overview: hasFeature("WorkBoard") || undefined })); } catch { /* not kept */ }
}

// Every task on My Day (open, plus done in the last 7 days), with the due section it's in
function mdAllTasks() {
  const d = mdState.data;
  const out = [];
  Object.entries(d.sections || {}).forEach(([key, list]) => list.forEach(t => out.push(Object.assign(t, { _due: key }))));
  (d.done || []).forEach(t => out.push(Object.assign(t, { _due: "done" })));
  return out;
}

function mdForText(t) {
  return t.projectName || (t.departmentName ? `Dept: ${t.departmentName}` : t.workType || "");
}

function mdMatches(t, q) {
  if (!q) return true;
  return [t.title, t.notes, t.projectName, t.departmentName, t.workType, t.sourceLabel, t.assigneeName]
    .some(v => String(v || "").toLowerCase().includes(q));
}

function mdSorter(sort) {
  const due = t => t.dueDate || "9999";
  const by = {
    due:    (a, b) => due(a).localeCompare(due(b)) || (MD_PRIORITY_RANK[a.priority] ?? 1) - (MD_PRIORITY_RANK[b.priority] ?? 1),
    priority: (a, b) => (MD_PRIORITY_RANK[a.priority] ?? 1) - (MD_PRIORITY_RANK[b.priority] ?? 1),
    title:  (a, b) => a.title.localeCompare(b.title),
    for:    (a, b) => (mdForText(a) || "~").localeCompare(mdForText(b) || "~"),
    newest: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)),
    est:    (a, b) => (b.estHours ?? -1) - (a.estHours ?? -1)
  }[sort] || (() => 0);
  return (a, b) => by(a, b) || due(a).localeCompare(due(b)) || a.title.localeCompare(b.title);
}

// The groups for the chosen grouping, each with its tasks; `fixed` groups show even when empty
function mdGroups(tasks, group) {
  const open = tasks.filter(t => t._due !== "done");
  const done = tasks.filter(t => t._due === "done");
  let groups;
  if (group === "status") {
    groups = [
      { key: "ToDo", label: "To do", tone: "slate" }, { key: "InProgress", label: "In progress", tone: "blue" },
      { key: "Blocked", label: "Blocked", tone: "amber" }, { key: "WithOthers", label: "With others", tone: "violet" }
    ].map(g => ({ ...g, fixed: g.key !== "WithOthers", tasks: open.filter(t => t.status === g.key) }));
  } else if (group === "due") {
    groups = MD_SECTIONS.map(s => ({ ...s, fixed: ["today", "week", "noDate"].includes(s.key), tasks: open.filter(t => t._due === s.key) }));
  } else {
    const map = new Map();
    open.forEach(t => {
      const key = t.projectId ? `p:${t.projectId}` : t.departmentId ? `d:${t.departmentId}` : t.workType ? `w:${t.workType}` : "none";
      if (!map.has(key)) map.set(key, { key, label: mdForText(t) || "Not set", tone: t.projectId ? "blue" : t.departmentId ? "green" : t.workType ? "violet" : "slate", tasks: [] });
      map.get(key).tasks.push(t);
    });
    groups = [...map.values()].sort((a, b) => (a.key === "none") - (b.key === "none") || a.label.localeCompare(b.label));
    if (!groups.length) groups.push({ key: "none", label: "No project", tone: "slate", tasks: [] });
  }
  groups.push({ ...MD_DONE_GROUP, fixed: true, tasks: done });
  return groups;
}

function mdRepeatChip(t) {
  return t.repeat ? `<span class="md-chip md-chip-repeat" title="${mdEsc(t.repeat.text)}">↻ ${mdEsc(t.repeat.text)}</span>` : "";
}

function mdStatusSelect(t) {
  return mdPill(t);
}

// A board card: what it's for, title, first line of notes, then due, hours, comments and status
function mdCard(t) {
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const mine = t.assigneeId === getCurrentUserId();
  const where = t.projectName ? `<span class="md-chip md-chip-project">${mdEsc(t.projectName)}${t.phaseName ? ` · ${mdEsc(t.phaseName)}` : ""}</span>`
    : t.departmentName ? `<span class="md-chip md-chip-dept">Dept: ${mdEsc(t.departmentName)}</span>`
    : t.workType ? mdWorkChip(t)
    : t.projectHint && t.canEdit ? `<span class="md-chip md-chip-pick">#${mdEsc(t.projectHint)}: pick a project</span>` : "";
  const note = (t.notes || "").trim().split(/\r?\n/).find(l => l.trim());
  const dueTone = t.status === "Done" ? "done" : t.overdue ? "late" : t._due === "today" ? "today" : "later";
  const due = t.status === "Done"
    ? `<span class="md-due md-due-done">Done ${t.completedAt ? mdUtc(t.completedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""}</span>`
    : t.dueDate ? mdDueBtn(t, `md-due md-due-${dueTone}`, `${t.overdue ? "Overdue · " : ""}${mdDueText(t)}`)
    : mdDueBtn(t, "md-due md-due-none", "No date");
  const hours = t.estHours != null || t.loggedHours > 0
    ? `<span title="Logged / estimated${mdLeftText(t)}">⏱ ${t.loggedHours > 0 ? `${mdHours(t.loggedHours)}/` : ""}${t.estHours != null ? mdHours(t.estHours) : "–"}</span>${mdOverrunChip(t)}` : "";
  return `
    <article class="md-card pd-row-host md-card-${t.status} ${t.overdue ? "md-card-overdue" : ""} ${t.awaitingAnswer && mine ? "md-card-ask" : ""}"
      data-md-card="${t.id}" ${t.canEdit ? `draggable="true"` : ""}>
      <div class="md-card-tools">${mdSelBox(t)}${mdTools(t)}</div>
      <div class="md-card-tags">${mdPriorityChip(t)}${where}${mdRepeatChip(t)}${t.accepted === false && isOpen ? `<span class="md-chip md-chip-pushed">Pushed back</span>` : ""}</div>
      <button type="button" class="md-card-title" data-md-open="${t.id}" aria-haspopup="dialog">${mdEsc(t.title)}</button>
      ${mdWithLine(t)}${mdChaseNow(t) ? `<div>${mdChaseNow(t)}</div>` : ""}
      ${t.status === "Blocked" && t.blockedReason ? `<div class="md-blocked-reason">Blocked: ${mdEsc(t.blockedReason)}</div>`
        : note ? `<div class="md-card-note">${mdEsc(note)}</div>` : ""}
      ${t.sourceLabel && t.sourceLabel !== "repeats" ? `<div class="md-card-source">${mdEsc(t.sourceLabel)}</div>` : ""}
      ${t.awaitingAnswer && mine ? `<div class="md-answer"><span>${mdEsc(t.assignedByName || "Someone")} gave you this.</span>
        <button type="button" class="md-status-btn md-accept" data-md-accept="${t.id}">Accept</button>
        <button type="button" class="md-status-btn" data-md-pushback="${t.id}">Push back…</button></div>` : ""}
      <div class="md-card-foot">
        ${due}${hours}${t.commentCount ? `<span title="Comments">💬 ${t.commentCount}</span>` : ""}
        <span class="md-card-status">${isOpen ? mdPill(t) : ""}</span>
      </div>
    </article>`;
}

function mdBoardHtml(groups) {
  const dropHint = { status: "Drop here to change its status", project: "Drop here to move it", due: "" }[mdState.layout.group];
  return `<div class="md-board">${groups.filter(g => g.fixed || g.tasks.length).map(g => `
    <section class="md-col md-tone-${g.tone}" data-md-col="${mdEsc(g.key)}">
      <header class="md-col-head"><span class="md-col-title">${mdEsc(g.label)}</span><span class="md-col-count">${g.tasks.length}</span></header>
      <div class="md-col-body">${g.tasks.map(mdCard).join("") || `<div class="md-col-empty">${g.key === "done" ? "Nothing finished this week yet." : dropHint || "Nothing here."}</div>`}</div>
    </section>`).join("")}</div>`;
}

function mdListHtml(groups) {
  return groups.filter(g => g.tasks.length || (g.fixed && g.key !== "done")).map(g => g.key === "done"
    ? `<details class="md-section md-tone-green" data-md-sec="done" ${mdState.open_done ? "open" : ""}>
        <summary class="md-sec-head"><span class="md-sec-title">${g.label}</span><span class="md-count">${g.tasks.length}</span></summary>
        ${g.tasks.map(mdRow).join("")}</details>`
    : `<section class="md-section md-tone-${g.tone}" data-md-col="${mdEsc(g.key)}">
        <div class="md-sec-head"><span class="md-sec-title">${mdEsc(g.label)}</span><span class="md-count">${g.tasks.length}</span></div>
        ${g.tasks.map(mdRow).join("") || `<div class="md-empty">Nothing here.</div>`}</section>`).join("");
}

// Open tasks in the table; finished ones drop to a folded Done section underneath (shared with List's)
function mdTableHtml(all) {
  const s = mdState.layout.sort;
  const th = (key, label) => key
    ? `<th><button type="button" class="md-th ${s === key ? "active" : ""}" data-md-sort="${key}">${label}${s === key ? " ▾" : ""}</button></th>` : `<th>${label}</th>`;
  const tasks = all.filter(t => t._due !== "done");
  const done = all.filter(t => t._due === "done");
  if (!tasks.length && !done.length) return mdState.layout.search.trim() ? `<div class="card md-empty-all">Nothing matches.</div>` : "";
  return (tasks.length ? `<div class="card md-table-wrap">${mdTable(tasks, th)}</div>` : "")
    + (done.length ? `<details class="md-section md-tone-green md-table-done" data-md-sec="done" ${mdState.open_done ? "open" : ""}>
        <summary class="md-sec-head"><span class="md-sec-title">Done</span><span class="md-count">${done.length}</span></summary>
        <div class="md-table-wrap">${mdTable(done, th)}</div></details>` : "");
}

function mdTable(tasks, th) {
  return `<table class="md-table">
    <thead><tr>${th("title", "Task")}${th("for", "For")}${th("due", "Due")}${th("", "Status")}${th("est", "Hours")}${th("", "From")}<th><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${tasks.map(t => `
      <tr class="pd-row-host ${t.overdue ? "md-tr-overdue" : ""} md-tr-${t.status}" data-md-tr="${t.id}">
        <td>${mdSelBox(t)}${mdPriorityChip(t)}<button type="button" class="md-title" data-md-open="${t.id}" aria-haspopup="dialog">${mdEsc(t.title)}</button>
          ${t.status === "Blocked" && t.blockedReason ? `<div class="md-blocked-reason">Blocked: ${mdEsc(t.blockedReason)}</div>` : ""}${mdWithLine(t)}</td>
        <td>${mdEsc(mdForText(t)) || `<span class="md-muted">–</span>`}</td>
        <td class="${t.overdue ? "md-over" : ""}">${mdDueBtn(t, "md-td-due", t.dueDate ? `${t.overdue ? "Overdue · " : ""}${mdDueText(t)}` : `<span class="md-muted">No date</span>`)}</td>
        <td>${t.status === "Done" ? "Done" : mdPill(t)}</td>
        <td>${t.loggedHours > 0 ? `${mdHours(t.loggedHours)} / ` : ""}${t.estHours != null ? mdHours(t.estHours) : t.loggedHours > 0 ? "–" : ""}${mdLeftText(t)}${mdOverrunChip(t)}</td>
        <td>${t.repeat ? `<span title="${mdEsc(t.repeat.text)}">↻ </span>` : ""}${mdEsc(t.sourceLabel || "")}</td>
        <td class="md-td-tools">${mdTools(t)}</td>
      </tr>`).join("")}</tbody></table>`;
}

function mdToolbarHtml() {
  const L = mdState.layout;
  return `
    <div class="md-seg" role="group" aria-label="Layout">${mdLayouts().map(([v, t]) =>
      `<button type="button" class="${L.view === v ? "active" : ""}" data-md-layout-view="${v}" aria-pressed="${L.view === v}">${t}</button>`).join("")}</div>
    <label class="md-tool ${L.view === "table" ? "hidden" : ""}">Group by<select data-md-layout="group">${MD_GROUPS.map(([v, t]) =>
      `<option value="${v}" ${L.group === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <label class="md-tool">Sort<select data-md-layout="sort">${MD_SORTS.map(([v, t]) =>
      `<option value="${v}" ${L.sort === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <input type="search" class="md-search" data-md-search placeholder="Search tasks…" aria-label="Search tasks" value="${mdEsc(L.search)}" />`;
}

function mdRender() {
  const host = document.getElementById("myDayLists");
  if (!host || !mdState.data || mdState.renderHeld) return;   // held while a title is being renamed
  mdSetBadge(mdState.data.toRespond || 0);
  wbRender();

  const tabs = document.getElementById("myDayTabs");
  tabs.innerHTML = `
    <button type="button" class="md-tab ${mdState.view === "mine" ? "active" : ""}" data-md-view="mine">My tasks</button>
    ${mdIsManager() ? `<button type="button" class="md-tab ${mdState.view === "assigned" ? "active" : ""}" data-md-view="assigned">Assigned by me</button>` : ""}
    <button type="button" class="md-tab ${mdState.view === "repeats" ? "active" : ""}" data-md-view="repeats">Repeating</button>`;
  const toolbar = document.getElementById("myDayToolbar");
  if (mdState.view !== "mine") {
    toolbar.innerHTML = "";
    document.getElementById("myDaySummary").innerHTML = "";
    host.innerHTML = mdState.view === "assigned" && mdIsManager() ? mdAssignedHtml() : mdRepeatsHtml();
    mdSelSync();
    return;
  }

  const sec = mdState.data.sections || {};
  const done = mdState.data.done || [];
  document.getElementById("myDaySummary").innerHTML = `
    ${mdState.data.toRespond ? `<span class="md-sum md-sum-violet"><strong>${mdState.data.toRespond}</strong> to accept or push back</span>` : ""}
    ${sec.chase?.length ? `<span class="md-sum md-sum-red" title="Handed off: the chase date has come, or they're overdue"><strong>${sec.chase.length}</strong> to chase</span>` : ""}
    <span class="md-sum ${sec.overdue?.length ? "md-sum-red" : ""}"><strong>${sec.overdue?.length || 0}</strong> overdue</span>
    <span class="md-sum"><strong>${sec.today?.length || 0}</strong> due today</span>
    <span class="md-sum"><strong>${sec.week?.length || 0}</strong> later this week</span>
    <span class="md-sum ${sec.blocked?.length ? "md-sum-amber" : ""}"><strong>${sec.blocked?.length || 0}</strong> blocked</span>
    ${(sec.chase?.length || 0) + (sec.withOthers?.length || 0) ? `<span class="md-sum md-sum-violet" title="Yours, but someone else is doing them"><strong>${(sec.chase?.length || 0) + (sec.withOthers?.length || 0)}</strong> with others</span>` : ""}
    <span class="md-sum"><strong>${done.length}</strong> done in the last 7 days</span>
    ${(() => {
      const over = Object.values(sec).flat().filter(t => t.estimateState === "Overrunning").length;
      return over ? `<span class="md-sum md-sum-amber" title="Logged hours plus hours left is over the estimate"><strong>${over}</strong> overrunning</span>` : "";
    })()}
    ${mdState.data.accuracy?.ratio != null ? `<span class="md-sum" title="Actual hours ÷ estimate on the ${mdState.data.accuracy.tasks} task${mdState.data.accuracy.tasks === 1 ? "" : "s"} you finished in the last ${mdState.data.accuracy.days} days with an estimate">
      Estimates: you take <strong>${Number(mdState.data.accuracy.ratio).toFixed(1)}×</strong></span>` : ""}`;

  // Keep the search box (and its cursor) when only the results change
  if (!toolbar.querySelector("[data-md-search]") || toolbar.dataset.shape !== mdState.layout.view) {
    toolbar.innerHTML = mdToolbarHtml();
    toolbar.dataset.shape = mdState.layout.view;
  } else {
    toolbar.querySelectorAll("[data-md-layout-view]").forEach(b => b.classList.toggle("active", b.dataset.mdLayoutView === mdState.layout.view));
    toolbar.querySelector('[data-md-layout="group"]').value = mdState.layout.group;
    toolbar.querySelector('[data-md-layout="sort"]').value = mdState.layout.sort;
  }

  const q = mdState.layout.search.trim().toLowerCase();
  const tasks = mdAllTasks().filter(t => mdMatches(t, q)).sort(mdSorter(mdState.layout.sort));
  const openCount = tasks.filter(t => t._due !== "done").length;
  const empty = !q && openCount === 0 ? `<div class="card md-empty-all">No open tasks. Add one above — it's due today unless you say otherwise.</div>` : "";
  host.innerHTML = empty + (mdState.layout.view === "table" ? mdTableHtml(tasks)
    : ["list", "overview"].includes(mdState.layout.view) ? mdListHtml(mdGroups(tasks, mdState.layout.group))
    : mdBoardHtml(mdGroups(tasks, mdState.layout.group)))
    + (q && !tasks.length && mdState.layout.view !== "table" ? `<div class="card md-empty-all">Nothing matches “${mdEsc(mdState.layout.search)}”.</div>` : "");
  if (mdState.openId) document.querySelectorAll(`[data-md-row="${mdState.openId}"], [data-md-card="${mdState.openId}"], [data-md-tr="${mdState.openId}"]`).forEach(r => r.classList.add("pd-row-open"));
  mdSelSync();
}

// Dropping a card on a column: progress changes status, project moves it, due date sets Today or No date
async function mdDropOn(id, colKey) {
  const t = mdFindTask(id);
  if (!t) return;
  const group = mdState.layout.group;
  if (colKey === "done") { if (t.status !== "Done") await mdSetStatus(id, "Done"); return; }
  if (colKey === "WithOthers" || colKey === "withOthers" || colKey === "chase") {
    if (t.status === "Done") { showToast("Reopen it first.", "info"); return; }
    if (t.status !== "WithOthers") mdAskHandOff(id);
    return;
  }
  if (group === "status" || (group === "due" && colKey === "blocked")) {
    const status = colKey === "blocked" ? "Blocked" : colKey;
    if (t.status === status) return;
    if (status === "Blocked") mdAskBlocked(id);
    else await mdSetStatus(id, status);
    return;
  }
  if (t.status === "Done") { showToast("Reopen it first: drop it on To do in the Progress grouping.", "info"); return; }
  if (group === "project") {
    const v = mdForValue(colKey);
    if (v.projectId === (t.projectId || null) && v.departmentId === (t.departmentId || null) && v.workType === (t.workType || null)) return;
    const projectName = v.projectId ? mdState.lookups?.projects?.find(p => p.projectId === v.projectId)?.name ?? null : null;
    const departmentName = v.departmentId ? mdState.lookups?.departments?.find(d => d.departmentId === v.departmentId)?.name ?? null : null;
    await mdPatch(id, { projectId: v.projectId, departmentId: v.departmentId, workType: v.workType, phaseId: null }, null,
      { projectId: v.projectId, departmentId: v.departmentId, workType: v.workType, phaseId: null, phaseName: null, projectName, departmentName });
    return;
  }
  if (colKey === "today") await mdPatch(id, { dueDate: mdTodayYmd() });
  else if (colKey === "noDate") await mdPatch(id, { dueDate: null });
  else { const card = document.querySelector(`[data-md-card="${id}"] [data-md-due]`); if (card) mdDueMenu(card, t); else showToast("Open the task to pick a date for that column.", "info"); }
}

// Repeating: the schedules I own or set up, with when the next copy appears
function mdRepeatsHtml() {
  const list = mdState.repeats;
  if (!list) return pdSkeleton(3);
  const me = getCurrentUserId();
  return `<section class="md-section md-tone-violet">
    <div class="md-sec-head"><span class="md-sec-title">Repeating tasks</span><span class="md-count">${list.length}</span></div>
    ${list.map(r => `<div class="md-row">
      <div class="md-row-main">
        <span class="md-title md-title-plain">${mdEsc(r.title)}</span>
        <div class="md-meta">
          <span class="md-chip md-chip-repeat">↻ ${mdEsc(r.text)}</span>
          ${r.forName ? `<span class="md-chip md-chip-project">${mdEsc(r.forName)}</span>` : ""}
          ${r.assigneeId !== me ? `<span class="md-chip md-chip-person">${mdEsc(r.assigneeName || "")}</span>` : ""}
          <span class="md-chip">${r.nextDate ? `Next copy ${mdDate(r.nextDate).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit" })}` : "No more copies"}</span>
          ${r.openCopies ? `<span class="md-chip ${r.openCopies > 1 ? "md-chip-overdue" : ""}">${r.openCopies} open cop${r.openCopies === 1 ? "y" : "ies"}</span>` : ""}
        </div>
      </div>
      <div class="md-status-btns">
        ${r.newestTaskId ? `<button type="button" class="md-status-btn" data-md-open="${r.newestTaskId}">Edit</button>` : ""}
        <button type="button" class="md-status-btn" data-md-stop-repeat="${r.id}">Stop</button>
      </div>
    </div>`).join("") || `<div class="md-empty">Nothing repeats yet. Open a task and pick how often under Repeat, or set it in More options when you add one.</div>`}
    ${list.length ? `<div class="md-empty">A copy appears on My Day on each scheduled date, even if the last one isn't finished. Edit the newest copy to change future ones.</div>` : ""}
  </section>`;
}

async function mdLoadRepeats() {
  try { mdState.repeats = await apiRequest("/api/tasks/repeats"); } catch (e) { showToast(e.message, "error"); mdState.repeats = []; }
  mdRender();
}

// Assigned by me: open tasks I gave to people, pushed back first
function mdAssignedHtml() {
  const a = mdState.assigned;
  if (!a) return pdSkeleton(4);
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
            : t.departmentName ? `<span class="md-chip md-chip-dept">Dept: ${mdEsc(t.departmentName)}</span>` : mdWorkChip(t)}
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
  { key: "comments", label: d => `Activity${d.comments.filter(c => !c.isSystem).length ? ` (${d.comments.filter(c => !c.isSystem).length})` : ""}` },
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
  const tabs = MD_TABS.filter(x => !x.show || x.show(d));
  if (!tabs.some(x => x.key === mdState.tab)) mdState.tab = "details";
  const panel = (key, html) => `<div class="md-tm-panel" data-md-panel="${key}" role="tabpanel" ${mdState.tab === key ? "" : "hidden"}>${html}</div>`;

  const where = t.projectName ? `<span class="md-chip md-chip-project">${mdEsc(t.projectName)}${t.phaseName ? ` · ${mdEsc(t.phaseName)}` : ""}</span>`
    : t.departmentName ? `<span class="md-chip md-chip-dept">Dept: ${mdEsc(t.departmentName)}</span>` : mdWorkChip(t);
  const due = t.dueDate ? `<span class="md-chip ${t.overdue ? "md-chip-overdue" : ""}">${t.overdue ? "Overdue · " : "Due "}${mdUk(t.dueDate)}</span>` : `<span class="md-chip">No due date</span>`;
  const source = !t.sourceLabel ? ""
    : t.meetingId && hasFeature("Meetings")
      ? `<a class="md-chip md-chip-source" href="#meetings/${t.meetingId}" data-md-close>${mdEsc(t.sourceLabel)}</a>`
      : `<span class="md-chip md-chip-source">${mdEsc(t.sourceLabel)}</span>`;
  // The status pill (click to change), a chase that's due, and ⋯ for everything else; a finished task says when
  const statusBtns = `${mdChaseNow(t)}${isOpen ? mdPill(t)
      : `<span class="md-done-when">${t.status === "Done" ? `Done ${t.completedAt ? mdWhen(t.completedAt) : ""}` : "Cancelled"}</span>`}
    <span class="md-tm-tools">${mdTools(t)}</span>`;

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
      <label>For<select name="for" ${ro}>${mdForOptions(t.projectId, t.departmentId, t.workType)}</select></label>
      <label>Phase<select name="phaseId" ${ro || (t.projectId ? "" : "disabled")}>${mdPhaseOptions(t.projectId, t.phaseId)}</select></label>
      <label>Start<input type="date" name="startDate" value="${t.startDate || ""}" ${ro} /></label>
      <label>Due<input type="date" name="dueDate" value="${t.dueDate || ""}" ${ro} /></label>
      <label>Priority<select name="priority" ${ro}>${mdPriorityOptions(t.priority)}</select></label>
      <label>Estimated hours<input type="number" name="estHours" min="0.25" max="999" step="0.25" value="${t.estHours ?? ""}" ${ro || (t.estLocked && !mdIsManager() ? "disabled" : "")}
        ${t.estLocked ? `title="Fixed once time is logged${mdIsManager() ? ": give a reason to change it" : ". Change the hours left on the Time tab instead."}"` : ""} /></label>
      ${t.estLocked && mdIsManager() && t.canEdit ? `<label class="md-wide md-est-reason hidden">Why is the estimate changing?<input name="estReason" maxlength="400" placeholder="Time is logged against this task, so the change is noted on it" /></label>` : ""}
      ${!t.meetingId && (isOpen || t.repeat) ? mdRepeatHtml(t.repeat, t.dueDate, ro || (isOpen ? "" : "disabled")) : ""}
      ${mdIsManager() && t.canEdit && !t.meetingId && isOpen
        ? `<label class="md-wide">Assigned to<select name="assigneeId">${mdPeopleOptions(t.assigneeId)}</select></label>`
        : !mine ? `<label class="md-wide">Assigned to<input value="${mdEsc(t.assigneeName || "")}" disabled /></label>` : ""}
      <label class="md-wide">Notes<textarea name="notes" rows="6" ${ro}>${mdEsc(t.notes || "")}</textarea></label>
      ${t.departmentId ? `<div class="md-wide md-muted">Hours logged on this task go on your timesheet as Department support for ${mdEsc(t.departmentName || "")}.</div>`
        : t.workType ? `<div class="md-wide md-muted">Hours logged on this task go on your timesheet as ${mdEsc(t.workType)}.</div>` : ""}
      ${t.canEdit ? `<div class="md-wide md-actions">
        <button type="submit" class="primary-btn">Save changes</button>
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
      <div><span>Estimated${t.estLocked ? " 🔒" : ""}</span><strong>${t.estHours != null ? mdHours(t.estHours) : "—"}</strong></div>
      <div><span>Logged</span><strong>${mdHours(t.loggedHours)}</strong></div>
      <div><span>Left</span><strong>${t.remainingHours != null ? mdHours(t.remainingHours) : "—"}</strong></div>
      <div><span>Forecast</span><strong>${t.forecastHours != null ? mdHours(t.forecastHours) : "—"}</strong></div>
      <div><span>${isOpen ? "Variance" : "Actual vs est"}</span><strong class="${t.varianceHours > 0 ? "md-over" : t.varianceHours < 0 ? "md-under" : ""}">${t.varianceHours != null
        ? `${t.varianceHours > 0 ? "+" : t.varianceHours < 0 ? "−" : ""}${mdHours(Math.abs(t.varianceHours))}${t.variancePct ? ` <small>(${t.variancePct > 0 ? "+" : "−"}${Math.abs(t.variancePct)}%)</small>` : ""}` : "—"}</strong></div>
    </div>
    ${t.estimateText ? `<div class="md-est-state md-est-${t.estimateState}">${mdEsc(t.estimateText.charAt(0).toUpperCase() + t.estimateText.slice(1))}</div>`
      : t.estimateState === "OnTrack" && t.loggedHours > 0 ? `<div class="md-est-state md-est-OnTrack">On track</div>` : ""}
    ${isOpen && t.canEdit ? `<form class="md-left-form" data-md-remaining="${t.id}">
      <label>How much is left?<input type="number" name="remainingHours" min="0" max="999" step="0.25" value="${t.remainingHours ?? ""}" placeholder="hours" /></label>
      <button type="submit" class="secondary-btn">Save</button>
      <span class="md-muted">Your own judgement, not just the estimate less the hours logged.</span>
    </form>` : ""}
    ${d.time.length ? `<table class="md-time"><thead><tr><th>Date</th><th>Hours</th><th>Who</th></tr></thead><tbody>${d.time.map(e =>
      `<tr><td>${mdUk(e.entryDate)}</td><td>${mdHours(e.hours)}</td><td>${mdEsc(e.userName)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="md-muted">No hours logged yet.</div>`}
    ${d.plan?.length && typeof plTaskBlocksHtml === "function" ? `<h4 class="pl-parts-h">In the week planner</h4>${plTaskBlocksHtml(d.plan, null)}` : ""}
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
        <div class="md-meta">${mdPriorityChip(t)}${where}${due}${mdRepeatChip(t)}${t.sourceLabel === "repeats" ? "" : source}</div>
      </div>
      <button type="button" class="md-tm-x" data-md-close aria-label="Close">×</button>
    </header>
    <div class="md-tm-bar">${statusBtns}</div>
    ${t.status === "Blocked" && t.blockedReason ? `<div class="md-blocked-reason">Blocked: ${mdEsc(t.blockedReason)}</div>` : ""}
    ${mdWithLine(t)}
    ${assignBox}
    <nav class="md-tm-tabs" role="tablist">${tabs.map(x =>
      `<button type="button" role="tab" class="md-tm-tab ${mdState.tab === x.key ? "active" : ""}" aria-selected="${mdState.tab === x.key}" data-md-tab="${x.key}">${x.label(d)}</button>`).join("")}</nav>
    <div class="md-tm-body">
      ${panel("details", details)}${panel("comments", comments)}${panel("time", time)}${tabs.some(x => x.key === "files") ? panel("files", files) : ""}
    </div>`;
}

// The task opens in a side panel over the list (the list stays usable: click another title to switch,
// Esc or × to close). It sits inside the My Work page, so the page's own click / submit / change
// handlers drive it. A background reload doesn't redraw it while you're part-way through editing.
function mdShowTask(force = false) {
  let el = document.getElementById("mdTaskModal");
  if (!mdState.openId) { el?.remove(); return; }
  const host = document.getElementById("myDayContent");
  if (!host) return;
  if (!el) {
    el = document.createElement("aside");
    el.id = "mdTaskModal";
    el.className = "pd-panel md-task-panel";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-labelledby", "mdTaskTitle");
    el.innerHTML = `<div class="md-task-modal"></div>`;
    el.addEventListener("input", e => { if (e.target.closest("form[data-md-edit]")) mdState.panelDirty = true; });
    host.appendChild(el);
  } else if (mdState.panelDirty && !force && mdState.detail?.task?.id === Number(el.dataset.taskId)) {
    return;   // keep what's being typed; Save or reopening redraws it
  }
  el.dataset.taskId = mdState.openId;
  const box = el.querySelector(".md-task-modal");
  const scroll = box.querySelector(".md-tm-body")?.scrollTop || 0;
  box.innerHTML = mdTaskHtml();
  const body = box.querySelector(".md-tm-body");
  if (body && mdState.detail?.task?.id === mdState.openId) body.scrollTop = scroll;
  document.querySelectorAll("[data-md-row].pd-row-open, [data-md-card].pd-row-open, [data-md-tr].pd-row-open").forEach(r => r.classList.remove("pd-row-open"));
  document.querySelectorAll(`[data-md-row="${mdState.openId}"], [data-md-card="${mdState.openId}"], [data-md-tr="${mdState.openId}"]`).forEach(r => r.classList.add("pd-row-open"));
}

// Leaving a task with unsaved edits in the panel saves them (the same as Save changes). False when
// they can't be saved as they are: the browser points at the field and the panel stays.
function mdSavePanelIfDirty() {
  if (!mdState.panelDirty) return true;
  const form = document.querySelector("#mdTaskModal form[data-md-edit]");
  if (!form) return true;
  if (!form.reportValidity()) return false;
  form.requestSubmit();
  return true;
}

async function mdOpenTask(id) {
  const switching = mdState.openId !== id;
  if (switching && mdState.openId && !mdSavePanelIfDirty()) return;
  mdState.openId = id;
  if (switching) { mdState.detail = null; mdState.tab = "details"; mdState.panelDirty = false; }
  mdShowTask(true);
  await mdLoadDetail(id, true);
  if (switching) document.querySelector("#mdTaskModal .md-tm-x")?.focus();
}

function mdCloseTask() {
  const id = mdState.openId;
  mdState.openId = null;
  mdState.detail = null;
  mdState.panelDirty = false;
  document.getElementById("mdTaskModal")?.remove();
  document.querySelectorAll(".pd-row-open").forEach(r => r.classList.remove("pd-row-open"));
  document.querySelector(`[data-md-row="${id}"] [data-md-open], [data-md-card="${id}"] [data-md-open], [data-md-tr="${id}"] [data-md-open]`)?.focus();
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
  const m = document.getElementById("mdModal");
  m?.pdOnClose?.();   // e.g. the diary saves its notes
  m?.remove();
}

// id: one task, or an array of ids when several are picked
function mdAskBlocked(id) {
  const m = mdModal(`
    <h3>What's ${Array.isArray(id) ? `${id.length} tasks` : "it"} blocked by?</h3>
    <form id="mdBlockedForm" class="form-stack">
      <label>Reason<textarea name="reason" rows="3" maxlength="500" required placeholder="e.g. Waiting for parts from the supplier"></textarea></label>
      <div class="md-actions"><button type="submit" class="primary-btn">Mark blocked</button><button type="button" class="secondary-btn" data-md-modal-close>Cancel</button></div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  m.querySelector("#mdBlockedForm").addEventListener("submit", async e => {
    e.preventDefault();
    const reason = e.target.reason.value.trim();
    if (!reason) return;
    mdCloseModal();
    if (Array.isArray(id)) mdBulkStatus("Blocked", reason, id);
    else mdSetStatus(id, "Blocked", reason);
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
      <label>Start<input type="date" name="startDate" value="${mdYmd(new Date())}" title="Plan my week won't plan it before this" /></label>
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
          startDate: f.startDate.value || null,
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
// Logging from an open task then asks "How much is left?", pre-filled with what was left less these
// hours (accept, edit, or tick Finished); at 0 it asks how much more instead.
function mdAskLogTime(task, afterDone) {
  const remaining = task.estHours != null ? Number(task.estHours) - Number(task.loggedHours || 0) : null;
  const leftBefore = afterDone ? null : task.remainingHours ?? (remaining != null ? Math.max(0, remaining) : null);
  const hours = afterDone ? (task.loggedHours > 0 ? (remaining > 0 ? remaining : "") : (task.estHours ?? "")) : "";
  const workTypes = mdState.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const m = mdModal(`
    <h3>${task.projectName ? `Log hours against ${mdEsc(task.projectName)}?`
      : task.departmentName ? `Log hours to department support for ${mdEsc(task.departmentName)}?`
      : task.workType ? `Log hours to ${mdEsc(task.workType)}?` : "Log hours to your timesheet?"}</h3>
    <p class="md-muted">${mdEsc(task.title)}${task.loggedHours > 0 ? ` · ${mdHours(task.loggedHours)} logged so far` : ""}</p>
    <form id="mdLogForm" class="md-log-form">
      <label>Hours<input type="number" name="hours" min="0.25" max="15" step="0.25" value="${hours}" required /></label>
      <label>Date<input type="date" name="date" value="${mdYmd(new Date())}" max="${mdYmd(new Date())}" required /></label>
      ${task.projectId || task.departmentId || task.workType ? "" : `<label>Work type<select name="workType">${workTypes.map(w => `<option ${w === "Other" ? "selected" : ""}>${w}</option>`).join("")}</select></label>`}
      ${afterDone ? "" : `
      <label class="md-left-label"><span data-md-left-q>How much is left?</span><input type="number" name="remainingHours" min="0" max="999" step="0.25" placeholder="hours" /></label>
      <label class="md-check"><input type="checkbox" name="finished" /> Finished: nothing left, mark it done</label>`}
      <div class="md-log-msg form-message"></div>
      <div class="md-actions">
        <button type="submit" class="primary-btn">Log hours</button>
        <button type="button" class="secondary-btn" data-md-modal-close>${afterDone ? "Skip" : "Cancel"}</button>
      </div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  const lf = m.querySelector("#mdLogForm");
  if (lf.remainingHours) {
    let edited = false;
    const sync = () => {
      const finished = lf.finished.checked;
      lf.remainingHours.disabled = finished;
      if (finished) { lf.remainingHours.value = 0; return; }
      if (!edited) lf.remainingHours.value = leftBefore == null ? "" : Math.max(0, leftBefore - Number(lf.hours.value || 0));
      // The estimate's used up but the task isn't finished: how much more?
      const usedUp = leftBefore != null && lf.remainingHours.value !== "" && Number(lf.remainingHours.value) === 0;
      lf.querySelector("[data-md-left-q]").textContent = usedUp ? "Estimate used up – how much more?" : "How much is left?";
    };
    lf.hours.addEventListener("input", sync);
    lf.finished.addEventListener("change", () => { if (!lf.finished.checked) edited = false; sync(); });
    lf.remainingHours.addEventListener("input", () => { edited = true; sync(); });
    sync();
  }
  lf.addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    const finished = !!f.finished?.checked;
    try {
      const res = await apiRequest(`/api/tasks/${task.id}/log-time`, {
        method: "POST",
        body: JSON.stringify({
          hours: Number(f.hours.value), date: f.date.value, workType: f.workType?.value || null,
          remainingHours: f.remainingHours && !finished && f.remainingHours.value !== "" ? Number(f.remainingHours.value) : null,
          finished
        })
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
    if (document.getElementById("plannerHost")?.hidden === false) plLoad();   // the Week tray follows the task list
    wbLoad();
    if (mdState.view === "assigned") { await mdLoadAssigned(); return; }
    mdRender();
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function mdLoadDetail(id, force = false) {
  try {
    const d = await apiRequest(`/api/tasks/${id}`);
    if (mdState.openId !== id) return;   // switched to another task meanwhile
    if (mdState.panelDirty && !force) return;   // keep the edits being typed in the panel
    mdState.detail = d;
  } catch (e) {
    mdCloseTask();
    showToast(e.message, "error");
    return;
  }
  if (mdState.openId === id) mdShowTask(force);
}

// The status changes on screen at once and saves behind it. Done then offers to log the hours, with
// an Undo on the toast (not for repeating tasks: their next copy is already made).
async function mdSetStatus(id, status, reason = null) {
  const t = mdAnyTask(id);
  let was = null;
  const res = await pdSave({
    apply: () => {
      was = mdLocal(id, { status, blockedReason: status === "Blocked" ? reason : null,
        completedAt: status === "Done" ? mdNowUtc() : null });
    },
    save: () => apiRequest(`/api/tasks/${id}/status`, { method: "POST", body: JSON.stringify({ status, reason }) }),
    revert: () => { mdRestore(id, was); if (mdState.openId === id) mdLoadDetail(id); },
    done: () => mdQuietRefresh()
  });
  if (!res) return false;
  if (status === "Done") {
    const prev = was?.fields.status;
    if (prev && prev !== "WithOthers" && !t?.repeat)
      showToast("Done", "success", { action: { label: "Undo", run: () => mdSetStatus(id, prev, prev === "Blocked" ? was.fields.blockedReason : null) } });
    mdAskLogTime(res.task || t, true);
  }
  return true;
}

// A field change (due date, priority, title, project…): shows at once, saves behind. `local` is what to
// show if it isn't the same as what's sent; `message` a toast for changes that don't show on the list.
async function mdPatch(id, body, message = null, local = null) {
  let was = null;
  const res = await pdSave({
    apply: () => { was = mdLocal(id, local || body); },
    save: () => apiRequest(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    revert: () => mdRestore(id, was),
    done: () => mdQuietRefresh()
  });
  if (res && message) showToast(message, "success");
  return !!res;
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
            startDate: form.startDate.value || null,
            dueDate: form.dueDate.value || null,
            estHours: form.estHours.value ? Number(form.estHours.value) : null,
            assigneeId: form.assigneeId && !form.assigneeId.disabled ? Number(form.assigneeId.value) : null,
            priority: form.elements.priority?.value || null,
            notes: form.notes.value,
            repeat: mdRepeatValue(form)
          })
        });
        form.reset();
        form.startDate.value = mdYmd(new Date());
        mdSyncPhase(form);
        mdSyncRepeat(form);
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
        startDate: form.startDate.value || null,
        dueDate: form.dueDate.value || null,
        estHours: form.estHours.value ? Number(form.estHours.value) : null,
        notes: form.notes.value
      };
      if (form.elements.priority) body.priority = form.elements.priority.value;
      if (form.estReason) body.estReason = form.estReason.value.trim() || null;
      if (form.assigneeId && !form.assigneeId.disabled) body.assigneeId = Number(form.assigneeId.value);
      // The schedule saves with the rest, but only when it changed
      const box = form.querySelector("[data-md-repeat]");
      const repeat = box ? mdRepeatValue(form) : null;
      const was = box ? JSON.parse(box.dataset.was || "null") : null;
      const norm = r => r ? JSON.stringify({ unit: r.unit, every: r.every || 1, days: r.unit === "Week" ? [...(r.days || [])].sort() : null,
        monthDay: r.unit === "Month" ? r.monthDay : null, endDate: r.endDate || null }) : "null";
      try {
        const res = await apiRequest(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
        let message = res.message;
        if (box && norm(repeat) !== norm(was))
          message = (await apiRequest(`/api/tasks/${id}/repeat`, { method: "PUT", body: JSON.stringify(repeat || { unit: "" }) })).message;
        showToast(message, "success");
        mdState.panelDirty = false;
      } catch (err) { showToast(err.message, "error"); }
      await mdRefresh();
    }


    // "How much is left?" from the Time tab
    if (form.dataset.mdRemaining) {
      e.preventDefault();
      const v = form.remainingHours.value;
      await mdPatch(Number(form.dataset.mdRemaining), { remainingHours: v === "" ? null : Number(v) }, "Hours left saved.");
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

    if (el.dataset.mdPlanit) { const id = Number(el.dataset.mdPlanit); mdCloseTask(); await myWorkTab("week", id); return; }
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
      else if (mdState.view === "repeats") { mdState.repeats = null; mdRender(); await mdLoadRepeats(); }
      else mdRender();
      return;
    }
    if (el.dataset.mdLayoutView) {
      mdState.layout.view = el.dataset.mdLayoutView;
      mdSaveLayout();
      mdRender();
      return;
    }
    if (el.dataset.mdSort) {
      mdState.layout.sort = el.dataset.mdSort;
      mdSaveLayout();
      mdRender();
      return;
    }
    if (el.dataset.mdStopRepeat) {
      // Goes at once with Undo for 5 s; copies already made stay on the list
      const rid = Number(el.dataset.mdStopRepeat);
      const before = mdState.repeats ? [...mdState.repeats] : null;
      const r = before?.find(x => x.id === rid);
      pdUndoable({
        message: `Stopped repeating “${r?.title || "this task"}”`,
        apply: () => { if (mdState.repeats) mdState.repeats = mdState.repeats.filter(x => x.id !== rid); mdRender(); },
        revert: () => { if (before) mdState.repeats = before; mdRender(); },
        commit: () => apiRequest(`/api/tasks/repeats/${rid}/stop`, { method: "POST" }),
        done: async () => { try { mdState.data = await apiRequest("/api/tasks/my"); if (mdState.view === "repeats") await mdLoadRepeats(); } catch { /* next load */ } }
      });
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
    if (el.dataset.mdHandoff) { mdAskHandOff(Number(el.dataset.mdHandoff)); return; }
    if (el.dataset.mdChase) { mdAskChase(Number(el.dataset.id), el.dataset.mdChase); return; }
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
      if (mdSavePanelIfDirty()) mdCloseTask();
      return;
    }
    if (el.dataset.mdCancel) { mdCancelTask(Number(el.dataset.mdCancel)); return; }
    // The status pill, ⋯, the priority chip and the due date open their menus
    if (el.dataset.mdPill || el.dataset.mdMenu || el.dataset.mdPrio || el.dataset.mdDue) {
      const t = mdAnyTask(Number(el.dataset.mdPill || el.dataset.mdMenu || el.dataset.mdPrio || el.dataset.mdDue));
      if (!t) return;
      if (el.dataset.mdPill) mdStatusMenu(el, t);
      else if (el.dataset.mdMenu) mdTaskMenu(el, t);
      else if (el.dataset.mdPrio) mdPriorityMenu(el, t);
      else mdDueMenu(el, t);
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
      const projectId = Number(el.value);
      await mdPatch(Number(el.dataset.mdPick), { projectId }, null,
        { projectId, projectHint: null, projectName: mdState.lookups?.projects?.find(p => p.projectId === projectId)?.name ?? null });
      return;
    }
    // Picking a project or department refreshes that form's phase list
    if (el.name === "for") mdSyncPhase(el.form);
    if (el.name === "rpPreset" || el.name === "rpUnit") mdSyncRepeat(el.form);
    if (el.dataset.mdLayout) {
      mdState.layout[el.dataset.mdLayout] = el.value;
      mdSaveLayout();
      mdRender();
      return;
    }
    if (el.dataset.mdStatusSelect) {
      const id = Number(el.dataset.mdStatusSelect);
      // The prompts save it; until then it shows as it was
      if (el.value === "Blocked") { mdAskBlocked(id); mdRender(); }
      else if (el.value === "WithOthers") { mdAskHandOff(id); mdRender(); }
      else await mdSetStatus(id, el.value);
    }
  });

  page.addEventListener("input", e => {
    // A manager changing an estimate that's fixed by logged time says why
    if (e.target.name === "estHours" && e.target.form?.dataset.mdEdit) {
      const reason = e.target.form.querySelector(".md-est-reason");
      const was = mdState.detail?.task?.estHours;
      reason?.classList.toggle("hidden", Number(e.target.value || 0) === Number(was ?? 0));
    }
    if (e.target.dataset.mdSearch === undefined) return;
    mdState.layout.search = e.target.value;
    mdRender();
  });

  // Board: drag a card onto another column (the email drop above only reacts to files)
  const cardType = "text/x-pd-task";
  page.addEventListener("dragstart", e => {
    const card = e.target.closest?.("[data-md-card]");
    if (!card) return;
    e.dataTransfer.setData(cardType, card.dataset.mdCard);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("md-dragging");
  });
  page.addEventListener("dragend", e => {
    e.target.closest?.("[data-md-card]")?.classList.remove("md-dragging");
    page.querySelectorAll(".md-col-over").forEach(c => c.classList.remove("md-col-over"));
  });
  page.addEventListener("dragover", e => {
    const col = e.target.closest?.(".md-col[data-md-col]");
    if (!col || ![...e.dataTransfer.types].includes(cardType)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    page.querySelectorAll(".md-col-over").forEach(c => c !== col && c.classList.remove("md-col-over"));
    col.classList.add("md-col-over");
  });
  page.addEventListener("drop", async e => {
    const col = e.target.closest?.(".md-col[data-md-col]");
    const id = e.dataTransfer?.getData(cardType);
    if (!col || !id) return;
    e.preventDefault();
    e.stopPropagation();
    col.classList.remove("md-col-over");
    await mdDropOn(Number(id), col.dataset.mdCol);
  });

  // Right-click a task: the same menu as ⋯ (a link, a box being typed in or selected text keeps the browser's own)
  page.addEventListener("contextmenu", e => {
    const host = e.target.closest?.("[data-md-row], [data-md-card], [data-md-tr]");
    if (!host || e.target.closest("a, input, textarea, select") || String(window.getSelection()).trim()) return;
    const t = mdFindTask(Number(host.dataset.mdRow || host.dataset.mdCard || host.dataset.mdTr));
    if (!t) return;
    e.preventDefault();
    mdTaskMenu({ x: e.clientX, y: e.clientY }, t);
  });

  // Remember which collapsed sections are open across refreshes
  page.addEventListener("toggle", e => {
    const key = e.target.dataset?.mdSec;
    if (key) mdState[`open_${key}`] = e.target.open;
  }, true);

  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (document.getElementById("mdModal")) mdCloseModal();
    else if (document.getElementById("mdTaskModal")) { if (mdSavePanelIfDirty()) mdCloseTask(); }
    else if (mdState.sel.size && page.offsetParent !== null) mdSelClear();
  });
  document.addEventListener("pd:page", e => { if (e.detail !== "myDay" && mdState.sel.size) { mdState.sel.clear(); mdState.selLast = null; } });

  // Picking: the tick box (Shift for a run), or Ctrl-, ⌘- or Shift-click on a plain part of a task
  page.addEventListener("click", e => {
    const box = e.target.closest?.("[data-md-sel]");
    if (box) { e.stopPropagation(); mdSelToggle(Number(box.dataset.mdSel), e.shiftKey); return; }
    if (!(e.ctrlKey || e.metaKey || e.shiftKey)) return;
    const row = e.target.closest?.("#myDayLists [data-md-row], #myDayLists [data-md-card], #myDayLists [data-md-tr]");
    if (!row || e.target.closest("button, a, input, select, textarea, label")) return;
    const id = Number(row.dataset.mdRow || row.dataset.mdCard || row.dataset.mdTr);
    if (!mdFindTask(id)?.canEdit) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    mdSelToggle(id, e.shiftKey);
  }, true);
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
        <header id="wbHead" class="wb-head" hidden></header>
        <nav id="mwTabs" class="mw-tabs hidden" role="tablist" aria-label="My Work">
          <button type="button" role="tab" data-mw-tab="today">Today</button>
          <button type="button" role="tab" data-mw-tab="week">Week</button>
        </nav>
        <section class="card md-quick">
          <form id="mdQuickForm" class="md-quick-row" autocomplete="off">
            <input id="mdQuickInput" maxlength="300" placeholder="Add a task… e.g. Check coater tension #coating @fri ~2h" aria-label="Quick add a task" />
            <button type="submit" class="primary-btn">Add</button>
            <button type="button" class="secondary-btn" id="mdMoreBtn">More options</button>
            <button type="button" class="secondary-btn hidden" id="mdEmailBtn" data-feature="EmailCapture" title="Turn a saved Outlook email (.msg or .eml) into a task">From email…</button>
            <input type="file" id="mdEmailInput" accept=".msg,.eml" hidden />
          </form>
          <p class="md-hint"><code>#word</code> project · <code>@today</code> <code>@tomorrow</code> <code>@fri</code> <code>@31/10</code> <code>@nodate</code> due · <code>^mon</code> <code>^16/11</code> start · <code>~2h</code> <code>~30m</code> estimate. Due today unless you say; a start with no due date means it's planned by hand.
            <span class="hidden" data-feature="EmailCapture"><br>Drag an email from Outlook anywhere onto this page to make it a task. Can't drag? Save the email to your desktop and drop the file.</span></p>
          <form id="mdFullForm" class="md-edit hidden" autocomplete="off">
            <label class="md-wide">Title<input name="title" maxlength="200" required /></label>
            <label>For<select name="for"></select></label>
            <label>Phase<select name="phaseId" disabled></select></label>
            <label>Start<input type="date" name="startDate" title="Plan my week won't plan it before this" /></label>
            <label>Due<input type="date" name="dueDate" required title="When it's needed by: Plan my week plans it between the start and due dates" /></label>
            <label>Priority<select name="priority">${mdPriorityOptions("Normal")}</select></label>
            <label>Estimated hours<input type="number" name="estHours" min="0.25" max="999" step="0.25" /></label>
            ${mdRepeatHtml(null, null)}
            <label class="md-wide hidden" id="mdAssignLabel">Assign to<select name="assigneeId" disabled></select></label>
            <label class="md-wide">Notes<textarea name="notes" rows="2"></textarea></label>
            <div class="md-wide md-actions"><button type="submit" class="primary-btn">Add task</button><button type="button" class="secondary-btn" data-md-full-cancel>Cancel</button></div>
          </form>
        </section>
        <div id="mdTodayArea">
          <div id="wbFocus"></div>
          <div id="plTodayHost"></div>
          <div id="wbGrid" class="wb-grid">
            <div class="wb-main">
              <div id="myDayTabs" class="md-tabs"></div>
              <div id="myDaySummary" class="md-summary"></div>
              <div id="myDayToolbar" class="md-toolbar"></div>
              <div id="myDayLists">${pdSkeleton(5)}</div>
            </div>
            <div id="wbSide" class="wb-side" hidden></div>
          </div>
        </div>
        <div id="plannerHost" hidden></div>`;
      host.querySelector("#mwTabs").addEventListener("click", e => {
        const tab = e.target.closest("[data-mw-tab]")?.dataset.mwTab;
        if (tab) myWorkTab(tab);
      });
      mdBind();
      mdBindDrop();
      wbBind(host);
      mdLoadLayout();
    }
    applyFeatureVisibility();

    try {
      [mdState.lookups, mdState.data] = await Promise.all([
        apiRequest("/api/tasks/lookups"),
        apiRequest("/api/tasks/my")
      ]);
    } catch (e) {
      document.getElementById("myDayLists").innerHTML = `<div class="card"><h3>My Work failed to load</h3><p>${mdEsc(e.message)}</p></div>`;
      return;
    }

    const full = document.getElementById("mdFullForm");
    const keepFor = full.elements.for.value;
    const kept = mdForValue(keepFor);
    full.elements.for.innerHTML = mdForOptions(kept.projectId, kept.departmentId, kept.workType);
    const keepPhase = full.phaseId.value;
    mdSyncPhase(full);
    full.phaseId.value = keepPhase;
    if (!full.startDate.value) full.startDate.value = mdYmd(new Date());
    // Managers can give a new task to someone else; the field is left out for everyone else
    const assign = full.assigneeId;
    document.getElementById("mdAssignLabel").classList.toggle("hidden", !mdIsManager());
    assign.disabled = !mdIsManager();
    if (mdIsManager()) assign.innerHTML = mdPeopleOptions(assign.value || getCurrentUserId());

    wbLoad();
    if (mdState.view === "assigned") await mdLoadAssigned();
    else if (mdState.view === "repeats") await mdLoadRepeats();
    else mdRender();
    if (mdState.openId) await mdLoadDetail(mdState.openId);
    await myWorkTab(location.hash.startsWith("#myDay/week") ? "week" : "today", null, true);
  }
};

// My Work: Today (the task list, with today's planned blocks on top) and, with the Planner flag,
// Week. The tab is in the address (#myDay, #myDay/week) so it can be bookmarked. highlight:
// a task to point out in the Week tray ("Plan it").
async function myWorkTab(tab, highlight = null, fromLoad = false) {
  const planner = hasFeature("Planner");
  if (!planner) tab = "today";
  document.getElementById("mwTabs")?.classList.toggle("hidden", !planner);
  document.querySelectorAll("[data-mw-tab]").forEach(b => {
    b.classList.toggle("active", b.dataset.mwTab === tab);
    b.setAttribute("aria-selected", String(b.dataset.mwTab === tab));
  });
  document.getElementById("mdTodayArea").hidden = tab !== "today";
  document.getElementById("plannerHost").hidden = tab !== "week";
  const hash = tab === "week" ? "#myDay/week" : "#myDay";
  if (!location.hash.startsWith(hash) && (!fromLoad || location.hash.startsWith("#myDay"))) history.replaceState(null, "", hash);
  if (tab === "week") {
    // #myDay/week?user=12&start=2026-11-09: a manager looking at someone's week from the Team Overview
    const q = new URLSearchParams(location.hash.split("?")[1] || "");
    if (q.get("user")) { plState.viewUser = Number(q.get("user")); plState.start = q.get("start"); plState.proposal = null; }
    else if (!fromLoad) plState.viewUser = null;
    await plannerWeek(document.getElementById("plannerHost"), { highlight });
  }
  else if (planner) await plannerToday(document.getElementById("plTodayHost"));
  else document.getElementById("plTodayHost").innerHTML = "";
}

window.myDayModule = myDayModule;
