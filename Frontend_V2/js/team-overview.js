// ============================================================
// TEAM OVERVIEW — who's on what, week by week (vis-timeline swimlane)
// One lane per person. A project without phases is one bar per team member on the project's
// dates; a project with phases is one bar per phase × member on the phase's dates. Logged
// hours are drawn as weekly strips. Managers/admins (and a project's own manager) can drag
// bars to move dates: confirm sheet → save → undo.
// ============================================================

const TO_VIS_SRC  = "vendor/vis-timeline-7.7.3/vis-timeline-graph2d.min.js";
const TO_PALETTE  = 8;                       // .to-pj-0 … .to-pj-7 in team-overview.css
const TO_DAY      = 86400000;
const TO_EDITABLE = { updateTime: true, updateGroup: false, add: false, remove: false, overrideItems: false };
const TO_ITEM_EDIT = { updateTime: true, updateGroup: false, remove: false };

const toState = {
  timeline: null, items: null, groups: null,
  shown: null,           // person filter: null = everyone, else Set of person ids
  showPhases: true,      // false = whole-project bars even for projects with phases
  hide: { complete: false, onHold: false },   // status switches; remembered per browser
  // id -> { id, code, name, start, end (DB, inclusive), tlEnd (exclusive), team, canEdit, ci, row,
  //         phases: [{ id, name, start, end, tlEnd, sortOrder, members: [personId] }] }
  projects: new Map(),
  people:   new Map(),   // id -> { id, name, weeklyHours, daysPerWeek }
  hours:    new Map(),   // "person|project|yyyy-mm-dd" -> hours that week
  budgets:  new Map(),   // "person|project" -> weekly budget spread (GET /api/team-overview/capacity)
  capacity: new Map(),   // person id -> [capacity rows by week]
  thisWeek: null, canEdit: false, editOn: true, lastPan: 0,
  pending: null, saving: false, undo: [], undoTimer: null
};

// ── Dates (local, date-only; never new Date("yyyy-mm-dd"), which is UTC) ─────────

function toD(s)          { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); }
function toKey(d)        { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function toAddDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function toMonday(d)     { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
// Nearest local midnight (drag offsets are in ms, so a move across a clock change lands an hour off)
function toRoundDay(d)   { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate() + (x.getHours() >= 12 ? 1 : 0)); }
function toDays(a, b)    { return Math.round((a - b) / TO_DAY); }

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

// New dates for a bar after a drag. Untouched end: kept exactly. Whole-bar move: the end shifts by
// the same days as the start, so the length is unchanged. Resized end: it snapped to a Monday, so
// it ends the Friday before. Returns null if nothing changed or the range is invalid.
function toMovedDates(item, start0, end0, tlEnd0) {
  const tlStart = toRoundDay(item.start), tlEnd = toRoundDay(item.end);
  if (tlEnd <= tlStart) return null;
  const shift = toDays(tlStart, start0);
  const end = tlEnd.getTime() === tlEnd0.getTime() ? end0
            : toDays(tlEnd, tlEnd0) === shift ? toAddDays(end0, shift)
            : toDbEnd(tlEnd);
  if (end < tlStart || (tlStart.getTime() === start0.getTime() && end.getTime() === end0.getTime())) return null;
  return { start: tlStart, end };
}

function toEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function toNum(h) { return Number(h).toFixed(2).replace(/\.?0+$/, ""); }
function toFirstNames(ids) { return ids.map(id => toState.people.get(id)?.name.split(" ")[0]).filter(Boolean); }

// ── Phases ────────────────────────────────────────────────────────────────────

const toPhased  = p => toState.showPhases && p.phases.length > 0;
const toOnHold  = p => p.status === "On Hold";
const toComplete = p => p.status === "Complete";
const toHiddenStatus = p => (toState.hide.complete && toComplete(p)) || (toState.hide.onHold && toOnHold(p));

// Badge after a bar's label, and the matching tooltip line
const toStatusBadge = p => toOnHold(p) ? `<span class="to-hold">On hold</span>` : toComplete(p) ? `<span class="to-hold to-done">✓ Complete</span>` : "";
const toStatusLine  = p => toOnHold(p) ? `<div class="to-tt-hold">On hold</div>` : toComplete(p) ? `<div class="to-tt-hold">Complete</div>` : "";

function toParsePhase(ph) {
  const start = toD(ph.start), end = toD(ph.end);
  return { id: ph.id, name: ph.name, start, end, tlEnd: toTimelineEnd(end), sortOrder: ph.sortOrder ?? 0,
    members: (ph.members || []).map(m => Number(typeof m === "object" ? m.id : m)),
    // id -> { start, end, tlEnd }: people with their own dates inside the phase (the overview sends
    // them as memberDates; the phase endpoints as start/end on each member)
    own: new Map([...(ph.memberDates || []), ...(ph.members || []).filter(m => typeof m === "object" && m.start && m.end)]
      .map(m => { const s = toD(m.start), e = toD(m.end); return [Number(m.id), { start: s, end: e, tlEnd: toTimelineEnd(e) }]; })) };
}

// A person's dates on a phase: their own, if set, else the phase's
function toWin(ph, per) { return ph.own?.get(Number(per)) || ph; }

// Everyone on the project: its team (allocations) plus anyone on one of its phases
function toOnProject(p) { return new Set([...p.team, ...p.phases.flatMap(ph => ph.members)]); }

const toWeekTouches = (w, start, tlEnd) => start < toAddDays(w, 7) && tlEnd > w;

// The phase whose bar carries this week's strip: the person's first phase (by SortOrder) covering
// the week, so hours aren't drawn twice when their phases overlap.
function toStripPhase(p, per, w) {
  return p.phases.find(ph => ph.members.includes(per) && toWeekTouches(w, toWin(ph, per).start, toWin(ph, per).tlEnd))?.id ?? null;
}

// Hours a project's people logged in weeks none of their phases touch (amber). `phases` lets the
// confirm sheet try out new dates before they're saved.
function toOffPhaseHours(p, phases = p.phases) {
  const on = toOnProject(p);
  let total = 0;
  toState.hours.forEach((h, k) => {
    const [per, proj, wk] = k.split("|");
    if (Number(proj) !== p.id || !on.has(Number(per))) return;
    const w = toD(wk);
    if (!phases.some(ph => ph.members.includes(Number(per)) && toWeekTouches(w, toWin(ph, per).start, toWin(ph, per).tlEnd))) total += h;
  });
  return total;
}

// ── Hours ─────────────────────────────────────────────────────────────────────

function toHours(personId, projectId, week) { return toState.hours.get(`${personId}|${projectId}|${toKey(week)}`) || 0; }

function toTotalHours(personId, projectId) {
  let total = 0;
  toState.hours.forEach((h, k) => {
    const [per, proj] = k.split("|");
    if (Number(per) === personId && Number(proj) === projectId) total += h;
  });
  return total;
}

// A timesheet week is outside the project only if none of its days fall within the dates
function toWeekOutside(week, start, tlEnd) { return !toWeekTouches(week, start, tlEnd); }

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

const toItemId  = (projectId, personId) => `${projectId}|${personId}`;
const toPhaseId = (phaseId, personId) => `ph|${phaseId}|${personId}`;

// Rows (vis subgroups) in a lane: one per project, and for a phased project as many as the
// person's overlapping phases need. Amber blocks share the project's (first) row so they never
// land on another project's row. Ordered by project start date as loaded; vis lays rows out
// bottom-up, hence the minus.
const toRow = (p, k) => (k == null ? { subgroup: `p${p.id}`, rowOrder: -(p.row * 100) }
                                   : { subgroup: `p${p.id}.${k}`, rowOrder: -(p.row * 100 + k) });

// Pack a person's phases of one project into as few rows as possible (overlaps stack)
function toPhaseRows(p, per) {
  const rows = new Map(), ends = [];
  p.phases.filter(ph => ph.members.includes(per))
    .sort((a, b) => toWin(a, per).start - toWin(b, per).start || a.sortOrder - b.sortOrder)
    .forEach(ph => {
      const win = toWin(ph, per);
      let k = ends.findIndex(e => e <= win.start);
      if (k < 0) { k = ends.length; ends.push(win.tlEnd); } else ends[k] = win.tlEnd;
      rows.set(ph.id, k);
    });
  return rows;
}

function toWeekRows(per, projectId, from, tlEnd) {
  const rows = [];
  for (let w = toMonday(from); w < tlEnd && w <= toState.thisWeek; w = toAddDays(w, 7)) {
    const h = toHours(per, projectId, w);
    rows.push(`<tr><td>w/c ${toFmt(w)}</td><td>${h ? toNum(h) + "h" : "—"}</td></tr>`);
  }
  return rows.length ? `<table>${rows.slice(-6).join("")}</table>` : `<div class="to-tt-m">Not started yet</div>`;
}

// ── Weekly budget hours ───────────────────────────────────────────────────────
// The person's planned hours on the project spread over the weeks left, less what's booked

// A phase bar uses that phase's own hours if it has some, else the person's hours on the project
const toBudget = (per, projectId, phaseId) =>
  (phaseId != null && toState.budgets.get(`${per}|${projectId}|${phaseId}`)) || toState.budgets.get(`${per}|${projectId}|`) ||
  [...toState.budgets.values()].find(b => b.personId === per && b.projectId === projectId);

function toBudgetLine(per, projectId, phaseId) {
  const b = toBudget(per, projectId, phaseId);
  if (!b) return "";
  let text;
  const est = !!b.estimateAsOf;
  const what = est ? "Estimate" : "Budget", bookedWord = est ? "booked since" : "booked";
  if (b.overrun > 0) text = `<b class="to-tt-over">Over ${est ? "the estimate" : "budget"} by ${toNum(b.overrun)}h</b> (${toNum(b.booked)}h ${bookedWord} of ${toNum(b.budget)}h)`;
  else if (b.pastEnd) text = `${toNum(b.remaining)}h of the ${toNum(b.budget)}h ${what.toLowerCase()} left after the end date`;
  else if (!b.weeksLeft) text = `${what} ${toNum(b.budget)}h · ${toNum(b.booked)}h ${bookedWord}`;
  else {
    const now = b.thisWeek > 0 ? `${toNum(b.thisWeek)}h this week${b.thisWeekLeft < b.thisWeek ? ` (${toNum(b.thisWeekLeft)}h left)` : ""}` : "";
    const later = b.perWeekAfter > 0 ? `${toNum(b.perWeekAfter)}h/week after` : "";
    text = `${what} ${toNum(b.budget)}h · ${toNum(b.booked)}h ${bookedWord} · ${toNum(b.remaining)}h left over ${b.weeksLeft} week${b.weeksLeft === 1 ? "" : "s"}` +
      (now || later ? `<br>${[now, later].filter(Boolean).join(" · ")}` : "");
  }
  const label = est ? `<b>Estimate to complete</b> (set ${toFmt(toD(b.estimateAsOf), true)}): ` : b.phaseName ? `<b>${toEsc(b.phaseName)} hours:</b> ` : "";
  return `<div class="to-tt-bud">${label}${text}</div>`;
}

// Small badge on the bar: this week's hours (or the next week it asks for), or "over budget"
function toBudgetBadge(per, projectId, phaseId) {
  const b = toBudget(per, projectId, phaseId);
  if (!b) return "";
  if (b.overrun > 0) return `<span class="to-bud to-bud-over" title="Over ${b.estimateAsOf ? "the estimate" : "budget"} by ${toNum(b.overrun)}h">+${toNum(b.overrun)}h over</span>`;
  const h = b.thisWeek > 0 ? b.thisWeek : b.perWeekAfter || Object.values(b.weekly || {}).find(v => v > 0) || 0;
  const peak = Math.max(0, ...Object.values(b.weekly || {}).map(Number));
  const max = toState.maxWeekly || 25;
  if (peak > max) return `<span class="to-bud to-bud-hot" title="Needs up to ${toNum(Math.round(peak * 10) / 10)}h a week, more than ${toNum(max)}h: re-plan (end date, more people, or an estimate to complete)">${toNum(Math.round(peak * 10) / 10)}h/wk!</span>`;
  return h > 0 ? `<span class="to-bud" title="${b.estimateAsOf ? "Estimate to complete" : "Budget"} hours a week">${toNum(Math.round(h * 10) / 10)}h/wk</span>` : "";
}

function toProjectTooltip(p, per) {
  const who = toState.people.get(per)?.name || "";
  return `<div class="to-tt"><b>${toEsc(p.name)}</b>
    <div class="to-tt-m">${toEsc(p.code)} · ${toFmtRange(p.start, p.end)}</div>
    ${toStatusLine(p)}
    ${toBudgetLine(per, p.id)}
    ${p.phases.length && !toState.showPhases ? `<div class="to-tt-m">${p.phases.length} phase${p.phases.length === 1 ? "" : "s"} · dates set by phases</div>` : ""}
    <div class="to-tt-who">${toEsc(who)}: ${toNum(toTotalHours(per, p.id))}h logged</div>
    ${toWeekRows(per, p.id, p.start, p.tlEnd)}</div>`;
}

function toPhaseTooltip(p, ph, per) {
  const who = toState.people.get(per)?.name || "";
  const span = Math.max(1, p.tlEnd - p.start);
  const left = Math.max(0, (ph.start - p.start) / span * 100), width = Math.max(2, (ph.tlEnd - ph.start) / span * 100);
  return `<div class="to-tt"><b>${toEsc(ph.name)}</b> · ${toEsc(p.name)}
    <div class="to-tt-m">${toEsc(p.code)} · ${toFmtRange(ph.start, ph.end)}</div>
    <div class="to-tt-span" title="Where this phase sits in the project"><i style="left:${left.toFixed(1)}%;width:${Math.min(width, 100 - left).toFixed(1)}%"></i></div>
    <div class="to-tt-m">Project ${toFmtRange(p.start, p.end)}</div>
    ${ph.own?.has(per) ? `<div class="to-tt-bud"><b>${toEsc(who.split(" ")[0])}'s dates:</b> ${toFmtRange(toWin(ph, per).start, toWin(ph, per).end)} · change them in the project's Phases tab; they move with the phase</div>` : ""}
    ${toStatusLine(p)}
    ${toBudgetLine(per, p.id, ph.id)}
    <div class="to-tt-who">${toEsc(who)}: ${toNum(toTotalHours(per, p.id))}h logged on the project</div>
    ${toWeekRows(per, p.id, toWin(ph, per).start, toWin(ph, per).tlEnd)}</div>`;
}

// All bars and amber blocks for one project
function toProjectItems(p) {
  if (toHiddenStatus(p)) return [];   // switched off with Show completed / Show on hold
  const editable = p.canEdit && toState.editOn;
  const cls = `proj to-pj-${p.ci}${toOnHold(p) ? " on-hold" : ""}${toComplete(p) ? " complete" : ""}`;
  const out = [];
  if (toPhased(p)) {
    toOnProject(p).forEach(per => {
      if (!toState.people.has(per)) return;
      const rows = toPhaseRows(p, per);
      p.phases.forEach(ph => {
        if (!rows.has(ph.id)) return;
        // Someone with their own dates inside the phase is drawn on those; their bar doesn't drag
        // on its own (drag another lane's bar of the phase and theirs moves with it)
        const win = toWin(ph, per), own = win !== ph;
        out.push({
          id: toPhaseId(ph.id, per), group: per, type: "range", start: win.start, end: win.tlEnd, ...toRow(p, rows.get(ph.id)),
          kind: "phase", projectId: p.id, phaseId: ph.id, personId: per, className: `${cls} phase${own ? " own-dates" : ""}`,
          editable: editable && !own ? TO_ITEM_EDIT : false, title: toPhaseTooltip(p, ph, per)
        });
      });
    });
  } else {
    p.team.filter(per => toState.people.has(per)).forEach(per => out.push({
      id: toItemId(p.id, per), group: per, type: "range", start: p.start, end: p.tlEnd, ...toRow(p),
      kind: "proj", projectId: p.id, personId: per, className: cls,
      // While phases set the dates, the whole-project bar can't be dragged
      editable: editable && !p.phases.length ? TO_ITEM_EDIT : false, title: toProjectTooltip(p, per)
    }));
  }
  return out.concat(toSlipItems(p), toOverrunItems(p));
}

// Hatched extension from the target end to the forecast finish (set with an estimate to complete):
// the slip. Not draggable; the target end date stays as the plan.
function toSlipItems(p) {
  if (!p.fcEnd || p.fcEnd <= p.end) return [];
  const weeks = Math.round((toMonday(p.fcEnd) - toMonday(p.end)) / (7 * TO_DAY));
  const phased = toPhased(p);
  const lanes = [...(phased ? toOnProject(p) : new Set(p.team))].filter(per => toState.people.has(per));
  return lanes.map(per => ({
    id: `slip|${p.id}|${per}`, group: per, type: "range", start: p.tlEnd, end: toTimelineEnd(p.fcEnd),
    ...(phased && p.phases.some(ph => ph.members.includes(per)) ? toRow(p, 0) : toRow(p)),
    kind: "slip", projectId: p.id, editable: false, selectable: false, className: `slip to-pj-${p.ci}`,
    content: `Forecast ${toFmt(p.fcEnd)}`,
    title: `<div class="to-tt"><b>${toEsc(p.code)} ${toEsc(p.name)}: forecast finish ${toFmt(p.fcEnd, true)}</b>
      <div class="to-tt-m">Target end ${toFmt(p.end, true)} · ${weeks} week${weeks === 1 ? "" : "s"} late</div>
      <div class="to-tt-who">The estimate to complete is spread up to the forecast finish. Change it on the project card's Estimate to complete tab.</div></div>`
  }));
}

// Amber blocks: hours logged in weeks outside the project's dates, or (with phases) in weeks the
// person isn't on any phase
function toOverrunItems(p) {
  const out = [];
  const phased = toPhased(p);
  const on = phased ? toOnProject(p) : new Set(p.team);
  toState.hours.forEach((h, k) => {
    const [per, proj, wk] = k.split("|").map((v, i) => (i < 2 ? Number(v) : v));
    if (proj !== p.id || !on.has(per) || !toState.people.has(per)) return;
    const week = toD(wk);
    let why;
    if (phased) {
      if (p.phases.some(ph => ph.members.includes(per) && toWeekTouches(week, toWin(ph, per).start, toWin(ph, per).tlEnd))) return;
      why = "not on a phase this week";
    } else {
      if (!toWeekOutside(week, p.start, p.tlEnd)) return;
      why = `logged ${toAddDays(week, 7) <= p.start ? "before the start" : "after the end"} date`;
    }
    const row = phased && p.phases.some(ph => ph.members.includes(per)) ? toRow(p, 0) : toRow(p);
    out.push({
      id: `ov|${k}`, group: per, type: "range", start: week, end: toAddDays(week, 7), ...row,
      kind: "over", projectId: p.id, editable: false, selectable: false, className: "overrun", content: "",
      title: `<div class="to-tt"><b>${toNum(h)}h on ${toEsc(p.name)}, w/c ${toFmt(week)}</b>
        <div class="to-tt-m">${toEsc(p.code)} · ${toFmtRange(p.start, p.end)}</div>
        <div class="to-tt-who">${why[0].toUpperCase() + why.slice(1)}</div></div>`
    });
  });
  return out;
}

// Swap in a project's bars and amber blocks (dates, phases, rows or editability changed)
function toRefreshProject(p) {
  const items = toState.items;
  items.remove(items.getIds({ filter: i => i.projectId === p.id && i.kind !== "hol" }));
  items.add(toProjectItems(p));
}

// Bar body: name(s) + code, and an empty strip track that toDrawStrips fills in
function toTemplate(item) {
  if (item.kind === "plan") return item.content;   // built in toAddCapacity with toEsc
  if (item.kind !== "proj" && item.kind !== "phase") return item.content ? toEsc(item.content) : "";
  const p = toState.projects.get(item.projectId);
  if (!p) return "";
  const hold = toStatusBadge(p) + toBudgetBadge(item.personId, p.id, item.phaseId);
  if (item.kind === "phase") {
    const ph = p.phases.find(x => x.id === item.phaseId);
    return `<div class="to-bar"><span class="to-ph">${toEsc(ph?.name)}</span><span class="to-nm to-of">· ${toEsc(p.name)}</span><span class="to-code">${toEsc(p.code)}</span>${hold}</div><div class="to-strips"></div>`;
  }
  return `<div class="to-bar"><span class="to-nm">${toEsc(p.name)}</span><span class="to-code">${toEsc(p.code)}</span>${hold}</div><div class="to-strips"></div>`;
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
    const p = toState.projects.get(item.projectId);
    const t0 = new Date(win.start.valueOf() + (r.left - cr.left) * msPerPx);
    const t1 = new Date(t0.valueOf() + r.width * msPerPx);
    let html = "";
    for (let w = toMonday(t0); w < t1 && w <= toState.thisWeek; w = toAddDays(w, 7)) {
      const h = toHours(item.personId, item.projectId, w);
      if (!h) continue;
      if (item.kind === "phase" && p && toStripPhase(p, item.personId, w) !== item.phaseId) continue;
      const a = Math.max(0, (w - t0) / msPerPx), b = Math.min(r.width, (toAddDays(w, 7) - t0) / msPerPx);
      if (b - a < 1) continue;
      html += `<i style="left:${(a + 1).toFixed(1)}px;width:${Math.max(1, b - a - 2).toFixed(1)}px;opacity:${Math.min(1, 0.18 + h / 30).toFixed(2)}"></i>`;
    }
    if (host.dataset.sig !== html) { host.innerHTML = html; host.dataset.sig = html; }
  });
}

// ── Move → confirm → save → undo ──────────────────────────────────────────────
// A change is one of: { type: "project", start, end } (no phases), { type: "phase", phase, start,
// end } or { type: "shift", days } (every phase of the project).

function toEl(id) { return document.getElementById(id); }

// vis calls this once per moved item. A linked drag moves several bars at once, so calls in the
// same tick are collected and turned into one change once they've all arrived.
function toOnMove(item, cb) {
  const pend = toState.pending;
  if (pend) {
    if (pend.collecting && pend.projectId === item.projectId) pend.cbs.push([item, cb]);
    else cb(null);
    return;
  }
  const p = toState.projects.get(item.projectId);
  if (!p || toState.saving || !p.canEdit || !toState.editOn) { cb(null); return; }
  toState.pending = { projectId: p.id, p, cbs: [[item, cb]], collecting: true };
  setTimeout(toFinishMove, 0);
}

function toFinishMove() {
  const pend = toState.pending;
  if (!pend) return;
  pend.collecting = false;
  const { p, cbs } = pend;
  const reject = () => { toState.pending = null; cbs.forEach(([, cb]) => cb(null)); };
  const first = cbs[0][0];

  if (first.kind === "proj") {
    if (p.phases.length) return reject();
    const d = toMovedDates(first, p.start, p.end, p.tlEnd);
    if (!d) return reject();
    pend.change = { type: "project", ...d };
  } else {
    const phaseIds = [...new Set(cbs.map(([it]) => it.phaseId))];
    if (phaseIds.length === 1) {
      const ph = p.phases.find(x => x.id === phaseIds[0]);
      const d = ph && toMovedDates(first, ph.start, ph.end, ph.tlEnd);
      if (!d) return reject();
      pend.change = { type: "phase", phase: ph, ...d };
    } else {
      // Whole project (shift+click): every phase moves by the same whole number of weeks
      const ph = p.phases.find(x => x.id === first.phaseId);
      const days = 7 * Math.round(toDays(toRoundDay(first.start), ph.start) / 7);
      if (!days) return reject();
      pend.change = { type: "shift", days };
    }
  }
  toShowSheet();
}

// The phases (and resulting project dates) a pending change would give
function toPhasesAfter(p, change) {
  const moved = ph => {
    if (change.type === "shift") {
      const start = toAddDays(ph.start, change.days), end = toAddDays(ph.end, change.days);
      return { ...ph, start, end, tlEnd: toTimelineEnd(end) };
    }
    if (change.type === "phase" && ph.id === change.phase.id)
      return { ...ph, start: change.start, end: change.end, tlEnd: toTimelineEnd(change.end) };
    return ph;
  };
  const phases = p.phases.map(moved);
  return {
    phases,
    start: phases.reduce((a, ph) => (ph.start < a ? ph.start : a), phases[0].start),
    end:   phases.reduce((a, ph) => (ph.end > a ? ph.end : a), phases[0].end)
  };
}

function toShowSheet() {
  const { p, change } = toState.pending;
  const warn = toEl("toSqWarn"), extra = toEl("toSqExtra");
  let warning = "", extraText = "";
  toEl("toSqTo").textContent = change.type === "shift" ? "" : "to";

  if (change.type === "project") {
    const names = toFirstNames(p.team);
    toEl("toSqVerb").textContent  = "Move";
    toEl("toSqName").textContent  = `${p.name} (${p.code})`;
    toEl("toSqDates").textContent = toFmtRange(change.start, change.end);
    toEl("toSqLanes").textContent = `Was ${toFmtRange(p.start, p.end)} · updates ${names.length} lane${names.length === 1 ? "" : "s"}: ${names.join(", ")}`;
    const out = toLoggedOutside(p, change.start, toTimelineEnd(change.end));
    if (out) warning = `${toNum(out)}h already logged falls outside these dates. It will show in amber until the dates cover it.`;
  } else {
    const after = toPhasesAfter(p, change);
    if (change.type === "phase") {
      const ph = change.phase, names = toFirstNames(ph.members);
      toEl("toSqVerb").textContent  = "Move";
      toEl("toSqName").textContent  = `${ph.name} (${p.name}, ${p.code})`;
      toEl("toSqDates").textContent = toFmtRange(change.start, change.end);
      toEl("toSqLanes").textContent = `Was ${toFmtRange(ph.start, ph.end)} · ${names.length} ${names.length === 1 ? "person" : "people"}${names.length ? ": " + names.join(", ") : ""}`;
    } else {
      const weeks = Math.abs(change.days / 7), names = toFirstNames([...toOnProject(p)]);
      toEl("toSqVerb").textContent  = `Move all ${p.phases.length} phases of`;
      toEl("toSqName").textContent  = `${p.name} (${p.code})`;
      toEl("toSqDates").textContent = `${weeks} week${weeks === 1 ? "" : "s"} ${change.days > 0 ? "later" : "earlier"}, to ${toFmtRange(after.start, after.end)}`;
      toEl("toSqLanes").textContent = `Was ${toFmtRange(p.start, p.end)} · ${names.length} ${names.length === 1 ? "person" : "people"}: ${names.join(", ")}`;
    }
    if (change.type === "phase") {
      const bits = [];
      if (after.start.getTime() !== p.start.getTime()) bits.push(`start moves from ${toFmt(p.start)} to ${toFmt(after.start)}`);
      if (after.end.getTime() !== p.end.getTime())     bits.push(`end moves from ${toFmt(p.end)} to ${toFmt(after.end)}`);
      if (bits.length) extraText = `Project ${bits.join(" and ")}.`;
    }
    const more = toOffPhaseHours(p, after.phases) - toOffPhaseHours(p);
    if (more > 0.001) warning = `${toNum(more)}h already logged would no longer be covered by a phase. It will show in amber until a phase covers it.`;
  }

  extra.hidden = !extraText;  extra.textContent = extraText;
  warn.hidden  = !warning;    warn.textContent  = warning;
  toEl("toBtnSave").disabled = toEl("toBtnCancel").disabled = false;
  toEl("toBtnSave").textContent = "Save dates";
  toHideUndo();
  toHidePick();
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

const toPost = (path, body) => apiRequest(path, { method: "POST", body: JSON.stringify(body) });

// Send a change; resolves to the undo entry that reverses it
async function toSend(p, change) {
  if (change.type === "project") {
    const undo = { type: "project", start: p.start, end: p.end };
    await toPost("/api/projects/update-dates", { projectId: p.id, startDate: toKey(change.start), targetEndDate: toKey(change.end) });
    p.start = change.start; p.end = change.end; p.tlEnd = toTimelineEnd(change.end);
    return undo;
  }
  if (change.type === "phase") {
    const ph = change.phase;
    const undo = { type: "phase", phase: ph, start: ph.start, end: ph.end };
    const res = await toPost("/api/projects/phases/update-dates", { projectPhaseId: ph.id, startDate: toKey(change.start), endDate: toKey(change.end) });
    toApplyView(p, res?.view);
    return undo;
  }
  const res = await toPost("/api/projects/phases/shift", { projectId: p.id, days: change.days });
  toApplyView(p, res?.view);
  return { type: "shift", days: -change.days };
}

// Take the project's dates, phases and team from a phase endpoint's response
function toApplyView(p, view) {
  if (!view) return;
  if (view.project?.start) { p.start = toD(view.project.start); }
  if (view.project?.end)   { p.end = toD(view.project.end); p.tlEnd = toTimelineEnd(p.end); }
  p.phases = (view.phases || []).map(toParsePhase);
  const team = (view.people || []).filter(x => x.allocated).map(x => Number(x.id));
  if (team.length) p.team = team;
}

function toChangeLabel(p, change) {
  if (change.type === "project") return `${p.code} · ${toFmtRange(change.start, change.end)}`;
  if (change.type === "phase")   return `${change.phase.name} (${p.code}) · ${toFmtRange(change.start, change.end)}`;
  return `${p.code} phases · ${toFmtRange(p.start, p.end)}`;
}

async function toSave() {
  const pend = toState.pending;
  if (!pend || toState.saving || !pend.change) return;
  toState.saving = true;
  toEl("toBtnSave").disabled = toEl("toBtnCancel").disabled = true;
  toEl("toBtnSave").textContent = "Saving…";
  const { p, change } = pend;
  try {
    const undo = await toSend(p, change);
    pend.cbs.forEach(([it, cb]) => cb(it));   // let vis keep the drop, then redraw the project
    toRefreshProject(p);
    toState.undo.push({ projectId: p.id, ...undo });
    toShowUndo(`Saved ${toChangeLabel(p, change)}`, true);
    toAddCapacity();   // the weekly spread follows the new dates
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
  const change = u.type === "shift" ? { type: "shift", days: u.days }
    : u.type === "phase" ? { type: "phase", phase: p.phases.find(x => x.id === u.phase.id) || u.phase, start: u.start, end: u.end }
    : { type: "project", start: u.start, end: u.end };
  try {
    await toSend(p, change);
    toRefreshProject(p);
    toShowUndo(`Restored ${toChangeLabel(p, change)}`, false);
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

// The app keeps showing you as signed in after the sign-in token expires; the API then treats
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
    ? "<b>Editing:</b> drag a bar to move its dates, or drag either end to change the start or finish; you're asked to save before anything changes. Click a bar to type its dates instead, or click the project name to open its project card. Shift+click a phase to select the whole project and move all its phases together. Moves snap to whole weeks. Hover a bar for hours logged and its weekly budget. Drag the background or the date header to scroll, mouse wheel to go up and down, Ctrl + wheel to zoom."
    : !toState.canEdit && toState.expired
    ? "<b>Your sign-in has expired, so dates are read-only.</b> Sign out and sign back in to move project dates."
    : "<b>Read-only view:</b> click a bar to highlight it in every lane, or click the project name to open its project card; hover it for hours logged and its weekly budget. Drag to scroll, Ctrl + wheel to zoom.";
}

function toRefreshAll() { toState.projects.forEach(toRefreshProject); }

function toSetEditing(on) {
  toState.editOn = on;
  toCancelPending();
  toState.timeline.setOptions({ editable: toState.canEdit && on ? TO_EDITABLE : false });
  toRefreshAll();
  toHint();
}

function toSetShowPhases(on) {
  toState.showPhases = on;
  toReportWho();
  toCancelPending();
  toState.timeline?.setSelection([]);
  toRefreshAll();
}

// Show completed / Show on hold. Both on by default; switching one off hides those projects' bars
// (and leaves them out of the PDF report).
const TO_STATUS_KEY = "pd_teamOverviewHideStatus";

function toLoadHide() {
  try {
    const v = JSON.parse(localStorage.getItem(TO_STATUS_KEY) || "null");
    return { complete: !!v?.complete, onHold: !!v?.onHold };
  } catch { return { complete: false, onHold: false }; }
}

function toSetShowStatus(kind, on) {
  toState.hide[kind] = !on;
  try { localStorage.setItem(TO_STATUS_KEY, JSON.stringify(toState.hide)); } catch { /* storage blocked */ }
  toCancelPending();
  toHidePick();
  toState.timeline?.setSelection([]);
  toRefreshAll();
  toReportWho();
}

// Tall enough to fill the window below the board's top (as first shown), so the page itself
// barely scrolls and the lanes scroll under the frozen date header
function toBoardHeight() {
  const top = toEl("toBoard")?.getBoundingClientRect().top + window.scrollY || 300;
  return Math.max(360, Math.round(window.innerHeight - top - 56));
}

let toResizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(toResizeTimer);
  toResizeTimer = setTimeout(() => toState.timeline?.setOptions({ maxHeight: toBoardHeight() }), 150);
});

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

const toVisibleLane = per => toState.people.has(per) && (!toState.shown || toState.shown.has(per));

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
  toReportWho();
}

function toApplyPeopleFilter() {
  toRenderPeopleChips();
  if (!toState.groups) return;
  toState.groups.update([...toState.people.keys()].map(id => ({ id, visible: !toState.shown || toState.shown.has(id) })));
}

// ── PDF report ────────────────────────────────────────────────────────────────
// The swimlane as a PDF for a date range, for the people currently chosen in the filter.

function toReportWho() {
  const el = toEl("toRepWho");
  if (!el) return;
  const names = toState.shown ? [...toState.shown].map(id => toState.people.get(id)?.name).filter(Boolean) : null;
  const left = [toState.hide.complete && "completed", toState.hide.onHold && "on hold"].filter(Boolean);
  el.textContent = `${names ? names.join(", ") : "Everyone"} · ${toState.showPhases ? "phases shown" : "whole projects"}${left.length ? ` · no ${left.join(" or ")} projects` : ""}`;
}

function toToggleReport() {
  const panel = toEl("toReport"), btn = toEl("toReportBtn");
  const open = panel.hidden;
  panel.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  btn.classList.toggle("on", open);
  if (!open) return;
  // Start from the weeks on screen: Monday of the first week to the Friday of the last
  const w = toState.timeline?.getWindow();
  if (w) {
    toEl("toRepFrom").value = toKey(toMonday(w.start));
    toEl("toRepTo").value   = toKey(toAddDays(toMonday(toAddDays(w.end, -1)), 4));
  }
  toReportWho();
}

async function toGenerateReport() {
  const from = toEl("toRepFrom").value, to = toEl("toRepTo").value;
  if (!from || !to) { showToast("Choose a from and a to date.", "error"); return; }
  if (to < from)    { showToast("The to date must be on or after the from date.", "error"); return; }
  const btn = toEl("toRepGo");
  btn.disabled = true; btn.textContent = "Generating…";
  try {
    const params = new URLSearchParams({ from, to, phases: String(toState.showPhases) });
    if (toState.shown) params.set("people", [...toState.shown].join(","));
    if (toState.hide.complete) params.set("complete", "false");
    if (toState.hide.onHold) params.set("onHold", "false");
    const res = await fetch(`${window.API_BASE}/api/team-overview/report/pdf?${params}`, {
      headers: { Authorization: `Bearer ${window.apiState?.token || ""}` }
    });
    if (!res.ok) {
      let msg = `Report failed (${res.status})`;
      try { msg = (await res.json()).message || msg; } catch { /* not JSON */ }
      throw new Error(msg);
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url; a.download = `Team-Overview-${from}-${to}.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Report generated.", "success");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false; btn.textContent = "Generate PDF";
  }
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
          <label class="to-zoom">Show
            <select id="toZoom" aria-label="How much time to show">
              <option value="3">3 months</option><option value="6">6 months</option>
              <option value="12">12 months</option><option value="15">15 months</option>
            </select>
          </label>
          <button type="button" class="to-nav to-risk-btn" id="toRiskBtn" aria-expanded="false" aria-controls="toRisks" hidden>Risks</button>
          <label class="to-sw"><input type="checkbox" id="toActuals" checked> Show actual time</label>
          <label class="to-sw" id="toPhasesWrap" hidden><input type="checkbox" id="toPhases" checked> Show phases</label>
          <label class="to-sw" id="toDoneWrap" hidden><input type="checkbox" id="toShowDone" checked> Show completed</label>
          <label class="to-sw" id="toHoldWrap" hidden><input type="checkbox" id="toShowHold" checked> Show on hold</label>
          <label class="to-sw" id="toEditWrap" hidden><input type="checkbox" id="toEdit" checked> Edit dates</label>
          <button type="button" class="to-nav to-nav-today" id="toReportBtn" aria-expanded="false" aria-controls="toReport">PDF report</button>
        </div>
      </div>
      <div class="to-legend">
        <span><i class="to-lg-strip"></i>Hours logged that week (darker = more)</span>
        <span><i class="to-lg-plan"></i>Week load: budget hours + planned work + meetings vs hours free (amber over 90%)</span>
        <span><i class="to-lg-plan to-lg-red"></i>Not enough time that week</span>
        <span><i class="to-lg-bud">5h/wk</i>Budget hours a week (planned hours spread over the weeks left, less time booked)</span>
        <span><i class="to-lg-over"></i>Time logged outside project dates or phases</span>
        <span><i class="to-lg-slip"></i>Slip: target end to forecast finish</span>
        <span><i class="to-lg-hold"></i>Project on hold</span>
        <span><i class="to-lg-done"></i>Project complete</span>
        <span><i class="to-lg-hol"></i>Holiday</span>
        <span><i class="to-lg-today"></i>Today</span>
      </div>
      <div class="to-risks" id="toRisks" hidden></div>
      <div class="to-people" id="toPeople" role="group" aria-label="Show people"></div>
      <div class="to-report" id="toReport" hidden>
        <label>From<input type="date" id="toRepFrom"></label>
        <label>To<input type="date" id="toRepTo"></label>
        <div class="to-report-who" id="toRepWho"></div>
        <button type="button" class="primary-btn" id="toRepGo">Generate PDF</button>
      </div>
      <div class="to-board" id="toBoard"><div id="toTimeline"><div class="to-loading">Loading team overview…</div></div></div>
      <p class="to-hint" id="toHint"></p>
      <p class="to-hint" id="toNote" hidden></p>
    </div>

    <div class="to-sheet" id="toSheet" hidden role="dialog" aria-live="polite" aria-label="Confirm new dates">
      <div class="to-sheet-in">
        <div class="to-q">
          <div><span id="toSqVerb">Move</span> <strong id="toSqName"></strong> <span id="toSqTo">to</span> <span class="to-dates" id="toSqDates"></span>?</div>
          <div class="to-lanes" id="toSqLanes"></div>
          <div class="to-lanes to-extra" id="toSqExtra" hidden></div>
          <div class="to-warn" id="toSqWarn" hidden></div>
        </div>
        <div class="to-btns">
          <button type="button" class="secondary-btn" id="toBtnCancel">Cancel</button>
          <button type="button" class="primary-btn" id="toBtnSave">Save dates</button>
        </div>
      </div>
    </div>
    <div class="to-sheet to-pick" id="toPick" hidden role="dialog" aria-label="Project or phase dates">
      <form class="to-sheet-in" id="toPickForm">
        <div class="to-q">
          <div><strong id="toPkName"></strong> <span class="to-lanes" id="toPkSub"></span></div>
          <div class="to-pk-dates" id="toPkDates">
            <label>Start <input type="date" id="toPkStart" required></label>
            <label>End <input type="date" id="toPkEnd" required></label>
          </div>
          <div class="to-lanes" id="toPkNote"></div>
        </div>
        <div class="to-btns">
          <button type="button" class="secondary-btn" id="toPkOpen">Open project card</button>
          <button type="submit" class="primary-btn" id="toPkSave">Save dates</button>
          <button type="button" class="to-pk-x" id="toPkClose" aria-label="Close">✕</button>
        </div>
      </form>
    </div>
    <div class="to-undo" id="toUndoBar" hidden role="status"><span id="toUndoMsg"></span><button type="button" id="toBtnUndo">Undo</button></div>`;

  toEl("toActuals").onchange = e => toEl("toBoard").classList.toggle("to-no-actuals", !e.target.checked);
  toEl("toPhases").onchange  = e => toSetShowPhases(e.target.checked);
  toEl("toShowDone").onchange = e => toSetShowStatus("complete", e.target.checked);
  toEl("toShowHold").onchange = e => toSetShowStatus("onHold", e.target.checked);
  toEl("toEdit").onchange    = e => toSetEditing(e.target.checked);
  toEl("toBtnSave").onclick  = toSave;
  toEl("toBtnCancel").onclick = toCancelPending;
  toEl("toBtnUndo").onclick  = toUndoLast;
  toEl("toPrev").onclick     = () => toShiftWindow(-4);
  toEl("toNext").onclick     = () => toShiftWindow(4);
  toEl("toToday").onclick    = () => toShiftWindow(0);
  toEl("toPeople").onclick   = e => { const b = e.target.closest("[data-person]"); if (b) toTogglePerson(b.dataset.person); };
  toEl("toReportBtn").onclick = toToggleReport;
  toEl("toRepGo").onclick    = toGenerateReport;
  toEl("toZoom").onchange    = e => toZoomTo(Number(e.target.value));
  toEl("toRiskBtn").onclick  = toToggleRisks;
  toEl("toRisks").onclick    = e => { const b = e.target.closest("[data-open-proj]"); if (b) toOpenProject(Number(b.dataset.openProj), b.dataset.tab); };
  toEl("toPickForm").onsubmit = e => { e.preventDefault(); toSavePick(); };
  toEl("toPkOpen").onclick   = () => toState.pick && toOpenProject(toState.pick.projectId);
  toEl("toPkClose").onclick  = () => { toHidePick(); toState.timeline?.setSelection([]); };
}

function toBuild(data) {
  toState.thisWeek = toMonday(toD(data.today));
  toState.canEdit  = !!data.canEdit;
  toState.expired  = toTokenExpired();
  toState.editOn   = toState.canEdit;
  toState.undo     = [];
  toState.budgets  = new Map();
  toState.capacity = new Map();
  toState.people   = new Map(data.people.map(p => [p.id, p]));
  toState.projects = new Map(data.projects.map((p, i) => {   // API returns them in start-date order
    const start = toD(p.start), end = toD(p.end);
    return [p.id, { ...p, start, end, tlEnd: toTimelineEnd(end), ci: p.id % TO_PALETTE, row: i,
      fcEnd: p.forecastEnd ? toD(p.forecastEnd) : null,   // forecast finish (estimate to complete), past the end
      phases: (p.phases || []).map(toParsePhase) }];
  }));
  toState.hours = new Map();
  data.actuals.forEach(a => {
    const k = `${a.personId}|${a.projectId}|${a.weekStart}`;
    toState.hours.set(k, (toState.hours.get(k) || 0) + Number(a.hours));
  });

  toEl("toEditWrap").hidden = !toState.canEdit;
  toEl("toEdit").checked = toState.editOn;
  toEl("toPhasesWrap").hidden = ![...toState.projects.values()].some(p => p.phases.length);
  toEl("toPhases").checked = toState.showPhases;
  toState.hide = toLoadHide();
  const all = [...toState.projects.values()];
  toEl("toDoneWrap").hidden = !all.some(toComplete);
  toEl("toHoldWrap").hidden = !all.some(toOnHold);
  toEl("toShowDone").checked = !toState.hide.complete;
  toEl("toShowHold").checked = !toState.hide.onHold;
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
    zoomMin: 28 * TO_DAY, zoomMax: TO_ZOOM_MAX_DAYS * TO_DAY,   // 4 weeks to 15 months
    // Each project (or phase row) is its own row (subgroup), so rows stack rather than items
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
    // A bar drags straight away. Without this a bar had to be clicked (selected) first, and
    // dragging an unselected bar panned the view instead, so the move was never saved.
    itemsAlwaysDraggable: { item: true, range: true },
    dataAttributes: ["id"],
    horizontalScroll: false, zoomKey: "ctrlKey",
    // The lanes scroll inside the board under a fixed date header (a frozen pane), so the dates
    // stay in view however far down the people go
    verticalScroll: true, maxHeight: toBoardHeight(),
    xss: { disabled: true }   // content is built here; every DB string goes through toEsc
  });
  toState.timeline = tl;
  tl.on("changed", toDrawStrips);
  tl.on("rangechange", e => { if (e.byUser) toState.lastPan = Date.now(); });
  tl.on("rangechanged", toFitAxis);
  toFitAxis();
  toAddCapacity();
  // Managers: double-click a lane's week to open that person's planner for it, read-only. A single
  // click used to do it, so a short drag to pan the timeline could land you on My Work.
  tl.on("doubleClick", props => {
    if (!props.group || !props.time || (props.what !== "background" && props.item)) return;
    if (Date.now() - toState.lastPan < 400) return;
    if (!toIsManager() || !window.hasFeature?.("Planner")) return;
    location.hash = `#myDay/week?user=${props.group}&start=${toKey(toMonday(props.time))}`;
    navigateTo("myDay");
  });

  // Click a project's name (or code) on a bar: open its project card
  tl.on("click", props => {
    const t = props.event?.target;
    if (!props.item || !t?.closest?.(".to-nm, .to-code") || Date.now() - toState.lastPan < 400) return;
    const it = items.get(props.item);
    if (it?.projectId) toOpenProject(it.projectId);
  });

  // Clicking a bar selects it in every (visible) lane so a drag moves them together: a project's
  // bars, or a phase's bars. Shift+click on a phase selects every phase of its project.
  // Hidden lanes still get the new dates on save.
  tl.on("select", ({ items: sel, event }) => {
    const it = sel.length ? items.get(sel[0]) : null;
    if (!it || (it.kind !== "proj" && it.kind !== "phase")) { toHidePick(); return; }
    if (!toState.pending) toShowPick(it);
    const p = toState.projects.get(it.projectId);
    const shift = !!(event?.srcEvent?.shiftKey || event?.shiftKey);
    let ids;
    if (it.kind === "proj") ids = p.team.filter(toVisibleLane).map(per => toItemId(p.id, per));
    else ids = items.getIds({ filter: x => x.kind === "phase" && x.projectId === p.id
      && (shift || x.phaseId === it.phaseId) && toVisibleLane(x.personId) });
    tl.setSelection(ids);
  });
}

// keepWindow: reload in place (e.g. after editing a project card) without jumping back to today
async function toLoad(keepWindow = false) {
  const host = document.getElementById("teamOverviewContent");
  if (!host) return;
  const keep = keepWindow ? toState.timeline?.getWindow() : null;
  toCancelPending();
  toHideUndo();
  toHidePick();
  if (toState.timeline) { toState.timeline.destroy(); toState.timeline = null; }
  toRenderShell(host);

  if (!(await toEnsureVis())) {
    toEl("toTimeline").innerHTML = `<div class="to-loading">Couldn't load the timeline library (${toEsc(TO_VIS_SRC)}).</div>`;
    return;
  }
  try {
    // A year back (so this year's completed projects are there to scroll back to) to 18 months
    // ahead, so the widest zoom (15 months) has bars to show
    const monday = toMonday(new Date());
    toBuild(await apiRequest(`/api/team-overview?from=${toKey(toAddDays(monday, -7 * 52))}&to=${toKey(toAddDays(monday, 7 * 78))}`));
    if (keep) toState.timeline?.setWindow(keep.start, keep.end, { animation: false });
  } catch (err) {
    toEl("toTimeline").innerHTML = `<div class="to-loading">Couldn't load the team overview: ${toEsc(err.message)}</div>`;
  }
}

const teamOverviewModule = { async load() { await toLoad(); } };

// ── Capacity layer: weekly budget hours + the week planner ────────────────────
// Per person per week from this week on: their project budget hours (planned hours spread over
// the weeks left, less what's booked), plus other planned work and meetings from the week planner,
// against the hours they have (working pattern less holidays). The lane is shaded by how full the
// week is; red, with "Not enough time", when it doesn't fit.

const toIsManager = () => (getSessionUser()?.roles || []).some(r => /^(admin|manager)$/i.test(String(r)));

function toCapacityText(r) {
  const parts = [`${toNum(r.projectHours)}h budget`];
  if (Number(r.plannedHours)) parts.push(`${toNum(r.plannedHours)}h planned`);
  if (Number(r.busyHours)) parts.push(`${toNum(r.busyHours)}h meetings`);
  return `${parts.join(" + ")} of ${toNum(r.availableHours)}h`;
}

async function toAddCapacity() {
  const items = toState.items;
  if (!items || !toState.thisWeek) return;
  let data;
  try {
    data = await apiRequest(`/api/team-overview/capacity?from=${toKey(toState.thisWeek)}&weeks=66`);
  } catch { return; }   // the layer is extra: the swimlane works without it
  if (items !== toState.items) return;

  toState.budgets = new Map((data.budgets || []).map(b => [`${b.personId}|${b.projectId}|${b.phaseId ?? ""}`, b]));
  toState.capacity = new Map();
  (data.weeks || []).forEach(r => {
    if (!toState.capacity.has(r.personId)) toState.capacity.set(r.personId, []);
    toState.capacity.get(r.personId).push(r);
  });

  items.remove(items.getIds({ filter: x => x.kind === "plan" }));
  const click = toIsManager() && window.hasFeature?.("Planner") ? " Double-click to open their week." : "";
  items.add((data.weeks || []).filter(r => toState.people.has(r.personId)).map(r => {
    const avail = Number(r.availableHours);
    const pct = avail > 0 ? Number(r.demandHours) / avail * 100 : 999;
    const tone = r.over ? "red" : pct > 90 ? "amber" : "ok";
    const start = toD(r.weekStart);
    const text = toCapacityText(r);
    const detail = (r.projects || []).map(p => `${p.code} ${toNum(p.hours)}h`).join(", ");
    const tip = `${r.over ? `Not enough time: short by ${toNum(r.shortBy)}h. ` : ""}${text}.${detail ? ` Budget: ${detail}.` : ""}${click}`;
    return {
      id: `plan|${r.personId}|${r.weekStart}`, group: r.personId, type: "background", kind: "plan",
      className: `plan plan-${tone}`, start, end: toAddDays(start, 7),
      content: `<span class="to-plan-lbl" title="${toEsc(tip)}">${r.over ? `<b>Not enough time</b> · ` : ""}${toEsc(text)}</span>`
    };
  }));

  toState.maxWeekly = Number(data.maxWeeklyHours || 25);
  toRenderRisks(data.risks, toState.maxWeekly);
  toFlagLanes();
  toRefreshAll();   // bars pick up their budget badges and tooltips
}

// Lane labels: a red note when one of the next 8 weeks doesn't fit
function toFlagLanes() {
  if (!toState.groups) return;
  const until = toAddDays(toState.thisWeek, 7 * 8);
  toState.groups.update([...toState.people.values()].map(p => {
    const over = (toState.capacity.get(p.id) || []).filter(r => r.over && toD(r.weekStart) < until);
    const first = over[0];
    const flag = first
      ? `<em class="to-who-over" title="${toEsc(over.map(r => `w/c ${toFmt(toD(r.weekStart))}: short by ${toNum(r.shortBy)}h`).join("\n"))}">Not enough time for ${over.length} week${over.length === 1 ? "" : "s"}${over.length === 1 ? ` (w/c ${toFmt(toD(first.weekStart))})` : ""}</em>`
      : "";
    return { id: p.id, content: `<div class="to-who"><b>${toEsc(p.name)}</b><span>${toNum(p.weeklyHours)}h · ${p.daysPerWeek} days</span>${flag}</div>` };
  }));
}

// ── Zoom: 4 weeks to 15 months ────────────────────────────────────────────────

const TO_ZOOM_MAX_DAYS = 460;

function toZoomTo(months) {
  const tl = toState.timeline;
  if (!tl || !months) return;
  const start = toAddDays(toState.thisWeek, months > 6 ? -28 : -14);
  tl.setWindow(start, new Date(start.valueOf() + months * 30.44 * TO_DAY));
}

// Week labels while they fit; months once zoomed out past about 6 months
function toFitAxis() {
  const tl = toState.timeline;
  if (!tl) return;
  const w = tl.getWindow();
  const scale = (w.end - w.start) / TO_DAY > 200 ? "month" : "week";
  if (toState.axis === scale) return;
  toState.axis = scale;
  tl.setOptions(scale === "month"
    ? { timeAxis: { scale: "month", step: 1 }, format: { minorLabels: { month: "MMM" }, majorLabels: { month: "YYYY" } } }
    : { timeAxis: { scale: "week", step: 1 }, format: { minorLabels: { week: "D MMM" }, majorLabels: { week: "MMMM YYYY" } } });
}

// ── Risks ─────────────────────────────────────────────────────────────────────
// From GET /api/team-overview/capacity: people needing more than the weekly limit on one project,
// hours left past the end date, weeks without enough time, and overruns with no estimate.

const TO_RISKS_KEY = "pd_teamOverviewRisksOpen";

function toRiskHtml(r, max) {
  const who = `<b>${toEsc(toState.people.get(r.personId)?.name || "Someone")}</b>`;
  const proj = r.code ? `${toEsc(r.code)} ${toEsc(r.name)}` : "";
  const open = r.projectId ? `<button type="button" class="to-risk-act" data-open-proj="${r.projectId}">Open project</button>` : "";
  const est = r.projectId ? `<button type="button" class="to-risk-act" data-open-proj="${r.projectId}" data-tab="estimate">${r.estimate ? "Change estimate" : "Set estimate"}</button>` : "";
  let text;
  if (r.kind === "rate")
    text = `${who} needs <b>${toNum(Math.round(r.hours * 10) / 10)}h a week</b> on ${proj} for ${r.weeks} week${r.weeks === 1 ? "" : "s"} from w/c ${toFmt(toD(r.firstWeek))} (${toNum(Math.round(r.remaining))}h left), more than ${toNum(max)}h a week. Move the end date, share the work, or set an estimate to complete.`;
  else if (r.kind === "pastEnd")
    text = `${who} has <b>${toNum(Math.round(r.remaining))}h left</b> on ${proj}, but its end date has passed, so there are no weeks to plan them in.`;
  else if (r.kind === "capacity")
    text = `${who}: <b>not enough time for ${r.weeks} week${r.weeks === 1 ? "" : "s"}</b> from w/c ${toFmt(toD(r.firstWeek))}, short by up to ${toNum(Math.round(r.hours * 10) / 10)}h.`;
  else
    text = `${who} is <b>${toNum(Math.round(r.hours))}h over</b> the planned hours on ${proj}, with no estimate to complete.`;
  return `<li class="to-risk to-risk-${r.level}"><span class="to-risk-txt">${text}</span><span class="to-risk-acts">${r.kind === "capacity" ? "" : est + open}</span></li>`;
}

function toRenderRisks(risks, max) {
  const host = toEl("toRisks"), btn = toEl("toRiskBtn");
  if (!host || !btn) return;
  risks = (risks || []).filter(r => toState.people.has(r.personId));
  const main = risks.filter(r => r.level !== "info"), info = risks.filter(r => r.level === "info");
  const high = risks.filter(r => r.level === "high").length;
  btn.hidden = !risks.length;
  btn.textContent = `Risks (${main.length}${info.length ? ` + ${info.length}` : ""})`;
  btn.classList.toggle("to-risk-hot", high > 0);
  host.innerHTML = `<div class="to-risks-head">Risks <span>· more than ${toNum(max)}h a week on one project is flagged</span></div>
    ${main.length ? `<ul>${main.map(r => toRiskHtml(r, max)).join("")}</ul>` : `<p class="to-hint">Nothing over the limit or short of time.</p>`}
    ${info.length ? `<details><summary>Over planned hours with no estimate to complete (${info.length})</summary><ul>${info.map(r => toRiskHtml(r, max)).join("")}</ul></details>` : ""}`;
  let open = high > 0;
  try { const saved = localStorage.getItem(TO_RISKS_KEY); if (saved != null) open = saved === "1"; } catch { /* storage blocked */ }
  toSetRisksOpen(open && risks.length > 0);
}

function toSetRisksOpen(open) {
  toEl("toRisks").hidden = !open;
  toEl("toRiskBtn").setAttribute("aria-expanded", String(open));
  toEl("toRiskBtn").classList.toggle("on", open);
}

function toToggleRisks() {
  const open = toEl("toRisks").hidden;
  toSetRisksOpen(open);
  try { localStorage.setItem(TO_RISKS_KEY, open ? "1" : "0"); } catch { /* storage blocked */ }
}

// ── Project card and typed dates ──────────────────────────────────────────────
// Click a bar: a strip at the bottom with its dates to type in (as well as dragging) and a link to
// the project card. Click the project's name on a bar to go straight to the card.

function toOpenProject(projectId, tab) {
  if (typeof window.projOpenById !== "function") { showToast("The project card isn't available on this page.", "error"); return; }
  window.projOpenById(projectId, tab).catch(err => showToast(err.message, "error"));
}

// Edits made on the card (dates, team, phases, estimate) show here when it closes
document.addEventListener("pd:project-card-closed", e => {
  if (e.detail?.changed && document.getElementById("teamOverviewPage")?.classList.contains("active-page")) toLoad(true);
});

function toShowPick(item) {
  const p = toState.projects.get(item.projectId);
  if (!p) return;
  const ph = item.kind === "phase" ? p.phases.find(x => x.id === item.phaseId) : null;
  const target = ph || p;
  const editable = p.canEdit && toState.editOn && (ph ? true : !p.phases.length);
  toState.pick = { projectId: p.id, phaseId: ph?.id ?? null };
  toEl("toPkName").textContent = ph ? ph.name : `${p.code} ${p.name}`;
  toEl("toPkSub").textContent = ph ? `· phase of ${p.code} ${p.name}` : "· whole project";
  toEl("toPkStart").value = toKey(target.start);
  toEl("toPkEnd").value = toKey(target.end);
  ["toPkStart", "toPkEnd", "toPkSave"].forEach(id => { toEl(id).disabled = !editable; });
  toEl("toPkSave").hidden = !editable;
  const own = ph && item.personId && ph.own?.get(item.personId);
  toEl("toPkNote").textContent = !editable
    ? (!p.canEdit ? "Only managers, admins or this project's manager can change its dates."
      : !toState.editOn ? "Turn on Edit dates to change them here."
      : "This project's dates are set by its phases: turn on Show phases and pick a phase, or use the project card.")
    : own ? `${toState.people.get(item.personId)?.name.split(" ")[0]}'s own dates on this phase are ${toFmtRange(own.start, own.end)}; they move with it.`
    : "Type the dates, or drag the bar.";
  toEl("toPick").hidden = false;
}

function toHidePick() {
  const el = toEl("toPick");
  if (el) el.hidden = true;
  toState.pick = null;
}

async function toSavePick() {
  const pk = toState.pick;
  const p = pk && toState.projects.get(pk.projectId);
  if (!p || toState.saving) return;
  const s = toEl("toPkStart").value, e = toEl("toPkEnd").value;
  if (!s || !e) { showToast("Choose a start and an end date.", "error"); return; }
  if (e < s) { showToast("The end date must be on or after the start date.", "error"); return; }
  const ph = pk.phaseId != null ? p.phases.find(x => x.id === pk.phaseId) : null;
  const target = ph || p;
  if (s === toKey(target.start) && e === toKey(target.end)) { toHidePick(); return; }
  const change = ph ? { type: "phase", phase: ph, start: toD(s), end: toD(e) } : { type: "project", start: toD(s), end: toD(e) };
  toState.saving = true;
  toEl("toPkSave").disabled = true;
  try {
    const undo = await toSend(p, change);
    toRefreshProject(p);
    toState.undo.push({ projectId: p.id, ...undo });
    toHidePick();
    toShowUndo(`Saved ${toChangeLabel(p, change)}`, true);
    toAddCapacity();   // the weekly spread follows the new dates
  } catch (err) {
    showToast(`Couldn't save ${p.code} dates: ${err.message}`, "error");
  } finally {
    toState.saving = false;
    if (toEl("toPkSave")) toEl("toPkSave").disabled = false;
  }
}
