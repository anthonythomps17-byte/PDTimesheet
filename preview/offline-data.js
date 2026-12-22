// ============================================================
// OFFLINE COPY: loads your own last known data in place of the made-up data.
// Only in the file that `build.py --offline` writes. There is no data in this script: you paste in
// what the PD MCP server last returned or was sent (Claude writes it out with the prompt below), and it
// is kept in this browser on this computer. mock-api.js uses window.PD_OFFLINE instead of its sample data.
// ============================================================
(() => {
  const KEY = "pd_offline_data";
  const PROMPT = `I need the last known data from my PD platform in one file, so I can look at it while the app is offline.

Use only what is in this chat: what the pd_ tools returned, and what was sent to the app through them. Don't call any tools. Leave out changes that failed or that I never confirmed. If something appears more than once, use the latest. Don't guess: leave out anything you don't have. Leave out costs, budgets in pounds and rates.

Reply with one JSON code block and nothing else, in this shape. Every field except the names and titles is optional. Dates are YYYY-MM-DD, and hours are numbers. In a task's "updates", put its comments and also each change made to it, such as "Status: To do → Blocked", with the date it happened. If a tool was used to make a change, that is the date of the message in this chat.
{"asOf":"date of the newest data","me":"my full name",
"projects":[{"name":"","number":"","manager":"full name","stage":"Concept, Development or Delivery","type":"","status":"","start":"","finish":"","budgetHours":0,"loggedHours":0,"team":[{"person":"full name","hours":0}],"phases":[{"name":"","start":"","finish":""}],"update":{"month":"YYYY-MM","progress":"","planned":"","submitted":true,"date":"when it was written"}}],
"tasks":[{"id":0,"title":"","project":"project name","department":"","workType":"Admin, Training, Reporting or Other","person":"who it's for","givenBy":"","status":"To do, In progress, Blocked, With others or Done","priority":"High, Normal or Low","start":"","due":"","estimate":0,"logged":0,"left":0,"blockedBy":"","with":"","nextChase":"","finishedOn":"","notes":"","meeting":"meeting title","added":"date it was created","updates":[{"date":"","by":"","text":""}]}],
"meetings":[{"title":"","date":"","time":"HH:MM","location":"","project":"","people":["full name"],"issued":true,"decisions":[""],"minutes":""}],
"time":[{"date":"","hours":0,"project":"","department":"","workType":"","notes":""}],
"plan":[{"date":"","from":"HH:MM","to":"HH:MM","task":"task title"}]}`;

  // ── Tidying up what was pasted ───────────────────────────
  const text = v => typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null;
  const num = v => v === null || v === "" || v === undefined || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Number(v);
  const date = v => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(v || ""); if (!m) return null; const d = new Date(+m[1], m[2] - 1, +m[3]); return d.getMonth() === m[2] - 1 ? m[0] : null; };
  const time = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || "") ? v : null;
  const list = v => Array.isArray(v) ? v.filter(x => x !== null && x !== undefined) : [];
  const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
  const pick = (v, map, other) => map[String(v || "").toLowerCase().replace(/[^a-z]/g, "")] || other;

  function read(pasted) {
    const a = pasted.indexOf("{"), b = pasted.lastIndexOf("}");
    if (a < 0 || b < a) throw new Error("There's no data in that. Paste Claude's whole reply, including the part in curly brackets.");
    let data;
    try { data = JSON.parse(pasted.slice(a, b + 1)); }
    catch { throw new Error("That isn't complete. Ask Claude: “Reply again with only the JSON code block.”"); }
    if (!["projects", "tasks", "meetings", "time"].some(k => list(data[k]).length)) throw new Error("There are no projects, tasks, meetings or hours in that.");
    return data;
  }

  // Several chats' worth, oldest first: the newer one wins, and what only the older one had is kept
  function merge(all) {
    const out = { asOf: null, me: null, projects: [], tasks: [], meetings: [], time: [], plan: [] };
    const filled = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ""));
    const into = (to, items, match) => items.filter(x => typeof x === "object").forEach(x => { const old = to.find(y => match(y, x)); if (old) Object.assign(old, filled(x)); else to.push(filled(x)); });
    [...all].sort((a, b) => (date(a.asOf) || "").localeCompare(date(b.asOf) || "")).forEach(d => {
      out.asOf = date(d.asOf) || out.asOf;
      out.me = text(d.me) || out.me;
      into(out.projects, list(d.projects), (a, b) => same(a.name, b.name));
      into(out.tasks, list(d.tasks), (a, b) => a.id && b.id ? a.id === b.id : same(a.title, b.title) && (!a.project || !b.project || same(a.project, b.project)));
      into(out.meetings, list(d.meetings), (a, b) => same(a.title, b.title) && a.date === b.date);
      into(out.time, list(d.time), (a, b) => ["date", "hours", "project", "department", "workType", "notes"].every(k => same(a[k], b[k])));
      const days = new Set(list(d.plan).map(p => p.date));   // a newer plan replaces the days it covers
      out.plan = [...out.plan.filter(p => !days.has(p.date)), ...list(d.plan)];
    });
    return out;
  }

  // The shapes mock-api.js uses, with everyone and everything numbered from 1 (you are person 1)
  function shape(d) {
    const people = [], projects = [], departments = [], phases = [];
    const person = n => { n = text(n); if (!n) return null; if (same(n, "me") || same(n, "you")) return 1;
      let p = people.find(x => same(x.fullName, n)); if (!p && !n.includes(" ")) { const hits = people.filter(x => same(x.fullName.split(" ")[0], n)); if (hits.length === 1) p = hits[0]; }
      if (!p) people.push(p = { userId: people.length + 1, fullName: n }); return p.userId; };
    person(text(d.me) || "My name");
    const project = (n, more) => { n = text(n); if (!n) return null; let p = projects.find(x => same(x.projectName, n));
      if (!p) projects.push(p = { projectId: projects.length + 1, projectCode: "", projectName: n, isActive: true, known: {} }); if (more) p.known = more; return p.projectId; };
    const department = n => { n = text(n); if (!n) return null; let p = departments.find(x => same(x.departmentName, n)); if (!p) departments.push(p = { departmentId: departments.length + 1, departmentName: n, isActive: true }); return p.departmentId; };
    const phase = (projectId, n, more = {}) => { n = text(n); if (!n || !projectId) return null; let p = phases.find(x => x.projectId === projectId && same(x.name, n)); if (!p) phases.push(p = { phaseId: phases.length + 1, projectId, name: n, ...more }); return p.phaseId; };

    // Full names first, so a first name on its own finds the right person
    [...d.projects.flatMap(p => [p.manager, ...list(p.team).map(t => t?.person)]), ...d.tasks.flatMap(t => [t.person, t.givenBy]), ...d.meetings.flatMap(m => list(m.people))].filter(n => text(n)?.includes(" ")).forEach(person);

    d.projects.forEach(p => {
      const id = project(p.name, { manager: person(p.manager), stage: text(p.stage), type: text(p.type), status: text(p.status), start: date(p.start), finish: date(p.finish), budgetHours: num(p.budgetHours), loggedHours: num(p.loggedHours),
        team: list(p.team).filter(t => text(t.person)).map(t => ({ userId: person(t.person), hours: num(t.hours) || 0 })),
        update: p.update && (text(p.update.progress) || text(p.update.planned)) ? { month: /^\d{4}-\d\d$/.test(p.update.month || "") ? p.update.month : (d.asOf || "").slice(0, 7), progress: text(p.update.progress) || "", planned: text(p.update.planned) || "", submitted: !!p.update.submitted, on: date(p.update.date) } : null });
      if (!id) return;
      projects[id - 1].projectCode = text(p.number) || "";
      list(p.phases).forEach(f => phase(id, f.name, { start: date(f.start), end: date(f.finish) }));
    });
    const meetings = d.meetings.filter(m => text(m.title) && date(m.date)).map((m, i) => ({ id: i + 1, title: text(m.title), meetingDate: `${date(m.date)}T${time(m.time) || "00:00"}`, location: text(m.location) || "", projectId: project(m.project),
      status: m.issued ? "Issued" : "Draft", revision: 0, with: [...new Set(list(m.people).map(person).filter(Boolean))], decisions: list(m.decisions).map(text).filter(Boolean), background: "", minutes: text(m.minutes) || "" }));
    const workType = v => pick(v, { admin: "Admin", training: "Training", reporting: "Reporting", other: "Other" }, null);
    const tasks = d.tasks.filter(t => text(t.title)).map(t => {
      const projectId = project(t.project), departmentId = projectId ? null : department(t.department), assigneeId = person(t.person) || 1, givenBy = person(t.givenBy);
      const status = pick(t.status, { inprogress: "InProgress", blocked: "Blocked", withothers: "WithOthers", done: "Done", complete: "Done", completed: "Done", cancelled: "Cancelled" }, "ToDo"), by = givenBy || (assigneeId !== 1 ? 1 : null);
      return { ...(Number.isInteger(t.id) && t.id > 0 ? { id: t.id } : {}), title: text(t.title), projectId, phaseId: phase(projectId, t.phase), departmentId, workType: projectId || departmentId ? null : workType(t.workType), assigneeId, assignedById: by && by !== assigneeId ? by : null, accepted: by && by !== assigneeId ? true : null,
        source: by && by !== assigneeId ? "Assigned" : "Manual", status, priority: pick(t.priority, { high: "High", low: "Low" }, "Normal"), startDate: date(t.start), dueDate: date(t.due), estHours: num(t.estimate), remainingHours: num(t.left), loggedElsewhere: num(t.logged) || 0,
        blockedReason: status === "Blocked" ? text(t.blockedBy) || "No reason given" : null, withName: text(t.with), nextChaseDate: date(t.nextChase), notes: text(t.notes),
        completedAt: status === "Done" ? `${date(t.finishedOn) || d.asOf || "2000-01-01"}T12:00:00` : null, createdAt: `${date(t.added) || d.asOf || "2000-01-01"}T08:00:00`, addedUnknown: !date(t.added), updatedAt: `${d.asOf || "2000-01-01"}T08:00:00`,
        meetingId: meetings.find(m => same(m.title, t.meeting))?.id || null, said: list(t.updates).filter(u => text(u.text)).map(u => ({ text: text(u.text), createdAt: `${date(u.date) || d.asOf || "2000-01-01"}T12:00:00`, userName: people[(person(u.by) || 1) - 1].fullName })) };
    });
    const entries = d.time.filter(e => date(e.date) && num(e.hours)).map(e => { const projectId = project(e.project), departmentId = projectId ? null : department(e.department);
      return { entryDate: date(e.date), hours: num(e.hours), notes: text(e.notes) || "", projectId, departmentId, taskId: null, workType: projectId ? "Project" : departmentId ? "DepartmentSupport" : workType(e.workType) || "Other" }; });
    const plan = d.plan.filter(p => date(p.date) && time(p.from) && time(p.to) && p.from < p.to).map(p => ({ day: date(p.date), from: p.from, to: p.to, task: tasks.findIndex(t => same(t.title, p.task)) })).filter(p => p.task >= 0);
    if (!departments.length) department("Process Development");
    return { asOf: d.asOf, people, projects, departments, phases, meetings, tasks, entries, plan };
  }

  // ── Keeping it, and the box for loading it ───────────────
  let store = null, kept = [];
  try { store = window.localStorage; kept = JSON.parse(store.getItem(KEY) || "[]"); } catch { /* storage is off, or was changed by hand */ }
  if (!Array.isArray(kept)) kept = [];
  if (!kept.length && window.PD_DATA) kept = [window.PD_DATA];
  let problem = "";
  try { window.PD_OFFLINE = shape(merge(kept)); }
  catch (e) { console.error(e); problem = "The data kept here couldn't be read. Clear it and load it again."; window.PD_OFFLINE = shape(merge([])); }
  window.PD_OFFLINE.empty = !kept.length;

  // What isn't in the MCP server's answers has no page here, rather than a page of noughts
  const css = document.createElement("style");
  css.textContent = `[data-page="dashboard"],[data-page="me"],[data-page="teamOverview"],[data-page="holidays"],[data-page="costs"],[data-page="overtimeAdmin"],[data-page="admin"]{display:none!important}
    .project-summary-card:nth-child(n+3),.project-grid .risk-pill,.project-progress-wrap + .project-progress-wrap,.project-card-metrics > span:nth-child(2){display:none!important}   /* costs, and the risk worked out from them */
    [data-wc-tick="costs"],[data-wc-tick="team"],[data-wc-ask="2"],[data-wc-ask="3"]{display:none!important}   /* Copilot: no costs or team workload to send */
    #offLoad{position:fixed;inset:0;z-index:99999;overflow:auto;background:var(--bg);padding:24px 16px} #offLoad[hidden]{display:none}
    #offLoad>div{max-width:760px;margin:0 auto;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:24px;display:grid;gap:14px}
    #offLoad h1{font-size:22px;margin:0} #offLoad h2{font-size:15px;margin:8px 0 0} #offLoad p{margin:0} #offLoad textarea{width:100%;font:12px var(--mono)} #offLoad .row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    #offLoad .bad{color:var(--red-dark)} #offOpen{position:fixed;right:16px;bottom:16px;z-index:900;box-shadow:var(--shadow)}`;
  document.head.appendChild(css);

  addEventListener("DOMContentLoaded", () => {
    const box = document.createElement("div");
    box.id = "offLoad";
    box.hidden = !window.PD_OFFLINE.empty && !problem;
    box.innerHTML = `<div role="dialog" aria-labelledby="offTitle"><h1 id="offTitle">PD app, offline copy</h1>
      <p>This is the app without its server. It has no data in it until you load what the PD MCP server last gave Claude, or was sent.</p>
      <h2>1. Get the data from Claude</h2>
      <p>Open the Claude chat where you used the PD tools, and paste this in. If you used them in several chats, do each one: they're combined here, and the newest wins.</p>
      <textarea id="offPrompt" rows="6" readonly aria-label="Prompt for Claude"></textarea>
      <div class="row"><button type="button" class="secondary-btn" data-off="copy">Copy the prompt</button><span data-off-copied role="status"></span></div>
      <h2>2. Paste Claude's reply here</h2>
      <textarea id="offReply" rows="8" spellcheck="false" aria-label="Claude's reply"></textarea>
      <p>or choose a file you saved it in: <input type="file" id="offFile" accept=".json,.txt,application/json,text/plain" /></p>
      <p class="bad" data-off-problem role="alert"></p>
      <div class="row"><button type="button" class="primary-btn" data-off="load">Load it</button>${kept.length ? `<button type="button" class="secondary-btn" data-off="close">Back to the app</button><button type="button" class="secondary-btn" data-off="save">Save all of it as a file</button><button type="button" class="secondary-btn" data-off="clear">Clear the data</button>` : ""}</div>
      <p>The data stays in this browser on this computer. Nothing is sent anywhere, and changes you make in this copy are lost when you close or reload it. Hours the data didn't have show as 0. Costs, holidays and overtime aren't in this copy.</p></div>`;
    document.body.appendChild(box);
    const open = document.createElement("button");
    open.id = "offOpen"; open.type = "button"; open.className = "secondary-btn"; open.textContent = "Load data";
    open.onclick = () => { box.hidden = false; };
    document.body.appendChild(open);
    const $ = s => box.querySelector(s), bad = m => { $("[data-off-problem]").textContent = m; };
    $("#offPrompt").value = PROMPT;
    bad(problem);
    const keep = next => { try { if (next.length) store.setItem(KEY, JSON.stringify(next)); else store.removeItem(KEY); } catch { return bad("This browser won't keep the data. Open the file in Edge or Chrome, not in a preview."); } location.reload(); };
    $("#offFile").onchange = async e => { const f = e.target.files[0]; if (f) $("#offReply").value = await f.text(); };
    box.addEventListener("click", async e => {
      const what = e.target.closest("[data-off]")?.dataset.off;
      if (what === "close") box.hidden = true;
      else if (what === "copy") {
        let ok = true;
        try { await navigator.clipboard.writeText(PROMPT); } catch { $("#offPrompt").select(); ok = document.execCommand("copy"); }
        $("[data-off-copied]").textContent = ok ? "Copied." : "Press Ctrl+C now.";
      } else if (what === "load") { try { const d = read($("#offReply").value); shape(merge([...kept, d])); keep([...kept, d]); } catch (err) { bad(err.message); } }
      else if (what === "clear") { if (confirm("Clear the data from this browser?")) keep([]); }
      else if (what === "save") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(merge(kept), null, 1)], { type: "application/json" })); a.download = "pd-last-known-data.json"; a.click(); }
    });
  });
})();
