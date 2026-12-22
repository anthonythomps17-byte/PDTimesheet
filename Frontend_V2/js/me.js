// ============================================================
// ME — PERSONAL DASHBOARD
// ============================================================

const meState = {};

function meUserId()  { const u = window.getSessionUser?.(); return Number(u?.userId||u?.UserId||0); }
function meName()    { const u = window.getSessionUser?.(); return u?.fullName||u?.FullName||u?.username||"Me"; }
function meToday()   { return new Date().toISOString().slice(0,10); }
function meFYStart() {
  const now = new Date();
  const y   = now.getMonth()+1 >= 4 ? now.getFullYear() : now.getFullYear()-1;
  return `${y}-04-01`;
}
function meWeekStart(d = new Date()) {
  const x = new Date(d);
  x.setHours(0,0,0,0);
  x.setDate(x.getDate() - ((x.getDay()+6)%7));
  // Use local date parts to avoid UTC offset shifting the date
  const y  = x.getFullYear();
  const m  = String(x.getMonth()+1).padStart(2,"0");
  const dy = String(x.getDate()).padStart(2,"0");
  return `${y}-${m}-${dy}`;
}
function meUkDate(v) {
  const s = String(v||"").split("T")[0], p = s.split("-");
  return p.length===3 ? `${p[2]}/${p[1]}/${p[0]}` : s;
}
function meMoney(v) {
  return "£"+Number(v||0).toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2});
}
function meNum(v,dp=1) { return Number(v||0).toFixed(dp); }
function mePct(a,b)    { return b>0 ? Math.min((a/b)*100,100).toFixed(1) : "0.0"; }

function meBar(pct, col) {
  const w = Math.min(Number(pct)||0, 100);
  return `<div style="height:6px;background:var(--surface-soft);border-radius:999px;overflow:hidden;margin-top:4px;">
    <div style="height:100%;width:${w}%;background:${col||"#0a7b8e"};border-radius:999px;transition:width .5s;"></div>
  </div>`;
}

// Count working days between two dates (Mon-Fri, excl bank holidays)
function meWorkingDays(start, end, bankHolidays = []) {
  let count = 0;
  const s  = new Date(start + "T00:00:00");
  const e  = new Date(end   + "T00:00:00");
  // Accept Set, Array, or anything else safely
  const bh = bankHolidays instanceof Set ? bankHolidays :
             Array.isArray(bankHolidays) ? new Set(bankHolidays.map(b => String(b).split("T")[0])) :
             new Set();
  for (let d = new Date(s); d <= e; d.setDate(d.getDate()+1)) {
    const dow = d.getDay();
    if (dow > 0 && dow < 6 && !bh.has(d.toISOString().slice(0,10))) count++;
  }
  return count;
}

// ── My Priorities ─────────────────────────────────────────────────────────────

// Work types: the same colours here and on the Dashboard
const ME_TYPE = { Project: "#0f94a8", Support: "#d98a00", Training: "#6b5bc7", Admin: "#5b8f1f", Reporting: "#c8457f", Other: "#8fa1b5" };

// Same labels/colours as the project risk badges below
const ME_RAG = {
  Green: { label: "On track",       col: "#15916f" },
  Amber: { label: "Potential risk", col: "#f0a51f", text: "#8a5a00" },
  Red:   { label: "At risk",        col: "#d63a47" }
};

function meEsc(v) {
  return String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function meMonthKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
}
function meShiftMonth(key, delta) {
  const [y, m] = key.split("-").map(Number);
  return meMonthKey(new Date(y, m - 1 + delta, 1));
}
function meMonthLabel(key, month = "long") {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month, year: "numeric" });
}
// API timestamps are UTC without a zone marker — read them as UTC
function meUtc(v) {
  const s = String(v || "");
  return new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + "Z");
}
function meShortDate(v) {
  return meUtc(v).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// A month shows the priorities set for it, plus earlier ones still open at some point during it
function mePrioritiesForMonth(key) {
  const [y, m] = key.split("-").map(Number);
  const monthStart = new Date(y, m - 1, 1);
  return (meState.priorities || []).filter(p => {
    if (p.monthYear === key) return true;
    if (p.monthYear > key)   return false;
    return !p.closedAt || meUtc(p.closedAt) >= monthStart;
  });
}

async function meFetchPriorities() {
  try {
    const res = await apiRequest(`/api/priorities/mine?userId=${meUserId()}`);
    meState.priorities = Array.isArray(res) ? res : [];
    meState.prioError  = "";
  } catch (e) {
    meState.priorities = [];
    meState.prioError  = e.message;
  }
}

function mePrioUpdateRow(u) {
  const rag = ME_RAG[u.ragStatus] || { label: u.ragStatus, col: "#8fa1b5" };
  return `<div class="me-prio-update">
    <span class="me-prio-dot" style="background:${rag.col};" title="${meEsc(rag.label)}"></span>
    <div><span class="me-prio-when">${meShortDate(u.createdAt)}</span>${meEsc(u.updateText).replace(/\n/g,"<br>")}</div>
  </div>`;
}

function mePrioForm(mode, p) {
  const id = p?.userPriorityId || 0;
  const actions = (label, hint = "") => `<div class="me-prio-form-actions">
      ${hint ? `<span class="me-prio-hint">${hint}</span>` : ""}
      <button type="button" class="secondary-btn" data-prio-act="cancel">Cancel</button>
      <button type="button" class="primary-btn" data-prio-act="save-${mode}" data-id="${id}">${label}</button>
    </div>`;

  if (mode === "add") return `<div class="me-prio-form">
      <input type="text" id="mePrioTitle" maxlength="200" data-prio-focus
        placeholder="What do you want to get done in ${meMonthLabel(meState.prioMonth)}?" />
      ${actions("Add", "Enter to add, then keep going")}
    </div>`;

  if (mode === "edit") return `<div class="me-prio-form">
      <input type="text" id="mePrioTitle" maxlength="200" data-prio-focus value="${meEsc(p.title)}" />
      ${actions("Save")}
    </div>`;

  if (mode === "close") return `<div class="me-prio-form">
      <textarea id="mePrioText" rows="2" maxlength="2000" data-prio-focus
        placeholder="Outcome (optional) — what was achieved, or why it's being closed"></textarea>
      ${actions("Close priority", "Ctrl+Enter to save")}
    </div>`;

  // update — default the status to the last one given
  const current = p.updates?.[0]?.ragStatus || "Green";
  return `<div class="me-prio-form">
      <div class="me-prio-rag">
        ${Object.entries(ME_RAG).map(([k, r]) => `<button type="button" class="me-prio-rag-btn${k === current ? " on" : ""}"
          style="--c:${r.col};" data-prio-act="rag" data-rag="${k}"><span class="me-prio-dot" style="background:${r.col};"></span>${r.label}</button>`).join("")}
      </div>
      <textarea id="mePrioText" rows="3" maxlength="2000" data-prio-focus
        placeholder="Where are you up to? Progress, blockers, next steps…"></textarea>
      ${actions("Save update", "Ctrl+Enter to save")}
    </div>`;
}

function mePrioCard(p) {
  const id       = p.userPriorityId;
  const isClosed = p.status === "Closed";
  const updates  = p.updates || [];
  const rag      = updates.length ? ME_RAG[updates[0].ragStatus] : null;
  const form     = meState.prioForm?.id === id ? meState.prioForm.mode : "";
  const expanded = meState.prioExpanded.has(id);
  const pill     = (text, col) =>
    `<span class="me-prio-pill" style="color:${col};background:${col}14;border-color:${col}33;">${text}</span>`;

  const tags = [
    p.monthYear !== meState.prioMonth ? `<span class="me-prio-tag">From ${meMonthLabel(p.monthYear, "short")}</span>` : "",
    isClosed ? pill(`✓ Closed ${meShortDate(p.closedAt)}`, "#15916f")
      : rag  ? pill(rag.label, rag.text || rag.col)
             : pill("No update yet", "#8fa1b5")
  ].join("");

  const actions = isClosed
    ? `<button type="button" class="me-prio-act" data-prio-act="reopen" data-id="${id}">Reopen</button>`
    : `<button type="button" class="me-prio-act" data-prio-act="update" data-id="${id}">Update</button>
       <button type="button" class="me-prio-act" data-prio-act="close" data-id="${id}">Close</button>
       <button type="button" class="me-prio-act" data-prio-act="edit" data-id="${id}" title="Rename">✎</button>`;

  const earlier = updates.length - 1;
  return `<div class="me-prio-card${isClosed ? " closed" : ""}" style="--c:${isClosed ? "#c9d7e5" : rag?.col || "#c9d7e5"};">
    <div class="me-prio-row">
      <div class="me-prio-main">
        ${form === "edit" ? mePrioForm("edit", p) : `<div class="me-prio-name">${meEsc(p.title)}</div>`}
        <div class="me-prio-tags">${tags}</div>
      </div>
      <div class="me-prio-actions">
        ${actions}
        <button type="button" class="me-prio-act danger" data-prio-act="delete" data-id="${id}" title="Delete">✕</button>
      </div>
    </div>
    ${isClosed && p.closingNote ? `<div class="me-prio-update"><span class="me-prio-dot" style="background:var(--green);"></span>
      <div><span class="me-prio-when">Outcome</span>${meEsc(p.closingNote).replace(/\n/g,"<br>")}</div></div>` : ""}
    ${(expanded ? updates : updates.slice(0, 1)).map(mePrioUpdateRow).join("")}
    ${earlier > 0 ? `<button type="button" class="me-prio-link" data-prio-act="history" data-id="${id}">
      ${expanded ? "Hide earlier updates" : `Show ${earlier} earlier update${earlier === 1 ? "" : "s"}`}</button>` : ""}
    ${form === "update" || form === "close" ? mePrioForm(form, p) : ""}
  </div>`;
}

function meRenderPriorities() {
  const box = document.getElementById("mePriorities");
  if (!box) return;

  const key    = meState.prioMonth;
  const list   = mePrioritiesForMonth(key);
  const open   = list.filter(p => p.status !== "Closed");
  const closed = list.filter(p => p.status === "Closed");
  const adding = meState.prioForm?.mode === "add";
  const label  = meMonthLabel(key);

  const empty = adding || open.length ? "" : `<div class="me-prio-empty">${closed.length
    ? `Everything for ${label} is closed 🎉`
    : `No priorities for ${label} yet. Add the things you want to focus on.`}</div>`;

  box.innerHTML = `
    <div class="me-prio-head">
      <div>
        <div class="me-prio-title">My priorities</div>
        <div class="me-prio-sub">${open.length} open · ${closed.length} closed</div>
      </div>
      <div class="me-prio-month">
        ${key === meMonthKey() ? "" : `<button type="button" class="me-prio-link" data-prio-act="this-month">This month</button>`}
        <button type="button" class="me-prio-nav" data-prio-act="month" data-delta="-1" title="Previous month">‹</button>
        <span>${label}</span>
        <button type="button" class="me-prio-nav" data-prio-act="month" data-delta="1" title="Next month">›</button>
      </div>
      <button type="button" class="primary-btn" data-prio-act="add">+ Add priority</button>
    </div>
    ${meState.prioError ? `<div class="me-prio-error">Couldn't load priorities: ${meEsc(meState.prioError)}</div>` : ""}
    ${adding ? mePrioForm("add") : ""}
    ${open.map(mePrioCard).join("")}
    ${empty}
    ${closed.length ? `<div class="me-prio-closed-head">Closed (${closed.length})</div>${closed.map(mePrioCard).join("")}` : ""}`;

  const focus = box.querySelector("[data-prio-focus]");
  if (focus) { focus.focus(); focus.setSelectionRange(focus.value.length, focus.value.length); }
}

async function mePrioSave(btn, path, body, okMsg, keepForm = false) {
  btn.disabled = true;
  try {
    await apiRequest(path, { method: "POST", body: JSON.stringify({ userId: meUserId(), ...body }) });
    showToast(okMsg, "success");
    if (!keepForm) meState.prioForm = null;
    await meFetchPriorities();
    meRenderPriorities();
  } catch (e) {
    btn.disabled = false;
    showToast(e.message, "error");
  }
}

function mePrioAction(act, el) {
  const id    = Number(el.dataset.id || 0);
  const p     = (meState.priorities || []).find(x => x.userPriorityId === id);
  const title = document.getElementById("mePrioTitle")?.value.trim() || "";
  const text  = document.getElementById("mePrioText")?.value.trim()  || "";

  switch (act) {
    case "month":
    case "this-month":
      meState.prioMonth = act === "month" ? meShiftMonth(meState.prioMonth, Number(el.dataset.delta)) : meMonthKey();
      meState.prioForm  = null;
      return meRenderPriorities();

    case "add": case "update": case "close": case "edit": {
      // Clicking the same button again closes its form (except Add, which always opens it)
      const same = act !== "add" && meState.prioForm?.mode === act && meState.prioForm?.id === id;
      meState.prioForm = same ? null : { mode: act, id };
      return meRenderPriorities();
    }
    case "cancel":
      meState.prioForm = null;
      return meRenderPriorities();

    case "history":
      if (!meState.prioExpanded.delete(id)) meState.prioExpanded.add(id);
      return meRenderPriorities();

    case "rag":
      el.parentElement.querySelectorAll(".me-prio-rag-btn").forEach(b => b.classList.toggle("on", b === el));
      return;

    case "save-add":
      if (!title) return showToast("Enter a priority first.", "error");
      return mePrioSave(el, "/api/priorities/save", { userPriorityId: 0, monthYear: meState.prioMonth, title }, "Priority added.", true);

    case "save-edit":
      if (!title) return showToast("Enter a priority first.", "error");
      return mePrioSave(el, "/api/priorities/save", { userPriorityId: id, title }, "Priority renamed.");

    case "save-update": {
      if (!text) return showToast("Enter an update first.", "error");
      const ragStatus = el.closest(".me-prio-form").querySelector(".me-prio-rag-btn.on")?.dataset.rag || "Green";
      return mePrioSave(el, "/api/priorities/updates/add", { userPriorityId: id, ragStatus, updateText: text }, "Update added.");
    }
    case "save-close":
      return mePrioSave(el, "/api/priorities/close", { userPriorityId: id, note: text || null }, "Priority closed.");

    case "reopen":
      return mePrioSave(el, "/api/priorities/reopen", { userPriorityId: id }, "Priority reopened.");

    case "delete":
      if (!confirm(`Delete "${p?.title || "this priority"}" and all its updates? This can't be undone.`)) return;
      return mePrioSave(el, "/api/priorities/delete", { userPriorityId: id }, "Priority deleted.");
  }
}

function meBindPriorities(box) {
  box.addEventListener("click", e => {
    const btn = e.target.closest("[data-prio-act]");
    if (btn && !btn.disabled) mePrioAction(btn.dataset.prioAct, btn);
  });
  box.addEventListener("keydown", e => {
    if (e.key === "Escape" && meState.prioForm) {
      meState.prioForm = null;
      meRenderPriorities();
      return;
    }
    // Enter in a one-line box, or Ctrl+Enter in a text area, presses the form's main button
    const isInput = e.target.tagName === "INPUT";
    const isArea  = e.target.tagName === "TEXTAREA";
    if (e.key === "Enter" && (isInput || (isArea && (e.ctrlKey || e.metaKey)))) {
      const btn = e.target.closest(".me-prio-form")?.querySelector(".primary-btn");
      if (btn) { e.preventDefault(); btn.click(); }
    }
  });
}

// ── Render ────────────────────────────────────────────────────────────────────

async function meLoad() {
  const host = document.getElementById("meContent");
  host.classList.remove("placeholder-panel");
  host.innerHTML = `<div style="padding:48px;text-align:center;color:var(--slate);font-weight:600;">
    <div style="font-size:28px;margin-bottom:8px;">⏳</div>Loading…</div>`;

  const uid      = meUserId();
  const name     = meName();
  const today    = meToday();
  const wkStart  = meWeekStart();
  const fyStart  = meFYStart();

  meState.prioMonth    ||= meMonthKey();
  meState.prioExpanded ||= new Set();
  meState.prioForm       = null;

  try {
    const safe = (p, fallback) => apiRequest(p).catch(() => fallback);

    const [tsRes, holRes, teamHolRes, extraRes, projRes, presRes] = await Promise.all([
      safe(`/api/timesheets/user/${uid}/week/${wkStart}`, null),
      safe(`/api/holidays/user/${uid}`, []),
      safe(`/api/holidays/team`, []),
      safe(`/api/extra-hours/user/${uid}`, {}),
      safe(`/api/projects/financial-dashboard`, []),
      safe(`/api/presence/user/${uid}?from=${today}&to=2099-12-31`, []),
      meFetchPriorities()   // fills meState.priorities
    ]);
    const bankRes = [];

    // ── Timesheet ─────────────────────────────────────────────────────────────
    const ts        = tsRes || {};
    const entries   = ts.entries || ts.Entries || [];
    const submitted = ts.submitted === true || ts.Submitted === true;
    const weekHours = entries.reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const projHrs   = entries.filter(e => (e.workType||e.WorkType) === "Project")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const suppHrs   = entries.filter(e => (e.workType||e.WorkType) === "DepartmentSupport")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const trainHrs  = entries.filter(e => (e.workType||e.WorkType) === "Training")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const otherHrs  = entries.filter(e => (e.workType||e.WorkType) === "Other")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const adminHrs  = entries.filter(e => (e.workType||e.WorkType) === "Admin")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const reportHrs = entries.filter(e => (e.workType||e.WorkType) === "Reporting")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const allocated = Number(ts.allocatedHours || ts.AllocatedHours || 37.5);

    // ── Holidays ──────────────────────────────────────────────────────────────
    const allHols  = Array.isArray(holRes) ? holRes : [];
    const booked   = allHols.filter(h => (h.status||h.Status) === "Booked");

    // Bank holidays — handle any response shape safely
    const bankArr   = Array.isArray(bankRes) ? bankRes : [];
    const bankDates = new Set(bankArr.map(b => {
      if (!b) return "";
      if (typeof b === "string") return b.split("T")[0];
      return String(b.holidayDate||b.HolidayDate||b.date||b.Date||"").split("T")[0];
    }).filter(s => s.length === 10));

    // Count actual working days for the financial year
    const ANNUAL_ALLOWANCE = 26;
    const daysTaken = booked
      .filter(h => (h.startDate||h.StartDate||"").split("T")[0] >= fyStart)
      .reduce((s, h) => {
        if (h.isHalfDay||h.IsHalfDay) return s + 0.5;
        const sd = (h.startDate||h.StartDate||"").split("T")[0];
        const ed = (h.endDate  ||h.EndDate  ||"").split("T")[0];
        if (!sd || !ed) return s;
        let count = 0;
        const start = new Date(sd + "T00:00:00");
        const end   = new Date(ed + "T00:00:00");
        for (let d = new Date(start); d <= end; d.setDate(d.getDate()+1)) {
          const dow = d.getDay();
          const ds  = d.toISOString().slice(0,10);
          if (dow > 0 && dow < 6 && !bankDates.has(ds)) count++;
        }
        return s + count;
      }, 0);
    const daysRemaining = Math.max(0, ANNUAL_ALLOWANCE - daysTaken);

    const upcoming   = booked
      .filter(h=>(h.endDate||h.EndDate||"").split("T")[0] >= today)
      .sort((a,b)=>String(a.startDate||a.StartDate).localeCompare(String(b.startDate||b.StartDate)));

    // ── Extra hours ───────────────────────────────────────────────────────────
    const extraBal   = Number(extraRes.balance || 0);
    const accrued    = Array.isArray(extraRes.accrued) ? extraRes.accrued :
                       (Array.isArray(extraRes.ledger) ? extraRes.ledger.filter(r=>(r.entryType||r.EntryType)==="Accrued") : []);
    const holTaken   = Array.isArray(extraRes.holidayEntries) ? extraRes.holidayEntries :
                       (Array.isArray(extraRes.ledger) ? extraRes.ledger.filter(r=>(r.entryType||r.EntryType)!=="Accrued") : []);

    // ── Projects — active only ────────────────────────────────────────────────
    const projWrapper = projRes || {};
    const allProj     = Array.isArray(projWrapper) ? projWrapper : (projWrapper.projects || []);
    const myProjects  = allProj.filter(p => {
      const mgr    = Number(p.projectManagerUserId ?? p.ProjectManagerUserId ?? 0);
      const active = p.isActive !== false && p.IsActive !== false;
      return mgr === uid && active;
    });

    // ── Presence ─────────────────────────────────────────────────────────────
    const myPresence = Array.isArray(presRes) ? presRes : [];
    const teamHols   = Array.isArray(teamHolRes) ? teamHolRes : [];
    const todayAbsent= teamHols.filter(h=>
      (h.status||h.Status)==="Booked" &&
      (h.startDate||h.StartDate||"").split("T")[0] <= today &&
      (h.endDate  ||h.EndDate  ||"").split("T")[0] >= today &&
      Number(h.userId||h.UserId) !== uid
    );

    const PCFG = {
      WFH:      {label:"Working from home",emoji:"🏠",col:"#0a7b8e"},
      Business: {label:"Away on business", emoji:"✈️",col:"#8a5a00"},
      Sick:     {label:"Sick",             emoji:"🤒",col:"#d63a47"},
      Training: {label:"Training",         emoji:"📚",col:"#6b5bc7"},
      OnSite:   {label:"On site",          emoji:"🔧",col:"#0a7b8e"}
    };

    const riskCol = r => r==="red"?"#d63a47":r==="amber"?"#8a5a00":"#0f7257";
    const riskLbl = r => r==="red"?"At risk":r==="amber"?"Potential risk":"On track";

    // ── HTML ──────────────────────────────────────────────────────────────────
    const split = [["Projects", projHrs, ME_TYPE.Project], ["Support", suppHrs, ME_TYPE.Support], ["Training", trainHrs, ME_TYPE.Training],
      ["Admin", adminHrs, ME_TYPE.Admin], ["Reporting", reportHrs, ME_TYPE.Reporting], ["Other", otherHrs, ME_TYPE.Other]].filter(x => x[1] > 0);
    host.innerHTML = `<div class="me-page">

      <!-- Welcome banner -->
      <section class="me-hello">
        <div>
          <strong>Hello, ${meEsc(name.split(" ")[0])}</strong>
          <span>${new Date().toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</span>
        </div>
        <dl>
          <div><dt>This week</dt><dd>${meNum(weekHours)}h</dd></div>
          <div><dt>Leave left</dt><dd>${daysRemaining}d</dd></div>
          <div><dt>Extra hours</dt><dd>${meNum(extraBal,1)}h</dd></div>
        </dl>
      </section>

      <!-- My Priorities (full width, rendered by meRenderPriorities) -->
      <div id="mePriorities" class="me-prio"></div>

      <!-- Two-column main layout -->
      <div class="me-cols">

        <!-- LEFT: Timesheet -->
        <div class="me-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
            <div>
              <div class="me-h">This week</div>
              <div style="font-size:11px;color:var(--slate);margin-top:1px;">w/c ${meUkDate(wkStart)}</div>
            </div>
            <span style="
              font-size:11px;font-weight:600;border-radius:999px;padding:3px 10px;
              background:${submitted?"#e3f8f3":"#fff6de"};
              color:${submitted?"#0c6a51":"#8a5a00"};
              border:1px solid ${submitted?"#b4e6d8":"#f7dc95"};">
              ${submitted?"✓ Submitted":"⚠ Not submitted"}
            </span>
          </div>

          <!-- Hours split bar -->
          <div class="me-split">${split.map(([l, h, c]) => `<div style="flex:${h};background:${c};" title="${l}: ${meNum(h)}h"></div>`).join("")}</div>
          <div class="me-key">
            ${split.map(([l, h, c]) => `<span><i style="background:${c};"></i>${l} <b>${meNum(h)}h</b></span>`).join("")}
            <span class="me-key-total"><b>${meNum(weekHours)}h</b> of ${meNum(allocated)}h</span>
          </div>

          <!-- Entries table -->
          ${entries.length ? `
          <div style="overflow-x:auto;max-height:220px;overflow-y:auto;">
            <table class="ledger-table" style="font-size:12px;">
              <thead><tr><th>Date</th><th>Type</th><th>Hrs</th><th>Notes</th></tr></thead>
              <tbody>${entries.map(e => {
                const wt  = e.workType||e.WorkType||"";
                const hrs = Number(e.hours||e.Hours||0);
                const col = ME_TYPE[wt] || ME_TYPE.Support;
                const lbl = wt==="Project"?"Proj":wt==="Training"?"Train":wt==="Admin"?"Admin":wt==="Reporting"?"Report":wt==="Other"?"Other":"Supp";
                return `<tr>
                  <td>${meUkDate((e.entryDate||e.EntryDate||"").split("T")[0])}</td>
                  <td><span style="background:${col}1f;color:var(--text);border-radius:6px;padding:2px 7px;font-size:11px;font-weight:600;">${lbl}</span></td>
                  <td style="font-weight:700;">${meNum(hrs)}h</td>
                  <td style="color:var(--slate);max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${meEsc(e.notes||e.Notes||"")}</td>
                </tr>`;
              }).join("")}</tbody>
            </table>
          </div>` : `<div style="text-align:center;padding:20px;color:var(--slate);font-size:13px;">No entries logged yet this week.</div>`}
        </div>

        <!-- RIGHT: Leave + Extra hours -->
        <div class="me-stack">

          <!-- Upcoming leave -->
          <div class="me-card" style="flex:1;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:6px;">
              <div class="me-h">Leave</div>
              <div style="font-size:11px;color:var(--muted);text-align:right;">
                <span style="font-weight:700;color:var(--text);">${daysRemaining}d</span> remaining of ${ANNUAL_ALLOWANCE}d
                <span style="color:var(--slate);margin-left:4px;">(${daysTaken}d taken)</span>
              </div>
            </div>
            ${meBar(mePct(daysTaken, ANNUAL_ALLOWANCE), Number(mePct(daysTaken, ANNUAL_ALLOWANCE))>=90?"#d63a47":"#0a7b8e")}
            <div style="margin-bottom:10px;"></div>
            ${upcoming.length ? upcoming.slice(0,4).map(h => {
              const s   = meUkDate((h.startDate||h.StartDate||"").split("T")[0]);
              const e   = meUkDate((h.endDate  ||h.EndDate  ||"").split("T")[0]);
              const ext = h.usesExtraHoursWorked||h.UsesExtraHoursWorked;
              const col = ext?"#6b5bc7":"#15916f";
              const sd  = (h.startDate||h.StartDate||"").split("T")[0];
              const ed  = (h.endDate  ||h.EndDate  ||"").split("T")[0];
              const days= (h.isHalfDay||h.IsHalfDay)?0.5:meWorkingDays(sd,ed,bankDates);
              return `<div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--surface-soft);">
                <div style="width:32px;height:32px;border-radius:10px;background:${col}14;display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0;">🌴</div>
                <div style="flex:1;">
                  <div style="font-size:12px;font-weight:600;color:var(--text);">${s}${s!==e?` → ${e}`:""}</div>
                  <div style="font-size:11px;color:var(--slate);">${ext?"Extra hrs":"Annual"} · ${days}d${h.isHalfDay||h.IsHalfDay?" (half)":""}</div>
                </div>
              </div>`;
            }).join("") : `<div style="text-align:center;padding:16px;color:var(--slate);font-size:12px;">No upcoming leave booked.</div>`}
          </div>

          <!-- Extra hours balance -->
          <div class="me-card">
            <div class="me-h" style="margin-bottom:12px;">Extra hours</div>
            <div style="display:flex;align-items:center;gap:14px;margin-bottom:12px;">
              <div style="font-size:28px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:${extraBal>=0?"var(--text)":"var(--red-dark)"};">${meNum(extraBal,1)}h</div>
              <div style="font-size:12px;color:var(--muted);">
                <div>Accrued: <b>${meNum(accrued.reduce((s,e)=>s+Number(e.hours||e.Hours||0),0),2)}h</b></div>
                <div>Taken: <b>${meNum(Math.abs(holTaken.reduce((s,e)=>s+Number(e.hours||e.Hours||0),0)),2)}h</b></div>
                <div style="margin-top:4px;color:${extraBal>=0?"#15916f":"#d63a47"};font-weight:600;">${extraBal>=0?"In credit":"In deficit"}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- My Projects (full width) -->
      ${myProjects.length ? `
      <div class="me-card">
        <div class="me-h" style="margin-bottom:14px;">My projects</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;">
          ${myProjects.map(p => {
            const bH = Number(p.budgetHours||p.BudgetHours||0);
            const aH = Number(p.actualHours||p.ActualHours||0);
            const bC = Number(p.budgetCost ||p.BudgetCost ||0);
            const aC = Number(p.actualCost ||p.ActualCost ||0);
            const hp = mePct(aH,bH); const cp = mePct(aC,bC);
            const r  = String(p.riskColour||p.RiskColour||p.riskLevel||p.RiskLevel||"").toLowerCase();
            const rc = riskCol(r); const rl = riskLbl(r);
            const nm = p.projectName||p.ProjectName||"";
            const cd = p.projectCode||p.ProjectCode||"";
            const ed = (p.targetEndDate||p.TargetEndDate||"").split("T")[0];
            return `<div style="border:1px solid var(--line);border-radius:var(--radius-sm);padding:14px;">
              <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:10px;gap:6px;">
                <div>
                  <div style="font-size:10px;color:var(--slate);font-weight:600;text-transform:uppercase;letter-spacing:.05em;">${meEsc(cd)}</div>
                  <div style="font-size:13px;font-weight:700;color:var(--text);">${meEsc(nm)}</div>
                </div>
                <span style="background:${rc}14;color:${rc};border:1px solid ${rc}33;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:700;white-space:nowrap;">${rl}</span>
              </div>
              <div style="margin-bottom:6px;">
                <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--slate);margin-bottom:2px;">
                  <span>${p.ownHoursOnly ? "My hours" : "Hours"}</span><span style="font-weight:600;color:var(--text);">${meNum(aH)}h / ${meNum(bH)}h</span>
                </div>
                ${meBar(hp, Number(hp)>=90?"#d63a47":Number(hp)>=70?"#f0a51f":"#0a7b8e")}
              </div>
              <div data-costs>
                <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--slate);margin-bottom:2px;">
                  <span>Cost</span><span style="font-weight:600;color:var(--text);">${meMoney(aC)} / ${meMoney(bC)}</span>
                </div>
                ${meBar(cp, Number(cp)>=90?"#d63a47":Number(cp)>=70?"#f0a51f":"#15916f")}
              </div>
              ${ed?`<div style="font-size:11px;color:var(--slate);margin-top:8px;">Ends ${meUkDate(ed)}</div>`:""}
            </div>`;
          }).join("")}
        </div>
      </div>` : ""}

      <!-- Bottom row: Presence + Team today -->
      <div class="me-cols">

        <!-- My status -->
        <div class="me-card">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <div class="me-h">My status</div>
            <button id="meLogStatusBtn" class="secondary-btn" style="font-size:11px;padding:4px 12px;">Log status</button>
          </div>
          ${myPresence.length ? myPresence.slice(0,4).map(p => {
            const type = p.presenceType||p.PresenceType||"";
            const cfg  = PCFG[type]||{emoji:"📍",label:type,col:"#5b6e84"};
            const s    = meUkDate((p.startDate||p.StartDate||"").split("T")[0]);
            const e    = meUkDate((p.endDate  ||p.EndDate  ||"").split("T")[0]);
            const id   = p.presenceEntryId||p.PresenceEntryId;
            return `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--surface-soft);">
              <span style="font-size:18px;">${cfg.emoji}</span>
              <div style="flex:1;">
                <div style="font-size:12px;font-weight:600;color:${cfg.col};">${meEsc(cfg.label)}</div>
                <div style="font-size:11px;color:var(--slate);">${s}${s!==e?` → ${e}`:""}</div>
              </div>
              <button data-me-del="${id}" style="width:20px;height:20px;border:1px solid var(--line);border-radius:999px;background:var(--surface-soft);cursor:pointer;font-size:10px;color:var(--slate);">✕</button>
            </div>`;
          }).join("") : `<div style="text-align:center;padding:20px;color:var(--slate);font-size:12px;">No status logged.</div>`}
        </div>

        <!-- Team today -->
        <div class="me-card">
          <div class="me-h" style="margin-bottom:12px;">Team today</div>
          ${todayAbsent.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${todayAbsent.map(h => {
              const n = h.fullName||h.FullName||"Colleague";
              return `<span style="background:var(--green-soft);border:1px solid var(--green-line);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:600;color:var(--green-dark);">🌴 ${meEsc(n)}</span>`;
            }).join("")}
          </div>` : `<div style="text-align:center;padding:20px;color:var(--slate);font-size:12px;">
            Everyone is in today.
          </div>`}
        </div>

      </div>
    </div>`;

    // ── Event bindings ────────────────────────────────────────────────────────
    meRenderPriorities();
    meBindPriorities(document.getElementById("mePriorities"));

    document.getElementById("meLogStatusBtn")?.addEventListener("click", () => {
      navigateTo("holidays");
      setTimeout(() => window.holShowPresenceModal?.(), 350);
    });

    host.querySelectorAll("[data-me-del]").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!confirm("Remove this status entry?")) return;
        try {
          await apiRequest("/api/presence/delete", {
            method: "POST",
            body: JSON.stringify({ presenceEntryId: Number(btn.dataset.meDel) })
          });
          showToast("Status removed.", "success");
          await meLoad();
        } catch(e) { showToast(e.message, "error"); }
      });
    });

  } catch(err) {
    console.error('[ME] Dashboard error:', err);
    host.innerHTML = `<div style="padding:32px;background:var(--red-soft);border-radius:16px;margin:16px;">
      <div style="font-size:16px;font-weight:700;color:var(--red);margin-bottom:8px;">⚠ Dashboard error</div>
      <div style="font-size:13px;color:var(--red-dark);font-family:monospace;">${meEsc(err.message)}</div>
      <div style="font-size:11px;color:var(--slate);margin-top:8px;">Check browser console for full details.</div>
    </div>`;
  }
}

const meModule = { async load() { await meLoad(); } };
