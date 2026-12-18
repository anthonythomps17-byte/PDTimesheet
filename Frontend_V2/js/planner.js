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
    plPlanNotes(plState.data);
  } catch (e) {
    plState.host.innerHTML = `<div class="card"><h3>The planner didn't load</h3><p>${mdEsc(e.message)}</p></div>`;
  }
}

// The plan put itself right while loading (missed work moved forward, spare blocks taken out): say what changed
function plPlanNotes(d) {
  if (!d?.reflow?.length) return;
  document.getElementById("plNotes")?.remove();
  const t = document.createElement("div");
  t.id = "plNotes";
  t.className = "toast info pl-notes";
  t.innerHTML = `<strong>Your plan was updated</strong><ul>${d.reflow.map(n => `<li>${mdEsc(n)}</li>`).join("")}</ul><button type="button">OK</button>`;
  document.getElementById("toastHost").appendChild(t);
  const timer = setTimeout(() => t.remove(), 20000);
  t.querySelector("button").addEventListener("click", () => { clearTimeout(timer); t.remove(); });
}

// Hours done against hours left, as a thin bar: "3h done · 2h left"
function plProgress(logged, remaining, est) {
  logged = Number(logged || 0);
  const left = remaining ?? (est != null ? Math.max(0, est - logged) : null);
  if (left == null && !logged) return "";
  const total = logged + (left || 0);
  const pct = total > 0 ? Math.round(logged / total * 100) : 0;
  return `<div class="pl-prog" title="${mdHours(logged)} done${left != null ? `, ${mdHours(left)} left` : ""}"><div class="pl-prog-bar"><div style="width:${pct}%"></div></div>
    <span>${mdHours(logged)} done${left != null ? ` · ${mdHours(left)} left` : ""}</span></div>`;
}

// A task's blocks in order, so it's clear where you're up to
function plTaskBlocksHtml(list, currentId) {
  if (!list?.length) return "";
  const word = { logged: "done", missed: "missed, moved on", now: "now", planned: "to come" };
  return `<ol class="pl-parts">${list.map(x => `
    <li class="pl-part-${x.state} ${x.id === currentId ? "pl-part-this" : ""}">
      <span>${plDayText(plDate(x.start))} ${x.start.slice(11)}–${x.end.slice(11)}</span>
      <span>${x.state === "logged" ? `✓ ${mdHours(x.loggedHours ?? x.hours)} logged` : `${mdHours(x.hours)} · ${word[x.state]}`}</span>
    </li>`).join("")}</ol>`;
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
        <button type="button" class="secondary-btn pl-camebtn" data-pl-came title="Block out time for something unplanned. What was planned there moves to your next free time.">Something came up</button>
        ${plState.proposal ? "" : `<button type="button" class="primary-btn pl-planbtn" data-pl-plan="fill" title="Fill your free time from now with tasks that have hours left, earliest due first">Plan my week</button>`}
      </div>
      <span class="md-muted pl-help">${plState.selected ? `Tap a free slot to plan <strong>${mdEsc(d.tray.find(t => t.taskId === plState.selected)?.title || "the task")}</strong> · <a href="#" data-pl-unselect>cancel</a>`
        : "Drag a task onto the week, or tap it then tap a slot. Drop a block on another to swap them, or into a busy slot to push the others later."}</span>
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
      const allocated = !logged && b.allocatedTo ? `→ ${b.allocatedTo}` : "";
      const tip = logged ? `: ${logged} logged`
        : allocated ? `: allocated to ${b.allocatedTo}${b.taskId ? " (counts as time planned for the task)" : ""}. Click to change it, log it or remove it`
        : ": click to allocate it to a task, log its time or remove it";
      return `<div class="pl-busy ${logged ? "pl-busy-logged" : allocated ? "pl-busy-allocated" : ""}" data-pl-busy="${b.id}" style="top:${top}px;height:${h}px" title="${mdEsc(b.label)} (${b.source === "Manual" ? "blocked out" : b.source === "HS" ? "contractors you host, from the HS App" : "from Outlook"})${mdEsc(tip)}"><span>${mdEsc(b.label)}</span>${logged || allocated ? `<span>${mdEsc(logged || allocated)}</span>` : ""}</div>`;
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
            <span>${t.toPlan != null ? `${mdHours(t.toPlan)} to plan` : "no estimate"}${t.plannedHours - (t.meetingHours || 0) > 0 ? ` · ${mdHours(t.plannedHours - (t.meetingHours || 0))} planned` : ""}${t.meetingHours > 0 ? ` · ${mdHours(t.meetingHours)} in meetings` : ""}</span>
          </div>
          ${plProgress(t.loggedHours, t.remainingHours, t.estHours)}
        </div>`).join("") : `<div class="md-muted">Everything with hours left is planned.</div>`}
    </aside>`;

  // A manager looking at someone else's week: no tray, no changes
  const ro = !!d.readOnly;
  plState.host.innerHTML = `
    ${ro ? `<div class="pl-readonly"><strong>${mdEsc(d.personName || "")}'s week</strong> · read-only
      <a href="#teamOverview" data-pl-back-team>← Team Overview</a> <a href="#myDay/week" data-pl-own>My own week</a></div>` : ""}
    ${ro ? head.replace(/<button[^>]*data-pl-(outlook|plan)[^>]*>[\s\S]*?<\/button>/g, "") : head}
    ${plCapacityBanner(d, ro)}
    ${ro ? "" : plCatchUpBanner(d)}
    ${ro ? "" : plMeetingsToLogBanner(d)}
    ${ro ? "" : plProposalBanner()}
    <div class="pl-legend md-muted"><span class="pl-key pl-key-done"></span>Logged <span class="pl-key pl-key-missed"></span>Missed, work moved on <span class="pl-key pl-key-auto"></span>Placed for you (can shuffle) <span class="pl-key pl-key-pin"></span>Placed by you (stays put) <span class="pl-key pl-key-meet"></span>Meeting allocated ahead (click a meeting to allocate it)</div>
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

// The week's project budget hours (from Team Overview) plus other planned work and meetings,
// against the hours free. Red when it doesn't fit; a quiet line when it does.
function plCapacityBanner(d, ro) {
  const c = d.capacity;
  if (!c || !(c.demandHours > 0)) return "";
  const who = ro ? `${mdEsc((d.personName || "").split(" ")[0] || "They")} has` : "You have";
  const projects = (c.projects || []).map(p => `${mdEsc(p.code)} ${mdHours(p.hours)}`).join(" · ");
  const parts = [`${mdHours(c.projectHours)} project budget`, c.plannedHours ? `${mdHours(c.plannedHours)} other planned work` : "",
    c.busyHours ? `${mdHours(c.busyHours)} meetings` : ""].filter(Boolean).join(" + ");
  return `<div class="pl-capacity ${c.over ? "pl-capacity-over" : ""}" role="status">
    <strong>${c.over ? `Not enough time this week: short by ${mdHours(c.shortBy)}` : "This week's budget hours fit"}</strong>
    <span>${parts} = ${mdHours(c.demandHours)} · ${who} ${mdHours(c.availableHours)} free</span>
    ${projects ? `<span class="md-muted">${projects}</span>` : ""}
  </div>`;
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
  const auto = !b.pinned && !logged && !b.past;
  const cls = ["pl-block", moving ? "pl-moving" : "", logged ? "pl-logged" : "", missed ? "pl-missed" : "", done ? "pl-done" : "", auto ? "pl-auto" : "", b.afterDue || b.beforeStart ? "pl-afterdue" : "", b.outsidePhase ? "pl-outphase" : ""].join(" ");
  const logd = Number(b.taskLoggedHours || 0);
  const left = b.remainingHours ?? (b.estHours != null ? Math.max(0, b.estHours - logd) : null);
  const total = logd + (left || 0);
  const part = b.parts > 1 ? `Part ${b.part} of ${b.parts}` : "";
  const tip = `${b.title}\n${b.forName ? b.forName + "\n" : ""}${b.start.slice(11)}–${b.end.slice(11)} (${mdHours(b.hours)})${part ? `\n${part}` : ""}${left != null || logd ? `\nTask: ${mdHours(logd)} done${left != null ? `, ${mdHours(left)} left` : ""}` : ""}${b.status === "Missed" ? "\nMissed: its work has moved to your next free time" : ""}${auto ? "\nPlaced for you: it can shuffle when plans change. Move it yourself to fix it in place." : ""}${b.afterDue ? `\nAfter its due date (${mdUk(b.dueDate)})` : ""}${b.beforeStart ? `\nBefore its start date (${mdUk(b.startDate)})` : ""}${b.outsidePhase ? `\nOutside its phase (${b.phaseName})` : ""}`;
  return `
    <div class="${cls}" data-pl-block="${b.id}" style="top:${top}px;height:${h}px;--c:${plColour(b)}" title="${mdEsc(tip)}" tabindex="0" role="button">
      <div class="pl-block-title">${logged ? "✓ " : ""}${mdEsc(b.title)}${b.parts > 1 ? `<span class="pl-partchip">${b.part}/${b.parts}</span>` : ""}</div>
      <div class="pl-block-meta">${b.start.slice(11)}–${b.end.slice(11)}${b.forName ? ` · ${mdEsc(b.forName)}` : ""}${missed ? ` · <em>${b.status === "Missed" ? "Missed · moved on" : "Not logged"}</em>` : ""}</div>
      ${total > 0 && !done ? `<div class="pl-block-prog"><div style="width:${Math.round(logd / total * 100)}%"></div></div>` : ""}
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
    // Undo puts back every block the move, swap or push touched (none when one went to another day)
    plUndoToast(res.message, res.undo ? () => apiRequest("/api/planner/blocks/restore", { method: "POST", body: JSON.stringify({ blocks: res.undo }) }) : null);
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
      ${b.beforeStart ? `<br><span class="md-over">Before its start date (${mdUk(b.startDate)}).</span>` : ""}
      ${b.status === "Missed" ? `<br>This block passed without time logged, so its work moved to your next free time.` : ""}</p>
    ${plProgress(b.taskLoggedHours, b.remainingHours, b.estHours)}
    ${(plState.data?.taskBlocks?.[b.taskId] || []).length > 1 ? `<h4 class="pl-parts-h">This task's blocks</h4>${plTaskBlocksHtml(plState.data.taskBlocks[b.taskId], b.id)}` : ""}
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
    const el = e.target.closest("[data-pl-plan], [data-pl-proposal], [data-pl-catchup], [data-pl-outlook], [data-pl-busy], [data-pl-came], [data-pl-logmeetings]");
    if (!el) return;
    if (el.tagName === "A") e.preventDefault();   // the links in the meetings-to-log banner
    if (el.dataset.plCame !== undefined) await plCameUp(plState.data);
    else if (el.dataset.plLogmeetings !== undefined) await plLogAllocatedMeetings(plState.data);
    else if (el.dataset.plPlan) await plPropose(el.dataset.plPlan);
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
  plPlanNotes(d);
  const today = plDate(d.now), now = plTime(d.now);
  const blocks = d.blocks.filter(b => plDate(b.start) === today);
  const day = d.days.find(x => x.date === today);
  const rows = blocks.map(b => {
    const current = plTime(b.start) <= now && plTime(b.end) > now;
    const missed = b.status !== "Logged" && b.past && b.taskStatus !== "Done";
    return `<li class="${current ? "pl-current" : ""} ${b.past ? "pl-was" : ""}" style="--c:${plColour(b)}">
      <span class="pl-t">${b.start.slice(11)}–${b.end.slice(11)}</span>
      <button type="button" class="md-title" data-pl-today-open="${b.taskId}">${mdEsc(b.title)}</button>
      ${b.parts > 1 ? `<span class="pl-partchip" title="Block ${b.part} of the ${b.parts} this task is split into">${b.part}/${b.parts}</span>` : ""}
      ${b.forName ? `<span class="md-muted">${mdEsc(b.forName)}</span>` : ""}
      ${b.remainingHours != null || b.taskLoggedHours ? `<span class="md-muted pl-todayprog">${mdHours(b.taskLoggedHours || 0)} done${b.remainingHours != null ? ` · ${mdHours(b.remainingHours)} left` : ""}</span>` : ""}
      ${b.status === "Logged" ? `<span class="md-chip">✓ ${mdHours(b.loggedHours)} logged</span>`
        : b.taskStatus === "Done" ? `<span class="md-chip">Done</span>`
        : `<button type="button" class="secondary-btn" data-pl-today-log="${b.id}">${missed ? (b.status === "Missed" ? "Missed, moved on · log it" : "Not logged · log it") : "Log this time"}</button>`}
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
        <button type="button" class="secondary-btn" data-pl-today-came title="Block out time for something unplanned. What was planned there moves to your next free time.">Something came up</button>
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
    else if (el.dataset.plTodayCame !== undefined) plCameUp(d);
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

// ── Checking off the day ─────────────────────────────────────────────────────
// Blocks that passed without time logged. Their work has already moved to the next free time, so
// nothing here is urgent: the check-off is one list, hours filled in for today's blocks, and one
// Confirm. Hours only reach the timesheet from here (or from "Log this time").

function plCatchUpBanner(d) {
  const missed = d?.catchUp || [];
  let later = false;
  try { later = sessionStorage.getItem("pl_catchup_later") === String(missed.length); } catch { /* private mode */ }
  if (!missed.length || later) return "";
  const today = plDate(d.now);
  const todays = missed.filter(b => plDate(b.start) === today).length, older = missed.length - todays;
  const what = [todays ? `${todays} block${todays === 1 ? "" : "s"} from today` : "", older ? `${older} from earlier` : ""].filter(Boolean).join(" and ");
  return `
    <div class="pl-catchup" role="status">
      <span><strong>${what}</strong> passed without time logged. The work has moved to your next free time; say what you actually did.</span>
      <button type="button" class="primary-btn" data-pl-catchup="review">Check off</button>
      <button type="button" class="secondary-btn" data-pl-catchup="later">Later</button>
    </div>`;
}

async function plCatchUpClick(action, d) {
  if (action === "later") {
    try { sessionStorage.setItem("pl_catchup_later", String(d.catchUp.length)); } catch { /* private mode */ }
    document.querySelectorAll(".pl-catchup").forEach(el => el.remove());
    return;
  }
  plReviewModal(d.catchUp.slice(), plDate(d.now));
}

function plReviewModal(missed, today) {
  const workTypes = mdState.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const row = b => {
    const isToday = plDate(b.start) === today;
    return `
    <tr data-rv="${b.id}">
      <td><strong>${mdEsc(b.title)}</strong>
        <div class="md-muted">${plDayText(plDate(b.start))} ${b.start.slice(11)}–${b.end.slice(11)} · ${mdHours(b.hours)} planned${b.forName ? ` · ${mdEsc(b.forName)}` : ""}</div>
        ${b.needsWorkType ? `<label class="pl-cu-wt">Log as <select name="workType">${workTypes.map(w => `<option ${w === "Other" ? "selected" : ""}>${w}</option>`).join("")}</select></label>` : ""}</td>
      <td><input type="number" name="hours" min="0" max="15" step="0.25" value="${isToday ? b.hours : 0}" aria-label="Hours done" /></td>
      <td><button type="button" class="secondary-btn pl-rv-none" data-rv-none title="Didn't work on it">Didn't</button></td>
      <td><label class="md-check"><input type="checkbox" name="finished" /> Task finished</label></td>
    </tr>`;
  };
  const older = missed.filter(b => plDate(b.start) !== today).length;
  const m = mdModal(`
    <h3>What did you actually do?</h3>
    <p class="md-muted">Set the hours you really spent on each one, or <strong>Didn't</strong> for none. The work is already re-planned, so anything you did comes back out of the plan.
      ${older ? `Blocks from earlier days start at 0.` : ""}</p>
    <form id="plReviewForm">
      <table class="pl-rv"><thead><tr><th>Planned</th><th>Hours done</th><th></th><th></th></tr></thead><tbody>${missed.map(row).join("")}</tbody></table>
      <div class="pl-rv-total md-muted"></div>
      <div class="md-actions"><button type="submit" class="primary-btn">Confirm</button><button type="button" class="secondary-btn" data-md-modal-close>Not now</button></div>
    </form>`);
  m.querySelector(".md-modal").classList.add("md-modal-wide");
  const f = m.querySelector("#plReviewForm");
  const total = () => {
    const h = [...f.querySelectorAll("[name=hours]")].reduce((s, i) => s + Number(i.value || 0), 0);
    f.querySelector(".pl-rv-total").textContent = `${mdHours(h)} will go on your timesheet, each on the day it was planned.`;
  };
  total();
  f.addEventListener("input", total);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  f.addEventListener("click", e => {
    const none = e.target.closest("[data-rv-none]");
    if (!none) return;
    none.closest("tr").querySelector("[name=hours]").value = 0;
    total();
  });
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    const items = [...f.querySelectorAll("tr[data-rv]")].map(tr => ({
      blockId: Number(tr.dataset.rv), hours: Number(tr.querySelector("[name=hours]").value || 0),
      finished: tr.querySelector("[name=finished]").checked, workType: tr.querySelector("[name=workType]")?.value || null
    }));
    try {
      const res = await apiRequest("/api/planner/review", { method: "POST", body: JSON.stringify({ items }) });
      mdCloseModal();
      // Anything that couldn't be saved stays in the check-off list, with why
      showToast(res.problems?.length ? `${res.message} ${res.problems.join(" ")}` : res.message, res.problems?.length ? "error" : "success");
      await plAfterChange();
    } catch (err) {
      f.querySelector(".pl-rv-total").textContent = err.message;
      btn.disabled = false;
    }
  });
}

// ── Something came up ────────────────────────────────────────────────────────
// One step for an interruption: when, how long, what for. The time is blocked out, what was
// planned there moves to the next free time, and the hours can go straight on the timesheet.

async function plCameUp(d) {
  d = d || plState.data;
  if (!d) return;
  if (!mdState.lookups) { try { mdState.lookups = await apiRequest("/api/tasks/lookups"); } catch { /* the list just shows the work types */ } }
  const today = plDate(d.now), open = plMin(d.dayStart), close = plMin(d.dayEnd);
  const nowSlot = Math.max(open, Math.min(close - PL_SLOT, Math.floor(plTime(d.now) / PL_SLOT) * PL_SLOT));
  const m = mdModal(`
    <h3>Something came up</h3>
    <p class="md-muted">Blocks out the time and moves whatever was planned there to your next free time.</p>
    <form id="plCameForm" class="md-edit" autocomplete="off">
      <label class="md-wide">What was it?<input name="label" maxlength="200" placeholder="e.g. Line 2 breakdown" required /></label>
      <label>Day<input type="date" name="date" value="${today}" min="${today}" required /></label>
      <label>From<input type="time" name="start" step="1800" value="${plClock(nowSlot)}" required /></label>
      <label>How long?<select name="length">
        ${[0.5, 1, 1.5, 2, 3, 4].map(h => `<option value="${h}" ${h === 1 ? "selected" : ""}>${mdHours(h)}</option>`).join("")}
        <option value="rest">Rest of the day</option></select></label>
      <label>For<select name="for">${mdForOptions(null, null, null).replace(">Not set<", ">Don't log it<")}</select></label>
      <div class="md-wide md-muted" data-came-note>Pick what it was for to put the hours on your timesheet as well.</div>
      <div class="md-wide form-message" data-came-msg></div>
      <div class="md-wide md-actions"><button type="submit" class="primary-btn">Block it out and re-plan</button><button type="button" class="secondary-btn" data-md-modal-close>Cancel</button></div>
    </form>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  const f = m.querySelector("#plCameForm");
  const span = () => {
    const s = Math.floor(plMin(f.start.value || plClock(nowSlot)) / PL_SLOT) * PL_SLOT;
    const e = f.length.value === "rest" ? close : Math.min(close, s + Number(f.length.value) * 60);
    return { s, e };
  };
  const sync = () => {
    const { s, e } = span();
    f.querySelector("[data-came-note]").textContent = !f.for.value ? "Pick what it was for to put the hours on your timesheet as well."
      : f.date.value === today ? `${mdHours(Math.max(0, e - s) / 60)} will go on today's timesheet.`
      : "Time can only be logged on the day: this will be blocked out but not logged.";
  };
  f.addEventListener("input", sync);
  f.addEventListener("submit", async ev => {
    ev.preventDefault();
    const { s, e } = span();
    const msg = f.querySelector("[data-came-msg]");
    if (e <= s) { msg.textContent = "That's after the end of your working day."; return; }
    const btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const log = !!f.for.value && f.date.value === today;
      const res = await apiRequest("/api/planner/interrupt", {
        method: "POST",
        body: JSON.stringify({ start: plAt(f.date.value, s), end: plAt(f.date.value, e), label: f.label.value, log, ...(log ? mdForValue(f.for.value) : {}) })
      });
      mdCloseModal();
      showToast(res.message, "success");
      await plAfterChange();
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false;
    }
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

// A meeting or blocked-out time. Before it happens: allocate it to one of your tasks (it then counts
// as time planned for that task, so Plan my week plans less for it), a project, a department or
// Admin/Training/… On the day or after: log its time, with the allocation already picked. Or take
// it off the planner.

// The For list for a meeting: your open tasks first, then projects, departments and other work
function plMeetingForOptions(b) {
  const tasks = plState.data?.meetingTasks || [];
  const sel = v => v ? "selected" : "";
  const taskOpts = tasks.length ? `<optgroup label="Your tasks (the meeting counts as time on the task)">${tasks.map(t =>
    `<option value="t:${t.taskId}" ${sel(t.taskId === b.taskId)}>${mdEsc(t.title)}${t.forName ? ` · ${mdEsc(t.forName)}` : ""}${t.remainingHours != null ? ` · ${mdHours(t.remainingHours)} left` : ""}</option>`).join("")}</optgroup>` : "";
  // A task that has closed since it was allocated still shows, so the meeting can be logged to it
  const missing = b.taskId && !tasks.some(t => t.taskId === b.taskId)
    ? `<option value="t:${b.taskId}" selected>${mdEsc(b.allocatedTo || "Task")} (closed)</option>` : "";
  const rest = mdForOptions(b.taskId ? null : b.projectId, b.taskId ? null : b.departmentId, b.taskId ? null : b.workType);
  return rest.replace(/^(<option value="">[^<]*<\/option>)/, `$1${missing}${taskOpts}`);
}

function plMeetingForValue(v) {
  const [kind, id] = String(v || "").split(":");
  return kind === "t" ? { taskId: Number(id), projectId: null, departmentId: null, workType: null } : { taskId: null, ...mdForValue(v) };
}

async function plBusyClick(id) {
  const b = [...(plState.data.busy || []), ...(plState.data.meetingsToLog || [])].find(x => x.id === id);
  if (!b) return;
  const day = plDate(b.start), hours = (plTime(b.end) - plTime(b.start)) / 60;
  const future = day > plDate(plState.data.now);
  const logged = b.loggedHours != null;
  if (!mdState.lookups) { try { mdState.lookups = await apiRequest("/api/tasks/lookups"); } catch { /* the list just shows tasks and work types */ } }
  const workTypes = mdState.lookups?.nonProjectWorkTypes || ["Admin", "Training", "Reporting", "Other"];
  const m = mdModal(`
    <h3>${mdEsc(b.label)}</h3>
    <p class="md-muted">${plDayText(day)} ${b.start.slice(11)}–${b.end.slice(11)} · ${b.source === "Manual" ? "blocked out" : b.source === "HS" ? "contractors you host, from the HS App" : "from Outlook"}
      ${logged ? `<br>✓ ${mdHours(b.loggedHours)} logged to ${mdEsc(b.loggedTo || "")}.` : ""}
      ${!logged && b.allocatedTo ? `<br>Allocated to <strong>${mdEsc(b.allocatedTo)}</strong>.` : ""}</p>
    ${logged ? "" : `
    <form id="plBusyForm" class="md-log-form">
      <label>For<select name="for">${plMeetingForOptions(b)}</select></label>
      <label class="pl-bf-wt hidden">Log as<select name="workType">${workTypes.map(w => `<option ${w === "Other" ? "selected" : ""}>${mdEsc(w)}</option>`).join("")}</select></label>
      <label class="pl-bf-hours ${future ? "hidden" : ""}">Hours<input type="number" name="hours" min="0.25" max="15" step="0.25" value="${hours}" /></label>
      <div class="md-log-msg form-message md-muted"></div>
      <div class="md-actions">
        ${future ? "" : `<button type="submit" class="primary-btn" data-bf="log">Log to timesheet</button>`}
        <button type="submit" class="${future ? "primary-btn" : "secondary-btn"}" data-bf="allocate">Allocate</button>
      </div>
    </form>`}
    <div class="pl-menu">
      <button type="button" class="secondary-btn" data-pl-busy-remove>Remove from planner</button>
      <button type="button" class="secondary-btn" data-md-modal-close>Close</button>
    </div>`);
  m.querySelector("[data-md-modal-close]").addEventListener("click", mdCloseModal);
  m.querySelector("[data-pl-busy-remove]").addEventListener("click", () => { mdCloseModal(); plRemoveBusy(b); });
  const f = m.querySelector("#plBusyForm");
  if (!f) return;
  const msg = f.querySelector(".md-log-msg");
  const sync = () => {
    const v = plMeetingForValue(f.for.value);
    const task = v.taskId ? (plState.data.meetingTasks || []).find(t => t.taskId === v.taskId) : null;
    f.querySelector(".pl-bf-wt").classList.toggle("hidden", future || !task?.needsWorkType);
    f.querySelector("[data-bf=allocate]").textContent = !f.for.value && b.allocatedTo ? "Clear allocation" : "Allocate";
    msg.textContent = v.taskId
      ? `${future ? "Allocate it now and" : "Allocated,"} the ${mdHours(hours)} counts as time planned for this task, so Plan my week plans that much less for it.${future ? " Log it on the day." : ""}`
      : future ? "Allocate it now so it's picked when you log it on the day. Only a task allocation changes what Plan my week plans." : "";
  };
  sync();
  f.for.addEventListener("change", sync);
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const action = e.submitter?.dataset.bf || (future ? "allocate" : "log");
    const v = plMeetingForValue(f.for.value);
    if (action === "log" && !f.for.value) { msg.textContent = "Pick what the meeting was for."; return; }
    if (action === "allocate" && !f.for.value && !b.allocatedTo) { msg.textContent = "Pick a task, project, department or work type to allocate it to."; return; }
    const btns = [...f.querySelectorAll("button[type=submit]")];
    btns.forEach(x => { x.disabled = true; });
    try {
      const res = action === "log"
        ? await apiRequest(`/api/planner/busy/${b.id}/log`, { method: "POST", body: JSON.stringify({
            ...v, hours: Number(f.hours.value) || hours,
            workType: v.taskId ? (f.querySelector(".pl-bf-wt.hidden") ? null : f.workType.value) : v.workType }) })
        : await apiRequest(`/api/planner/busy/${b.id}/allocate`, { method: "POST", body: JSON.stringify(v) });
      mdCloseModal();
      showToast(res.message, "success");
      await plLoad();
    } catch (err) {
      msg.textContent = err.message;
      btns.forEach(x => { x.disabled = false; });
    }
  });
}

// Meetings allocated ahead that have happened and aren't logged yet: log them all in one go (each to
// what it was allocated to, for its full length) or one by one to change the hours
function plMeetingsToLogBanner(d) {
  const list = d?.meetingsToLog || [];
  if (!list.length) return "";
  const items = list.map(b => `<a href="#" data-pl-busy="${b.id}" title="Open it to change what it goes to or the hours">${plDayText(plDate(b.start))} ${b.start.slice(11)} ${mdEsc(b.label)} → ${mdEsc(b.allocatedTo || "")}</a>`).join(" · ");
  return `
    <div class="pl-catchup pl-meetlog" role="status">
      <span><strong>${list.length} allocated meeting${list.length === 1 ? " has" : "s have"} happened</strong> and ${list.length === 1 ? "isn't" : "aren't"} on your timesheet yet: ${items}</span>
      <button type="button" class="primary-btn" data-pl-logmeetings>Log ${list.length === 1 ? "it" : "them all"}</button>
    </div>`;
}

async function plLogAllocatedMeetings(d) {
  const list = d?.meetingsToLog || [];
  if (!list.length) return;
  const total = list.reduce((s, b) => s + b.hours, 0);
  if (!confirm(`Log ${mdHours(total)} from ${list.length} meeting${list.length === 1 ? "" : "s"}, each on its own day, to what ${list.length === 1 ? "it was" : "they were"} allocated to?`)) return;
  const problems = [];
  let done = 0;
  for (const b of list) {
    try { await apiRequest(`/api/planner/busy/${b.id}/log`, { method: "POST", body: JSON.stringify({}) }); done++; }
    catch (e) { problems.push(`${plDayText(plDate(b.start))} ${b.start.slice(11)} ${b.label}: ${e.message}`); }
  }
  showToast(`${done} meeting${done === 1 ? "" : "s"} logged.${problems.length ? ` ${problems.join(" ")}` : ""}`, problems.length ? "error" : "success");
  await plLoad();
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
