// ============================================================
// MY DAY — personal task list (My Tasks feature). Quick-add at the top, then Overdue,
// Today, This week, Later / No date (collapsed) and Blocked. Marking a task done offers
// to log its hours to the timesheet.
// ============================================================

const mdState = {
  data: null,          // /api/tasks/my
  lookups: null,       // /api/tasks/lookups
  openId: null,        // task whose detail panel is open
  detail: null         // /api/tasks/{id}
};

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
  { key: "later",   label: "Later",     tone: "slate", collapsed: true },
  { key: "noDate",  label: "No date",   tone: "slate", collapsed: true },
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

  const buttons = isOpen && t.canEdit
    ? `<div class="md-status-btns" role="group" aria-label="Status">${MD_STATUSES.map(s =>
        `<button type="button" class="md-status-btn ${t.status === s.key ? "active md-s-" + s.key : ""}" data-md-status="${s.key}" data-id="${t.id}">${s.label}</button>`).join("")}</div>`
    : t.status === "Done"
      ? `<div class="md-status-btns"><span class="md-done-when">Done ${t.completedAt ? mdWhen(t.completedAt) : ""}</span>${t.canEdit ? `<button type="button" class="md-status-btn" data-md-status="ToDo" data-id="${t.id}">Reopen</button>` : ""}</div>`
      : "";

  return `
    <div class="md-row ${t.overdue ? "md-row-overdue" : ""} md-row-${t.status}" data-md-row="${t.id}">
      <div class="md-row-main">
        <button type="button" class="md-title" data-md-open="${t.id}" aria-expanded="${mdState.openId === t.id}">${mdEsc(t.title)}</button>
        <div class="md-meta">${project}${due}${hours}${source}${comments}</div>
        ${t.status === "Blocked" && t.blockedReason ? `<div class="md-blocked-reason">Blocked: ${mdEsc(t.blockedReason)}</div>` : ""}
      </div>
      ${buttons}
    </div>
    ${mdState.openId === t.id ? `<div class="md-detail" id="mdDetail">${mdDetailHtml()}</div>` : ""}`;
}

function mdSection(s, list) {
  const body = list.length ? list.map(mdRow).join("") : `<div class="md-empty">Nothing here.</div>`;
  const head = `<span class="md-sec-title">${s.label}</span><span class="md-count">${list.length}</span>`;
  if (s.collapsed) {
    const open = list.some(t => t.id === mdState.openId) || mdState[`open_${s.key}`];
    return `<details class="md-section md-tone-${s.tone}" data-md-sec="${s.key}" ${open ? "open" : ""}>
      <summary class="md-sec-head">${head}</summary>${body}</details>`;
  }
  if (!list.length && (s.key === "overdue" || s.key === "blocked")) return "";
  return `<section class="md-section md-tone-${s.tone}"><div class="md-sec-head">${head}</div>${body}</section>`;
}

function mdRender() {
  const host = document.getElementById("myDayLists");
  if (!host || !mdState.data) return;
  const sec = mdState.data.sections || {};
  const done = mdState.data.done || [];
  const total = MD_SECTIONS.reduce((n, s) => n + (sec[s.key]?.length || 0), 0);

  document.getElementById("myDaySummary").innerHTML = `
    <span class="md-sum ${sec.overdue?.length ? "md-sum-red" : ""}"><strong>${sec.overdue?.length || 0}</strong> overdue</span>
    <span class="md-sum"><strong>${sec.today?.length || 0}</strong> due today</span>
    <span class="md-sum"><strong>${sec.week?.length || 0}</strong> later this week</span>
    <span class="md-sum ${sec.blocked?.length ? "md-sum-amber" : ""}"><strong>${sec.blocked?.length || 0}</strong> blocked</span>
    <span class="md-sum"><strong>${done.length}</strong> done in the last 7 days</span>`;

  host.innerHTML = (total === 0 ? `<div class="card md-empty-all">No open tasks. Add one above — it's due today unless you say otherwise.</div>` : "")
    + MD_SECTIONS.map(s => mdSection(s, sec[s.key] || [])).join("")
    + (done.length ? `<details class="md-section md-tone-green" data-md-sec="done" ${mdState.open_done || done.some(t => t.id === mdState.openId) ? "open" : ""}>
        <summary class="md-sec-head"><span class="md-sec-title">Done (last 7 days)</span><span class="md-count">${done.length}</span></summary>
        ${done.map(mdRow).join("")}</details>` : "");
}

function mdDetailHtml() {
  const d = mdState.detail;
  if (!d) return `<div class="md-muted">Loading…</div>`;
  const t = d.task;
  const ro = t.canEdit ? "" : "disabled";
  const isOpen = t.status !== "Done" && t.status !== "Cancelled";
  const remaining = t.estHours != null ? Number(t.estHours) - Number(t.loggedHours || 0) : null;

  return `
    <div class="md-detail-grid">
      <form class="md-edit" data-md-edit="${t.id}">
        <label class="md-wide">Title<input name="title" maxlength="200" value="${mdEsc(t.title)}" ${ro} required /></label>
        <label>Project<select name="projectId" data-md-project ${ro}>${mdProjectOptions(t.projectId)}</select></label>
        <label>Phase<select name="phaseId" ${ro}>${mdPhaseOptions(t.projectId, t.phaseId)}</select></label>
        <label>Due<input type="date" name="dueDate" value="${t.dueDate || ""}" ${ro} /></label>
        <label>Estimated hours<input type="number" name="estHours" min="0.25" max="999" step="0.25" value="${t.estHours ?? ""}" ${ro} /></label>
        <label class="md-wide">Notes<textarea name="notes" rows="3" ${ro}>${mdEsc(t.notes || "")}</textarea></label>
        ${t.canEdit ? `<div class="md-wide md-actions">
          <button type="submit" class="primary-btn">Save changes</button>
          ${isOpen ? `<button type="button" class="secondary-btn" data-md-cancel="${t.id}">Cancel task</button>` : ""}
          ${t.status === "Cancelled" ? `<button type="button" class="secondary-btn" data-md-status="ToDo" data-id="${t.id}">Reopen</button>` : ""}
          <button type="button" class="secondary-btn" data-md-close>Close</button>
        </div>` : `<div class="md-wide md-actions"><button type="button" class="secondary-btn" data-md-close>Close</button></div>`}
      </form>

      <div class="md-side">
        <div class="md-hours-box">
          <div><span>Estimated</span><strong>${t.estHours != null ? mdHours(t.estHours) : "—"}</strong></div>
          <div><span>Logged</span><strong>${mdHours(t.loggedHours)}</strong></div>
          <div><span>Left</span><strong class="${remaining != null && remaining < 0 ? "md-over" : ""}">${remaining != null ? mdHours(remaining) : "—"}</strong></div>
        </div>
        ${d.time.length ? `<table class="md-time"><tbody>${d.time.map(e =>
          `<tr><td>${mdUk(e.entryDate)}</td><td>${mdHours(e.hours)}</td><td>${mdEsc(e.userName)}</td></tr>`).join("")}</tbody></table>` : ""}
        ${t.assigneeId === getCurrentUserId() ? `<button type="button" class="secondary-btn" data-md-log="${t.id}">Log time…</button>` : ""}

        <div class="md-comments">
          <strong>Comments and history</strong>
          ${d.comments.length ? d.comments.map(c => `
            <div class="md-comment ${c.isSystem ? "md-comment-sys" : ""}">
              <span class="md-comment-when">${mdWhen(c.createdAt)} · ${mdEsc(c.userName)}</span>
              <div>${mdEsc(c.text).replace(/\n/g, "<br>")}</div>
            </div>`).join("") : `<div class="md-muted">None yet.</div>`}
          ${t.canEdit ? `<form class="md-comment-form" data-md-comment="${t.id}">
            <textarea name="text" rows="2" maxlength="2000" placeholder="Add a progress note…"></textarea>
            <button type="submit" class="secondary-btn">Add comment</button>
          </form>` : ""}
        </div>
      </div>
    </div>
    <div class="md-muted md-created">Added ${mdWhen(t.createdAt)}${t.createdByName ? ` by ${mdEsc(t.createdByName)}` : ""}.</div>`;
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

// "Log hours against [project]?" — after Done, or from the task detail
function mdAskLogTime(task, afterDone) {
  const remaining = task.estHours != null ? Number(task.estHours) - Number(task.loggedHours || 0) : null;
  const hours = task.loggedHours > 0 ? (remaining > 0 ? remaining : "") : (task.estHours ?? "");
  const workTypes = mdState.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const m = mdModal(`
    <h3>${task.projectName ? `Log hours against ${mdEsc(task.projectName)}?` : "Log hours to your timesheet?"}</h3>
    <p class="md-muted">${mdEsc(task.title)}${task.loggedHours > 0 ? ` · ${mdHours(task.loggedHours)} logged so far` : ""}</p>
    <form id="mdLogForm" class="md-log-form">
      <label>Hours<input type="number" name="hours" min="0.25" max="15" step="0.25" value="${hours}" required /></label>
      <label>Date<input type="date" name="date" value="${mdYmd(new Date())}" max="${mdYmd(new Date())}" required /></label>
      ${task.projectId ? "" : `<label>Work type<select name="workType">${workTypes.map(w => `<option ${w === "Other" ? "selected" : ""}>${w}</option>`).join("")}</select></label>`}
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
    if (mdState.openId) await mdLoadDetail(mdState.openId, false);
    mdRender();
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function mdLoadDetail(id, render = true) {
  try {
    mdState.detail = await apiRequest(`/api/tasks/${id}`);
  } catch (e) {
    mdState.openId = null;
    mdState.detail = null;
    showToast(e.message, "error");
  }
  if (render) mdRender();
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
            projectId: form.projectId.value ? Number(form.projectId.value) : null,
            phaseId: form.phaseId.value ? Number(form.phaseId.value) : null,
            dueDate: form.dueDate.value || null,
            estHours: form.estHours.value ? Number(form.estHours.value) : null,
            notes: form.notes.value
          })
        });
        form.reset();
        form.dueDate.value = mdYmd(new Date());
        form.phaseId.innerHTML = mdPhaseOptions(null, null);
        form.classList.add("hidden");
        showToast(res.message, "success");
        await mdRefresh();
      } catch (err) { showToast(err.message, "error"); }
    }

    if (form.dataset.mdEdit) {
      e.preventDefault();
      const id = Number(form.dataset.mdEdit);
      await mdPatch(id, {
        title: form.elements.title.value,
        projectId: form.projectId.value ? Number(form.projectId.value) : null,
        phaseId: form.phaseId.value ? Number(form.phaseId.value) : null,
        dueDate: form.dueDate.value || null,
        estHours: form.estHours.value ? Number(form.estHours.value) : null,
        notes: form.notes.value
      }, "Task saved.");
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
    const el = e.target.closest("button");
    if (!el) return;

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
      const id = Number(el.dataset.mdOpen);
      if (mdState.openId === id) { mdState.openId = null; mdState.detail = null; mdRender(); return; }
      mdState.openId = id;
      mdState.detail = null;
      mdRender();
      await mdLoadDetail(id);
      return;
    }
    if (el.dataset.mdClose !== undefined) {
      mdState.openId = null;
      mdState.detail = null;
      mdRender();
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
    // Row prompt after quick-add matched no project / several
    if (el.dataset.mdPick && el.value) {
      await mdPatch(Number(el.dataset.mdPick), { projectId: Number(el.value) }, "Project set.");
      return;
    }
    // A project change refreshes that form's phase list
    if (el.name === "projectId") {
      const phase = el.form?.phaseId;
      if (phase) phase.innerHTML = mdPhaseOptions(el.value || null, null);
    }
  });

  // Remember which collapsed sections are open across refreshes
  page.addEventListener("toggle", e => {
    const key = e.target.dataset?.mdSec;
    if (key) mdState[`open_${key}`] = e.target.open;
  }, true);

  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && document.getElementById("mdModal")) mdCloseModal();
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
          </form>
          <p class="md-hint"><code>#word</code> project · <code>@today</code> <code>@tomorrow</code> <code>@fri</code> <code>@31/10</code> <code>@nodate</code> due · <code>~2h</code> <code>~30m</code> estimate. Due today unless you say.</p>
          <form id="mdFullForm" class="md-edit hidden" autocomplete="off">
            <label class="md-wide">Title<input name="title" maxlength="200" required /></label>
            <label>Project<select name="projectId"></select></label>
            <label>Phase<select name="phaseId"></select></label>
            <label>Due<input type="date" name="dueDate" /></label>
            <label>Estimated hours<input type="number" name="estHours" min="0.25" max="999" step="0.25" /></label>
            <label class="md-wide">Notes<textarea name="notes" rows="2"></textarea></label>
            <div class="md-wide md-actions"><button type="submit" class="primary-btn">Add task</button><button type="button" class="secondary-btn" data-md-full-cancel>Cancel</button></div>
          </form>
        </section>
        <div id="myDaySummary" class="md-summary"></div>
        <div id="myDayLists"><div class="card md-muted">Loading your tasks…</div></div>`;
      mdBind();
    }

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
    const keepProject = full.projectId.value;
    full.projectId.innerHTML = mdProjectOptions(keepProject);
    full.phaseId.innerHTML = mdPhaseOptions(keepProject || null, full.phaseId.value);
    if (!full.dueDate.value) full.dueDate.value = mdYmd(new Date());

    if (mdState.openId) await mdLoadDetail(mdState.openId, false);
    mdRender();
  }
};

window.myDayModule = myDayModule;
