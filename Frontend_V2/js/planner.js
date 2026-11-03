// ============================================================
// MY WORK › WEEK — the week planner. Tasks from the tray are dropped (or tapped, then a slot
// tapped) onto the working week as blocks; blocks drag to move, their bottom edge drags to
// lengthen, and every change has Undo. Lunch, bank holidays and booked holidays are a layer
// that can't take work; time before now is shaded. Each day shows planned hours against the
// hours it has. Needs the Planner flag. Times from the API are UK local ("2026-11-02T09:30").
// ============================================================

const PL_SLOT = 30;   // minutes
const PL_COLOURS = ["#2563eb", "#0d9488", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#0891b2", "#9333ea"];

const plState = {
  start: null,      // Monday shown (yyyy-MM-dd); null = this week
  viewUser: null,   // a manager looking at someone else's week (read-only), from the Team Overview
  data: null,       // /api/planner/week
  selected: null,   // tray task picked to plan by tapping a slot
  highlight: null,  // task to point out in the tray ("Plan it")
  dayIdx: 0,        // the day shown on a narrow screen
  host: null
};

const plMin = hhmm => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + m; };
const plClock = min => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const plDate = local => String(local).slice(0, 10);
const plTime = local => plMin(String(local).slice(11, 16));
const plAt = (date, min) => `${date}T${plClock(min)}`;
const plDayText = ymd => new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const plAddDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00`); d.setDate(d.getDate() + n); return mdYmd(d); };
const plSlotH = () => (window.innerWidth < 700 ? 44 : 24);   // 44px touch rows on phones
const plNarrow = () => (plState.host?.clientWidth || window.innerWidth) < 700;

function plColour(b) {
  const key = String(b.projectId ?? b.forName ?? "none");
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return b.projectId || b.forName ? PL_COLOURS[h % PL_COLOURS.length] : "#64748b";
}

// ── Loading ──────────────────────────────────────────────────────────────────

async function plannerWeek(host, opts = {}) {
  plState.host = host;
  if (opts.highlight) { plState.highlight = opts.highlight; plState.selected = opts.highlight; }
  if (!host.dataset.bound) { plBind(host); plBindIcsDrop(host); host.dataset.bound = "1"; }
  if (!plState.data) host.innerHTML = `<div class="card md-muted">Loading your week…</div>`;
  await plLoad();
}

async function plLoad() {
  if (!plState.host) return;
  try {
    const q = [plState.start ? `start=${plState.start}` : "", plState.viewUser ? `userId=${plState.viewUser}` : ""].filter(Boolean).join("&");
    plState.data = await apiRequest(`/api/planner/week${q ? `?${q}` : ""}`);
    plState.start = plState.data.start;
    const today = plDate(plState.data.now);
    const idx = plState.data.days.findIndex(d => d.date === today);
    if (plState.dayIdx >= plState.data.days.length || (idx >= 0 && !plState.dayPicked)) plState.dayIdx = Math.max(0, idx);
    plRender();
  } catch (e) {
    plState.host.innerHTML = `<div class="card"><h3>The planner didn't load</h3><p>${mdEsc(e.message)}</p></div>`;
  }
}

// ── Drawing ──────────────────────────────────────────────────────────────────

function plRender() {
  if (!plState.host || !Array.isArray(plState.data?.days)) return;
  const d = plState.data;
  const narrow = plNarrow();
  const days = narrow ? [d.days[plState.dayIdx]].filter(Boolean) : d.days;
  const open = plMin(d.dayStart), close = plMin(d.dayEnd);
  const slotH = plSlotH();
  const rows = (close - open) / PL_SLOT;
  const today = plDate(d.now), nowMin = plTime(d.now);
  const weekLabel = d.days.length ? `${plDayText(d.days[0].date)} – ${plDayText(d.days[d.days.length - 1].date)}` : `Week of ${plDayText(d.start)}`;
  const thisWeek = d.days.some(x => x.date === today);

  const head = `
    <div class="pl-bar">
      <div class="pl-nav">
        <button type="button" class="secondary-btn" data-pl-week="-1" aria-label="Previous week">←</button>
        <button type="button" class="secondary-btn" data-pl-week="0" ${thisWeek ? "disabled" : ""}>This week</button>
        <button type="button" class="secondary-btn" data-pl-week="1" aria-label="Next week">→</button>
        <strong>${weekLabel}</strong>
        <button type="button" class="secondary-btn pl-outlookbtn" data-pl-outlook title="Calendar feed, send the week to Outlook, import meetings, block time">Outlook…</button>
        ${plState.proposal ? "" : `<button type="button" class="primary-btn pl-planbtn" data-pl-plan="fill" title="Fill your free time from now with tasks that have hours left, earliest due first">Plan my week</button>`}
      </div>
      <span class="md-muted pl-help">${plState.selected ? `Tap a free slot to plan <strong>${mdEsc(d.tray.find(t => t.taskId === plState.selected)?.title || "the task")}</strong> · <a href="#" data-pl-unselect>cancel</a>`
        : "Drag a task onto the week, or tap it then tap a slot. Drag a block to move it; drag its bottom edge to change its length."}</span>
    </div>`;

  const dayTabs = narrow ? `<div class="pl-daytabs">${d.days.map((x, i) =>
    `<button type="button" class="${i === plState.dayIdx ? "active" : ""}" data-pl-day="${i}">${plDayText(x.date)}${plCapDot(x)}</button>`).join("")}</div>` : "";

  const times = Array.from({ length: rows }, (_, i) => open + i * PL_SLOT)
    .map(m => `<div class="pl-time" style="height:${slotH}px">${m % 60 === 0 ? plClock(m) : ""}</div>`).join("");

  const cols = days.map(day => {
    const used = day.plannedHours + (day.busyHours || 0);
    const pct = day.availableHours > 0 ? Math.round(used / day.availableHours * 100) : (used > 0 ? 999 : 0);
    const seg = h => day.availableHours > 0 ? Math.min(100, h / day.availableHours * 100) : 0;
    const tone = pct > 100 ? "red" : pct > 90 ? "amber" : "ok";
    const past = day.date < today ? rows * slotH : day.date === today ? Math.max(0, Math.min(rows * slotH, (nowMin - open) / PL_SLOT * slotH)) : 0;
    const off = day.off.map(o => {
      const top = (plTime(o.start) - open) / PL_SLOT * slotH, h = (plTime(o.end) - plTime(o.start)) / PL_SLOT * slotH;
      return `<div class="pl-off pl-off-${o.kind}" style="top:${top}px;height:${h}px" title="${mdEsc(o.label)}"><span>${mdEsc(o.label)}</span></div>`;
    }).join("");
    const busy = (d.busy || []).filter(b => plDate(b.start) === day.date).map(b => {
      const top = (plTime(b.start) - open) / PL_SLOT * slotH, h = (plTime(b.end) - plTime(b.start)) / PL_SLOT * slotH;
      const logged = b.loggedHours != null ? `✓ ${mdHours(b.loggedHours)} · ${b.loggedTo || ""}` : "";
      return `<div class="pl-busy ${logged ? "pl-busy-logged" : ""}" data-pl-busy="${b.id}" style="top:${top}px;height:${h}px" title="${mdEsc(b.label)} (${b.source === "Manual" ? "blocked out" : "from Outlook"})${logged ? `: ${mdEsc(logged)} logged` : ": click to log its time or remove it"}"><span>${mdEsc(b.label)}</span>${logged ? `<span>${mdEsc(logged)}</span>` : ""}</div>`;
    }).join("");
    const moving = new Set(plState.proposal?.removeIds || []);
    const blocks = d.blocks.filter(b => plDate(b.start) === day.date).map(b => plBlockHtml(b, open, slotH, moving.has(b.id))).join("")
      + (plState.proposal?.blocks || []).filter(b => plDate(b.start) === day.date).map(b => plProposedHtml(b, open, slotH)).join("");
    const dueMark = day.dueCount ? `<span class="pl-due" title="${day.dueCount} task${day.dueCount === 1 ? "" : "s"} due">● ${day.dueCount} due</span>` : "";
    return `
      <div class="pl-day ${day.date === today ? "pl-today" : ""}">
        <div class="pl-dayhead">
          <strong>${plDayText(day.date)}</strong>${dueMark}
          <div class="pl-cap pl-cap-${tone}" title="${mdHours(day.plannedHours)} tasks + ${mdHours(day.busyHours || 0)} meetings of ${mdHours(day.availableHours)} available">
            <div style="width:${seg(day.plannedHours)}%"></div><div class="pl-cap-busy" style="width:${Math.min(100 - seg(day.plannedHours), seg(day.busyHours || 0))}%"></div></div>
          <span class="pl-capnum">${mdHours(used)} / ${mdHours(day.availableHours)}${day.busyHours ? ` · ${mdHours(day.busyHours)} meetings` : ""}</span>
        </div>
        <div class="pl-col" data-pl-col="${day.date}" style="height:${rows * slotH}px">
          ${Array.from({ length: rows }, (_, i) => `<div class="pl-slot ${(open + i * PL_SLOT) % 60 === 0 ? "pl-hour" : ""}" style="height:${slotH}px"></div>`).join("")}
          ${past ? `<div class="pl-past" style="height:${past}px"></div>` : ""}
          ${day.date === today && nowMin > open && nowMin < close ? `<div class="pl-now" style="top:${(nowMin - open) / PL_SLOT * slotH}px"></div>` : ""}
          ${off}${busy}${blocks}
          <div class="pl-ghost hidden"></div>
        </div>
      </div>`;
  }).join("");

  const tray = `
    <aside class="pl-tray">
      <h3>To plan <span class="md-muted">${d.tray.length}</span></h3>
      ${d.tray.length ? d.tray.map(t => `
        <div class="pl-item ${plState.selected === t.taskId ? "selected" : ""} ${plState.highlight === t.taskId ? "pl-flash" : ""}" draggable="true"
             data-pl-item="${t.taskId}" style="--c:${plColour(t)}" title="Drag onto the week, or tap then tap a slot">
          <div class="pl-item-title">${mdEsc(t.title)}<button type="button" class="pl-item-open" data-pl-open="${t.taskId}" title="Open the task">Open</button></div>
          <div class="pl-item-meta">
            ${t.forName ? `<span>${mdEsc(t.forName)}</span>` : ""}
            ${t.startDate && t.startDate > plDate(d.now) ? `<span>Starts ${mdUk(t.startDate)}</span>` : ""}
            ${t.dueDate ? `<span class="${t.overdue ? "md-over" : ""}">${t.overdue ? "Overdue · " : "Due "}${mdUk(t.dueDate)}</span>` : `<span>No due date</span>`}
            <span>${t.toPlan != null ? `${mdHours(t.toPlan)} to plan` : "no estimate"}${t.plannedHours > 0 ? ` · ${mdHours(t.plannedHours)} planned` : ""}</span>
          </div>
        </div>`).join("") : `<div class="md-muted">Everything with hours left is planned.</div>`}
    </aside>`;

  // A manager looking at someone else's week: no tray, no changes
  const ro = !!d.readOnly;
  plState.host.innerHTML = `
    ${ro ? `<div class="pl-readonly"><strong>${mdEsc(d.personName || "")}'s week</strong> · read-only
      <a href="#teamOverview" data-pl-back-team>← Team Overview</a> <a href="#myDay/week" data-pl-own>My own week</a></div>` : ""}
    ${ro ? head.replace(/<button[^>]*data-pl-(outlook|plan)[^>]*>[\s\S]*?<\/button>/g, "") : head}
    ${ro ? "" : plCatchUpBanner(d)}
    ${ro ? "" : plProposalBanner()}
    <div class="pl-wrap ${ro ? "pl-ro" : ""}">
      ${ro ? "" : tray}
      <div class="pl-main">
        ${dayTabs}
        <div class="pl-grid" style="--days:${days.length}">
          <div class="pl-times"><div class="pl-dayhead pl-dayhead-blank"></div>${times}</div>
          ${cols}
        </div>
      </div>
    </div>`;
  if (plState.highlight) {
    plState.host.querySelector(".pl-flash")?.scrollIntoView({ block: "nearest" });
    plState.highlight = null;
  }
}

function plCapDot(day) {
  if (!day.availableHours && !day.plannedHours) return "";
  const pct = day.availableHours > 0 ? (day.plannedHours + (day.busyHours || 0)) / day.availableHours * 100 : 999;
  return ` <span class="pl-dot pl-dot-${pct > 100 ? "red" : pct > 90 ? "amber" : "ok"}"></span>`;
}

function plBlockHtml(b, open, slotH, moving = false) {
  const top = (plTime(b.start) - open) / PL_SLOT * slotH;
  const h = (plTime(b.end) - plTime(b.start)) / PL_SLOT * slotH;
  const logged = b.status === "Logged";
  const missed = !logged && b.past && b.taskStatus !== "Done";
  const done = b.taskStatus === "Done";
  const cls = ["pl-block", moving ? "pl-moving" : "", logged ? "pl-logged" : "", missed ? "pl-missed" : "", done ? "pl-done" : "", b.afterDue || b.beforeStart ? "pl-afterdue" : "", b.outsidePhase ? "pl-outphase" : ""].join(" ");
  const tip = `${b.title}\n${b.forName ? b.forName + "\n" : ""}${b.start.slice(11)}–${b.end.slice(11)} (${mdHours(b.hours)})${b.afterDue ? `\nAfter its due date (${mdUk(b.dueDate)})` : ""}${b.beforeStart ? `\nBefore its start date (${mdUk(b.startDate)})` : ""}${b.outsidePhase ? `\nOutside its phase (${b.phaseName})` : ""}`;
  return `
    <div class="${cls}" data-pl-block="${b.id}" style="top:${top}px;height:${h}px;--c:${plColour(b)}" title="${mdEsc(tip)}" tabindex="0" role="button">
      <div class="pl-block-title">${logged ? "✓ " : ""}${mdEsc(b.title)}</div>
      <div class="pl-block-meta">${b.start.slice(11)}–${b.end.slice(11)}${b.forName ? ` · ${mdEsc(b.forName)}` : ""}${missed ? ` · <em>Not logged</em>` : ""}</div>
      ${!logged && !b.past ? `<div class="pl-resize" data-pl-resize title="Drag to change the length"></div>` : ""}
    </div>`;
}

// ── Changes, with Undo ───────────────────────────────────────────────────────

function plUndoToast(message, undo) {
  document.getElementById("plUndo")?.remove();
  const t = document.createElement("div");
  t.id = "plUndo";
  t.className = "toast success pl-undo";
  t.innerHTML = `<span>${mdEsc(message)}</span>${undo ? `<button type="button">Undo</button>` : ""}`;
  document.getElementById("toastHost").appendChild(t);
  const timer = setTimeout(() => t.remove(), 7000);
  t.querySelector("button")?.addEventListener("click", async () => {
    clearTimeout(timer); t.remove();
    try { await undo(); showToast("Undone.", "success"); } catch (e) { showToast(e.message, "error"); }
    await plLoad();
  });
}

async function plPlan(taskId, start) {
  try {
    const res = await apiRequest("/api/planner/blocks", { method: "POST", body: JSON.stringify({ taskId, start }) });
    plState.selected = null;
    await plLoad();
    plUndoToast(res.message, () => apiRequest(`/api/planner/blocks/${res.id}`, { method: "DELETE" }));
  } catch (e) { showToast(e.message, "error"); plRender(); }
}

async function plChange(b, start, end) {
  try {
    const res = await apiRequest(`/api/planner/blocks/${b.id}`, { method: "PATCH", body: JSON.stringify({ start, end }) });
    await plLoad();
    plUndoToast(res.message, () => apiRequest(`/api/planner/blocks/${b.id}`, { method: "PATCH", body: JSON.stringify({ start: b.start, end: b.end }) }));
  } catch (e) { showToast(e.message, "error"); plRender(); }
}

async function plUnplan(b) {
  try {
    const res = await apiRequest(`/api/planner/blocks/${b.id}`, { method: "DELETE" });
    await plLoad();
    plUndoToast(res.message, () => apiRequest("/api/planner/blocks", { method: "POST", body: JSON.stringify({ taskId: b.taskId, start: b.start, end: b.end }) }));
  } catch (e) { showToast(e.message, "error"); }
}

// A block's options: open the task, log its time, mark done, unplan
function plBlockMenu(b) {
  const logged = b.status === "Logged";
  const m = mdModal(`
    <h3>${mdEsc(b.title)}</h3>
    <p class="md-muted">${plDayText(plDate(b.start))} ${b.start.slice(11)}–${b.end.slice(11)} · ${mdHours(b.hours)}${b.forName ? ` · ${mdEsc(b.forName)}` : ""}
      ${logged ? `<br>${mdHours(b.loggedHours)} logged from this block.` : ""}
      ${b.afterDue ? `<br><span class="md-over">After its due date (${mdUk(b.dueDate)}).</span>` : ""}
      ${b.beforeStart ? `<br><span class="md-over">Before its start date (${mdUk(b.startDate)}).</span>` : ""}</p>
    <div class="pl-menu">
      <button type="button" class="secondary-btn" data-pl-act="open">Open task</button>
      ${!logged && b.taskStatus !== "Done" ? `<button type="button" class="primary-btn" data-pl-act="log">Log this time</button>` : ""}
      ${b.taskStatus !== "Done" ? `<button type="button" class="secondary-btn" data-pl-act="done">Mark task done</button>` : ""}
      ${!logged && !b.past ? `<button type="button" class="secondary-btn" data-pl-act="unplan">Unplan</button>` : ""}
      <button type="button" class="secondary-btn" data-pl-act="close">Close</button>
    </div>`);
  m.querySelector(".pl-menu").addEventListener("click", async e => {
    const act = e.target.closest("[data-pl-act]")?.dataset.plAct;
    if (!act) return;
    mdCloseModal();
    if (act === "open") mdOpenTask(b.taskId);
    else if (act === "log") plAskLog(b);
    else if (act === "done") plAskLog(b, undefined, true);
    else if (act === "unplan") await plUnplan(b);
  });
}

// "Log this time" / "Mark task done": the block's length (editable), then how much is left.
// Done, or a day still to come, goes on today's timesheet and the block moves to today.
function plAskLog(b, now = plState.data?.now, finished = false) {
  const leftBefore = b.remainingHours ?? (b.estHours != null ? Math.max(0, b.estHours - (b.taskLoggedHours || 0)) : null);
  const today = plDate(now), day = plDate(b.start);
  const m = mdModal(`
    <h3>${finished ? "Mark task done?" : "Log this time?"}</h3>
    <p class="md-muted">${mdEsc(b.title)} · ${plDayText(day)} ${b.start.slice(11)}–${b.end.slice(11)}</p>
    <p class="md-muted" data-pl-logday hidden>The hours go on today's timesheet (${plDayText(today)}) and the block moves to today.</p>
    <form id="plLogForm" class="md-log-form">
      <label>Hours<input type="number" name="hours" min="0.25" max="15" step="0.25" value="${b.hours}" required /></label>
      <label class="md-left-label"><span data-pl-left-q>How much is left?</span><input type="number" name="remainingHours" min="0" max="999" step="0.25" placeholder="hours" /></label>
      <label class="md-check"><input type="checkbox" name="finished" ${finished ? "checked" : ""} /> Finished: nothing left, mark it done</label>
      <div class="md-log-msg form-message"></div>
      <div class="md-actions"><button type="submit" class="primary-btn">${finished ? "Log hours and mark done" : "Log hours"}</button><button type="button" class="secondary-btn" data-md-modal-close>Cancel</button></div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  const f = m.querySelector("#plLogForm");
  let edited = false;
  const sync = () => {
    m.querySelector("[data-pl-logday]").hidden = !(day !== today && (f.finished.checked || day > today));
    f.remainingHours.disabled = f.finished.checked;
    if (f.finished.checked) { f.remainingHours.value = 0; return; }
    if (!edited) f.remainingHours.value = leftBefore == null ? "" : Math.max(0, leftBefore - Number(f.hours.value || 0));
    const usedUp = leftBefore != null && f.remainingHours.value !== "" && Number(f.remainingHours.value) === 0;
    f.querySelector("[data-pl-left-q]").textContent = usedUp ? "Estimate used up – how much more?" : "How much is left?";
  };
  f.hours.addEventListener("input", sync);
  f.finished.addEventListener("change", () => { if (!f.finished.checked) edited = false; sync(); });
  f.remainingHours.addEventListener("input", () => { edited = true; sync(); });
  sync();
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = await apiRequest(`/api/planner/blocks/${b.id}/log`, {
        method: "POST",
        body: JSON.stringify({
          hours: Number(f.hours.value), finished: f.finished.checked,
          remainingHours: !f.finished.checked && f.remainingHours.value !== "" ? Number(f.remainingHours.value) : null
        })
      });
      mdCloseModal();
      showToast(res.message, "success");
      await plAfterChange();
    } catch (err) {
      f.querySelector(".md-log-msg").textContent = err.message;
      btn.disabled = false;
    }
  });
}

// ── Pointer and drag handling ────────────────────────────────────────────────

function plSlotAt(col, clientY) {
  const d = plState.data;
  const open = plMin(d.dayStart), close = plMin(d.dayEnd);
  const y = clientY - col.getBoundingClientRect().top;
  const slot = Math.floor(y / plSlotH());
  return Math.max(open, Math.min(close - PL_SLOT, open + slot * PL_SLOT));
}

function plShowGhost(col, startMin, hours) {
  plState.host.querySelectorAll(".pl-ghost").forEach(g => g.classList.add("hidden"));
  if (!col) return;
  const d = plState.data;
  const open = plMin(d.dayStart), close = plMin(d.dayEnd);
  const g = col.querySelector(".pl-ghost");
  const len = Math.min(hours * 60, close - startMin);
  g.style.top = `${(startMin - open) / PL_SLOT * plSlotH()}px`;
  g.style.height = `${len / PL_SLOT * plSlotH()}px`;
  g.textContent = `${plClock(startMin)}–${plClock(startMin + len)}`;
  g.classList.remove("hidden");
}

function plBind(host) {
  let drag = null;   // a block being moved or resized

  host.addEventListener("click", async e => {
    const nav = e.target.closest("[data-pl-back-team], [data-pl-own]");
    if (nav) {
      e.preventDefault();
      plState.viewUser = null;
      plState.start = null;
      if (nav.dataset.plBackTeam !== undefined) { history.replaceState(null, "", "#teamOverview"); navigateTo("teamOverview"); }
      else { history.replaceState(null, "", "#myDay/week"); await plLoad(); }
      return;
    }
    if (plState.data?.readOnly) return;
    const el = e.target.closest("[data-pl-plan], [data-pl-proposal], [data-pl-catchup], [data-pl-outlook], [data-pl-busy]");
    if (!el) return;
    if (el.dataset.plPlan) await plPropose(el.dataset.plPlan);
    else if (el.dataset.plProposal) await plProposalClick(el.dataset.plProposal);
    else if (el.dataset.plCatchup) await plCatchUpClick(el.dataset.plCatchup, plState.data);
    else if (el.dataset.plOutlook !== undefined) await plOutlookPanel();
    else if (el.dataset.plBusy && !plState.selected) await plBusyClick(Number(el.dataset.plBusy));
  });

  host.addEventListener("click", async e => {
    const el = e.target.closest("[data-pl-week], [data-pl-day], [data-pl-open], [data-pl-item], [data-pl-unselect]");
    if (el?.dataset.plOpen) { mdOpenTask(Number(el.dataset.plOpen)); return; }
    if (el?.dataset.plWeek !== undefined) {
      const step = Number(el.dataset.plWeek);
      plState.start = step === 0 ? null : plAddDays(plState.start, step * 7);
      plState.proposal = null;
      plState.dayPicked = false;
      await plLoad();
      return;
    }
    if (el?.dataset.plDay !== undefined) { plState.dayIdx = Number(el.dataset.plDay); plState.dayPicked = true; plRender(); return; }
    if (el?.dataset.plUnselect !== undefined) { e.preventDefault(); plState.selected = null; plRender(); return; }
    if (el?.dataset.plItem) {
      const id = Number(el.dataset.plItem);
      plState.selected = plState.selected === id ? null : id;
      plRender();
      return;
    }
    // Tapping a free slot with a task picked plans it there
    const col = e.target.closest("[data-pl-col]");
    if (col && plState.selected && !e.target.closest("[data-pl-block], .pl-off, .pl-busy")) await plPlan(plState.selected, plAt(col.dataset.plCol, plSlotAt(col, e.clientY)));
  });

  host.addEventListener("keydown", e => {
    if (plState.data?.readOnly) return;
    const el = e.target.closest("[data-pl-block]");
    if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); plBlockMenu(plState.data.blocks.find(b => b.id === Number(el.dataset.plBlock))); }
  });

  // Tray → grid (HTML5 drag)
  host.addEventListener("dragstart", e => {
    const item = e.target.closest("[data-pl-item]");
    if (!item) return;
    e.dataTransfer.setData("text/x-pd-plan", item.dataset.plItem);
    e.dataTransfer.effectAllowed = "copy";
    plState.dragTask = Number(item.dataset.plItem);
  });
  host.addEventListener("dragover", e => {
    const col = e.target.closest("[data-pl-col]");
    if (!col || !plState.dragTask) return;
    e.preventDefault();
    const t = plState.data.tray.find(x => x.taskId === plState.dragTask);
    plShowGhost(col, plSlotAt(col, e.clientY), t?.defaultHours || 1);
  });
  host.addEventListener("dragleave", e => { if (!e.relatedTarget || !host.contains(e.relatedTarget)) plShowGhost(null); });
  host.addEventListener("dragend", () => { plState.dragTask = null; plShowGhost(null); });
  host.addEventListener("drop", async e => {
    const col = e.target.closest("[data-pl-col]");
    const id = Number(e.dataTransfer.getData("text/x-pd-plan"));
    plState.dragTask = null;
    plShowGhost(null);
    if (!col || !id) return;
    e.preventDefault();
    await plPlan(id, plAt(col.dataset.plCol, plSlotAt(col, e.clientY)));
  });

  // Blocks: drag to move (across days too), drag the bottom edge to resize, click for options
  host.addEventListener("pointerdown", e => {
    if (plState.data?.readOnly) return;
    const el = e.target.closest("[data-pl-block]");
    if (!el || e.button !== 0) return;
    const b = plState.data.blocks.find(x => x.id === Number(el.dataset.plBlock));
    const canMove = b.status === "Planned" && !b.past;
    const resize = !!e.target.closest("[data-pl-resize]");
    drag = { b, el, resize, canMove: resize || canMove, x: e.clientX, y: e.clientY, moved: false,
             col: el.closest("[data-pl-col]"), start: plTime(b.start), end: plTime(b.end), date: plDate(b.start) };
    if (drag.canMove) { el.setPointerCapture(e.pointerId); e.preventDefault(); }
  });
  host.addEventListener("pointermove", e => {
    if (!drag || !drag.canMove) return;
    const dy = e.clientY - drag.y, dx = e.clientX - drag.x;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    const d = plState.data, open = plMin(d.dayStart), close = plMin(d.dayEnd), slotH = plSlotH();
    const steps = Math.round(dy / slotH);
    if (drag.resize) {
      drag.newStart = drag.start;
      drag.newEnd = Math.max(drag.start + PL_SLOT, Math.min(close, drag.end + steps * PL_SLOT));
      drag.newDate = drag.date;
      drag.el.style.height = `${(drag.newEnd - drag.newStart) / PL_SLOT * slotH}px`;
    } else {
      const len = drag.end - drag.start;
      drag.newStart = Math.max(open, Math.min(close - len, drag.start + steps * PL_SLOT));
      drag.newEnd = drag.newStart + len;
      // The day under the pointer (shift sideways onto it)
      const target = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.dataset?.plCol) || drag.col;
      drag.newDate = target.dataset.plCol;
      const shift = target.getBoundingClientRect().left - drag.col.getBoundingClientRect().left;
      drag.el.style.transform = `translate(${shift}px, ${(drag.newStart - drag.start) / PL_SLOT * slotH}px)`;
    }
    drag.el.classList.add("pl-dragging");
    drag.el.querySelector(".pl-block-meta").textContent = `${plClock(drag.newStart)}–${plClock(drag.newEnd)}`;
  });
  const finish = async e => {
    if (!drag) return;
    const dr = drag;
    drag = null;
    if (!dr.moved) { if (e.type === "pointerup") plBlockMenu(dr.b); return; }
    if (dr.newDate === dr.date && dr.newStart === dr.start && dr.newEnd === dr.end) { plRender(); return; }
    await plChange(dr.b, plAt(dr.newDate, dr.newStart), plAt(dr.newDate, dr.newEnd));
  };
  host.addEventListener("pointerup", finish);
  host.addEventListener("pointercancel", finish);
}

// ── Today tab: what's planned for today ─────────────────────────────────────

async function plannerToday(host) {
  if (!host) return;
  let d;
  try { d = await apiRequest("/api/planner/week"); }
  catch { host.innerHTML = ""; return; }
  const today = plDate(d.now), now = plTime(d.now);
  const blocks = d.blocks.filter(b => plDate(b.start) === today);
  const day = d.days.find(x => x.date === today);
  const rows = blocks.map(b => {
    const current = plTime(b.start) <= now && plTime(b.end) > now;
    const missed = b.status !== "Logged" && b.past && b.taskStatus !== "Done";
    return `<li class="${current ? "pl-current" : ""} ${b.past ? "pl-was" : ""}" style="--c:${plColour(b)}">
      <span class="pl-t">${b.start.slice(11)}–${b.end.slice(11)}</span>
      <button type="button" class="md-title" data-pl-today-open="${b.taskId}">${mdEsc(b.title)}</button>
      ${b.forName ? `<span class="md-muted">${mdEsc(b.forName)}</span>` : ""}
      ${b.status === "Logged" ? `<span class="md-chip">✓ ${mdHours(b.loggedHours)} logged</span>`
        : b.taskStatus === "Done" ? `<span class="md-chip">Done</span>`
        : `<button type="button" class="secondary-btn" data-pl-today-log="${b.id}">${missed ? "Not logged · log it" : "Log this time"}</button>`}
    </li>`;
  });
  // A "now" line between what's gone and what's next
  const nowAt = blocks.findIndex(b => plTime(b.start) > now);
  if (rows.length && day) rows.splice(nowAt < 0 ? rows.length : nowAt, 0, `<li class="pl-nowline"><span>Now ${plClock(now)}</span></li>`);
  host.innerHTML = `
    <section class="card pl-todaycard">
      <div class="pl-todayhead">
        <h3>Planned today</h3>
        ${day ? `<span class="md-muted">${mdHours(day.plannedHours)} planned of ${mdHours(day.availableHours)}</span>` : `<span class="md-muted">Not a working day</span>`}
        <button type="button" class="secondary-btn" data-pl-goto-week>Plan the week →</button>
      </div>
      ${plCatchUpBanner(d)}
      ${blocks.length ? `<ul class="pl-todaylist">${rows.join("")}</ul>` : `<p class="md-muted">Nothing planned for today. Drag tasks onto the week to plan them.</p>`}
    </section>`;
  host.onclick = e => {
    const el = e.target.closest("button");
    if (!el) return;
    if (el.dataset.plCatchup) { plCatchUpClick(el.dataset.plCatchup, d); return; }
    if (el.dataset.plTodayOpen) mdOpenTask(Number(el.dataset.plTodayOpen));
    else if (el.dataset.plTodayLog) plAskLog(d.blocks.find(b => b.id === Number(el.dataset.plTodayLog)), d.now);
    else if (el.dataset.plGotoWeek !== undefined) myWorkTab("week");
  };
}

window.addEventListener("resize", () => {
  if (plState.data && plState.host?.isConnected && !plState.host.hidden) plRender();
});

// After logging from a block: the week, the Today list and My Day's task list all change
async function plAfterChange() {
  if (mdState.data) await mdRefresh(); else await plLoad();
  const today = document.getElementById("plTodayHost");
  if (today && !document.getElementById("mdTodayArea")?.hidden) await plannerToday(today);
}

// ── Missed blocks: the catch-up prompt ──────────────────────────────────────
// Blocks that ended without being logged. "Remind me later" hides the prompt until the next
// sign-in (or until another block is missed); the blocks stay marked Not logged on the grid.

function plCatchUpBanner(d) {
  const missed = d?.catchUp || [];
  let later = false;
  try { later = sessionStorage.getItem("pl_catchup_later") === String(missed.length); } catch { /* private mode */ }
  if (!missed.length || later) return "";
  const days = [...new Set(missed.map(b => plDate(b.start)))].map(x => new Date(`${x}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short" }));
  return `
    <div class="pl-catchup" role="status">
      <span><strong>${missed.length} block${missed.length === 1 ? "" : "s"}</strong> from ${days.join(", ")} ${missed.length === 1 ? "wasn't" : "weren't"} logged.</span>
      <button type="button" class="primary-btn" data-pl-catchup="review">Catch up</button>
      <button type="button" class="secondary-btn" data-pl-catchup="later">Remind me later</button>
    </div>`;
}

async function plCatchUpClick(action, d) {
  if (action === "later") {
    try { sessionStorage.setItem("pl_catchup_later", String(d.catchUp.length)); } catch { /* private mode */ }
    document.querySelectorAll(".pl-catchup").forEach(el => el.remove());
    return;
  }
  plCatchUpModal(d.catchUp.slice());
}

function plCatchUpModal(missed) {
  const workTypes = mdState.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const row = b => {
    const left = b.remainingHours ?? (b.estHours != null ? Math.max(0, b.estHours - (b.taskLoggedHours || 0)) : null);
    const half = Math.max(0.25, Math.round(b.hours * 2) / 4);
    return `
    <div class="pl-cu-row" data-cu="${b.id}">
      <div class="pl-cu-what"><strong>${mdEsc(b.title)}</strong>
        <span class="md-muted">${plDayText(plDate(b.start))} ${b.start.slice(11)}–${b.end.slice(11)} · ${mdHours(b.hours)}${b.forName ? ` · ${mdEsc(b.forName)}` : ""}</span></div>
      <div class="pl-cu-btns">
        <button type="button" class="primary-btn" data-cu-act="did">Did it</button>
        <button type="button" class="secondary-btn" data-cu-act="partly">Partly</button>
        <button type="button" class="secondary-btn" data-cu-act="didnt">Didn't</button>
        <button type="button" class="secondary-btn" data-cu-act="taskdone" title="Log this block's hours and mark the task done">Task done</button>
      </div>
      <form class="pl-cu-partly hidden" data-cu-partly>
        <label>Hours done<input type="number" name="hours" min="0.25" max="15" step="0.25" value="${half}" required /></label>
        <label>How much is left?<input type="number" name="remainingHours" min="0" max="999" step="0.25" value="${left != null ? Math.max(0, left - half) : ""}" placeholder="hours" /></label>
        <button type="submit" class="primary-btn">Log it</button>
      </form>
      ${b.needsWorkType ? `<label class="pl-cu-wt">Log as <select name="workType">${workTypes.map(w => `<option ${w === "Other" ? "selected" : ""}>${w}</option>`).join("")}</select></label>` : ""}
      <div class="pl-cu-msg form-message"></div>
    </div>`;
  };
  const m = mdModal(`
    <h3>Catch up on missed blocks</h3>
    <p class="md-muted">These ended without any time logged. "Didn't" puts the time back on your list to plan; "Partly" logs what you did and asks what's left.</p>
    <div class="pl-cu-list">${missed.map(row).join("")}</div>
    <div class="md-actions"><button type="button" class="secondary-btn" data-md-modal-close>Done for now</button></div>`);
  m.querySelector(".md-modal").classList.add("md-modal-wide");
  let changed = false;
  const close = async () => { mdCloseModal(); if (changed) await plAfterChange(); };
  m.querySelector("[data-md-modal-close]").addEventListener("click", close);
  m.addEventListener("click", e => { if (e.target === m && changed) plAfterChange(); });
  const answer = async (rowEl, body) => {
    const b = missed.find(x => x.id === Number(rowEl.dataset.cu));
    const wt = rowEl.querySelector("select[name=workType]")?.value || null;
    rowEl.querySelectorAll("button").forEach(x => { x.disabled = true; });
    try {
      const res = await apiRequest(`/api/planner/blocks/${b.id}/resolve`, { method: "POST", body: JSON.stringify({ ...body, workType: wt }) });
      changed = true;
      rowEl.innerHTML = `<div class="pl-cu-done">✓ ${mdEsc(b.title)}: ${mdEsc(res.message)}</div>`;
      if (!m.querySelector("[data-cu-act]")) setTimeout(close, 900);
    } catch (err) {
      rowEl.querySelector(".pl-cu-msg").textContent = err.message;
      rowEl.querySelectorAll("button").forEach(x => { x.disabled = false; });
    }
  };
  m.addEventListener("click", async e => {
    const btn = e.target.closest("[data-cu-act]");
    if (!btn) return;
    const rowEl = btn.closest("[data-cu]");
    if (btn.dataset.cuAct === "partly") { rowEl.querySelector("[data-cu-partly]").classList.toggle("hidden"); rowEl.querySelector("[name=hours]").focus(); return; }
    const b = missed.find(x => x.id === Number(rowEl.dataset.cu));
    await answer(rowEl, { outcome: btn.dataset.cuAct, hours: btn.dataset.cuAct === "didnt" ? null : b.hours });
  });
  m.addEventListener("submit", async e => {
    const f = e.target.closest("[data-cu-partly]");
    if (!f) return;
    e.preventDefault();
    await answer(f.closest("[data-cu]"), { outcome: "partly", hours: Number(f.hours.value), remainingHours: f.remainingHours.value === "" ? null : Number(f.remainingHours.value) });
  });
}

// ── Plan my week from now ────────────────────────────────────────────────────
// A proposal drawn as dashed blocks; nothing is saved until Accept. Blocks placed by hand never
// move; "Replan everything" also moves the blocks the last plan made. Work that won't fit is
// listed, with a way to carry it into next week.

async function plPropose(mode) {
  try {
    plState.proposal = await apiRequest("/api/planner/plan", { method: "POST", body: JSON.stringify({ start: plState.start, mode }) });
    if (!plState.proposal.blocks.length && !plState.proposal.removeIds.length) {
      const why = plState.proposal.unplaced.length ? "Nothing fits in the time left this week." : "Everything with hours left is already planned.";
      plState.proposal = null;
      showToast(why, "info");
    }
    plRender();
  } catch (e) { showToast(e.message, "error"); }
}

function plProposedHtml(b, open, slotH) {
  const top = (plTime(b.start) - open) / PL_SLOT * slotH;
  const h = (plTime(b.end) - plTime(b.start)) / PL_SLOT * slotH;
  return `
    <div class="pl-block pl-proposed ${b.afterDue ? "pl-afterdue" : ""}" style="top:${top}px;height:${h}px;--c:${plColour(b)}" title="Proposed: ${mdEsc(b.title)}">
      <div class="pl-block-title">${mdEsc(b.title)}</div>
      <div class="pl-block-meta">${b.start.slice(11)}–${b.end.slice(11)} · proposed</div>
    </div>`;
}

function plProposalBanner() {
  const p = plState.proposal;
  if (!p) return "";
  const unplacedHours = p.unplaced.reduce((s, u) => s + u.hours, 0);
  return `
    <div class="pl-proposal">
      <div><strong>Proposed: ${p.blocks.length} block${p.blocks.length === 1 ? "" : "s"}, ${mdHours(p.hours)}</strong>
        from ${plDayText(plDate(p.from))} ${p.from.slice(11)}${p.removeIds.length ? `, moving ${p.removeIds.length} from the last plan` : ""}.
        Your own blocks stay where they are.</div>
      ${p.shortfalls.length ? `<ul class="pl-short">${p.shortfalls.map(s => `<li>⚠ ${mdEsc(s)}</li>`).join("")}</ul>` : ""}
      ${p.unplaced.length ? `<div class="md-muted">Won't fit this week: ${p.unplaced.map(u => `${mdEsc(u.title)} (${mdHours(u.hours)})`).join(", ")}.</div>` : ""}
      ${p.noEstimate ? `<div class="md-muted">${p.noEstimate} task${p.noEstimate === 1 ? " has" : "s have"} no estimate, so ${p.noEstimate === 1 ? "it isn't" : "they aren't"} planned: drag ${p.noEstimate === 1 ? "it" : "them"} in yourself.</div>` : ""}
      ${p.noDueDate ? `<div class="md-muted">${p.noDueDate} task${p.noDueDate === 1 ? " has" : "s have"} no due date, so ${p.noDueDate === 1 ? "it isn't" : "they aren't"} planned: give ${p.noDueDate === 1 ? "it one" : "them one"}, or drag ${p.noDueDate === 1 ? "it" : "them"} in yourself.</div>` : ""}
      <div class="pl-proposal-btns">
        <button type="button" class="primary-btn" data-pl-proposal="accept">Accept</button>
        <button type="button" class="secondary-btn" data-pl-proposal="discard">Discard</button>
        ${p.replan ? "" : `<button type="button" class="secondary-btn" data-pl-proposal="replan" title="Also move the blocks Plan my week made before (never the ones you placed)">Replan everything</button>`}
        ${p.unplaced.length ? `<button type="button" class="secondary-btn" data-pl-proposal="carry">Carry ${mdHours(unplacedHours)} over to next week</button>` : ""}
      </div>
    </div>`;
}

async function plProposalClick(action) {
  const p = plState.proposal;
  if (action === "discard") { plState.proposal = null; plRender(); return; }
  if (action === "replan") { await plPropose("replan"); return; }
  if (action === "carry") {
    // Keep this week's plan: accept it first, then plan the rest from next Monday
    if (p.blocks.length && !await plAccept(false)) return;
    plState.start = plAddDays(plState.start, 7);
    plState.proposal = null;
    await plLoad();
    await plPropose("fill");
    return;
  }
  if (action === "accept") await plAccept(true);
}

async function plAccept(undoToast) {
  const p = plState.proposal;
  try {
    const res = await apiRequest("/api/planner/plan/accept", {
      method: "POST",
      body: JSON.stringify({ blocks: p.blocks.map(b => ({ taskId: b.taskId, start: b.start, end: b.end })), removeIds: p.removeIds })
    });
    plState.proposal = null;
    await plAfterChange();
    if (undoToast) plUndoToast(res.message, async () => {
      for (const id of res.ids) await apiRequest(`/api/planner/blocks/${id}`, { method: "DELETE" });
      for (const r of res.removed) await apiRequest("/api/planner/blocks", { method: "POST", body: JSON.stringify(r) });
    });
    else showToast(res.message, "success");
    return true;
  } catch (e) {
    showToast(e.message, "error");
    plState.proposal = null;
    await plLoad();
    return false;
  }
}

// ── Outlook: calendar feed, week download, meetings in, time blocked out ────
// Graph isn't available, so Outlook gets a read-only subscribed calendar (classic Outlook on site
// PCs only: new Outlook and Outlook on the web fetch from Microsoft's cloud and can't reach PC5),
// plus a one-off .ics download. Meetings come the other way as an Outlook calendar export.

async function plOutlookPanel() {
  let feed = { hasFeed: false };
  try { feed = await apiRequest("/api/planner/feed"); } catch { /* shown as not set up */ }
  const d = plState.data;
  const when = v => v ? mdUtc(v).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const m = mdModal(`
    <h3>Outlook</h3>
    <section class="pl-ol-sec">
      <h4>See your plan in Outlook</h4>
      <p class="md-muted">A calendar Outlook keeps up to date: your blocks from ${feed.weeksBack || 4} weeks back to ${feed.weeksAhead || 8} weeks ahead, shown as busy.
        Changes reach Outlook when it next refreshes (about every 30 minutes), not straight away, and it's read-only there.</p>
      <div data-ol-feed>${feed.hasFeed
        ? `<p>Your calendar address is set up${feed.lastFetchedAt ? `; Outlook last fetched it ${when(feed.lastFetchedAt)}` : ", but Outlook hasn't fetched it yet"}.
             For security it's only shown once. Lost it? Make a new one (the old one stops working).</p>`
        : `<p>Not set up yet.</p>`}
        <div class="md-actions">
          <button type="button" class="primary-btn" data-ol="newfeed">${feed.hasFeed ? "Make a new address" : "Make my calendar address"}</button>
          ${feed.hasFeed ? `<button type="button" class="secondary-btn" data-ol="stopfeed">Switch it off</button>` : ""}
        </div>
      </div>
      <details class="pl-ol-how"><summary>How to add it to Outlook</summary>
        <ol><li>In classic Outlook, go to the Calendar.</li><li>Choose <strong>Add Calendar › From Internet…</strong></li>
          <li>Paste the address and press OK, then Yes to subscribe.</li></ol>
        <p class="md-muted">This works in classic Outlook on site PCs. New Outlook and Outlook on the web can't reach PC5: use <em>Send week to Outlook</em> below instead.</p>
      </details>
    </section>
    <section class="pl-ol-sec">
      <h4>Send this week to Outlook</h4>
      <p class="md-muted">Downloads <code>PD Planner ${d.start}.ics</code>. Open it to add the blocks; opening a newer one updates them rather than duplicating.</p>
      <button type="button" class="secondary-btn" data-ol="download">Download this week</button>
    </section>
    <section class="pl-ol-sec">
      <h4>Bring in your Outlook meetings</h4>
      <p class="md-muted">In classic Outlook: <strong>File › Save Calendar</strong>, choose <em>More options</em> and a date range (e.g. the next 4 weeks), save the .ics, then choose it here
        (or drop it on the week). Meetings become grey busy time; importing again replaces them. Planned blocks are never moved.</p>
      <div class="pl-ol-row">
        <input type="file" accept=".ics" data-ol-file />
        <label class="md-check"><input type="checkbox" data-ol-titles /> Keep meeting titles</label>
        <button type="button" class="secondary-btn" data-ol="import">Import</button>
      </div>
      <p class="md-muted pl-ol-note">Titles are stored as "Meeting" unless you tick the box, so other people's meeting names aren't kept.</p>
    </section>
    <section class="pl-ol-sec">
      <h4>Block out time</h4>
      <form class="pl-ol-row" data-ol-block>
        <input type="date" name="date" value="${plDate(d.now) >= d.start ? plDate(d.now) : d.start}" required />
        <input type="time" name="start" step="1800" value="09:00" required />
        <input type="time" name="end" step="1800" value="10:00" required />
        <input name="label" maxlength="200" placeholder="e.g. Site visit" />
        <button type="submit" class="secondary-btn">Block it</button>
      </form>
    </section>
    <div class="pl-ol-msg form-message"></div>
    <div class="md-actions"><button type="button" class="secondary-btn" data-md-modal-close>Close</button></div>`);
  m.querySelector(".md-modal").classList.add("md-modal-wide");
  const msg = t => { m.querySelector(".pl-ol-msg").textContent = t; };
  let changed = false;
  m.querySelector("[data-md-modal-close]").addEventListener("click", async () => { mdCloseModal(); if (changed) await plLoad(); });
  m.addEventListener("click", async e => {
    const act = e.target.closest("[data-ol]")?.dataset.ol;
    if (!act) return;
    try {
      if (act === "newfeed") {
        if (feed.hasFeed && !confirm("Make a new address? The one Outlook has now will stop working.")) return;
        const res = await apiRequest("/api/planner/feed", { method: "POST" });
        feed.hasFeed = true;
        m.querySelector("[data-ol-feed]").innerHTML = `
          <p><strong>Your calendar address</strong> (copy it now: it won't be shown again):</p>
          <div class="pl-ol-row"><input class="pl-ol-url" readonly value="${mdEsc(res.url)}" /><button type="button" class="primary-btn" data-ol="copy">Copy</button></div>`;
        m.querySelector(".pl-ol-how").open = true;
        m.querySelector(".pl-ol-url").select();
      } else if (act === "copy") {
        const input = m.querySelector(".pl-ol-url");
        input.select();
        let ok = false;
        try { await navigator.clipboard.writeText(input.value); ok = true; } catch { ok = document.execCommand("copy"); }
        showToast(ok ? "Copied. Paste it into Outlook: Add Calendar › From Internet." : "Couldn't copy: select the address and press Ctrl+C.", ok ? "success" : "error");
      } else if (act === "stopfeed") {
        if (!confirm("Switch off the calendar address? Outlook will stop getting updates.")) return;
        const res = await apiRequest("/api/planner/feed", { method: "DELETE" });
        msg(res.message);
        m.querySelector("[data-ol-feed]").innerHTML = `<p>Switched off.</p><div class="md-actions"><button type="button" class="primary-btn" data-ol="newfeed">Make my calendar address</button></div>`;
        feed.hasFeed = false;
      } else if (act === "download") {
        await mtDownload(`/api/planner/week.ics?start=${d.start}`);
      } else if (act === "import") {
        const file = m.querySelector("[data-ol-file]").files?.[0];
        if (!file) { msg("Choose the .ics file Outlook saved."); return; }
        const res = await plImportIcs(file, m.querySelector("[data-ol-titles]").checked);
        if (res) { changed = true; msg(res.message + (res.clashes?.length ? ` Clashes: ${res.clashes.join("; ")}.` : "")); }
      }
    } catch (err) { msg(err.message); }
  });
  m.querySelector("[data-ol-block]").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target;
    try {
      const res = await apiRequest("/api/planner/busy", { method: "POST",
        body: JSON.stringify({ start: `${f.date.value}T${f.start.value}`, end: `${f.date.value}T${f.end.value}`, label: f.label.value }) });
      changed = true;
      msg(res.message);
    } catch (err) { msg(err.message); }
  });
}

async function plImportIcs(file, keepTitles) {
  if (!/\.ics$/i.test(file.name)) { showToast(`${file.name} isn't a calendar file. In Outlook use File › Save Calendar.`, "error"); return null; }
  const fd = new FormData();
  fd.append("file", file, file.name);
  fd.append("keepTitles", keepTitles ? "true" : "false");
  showToast("Reading the calendar…", "info");
  const res = await apiRequest("/api/planner/busy/import", { method: "POST", body: fd });
  await plLoad();
  showToast(res.message, res.clashes?.length ? "info" : "success");
  return res;
}

// A meeting or blocked-out time: remove it (with Undo)
// A meeting: log its time to a project, department or Admin/Training/…, or take it off the planner
async function plBusyClick(id) {
  const b = plState.data.busy.find(x => x.id === id);
  if (!b) return;
  const day = plDate(b.start), hours = (plTime(b.end) - plTime(b.start)) / 60;
  const future = day > plDate(plState.data.now);
  if (!mdState.lookups) { try { mdState.lookups = await apiRequest("/api/tasks/lookups"); } catch { /* the list just shows the work types */ } }
  const m = mdModal(`
    <h3>${mdEsc(b.label)}</h3>
    <p class="md-muted">${plDayText(day)} ${b.start.slice(11)}–${b.end.slice(11)} · ${b.source === "Manual" ? "blocked out" : "from Outlook"}
      ${b.loggedHours != null ? `<br>✓ ${mdHours(b.loggedHours)} logged to ${mdEsc(b.loggedTo || "")}.` : ""}</p>
    ${b.loggedHours == null ? `
    <form id="plBusyForm" class="md-log-form">
      <label>For<select name="for" required>${mdForOptions(null, null, null)}</select></label>
      <label>Hours<input type="number" name="hours" min="0.25" max="15" step="0.25" value="${hours}" required /></label>
      <div class="md-log-msg form-message">${future ? "You can log this on the day of the meeting." : ""}</div>
      <div class="md-actions"><button type="submit" class="primary-btn" ${future ? "disabled" : ""}>Log to timesheet</button></div>
    </form>` : ""}
    <div class="pl-menu">
      <button type="button" class="secondary-btn" data-pl-busy-remove>Remove from planner</button>
      <button type="button" class="secondary-btn" data-md-modal-close>Close</button>
    </div>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  m.querySelector("[data-pl-busy-remove]").addEventListener("click", () => { mdCloseModal(); plRemoveBusy(b); });
  const f = m.querySelector("#plBusyForm");
  f?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!f.for.value) { f.querySelector(".md-log-msg").textContent = "Pick what the meeting was for."; return; }
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const res = await apiRequest(`/api/planner/busy/${b.id}/log`, {
        method: "POST", body: JSON.stringify({ ...mdForValue(f.for.value), hours: Number(f.hours.value) })
      });
      mdCloseModal();
      showToast(res.message, "success");
      await plLoad();
    } catch (err) {
      f.querySelector(".md-log-msg").textContent = err.message;
      btn.disabled = false;
    }
  });
}

async function plRemoveBusy(b) {
  if (!confirm(`Remove "${b.label}" ${b.start.slice(11)}–${b.end.slice(11)} from your planner? (It stays in Outlook.)`)) return;
  try {
    const res = await apiRequest(`/api/planner/busy/${b.id}`, { method: "DELETE" });
    await plLoad();
    plUndoToast(res.message, () => apiRequest("/api/planner/busy", { method: "POST", body: JSON.stringify(res.removed) }));
  } catch (e) { showToast(e.message, "error"); }
}

// Dropping an Outlook .ics export on the Week imports its meetings (other files go to My Day's email drop)
function plBindIcsDrop(host) {
  const isIcs = e => [...(e.dataTransfer?.items || [])].some(i => i.kind === "file") && !plState.dragTask;
  host.addEventListener("dragover", e => { if (isIcs(e)) { e.preventDefault(); e.stopPropagation(); } });
  host.addEventListener("drop", async e => {
    if (plState.data?.readOnly) return;
    const files = [...(e.dataTransfer?.files || [])];
    const ics = files.find(f => /\.ics$/i.test(f.name));
    if (!ics) return;
    e.preventDefault();
    e.stopPropagation();
    try { await plImportIcs(ics, false); } catch (err) { showToast(err.message, "error"); }
  }, true);
}
