// ============================================================
// MY WORK BOARD — the parts of My Work around the task list (WorkBoard feature): the date and
// buttons at the top, the focus strip, and panels for what's coming up, your risks, your team and
// what others have of yours. Also the daily diary. Diary and risks are only ever shown to the
// person who wrote them. The Copilot button is in work-copilot.js.
// ============================================================

const wbState = { data: null, diary: null, diarySave: null, unsaved: {} };   // unsaved: diary notes that failed to save, by day

const WB_ICONS = {
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  warn: '<path d="M10.3 4.3 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M21.5 20a6.5 6.5 0 0 0-4-6"/>',
  hand: '<path d="M4 12h13M12 6l6 6-6 6M21 5v14"/>',
  book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H19v16H5.5A1.5 1.5 0 0 0 4 20.5z"/><path d="M4 20.5A1.5 1.5 0 0 0 5.5 22H19v-3M8 7h7M8 11h5"/>',
  swap: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>'
};
const wbIcon = name => `<svg class="wb-ico" viewBox="0 0 24 24" aria-hidden="true">${WB_ICONS[name]}</svg>`;

const wbOn = () => hasFeature("WorkBoard");
const wbDay = ymd => new Date(`${ymd}T00:00:00`);
const wbShift = (ymd, n) => { const d = wbDay(ymd); d.setDate(d.getDate() + n); return mdYmd(d); };
const wbShort = ymd => wbDay(ymd).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const wbLong = ymd => wbDay(ymd).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const wbRatingChip = r => `<span class="wb-rate wb-rate-${r}">${r === "Green" ? "Green" : mdEsc(r)}</span>`;
function wbRelative(ymd) {
  const n = Math.round((wbDay(ymd) - wbDay(mdYmd(new Date()))) / 864e5);
  return n === 0 ? "today" : n === 1 ? "tomorrow" : n < 0 ? "past" : `in ${n} days`;
}
// The next Monday to Friday after a day (bank holidays aren't known here)
function wbNextWorkday(ymd) {
  do { ymd = wbShift(ymd, 1); } while ([0, 6].includes(wbDay(ymd).getDay()));
  return ymd;
}

async function wbLoad() {
  if (!wbOn()) return;
  try { wbState.data = await apiRequest("/api/my-work/board"); }
  catch (e) { wbState.data = { error: e.message, risks: [], comingUp: [], team: null, focus: null }; }
  wbRender();
}

// Called whenever the task list is drawn, so "With others" keeps up with it
function wbRender() {
  const head = document.getElementById("wbHead");
  if (!head) return;
  const on = wbOn();
  const L = mdState.layout.view;
  document.getElementById("wbGrid").classList.toggle("wb-overview", on && L === "overview");
  document.getElementById("wbSide").hidden = !on;
  head.hidden = !on;
  if (!on) { document.getElementById("wbFocus").innerHTML = ""; return; }

  if (!head.childElementCount || head.dataset.day !== mdYmd(new Date())) {
    head.dataset.day = mdYmd(new Date());
    head.innerHTML = `
      <h2>${wbLong(head.dataset.day)}</h2>
      <div class="wb-head-btns">
        <button type="button" class="secondary-btn" data-wb="diary">${wbIcon("book")}Diary</button>
        ${hasFeature("Copilot") ? `<button type="button" class="secondary-btn" data-wb="copilot">${wbIcon("swap")}Copilot</button>` : ""}
      </div>`;
  }
  const d = wbState.data;
  document.getElementById("wbFocus").innerHTML = d ? wbFocusHtml(d.focus) : "";
  document.getElementById("wbSide").innerHTML = !d ? `<div>${pdSkeleton(3)}</div><div>${pdSkeleton(3)}</div>`
    : (d.error ? `<div class="card wb-error">The diary, risks and coming up didn't load: ${mdEsc(d.error)}</div>` : "")
      + `<div>${wbComingHtml(d.comingUp)}${wbRisksHtml(d.risks)}</div><div>${d.team ? wbTeamHtml(d.team) : ""}${wbWithHtml()}</div>`;
}

const wbPanel = (icon, title, note, button, body) => `
  <section class="card wb-panel">
    <h3>${wbIcon(icon)}<span>${title}</span>${note ? `<small>${note}</small>` : ""}${button || ""}</h3>
    ${body}
  </section>`;

function wbFocusHtml(focus) {
  const items = focus?.items || [];
  const today = mdYmd(new Date());
  const when = !items.length ? "" : focus.date === today ? "for today" : `for ${wbShort(focus.date)}`;
  return `
    <section class="wb-focus ${items.length ? "" : "wb-focus-none"}" aria-label="Focus">
      <div class="wb-focus-head">${wbIcon("target")}<strong>Focus ${when}</strong>
        <button type="button" class="wb-link" data-wb="focus">${items.length ? "Edit" : "Set your focus"}</button></div>
      ${items.length ? `<ol>${items.map(i => `<li><span>${i.label ? `<b>${mdEsc(i.label)}</b>` : ""}${mdEsc(i.text)}</span></li>`).join("")}</ol>` : ""}
    </section>`;
}

function wbComingHtml(list) {
  const rows = list.map(c => {
    const title = c.kind === "Meeting" && c.id && hasFeature("Meetings") ? `<a href="#meetings/${c.id}">${mdEsc(c.title)}</a>` : mdEsc(c.title);
    return `<li class="wb-kind-${mdEsc(c.kind)}"><span class="wb-when">${wbShort(c.date)}<small>${wbRelative(c.date)}</small></span><span>${c.time ? `<b>${mdEsc(c.time)}</b> ` : ""}${title}</span></li>`;
  }).join("");
  return wbPanel("cal", "Coming up", "", "", rows ? `<ul class="wb-coming">${rows}</ul>`
    : `<p class="md-muted">Nothing in the next six weeks. Your meetings, holidays and project finish dates show here.</p>`);
}

function wbRisksHtml(risks) {
  const n = k => risks.filter(r => r.rating === k).length;
  return wbPanel("warn", "Risks", risks.length ? `${n("Red")} red, ${n("Amber")} amber` : "",
    `<button type="button" class="wb-link" data-wb="risk-new">Add risk</button>`,
    risks.length ? `<div class="wb-list">${risks.map(r => `
      <button type="button" class="wb-item" data-wb-risk="${r.id}">
        <span class="wb-item-top">${wbRatingChip(r.rating)}<b>${mdEsc(r.title)}</b></span>
        ${r.note ? `<span class="wb-note">${mdEsc(r.note)}</span>` : ""}
        ${r.projectName ? `<span class="wb-sub">${mdEsc(r.projectName)}</span>` : ""}
      </button>`).join("")}</div>` : `<p class="md-muted">No open risks. Only you see the ones you add.</p>`);
}

function wbTeamHtml(team) {
  return wbPanel("users", "Team", team.length ? "with tasks from you" : "", "", team.length ? `<div class="wb-list">${team.map(p => `
    <details class="wb-item wb-person"><summary><b>${mdEsc(p.name)}</b><span class="wb-sub">${p.open} open${p.overdue ? ` · <em>${p.overdue} overdue</em>` : ""}${p.pushedBack ? ` · ${p.pushedBack} pushed back` : ""}</span></summary>
      <span class="wb-ask">Ask about</span>
      <ul>${p.ask.map(t => `<li><button type="button" class="md-title" data-md-open="${t.id}">${mdEsc(t.title)}</button>
        <span class="wb-sub">${t.pushedBack ? "pushed back" : t.dueDate ? `${t.overdue ? "<em>overdue</em>, " : ""}due ${wbShort(t.dueDate)}` : "no date"}</span></li>`).join("")}</ul>
      <button type="button" class="wb-link" data-wb-person="${p.userId}">Show all their tasks</button>
    </details>`).join("")}</div>` : `<p class="md-muted">Nobody has an open task from you.</p>`);
}

// Tasks of mine that someone else is doing (suppliers and other departments, mostly), by who has them
function wbWithHtml() {
  const s = mdState.data?.sections || {};
  const groups = new Map();
  [...(s.chase || []), ...(s.withOthers || [])].forEach(t => {
    const who = t.withName || "Someone";
    if (!groups.has(who)) groups.set(who, []);
    groups.get(who).push(t);
  });
  return wbPanel("hand", "With others", groups.size ? "suppliers and other teams" : "", "", groups.size ? `<div class="wb-list">${[...groups].map(([who, tasks]) => `
    <div class="wb-item"><b>${mdEsc(who)}</b><ul>${tasks.map(t => `<li><button type="button" class="md-title" data-md-open="${t.id}">${mdEsc(t.title)}</button>
      <span class="wb-sub">${t.chaseDue ? "<em>chase now</em>" : mdEsc(t.chaseText || "")}</span></li>`).join("")}</ul></div>`).join("")}</div>`
    : `<p class="md-muted">Nothing is with anyone else. Use Hand off on a task when someone else is doing it.</p>`);
}

// ── Focus ────────────────────────────────────────────────────────────────────

function wbEditFocus() {
  const today = mdYmd(new Date()), f = wbState.data?.focus;
  const date = f && f.date >= today ? f.date : today;
  const items = f?.items || [];
  const m = mdModal(`
    <h3>Focus</h3>
    <p class="md-muted">Up to four things that matter most.</p>
    <form class="wb-form">
      <label>For<input type="date" name="date" value="${date}" min="${today}" required /></label>
      ${[0, 1, 2, 3].map(i => `<div class="wb-focus-row">
        <input name="label${i}" maxlength="60" placeholder="Heading" aria-label="Heading ${i + 1}" value="${mdEsc(items[i]?.label || "")}" />
        <input name="text${i}" maxlength="300" placeholder="What to get done" aria-label="Focus ${i + 1}" value="${mdEsc(items[i]?.text || "")}" /></div>`).join("")}
      <div class="md-actions"><button type="submit" class="primary-btn">Save</button><button type="button" class="secondary-btn" data-wb-close>Cancel</button></div>
    </form>`);
  m.firstElementChild.classList.add("wb-modal-mid");
  m.querySelector("[data-wb-close]").onclick = mdCloseModal;
  m.querySelector("form").onsubmit = async e => {
    e.preventDefault();
    const el = e.target.elements;
    const list = [0, 1, 2, 3].map(i => ({ label: el[`label${i}`].value.trim() || null, text: el[`text${i}`].value.trim() }));
    if (list.some(x => x.label && !x.text)) { showToast("Each heading needs something to get done.", "error"); return; }
    try {
      // The strip shows the latest focus, so one moved to an earlier day replaces the later one
      if (f && f.date > el.date.value) await wbPut(`focus/${f.date}`, { items: [] });
      showToast((await wbPut(`focus/${el.date.value}`, { items: list.filter(x => x.text) })).message, "success");
      mdCloseModal();
      await wbLoad();
    } catch (err) { showToast(err.message, "error"); }
  };
}

const wbPut = (path, body, method = "PUT") => apiRequest(`/api/my-work/${path}`, { method, body: JSON.stringify(body) });

// ── Risks ────────────────────────────────────────────────────────────────────

const wbRiskBody = (r, more = {}) => ({ title: r.title, rating: r.rating, projectId: r.projectId, note: r.note, closed: false, ...more });

function wbEditRisk(risk) {
  const projects = mdState.lookups?.projects || [];
  // A risk can be on a project that has since closed: keep it in the list
  const extra = risk?.projectId && !projects.some(p => p.projectId === risk.projectId) ? [{ projectId: risk.projectId, name: risk.projectName || "Closed project" }] : [];
  const m = mdModal(`
    <h3>${risk ? "Edit risk" : "Add risk"}</h3>
    <p class="md-muted">Only you see your risks.</p>
    <form class="wb-form">
      <label>Risk<input name="title" maxlength="200" required value="${mdEsc(risk?.title || "")}" /></label>
      <div class="wb-two">
        <label>Rating<select name="rating">${["Red", "Amber", "Green"].map(r => `<option value="${r}" ${r === (risk?.rating || "Amber") ? "selected" : ""}>${r === "Green" ? "Green (watch)" : r}</option>`).join("")}</select></label>
        <label>Project<select name="projectId"><option value="">General</option>${[...extra, ...projects].map(p =>
          `<option value="${p.projectId}" ${p.projectId === risk?.projectId ? "selected" : ""}>${mdEsc(p.name)}</option>`).join("")}</select></label>
      </div>
      <label>Detail and what you're doing about it<textarea name="note" rows="4" maxlength="2000">${mdEsc(risk?.note || "")}</textarea></label>
      <div class="md-actions"><button type="submit" class="primary-btn">Save</button><button type="button" class="secondary-btn" data-wb-close>Cancel</button>
        ${risk ? `<span class="wb-push"></span><button type="button" class="secondary-btn" data-wb-risk-close>Close risk</button><button type="button" class="secondary-btn danger-btn" data-wb-risk-del>Delete</button>` : ""}</div>
    </form>`);
  m.firstElementChild.classList.add("wb-modal-mid");
  m.querySelector("[data-wb-close]").onclick = mdCloseModal;
  const run = async (what, undo) => {
    try {
      const res = await what();
      mdCloseModal();
      showToast(res.message, "success", undo ? { action: { label: "Undo", run: async () => { try { await undo(); } catch (e) { showToast(e.message, "error"); } wbLoad(); } } } : {});
      await wbLoad();
    } catch (e) { showToast(e.message, "error"); }
  };
  m.querySelector("form").onsubmit = e => {
    e.preventDefault();
    const el = e.target.elements;
    const body = { title: el.title.value, rating: el.rating.value, projectId: Number(el.projectId.value) || null, note: el.note.value, closed: false };
    run(() => risk ? wbPut(`risks/${risk.id}`, body) : wbPut("risks", body, "POST"));
  };
  if (!risk) return;
  m.querySelector("[data-wb-risk-close]").onclick = () => run(() => wbPut(`risks/${risk.id}`, wbRiskBody(risk, { closed: true })), () => wbPut(`risks/${risk.id}`, wbRiskBody(risk)));
  m.querySelector("[data-wb-risk-del]").onclick = () => run(() => apiRequest(`/api/my-work/risks/${risk.id}`, { method: "DELETE" }), () => wbPut("risks", wbRiskBody(risk), "POST"));
}

// ── Diary ────────────────────────────────────────────────────────────────────
// The notes save themselves shortly after typing stops, and on moving day or closing.

async function wbDiary(date = mdYmd(new Date())) {
  const today = mdYmd(new Date());
  if (date > today) date = today;
  if (!document.getElementById("wbDiary")) {
    const m = mdModal(`
      <div id="wbDiary" class="wb-diary">
        <aside><strong>Days</strong><div class="wb-days"></div></aside>
        <div class="wb-diary-main">
          <div class="wb-diary-head">
            <button type="button" class="secondary-btn" data-wbd="-1" aria-label="Previous day">‹</button>
            <h3></h3>
            <button type="button" class="secondary-btn" data-wbd="1" aria-label="Next day">›</button>
            <input type="date" max="${today}" aria-label="Go to a day" />
            <button type="button" class="secondary-btn wb-push" data-wbd="close">Close</button>
          </div>
          <label class="wb-diary-notes">Your notes<textarea rows="6" maxlength="20000" placeholder="How did the day go? Progress, thoughts, things to remember."></textarea></label>
          <p class="wb-sub"><span data-wbd-state>Only you see your diary.</span></p>
          <section class="wt" aria-label="Time"></section>
          <div class="wb-diary-body"></div>
          <section class="wt-month" aria-label="This month"></section>
        </div>
      </div>`);
    m.firstElementChild.classList.add("wb-modal-wide");
    m.pdOnClose = wbDiarySave;   // closing by Escape or a click outside saves too
    m.addEventListener("click", wbDiaryClick);
    m.querySelector("input[type=date]").onchange = e => { if (e.target.value) wbDiary(e.target.value); };
    m.addEventListener("input", wtEdited);
    let timer;
    m.querySelector("textarea").addEventListener("input", () => {
      m.querySelector("[data-wbd-state]").textContent = "Not saved yet…";
      clearTimeout(timer);
      timer = setTimeout(() => { wtDraw(); wbDiarySave(); }, 1200);
    });
  } else {
    // Never leave a day whose notes didn't save
    if (!await wbDiarySave()) return;
  }
  wbState.diaryAsked = date;
  const box = () => document.getElementById("wbDiary");
  try {
    const d = await apiRequest(`/api/my-work/diary/${date}`);
    if (wbState.diaryAsked !== date || !box()) return;   // another day was picked meanwhile
    // The same day again (time was added): keep anything typed meanwhile
    const typed = wbState.diary?.date === date && box().dataset.day === date ? box().querySelector("textarea").value : null;
    wbState.diary = d;
    wbDiaryShow();
    if (typed != null && typed.trim() !== (d.text || "")) { box().querySelector("textarea").value = typed; wtDraw(); wbDiarySave(); }
  } catch (e) { showToast(e.message, "error"); }
}

function wbDiaryShow() {
  const box = document.getElementById("wbDiary"), d = wbState.diary;
  if (!box) return;
  box.dataset.day = d.date;
  box.querySelector("h3").textContent = wbLong(d.date) + (d.date === d.today ? " (today)" : "");
  box.querySelector("input[type=date]").value = d.date;
  box.querySelector('[data-wbd="1"]').disabled = d.date >= d.today;
  const lost = wbState.unsaved[d.date];
  box.querySelector("textarea").value = lost ?? d.text ?? "";
  box.querySelector("[data-wbd-state]").textContent = lost != null ? "These notes didn't save last time. Change something or close to try again."
    : "Only you see your diary. It saves as you type.";
  const list = (title, rows, li) => rows.length ? `<section><strong>${title}</strong><ul>${rows.map(r => `<li>${li(r)}</li>`).join("")}</ul></section>` : "";
  const task = t => `<button type="button" class="md-title" data-md-open="${t.id}">${mdEsc(t.title)}</button>${t.projectName ? ` <span class="wb-sub">${mdEsc(t.projectName)}</span>` : ""}${t.person ? ` <span class="wb-sub">${mdEsc(t.person)}</span>` : ""}`;
  const auto = list("Meetings", d.meetings, m => `<b>${mdEsc(m.time)}</b> ${mdEsc(m.title)}`)
    + list("Tasks finished", d.done, task)
    + list("Task updates and changes", d.updates, u => `<b>${mdEsc(u.title)}</b>: ${mdEsc(u.text)}`)
    + list("Project updates", d.projectUpdates, u => `<b>${mdEsc(u.projectName || "Project")}</b>: ${mdEsc(u.text)}`)
    + list("Tasks added", d.added, task);
  wtDraw();
  box.querySelector(".wt-month").innerHTML = wtMonthHtml(d);
  box.querySelector(".wb-diary-body").innerHTML =
    (d.log.length ? `<section><strong>What happened</strong><ul class="wb-log">${d.log.map((l, i) => `<li>${mdEsc(l)}<button type="button" class="wb-x" data-wbd-line="${i}" aria-label="Remove this line">×</button></li>`).join("")}</ul></section>` : "")
    + (auto || `<p class="md-muted">Nothing recorded in the app for this day yet. Finished tasks, updates and meetings show here by themselves.</p>`);
  box.querySelector(".wb-days").innerHTML = d.days.map(x => `
    <button type="button" data-wbd-day="${x.date}" class="${x.date === d.date ? "active" : ""}">${wbShort(x.date)}
      <small>${[x.notes ? "Notes" : "", x.done ? `${x.done} done` : ""].filter(Boolean).join(" · ")}</small></button>`).join("");
}

// Saves what's in the box if it changed; false if it couldn't. One save at a time, in order.
function wbDiarySave() {
  const area = document.querySelector("#wbDiary textarea"), d = wbState.diary;
  if (!area || !d) return Promise.resolve(true);
  const text = area.value.trim();
  const run = async () => {
    if (text === (d.text || "")) return true;
    const say = t => { const el = document.querySelector("#wbDiary [data-wbd-state]"); if (el && wbState.diary === d) el.textContent = t; };
    try {
      await wbPut(`diary/${d.date}`, { text });
      d.text = text;
      delete wbState.unsaved[d.date];
      say("Saved.");
      return true;
    } catch (e) {
      wbState.unsaved[d.date] = text;
      say("Not saved. Your notes are kept here until you reload the page.");
      showToast(`The diary for ${wbShort(d.date)} didn't save: ${e.message}`, "error", { duration: 20000, action: { label: "Open it", run: () => wbDiary(d.date) } });
      return false;
    }
  };
  return wbState.diarySave = (wbState.diarySave || Promise.resolve()).then(run);
}

async function wbDiaryClick(e) {
  const b = e.target.closest("button");
  if (!b) return;
  const d = wbState.diary;
  if (b.dataset.wbd === "close") { if (await wbDiarySave()) mdCloseModal(); }
  else if (b.dataset.wbd && d) wbDiary(wbShift(d.date, Number(b.dataset.wbd)));
  else if (b.dataset.wbdDay) wbDiary(b.dataset.wbdDay);
  else if ("wbdUpdates" in b.dataset) {
    if (!await wbDiarySave()) return;
    const end = new Date(wbDay(d.date).getFullYear(), wbDay(d.date).getMonth() + 1, 0), last = mdYmd(end);
    mdCloseModal();
    wcOpen({ kind: "progress", period: [`${d.date.slice(0, 7)}-01`, last > d.today ? d.today : last] });
  }
  else if (b.closest("[data-wt-row]")) wtClick(b);
  else if (b.dataset.mdOpen) { if (await wbDiarySave()) { mdCloseModal(); mdOpenTask(Number(b.dataset.mdOpen)); } }
  else if (b.dataset.wbdLine) {
    try {
      const log = d.log.filter((_, i) => i !== Number(b.dataset.wbdLine));
      await wbPut(`diary/${d.date}`, { log });
      const keep = document.querySelector("#wbDiary textarea").value;
      d.log = log;
      wbDiaryShow();
      document.querySelector("#wbDiary textarea").value = keep;
    } catch (err) { showToast(err.message, "error"); }
  }
}

// ── Buttons on the page ──────────────────────────────────────────────────────

function wbBind(page) {
  page.addEventListener("click", e => {
    const b = e.target.closest("[data-wb], [data-wb-risk], [data-wb-person]");
    if (!b) return;
    if (b.dataset.wb === "diary") wbDiary();
    else if (b.dataset.wb === "copilot") wcOpen();
    else if (b.dataset.wb === "focus") wbEditFocus();
    else if (b.dataset.wb === "risk-new") wbEditRisk(null);
    else if (b.dataset.wbRisk) wbEditRisk(wbState.data.risks.find(r => r.id === Number(b.dataset.wbRisk)));
    else if (b.dataset.wbPerson) {
      mdState.view = "assigned";
      mdState.assignedFilter = { personId: b.dataset.wbPerson, status: "" };
      mdLoadAssigned().then(() => document.getElementById("myDayTabs")?.scrollIntoView({ block: "start" }));
    }
  });
}
