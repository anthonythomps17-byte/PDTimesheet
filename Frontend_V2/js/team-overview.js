// ============================================================
// TEAM OVERVIEW — who's on what, week by week (vis-timeline swimlane)
// One lane per person; bars are projects on their own Start/TargetEnd dates with
// logged hours drawn as weekly strips. Managers/admins (and a project's own
// manager) can drag bars to move dates: confirm sheet → save → undo.
// ============================================================

const TO_VIS_SRC  = "vendor/vis-timeline-7.7.3/vis-timeline-graph2d.min.js";
const TO_PALETTE  = 8;                       // .to-pj-0 … .to-pj-7 in team-overview.css
const TO_DAY      = 86400000;
const TO_EDITABLE = { updateTime: true, updateGroup: false, add: false, remove: false, overrideItems: false };

const toState = {
  timeline: null, items: null, groups: null,
  shown: null,           // person filter: null = everyone, else Set of person ids
  projects: new Map(),   // id -> { id, code, name, start, end (DB, inclusive), tlEnd (exclusive), team, canEdit, ci }
  people:   new Map(),   // id -> { id, name, weeklyHours, daysPerWeek }
  hours:    new Map(),   // "person|project|yyyy-mm-dd" -> hours that week
  thisWeek: null, canEdit: false, editOn: true,
  pending: null, saving: false, undo: [], undoTimer: null
};

// ── Dates (local, date-only; never new Date("yyyy-mm-dd"), which is UTC) ─────────

function toD(s)          { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); }
function toKey(d)        { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function toAddDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function toMonday(d)     { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
// Nearest local midnight (drag offsets are in ms, so a move across a clock change lands an hour off)
function toRoundDay(d)   { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate() + (x.getHours() >= 12 ? 1 : 0)); }

// DB end dates are inclusive; the timeline's are exclusive. A Friday end maps to the following
// Monday so week-aligned projects sit on the week grid, and a Monday maps back to that Friday.
function toTimelineEnd(dbEnd) { return toAddDays(dbEnd, dbEnd.getDay() === 5 ? 3 : 1); }
function toDbEnd(tlEnd)       { return toAddDays(tlEnd, tlEnd.getDay() === 1 ? -3 : -1); }

function toFmt(d, withYear) {
  return d.toLocaleDateString("en-GB", withYear ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" });
}
function toFmtRange(start, dbEnd) {
  const y = start.getFullYear() !== dbEnd.getFullYear();
  return `${toFmt(start, y)} – ${toFmt(dbEnd, y)}`;
}

// Moves snap to whole weeks: Mon–Thu round back to that Monday, Fri–Sun on to the next
function toSnap(d) {
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  const day = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() + (day >= 4 ? 7 - day : -day));
  return x;
}

function toEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function toNum(h) { return Number(h).toFixed(2).replace(/\.?0+$/, ""); }

// ── Hours ─────────────────────────────────────────────────────────────────────

function toHours(personId, projectId, week) { return toState.hours.get(`${personId}|${projectId}|${toKey(week)}`) || 0; }

// A timesheet week is outside the project only if none of its days fall within the dates
function toWeekOutside(week, start, tlEnd) { return toAddDays(week, 7) <= start || week >= tlEnd; }

// Team members' hours that would fall outside [start, tlEnd)
function toLoggedOutside(p, start, tlEnd) {
  let total = 0;
  toState.hours.forEach((h, k) => {
    const [per, proj, wk] = k.split("|");
    if (Number(proj) === p.id && p.team.includes(Number(per)) && toWeekOutside(toD(wk), start, tlEnd)) total += h;
  });
  return total;
}

// ── Timeline items ────────────────────────────────────────────────────────────

const toOnHold = p => p.status === "On Hold";

const toItemId = (projectId, personId) => `${projectId}|${personId}`;

// Each project gets its own row (vis subgroup) in a lane, shared with its amber overrun blocks so
// they never land on another project's row. Rows are ordered by start date as loaded, so they
// don't reshuffle after a move.
const toRow = p => ({ subgroup: p.id, rowOrder: -p.row });   // vis lays rows out bottom-up

function toProjectTooltip(p, personId) {
  let total = 0;
  toState.hours.forEach((h, k) => {
    const [per, proj] = k.split("|");
    if (Number(per) === personId && Number(proj) === p.id) total += h;
  });
  const rows = [];
  for (let w = toMonday(p.start); w < p.tlEnd && w <= toState.thisWeek; w = toAddDays(w, 7)) {
    const h = toHours(personId, p.id, w);
    rows.push(`<tr><td>w/c ${toFmt(w)}</td><td>${h ? toNum(h) + "h" : "—"}</td></tr>`);
  }
  const who = toState.people.get(personId)?.name || "";
  return `<div class="to-tt"><b>${toEsc(p.name)}</b>
    <div class="to-tt-m">${toEsc(p.code)} · ${toFmtRange(p.start, p.end)}</div>
    ${toOnHold(p) ? `<div class="to-tt-hold">On hold</div>` : ""}
    <div class="to-tt-who">${toEsc(who)}: ${toNum(total)}h logged</div>
    ${rows.length ? `<table>${rows.slice(-6).join("")}</table>` : `<div class="to-tt-m">Not started yet</div>`}</div>`;
}

function toProjectItems(p) {
  const editable = p.canEdit && toState.editOn;
  return p.team.filter(per => toState.people.has(per)).map(per => ({
    id: toItemId(p.id, per), group: per, type: "range",
    start: p.start, end: p.tlEnd, ...toRow(p),
    kind: "proj", projectId: p.id, personId: per,
    className: `proj to-pj-${p.ci}${toOnHold(p) ? " on-hold" : ""}`,
    editable: editable ? { updateTime: true, updateGroup: false, remove: false } : false,
    title: toProjectTooltip(p, per)
  }));
}

function toOverrunItems() {
  const out = [];
  toState.hours.forEach((h, k) => {
    const [per, proj, wk] = k.split("|").map((v, i) => (i < 2 ? Number(v) : v));
    const p = toState.projects.get(proj);
    const week = toD(wk);
    if (!p || !p.team.includes(per) || !toState.people.has(per) || !toWeekOutside(week, p.start, p.tlEnd)) return;
    const before = toAddDays(week, 7) <= p.start;
    out.push({
      id: `ov|${k}`, group: per, type: "range", start: week, end: toAddDays(week, 7), ...toRow(p),
      kind: "over", editable: false, selectable: false, className: "overrun", content: "",
      title: `<div class="to-tt"><b>${toNum(h)}h on ${toEsc(p.name)}, w/c ${toFmt(week)}</b>
        <div class="to-tt-m">${toEsc(p.code)} · ${toFmtRange(p.start, p.end)}</div>
        <div class="to-tt-who">Logged ${before ? "before the start" : "after the end"} date</div></div>`
    });
  });
  return out;
}

function toRebuildOverruns() {
  const items = toState.items;
  items.remove(items.getIds({ filter: i => i.kind === "over" }));
  items.add(toOverrunItems());
}

// Bar body: name + code, and an empty strip track that toDrawStrips fills in
function toTemplate(item) {
  if (item.kind !== "proj") return item.content ? toEsc(item.content) : "";
  const p = toState.projects.get(item.projectId);
  if (!p) return "";
  return `<div class="to-bar"><span class="to-nm">${toEsc(p.name)}</span><span class="to-code">${toEsc(p.code)}</span>${toOnHold(p) ? `<span class="to-hold">On hold</span>` : ""}</div><div class="to-strips"></div>`;
}

// One strip per week with logged hours (darker = more), placed in pixels against the visible
// time axis after every redraw. vis clips long bars to roughly the visible window, so positions
// worked out as a % of the project's full duration would drift on long projects.
function toDrawStrips() {
  const tl = toState.timeline;
  const center = tl && toEl("toTimeline")?.querySelector(".vis-panel.vis-center");
  if (!center) return;
  const cr = center.getBoundingClientRect();
  const win = tl.getWindow();
  const msPerPx = (win.end - win.start) / cr.width;
  if (!(msPerPx > 0)) return;
  const tracks = [...center.querySelectorAll(".vis-item.proj[data-id]")].map(el => ({
    host: el.querySelector(".to-strips"), item: toState.items.get(el.dataset.id)
  })).filter(t => t.host && t.item).map(t => ({ ...t, r: t.host.getBoundingClientRect() }));

  tracks.forEach(({ host, item, r }) => {
    const t0 = new Date(win.start.valueOf() + (r.left - cr.left) * msPerPx);
    const t1 = new Date(t0.valueOf() + r.width * msPerPx);
    let html = "";
    for (let w = toMonday(t0); w < t1 && w <= toState.thisWeek; w = toAddDays(w, 7)) {
      const h = toHours(item.personId, item.projectId, w);
      if (!h) continue;
      const a = Math.max(0, (w - t0) / msPerPx), b = Math.min(r.width, (toAddDays(w, 7) - t0) / msPerPx);
      if (b - a < 1) continue;
      html += `<i style="left:${(a + 1).toFixed(1)}px;width:${Math.max(1, b - a - 2).toFixed(1)}px;opacity:${Math.min(1, 0.18 + h / 30).toFixed(2)}"></i>`;
    }
    if (host.dataset.sig !== html) { host.innerHTML = html; host.dataset.sig = html; }
  });
}

// ── Move → confirm → save → undo ──────────────────────────────────────────────

function toEl(id) { return document.getElementById(id); }

// vis calls this once per moved item; a linked drag moves every lane of the project at once,
// so calls arriving in the same tick for the same project join one pending change.
function toOnMove(item, cb) {
  const p = toState.projects.get(item.projectId);
  const pend = toState.pending;
  if (pend) {
    if (pend.collecting && p && pend.p.id === p.id) pend.cbs.push([item, cb]);
    else cb(null);
    return;
  }
  if (!p || toState.saving || !p.canEdit || !toState.editOn) { cb(null); return; }

  const tlStart = toRoundDay(item.start), tlEnd = toRoundDay(item.end);
  if (tlEnd <= tlStart) { cb(null); return; }
  // Untouched end: keep it exactly. Whole-bar move: shift the end by the same days as the start,
  // so the duration is unchanged. Resized end: it snapped to a Monday, so it ends the Friday before.
  const days  = (a, b) => Math.round((a - b) / TO_DAY);
  const shift = days(tlStart, p.start);
  const start = tlStart;
  const end   = tlEnd.getTime() === p.tlEnd.getTime() ? p.end
              : days(tlEnd, p.tlEnd) === shift ? toAddDays(p.end, shift)
              : toDbEnd(tlEnd);
  if (end < start || (start.getTime() === p.start.getTime() && end.getTime() === p.end.getTime())) { cb(null); return; }

  toState.pending = { p, start, end, tlEnd: toTimelineEnd(end), cbs: [[item, cb]], collecting: true };
  setTimeout(() => { if (toState.pending) toState.pending.collecting = false; }, 0);
  toShowSheet();
}

function toShowSheet() {
  const { p, start, end, tlEnd } = toState.pending;
  const names = p.team.map(id => toState.people.get(id)?.name.split(" ")[0]).filter(Boolean);
  toEl("toSqName").textContent  = `${p.name} (${p.code})`;
  toEl("toSqDates").textContent = toFmtRange(start, end);
  toEl("toSqLanes").textContent = `Was ${toFmtRange(p.start, p.end)} · updates ${names.length} lane${names.length === 1 ? "" : "s"}: ${names.join(", ")}`;
  const out = toLoggedOutside(p, start, tlEnd);
  toEl("toSqWarn").hidden = !out;
  toEl("toSqWarn").textContent = out ? `${toNum(out)}h already logged falls outside these dates. It will show in amber until the dates cover it.` : "";
  toEl("toBtnSave").disabled = toEl("toBtnCancel").disabled = false;
  toEl("toBtnSave").textContent = "Save dates";
  toHideUndo();
  toEl("toSheet").hidden = false;
  toEl("toBtnSave").focus();
}

function toCancelPending() {
  const pend = toState.pending;
  if (!pend || toState.saving) return;
  toState.pending = null;
  pend.cbs.forEach(([, cb]) => cb(null));
  const sheet = toEl("toSheet");
  if (sheet) sheet.hidden = true;
}

function toPostDates(projectId, start, end) {
  return apiRequest("/api/projects/update-dates", {
    method: "POST",
    body: JSON.stringify({ projectId, startDate: toKey(start), targetEndDate: toKey(end) })
  });
}

function toApplyDates(p, start, end) {
  p.start = start; p.end = end; p.tlEnd = toTimelineEnd(end);
  toState.items.update(toProjectItems(p));
  toRebuildOverruns();
}

async function toSave() {
  const pend = toState.pending;
  if (!pend || toState.saving) return;
  toState.saving = true;
  toEl("toBtnSave").disabled = toEl("toBtnCancel").disabled = true;
  toEl("toBtnSave").textContent = "Saving…";
  const { p, start, end } = pend;
  const old = { projectId: p.id, start: p.start, end: p.end };
  try {
    await toPostDates(p.id, start, end);
    pend.cbs.forEach(([it, cb]) => { it.start = start; it.end = toTimelineEnd(end); cb(it); });
    toApplyDates(p, start, end);
    toState.undo.push(old);
    toShowUndo(`Saved ${p.code} · ${toFmtRange(start, end)}`, true);
  } catch (err) {
    pend.cbs.forEach(([, cb]) => cb(null));
    showToast(`Couldn't save ${p.code} dates: ${err.message}`, "error");
  } finally {
    toState.pending = null;
    toState.saving = false;
    toEl("toSheet").hidden = true;
  }
}

async function toUndoLast() {
  const u = toState.undo.pop();
  const p = u && toState.projects.get(u.projectId);
  if (!p) return;
  toEl("toBtnUndo").disabled = true;
  try {
    await toPostDates(p.id, u.start, u.end);
    toApplyDates(p, u.start, u.end);
    toShowUndo(`Restored ${p.code} · ${toFmtRange(u.start, u.end)}`, false);
  } catch (err) {
    toState.undo.push(u);
    showToast(`Couldn't restore ${p.code} dates: ${err.message}`, "error");
  } finally {
    toEl("toBtnUndo").disabled = false;
  }
}

function toShowUndo(message, withUndo) {
  toEl("toUndoMsg").textContent = message;
  toEl("toBtnUndo").hidden = !withUndo || !toState.undo.length;
  toEl("toUndoBar").hidden = false;
  clearTimeout(toState.undoTimer);
  toState.undoTimer = setTimeout(toHideUndo, 6000);
}
function toHideUndo() {
  clearTimeout(toState.undoTimer);
  const bar = toEl("toUndoBar");
  if (bar) bar.hidden = true;
}

// ── Page ──────────────────────────────────────────────────────────────────────

async function toEnsureVis() {
  if (window.vis?.Timeline) return true;
  try {
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = TO_VIS_SRC; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    // Weeks start on Monday (moment's "en" locale starts them on Sunday)
    window.vis?.moment?.updateLocale?.("en", { week: { dow: 1, doy: 4 } });
    return !!window.vis?.Timeline;
  } catch { return false; }
}

// The app keeps showing you as signed in after the 8-hour token expires; the API then treats
// requests as anonymous, so this page goes read-only without saying why.
function toTokenExpired() {
  try {
    const part = String(window.apiState?.token || "").split(".")[1];
    if (!part) return false;
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" && payload.exp * 1000 <= Date.now();
  } catch { return false; }
}

function toHint() {
  const el = toEl("toHint");
  if (!el) return;
  el.classList.toggle("to-hint-warn", !toState.canEdit && toState.expired);
  el.innerHTML = toState.canEdit && toState.editOn
    ? "<b>Editing:</b> click a bar to highlight that project in every lane, drag it to move the dates, or drag either end to change the start or finish. Moves snap to whole weeks. Hover a bar for hours logged."
    : !toState.canEdit && toState.expired
    ? "<b>Your sign-in has expired, so dates are read-only.</b> Sign out and sign back in to move project dates."
    : "<b>Read-only view:</b> click a bar to highlight that project in every lane; hover it for hours logged. Drag to scroll, Ctrl + scroll to zoom.";
}

function toSetEditing(on) {
  toState.editOn = on;
  toCancelPending();
  toState.timeline.setOptions({ editable: toState.canEdit && on ? TO_EDITABLE : false });
  toState.items.update([...toState.projects.values()].flatMap(toProjectItems));
  toHint();
}

// 6 weeks back to 12 ahead; fewer on narrow screens so the week labels stay readable
function toDefaultWindow() {
  const narrow = (toEl("toBoard")?.clientWidth || 1200) < 900;
  return [toAddDays(toState.thisWeek, narrow ? -14 : -42), toAddDays(toState.thisWeek, narrow ? 56 : 84)];
}

function toShiftWindow(weeks) {
  const tl = toState.timeline;
  if (!tl) return;
  if (!weeks) { tl.setWindow(...toDefaultWindow()); return; }
  const w = tl.getWindow();
  tl.setWindow(toAddDays(w.start, weeks * 7), toAddDays(w.end, weeks * 7));
}

// ── Person filter ─────────────────────────────────────────────────────────────
// null = everyone; otherwise the set of person ids whose lanes are shown. Remembered per browser.

const TO_PEOPLE_KEY = "pd_teamOverviewPeople";

function toLoadShown() {
  try {
    const ids = JSON.parse(localStorage.getItem(TO_PEOPLE_KEY) || "null");
    const known = Array.isArray(ids) ? ids.filter(id => toState.people.has(id)) : [];
    return known.length ? new Set(known) : null;
  } catch { return null; }
}

function toSaveShown() {
  try {
    if (toState.shown) localStorage.setItem(TO_PEOPLE_KEY, JSON.stringify([...toState.shown]));
    else localStorage.removeItem(TO_PEOPLE_KEY);
  } catch { /* private window / storage blocked: filter just isn't remembered */ }
}

function toRenderPeopleChips() {
  const host = toEl("toPeople");
  if (!host) return;
  const chip = (id, label, on) =>
    `<button type="button" class="to-chip${on ? " on" : ""}" data-person="${id}" aria-pressed="${on}">${toEsc(label)}</button>`;
  host.innerHTML = chip("all", "Everyone", !toState.shown) +
    [...toState.people.values()].map(p => chip(p.id, p.name, !!toState.shown?.has(p.id))).join("");
}

// Everyone → one person; then each click adds/removes a person; clearing the last one, or
// picking every one, goes back to Everyone.
function toTogglePerson(key) {
  if (key === "all") toState.shown = null;
  else {
    const id = Number(key);
    const shown = new Set(toState.shown || []);
    if (!toState.shown) shown.add(id);
    else if (shown.has(id)) shown.delete(id);
    else shown.add(id);
    toState.shown = shown.size && shown.size < toState.people.size ? shown : null;
  }
  toSaveShown();
  toApplyPeopleFilter();
}

function toApplyPeopleFilter() {
  toRenderPeopleChips();
  if (!toState.groups) return;
  toState.groups.update([...toState.people.keys()].map(id => ({ id, visible: !toState.shown || toState.shown.has(id) })));
}

function toRenderShell(host) {
  host.innerHTML = `
    <div class="to-card">
      <div class="to-head">
        <div>
          <div class="to-title">Team overview</div>
          <div class="to-sub">Who's on what, week by week, with logged time against the plan</div>
        </div>
        <div class="to-controls">
          <div class="to-nav-group">
            <button type="button" class="to-nav" id="toPrev" aria-label="Back 4 weeks">‹</button>
            <button type="button" class="to-nav to-nav-today" id="toToday">Today</button>
            <button type="button" class="to-nav" id="toNext" aria-label="Forward 4 weeks">›</button>
          </div>
          <label class="to-sw"><input type="checkbox" id="toActuals" checked> Show actual time</label>
          <label class="to-sw" id="toEditWrap" hidden><input type="checkbox" id="toEdit" checked> Edit dates</label>
        </div>
      </div>
      <div class="to-legend">
        <span><i class="to-lg-strip"></i>Hours logged that week (darker = more)</span>
        <span><i class="to-lg-over"></i>Time logged outside project dates</span>
        <span><i class="to-lg-hold"></i>Project on hold</span>
        <span><i class="to-lg-hol"></i>Holiday</span>
        <span><i class="to-lg-today"></i>Today</span>
      </div>
      <div class="to-people" id="toPeople" role="group" aria-label="Show people"></div>
      <div class="to-board" id="toBoard"><div id="toTimeline"><div class="to-loading">Loading team overview…</div></div></div>
      <p class="to-hint" id="toHint"></p>
      <p class="to-hint" id="toNote" hidden></p>
    </div>

    <div class="to-sheet" id="toSheet" hidden role="dialog" aria-live="polite" aria-label="Confirm new project dates">
      <div class="to-sheet-in">
        <div class="to-q">
          <div>Move <strong id="toSqName"></strong> to <span class="to-dates" id="toSqDates"></span>?</div>
          <div class="to-lanes" id="toSqLanes"></div>
          <div class="to-warn" id="toSqWarn" hidden></div>
        </div>
        <div class="to-btns">
          <button type="button" class="secondary-btn" id="toBtnCancel">Cancel</button>
          <button type="button" class="primary-btn" id="toBtnSave">Save dates</button>
        </div>
      </div>
    </div>
    <div class="to-undo" id="toUndoBar" hidden role="status"><span id="toUndoMsg"></span><button type="button" id="toBtnUndo">Undo</button></div>`;

  toEl("toActuals").onchange = e => toEl("toBoard").classList.toggle("to-no-actuals", !e.target.checked);
  toEl("toEdit").onchange    = e => toSetEditing(e.target.checked);
  toEl("toBtnSave").onclick  = toSave;
  toEl("toBtnCancel").onclick = toCancelPending;
  toEl("toBtnUndo").onclick  = toUndoLast;
  toEl("toPrev").onclick     = () => toShiftWindow(-4);
  toEl("toNext").onclick     = () => toShiftWindow(4);
  toEl("toToday").onclick    = () => toShiftWindow(0);
  toEl("toPeople").onclick   = e => { const b = e.target.closest("[data-person]"); if (b) toTogglePerson(b.dataset.person); };
}

function toBuild(data) {
  toState.thisWeek = toMonday(toD(data.today));
  toState.canEdit  = !!data.canEdit;
  toState.expired  = toTokenExpired();
  toState.editOn   = toState.canEdit;
  toState.undo     = [];
  toState.people   = new Map(data.people.map(p => [p.id, p]));
  toState.projects = new Map(data.projects.map((p, i) => {   // API returns them in start-date order
    const start = toD(p.start), end = toD(p.end);
    return [p.id, { ...p, start, end, tlEnd: toTimelineEnd(end), ci: p.id % TO_PALETTE, row: i }];
  }));
  toState.hours = new Map();
  data.actuals.forEach(a => {
    const k = `${a.personId}|${a.projectId}|${a.weekStart}`;
    toState.hours.set(k, (toState.hours.get(k) || 0) + Number(a.hours));
  });

  toEl("toEditWrap").hidden = !toState.canEdit;
  toEl("toEdit").checked = toState.editOn;
  toHint();
  const note = toEl("toNote");
  note.hidden = !data.projectsWithoutDates;
  note.textContent = data.projectsWithoutDates
    ? `${data.projectsWithoutDates} open project${data.projectsWithoutDates === 1 ? "" : "s"} without a start or end date ${data.projectsWithoutDates === 1 ? "isn't" : "aren't"} shown. Add dates on the Projects page.`
    : "";

  toState.shown = toLoadShown();
  const groups = new vis.DataSet(data.people.map((p, i) => ({
    id: p.id, order: i, subgroupOrder: "rowOrder",
    visible: !toState.shown || toState.shown.has(p.id),
    content: `<div class="to-who"><b>${toEsc(p.name)}</b><span>${toNum(p.weeklyHours)}h · ${p.daysPerWeek} days</span></div>`
  })));
  toState.groups = groups;
  toRenderPeopleChips();

  const items = new vis.DataSet();
  toState.items = items;
  toState.projects.forEach(p => items.add(toProjectItems(p)));
  data.holidays.forEach((h, i) => {
    if (!toState.people.has(h.personId)) return;
    items.add({
      id: `hol${i}`, group: h.personId, type: "background", kind: "hol", className: "hol",
      start: toD(h.start), end: toTimelineEnd(toD(h.end)), content: h.isHalfDay ? "½ day" : "Holiday"
    });
  });
  items.add(toOverrunItems());

  const container = toEl("toTimeline");
  container.innerHTML = "";
  if (!data.people.length) {
    container.innerHTML = `<div class="to-loading">No Process Development team members found.</div>`;
    return;
  }

  const [winStart, winEnd] = toDefaultWindow();
  const tl = new vis.Timeline(container, items, groups, {
    start: winStart, end: winEnd,
    min: toD(data.from), max: toAddDays(toD(data.to), 1),
    zoomMin: 28 * TO_DAY, zoomMax: 210 * TO_DAY,
    // Each project is its own row (subgroup), so rows stack rather than items
    stack: false, stackSubgroups: true, margin: { item: { horizontal: 0, vertical: 6 }, axis: 6 },
    orientation: { axis: "top" },
    timeAxis: { scale: "week", step: 1 },
    format: { minorLabels: { week: "D MMM" }, majorLabels: { week: "MMMM YYYY" } },
    showCurrentTime: true, snap: toSnap, template: toTemplate,
    groupOrder: "order", groupHeightMode: "auto",
    editable: toState.canEdit && toState.editOn ? TO_EDITABLE : false,
    tooltip: { followMouse: true, overflowMethod: "cap", delay: 150 },
    tooltipOnItemUpdateTime: {
      template: i => `<div class="to-tt">${toFmtRange(toRoundDay(i.start), toDbEnd(toRoundDay(i.end)))}</div>`
    },
    onMove: toOnMove,
    dataAttributes: ["id"],
    horizontalScroll: false, zoomKey: "ctrlKey",
    xss: { disabled: true }   // content is built here; every DB string goes through toEsc
  });
  toState.timeline = tl;
  tl.on("changed", toDrawStrips);

  // Clicking a bar selects that project in every lane, so a drag moves them together
  tl.on("select", ({ items: sel }) => {
    const it = sel.length ? items.get(sel[0]) : null;
    if (!it || it.kind !== "proj") return;
    const p = toState.projects.get(it.projectId);
    // Visible lanes only; hidden lanes still get the new dates on save (toApplyDates)
    tl.setSelection(p.team.filter(per => toState.people.has(per) && (!toState.shown || toState.shown.has(per)))
      .map(per => toItemId(p.id, per)));
  });
}

async function toLoad() {
  const host = document.getElementById("teamOverviewContent");
  if (!host) return;
  toCancelPending();
  toHideUndo();
  if (toState.timeline) { toState.timeline.destroy(); toState.timeline = null; }
  toRenderShell(host);

  if (!(await toEnsureVis())) {
    toEl("toTimeline").innerHTML = `<div class="to-loading">Couldn't load the timeline library (${toEsc(TO_VIS_SRC)}).</div>`;
    return;
  }
  try {
    toBuild(await apiRequest("/api/team-overview"));
  } catch (err) {
    toEl("toTimeline").innerHTML = `<div class="to-loading">Couldn't load the team overview: ${toEsc(err.message)}</div>`;
  }
}

const teamOverviewModule = { async load() { await toLoad(); } };
