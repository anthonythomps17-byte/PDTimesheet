// ============================================================
// MY WORK › TIME IN THE DIARY (WorkBoard feature) — finds time in what you've written ("4h on the
// oven trial", "Admin 30 mins") and puts it on your own timesheet once you press Add. Time logged on
// tasks is on the timesheet already, so a line that matches it isn't offered again.
// Used by the diary (work-board.js) and for Copilot's time lines (work-copilot.js).
// ============================================================

const wtPlain = s => ` ${String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

// What time can go to: open projects, then other work, then support for a department
function wtOptions() {
  const l = mdState.lookups || {};
  return [...(l.projects || []).map(p => ({ value: `p:${p.projectId}`, label: p.name, group: "Projects" })),
    ...(l.nonProjectWorkTypes || []).map(w => ({ value: `w:${w}`, label: w, group: "Other work" })),
    ...(l.departments || []).map(d => ({ value: `d:${d.departmentId}`, label: `Department support: ${d.name}`, group: "Department support" }))];
}
const wtBody = value => { const [kind, id] = [value[0], value.slice(2)]; return kind === "p" ? { projectId: Number(id) } : kind === "d" ? { departmentId: Number(id) } : { workType: id }; };
const wtValue = line => line.projectId ? `p:${line.projectId}` : line.workType === "DepartmentSupport" ? `d:${line.departmentId}` : `w:${line.workType}`;
const wtQuarter = h => Math.max(0.25, Math.round(h * 4) / 4);
const wtSum = lines => Math.round(lines.reduce((n, l) => n + Number(l.hours), 0) * 100) / 100;

// "4h", "4.5 hours", "1h30", "1h 30m", "30 mins", "half an hour". Not "4pm" or "30m" (metres).
const WT_TIME = /(?<![\p{L}\p{N}.,:\u00a3])(?:(\d{1,2}(?:\.\d{1,2})?)\s*(\u00bd)?\s*(?:hours?|hrs?|h)(?:\s*(?:and\s+)?(\d{1,2})\s*(?:minutes?|mins?|m)|(\d\d))?|(\d{1,3})\s*(?:minutes?|mins?)|(half an hour|half hour)|(an hour and a half)|(an hour|one hour))(?![\p{L}\p{N}])/giu;
// Time that wasn't spent: "in 2 hours", "needs 4h", "4h left"
const WT_NOT_BEFORE = /\b(in|within|after|under|every|next|least|needs?|takes?|need|another|about to spend|will take|allow)\s*$/i;
const WT_NOT_AFTER = /^\s*(left|late|lead|ago|away|notice|behind|early|to go|remaining|delay|shift)\b/i;
const WT_NOT_LINE = /^\W*(note|tomorrow|plan|planned|next|to do|todo)\b/i;

// The time in some notes: [{ key, hours, value (null: not known), sure, note }]
function wtFind(text, options = wtOptions()) {
  const out = [], seen = {};
  for (const line of String(text || "").split(/\n|;|(?<=[\p{L}\p{N})])\.\s/u)) {
    if (WT_NOT_LINE.test(line)) continue;
    const times = [...line.matchAll(WT_TIME)].map(m => ({ at: m.index, end: m.index + m[0].length,
      hours: m[1] ? Number(m[1]) + (m[2] ? 0.5 : 0) + Number(m[3] || m[4] || 0) / 60 : m[5] ? m[5] / 60 : m[6] ? 0.5 : m[7] ? 1.5 : 1 }));
    let from = 0;
    times.forEach((t, i) => {
      // Several times in a line: share the words between two of them out at the comma or "and"
      let to = line.length;
      if (times[i + 1]) {
        const between = line.slice(t.end, times[i + 1].at), comma = between.lastIndexOf(","), and = between.search(/\s(and|then|plus)\s(?!.*\s(and|then|plus)\s)/i);
        const cut = comma >= 0 ? comma : and >= 0 ? and : /^\s*(on|at|for|with|doing|of|-|:)/i.test(between) ? between.length : 0;
        to = t.end + cut;
      }
      const chunk = line.slice(from, to), before = line.slice(from, t.at), after = line.slice(t.end, to);
      from = to;
      if (!(t.hours > 0 && t.hours <= 15) || WT_NOT_BEFORE.test(before) || WT_NOT_AFTER.test(after)) return;
      const note = `${before} ${after}`.replace(/\s+/g, " ").replace(/^[\s,.:;\-\u2013\u2014]*((and|then|plus|spent|did|on|for|doing)\b[\s,.:;\-\u2013\u2014]*)*/i, "").replace(/([\s,:;\-\u2013\u2014]|\b(spent|for|on|took)\s*)+$/i, "").trim();
      const words = chunk.trim().replace(/^,\s*/, ""), n = seen[words] = (seen[words] || 0) + 1;
      out.push({ key: `${words}#${n}`, hours: wtQuarter(t.hours), note: note.slice(0, 1000), ...wtGuess(note, options) });
    });
  }
  return out;
}

// Which project or other work some words are about. sure: its full name is there; otherwise it's the only one that fits.
function wtGuess(words, options) {
  const said = wtPlain(words), has = name => said.includes(wtPlain(name));
  const projects = options.filter(o => o.value[0] === "p");
  const full = projects.filter(o => wtPlain(o.label).trim() && has(o.label)).sort((a, b) => b.label.length - a.label.length);
  if (full.length) {
    const clash = full.slice(1).some(o => !wtPlain(full[0].label).includes(wtPlain(o.label)) || wtPlain(full[0].label) === wtPlain(o.label));
    return clash ? { value: null, sure: false } : { value: full[0].value, sure: true };
  }
  const support = /\bsupport/i.test(words) && options.filter(o => o.value[0] === "d" && has(o.label.replace(/^Department support: /, "")));
  if (support?.length === 1) return { value: support[0].value, sure: true };
  const other = options.find(o => o.value[0] === "w" && o.label !== "Other" && has(o.label));
  if (other) return { value: other.value, sure: true };
  const score = projects.map(o => ({ o, n: [...new Set(wtPlain(o.label).trim().split(" "))].filter(w => w.length > 2 && !["project", "the", "and", "for", "new"].includes(w) && said.includes(` ${w} `)).length })).sort((a, b) => b.n - a.n);
  return { value: score[0]?.n > 0 && score[0].n !== score[1]?.n ? score[0].o.value : null, sure: false };
}

// Leaves out what the timesheet already has: the same hours for the same thing (or with the same note). Each
// timesheet line answers for one. already: other hours it has for the same thing that day.
function wtNew(found, lines) {
  const left = [...lines], same = (a, b) => wtPlain(a) === wtPlain(b);
  const use = (f, fits) => { const i = left.findIndex(l => Number(l.hours) === f.hours && fits(l)); if (i >= 0) left.splice(i, 1); return i >= 0; };
  return found.filter(f => !use(f, l => f.value && wtValue(l) === f.value) && !use(f, l => f.note && same(l.notes, f.note)))
    .map(f => ({ ...f, already: f.value ? wtSum(lines.filter(l => wtValue(l) === f.value)) : 0 }));
}

const wtAdd = (date, { hours, value, note }) => wbPut(`diary/${date}/time`, { hours, notes: note || null, ...wtBody(value) }, "POST");

// ── In the diary ─────────────────────────────────────────────────────────────

const wtState = { edits: {}, done: new Set() };   // by day and line: what's been changed in a row, and rows added or dismissed

const wtRow = (key, r, options, hint = "") => {
  const groups = [...new Set(options.map(o => o.group))];
  return `<div class="wt-row" data-wt-row="${mdEsc(key)}">
    <label>Hours<input type="number" data-wt="hours" min="0.25" max="15" step="0.25" value="${r.hours || ""}" /></label>
    <label>For<select data-wt="value"><option value="">Choose…</option>${groups.map(g => `<optgroup label="${g}">${options.filter(o => o.group === g).map(o =>
      `<option value="${mdEsc(o.value)}" ${o.value === r.value ? "selected" : ""}>${mdEsc(o.label)}</option>`).join("")}</optgroup>`).join("")}</select></label>
    <label class="wt-note">Note on the timesheet<input data-wt="note" maxlength="1000" value="${mdEsc(r.note || "")}" /></label>
    <span class="wt-btns"><button type="button" class="secondary-btn" data-wt-add>Add to timesheet</button>${key === "new" ? "" : `<button type="button" class="wb-x" data-wt-skip aria-label="Don't add this">×</button>`}</span>
    ${hint ? `<span class="wt-hint">${mdEsc(hint)}</span>` : ""}</div>`;
};

function wtHtml(d, text) {
  const options = wtOptions(), id = key => `${d.date}|${key}`;
  const found = d.submitted ? [] : wtNew(wtFind([text, ...d.log].join("\n"), options), d.lines).filter(f => !wtState.done.has(id(f.key)));
  const row = f => {
    const r = { ...f, ...wtState.edits[id(f.key)] };
    return wtRow(f.key, r, options, r.value !== f.value ? "" : f.already ? `${mdHours(f.already)} is on the timesheet for this already. Only add it if this is extra.` : !f.value ? "Choose what this was for." : f.sure ? "" : "Check this is the right project.");
  };
  return `<div class="wt-head"><strong>Time</strong><b>${mdHours(d.hours)} on the timesheet</b></div>`
    + (d.lines.length ? `<ul>${d.lines.map(l => `<li>${mdEsc(l.what)} <b>${mdHours(l.hours)}</b>${l.notes ? ` <span class="wb-sub">${mdEsc(l.notes)}</span>` : ""}</li>`).join("")}</ul>` : "")
    + (d.submitted ? `<p class="wb-sub">This week's timesheet is submitted. Reopen it on the Timesheets page to add time.</p>`
      : (found.length ? `<p class="wb-sub">Found in your diary. ${found.length > 1 ? "These aren't" : "This isn't"} on the timesheet until you add ${found.length > 1 ? "them" : "it"}. With ${found.length > 1 ? "them" : "it"}, the day is ${mdHours(d.hours + wtSum(found))}.</p>${found.map(row).join("")}` : "")
        + `<details class="wt-new" ${wtState.edits[id("new")] ? "open" : ""}><summary>Add other time</summary>${wtRow("new", wtState.edits[id("new")] || {}, options)}</details>
          <p class="wb-sub">Write it in your notes, such as “4h on ${mdEsc(options.find(o => o.value[0] === "p")?.label || "the oven trial")}”, and it shows here. Managers can see timesheet notes, but not your diary.</p>`);
}

// How the month's diary stands, and the way in to Copilot's project updates
function wtMonthHtml(d) {
  const month = wbDay(d.date).toLocaleDateString("en-GB", { month: "long" }), over = d.date.slice(0, 7) < d.today.slice(0, 7);
  const days = (list, what) => list.length ? `<p>No ${what} for ${list.slice(0, 6).map(x => `<button type="button" class="wb-link" data-wbd-day="${x}">${wbShort(x)}</button>`).join(", ")}${list.length > 6 ? ` and ${list.length - 6} more` : ""}.</p>` : "";
  const full = !d.noNotes.length && !d.noHours.length;
  return `<strong>${month}</strong>${full ? `<p>${over ? "Every working day has notes and hours." : "Every working day so far has notes and hours."}</p>` : days(d.noNotes, "notes") + days(d.noHours, "hours")}`
    + (hasFeature("Copilot") ? `<button type="button" class="${full && over ? "primary-btn" : "secondary-btn"}" data-wbd-updates>Write ${month}'s project updates</button>` : "");
}

const wtDraw = () => {
  const box = document.querySelector("#wbDiary .wt"), d = wbState.diary;
  if (!box || !d) return;
  const html = wtHtml(d, document.querySelector("#wbDiary textarea").value);
  if (box.pdHtml !== html && !box.contains(document.activeElement)) { box.innerHTML = html; box.pdHtml = html; }
};

function wtRead(row) {
  const val = k => row.querySelector(`[data-wt="${k}"]`).value.trim();
  return { hours: Number(val("hours")) || null, value: val("value") || null, note: val("note") };
}
function wtEdited(e) {
  const row = e.target.closest?.("[data-wt-row]"), d = wbState.diary;
  if (row && d) wtState.edits[`${d.date}|${row.dataset.wtRow}`] = wtRead(row);
}

async function wtClick(b) {
  const row = b.closest("[data-wt-row]"), d = wbState.diary, id = `${d.date}|${row.dataset.wtRow}`, r = wtRead(row);
  if (!("wtAdd" in b.dataset)) { wtState.done.add(id); b.blur(); wtDraw(); return; }
  if (!r.hours || !r.value) { showToast(r.hours ? "Choose what the time was for." : "Enter the hours.", "error"); return; }
  b.disabled = true;
  try { showToast((await wtAdd(d.date, r)).message, "success"); }
  catch (e) { b.disabled = false; showToast(e.message, "error"); return; }
  delete wtState.edits[id];
  if (row.dataset.wtRow !== "new") wtState.done.add(id);
  b.blur();
  mdRefresh();
  if (wbState.diary === d && document.getElementById("wbDiary")) await wbDiary(d.date);
}
