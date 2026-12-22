// ============================================================
// PD TASKS (phone) › Today and Week — the week planner made for touch, using the same
// /api/planner endpoints and Planner flag as My Work › Week on a PC.
//   Today: today's timeline (swipe or tap the date strip for another day), missed blocks to catch up.
//   Week:  Mon–Fri strip with each day's capacity and due dots, that day's timeline, Plan my week.
// Plan a task: open "To plan", tap the task, then tap a free slot. Tap an empty slot with nothing
// picked to add a task straight into it. Tap a block for Done, Log this time, Partly, Move, ±30m,
// Unplan; long-press (300 ms) a block and drag to move it; drag its bottom handle to resize.
// Every change shows Undo. Rows are 44px; times are UK local ("2026-11-02T09:30").
// ============================================================

const TP_SLOT = 30, TP_ROW = 44, TP_PRESS = 300;
const TP_COLOURS = ["#0f94a8", "#d98a00", "#6b5bc7", "#5b8f1f", "#c8457f", "#3a74cc", "#d2572f", "#1a9c76"];
const tp = { data: null, day: null, selected: null, proposal: null, loadedAt: 0, loading: false };

const tpMin = hhmm => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + m; };
const tpClock = min => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const tpDate = local => String(local).slice(0, 10);
const tpTime = local => tpMin(String(local).slice(11, 16));
const tpAt = (date, min) => `${date}T${tpClock(min)}`;
const tpDayText = (ymd, opts = { weekday: "short", day: "numeric", month: "short" }) => new Date(`${ymd}T00:00:00`).toLocaleDateString("en-GB", opts);
const tpMonday = ymd => { const d = new Date(`${ymd}T00:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return tkYmd(d); };
const tpAdd = (ymd, n) => { const d = new Date(`${ymd}T00:00:00`); d.setDate(d.getDate() + n); return tkYmd(d); };

function tpColour(b) {
  const key = String(b.projectId ?? b.forName ?? "none");
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return b.projectId || b.forName ? TP_COLOURS[h % TP_COLOURS.length] : "#5b6e84";
}

// ── Loading ──────────────────────────────────────────────────────────────────

async function tpLoad() {
  if (tp.loading) return;
  tp.loading = true;
  try {
    const day = tp.day || tkAddDays(0);
    tp.data = await tkReq(`/api/planner/week?start=${tpMonday(day)}`);
    tp.loadedAt = Date.now();
    // Keep the day picked if it's in this week, else today (or the first working day)
    const dates = tp.data.days.map(d => d.date);
    if (!dates.includes(tp.day)) tp.day = dates.includes(tpDate(tp.data.now)) ? tpDate(tp.data.now) : dates[0] || day;
  } catch (e) {
    tp.data = null;
    document.getElementById("tkList").innerHTML = e.status === 403
      ? tkEmpty("The week planner isn't switched on for your account. Ask an admin to turn it on.")
      : tkEmpty(`${tkEsc(e.message)} <button class="tk-text-btn" data-tp-retry>Try again</button>`);
    tkFail(e);
    return;
  } finally { tp.loading = false; }
  tpRender();
}

async function tpReload() {
  tp.data = null;
  await tpLoad();
}

// ── Drawing ──────────────────────────────────────────────────────────────────

function tpRender() {
  const list = document.getElementById("tkList");
  tpDrawer();
  if (!tp.data || Date.now() - tp.loadedAt > 60000) {
    if (!tp.data) list.innerHTML = tkEmpty("Loading your week…");
    tpLoad();
    if (!tp.data) return;
  }
  const d = tp.data;
  const week = tk.tab === "week";
  const today = tpDate(d.now);
  const day = d.days.find(x => x.date === tp.day);

  const strip = `
    <div class="tp-strip ${week ? "tp-strip-week" : ""}">
      ${week ? `<button class="tp-arrow" data-tp-week="-1" aria-label="Previous week">‹</button>` : ""}
      ${d.days.map(x => {
        const used = x.plannedHours + (x.busyHours || 0);
        const pct = x.availableHours > 0 ? used / x.availableHours * 100 : (used > 0 ? 999 : 0);
        const tone = pct > 100 ? "red" : pct > 90 ? "amber" : "ok";
        return `<button class="tp-day ${x.date === tp.day ? "on" : ""} ${x.date === today ? "tp-is-today" : ""}" data-tp-day="${x.date}">
          <span>${tpDayText(x.date, { weekday: "short" })}</span><strong>${Number(x.date.slice(8))}</strong>
          ${week ? `<i class="tp-cap tp-cap-${tone}"><i style="width:${Math.min(100, pct)}%"></i></i>` : `<i class="tp-dot tp-dot-${tone}"></i>`}
          ${x.dueCount ? `<em>${"•".repeat(Math.min(3, x.dueCount))}</em>` : ""}
        </button>`;
      }).join("")}
      ${week ? `<button class="tp-arrow" data-tp-week="1" aria-label="Next week">›</button>` : ""}
    </div>`;

  const catchUp = (d.catchUp || []).length ? `
    <div class="tp-card tp-catchup">
      <span><strong>${d.catchUp.length} block${d.catchUp.length === 1 ? "" : "s"}</strong> ${d.catchUp.length === 1 ? "wasn't" : "weren't"} logged.</span>
      <button class="primary-btn" data-tp-catchup>Catch up</button>
    </div>` : "";

  const p = tp.proposal;
  const plan = week ? (p ? `
    <div class="tp-card tp-proposal">
      <div><strong>Proposed: ${p.blocks.length} block${p.blocks.length === 1 ? "" : "s"}, ${tkHours(p.hours)}</strong> from ${tpDayText(tpDate(p.from))} ${p.from.slice(11)}. Your own blocks stay put.</div>
      ${p.shortfalls.length ? `<ul>${p.shortfalls.map(s => `<li>⚠ ${tkEsc(s)}</li>`).join("")}</ul>` : ""}
      ${p.unplaced.length ? `<div class="tk-hint">Won't fit: ${p.unplaced.map(u => tkEsc(u.title)).join(", ")}.</div>` : ""}
      <div class="tp-btns"><button class="primary-btn" data-tp-accept>Accept</button><button class="tk-text-btn" data-tp-discard>Discard</button></div>
    </div>` : `<div class="tp-planrow"><button class="primary-btn" data-tp-plan>Plan my week</button>
      <span class="tk-hint">${tpDayText(d.start, { day: "numeric", month: "short" })} – ${tpDayText(tpAdd(d.start, 4), { day: "numeric", month: "short" })}</span></div>`) : "";

  const pick = tp.selected ? `
    <div class="tp-card tp-pick">Tap a free slot to plan <strong>${tkEsc(d.tray.find(t => t.taskId === tp.selected)?.title || "the task")}</strong>
      <button class="tk-text-btn" data-tp-unpick>Cancel</button></div>` : "";

  document.getElementById("tkList").innerHTML = `
    ${catchUp}${strip}${plan}${pick}
    ${day ? `<div class="tp-dayhead"><strong>${tpDayText(day.date, { weekday: "long", day: "numeric", month: "long" })}</strong>
        <span>${tkHours(day.plannedHours)} planned${day.busyHours ? ` + ${tkHours(day.busyHours)} meetings` : ""} of ${tkHours(day.availableHours)}</span></div>
      ${tpTimeline(day)}` : tkEmpty("Not one of your working days.")}
    <div class="tp-drawer-space"></div>`;
}

function tpTimeline(day) {
  const d = tp.data;
  const open = tpMin(d.dayStart), close = tpMin(d.dayEnd);
  const rows = (close - open) / TP_SLOT;
  const today = tpDate(d.now), now = tpTime(d.now);
  const y = min => (min - open) / TP_SLOT * TP_ROW;
  const past = day.date < today ? rows * TP_ROW : day.date === today ? Math.max(0, Math.min(rows * TP_ROW, y(now))) : 0;
  const off = day.off.map(o => `<div class="tp-off tp-off-${o.kind}" style="top:${y(tpTime(o.start))}px;height:${y(tpTime(o.end)) - y(tpTime(o.start))}px"><span>${tkEsc(o.label)}</span></div>`).join("");
  const busy = (d.busy || []).filter(b => tpDate(b.start) === day.date).map(b => {
    const to = b.loggedHours != null ? `✓ ${b.loggedTo || ""}` : b.allocatedTo ? `→ ${b.allocatedTo}` : "";
    return `<div class="tp-busy ${b.loggedHours == null && b.allocatedTo ? "tp-busy-allocated" : ""}" data-tp-busy="${b.id}" style="top:${y(tpTime(b.start))}px;height:${y(tpTime(b.end)) - y(tpTime(b.start))}px"><span>${tkEsc(b.label)}</span>${to ? `<span>${tkEsc(to)}</span>` : ""}</div>`;
  }).join("");
  const blocks = d.blocks.filter(b => tpDate(b.start) === day.date).map(b => {
    const logged = b.status === "Logged", missed = !logged && b.past && b.taskStatus !== "Done";
    return `<div class="tp-block ${logged ? "logged" : ""} ${missed ? "missed" : ""} ${b.taskStatus === "Done" ? "done" : ""} ${b.afterDue || b.beforeStart ? "afterdue" : ""} ${b.outsidePhase ? "outphase" : ""}"
        data-tp-block="${b.id}" style="top:${y(tpTime(b.start))}px;height:${y(tpTime(b.end)) - y(tpTime(b.start))}px;--c:${tpColour(b)}">
      <strong>${logged ? "✓ " : ""}${tkEsc(b.title)}</strong>
      <span>${b.start.slice(11)}–${b.end.slice(11)}${b.forName ? ` · ${tkEsc(b.forName)}` : ""}${missed ? " · Not logged" : ""}</span>
      ${!logged && !b.past ? `<i class="tp-handle" data-tp-handle aria-hidden="true"></i>` : ""}
    </div>`;
  }).join("");
  const proposed = (tp.proposal?.blocks || []).filter(b => tpDate(b.start) === day.date).map(b =>
    `<div class="tp-block proposed" style="top:${y(tpTime(b.start))}px;height:${y(tpTime(b.end)) - y(tpTime(b.start))}px;--c:${tpColour(b)}">
      <strong>${tkEsc(b.title)}</strong><span>${b.start.slice(11)}–${b.end.slice(11)} · proposed</span></div>`).join("");
  return `
    <div class="tp-timeline" data-tp-date="${day.date}">
      <div class="tp-times">${Array.from({ length: rows }, (_, i) => `<span>${(open + i * TP_SLOT) % 60 === 0 ? tpClock(open + i * TP_SLOT) : ""}</span>`).join("")}</div>
      <div class="tp-col" data-tp-col style="height:${rows * TP_ROW}px">
        ${past ? `<div class="tp-past" style="height:${past}px"></div>` : ""}
        ${day.date === today && now > open && now < close ? `<div class="tp-now" style="top:${y(now)}px"></div>` : ""}
        ${off}${busy}${blocks}${proposed}
      </div>
    </div>`;
}

// "To plan · 4": a drawer above the home indicator with the tasks that still have hours to plan
function tpDrawer() {
  let btn = document.getElementById("tpDrawerBtn");
  const show = (tk.tab === "today" || tk.tab === "week") && tp.data;
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "tpDrawerBtn";
    btn.className = "tp-drawer-btn";
    btn.addEventListener("click", tpOpenTray);
    document.body.appendChild(btn);
  }
  btn.classList.toggle("hidden", !show);
  if (show) btn.textContent = `To plan · ${tp.data.tray.length}`;
}

// ── Sheets ───────────────────────────────────────────────────────────────────

function tpSheet(html) {
  tpCloseSheet();
  const el = document.createElement("div");
  el.id = "tpSheet";
  el.className = "tp-sheet";
  el.innerHTML = `<div class="tp-sheet-card" role="dialog" aria-modal="true"><i class="tp-grab"></i>${html}</div>`;
  el.addEventListener("click", e => { if (e.target === el || e.target.closest("[data-tp-close]")) tpCloseSheet(); });
  document.body.appendChild(el);
  return el;
}

function tpCloseSheet() { document.getElementById("tpSheet")?.remove(); }

function tpOpenTray() {
  const t = tp.data?.tray || [];
  const s = tpSheet(`
    <h3>To plan</h3>
    <p class="tk-hint">Tap a task, then tap a free slot on the day.</p>
    <div class="tp-tray">${t.length ? t.map(x => `
      <button class="tp-item" data-tp-item="${x.taskId}" style="--c:${tpColour(x)}">
        <strong>${tkEsc(x.title)}</strong>
        <span>${x.forName ? `${tkEsc(x.forName)} · ` : ""}${x.startDate && x.startDate > tpDate(tp.data.now) ? `Starts ${tkDue(x.startDate)} · ` : ""}${x.dueDate ? `${x.overdue ? "Overdue" : "Due"} ${tkDue(x.dueDate)}` : "No due date"} · ${x.toPlan != null ? `${tkHours(x.toPlan)} to plan` : "no estimate"}</span>
      </button>`).join("") : `<p class="tk-hint">Everything with hours left is planned.</p>`}</div>
    <button class="tk-text-btn" data-tp-close>Close</button>`);
  s.addEventListener("click", e => {
    const item = e.target.closest("[data-tp-item]");
    if (!item) return;
    tp.selected = Number(item.dataset.tpItem);
    tpCloseSheet();
    tpRender();
  });
}

// "Log this time" / "Partly" / "Done": hours (the block's, or half), how much is left, Finished.
// Done, or a day still to come, goes on today's timesheet and the block moves to today.
function tpLogForm(b, partly, finished = false) {
  const leftBefore = b.remainingHours ?? (b.estHours != null ? Math.max(0, b.estHours - (b.taskLoggedHours || 0)) : null);
  const hours = partly ? Math.max(0.25, Math.round(b.hours * 2) / 4) : b.hours;
  return `
    <form class="tp-form" data-tp-log="${b.id}" data-left="${leftBefore ?? ""}">
      <label>Hours<input type="number" name="hours" min="0.25" max="15" step="0.25" inputmode="decimal" value="${hours}" required /></label>
      <label><span data-tp-leftq>How much is left?</span><input type="number" name="remainingHours" min="0" step="0.25" inputmode="decimal" value="${leftBefore != null ? Math.max(0, leftBefore - hours) : ""}" placeholder="Hours left" /></label>
      <label class="tp-check"><input type="checkbox" name="finished" ${finished ? "checked" : ""} /> Finished: mark it done</label>
      <p class="tk-hint" data-tp-logday hidden>The hours go on today's timesheet and the block moves to today.</p>
      <button class="primary-btn" type="submit">${finished ? "Log and mark done" : `Log ${partly ? "what I did" : "this time"}`}</button>
    </form>`;
}

function tpBlockSheet(b) {
  const d = tp.data;
  const logged = b.status === "Logged", missed = !logged && b.past && b.taskStatus !== "Done";
  const open = tpMin(d.dayStart), close = tpMin(d.dayEnd);
  const len = tpTime(b.end) - tpTime(b.start);
  const slots = Array.from({ length: (close - open) / TP_SLOT }, (_, i) => open + i * TP_SLOT).filter(m => m + len <= close);
  const s = tpSheet(`
    <h3>${tkEsc(b.title)}</h3>
    <p class="tk-hint">${tpDayText(tpDate(b.start), { weekday: "long", day: "numeric", month: "short" })} · ${b.start.slice(11)}–${b.end.slice(11)} · ${tkHours(b.hours)}${b.forName ? ` · ${tkEsc(b.forName)}` : ""}
      ${logged ? `<br>${tkHours(b.loggedHours)} logged from this block.` : ""}${b.afterDue ? `<br><span class="tp-warn">After its due date.</span>` : ""}${b.beforeStart ? `<br><span class="tp-warn">Before its start date.</span>` : ""}${b.outsidePhase ? `<br><span class="tp-warn">Outside its phase (${tkEsc(b.phaseName)}).</span>` : ""}</p>
    <div class="tp-actions">
      ${b.taskStatus !== "Done" ? `<button class="primary-btn" data-tp-act="done">✓ Done</button>` : ""}
      ${!logged && b.taskStatus !== "Done" ? `<button class="tk-btn" data-tp-act="log">Log this time</button><button class="tk-btn" data-tp-act="partly">Partly</button>` : ""}
      ${missed ? `<button class="tk-btn" data-tp-act="didnt">Didn't do it</button>` : ""}
      ${!logged && !b.past ? `<button class="tk-btn" data-tp-act="move">Move</button>
        <button class="tk-btn" data-tp-act="plus">+30m</button>${len > TP_SLOT ? `<button class="tk-btn" data-tp-act="minus">−30m</button>` : ""}
        <button class="tk-btn" data-tp-act="unplan">Unplan</button>` : ""}
      <button class="tk-btn" data-tp-act="open">Open task</button>
    </div>
    <div data-tp-more></div>
    <button class="tk-text-btn" data-tp-close>Close</button>`);
  const more = s.querySelector("[data-tp-more]");
  s.addEventListener("click", async e => {
    const act = e.target.closest("[data-tp-act]")?.dataset.tpAct;
    if (!act) return;
    if (act === "log" || act === "partly" || act === "done") {
      more.innerHTML = tpLogForm(b, act === "partly", act === "done");
      tpBindLogForm(more.querySelector("form"), b);
      return;
    }
    if (act === "move") {
      more.innerHTML = `<form class="tp-form" data-tp-move>
        <label>Day<select name="day">${d.days.filter(x => x.date >= tpDate(d.now)).map(x => `<option value="${x.date}" ${x.date === tpDate(b.start) ? "selected" : ""}>${tpDayText(x.date)}</option>`).join("")}</select></label>
        <label>Start<select name="start">${slots.map(m => `<option value="${m}" ${m === tpTime(b.start) ? "selected" : ""}>${tpClock(m)}</option>`).join("")}</select></label>
        <button class="primary-btn" type="submit">Move it</button></form>`;
      more.querySelector("form").addEventListener("submit", async ev => {
        ev.preventDefault();
        const f = ev.target, st = Number(f.start.value);
        await tpChange(b, tpAt(f.day.value, st), tpAt(f.day.value, st + len));
      });
      return;
    }
    tpCloseSheet();
    if (act === "open") tkOpen(b.taskId);
    else if (act === "didnt") await tpResolve(b, { outcome: "didnt" });
    else if (act === "plus") await tpChange(b, b.start, tpAt(tpDate(b.start), tpTime(b.end) + TP_SLOT));
    else if (act === "minus") await tpChange(b, b.start, tpAt(tpDate(b.start), tpTime(b.end) - TP_SLOT));
    else if (act === "unplan") await tpUnplan(b);
  });
}

function tpBindLogForm(f, b) {
  const leftBefore = f.dataset.left === "" ? null : Number(f.dataset.left);
  const today = tpDate(tp.data.now), day = tpDate(b.start);
  let edited = false;
  const sync = () => {
    f.querySelector("[data-tp-logday]").hidden = !(day !== today && (f.finished.checked || day > today));
    f.remainingHours.disabled = f.finished.checked;
    if (f.finished.checked) { f.remainingHours.value = 0; return; }
    if (!edited) f.remainingHours.value = leftBefore == null ? "" : Math.max(0, leftBefore - Number(f.hours.value || 0));
    const usedUp = leftBefore != null && f.remainingHours.value !== "" && Number(f.remainingHours.value) === 0;
    f.querySelector("[data-tp-leftq]").textContent = usedUp ? "Estimate used up – how much more?" : "How much is left?";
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
      const res = await tkReq(`/api/planner/blocks/${b.id}/log`, { method: "POST", body: JSON.stringify({
        hours: Number(f.hours.value), finished: f.finished.checked,
        remainingHours: !f.finished.checked && f.remainingHours.value !== "" ? Number(f.remainingHours.value) : null }) });
      tpCloseSheet();
      tkToast(res.message, "success");
      await Promise.all([tpReload(), tkLoad()]);
    } catch (err) { tkFail(err); btn.disabled = false; }
  });
}

// Missed blocks, one card each: Did it / Partly / Didn't
function tpCatchUpSheet() {
  const missed = tp.data.catchUp || [];
  const s = tpSheet(`
    <h3>Catch up</h3>
    <p class="tk-hint">These ended without any time logged.</p>
    <div class="tp-cu">${missed.map(b => `
      <div class="tp-cu-row" data-tp-cu="${b.id}">
        <strong>${tkEsc(b.title)}</strong>
        <span class="tk-hint">${tpDayText(tpDate(b.start))} ${b.start.slice(11)}–${b.end.slice(11)} · ${tkHours(b.hours)}</span>
        <div class="tp-btns">
          <button class="primary-btn" data-cu="did">Did it</button>
          <button class="tk-btn" data-cu="partly">Partly</button>
          <button class="tk-btn" data-cu="didnt">Didn't</button>
        </div>
        <div data-cu-more></div>
      </div>`).join("")}</div>
    <button class="tk-text-btn" data-tp-close>Done for now</button>`);
  s.addEventListener("click", async e => {
    const btn = e.target.closest("[data-cu]");
    if (!btn) return;
    const row = btn.closest("[data-tp-cu]");
    const b = missed.find(x => x.id === Number(row.dataset.tpCu));
    if (btn.dataset.cu === "partly") {
      const left = b.remainingHours ?? (b.estHours != null ? Math.max(0, b.estHours - (b.taskLoggedHours || 0)) : null);
      const half = Math.max(0.25, Math.round(b.hours * 2) / 4);
      row.querySelector("[data-cu-more]").innerHTML = `<form class="tp-form">
        <label>Hours done<input type="number" name="hours" min="0.25" step="0.25" inputmode="decimal" value="${half}" /></label>
        <label>How much is left?<input type="number" name="remainingHours" min="0" step="0.25" inputmode="decimal" value="${left != null ? Math.max(0, left - half) : ""}" /></label>
        <button class="primary-btn" type="submit">Log it</button></form>`;
      row.querySelector("form").addEventListener("submit", async ev => {
        ev.preventDefault();
        const f = ev.target;
        if (await tpResolve(b, { outcome: "partly", hours: Number(f.hours.value), remainingHours: f.remainingHours.value === "" ? null : Number(f.remainingHours.value) }, true))
          row.innerHTML = `<p class="tp-cu-done">✓ ${tkEsc(b.title)}: logged.</p>`;
      });
      return;
    }
    if (await tpResolve(b, { outcome: btn.dataset.cu, hours: btn.dataset.cu === "did" ? b.hours : null }, true))
      row.innerHTML = `<p class="tp-cu-done">✓ ${tkEsc(b.title)}: ${btn.dataset.cu === "did" ? "logged" : "back on your list to plan"}.</p>`;
    if (!s.querySelector("[data-cu]")) setTimeout(tpCloseSheet, 800);
  });
}

// Tap an empty slot with nothing picked: add a task straight into it
function tpQuickAddSheet(date, min) {
  const s = tpSheet(`
    <h3>New task at ${tpDayText(date)} ${tpClock(min)}</h3>
    <form class="tp-form" data-tp-quick>
      <input name="text" maxlength="300" placeholder="e.g. Check coater tension #coating ~1h" enterkeyhint="done" required />
      <p class="tk-hint">It's planned in this slot for its estimate (1h without one).</p>
      <button class="primary-btn" type="submit">Add and plan</button>
    </form>
    <button class="tk-text-btn" data-tp-close>Cancel</button>`);
  const f = s.querySelector("form");
  setTimeout(() => f.text.focus(), 50);
  f.addEventListener("submit", async e => {
    e.preventDefault();
    const btn = f.querySelector("button");
    btn.disabled = true;
    try {
      const res = await tkReq("/api/tasks/quick", { method: "POST", body: JSON.stringify({ text: f.text.value }) });
      tpCloseSheet();
      await tpPlan(res.task.id, tpAt(date, min));
      tkLoad();
    } catch (err) { tkFail(err); btn.disabled = false; }
  });
}

// ── Changes, with Undo ───────────────────────────────────────────────────────

async function tpPlan(taskId, start) {
  try {
    const res = await tkReq("/api/planner/blocks", { method: "POST", body: JSON.stringify({ taskId, start }) });
    tp.selected = null;
    await tpReload();
    tkToast(res.message, "success", [{ label: "Undo", run: async () => { await tkReq(`/api/planner/blocks/${res.id}`, { method: "DELETE" }); await tpReload(); } }]);
  } catch (e) { tkFail(e); }
}

async function tpChange(b, start, end) {
  try {
    const res = await tkReq(`/api/planner/blocks/${b.id}`, { method: "PATCH", body: JSON.stringify({ start, end }) });
    tpCloseSheet();
    if (tpDate(start) !== tp.day) tp.day = tpDate(start);
    await tpReload();
    tkToast(res.message, "success", [{ label: "Undo", run: async () => {
      await tkReq(`/api/planner/blocks/${b.id}`, { method: "PATCH", body: JSON.stringify({ start: b.start, end: b.end }) });
      await tpReload();
    } }]);
  } catch (e) { tkFail(e); tpRender(); }
}

async function tpUnplan(b) {
  try {
    const res = await tkReq(`/api/planner/blocks/${b.id}`, { method: "DELETE" });
    await tpReload();
    tkToast(res.message, "success", [{ label: "Undo", run: async () => {
      await tkReq("/api/planner/blocks", { method: "POST", body: JSON.stringify({ taskId: b.taskId, start: b.start, end: b.end }) });
      await tpReload();
    } }]);
  } catch (e) { tkFail(e); }
}

async function tpResolve(b, body, keepSheet = false) {
  try {
    const res = await tkReq(`/api/planner/blocks/${b.id}/resolve`, { method: "POST", body: JSON.stringify(body) });
    if (!keepSheet) { tpCloseSheet(); tkToast(res.message, "success"); }
    await Promise.all([tpReload(), tkLoad()]);
    return true;
  } catch (e) { tkFail(e); return false; }
}

async function tpPropose() {
  try {
    tp.proposal = await tkReq("/api/planner/plan", { method: "POST", body: JSON.stringify({ start: tp.data.start }) });
    if (!tp.proposal.blocks.length) {
      tkToast(tp.proposal.unplaced.length ? "Nothing fits in the time left this week." : "Everything with hours left is already planned.");
      tp.proposal = null;
    }
    tpRender();
  } catch (e) { tkFail(e); }
}

async function tpAccept() {
  const p = tp.proposal;
  try {
    const res = await tkReq("/api/planner/plan/accept", { method: "POST",
      body: JSON.stringify({ blocks: p.blocks.map(b => ({ taskId: b.taskId, start: b.start, end: b.end })), removeIds: p.removeIds }) });
    tp.proposal = null;
    await tpReload();
    tkToast(res.message, "success", [{ label: "Undo", run: async () => {
      for (const id of res.ids) await tkReq(`/api/planner/blocks/${id}`, { method: "DELETE" });
      await tpReload();
    } }]);
  } catch (e) { tp.proposal = null; tkFail(e); await tpReload(); }
}

// ── Touch ────────────────────────────────────────────────────────────────────

function tpSlotAt(col, clientY) {
  const open = tpMin(tp.data.dayStart), close = tpMin(tp.data.dayEnd);
  const slot = Math.floor((clientY - col.getBoundingClientRect().top) / TP_ROW);
  return Math.max(open, Math.min(close - TP_SLOT, open + slot * TP_SLOT));
}

document.getElementById("tkApp").addEventListener("click", async e => {
  if (tk.tab !== "today" && tk.tab !== "week") return;
  if (tp.dragged) { tp.dragged = false; return; }   // the click that ends a drag
  const el = e.target.closest("[data-tp-day], [data-tp-week], [data-tp-catchup], [data-tp-plan], [data-tp-accept], [data-tp-discard], [data-tp-unpick], [data-tp-retry], [data-tp-block], [data-tp-busy]");
  if (el?.dataset.tpDay) { tp.day = el.dataset.tpDay; tpRender(); return; }
  if (el?.dataset.tpWeek) { tp.day = tpAdd(tp.data.start, Number(el.dataset.tpWeek) * 7); tp.proposal = null; await tpReload(); return; }
  if (el?.hasAttribute("data-tp-catchup")) { tpCatchUpSheet(); return; }
  if (el?.hasAttribute("data-tp-plan")) { await tpPropose(); return; }
  if (el?.hasAttribute("data-tp-accept")) { await tpAccept(); return; }
  if (el?.hasAttribute("data-tp-discard")) { tp.proposal = null; tpRender(); return; }
  if (el?.hasAttribute("data-tp-unpick")) { tp.selected = null; tpRender(); return; }
  if (el?.hasAttribute("data-tp-retry")) { await tpReload(); return; }
  if (el?.dataset.tpBlock) { tpBlockSheet(tp.data.blocks.find(b => b.id === Number(el.dataset.tpBlock))); return; }
  if (el?.dataset.tpBusy) {
    const b = tp.data.busy.find(x => x.id === Number(el.dataset.tpBusy));
    // Before it's logged: say which task it's time on (projects and departments are picked on the Week page)
    const tasks = tp.data.meetingTasks || [];
    const canPick = b.loggedHours == null && (!b.allocatedTo || b.taskId || b.workType);
    const workTypes = ["Admin", "Training", "Reporting", "Other"];
    const s = tpSheet(`<h3>${tkEsc(b.label)}</h3><p class="tk-hint">${b.start.slice(11)}–${b.end.slice(11)} · ${b.source === "Manual" ? "blocked out" : b.source === "HS" ? "contractors you host, from the HS App" : "from Outlook"}
        ${b.loggedHours != null ? `<br>✓ ${tkHours(b.loggedHours)} logged to ${tkEsc(b.loggedTo || "")}` : b.allocatedTo ? `<br>Allocated to ${tkEsc(b.allocatedTo)}` : ""}</p>
      ${canPick ? `<form class="tp-form" data-tp-alloc>
        <label>Time goes to<select name="for"><option value="">Not set</option>
          ${tasks.length ? `<optgroup label="Your tasks">${tasks.map(t => `<option value="t:${t.taskId}" ${t.taskId === b.taskId ? "selected" : ""}>${tkEsc(t.title)}</option>`).join("")}</optgroup>` : ""}
          <optgroup label="Other work">${workTypes.map(w => `<option value="w:${w}" ${w === b.workType ? "selected" : ""}>${w}</option>`).join("")}</optgroup></select></label>
        <p class="tk-hint">A meeting on a task counts as time planned for it, so less of the task gets planned.</p>
        <button class="primary-btn" type="submit">Allocate</button></form>` : ""}
      <div class="tp-actions"><button class="tk-btn" data-tp-rmbusy>Remove from the planner</button></div><button class="tk-text-btn" data-tp-close>Close</button>`);
    s.querySelector("[data-tp-alloc]")?.addEventListener("submit", async ev => {
      ev.preventDefault();
      const [kind, id] = ev.target.for.value.split(":");
      tpCloseSheet();
      try {
        const res = await tkReq(`/api/planner/busy/${b.id}/allocate`, { method: "POST",
          body: JSON.stringify({ taskId: kind === "t" ? Number(id) : null, workType: kind === "w" ? id : null }) });
        await tpReload();
        tkToast(res.message, "success");
      } catch (err) { tkFail(err); }
    });
    s.querySelector("[data-tp-rmbusy]").addEventListener("click", async () => {
      tpCloseSheet();
      try {
        const res = await tkReq(`/api/planner/busy/${b.id}`, { method: "DELETE" });
        await tpReload();
        tkToast(res.message, "success", [{ label: "Undo", run: async () => { await tkReq("/api/planner/busy", { method: "POST", body: JSON.stringify(res.removed) }); await tpReload(); } }]);
      } catch (err) { tkFail(err); }
    });
    return;
  }
  // An empty slot: plan the picked task there, or add a task into it
  const col = e.target.closest("[data-tp-col]");
  if (!col || e.target.closest(".tp-off, .tp-block")) return;
  const date = col.closest("[data-tp-date]").dataset.tpDate;
  const min = tpSlotAt(col, e.clientY);
  if (date < tpDate(tp.data.now) || (date === tpDate(tp.data.now) && min + TP_SLOT <= tpTime(tp.data.now))) { tkToast("That time has gone. Pick a later slot."); return; }
  if (tp.selected) await tpPlan(tp.selected, tpAt(date, min));
  else tpQuickAddSheet(date, min);
});

// Swipe the timeline left or right for the next or previous working day
(function () {
  let sx = 0, sy = 0;
  const app = document.getElementById("tkApp");
  app.addEventListener("touchstart", e => {
    if (!e.target.closest(".tp-timeline") || tp.drag) return;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
  }, { passive: true });
  app.addEventListener("touchend", e => {
    if (!sx || tp.drag || tp.dragged) { sx = 0; return; }
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = 0;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 40 || !tp.data) return;
    const dates = tp.data.days.map(d => d.date);
    const i = dates.indexOf(tp.day) + (dx < 0 ? 1 : -1);
    if (i >= 0 && i < dates.length) { tp.day = dates[i]; tpRender(); }
  });
})();

// Long-press a block (300 ms) then drag to move it; drag its bottom handle to resize. The page
// scrolls on its own near the top and bottom edges while dragging.
(function () {
  const app = document.getElementById("tkApp");
  let press = null;   // { b, el, startY, timer, mode, offset0 }

  const begin = (el, mode, y) => {
    const b = tp.data.blocks.find(x => x.id === Number(el.dataset.tpBlock));
    tp.drag = { b, el, mode, y0: y, scroll0: window.scrollY, start: tpTime(b.start), end: tpTime(b.end), newStart: tpTime(b.start), newEnd: tpTime(b.end) };
    el.classList.add("dragging");
    navigator.vibrate?.(10);
    tpAutoScroll();
  };
  const move = y => {
    const g = tp.drag;
    const open = tpMin(tp.data.dayStart), close = tpMin(tp.data.dayEnd);
    const steps = Math.round((y - g.y0 + window.scrollY - g.scroll0) / TP_ROW);
    if (g.mode === "resize") {
      g.newStart = g.start;
      g.newEnd = Math.max(g.start + TP_SLOT, Math.min(close, g.end + steps * TP_SLOT));
      g.el.style.height = `${(g.newEnd - g.newStart) / TP_SLOT * TP_ROW}px`;
    } else {
      const len = g.end - g.start;
      g.newStart = Math.max(open, Math.min(close - len, g.start + steps * TP_SLOT));
      g.newEnd = g.newStart + len;
      g.el.style.transform = `translateY(${(g.newStart - g.start) / TP_SLOT * TP_ROW}px)`;
    }
    g.el.querySelector("span").textContent = `${tpClock(g.newStart)}–${tpClock(g.newEnd)}`;
    g.lastY = y;
  };
  const end = async () => {
    const g = tp.drag;
    tp.drag = null;
    if (!g) return;
    tp.dragged = true;
    setTimeout(() => { tp.dragged = false; }, 400);
    if (g.newStart === g.start && g.newEnd === g.end) { tpRender(); return; }
    const date = tpDate(g.b.start);
    await tpChange(g.b, tpAt(date, g.newStart), tpAt(date, g.newEnd));
  };

  app.addEventListener("pointerdown", e => {
    if (tk.tab !== "today" && tk.tab !== "week") return;
    const el = e.target.closest("[data-tp-block]");
    if (!el || el.classList.contains("logged")) return;
    const b = tp.data.blocks.find(x => x.id === Number(el.dataset.tpBlock));
    if (!b || b.past) return;
    if (e.target.closest("[data-tp-handle]")) { e.preventDefault(); begin(el, "resize", e.clientY); return; }
    press = { el, x: e.clientX, y: e.clientY, timer: setTimeout(() => { if (press) begin(press.el, "move", press.y); press = null; }, TP_PRESS) };
  });
  app.addEventListener("pointermove", e => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) { clearTimeout(press.timer); press = null; }
    if (tp.drag) move(e.clientY);
  });
  // While dragging, stop the page scrolling under the finger
  app.addEventListener("touchmove", e => { if (tp.drag) e.preventDefault(); }, { passive: false });
  const stop = () => { if (press) { clearTimeout(press.timer); press = null; } if (tp.drag) end(); };
  app.addEventListener("pointerup", stop);
  app.addEventListener("pointercancel", stop);
  app.addEventListener("contextmenu", e => { if (e.target.closest("[data-tp-block]")) e.preventDefault(); });
})();

function tpAutoScroll() {
  const step = () => {
    const g = tp.drag;
    if (!g) return;
    const y = g.lastY ?? g.y0;
    const edge = 70;
    const before = window.scrollY;
    if (y < edge) window.scrollBy(0, -8);
    else if (y > window.innerHeight - edge) window.scrollBy(0, 8);
    // The finger stays put while the page scrolls, so the block follows the page
    if (window.scrollY !== before) g.el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 0, clientY: y }));
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
