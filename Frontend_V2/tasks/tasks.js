// ============================================================
// PD TASKS (/tasks/) — the signed-in person's own task list, made for a phone: add, tick off,
// change status and due date, notes and comments, log hours. Uses the My Tasks API and shares
// the main platform's sign-in (pd_token in localStorage, same site), so signing in on either
// carries over. Projects, giving tasks out, repeats and email capture stay on the full My Day.
// ============================================================

const tk = { data: null, tab: "open", detail: null, openId: null, loadedAt: 0, saving: null, lookups: null };

const TK_SECTIONS = [
  ["chase", "Chases due"], ["overdue", "Overdue"], ["today", "Today"], ["blocked", "Blocked"],
  ["week", "This week"], ["later", "Later"], ["noDate", "No date"], ["withOthers", "With others"]
];
const TK_STATUSES = [["ToDo", "To do"], ["InProgress", "In progress"], ["Blocked", "Blocked"], ["Done", "Done"]];

// ── Helpers ──────────────────────────────────────────────────────────────────

function tkEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function tkYmd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function tkDate(ymd) {
  const [y, m, d] = String(ymd).split("T")[0].split("-").map(Number);
  return new Date(y, m - 1, d);
}
function tkAddDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return tkYmd(d);
}
function tkHours(v) {
  const n = Number(v || 0);
  return `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0$/, "")}h`;
}
// API timestamps are UTC without a zone marker — read them as UTC
function tkWhen(v) {
  const s = String(v || "");
  return new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + "Z")
    .toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function tkDue(ymd) {
  if (!ymd) return "";
  const today = tk.data?.today || tkYmd(new Date());
  const diff = Math.round((tkDate(ymd) - tkDate(today)) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return tkDate(ymd).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "2-digit" });
}
function tkFor(t) {
  if (t.projectName) return t.phaseName ? `${t.projectName} · ${t.phaseName}` : t.projectName;
  if (t.departmentName) return `Dept: ${t.departmentName}`;
  if (t.workType) return t.workType;
  return t.projectHint ? `#${t.projectHint}` : "";
}
function tkFind(id) {
  const d = tk.data;
  if (!d) return null;
  return Object.values(d.sections || {}).flat().concat(d.done || []).find(t => t.id === id) || null;
}

function tkToast(message, type = "info", actions = []) {
  const host = document.getElementById("toastHost");
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${tkEsc(message)}</span>${actions.map((a, i) => `<button type="button" data-i="${i}">${tkEsc(a.label)}</button>`).join("")}`;
  toast.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
    toast.remove();
    actions[Number(b.dataset.i)].run();
  }));
  host.appendChild(toast);
  setTimeout(() => toast.remove(), actions.length ? 6000 : 3500);
}

// Like apiRequest, but a lapsed sign-in goes back to the sign-in screen
async function tkReq(path, options = {}) {
  const headers = { Authorization: `Bearer ${apiState.token}` };
  if (options.body) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  } catch {
    throw new Error("Can't reach the PD server. Are you on the work Wi-Fi?");
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (res.status === 401) {
    tkShowLogin("Your sign-in has run out. Sign in again.");
    const e = new Error("Signed out");
    e.quiet = true;
    throw e;
  }
  if (!res.ok) {
    const e = new Error(data?.message || data?.detail || data?.title || (typeof data === "string" && data) || "Something went wrong. Try again.");
    e.status = res.status;
    throw e;
  }
  return data;
}

function tkFail(e) {
  if (!e.quiet) tkToast(e.message, "error");
}

// ── Sign in ──────────────────────────────────────────────────────────────────

function tkShowLogin(message = "") {
  setSession("", null);
  tk.data = null;
  tkCloseSheet(true);
  document.getElementById("tkApp").classList.add("hidden");
  document.getElementById("tkLogin").classList.remove("hidden");
  document.getElementById("tkLoginMsg").textContent = message;
}

function tkShowApp() {
  const user = getSessionUser() || {};
  const name = user.fullName || user.FullName || user.username || "";
  const day = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  document.getElementById("tkWho").textContent = name ? `${day} · ${name.split(" ")[0]}` : day;
  document.getElementById("tkLogin").classList.add("hidden");
  document.getElementById("tkApp").classList.remove("hidden");
  tkLoad();
  tkReq("/api/tasks/lookups").then(l => { tk.lookups = l; }).catch(() => { /* only used for the work-type names */ });
  // Today and Week (the calendar) only with the Planner switch on
  tkReq("/api/me/features").then(f => {
    tk.features = new Set(f.features || []);
    document.querySelectorAll("[data-tk-plan-tab]").forEach(b => b.classList.toggle("hidden", !tk.features.has("Planner")));
  }).catch(() => { /* the list still works */ });
}

document.getElementById("tkLoginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const msg = document.getElementById("tkLoginMsg");
  const btn = e.target.querySelector("button");
  msg.textContent = "";
  btn.disabled = true;
  try {
    const res = await api.login(document.getElementById("tkUsername").value.trim(), document.getElementById("tkPassword").value);
    setSession(res.token, res.user);
    document.getElementById("tkPassword").value = "";
    tkShowApp();
  } catch (err) {
    msg.textContent = /fetch/i.test(err.message) ? "Can't reach the PD server. Are you on the work Wi-Fi?" : err.message;
  }
  btn.disabled = false;
});

document.getElementById("tkSignOut").addEventListener("click", () => tkShowLogin());

// ── The list ─────────────────────────────────────────────────────────────────

async function tkLoad() {
  try {
    tk.data = await tkReq("/api/tasks/my");
    tk.loadedAt = Date.now();
    tkRender();
  } catch (e) {
    if (e.quiet) return;
    document.getElementById("tkList").innerHTML = e.status === 403
      ? tkEmpty("My Tasks isn't switched on for your account yet. Ask an admin to turn it on.")
      : tkEmpty(`${tkEsc(e.message)} <button class="tk-text-btn" data-tk-retry>Try again</button>`);
  }
}

function tkEmpty(html) {
  return `<div class="tk-empty">${html}</div>`;
}

function tkRow(t) {
  const done = t.status === "Done";
  const forText = tkFor(t);
  const meta = [
    !done && t.dueDate ? `<span class="tk-due${t.overdue ? " late" : ""}">${tkDue(t.dueDate)}</span>` : "",
    done && t.completedAt ? `<span>Done ${tkWhen(t.completedAt)}</span>` : "",
    forText ? `<span class="tk-for">${tkEsc(forText)}</span>` : "",
    t.status === "InProgress" ? `<span class="tk-pill prog">In progress</span>` : "",
    t.status === "Blocked" ? `<span class="tk-pill blocked">Blocked</span>` : "",
    t.status === "WithOthers" ? `<span class="tk-pill${t.chaseDue ? " blocked" : ""}">With ${tkEsc(t.withName || "others")} · ${tkEsc(t.chaseText || "")}</span>` : "",
    t.priority === "High" ? `<span class="tk-pill blocked">High</span>` : "",
    t.awaitingAnswer ? `<span class="tk-pill new">New${t.assignedByName ? ` from ${tkEsc(t.assignedByName)}` : ""}</span>` : "",
    t.repeat ? `<span title="${tkEsc(t.repeat.text)}">↻</span>` : "",
    t.commentCount ? `<span title="Comments">💬 ${t.commentCount}</span>` : ""
  ].filter(Boolean).join("");
  return `<div class="tk-task${done ? " done" : ""}" data-task="${t.id}">
    <button class="tk-check" data-tk-check="${t.id}" aria-label="${done ? "Not done yet" : "Mark done"}">${done ? "✓" : ""}</button>
    <button class="tk-body" data-tk-open="${t.id}">
      <span class="tk-title">${tkEsc(t.title)}</span>
      ${meta ? `<span class="tk-meta">${meta}</span>` : ""}
    </button>
  </div>`;
}

function tkRender() {
  const d = tk.data;
  const list = document.getElementById("tkList");
  const open = d ? Object.values(d.sections || {}).flat() : [];
  document.getElementById("tkOpenCount").textContent = d ? open.length : "";
  document.getElementById("tkDoneCount").textContent = d ? (d.done || []).length : "";
  document.querySelectorAll("[data-tk-tab]").forEach(b => b.classList.toggle("on", b.dataset.tkTab === tk.tab));
  if (window.tpDrawer) tpDrawer();
  if (tk.tab === "today" || tk.tab === "week") { tpRender(); return; }   // the calendar (tasks-plan.js)
  if (!d) { list.innerHTML = tkEmpty("Loading…"); return; }

  if (tk.tab === "done") {
    list.innerHTML = (d.done || []).length
      ? `<p class="tk-hint">Finished in the last 7 days. Tick one again to reopen it.</p><section class="tk-group">${d.done.map(tkRow).join("")}</section>`
      : tkEmpty("Nothing finished in the last 7 days.");
    return;
  }
  list.innerHTML = open.length
    ? TK_SECTIONS.filter(([key]) => (d.sections[key] || []).length).map(([key, name]) => `
      <section class="tk-group tk-${key}">
        <h2>${name}<span>${d.sections[key].length}</span></h2>
        ${d.sections[key].map(tkRow).join("")}
      </section>`).join("")
    : tkEmpty("Nothing on your list. Add a task above.");
}

// Tick a task off (or reopen it from Done), with Undo
async function tkToggleDone(id) {
  const t = tkFind(id);
  if (!t) return;
  const was = t.status;
  const to = was === "Done" ? "ToDo" : "Done";
  document.querySelector(`[data-task="${id}"]`)?.classList.add(to === "Done" ? "ticking" : "unticking");
  try {
    const res = await tkReq(`/api/tasks/${id}/status`, { method: "POST", body: JSON.stringify({ status: to }) });
    await tkLoad();
    const actions = [{ label: "Undo", run: () => tkSetStatus(id, was, was === "Blocked" ? t.blockedReason : null) }];
    if (to === "Done" && res.task?.assigneeId === getCurrentUserId()) actions.push({ label: "Log hours", run: () => tkOpen(id, "log") });
    tkToast(to === "Done" ? "Done." : "Reopened.", "success", actions);
  } catch (e) {
    tkFail(e);
    tkRender();
  }
}

async function tkSetStatus(id, status, reason = null) {
  try {
    const res = await tkReq(`/api/tasks/${id}/status`, { method: "POST", body: JSON.stringify({ status, reason }) });
    await tkLoad();
    if (tk.openId === id) await tkLoadDetail(id);
    return res;
  } catch (e) {
    tkFail(e);
    return null;
  }
}

document.getElementById("tkAdd").addEventListener("submit", async e => {
  e.preventDefault();
  const input = document.getElementById("tkAddText");
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  try {
    const res = await tkReq("/api/tasks/quick", { method: "POST", body: JSON.stringify({ text }) });
    input.value = "";
    tk.tab = "open";
    await tkLoad();
    tkToast(res.message || "Added.", "success", [{ label: "Open", run: () => tkOpen(res.task.id) }]);
    document.querySelector(`[data-task="${res.task.id}"]`)?.classList.add("fresh");
  } catch (err) {
    tkFail(err);
  }
  btn.disabled = false;
});

const tkAddText = document.getElementById("tkAddText");
tkAddText.addEventListener("focus", () => document.getElementById("tkAddHint").classList.remove("hidden"));
tkAddText.addEventListener("blur", () => setTimeout(() => document.getElementById("tkAddHint").classList.add("hidden"), 150));

document.getElementById("tkRefresh").addEventListener("click", async e => {
  e.currentTarget.classList.add("spin");
  if (tk.tab === "today" || tk.tab === "week") tp.data = null;
  await tkLoad();
  e.currentTarget.classList.remove("spin");
});

document.getElementById("tkApp").addEventListener("click", e => {
  const el = e.target.closest("[data-tk-tab], [data-tk-check], [data-tk-open], [data-tk-retry]");
  if (!el) return;
  if (el.dataset.tkTab) { tk.tab = el.dataset.tkTab; tkRender(); window.scrollTo(0, 0); }
  else if (el.dataset.tkCheck) tkToggleDone(Number(el.dataset.tkCheck));
  else if (el.dataset.tkOpen) tkOpen(Number(el.dataset.tkOpen));
  else if (el.hasAttribute("data-tk-retry")) { tk.data = null; tkRender(); tkLoad(); }
});

// Back on the page after a while (phone unlocked, tab switched): fetch again
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && apiState.token && Date.now() - tk.loadedAt > 60000 && !tk.openId) tkLoad();
});

// ── One task (full-screen sheet) ─────────────────────────────────────────────

async function tkOpen(id, focus = "") {
  tk.openId = id;
  tk.focus = focus;
  const sheet = document.getElementById("tkSheet");
  sheet.innerHTML = `<div class="tk-sheet-card"><div class="tk-empty">Loading…</div></div>`;
  sheet.classList.remove("hidden");
  document.body.classList.add("tk-sheet-open");
  if (history.state?.tkTask !== id) history.pushState({ tkTask: id }, "");
  await tkLoadDetail(id);
}

async function tkLoadDetail(id) {
  try {
    tk.detail = await tkReq(`/api/tasks/${id}`);
  } catch (e) {
    tkFail(e);
    tkCloseSheet();
    return;
  }
  if (tk.openId !== id) return;
  tkRenderSheet();
}

async function tkCloseSheet(quiet = false) {
  if (!tk.openId) return;
  if (tk.saving) await tk.saving;   // a note being saved as the sheet closes
  tk.openId = null;
  tk.detail = null;
  document.getElementById("tkSheet").classList.add("hidden");
  document.getElementById("tkSheet").innerHTML = "";
  document.body.classList.remove("tk-sheet-open");
  if (!quiet && history.state?.tkTask) history.back();
}

// The phone's back button closes the task instead of leaving the page
window.addEventListener("popstate", () => {
  if (tk.openId && !history.state?.tkTask) tkCloseSheet(true);
});

function tkRenderSheet() {
  const { task: t, comments = [] } = tk.detail;
  const me = getCurrentUserId();
  const isMine = t.assigneeId === me;
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const forText = tkFor(t);
  const sheet = document.getElementById("tkSheet");
  const userNotes = comments.filter(c => !c.isSystem).length;
  const workTypes = tk.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const est = t.estHours != null ? ` of ${tkHours(t.estHours)}` : "";

  sheet.innerHTML = `
  <div class="tk-sheet-card" role="dialog" aria-modal="true" aria-label="Task">
    <header class="tk-sheet-head">
      <button class="tk-icon-btn" data-tk-close aria-label="Back to the list">&#x2190;</button>
      <span>${t.sourceLabel ? tkEsc(t.sourceLabel) : "Task"}</span>
      <button class="tk-check${t.status === "Done" ? " on" : ""}" data-tk-sheet-check aria-label="${t.status === "Done" ? "Not done yet" : "Mark done"}">${t.status === "Done" ? "✓" : ""}</button>
    </header>

    <div class="tk-sheet-body">
      <textarea id="tkTitle" class="tk-title-input" rows="1" maxlength="200" aria-label="Title" ${t.canEdit ? "" : "readonly"}>${tkEsc(t.title)}</textarea>
      <div class="tk-sub">
        ${forText ? `<span>${tkEsc(forText)}</span>` : ""}
        ${t.repeat ? `<span>↻ ${tkEsc(t.repeat.text)}</span>` : ""}
        ${t.meetingTitle ? `<span>Meeting: ${tkEsc(t.meetingTitle)}</span>` : ""}
      </div>

      ${t.awaitingAnswer ? `
      <div class="tk-answer">
        <p><strong>${tkEsc(t.assignedByName || "Someone")}</strong> gave you this task.</p>
        <div class="tk-row">
          <button class="primary-btn" data-tk-accept>Accept</button>
          <button class="secondary-btn" data-tk-pushback-show>Push back</button>
        </div>
        <form id="tkPushBack" class="tk-inline-form hidden">
          <textarea name="comment" rows="2" maxlength="2000" placeholder="Why it should go back (they'll see this)" required></textarea>
          <button class="secondary-btn" type="submit">Send back</button>
        </form>
      </div>` : ""}

      <div class="tk-status" role="group" aria-label="Status">
        ${TK_STATUSES.map(([key, name]) => `<button data-tk-status="${key}" class="s-${key}${t.status === key ? " on" : ""}">${name}</button>`).join("")}
      </div>
      ${t.status === "Blocked" && t.blockedReason ? `<p class="tk-blocked-why">Blocked: ${tkEsc(t.blockedReason)}</p>` : ""}
      ${t.status === "WithOthers" ? `<p class="tk-blocked-why">With ${tkEsc(t.withName || "others")} · ${tkEsc(t.chaseText || "")}${t.chaseCount ? ` · chased ${t.chaseCount}×` : ""}</p>
        ${t.canEdit ? `<div class="tk-row"><button class="secondary-btn" data-tk-chased>Chased: still with them</button></div>` : ""}` : ""}
      <form id="tkBlockForm" class="tk-inline-form hidden">
        <input name="reason" maxlength="500" placeholder="What's it waiting on?" required />
        <button class="primary-btn" type="submit">Block</button>
      </form>

      ${!t.projectId && !t.departmentId && t.canEdit ? `
      <div class="tk-field">
        <span>Type</span>
        <div class="tk-due-row" role="group" aria-label="Type of work">
          ${workTypes.map(w => `<button class="tk-chip${t.workType === w ? " on" : ""}" data-tk-work="${tkEsc(w)}" aria-pressed="${t.workType === w}">${tkEsc(w)}</button>`).join("")}
        </div>
      </div>` : ""}

      <div class="tk-field">
        <span>Start</span>
        <div class="tk-due-row">
          <input type="date" id="tkStartInput" value="${t.startDate || ""}" aria-label="Start date" />
          ${t.startDate ? `<button class="tk-chip" data-tk-start="">Clear</button>` : ""}
        </div>
      </div>

      <div class="tk-field">
        <span>Due</span>
        <div class="tk-due-row">
          <input type="date" id="tkDueInput" value="${t.dueDate || ""}" aria-label="Due date" />
          <button class="tk-chip" data-tk-due="${tkAddDays(0)}">Today</button>
          <button class="tk-chip" data-tk-due="${tkAddDays(1)}">Tomorrow</button>
          ${t.dueDate ? `<button class="tk-chip" data-tk-due="">Clear</button>` : ""}
        </div>
      </div>

      <label class="tk-field">
        <span>Notes</span>
        <textarea id="tkNotes" rows="4" maxlength="20000" placeholder="Details, steps, part numbers…">${tkEsc(t.notes || "")}</textarea>
      </label>
      <p id="tkSaved" class="tk-saved"></p>

      ${isMine ? `
      <section class="tk-block" id="tkLogBlock">
        <h3>Log time <span>${t.loggedHours > 0 ? `${tkHours(t.loggedHours)} logged${est}` : t.estHours != null ? `estimate ${tkHours(t.estHours)}` : ""}${isOpen && t.remainingHours != null && (t.loggedHours > 0 || Number(t.remainingHours) !== Number(t.estHours)) ? ` · ${tkHours(t.remainingHours)} left` : ""}</span></h3>
        ${t.estimateText ? `<p class="tk-over ${t.estimateState === "Overrunning" || t.estimateState === "FinishedOver" ? "" : "tk-under"}">${tkEsc(t.estimateText.charAt(0).toUpperCase() + t.estimateText.slice(1))}</p>` : ""}
        <form id="tkLogForm" class="tk-log">
          <input type="number" name="hours" min="0.25" max="15" step="0.25" inputmode="decimal" placeholder="Hours" aria-label="Hours" required />
          <input type="date" name="date" value="${tkAddDays(0)}" max="${tkAddDays(0)}" aria-label="Date" required />
          ${t.projectId || t.departmentId || t.workType ? "" : `<select name="workType" aria-label="Work type">${workTypes.map(w => `<option ${w === "Other" ? "selected" : ""}>${tkEsc(w)}</option>`).join("")}</select>`}
          ${isOpen ? `<label class="tk-left"><span data-tk-left-q>How much is left?</span>
            <input type="number" name="remainingHours" min="0" max="999" step="0.25" inputmode="decimal" placeholder="Hours left" /></label>
          <label class="tk-finished"><input type="checkbox" name="finished" /> Finished: mark it done</label>` : ""}
          <button class="primary-btn" type="submit">Log</button>
        </form>
        <p class="tk-hint">${t.projectName ? `Goes on your timesheet against ${tkEsc(t.projectName)}.`
          : t.departmentName ? `Goes on your timesheet as department support for ${tkEsc(t.departmentName)}.`
          : t.workType ? `Goes on your timesheet as ${tkEsc(t.workType)}.`
          : "Goes on your timesheet under the work type you pick."}</p>
      </section>` : ""}

      <section class="tk-block">
        <h3>Comments <span>${userNotes || ""}</span></h3>
        <form id="tkCommentForm" class="tk-comment-add">
          <textarea name="text" rows="2" maxlength="4000" placeholder="Add a comment…" required></textarea>
          <button class="primary-btn" type="submit">Add</button>
        </form>
        <ul class="tk-comments">
          ${comments.slice().reverse().map(c => `
            <li class="${c.isSystem ? "sys" : ""}">
              <span class="tk-comment-when">${tkWhen(c.createdAt)} · ${tkEsc(c.userName)}</span>
              <span class="tk-comment-text">${tkEsc(c.text)}</span>
            </li>`).join("") || `<li class="sys">No comments yet.</li>`}
        </ul>
      </section>

      ${t.status !== "Cancelled" && t.status !== "Done" && t.canEdit && !t.meetingId ? `<button class="tk-text-btn tk-cancel" data-tk-cancel>Cancel this task</button>` : ""}
    </div>
  </div>`;

  const title = document.getElementById("tkTitle");
  const grow = () => { title.style.height = "auto"; title.style.height = `${title.scrollHeight}px`; };
  grow();
  title.addEventListener("input", grow);
  title.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } });
  title.addEventListener("change", () => {
    const v = title.value.trim();
    if (!v) { title.value = t.title; grow(); return; }
    tkPatch({ title: v }, "Title saved.");
  });
  document.getElementById("tkNotes").addEventListener("change", e => tkPatch({ notes: e.target.value }, "Notes saved."));
  document.getElementById("tkDueInput").addEventListener("change", e => tkPatch({ dueDate: e.target.value || null }, "Due date changed.", true));
  document.getElementById("tkStartInput").addEventListener("change", e => tkPatch({ startDate: e.target.value || null }, "Start date changed.", true));

  // "How much is left?" follows the hours typed (what was left less them) until it's edited
  const lf = document.getElementById("tkLogForm");
  if (lf?.remainingHours) {
    const leftBefore = t.remainingHours ?? (t.estHours != null ? Math.max(0, Number(t.estHours) - Number(t.loggedHours || 0)) : null);
    let edited = false;
    const sync = () => {
      lf.remainingHours.disabled = lf.finished.checked;
      if (lf.finished.checked) { lf.remainingHours.value = 0; return; }
      if (!edited) lf.remainingHours.value = leftBefore == null ? "" : Math.max(0, leftBefore - Number(lf.hours.value || 0));
      const usedUp = leftBefore != null && lf.remainingHours.value !== "" && Number(lf.remainingHours.value) === 0;
      lf.querySelector("[data-tk-left-q]").textContent = usedUp ? "Estimate used up – how much more?" : "How much is left?";
    };
    lf.hours.addEventListener("input", sync);
    lf.finished.addEventListener("change", () => { if (!lf.finished.checked) edited = false; sync(); });
    lf.remainingHours.addEventListener("input", () => { edited = true; sync(); });
    sync();
  }

  if (tk.focus === "log") document.getElementById("tkLogBlock")?.scrollIntoView({ block: "center" });
  tk.focus = "";
}

// Saves a change from the sheet; a date change moves the task between sections, so redraw
async function tkPatch(body, message, redraw = false) {
  const id = tk.openId;
  const work = (async () => {
    try {
      await tkReq(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      const saved = document.getElementById("tkSaved");
      if (saved) {
        saved.textContent = message;
        setTimeout(() => { if (saved.textContent === message) saved.textContent = ""; }, 2500);
      }
      await tkLoad();
      if (redraw && tk.openId === id) await tkLoadDetail(id);
    } catch (e) {
      tkFail(e);
    }
  })();
  tk.saving = work;
  await work;
  if (tk.saving === work) tk.saving = null;
}

document.getElementById("tkSheet").addEventListener("click", async e => {
  const el = e.target.closest("[data-tk-close], [data-tk-sheet-check], [data-tk-status], [data-tk-due], [data-tk-start], [data-tk-work], [data-tk-accept], [data-tk-pushback-show], [data-tk-cancel], [data-tk-chased]");
  if (!el || !tk.detail) return;
  const t = tk.detail.task;

  if (el.hasAttribute("data-tk-close")) return tkCloseSheet();

  if (el.hasAttribute("data-tk-sheet-check")) {
    const to = t.status === "Done" ? "ToDo" : "Done";
    if (await tkSetStatus(t.id, to)) tkToast(to === "Done" ? "Done." : "Reopened.", "success");
    return;
  }

  if (el.hasAttribute("data-tk-chased")) {
    try {
      const r = await tkReq(`/api/tasks/${t.id}/chase`, { method: "POST", body: JSON.stringify({ outcome: "still" }) });
      tkToast(r.message, "success");
      await tkLoad();
      if (tk.openId === t.id) await tkLoadDetail(t.id);
    } catch (err) { tkFail(err); }
    return;
  }

  if (el.dataset.tkStatus) {
    const to = el.dataset.tkStatus;
    if (to === "Blocked") {
      const form = document.getElementById("tkBlockForm");
      form.classList.remove("hidden");
      form.reason.value = t.status === "Blocked" ? t.blockedReason || "" : "";
      form.reason.focus();
      return;
    }
    if (to !== t.status && await tkSetStatus(t.id, to)) tkToast(TK_STATUSES.find(s => s[0] === to)[1] + ".", "success");
    return;
  }

  if (el.dataset.tkStart !== undefined) {
    document.getElementById("tkStartInput").value = "";
    return tkPatch({ startDate: null }, "Start date cleared.", true);
  }

  if (el.dataset.tkDue !== undefined) {
    document.getElementById("tkDueInput").value = el.dataset.tkDue;
    return tkPatch({ dueDate: el.dataset.tkDue || null }, "Due date changed.", true);
  }

  // Tapping the chosen type again clears it
  if (el.dataset.tkWork !== undefined) {
    const w = tk.detail.task.workType === el.dataset.tkWork ? null : el.dataset.tkWork;
    return tkPatch({ workType: w }, w ? `Set as ${w}.` : "Type cleared.", true);
  }

  if (el.hasAttribute("data-tk-accept")) {
    try {
      const res = await tkReq(`/api/tasks/${t.id}/accept`, { method: "POST" });
      tkToast(res.message || "Accepted.", "success");
      await tkLoad();
      await tkLoadDetail(t.id);
    } catch (err) { tkFail(err); }
    return;
  }

  if (el.hasAttribute("data-tk-pushback-show")) {
    const form = document.getElementById("tkPushBack");
    form.classList.remove("hidden");
    form.comment.focus();
    return;
  }

  if (el.hasAttribute("data-tk-cancel")) {
    if (!confirm(`Cancel "${t.title}"? It comes off your list. Nothing is deleted.`)) return;
    if (await tkSetStatus(t.id, "Cancelled")) {
      await tkCloseSheet();
      tkToast("Task cancelled.", "success", [{ label: "Undo", run: () => tkSetStatus(t.id, t.status, t.blockedReason) }]);
    }
  }
});

document.getElementById("tkSheet").addEventListener("submit", async e => {
  e.preventDefault();
  if (!tk.detail) return;
  const f = e.target;
  const t = tk.detail.task;
  const btn = f.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    if (f.id === "tkBlockForm") {
      if (await tkSetStatus(t.id, "Blocked", f.reason.value.trim())) tkToast("Blocked.", "success");
    } else if (f.id === "tkPushBack") {
      const res = await tkReq(`/api/tasks/${t.id}/push-back`, { method: "POST", body: JSON.stringify({ comment: f.comment.value.trim() }) });
      tkToast(res.message || "Sent back.", "success");
      await tkLoad();
      await tkCloseSheet();
    } else if (f.id === "tkCommentForm") {
      await tkReq(`/api/tasks/${t.id}/comments`, { method: "POST", body: JSON.stringify({ text: f.text.value.trim() }) });
      await tkLoad();
      await tkLoadDetail(t.id);
      tkToast("Comment added.", "success");
    } else if (f.id === "tkLogForm") {
      const res = await tkReq(`/api/tasks/${t.id}/log-time`, {
        method: "POST",
        body: JSON.stringify({
          hours: Number(f.hours.value), date: f.date.value, workType: f.workType?.value || null,
          remainingHours: f.remainingHours && !f.finished.checked && f.remainingHours.value !== "" ? Number(f.remainingHours.value) : null,
          finished: !!f.finished?.checked
        })
      });
      tkToast(res.message || "Hours logged.", "success");
      if (f.finished?.checked) await tkLoad();
      await tkLoadDetail(t.id);
    }
  } catch (err) {
    tkFail(err);
  }
  if (document.body.contains(btn)) btn.disabled = false;
});

// ── Start ────────────────────────────────────────────────────────────────────

if (apiState.token && apiState.user) {
  tkRender();
  tkShowApp();
} else {
  tkShowLogin();
}
