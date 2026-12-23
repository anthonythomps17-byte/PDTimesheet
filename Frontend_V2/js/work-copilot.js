// ============================================================
// MY WORK › COPILOT (Copilot feature) — a copy-and-paste round trip with Microsoft Copilot, with no
// connection between the two. A daily reply can also hold the day's time (for the timesheet), and a
// monthly one the update for each project. 1: the page writes out your facts and what to ask, you read it and copy
// it. 2: you paste Copilot's reply back and tick the changes you want; nothing changes until then.
// 3: a report is laid out so it pastes into an email. Everyone is called by their initials.
// Timesheets, project detail, costs and team workload are added only when ticked, and costs and team
// only for managers (the server checks). Anyone else gets only their own tasks, hours and projects (and, for the monthly project updates, others' tasks on projects they lead). Hourly rates and pay are never included (CopilotFacts.cs).
// ============================================================

const wcState = { tab: "out", kind: "daily", codes: new Map(), packKey: "", reply: "", plan: null, report: "" };

const WC_KINDS = [["daily", "Daily round-up (suggests updates)"], ["weekly", "Weekly report"], ["monthly", "Monthly report"], ["progress", "Monthly project updates (saves to the app)"], ["project", "Project summary"], ["one", "1:1 brief"], ["ask", "Ask a question"]];

// What can be ticked: [key, label, the server's name for it (none: always sent), managers only]
const WC_TICKS = [["diary", "Diary notes"], ["timesheets", "Timesheet hours", "timesheets"], ["notes", "Timesheet notes", "timesheets"], ["detail", "Project hours, phases and decisions", "projects"],
  ["costs", "Costs", "costs", true], ["team", "Team workload", "team", true]];
// Ticked to begin with, for each kind
const WC_START = { daily: ["diary", "team"], weekly: ["team"], monthly: ["team"], progress: ["diary", "timesheets", "notes"], one: ["team"], project: ["detail", "team"], ask: ["timesheets", "detail", "team"] };

// Ready-made questions: [button, question, what it needs ticked, true for managers only or false for everyone else]
const WC_QUESTIONS = [
  ["What will overrun?", "Which projects are likely to finish late or go over their hours, and why? Put the most urgent first and suggest one action for each. Include anyone who is overbooked.", ["detail", "team"], true],
  ["Where did my time go?", "Where did my time go in this period, how does it compare with the period before, and what stands out?", ["timesheets", "notes"]],
  ["What are we spending?", "Which projects are close to or over their cost budget, what was spent in this period and with whom, and what should I look into?", ["detail", "costs"], true],
  ["Who has room?", "Who is overloaded and who has room over the coming weeks? Suggest what could move, and say what you would need to know first.", ["team", "detail"], true],
  ["Am I on track?", "Am I likely to finish my work late or go over my planned hours, and what should I do first?", ["timesheets", "detail"], false]];

const WC_AUDIENCE = [["", "As it's written"], ["my manager", "My manager"], ["senior managers who don't know the detail", "Senior managers"], ["my team", "My team"], ["people outside the department", "Other departments"], ["me only", "Just me"]];
const WC_LENGTH = [["", "As it's written"], ["Keep it to five or six lines.", "A few lines"], ["Keep it to one page.", "One page"], ["Go into detail, project by project.", "Detailed"]];

const WC_RAG_RULE = "Use the RAG given in the facts. ";
const WC_ASK = {
  daily: `Below are my notes and what changed in my work today. Suggest updates to keep my task board current.

Rules:
- Use only the facts below. Do not guess. Put anything unclear in "questions".
- Lines that start "Note:" are background. Never create an action from them.
- Only suggest a change where something has really changed. Keep each text short and factual, in UK English.
- Refer to people by the initials given.
- Use project, action and risk names exactly as written below.
- Time: where my notes say how long something took and it isn't under "My timesheet" already, give it as a "time" line, in quarter hours. Never guess hours: if my notes describe work but not how long it took, ask in "questions". "total" is the whole day: the hours on my timesheet plus your lines.

Reply with one JSON code block and nothing else, in this shape. Leave out any kind of change you do not need:
{"questions":["..."],"changes":[
{"type":"project","name":"exact name","set":{"progress":"what has moved on","planned":"what is next"}},
{"type":"action","name":"exact title","set":{"update":"the latest on it"}},
{"type":"new action","name":"what to do","set":{"priority":"high, normal or low","due":"YYYY-MM-DD","person":"initials","project":"exact name"}},
{"type":"risk","name":"exact title","set":{"note":"...","rag":"Red, Amber or Green"}},
{"type":"new risk","name":"title","set":{"note":"...","rag":"Red, Amber or Green","project":"exact name"}},
{"type":"time","date":"YYYY-MM-DD","lines":[{"hours":1.5,"project":"exact name","note":"what was done"},{"hours":0.5,"work":"one from the list below","note":"..."}],"total":7.5},
{"type":"diary","lines":["what happened today"]},
{"type":"focus","items":[{"label":"short heading","text":"what to focus on next working day"}]}
]}
Give at most 4 focus items.`,
  weekly: `Write my one-page weekly engineering report for my manager, using only the facts below.

Reply with the report in one Markdown code block, in exactly this layout:
Please see the engineering update for week NN (dates) below.
## Headlines
(4 bullets, each starting with a **short bold heading:**)
## Projects
(table with the columns Project | Lead | RAG | This week. ${WC_RAG_RULE})
## Health, safety and compliance
(bullets)
## People
(bullets)
## Top risks
(two lines only: **Red:** items separated by · and **Amber:** items separated by ·)
## Priorities next week
(numbered list, 5 at most)

Rules: write in the first person, in plain UK English, and refer to people by initials. Include only projects with news this period. Health, safety and compliance is only for safety, audits and regulatory work. People is only for recruitment, training, absence and staffing. Write "Nothing to report" if a section is empty. Add no greeting and no sign-off. Do not guess. After the code block, list anything missing or inconsistent under the heading "Check before sending".`,
  monthly: `Write my monthly engineering update for the wider management team, using only the facts below.

Reply with the report in one Markdown code block, using ## headings in this order: Summary, Projects (table with the columns Project | Lead | RAG | This month. ${WC_RAG_RULE}), Health and safety, Services and utilities, Maintenance and reliability, Top risks (two lines only: **Red:** and **Amber:**), Next month (numbered). Use short bullets elsewhere.

Rules: write in plain UK English and refer to people by initials. Write "Nothing to report" if a section is empty. Add no greeting and no sign-off. Do not guess. After the code block, list any gaps under the heading "Check before sending".`,
  progress: `Below are my diary, finished actions and timesheet for {MONTH}. Write the {MONTH} update for each project, to save in our project app, and say what is outstanding for {NEXT}.

Rules:
- Use only the facts below. Do not guess. Put anything unclear or missing in "questions".
- Lines that start "Note:" are background. The diary is private and other people read these updates: leave out personal remarks and comments about people.
- Give one "project update" for each project under "Projects" that has news. Leave the others out.
- "progress": what was completed or moved on in {MONTH}, finished actions first, the team's as well as mine. If an update is already written, build on it, because yours replaces it.
- "planned": what is outstanding for {NEXT}: open, overdue and blocked actions, the team's as well as mine, anything planned that did not happen, and next steps my diary mentions. Start anything that is your own idea with "Suggested:".
- A project marked "now COMPLETE" needs an update too: say it is complete and sum up what was delivered. For "planned", give only handover or snagging the facts mention, or leave it out. Do not add a new action for it.
- Add a "new action" for outstanding work that has no open action yet, 6 at most.
- Plain UK English, short sentences, people by the initials given. Use project names exactly as written below.

Reply with one JSON code block and nothing else, in this shape:
{"questions":["..."],"changes":[
{"type":"project update","month":"{YM}","name":"exact name","set":{"progress":"what was completed","planned":"what is outstanding"}},
{"type":"new action","name":"what to do","set":{"priority":"high, normal or low","due":"YYYY-MM-DD","project":"exact name"}}
]}`,
  one: `Prepare a one-page brief for my 1:1 with the person named below, using only the facts below.

Cover: progress since last time, overdue or stuck actions, projects they lead, and up to 6 good questions to ask. Plain UK English. Do not judge performance or guess.`,
  project: `Write a one-page status summary of the project named below, using only the facts below.

Cover: overall status and why, progress, issues and risks, next steps with owner and date, and decisions needed. Plain UK English. List any gaps at the end.`,
  ask: `Answer the question below, using only the facts below.

Give the answer first, then the figures behind it. Use a table where it helps. Plain UK English. Refer to people by initials. Do not guess: say what is missing if the facts can't answer it.`
};
// Added to the request when that box is ticked, so the figures are read the right way
const WC_READ = {
  timesheets: "Timesheet hours are hours booked. The period before is the same number of days just before this one.",
  detail: "Forecast hours are hours booked plus hours left on open tasks, so a project with few tasks can be under-forecast.",
  costs: "Costs are in pounds, from the cost ledger: purchases, not people's time. Copy figures exactly and never estimate one.",
  team: "Team workload is planned hours against the hours each person has. Do not guess why someone has fewer hours, and do not judge anyone's performance."
};

// The app finds these itself (wcFound), so they don't depend on Copilot spotting them in the figures
const WC_FOUND = "Risks worked out by the app";
const wcFoundRule = kind => kind === "daily"
  ? `For each line under "${WC_FOUND}" that isn't already under "Open risks", suggest a "new risk" with exactly that title and rating, and the figures as its note. This applies even if nothing else has changed.`
  : `Treat every line under "${WC_FOUND}" as a real risk, as well as those under "Open risks". ${["weekly", "monthly"].includes(kind) ? "Put each one in Top risks, by its rating" : "Mention each one that bears on this, with its figures"}, and don't leave one out for being missing from "Open risks".`;

// ── Dates and names ──────────────────────────────────────────────────────────

// Weekly: the seven days to the latest Thursday (today, on a Thursday). Monthly: this month, or last month up to the 10th.
function wcPeriod(kind, today) {
  const d = wbDay(today);
  if (kind === "daily") return [today, today];
  if (kind === "weekly") { const to = wbShift(today, -((d.getDay() + 3) % 7)); return [wbShift(to, -6), to]; }
  if (kind === "monthly" || kind === "progress") {
    const m = d.getMonth() - (d.getDate() <= 10 ? 1 : 0);
    const last = mdYmd(new Date(d.getFullYear(), m + 1, 0));
    return [mdYmd(new Date(d.getFullYear(), m, 1)), last > today ? today : last];
  }
  return [wbShift(today, -30), today];
}

function wcWeekNo(ymd) {   // ISO week
  const d = wbDay(ymd);
  d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7);
  const jan4 = new Date(d.getFullYear(), 0, 4);
  return 1 + Math.round(((d - jan4) / 864e5 - 3 + (jan4.getDay() + 6) % 7) / 7);
}

const wcMonth = (ym, plus = 0) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + plus, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

// Initials for everyone, each different: "SS", and "SSa" when two people would share it
function wcCodes(names) {
  const codes = new Map(), taken = new Set();
  [...new Set(names.filter(Boolean))].sort().forEach(name => {
    const words = name.trim().split(/\s+/), last = words[words.length - 1];
    let code = "", n = 1;
    do {
      code = words.length > 1 ? (words[0][0] + last.slice(0, n)) : name.slice(0, n + 1);
      if (n > last.length) code += n;
      n++;
    } while (taken.has(code.toLowerCase()));
    code = code[0].toUpperCase() + (code[1] || "").toUpperCase() + code.slice(2);
    taken.add(code.toLowerCase());
    codes.set(name, code);
  });
  return codes;
}

// Full names of people here become initials wherever they appear, notes included
function wcAnon(text, codes) {
  [...codes].sort((a, b) => b[0].length - a[0].length).forEach(([name, code]) => {
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu"), code);
  });
  return text;
}

// The app has no RAG for a project, so this is worked out from your risks and its finish date
function wcRag(p, risks) {
  const mine = risks.filter(r => r.projectId === p.projectId);
  return mine.some(r => r.rating === "Red") ? "Red" : p.finishPassed || mine.some(r => r.rating === "Amber") ? "Amber" : "Green";
}

// ── The facts, as text ───────────────────────────────────────────────────────

const wcHrs = h => `${Number(h || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 })}h`;
const wcGbp = n => `${n < 0 ? "-" : ""}\u00a3${Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const wcSpend = s => `${wcGbp(s.total)}${s.lines ? ` (CAPEX ${wcGbp(s.capex)}, OPEX ${wcGbp(s.opex)}; ${s.lines} ${s.lines === 1 ? "line" : "lines"})` : ""}`;

// People with more planned than they have hours for, and projects over their hours or cost budget, from what's ticked.
// Over budget already is Red, as on the Projects page; overbooked, or heading over, is Amber.
function wcFound(f, on, code) {
  const more = f.more || {}, red = [], amber = [];
  if (on.has("team")) (more.team || []).map(t => {
    const over = t.weeks.filter(w => w.over), short = w => w.planned - w.available;
    return { t, over, most: over.reduce((a, w) => !a || short(w) > short(a) ? w : a, null), total: over.reduce((n, w) => n + short(w), 0) };
  }).filter(x => x.over.length).sort((a, b) => b.total - a.total).forEach(({ t, over, most, total }) =>
    amber.push(`- ${code(t.person)} is overbooked [Amber]: ${over.length} of the next ${t.weeks.length} weeks, ${wcHrs(total)} too much in all. Weeks starting ${over.map(w => w.week).join(", ")}. Worst is ${most.week}: ${wcHrs(most.planned)} planned, ${wcHrs(most.available)} available`));
  f.projects.forEach(p => {
    const d = on.has("detail") && more.projects?.find(x => x.projectId === p.projectId), c = on.has("costs") && more.costs?.projects.find(x => x.projectId === p.projectId);
    if (d && d.budgetHours > 0 && d.forecastHours > d.budgetHours) {
      const now = d.bookedHours > d.budgetHours;
      (now ? red : amber).push(`- ${d.mine ? `${code(f.me)} is ${now ? "over" : "heading over"} their planned hours on ${p.name}` : `${p.name} is ${now ? "over" : "heading over"} its hours budget`} [${now ? "Red" : "Amber"}]: ${wcHrs(d.bookedHours)} booked, forecast ${wcHrs(d.forecastHours)}, ${d.mine ? "planned" : "budget"} ${wcHrs(d.budgetHours)}`);
    }
    if (c && c.budget > 0 && c.spent > c.budget) red.push(`- ${p.name} is over its cost budget [Red]: ${wcGbp(c.spent)} spent, budget ${wcGbp(c.budget)}`);
  });
  return [...red, ...amber];
}

// on: what's ticked. The rest is what the user typed or picked.
function wcPack(kind, f, { on, subject, question, audience, length, extra }) {
  const more = f.more || {}, diary = on.has("diary");
  const code = n => wcState.codes.get(n) || n || "?";
  const one = s => String(s ?? "").trim().replace(/\s*\n\s*/g, " / ");
  const found = wcFound(f, on, code), got = { team: more.team, costs: more.costs };
  const reading = Object.keys(WC_READ).filter(k => on.has(k) && (!(k in got) || got[k])).map(k => `- ${WC_READ[k]}`);
  if (found.length) reading.unshift(`- ${wcFoundRule(kind)}`);
  const wants = kind === "daily" ? [] : [audience && `- Write it for ${audience}.`, length && `- ${length}`].filter(Boolean);
  const also = [...reading, ...wants, ...(extra ? [`- ${one(extra)}`] : [])];
  const month = f.to.slice(0, 7);
  const out = [WC_ASK[kind].replaceAll("{MONTH}", wcMonth(month)).replaceAll("{NEXT}", wcMonth(month, 1)).replaceAll("{YM}", month), ...(kind === "ask" ? ["", `Question: ${one(question) || "(type your question above)"}`] : []), ...(also.length ? ["", "Also:", ...also] : []), "", "--- FACTS ---",
    `Today: ${f.today}. Period: ${f.from} to ${f.to}${kind === "weekly" ? ` (week ${wcWeekNo(f.to)})` : ""}. My initials: ${code(f.me)}.`];
  if (kind === "one") out.push(`Person: ${code(f.person)}`);
  if (kind === "project") out.push(`Project: ${subject}`);
  const section = (title, lines) => { if (lines.length) out.push("", `## ${title}`, ...lines); };

  section(WC_FOUND, found);

  const statuses = { InProgress: "in progress", Blocked: "blocked", WithOthers: "with others" };
  const task = t => `- ${one(t.title)} [${[code(t.person || f.me), t.projectName, t.status !== "Done" && t.priority !== "Normal" ? `${t.priority.toLowerCase()} priority` : null, statuses[t.status],
    t.doneOn ? `done ${t.doneOn}` : t.dueDate ? `${t.overdue ? "OVERDUE, " : ""}due ${t.dueDate}` : null].filter(Boolean).join("; ")}]`
    + (t.blockedReason ? ` Blocked by: ${one(t.blockedReason)}` : "") + (t.with ? ` With: ${one(t.with)}${t.chase ? `, next chase ${t.chase}` : ""}` : "")
    + t.updates.map(u => `\n  - Update ${u.date} (${code(u.by)}): ${one(u.text)}`).join("");
  const changed = t => t.doneOn || t.added || t.updates.length;
  const words = f.diary.map(d => `${d.text || ""} ${d.log.join(" ")}`).join(" ").toLowerCase();
  const news = p => (kind === "progress" && (p.finished || [...f.teamDone, ...f.teamOpen].some(t => t.projectName === p.name))) || p.hours > 0 || p.update?.changed || f.tasks.some(t => t.projectName === p.name && changed(t)) || (diary && words.includes(p.name.toLowerCase()));
  const project = p => `- ${p.name} [${[p.lead ? `lead ${code(p.lead)}` : null, p.finished ? "now COMPLETE" : `RAG ${wcRag(p, f.risks)}`, p.stage, p.finish ? `finish ${p.finish}${p.finishPassed ? ", PASSED" : ""}` : null].filter(Boolean).join("; ")}]`
    + (kind === "progress" ? monthly(p) : p.update ? `\n  - ${p.update.month} update${p.update.changed ? " (written or changed in this period)" : ""}: ${one(p.update.progress) || "none"}${p.update.planned ? `\n  - Planned next: ${one(p.update.planned)}` : ""}` : "")
    + (on.has("detail") ? detail(p) : "") + (on.has("costs") ? cost(p) : "");
  // This month's update if there is one, and what the last one said would happen
  const monthly = p => {
    const now = p.updates.find(u => u.month === month), last = p.updates.find(u => u.month < month);
    return (now ? `\n  - ${now.month} update already written: ${one(now.progress) || "none"}${now.planned ? `\n  - Planned next in it: ${one(now.planned)}` : ""}` : "")
      + (last?.planned ? `\n  - Planned in the ${last.month} update: ${one(last.planned)}` : "");
  };
  const of = (list, p) => (list || []).find(x => x.projectId === p.projectId);
  const detail = p => {
    const d = of(more.projects, p);
    if (!d) return "";
    const over = d.budgetHours > 0 && d.forecastHours > d.budgetHours ? `, OVER by ${wcHrs(d.forecastHours - d.budgetHours)}` : "";
    return `\n  - Dates: ${d.start || "no start"} to ${d.target || "no finish date"}`
      + `\n  - ${d.mine ? "My hours" : "Hours"}: ${wcHrs(d.bookedHours)} booked${d.mine ? "" : " by everyone"}, ${d.budgetHours > 0 ? `${d.mine ? "planned" : "budget"} ${wcHrs(d.budgetHours)}` : d.mine ? "none planned for me" : "no hours budget set"}; ${wcHrs(d.hoursLeft)} left on ${d.mine ? "my " : ""}open tasks; forecast ${wcHrs(d.forecastHours)}${over}`
      + d.phases.map(x => `\n  - Phase ${one(x.name)}: ${x.start || "?"} to ${x.end || "?"}${!x.end || !x.start ? "" : x.end < f.today ? " (end date passed)" : x.start > f.today ? "" : " (now)"}`).join("")
      + d.decisions.map(x => `\n  - Decided ${x.date}: ${one(x.text)}`).join("");
  };
  const cost = p => {
    const c = of(more.costs?.projects, p);
    if (!c) return "";
    return `\n  - Cost: ${wcGbp(c.spent)} spent to date, ${c.budget > 0 ? `budget ${wcGbp(c.budget)} (${Math.round(c.spent / c.budget * 100)}% used${c.spent > c.budget ? `, OVER by ${wcGbp(c.spent - c.budget)}` : ""})` : "no cost budget set"}`
      + `\n  - Spent this period: ${wcSpend(c.period)}${suppliers(c.period)}`;
  };
  const suppliers = s => s.suppliers.length ? `. Most with: ${s.suppliers.map(x => `${one(x.name)} ${wcGbp(x.amount)}`).join(", ")}` : "";

  const quiet = ["daily", "progress"].includes(kind) && !on.has("detail") && !on.has("costs");   // only what changed
  const shown = quiet ? f.projects.filter(news) : f.projects;
  section("Projects", shown.map(project));
  if (quiet) section("Other project names (no change in this period)", f.projects.filter(p => !news(p)).map(p => `- ${p.name}`));
  if (kind === "daily") {
    // A project mentioned in the diary that isn't one of mine can still have time put to it
    const options = wtOptions(), mine = new Set(f.projects.map(p => p.name));
    const named = [...new Set(f.diary.flatMap(d => wtFind([d.text, ...d.log].join("\n"), options)).map(x => options.find(o => o.value === x.value)).filter(o => o?.value[0] === "p" && !mine.has(o.label)).map(o => o.label))];
    section("Other projects my notes may mean, for time only", named.map(n => `- ${n}`));
    section("My timesheet", [...new Set([f.to, ...f.logged.map(l => l.date)])].sort().flatMap(date => {
      const lines = f.logged.filter(l => l.date === date);
      return [`- ${date}, total so far ${wcHrs(wtSum(lines))}`, ...lines.map(l => `  - ${one(l.what)}, ${wcHrs(l.hours)}${l.notes ? `: ${one(l.notes)}` : ""}`)];
    }));
    section('"work" for time that isn\'t on a project', [`- ${options.filter(o => o.value[0] !== "p").map(o => o.label).join("; ")}`]);
  }
  if (on.has("costs") && more.costs?.elsewhere?.lines) section("Spending this period not on these projects", [`- ${wcSpend(more.costs.elsewhere)}${suppliers(more.costs.elsewhere)}`]);
  const ts = more.timesheets;
  if (ts && (on.has("timesheets") || on.has("notes"))) {
    const whose = ts.everyone ? "Everyone's hours on this project" : kind === "one" ? "Their timesheet" : "My timesheet";
    if (on.has("timesheets")) section(`${whose}, ${f.from} to ${f.to}`, [`- Total: ${wcHrs(ts.total)} (period before, ${ts.before} to ${ts.beforeTo}: ${wcHrs(ts.totalBefore)})`,
      ...ts.lines.map(l => `- ${one(l.what)}: ${wcHrs(l.hours)} (before: ${wcHrs(l.before)})`), ...(ts.people || []).map(x => `- ${code(x.person)}: ${wcHrs(x.hours)}`)]);
    if (on.has("notes")) section("Timesheet notes", [...ts.notes.map(n => `- ${n.date}${n.person ? ` ${code(n.person)}` : ""}, ${one(n.what)}, ${wcHrs(n.hours)}: ${one(n.text)}`),
      ...(ts.notesLeftOut ? [`- (${ts.notesLeftOut} earlier notes left out)`] : [])]);
  }
  if (on.has("team")) section("Team workload", (more.team || []).map(t => `- ${code(t.person)}: ${wcHrs(t.booked)} booked this period, ${wcHrs(t.onProjects)} of it on projects`
    + `\n  - Planned / available by week: ${t.weeks.map(w => `${w.week} ${wcHrs(w.planned)} / ${wcHrs(w.available)}${w.over ? " OVER" : ""}`).join("; ")}`
    + (t.work.length ? `\n  - Project work planned in those weeks: ${t.work.map(w => `${one(w.name)} ${wcHrs(w.hours)}`).join(", ")}` : "")));
  section("Actions finished", f.tasks.filter(t => t.doneOn).map(task));
  if (kind === "progress") section("Actions finished by others on projects I report on", f.teamDone.map(t => `- ${one(t.title)} [${[t.person && code(t.person), t.projectName, `done ${t.doneOn}`].filter(Boolean).join("; ")}]`));
  const open = f.tasks.filter(t => !t.doneOn);
  // Written as mine are, without the notes: those aren't sent
  if (kind === "progress") section("Open actions with others on projects I report on", f.teamOpen.map(t => task({ ...t, person: t.person || "Nobody yet", updates: [] })));
  section("Open actions added or updated", open.filter(changed).map(task));
  const soon = wbShift(f.to, 7);
  section("Other open actions", open.filter(t => !changed(t) && (["one", "project", "ask", "progress"].includes(kind) || t.status !== "ToDo" || (t.dueDate && t.dueDate <= soon))).map(task));
  section("Open risks", f.risks.map(r => `- ${one(r.title)} [${r.rating}${r.projectName ? `; ${r.projectName}` : ""}]${r.note ? `: ${one(r.note)}` : ""}`));
  section("Coming up", f.comingUp.map(c => `- ${c.date}${c.time ? ` ${c.time}` : ""} ${one(c.title)}`));
  if (diary) section("Diary", f.diary.flatMap(d => [
    ...(d.text ? [`- ${d.date} my notes: ${d.text.split("\n").map(x => x.trim()).filter(Boolean).join("\n    ")}`] : []),
    ...d.log.map(l => `- ${d.date}: ${one(l)}`)]));
  return wcAnon(out.join("\n"), wcState.codes);
}

// ── Reading the reply ────────────────────────────────────────────────────────

function wcReadReply(text) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("No suggestions found. Paste the whole reply, including the part in curly brackets.");
  const raw = text.slice(a, b + 1);
  try { return JSON.parse(raw); } catch { /* tidy up what copying often changes */ }
  try { return JSON.parse(raw.replace(/[\u201C\u201D]/g, '"').replace(/\u00A0/g, " ").replace(/,\s*([}\]])/g, "$1")); }
  catch { throw new Error(`The reply isn't in the right format. Ask Copilot: "Reply again with only the JSON code block."`); }
}

const WC_TIME_DAYS = 60;   // how far back a reply can put time
const WC_FACT_DAYS = 100;
const wcStr = v => typeof v === "string" && v.trim() ? v.trim() : null;
const wcSame = (a, b) => String(a || "").trim().replace(/\s+/g, " ").toLowerCase() === String(b || "").trim().replace(/\s+/g, " ").toLowerCase();
const wcRating = v => ({ R: "Red", A: "Amber", G: "Green" })[String(v || "").trim().charAt(0).toUpperCase()] || null;
const wcIsDate = v => /^\d{4}-\d\d-\d\d$/.test(v || "") && mdYmd(wbDay(v)) === v;

// Copilot's JSON as a list to tick: { title, was, now, run } or { title, skip: why }. f: today's facts, fetched
// again when the reply is checked, so suggestions are compared with what's there now.
function wcPlan(reply, f, codes) {
  const out = [], skip = (title, why) => out.push({ title, skip: why });
  const today = f.today, lookups = mdState.lookups || {};
  const byCode = c => [...codes].find(([name, code]) => wcSame(code, c) || wcSame(name, c))?.[0];
  // Copilot saw names as initials, so compare titles the same way
  const seen = s => wcAnon(s, codes);
  const match = (list, key, name) => { const hits = list.filter(x => wcSame(x[key], name) || wcSame(seen(x[key]), name)); return hits.length === 1 ? hits[0] : hits.length ? "several" : null; };
  const left = [...f.logged];   // timesheet lines a suggestion hasn't been matched with yet
  const post = (path, body, method = "POST") => apiRequest(path, { method, body: JSON.stringify(body) });

  wcState.times = {};
  for (const c of Array.isArray(reply?.changes) ? reply.changes : []) {
    if (!c || typeof c !== "object") continue;
    const type = String(c.type || "").toLowerCase().trim(), name = wcStr(c.name), set = c.set && typeof c.set === "object" ? c.set : {};

    if (type === "project") {
      const p = match(f.projects, "name", name);
      if (!p || p === "several") { skip(name || "Project", "There's no open project of yours with this name"); continue; }
      if (!p.canUpdate) { skip(p.name, "Only the project manager can write its update"); continue; }
      const month = today.slice(0, 7), now = p.update?.month === month ? p.update : null;
      const progress = wcStr(set.progress), planned = wcStr(set.planned);
      const add = (old, text) => !text || (old || "").includes(text) ? old || "" : old ? `${old}\n${text}` : text;
      const next = { progress: add(now?.progress, progress), planned: add(now?.planned, planned) };
      if (next.progress === (now?.progress || "") && next.planned === (now?.planned || "")) continue;
      out.push({ title: `${p.name}: add to this month's update`, was: now ? [now.progress, now.planned && `Planned: ${now.planned}`].filter(Boolean).join(" ") : "",
        now: [progress, planned && `Planned: ${planned}`].filter(Boolean).join(" "), note: now?.submitted ? "This month's update has been submitted, and this changes it." : null,
        run: () => post("/api/projects/updates/save", { projectId: p.projectId, monthYear: month, updateText: next.progress, plannedText: next.planned, isSubmitted: !!now?.submitted, userId: getCurrentUserId() }) });
    } else if (type === "project update") {
      const p = match(f.projects, "name", name), progress = wcStr(set.progress), planned = wcStr(set.planned), month = wcStr(c.month);
      const now = [progress, planned && `Outstanding: ${planned}`].filter(Boolean).join("\n");
      if (!p || p === "several") { skip(name || "Project", "There's no open project of yours with this name"); continue; }
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || "") || month > today.slice(0, 7)) { skip(p.name, "It doesn't say which month it's for"); continue; }
      if (!now) continue;
      if (!p.canUpdate) { out.push({ title: `${p.name}: ${wcMonth(month)}`, skip: `Only the project lead${p.lead ? `, ${p.lead},` : ""} can save its update. You could send them this`, now }); continue; }
      const old = p.updates.find(u => u.month === month), next = { progress: progress || old?.progress || "", planned: planned || old?.planned || "" };
      const same = old && next.progress === (old.progress || "") && next.planned === (old.planned || "");
      if (same && old.submitted) continue;
      out.push({ title: `${p.name}: update for ${wcMonth(month)}`, was: old ? [old.progress, old.planned && `Outstanding: ${old.planned}`].filter(Boolean).join("\n") : "", now,
        note: [p.finished && "This project is complete.", same ? "It's saved already, as a draft." : old && "This replaces the update that's there now.", old?.submitted && "It has already been submitted.", p.lead && p.lead !== f.me && `${p.lead} leads this project.`].filter(Boolean).join(" ") || null,
        update: true,
        run: submit => post("/api/projects/updates/save", { projectId: p.projectId, monthYear: month, updateText: next.progress, plannedText: next.planned, isSubmitted: submit || !!old?.submitted, userId: getCurrentUserId() }) });
    } else if (type === "time") {
      const date = c.date == null || c.date === "" ? today : c.date, options = wtOptions();
      if (!wcIsDate(date) || date > today || date < f.from) { skip("Time", `The day “${c.date}” can't be used. It has to be in the last ${WC_TIME_DAYS} days`); continue; }
      const day = f.logged.filter(l => l.date === date);
      const sum = wcState.times[date] ||= { had: wtSum(day), all: 0, said: null };
      if (Number(c.total) > 0) sum.said = Number(c.total);
      for (const l of Array.isArray(c.lines) ? c.lines : []) {
        const what = wcStr(l?.project) || wcStr(l?.work), raw = parseFloat(l?.hours), hours = wtQuarter(raw), note = wcStr(l?.note)?.slice(0, 1000) || null;
        const title = `Timesheet, ${wbShort(date)}: ${mdHours(raw > 0 ? hours : 0)} to ${what || "?"}`;
        const o = what && match(options.filter(x => (x.value[0] === "p") === !!wcStr(l.project)), "label", what);
        if (!(raw > 0 && raw <= 15)) { skip(title, "The hours aren't right"); continue; }
        if (!o || o === "several") { skip(title, o ? "More than one project has this name" : "There's nothing with this name to put time to"); continue; }
        const same = left.findIndex(x => x.date === date && Number(x.hours) === hours && wtValue(x) === o.value);
        if (same >= 0) { left.splice(same, 1); skip(title, "It's on the timesheet already"); continue; }
        const already = wtSum(day.filter(x => wtValue(x) === o.value));
        sum.all += hours;
        out.push({ title: `Timesheet, ${wbShort(date)}: ${mdHours(hours)} to ${o.label}`, now: note || "No note", time: { date, hours },
          note: [already ? `${mdHours(already)} is on the timesheet for this already. Only tick it if this is extra.` : null, hours !== raw ? `Rounded from ${raw}h to the nearest quarter hour.` : null].filter(Boolean).join(" ") || null,
          run: () => wtAdd(date, { hours, value: o.value, note }) });
      }
    } else if (type === "action") {
      const t = match(f.tasks.filter(x => !x.doneOn), "title", name), update = wcStr(set.update);
      if (!t || t === "several") { skip(name || "Action", t ? "More than one open action has this title" : "There's no open action with this title"); continue; }
      if (!update || t.updates.some(u => wcSame(u.text, update))) continue;
      out.push({ title: `${t.title}: add an update`, now: update, run: () => post(`/api/tasks/${t.id}/comments`, { text: update }) });
    } else if (type === "new action" && name) {
      if (f.tasks.some(t => !t.doneOn && (wcSame(t.title, name) || wcSame(seen(t.title), name)))) { skip(name, "Already an open action"); continue; }
      const theirs = (f.teamOpen || []).find(t => wcSame(t.title, name) || wcSame(seen(t.title), name));
      if (theirs) { skip(name, `Already an open action${theirs.person ? ` with ${theirs.person}` : ""}`); continue; }
      const notes = [], person = wcStr(set.person), project = wcStr(set.project);
      const p = project ? match((lookups.projects || []), "name", project) : null;
      if (project && (!p || p === "several")) notes.push(`there's no project called “${project}”`);
      const who = person ? byCode(person) : f.me;
      const them = who && who !== f.me ? (lookups.people || []).find(x => x.name === who && x.myTasks) : null;
      if (person && who !== f.me && !them) notes.push(who ? `you can't give tasks to ${who} here, so this would be yours` : `“${person}” isn't known here, so this would be yours`);
      const priority = { high: "High", low: "Low" }[String(set.priority || "").toLowerCase()] || "Normal", due = wcIsDate(set.due) ? set.due : null;
      out.push({ title: `New action: ${name}`, now: [them ? them.name : "You", p?.name, priority === "Normal" ? null : `${priority} priority`, due ? `due ${wbShort(due)}` : "no due date"].filter(Boolean).join(" · "),
        note: notes.length ? `Note: ${notes.join("; ")}.` : null,
        run: () => post("/api/tasks", { title: name.slice(0, 200), priority, dueDate: due, projectId: p?.projectId || null, assigneeId: them?.userId || null }) });
    } else if (type === "risk") {
      const r = match(f.risks, "title", name);
      if (!r || r === "several") { skip(name || "Risk", "There's no open risk with this name"); continue; }
      const note = wcStr(set.note), rating = wcRating(set.rag), changes = {};
      if (note && !wcSame(note, r.note)) changes.note = note.slice(0, 2000);
      if (rating && rating !== r.rating) changes.rating = rating;
      if (!Object.keys(changes).length) continue;
      out.push({ title: `Risk: ${r.title}`, was: [changes.rating && r.rating, changes.note && r.note].filter(Boolean).join(". "), now: [changes.rating, changes.note].filter(Boolean).join(". "),
        run: () => wbPut(`risks/${r.id}`, wbRiskBody(r, changes)) });
    } else if (type === "new risk" && name) {
      if (f.risks.some(r => wcSame(r.title, name) || wcSame(seen(r.title), name))) { skip(name, "Already an open risk"); continue; }
      const project = wcStr(set.project), p = project ? match(f.projects, "name", project) : null, on = p && p !== "several" ? p : null;
      const risk = { title: name.slice(0, 200), rating: wcRating(set.rag) || "Amber", note: wcStr(set.note)?.slice(0, 2000) || null, projectId: on?.projectId || null };
      out.push({ title: `New risk: ${name}`, now: [risk.rating, on?.name, risk.note].filter(Boolean).join(". "), note: project && !on ? `Note: there's no project called “${project}”.` : null, run: () => wbPut("risks", risk, "POST") });
    } else if (type === "diary") {
      const have = f.diary.find(d => d.date === today)?.log || [];
      const lines = (Array.isArray(c.lines) ? c.lines : []).map(wcStr).filter(l => l && !have.some(h => wcSame(h, l)));
      if (lines.length) out.push({ title: "Diary, today", now: lines.join(" • "), run: () => wbPut(`diary/${today}/log`, { lines }, "POST") });
    } else if (type === "focus") {
      const items = (Array.isArray(c.items) ? c.items : []).map(x => ({ label: wcStr(x?.label), text: wcStr(x?.text) })).filter(x => x.text).slice(0, 4), date = wbNextWorkday(today);
      if (items.length) out.push({ title: `Focus for ${wbShort(date)}`, now: items.map(x => (x.label ? `${x.label}: ` : "") + x.text).join(" • "), run: () => wbPut(`focus/${date}`, { items }) });
    } else skip(name || type || "Unnamed", "Not a kind of change this page can make");
  }
  return out;
}

// ── The report, laid out for an email ────────────────────────────────────────
// Tables and inline styles only, so mail programs keep the spacing and colours.

// A report pasted with its formatting (from a Copilot page) back to Markdown
function wcHtmlToMd(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const inline = n => [...n.childNodes].map(c => {
    if (c.nodeType === 3) return c.nodeValue.replace(/\s+/g, " ");
    if (c.nodeType !== 1 || /^(STYLE|SCRIPT|SUP|BUTTON|SVG|UL|OL|TABLE)$/i.test(c.tagName)) return "";
    if (c.tagName === "BR") return " ";
    const t = inline(c);
    const bold = /^(B|STRONG)$/.test(c.tagName) || /^(bold|[6-9]00)$/.test(c.style.fontWeight);
    return bold && t.trim() && !t.includes("**") ? t.replace(/^(\s*)(.*?)(\s*)$/, "$1**$2**$3") : t;
  }).join("");
  const out = [];
  const walk = n => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { if (c.nodeValue.trim()) out.push(c.nodeValue.trim()); continue; }
      if (c.nodeType !== 1 || /^(STYLE|SCRIPT)$/.test(c.tagName)) continue;
      const t = c.tagName;
      if (/^H[1-6]$/.test(t)) out.push("", `## ${inline(c).replace(/\*\*/g, "").trim()}`);
      else if (t === "UL" || t === "OL") {
        out.push("");
        [...c.children].filter(li => li.tagName === "LI").forEach((li, i) => {
          out.push((t === "OL" ? `${i + 1}. ` : "- ") + inline(li).trim());
          [...li.children].filter(s => /^(UL|OL)$/.test(s.tagName)).forEach(s => [...s.children].forEach(x => out.push(`- ${inline(x).trim()}`)));
        });
        out.push("");
      } else if (t === "TABLE") {
        const rows = [...c.rows].map(r => `| ${[...r.cells].map(x => inline(x).trim().replace(/\|/g, "/")).join(" | ")} |`);
        if (rows.length) out.push("", rows[0], `|${" --- |".repeat(c.rows[0].cells.length)}`, ...rows.slice(1), "");
      } else if (t === "P" || !c.querySelector("p,div,ul,ol,table,h1,h2,h3,h4,h5,h6,section")) { const x = inline(c).trim(); if (x) out.push("", x); }
      else walk(c);
    }
  };
  walk(doc.body);
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Markdown to blocks: h heading, p text, u bullets, o numbers, t table rows; and Copilot's "check before sending" list
function wcBlocks(md) {
  const fenced = md.match(/```[^\n]*\n([\s\S]*?)\n\s*```([\s\S]*)$/);
  if (fenced) md = `${fenced[1]}\n\nCheck before sending\n${fenced[2]}`;
  const bare = l => l.replace(/^\s*#{1,6}\s*/, "").replace(/\*\*/g, "").replace(/:\s*$/, "").trim();
  const blocks = [], checks = [];
  let checking = false;
  const push = (k, v) => { const l = blocks[blocks.length - 1]; if (l && l.k === k && "uot".includes(k)) l.v.push(v); else blocks.push({ k, v: [v] }); };
  for (const line of md.replace(/\r/g, "").split("\n")) {
    const t = line.trim();
    let m;
    if (!t || /^```/.test(t) || /^([-*_]\s*){3,}$/.test(t)) continue;
    if (/^check before sending$/i.test(bare(t))) checking = true;
    else if (checking) checks.push(t.replace(/^([-*\u2022]|\d+[.)])\s+/, "").replace(/\*\*/g, ""));
    else if ((m = t.match(/^#{1,6}\s+(.+)$/)) || (m = t.match(/^\*\*([^*]{2,50})\*\*:?$/))) push("h", bare(m[1]));
    else if (/^\|.*\|$/.test(t)) { if (!/^\|[\s:|-]+\|$/.test(t)) push("t", t.slice(1, -1).split("|").map(x => x.trim())); }
    else if ((m = t.match(/^[-*\u2022]\s+(.+)$/))) push("u", m[1]);
    else if ((m = t.match(/^\d+[.)]\s+(.+)$/))) push("o", m[1]);
    else push("p", t);
  }
  return { blocks, checks };
}

function wcMailHtml(blocks, signature) {
  const font = "font-family:Calibri,Arial,sans-serif;color:#000000;mso-line-height-rule:exactly;";
  const text = `${font}font-size:11pt;font-weight:normal;line-height:15pt;`;
  const cellStyle = `${font}font-size:10.5pt;line-height:14pt;border:1px solid #9e9e9e;vertical-align:top;padding:6px 8px;`;
  const fill = { red: "#f4c7c3", amber: "#fce5b6", green: "#c9e9cf", complete: "#c9e9cf" };
  const inline = t => mdEsc(t.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")).replace(/\*\*(.+?)\*\*/g, `<b style="font-weight:bold;">$1</b>`)
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$|[.,;:])/g, "$1$2").replace(/\*\*/g, "");
  const gap = n => `<tr><td style="font-size:${n}px;line-height:${n}px;height:${n}px;">&nbsp;</td></tr>`;
  const table = rows => `<tr><td><table cellpadding="0" cellspacing="0" border="1" width="100%" style="border-collapse:collapse;border:1px solid #9e9e9e;width:100%;">${rows}</table></td></tr>`;
  const cell = (html, bg, bold, more = "") => `<td valign="top"${more}${bg ? ` bgcolor="${bg}"` : ""} style="${cellStyle}${bg ? `background:${bg};` : ""}font-weight:${bold ? "bold" : "normal"};">${html}</td>`;
  const para = (html, below) => `<tr><td style="${text}padding:0 0 ${below}px 0;">${html}</td></tr>`;
  const rated = t => t.match(/^\**\s*(Red|Amber|Green)\s*:?\s*\**\s*:?\s*(.+)$/i);
  const title = s => s[0].toUpperCase() + s.slice(1).toLowerCase();

  let out = "", heading = "";
  for (let i = 0; i < blocks.length; i++) {
    let b = blocks[i];
    if (b.k === "h") {
      heading = b.v[0].toLowerCase();
      out += `<tr><td style="font-family:Calibri,Arial,sans-serif;font-size:14pt;font-weight:bold;color:#075564;padding:16px 0 6px 0;border-bottom:1px solid #0a7b8e;">${mdEsc(b.v[0])}</td></tr>${gap(6)}`;
      continue;
    }
    // Risks: "Red: a · b" lines become a two-column table
    if (/risk/.test(heading) && b.k !== "t") {
      const rows = [...b.v];
      while (blocks[i + 1] && !"ht".includes(blocks[i + 1].k)) rows.push(...blocks[++i].v);
      if (rows.every(rated)) {
        out += table(rows.map(r => { const m = rated(r); return `<tr>${cell(title(m[1]), fill[m[1].toLowerCase()], true, ` width="70"`)}${cell(inline(m[2]))}</tr>`; }).join(""));
        continue;
      }
      b = { k: "u", v: rows };
    }
    if (b.k === "p") out += para(inline(b.v[0]), 10);
    else if (b.k === "t") {
      const [head, ...rows] = b.v;
      out += table(`<tr>${head.map(h => `<th align="left" bgcolor="#e3f2f5" style="${cellStyle}font-weight:bold;background:#e3f2f5;">${mdEsc(h.replace(/\*\*/g, ""))}</th>`).join("")}</tr>`
        + rows.map(r => `<tr>${head.map((_, j) => { const v = r[j] || "", bg = fill[v.replace(/\*/g, "").trim().toLowerCase()]; return cell(inline(j ? v : v.replace(/\*\*/g, "")), bg, !j || bg); }).join("")}</tr>`).join(""));
    } else {
      out += `<tr><td><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">${b.v.map((t, j) =>
        `<tr><td valign="top" width="22" style="${text}padding:0 0 6px 4px;">${b.k === "o" ? `${j + 1}.` : "&#8226;"}</td><td valign="top" style="${text}padding:0 0 6px 0;">${inline(t)}</td></tr>`).join("")}</table></td></tr>${gap(4)}`;
    }
  }
  const last = blocks[blocks.length - 1];
  if (!(last?.k === "p" && /regards/i.test(last.v[0]))) out += gap(8) + para(`Regards,<br>${mdEsc(signature)}`, 0);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:820px;">${out}</table>`;
}

// Rows of the project table that don't match the app
function wcMailChecks(blocks, f) {
  const out = [];
  for (const b of blocks.filter(x => x.k === "t")) {
    const col = b.v[0].findIndex(h => /^\**rag\**$/i.test(h.trim()));
    if (col < 0) continue;
    for (const row of b.v.slice(1)) {
      const name = row[0].replace(/\*/g, "").trim(), rag = (row[col] || "").replace(/\*/g, "").trim();
      const p = f.projects.find(x => wcSame(x.name, name));
      if (!p) out.push(`“${name}” doesn't match one of your open projects.`);
      else if (/^(red|amber|green)$/i.test(rag) && !wcSame(rag, wcRag(p, f.risks))) out.push(`${p.name} is ${rag} in the report, but ${wcRag(p, f.risks)} from your risks and its finish date.`);
    }
  }
  return out;
}

const wcBase64 = s => { const u = new TextEncoder().encode(s); let out = ""; for (let i = 0; i < u.length; i += 8190) out += String.fromCharCode(...u.subarray(i, i + 8190)); return btoa(out); };

// An unsent email with the report in it. Classic Outlook opens it ready to send.
function wcEml(html, plain) {
  const w = plain.match(/week\s+(\d{1,2})\s*(\([^)\r\n]{3,60}\))?/i);
  const subject = w ? `Engineering weekly report: week ${w[1]}${w[2] ? ` ${w[2]}` : ""}` : "Engineering update";
  const enc = [...subject].reduce((a, c, i) => { if (i % 30 === 0) a.push(""); a[a.length - 1] += c; return a; }, []).map(s => `=?UTF-8?B?${wcBase64(s)}?=`).join("\r\n ");
  return ["X-Unsent: 1", "To: ", `Subject: ${enc}`, "MIME-Version: 1.0", "Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "",
    wcBase64(`<html><head><meta charset="utf-8"></head><body>${html}</body></html>`).replace(/.{76}/g, "$&\r\n"), ""].join("\r\n");
}

function wcDownload(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ── The window ───────────────────────────────────────────────────────────────

// start: { kind, period: [from, to] }, to open it ready for one job
async function wcOpen(start = null) {
  if (wcState.opening) return;
  if (start) Object.assign(wcState, { tab: "out", kind: start.kind, period: start.period });
  const manager = mdIsManager(), me = getCurrentUserId(), today = mdYmd(new Date());
  let projects = mdState.lookups?.projects || [];
  if (!manager) {   // only the projects they're on
    wcState.opening = true;
    try { projects = (await wcFacts(today, today)).projects; }
    catch (e) { showToast(e.message, "error"); return; }
    finally { wcState.opening = false; }
  }
  const people = (mdState.lookups?.people || []).filter(p => p.userId !== me);
  const m = mdModal(`
    <div id="wcBox" class="wc">
      <div class="wc-head"><h3>Copilot</h3><button type="button" class="secondary-btn" data-wc="close">Close</button></div>
      <p class="md-muted">The app isn't connected to Copilot: you copy and paste between the two. Use Copilot signed in with your work account, and follow the company's rules on what can go into it.</p>
      <div class="md-seg" role="tablist">${[["out", "1. Ask Copilot"], ["in", "2. Paste its updates"], ["mail", "3. Make the email"]].map(([k, t]) => `<button type="button" role="tab" data-wc-tab="${k}">${t}</button>`).join("")}</div>

      <div data-wc-pane="out" class="wb-form">
        <div class="wb-two">
          <label>What do you need?<select data-wc-in="kind">${WC_KINDS.filter(k => k[0] === "one" ? people.length : k[0] === "project" ? projects.length : true).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></label>
          <label data-wc-for="project">Project<select data-wc-in="project">${projects.map(p => `<option value="${p.projectId}">${mdEsc(p.name)}</option>`).join("")}</select></label>
          <label data-wc-for="one">Person<select data-wc-in="person">${manager ? people.map(p => `<option value="${p.userId}">${mdEsc(p.name)}</option>`).join("") : ""}</select></label>
        </div>
        <div data-wc-for="ask" class="wb-form">
          <label>Your question<textarea data-wc-in="question" rows="2" maxlength="600" placeholder="For example: which projects need my attention this month?"></textarea></label>
          <div class="wc-chips">${WC_QUESTIONS.map((q, i) => (q[3] ?? manager) !== manager ? "" : `<button type="button" class="secondary-btn" data-wc-ask="${i}">${q[0]}</button>`).join("")}</div>
        </div>
        <div class="wb-two"><label>From<input type="date" data-wc-in="from" required /></label><label>To<input type="date" data-wc-in="to" required /></label></div>
        <div class="wc-gaps" data-wc-gaps hidden></div>
        <label data-wc-for="daily weekly monthly progress ask">Projects<select data-wc-in="scope"><option value="">Mine</option>${manager ? `<option value="all">Every open project</option>` : ""}<option value="pick">Let me choose…</option></select></label>
        <div class="wc-ticks wc-picks" data-wc-picks hidden>${projects.map(p => `<label><input type="checkbox" data-wc-project="${p.projectId}" /> ${mdEsc(p.name)}</label>`).join("")}</div>
        <fieldset class="wc-ticks"><legend>Include</legend>${WC_TICKS.filter(t => !t[3] || manager).map(([k, label]) => `<label data-wc-tick="${k}"><input type="checkbox" data-wc-in="${k}" /> ${label}</label>`).join("")}</fieldset>
        <div class="wb-two" data-wc-for="weekly monthly project one ask">
          <label>Who it's for<select data-wc-in="audience">${WC_AUDIENCE.map(([v, t]) => `<option value="${mdEsc(v)}">${t}</option>`).join("")}</select></label>
          <label>Length<select data-wc-in="length">${WC_LENGTH.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>
        </div>
        <label>Anything else to tell Copilot<input data-wc-in="extra" maxlength="400" placeholder="For example: start with the oven project" /></label>
        <div class="wc-saved"><label>Saved choices<select data-wc-in="preset"></select></label><button type="button" class="secondary-btn" data-wc="preset-save">Save these choices</button><button type="button" class="secondary-btn" data-wc="preset-delete" hidden>Delete</button></div>
        <label>What will be copied. Read it before you share it.<textarea data-wc-in="pack" rows="13" spellcheck="false"></textarea></label>
        <p class="wb-sub">${manager ? "Costs and team workload are only included if they're ticked." : "Only your own work, hours and projects are included, not other people's. The one exception: monthly project updates list other people's tasks on projects you lead."} Pay and hourly rates never are. People in the app are shown by their initials, but check notes for first names, suppliers and anything sensitive. You can edit the text here.</p>
        <div class="md-actions"><button type="button" class="primary-btn" data-wc="copy">Copy for Copilot</button><button type="button" class="secondary-btn" data-wc="save">Save as a text file</button><span class="wb-sub" data-wc-count></span></div>
      </div>

      <div data-wc-pane="in" class="wb-form">
        <label>Paste Copilot's whole reply to a daily round-up or monthly project updates<textarea data-wc-in="reply" rows="7" spellcheck="false"></textarea></label>
        <div class="md-actions"><button type="button" class="secondary-btn" data-wc="check">Check it</button></div>
        <div data-wc-plan></div>
      </div>

      <div data-wc-pane="mail" class="wb-form">
        <label>Paste the weekly or monthly report from Copilot<textarea data-wc-in="report" rows="6"></textarea></label>
        <div class="md-actions"><button type="button" class="secondary-btn" data-wc="layout">Lay it out</button></div>
        <div data-wc-checks></div>
        <div data-wc-mailbox hidden class="wb-form">
          <p class="wb-sub">This is how it will paste. Click in it to make final changes.</p>
          <div class="wc-mail" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Email preview"></div>
          <div class="md-actions"><button type="button" class="primary-btn" data-wc="mail-copy">Copy for email</button><button type="button" class="secondary-btn" data-wc="mail-open">Open as an email</button></div>
          <p class="wb-sub">If the formatting is lost when you paste, check the email is set to HTML, not Plain Text. “Open as an email” downloads a file to open in Outlook.</p>
        </div>
      </div>
    </div>`);
  m.firstElementChild.classList.add("wb-modal-wide");
  // A stray click outside mustn't throw away what's been pasted; Close and Escape still work, and what's here is kept until the page is reloaded
  m.addEventListener("click", e => { if (e.target === m) e.stopImmediatePropagation(); }, true);
  const inp = k => m.querySelector(`[data-wc-in="${k}"]`);
  m.pdOnClose = () => { wcState.reply = inp("reply").value; wcState.report = inp("report").value; };
  inp("reply").value = wcState.reply;
  inp("report").value = wcState.report;
  m.addEventListener("click", wcClick);
  inp("kind").value = wcState.kind;
  if (!inp("kind").value) inp("kind").value = "daily";
  inp("kind").onchange = wcDefaults;
  ["project", "person", "from", "to", "audience", "length", "extra", "question", ...WC_TICKS.map(t => t[0])].forEach(k => { if (inp(k)) inp(k).onchange = wcBuild; });
  inp("scope").onchange = () => { wcScope(); wcBuild(); };
  m.querySelectorAll("[data-wc-project]").forEach(x => { x.onchange = wcBuild; });
  inp("preset").onchange = () => wcUsePreset(inp("preset").value);
  wcPresetList();
  inp("pack").oninput = wcCount;
  inp("report").addEventListener("paste", e => {
    const html = e.clipboardData.getData("text/html"), plain = e.clipboardData.getData("text/plain");
    if (!html || !/<(h[1-6]|li|table)[\s>]/i.test(html) || /^\s*(```|#{1,6} )/m.test(plain)) return;
    const md = wcHtmlToMd(html);
    if (!md) return;
    e.preventDefault();
    e.target.setRangeText(md, e.target.selectionStart, e.target.selectionEnd, "end");
  });
  wcTab(wcState.tab);
  wcDefaults();
}

const wcIn = k => document.querySelector(`#wcBox [data-wc-in="${k}"]`);

function wcTab(tab) {
  wcState.tab = tab;
  document.querySelectorAll("#wcBox [data-wc-tab]").forEach(b => { b.classList.toggle("active", b.dataset.wcTab === tab); b.setAttribute("aria-selected", String(b.dataset.wcTab === tab)); });
  document.querySelectorAll("#wcBox [data-wc-pane]").forEach(p => { p.hidden = p.dataset.wcPane !== tab; });
}

function wcDefaults() {
  const kind = wcState.kind = wcIn("kind").value;
  const [from, to] = wcState.period || wcPeriod(kind, mdYmd(new Date()));
  wcState.period = null;
  wcIn("from").value = from;
  wcIn("to").value = to;
  WC_TICKS.forEach(([k]) => { if (wcIn(k)) wcIn(k).checked = (WC_START[kind] || []).includes(k); });
  wcFor(kind);
  return wcBuild();
}

function wcFor(kind) {
  document.querySelectorAll("#wcBox [data-wc-for]").forEach(l => { l.hidden = !l.dataset.wcFor.split(" ").includes(kind); });
  wcScope();
}

const wcPicked = () => [...document.querySelectorAll("#wcBox [data-wc-project]:checked")].map(x => Number(x.dataset.wcProject));
function wcScope() {
  document.querySelector("#wcBox [data-wc-picks]").hidden = ["project", "one"].includes(wcState.kind) || wcIn("scope").value !== "pick";
}

// ── Saved choices ── kept in this browser, for this person: everything but the dates
const wcPresetKey = () => `pd_copilot_choices_${getCurrentUserId()}`;
function wcPresets() {
  try { const l = JSON.parse(localStorage.getItem(wcPresetKey()) || "[]"); return Array.isArray(l) ? l.filter(p => p && typeof p.name === "string") : []; } catch { return []; }
}
function wcPresetList(name = "") {
  wcIn("preset").innerHTML = `<option value="">${wcPresets().length ? "Choose…" : "None yet"}</option>` + wcPresets().map(p => `<option>${mdEsc(p.name)}</option>`).join("");
  wcIn("preset").value = name;
  document.querySelector('#wcBox [data-wc="preset-delete"]').hidden = !name;
}
const WC_KEPT = ["project", "person", "scope", "audience", "length", "extra", "question"];
function wcStore(list, name, done) {
  try { localStorage.setItem(wcPresetKey(), JSON.stringify(list)); } catch { showToast("This browser won't keep saved choices.", "error"); return; }
  wcPresetList(name);
  showToast(done, "success");
}
function wcSavePreset() {
  const name = (prompt("A name for these choices, such as \u201cMonthly with costs\u201d", wcIn("preset").value) || "").trim().slice(0, 60);
  if (!name) return;
  const saved = { name, kind: wcState.kind, ticks: WC_TICKS.map(t => t[0]).filter(k => wcIn(k)?.checked), picks: wcPicked(), ...Object.fromEntries(WC_KEPT.map(k => [k, wcIn(k).value])) };
  wcStore([...wcPresets().filter(p => !wcSame(p.name, name)), saved].sort((a, b) => a.name.localeCompare(b.name)), name, "Saved. The dates are worked out afresh each time.");
}
function wcUsePreset(name) {
  const p = wcPresets().find(x => x.name === name);
  if (!p || !WC_ASK[p.kind]) { wcPresetList(); return; }
  wcIn("kind").value = p.kind;
  if (!wcIn("kind").value) { wcIn("kind").value = wcState.kind; wcPresetList(); showToast("These choices can't be used here any more.", "error"); return; }
  wcState.kind = p.kind;
  [wcIn("from").value, wcIn("to").value] = wcPeriod(p.kind, mdYmd(new Date()));
  WC_KEPT.forEach(k => { const el = wcIn(k); el.value = p[k] ?? ""; if (el.tagName === "SELECT" && el.selectedIndex < 0) el.selectedIndex = 0; });   // a closed project, say
  WC_TICKS.forEach(([k]) => { if (wcIn(k)) wcIn(k).checked = (p.ticks || []).includes(k); });
  document.querySelectorAll("#wcBox [data-wc-project]").forEach(x => { x.checked = (p.picks || []).includes(Number(x.dataset.wcProject)); });
  wcPresetList(name);
  wcFor(p.kind);
  return wcBuild();
}

async function wcFacts(from, to, more = "") {
  return apiRequest(`/api/my-work/facts?from=${from}&to=${to}${more}`);
}
// Names known here: everyone in the facts and, for managers, everyone they can give a task to
const wcNames = f => wcCodes([...f.people, ...(mdState.lookups?.people || []).map(p => p.name)]);

async function wcBuild() {
  const kind = wcIn("kind").value, box = wcIn("pack"), from = wcIn("from").value, to = wcIn("to").value;
  if (!from || !to) return;
  wcGaps(kind, null);
  const on = new Set(WC_TICKS.map(t => t[0]).filter(k => wcIn(k)?.checked)), include = [...new Set(WC_TICKS.filter(t => t[2] && on.has(t[0])).map(t => t[2]))];
  const scope = wcIn("scope").value, picks = wcPicked(), choosing = !["project", "one"].includes(kind) && scope === "pick";
  const more = (kind === "project" ? `&projectId=${wcIn("project").value}` : kind === "one" ? `&personId=${wcIn("person").value}` : scope === "all" ? "&scope=all" : choosing ? `&projectIds=${picks.join(",")}` : "")
    + (kind === "progress" ? "&teamTasks=true" + (choosing ? "" : `&finishedFrom=${from}`) : "") + (include.length ? `&include=${include.join(",")}` : "");
  if (choosing && !picks.length) {
    wcState.packKey = "";
    box.value = "";
    box.disabled = true;
    wcReady(false);
    document.querySelector("#wcBox [data-wc-count]").textContent = "Tick at least one project.";
    return;
  }
  const key = wcState.packKey = `${kind}|${from}|${to}|${more}|${Math.random()}`;
  box.value = "Getting your facts…";
  box.disabled = true;
  wcReady(false);
  try {
    const f = await wcFacts(from, to, more);
    if (wcState.packKey !== key || !box.isConnected) return;   // something else was picked meanwhile
    wcState.codes = wcNames(f);
    box.value = wcPack(kind, f, { on, subject: wcIn("project").selectedOptions[0]?.textContent, question: wcIn("question").value, audience: wcIn("audience").value, length: wcIn("length").value, extra: wcIn("extra").value.trim() });
    wcGaps(kind, f);
    box.disabled = false;
    wcReady(true);
    wcCount();
  } catch (e) {
    if (wcState.packKey !== key || !box.isConnected) return;
    box.value = "";
    document.querySelector("#wcBox [data-wc-count]").textContent = e.message;
  }
}
// Before the month's updates: is the diary complete?
function wcGaps(kind, f) {
  const el = document.querySelector("#wcBox [data-wc-gaps]");
  el.hidden = kind !== "progress" || !f;
  if (el.hidden) return;
  const days = (list, what) => list.length ? `<p>No ${what} for ${list.map(d => `<button type="button" class="wb-link" data-wc-day="${d}">${wbShort(d)}</button>`).join(", ")}.</p>` : "";
  const gaps = days(f.noNotes, "diary notes") + days(f.noHours, "hours");
  el.classList.toggle("wc-gaps-ok", !gaps);
  el.innerHTML = gaps ? `<strong>Your diary isn't complete for these dates</strong>${gaps}<p>Open a day to fill it in, or carry on without it.</p>` : `<strong>Your diary is complete for these dates.</strong>`;
}
// Nothing can be copied while the text is being put together
const wcReady = on => ["copy", "save"].forEach(k => { document.querySelector(`#wcBox [data-wc="${k}"]`).disabled = !on; });

function wcCount() {
  const n = wcIn("pack").value.length;
  document.querySelector("#wcBox [data-wc-count]").textContent = `${n.toLocaleString("en-GB")} characters${n > 7500 ? ". If Copilot says it's too long, save it as a file and upload that." : ""}`;
}

async function wcCheck() {
  const host = document.querySelector("#wcBox [data-wc-plan]");
  wcState.plan = null;
  wcState.submit = false;   // asked for afresh each time
  let reply;
  try { reply = wcReadReply(wcIn("reply").value); }
  catch (e) { host.innerHTML = `<p class="wc-warn">${mdEsc(e.message)}</p>`; return; }
  host.innerHTML = `<p class="md-muted">Checking against your board…</p>`;
  try {
    // A week back, so an update already added in the last few days isn't added twice
    const today = mdYmd(new Date()), days = (Array.isArray(reply.changes) ? reply.changes : []).filter(c => wcIsDate(c?.date) && c.date >= wbShift(today, -WC_TIME_DAYS)).map(c => c.date);
    // Projects finished in the months being reported on (the server looks back 100 days at most)
    const months = (Array.isArray(reply.changes) ? reply.changes : []).filter(c => c?.type === "project update" && wcIsDate(`${c.month}-01`)).map(c => `${c.month}-01`).sort();
    const finished = months.length ? `&finishedFrom=${[months[0], wbShift(today, -WC_FACT_DAYS)].sort()[1]}&teamTasks=true` : "";
    const f = await wcFacts([wbShift(today, -7), ...days].sort()[0], today, finished + (finished && mdIsManager() ? "&scope=all" : ""));
    wcState.plan = wcPlan(reply, f, wcNames(f));
  } catch (e) { host.innerHTML = `<p class="wc-warn">${mdEsc(e.message)}</p>`; return; }
  wcShowPlan((Array.isArray(reply.questions) ? reply.questions : []).map(wcStr).filter(Boolean));
}

const wcNotes = (title, list) => list.length ? `<div class="wc-notes"><strong>${title}</strong><ul>${list.map(x => `<li>${mdEsc(x)}</li>`).join("")}</ul></div>` : "";

function wcShowPlan(questions = []) {
  const host = document.querySelector("#wcBox [data-wc-plan]"), plan = wcState.plan;
  host.innerHTML = wcNotes("Copilot's questions", questions)
    + Object.keys(wcState.times || {}).filter(d => plan.some(c => c.time?.date === d) || wcState.times[d].said).map(d => `<p class="wc-total" data-wc-total="${d}"></p>`).join("")
    + (plan.length ? `<div class="wc-plan">${plan.map((c, i) => c.skip
        ? `<div class="wc-change wc-skip"><span>–</span><div><b>${mdEsc(c.title)}</b><span>Skipped: ${mdEsc(c.skip)}.</span>${c.now ? `<span class="wc-now">${mdEsc(c.now)}</span>` : ""}</div></div>`
        : `<label class="wc-change"><input type="checkbox" data-wc-pick="${i}" /><div><b>${mdEsc(c.title)}</b>${c.was ? `<span class="wc-was">Now: ${mdEsc(c.was)}</span>` : ""}<span class="wc-now">${mdEsc(c.now)}</span>
            ${c.note ? `<span class="wc-warn">${mdEsc(c.note)}</span>` : ""}${c.failed ? `<span class="wc-warn">Didn't save: ${mdEsc(c.failed)}</span>` : ""}</div></label>`).join("")}</div>`
      : `<p class="md-muted">No changes suggested.</p>`)
    + (plan.some(c => c.update) ? `<label class="wc-submit"><input type="checkbox" data-wc-submit ${wcState.submit ? "checked" : ""} /><span><b>Submit the ticked project updates</b>The monthly report only picks up submitted updates. Leave this off to save them as drafts and check them on the Projects page first.</span></label>` : "")
    + (plan.some(c => !c.skip) ? `<div class="md-actions"><button type="button" class="primary-btn" data-wc="apply">Apply ticked changes</button></div>` : "");
  host.onchange = wcTotals;
  wcTotals();
}

// The day's hours: on the timesheet, plus what's ticked
function wcTotals() {
  const ticked = [...document.querySelectorAll("#wcBox [data-wc-pick]:checked")].map(x => wcState.plan[Number(x.dataset.wcPick)].time).filter(Boolean);
  document.querySelectorAll("#wcBox [data-wc-total]").forEach(el => {
    const d = el.dataset.wcTotal, t = wcState.times[d], add = wtSum(ticked.filter(x => x.date === d)), full = t.had + t.all;
    el.innerHTML = `<b>${wbLong(d)}: ${mdHours(t.had + add)}</b> (${mdHours(t.had)} on the timesheet, ${mdHours(add)} ticked${t.all > add ? ` of ${mdHours(t.all)} suggested` : ""})`
      + (t.said && Math.abs(t.said - full) > 0.01 ? `<span class="wc-warn">Copilot's total was ${mdHours(t.said)}, but this comes to ${mdHours(full)}. Check nothing is missing or counted twice.</span>` : "");
  });
}

async function wcApply(button) {
  const picked = [...document.querySelectorAll("#wcBox [data-wc-pick]:checked")].map(x => wcState.plan[Number(x.dataset.wcPick)]);
  if (!picked.length) { showToast("Tick the changes you want first.", "info"); return; }
  const submit = wcState.submit = !!document.querySelector("#wcBox [data-wc-submit]")?.checked;
  button.disabled = true;
  let done = 0;
  for (const c of picked) {
    try { await c.run(submit); done++; c.done = true; if (c.time) { const t = wcState.times[c.time.date]; t.had += c.time.hours; t.all -= c.time.hours; } } catch (e) { c.failed = e.message; }
  }
  mdRefresh();
  const failed = picked.length - done;
  if (done) showToast(`${done} change${done === 1 ? "" : "s"} made.`, "success");
  if (failed) {   // what didn't save stays, to try again
    showToast(`${failed} change${failed === 1 ? "" : "s"} didn't save.`, "error");
    wcState.plan = wcState.plan.filter(c => !c.done);
    if (document.getElementById("wcBox")) wcShowPlan();
    return;
  }
  wcState.plan = null;
  if (wcIn("reply")) wcIn("reply").value = "";
  mdCloseModal();
}

async function wcLayout() {
  const { blocks, checks } = wcBlocks(wcIn("report").value);
  const box = document.querySelector("#wcBox [data-wc-mailbox]"), host = document.querySelector("#wcBox [data-wc-checks]");
  if (!blocks.length) { host.innerHTML = `<p class="wc-warn">Paste the report first.</p>`; box.hidden = true; return; }
  box.querySelector(".wc-mail").innerHTML = wcMailHtml(blocks, getSessionUser()?.fullName || "");
  box.hidden = false;
  host.innerHTML = wcNotes("Copilot says to check", checks);
  try {
    const today = mdYmd(new Date());
    host.innerHTML += wcNotes("Doesn't match the app", wcMailChecks(blocks, await wcFacts(today, today)));
  } catch { host.innerHTML += `<p class="wc-warn">The project names couldn't be checked against the app.</p>`; }
}

async function wcCopyMail() {
  const mail = document.querySelector("#wcBox .wc-mail");
  const ok = "Copied. Paste it into your email with Ctrl+V.";
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([mail.innerHTML], { type: "text/html" }), "text/plain": new Blob([mail.innerText], { type: "text/plain" }) })]);
    showToast(ok, "success");
  } catch {   // the clipboard needs https; this older way doesn't
    const range = document.createRange();
    range.selectNodeContents(mail);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    showToast(document.execCommand("copy") ? ok : "Press Ctrl+C now, then paste into your email.", "success");
  }
}

async function wcCopyPack() {
  const box = wcIn("pack");
  let ok = true;
  try { await navigator.clipboard.writeText(box.value); }
  catch { box.select(); ok = document.execCommand("copy"); }
  showToast(ok ? "Copied. Paste it into Copilot, signed in with your work account." : "Couldn't copy. Press Ctrl+C now.", ok ? "success" : "error");
}

function wcClick(e) {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.wcTab) wcTab(b.dataset.wcTab);
  else if (b.dataset.wcDay) { mdCloseModal(); wbDiary(b.dataset.wcDay); }
  else if (b.dataset.wc === "close") mdCloseModal();
  else if (b.dataset.wcAsk) {
    const [, question, needs] = WC_QUESTIONS[Number(b.dataset.wcAsk)];
    wcIn("question").value = question;
    WC_TICKS.forEach(([k]) => { if (wcIn(k)) wcIn(k).checked = needs.includes(k); });   // only what it needs: costs don't stay ticked from the last one
    wcBuild();
  }
  else if (b.dataset.wc === "preset-save") wcSavePreset();
  else if (b.dataset.wc === "preset-delete") { if (confirm(`Delete the saved choices \u201c${wcIn("preset").value}\u201d?`)) wcStore(wcPresets().filter(p => p.name !== wcIn("preset").value), "", "Deleted."); }
  else if (b.dataset.wc === "copy") wcCopyPack();
  else if (b.dataset.wc === "save") wcDownload(`copilot-${wcState.kind}-${mdYmd(new Date())}.txt`, wcIn("pack").value, "text/plain");
  else if (b.dataset.wc === "check") wcCheck();
  else if (b.dataset.wc === "apply") wcApply(b);
  else if (b.dataset.wc === "layout") wcLayout();
  else if (b.dataset.wc === "mail-copy") wcCopyMail();
  else if (b.dataset.wc === "mail-open") {
    const mail = document.querySelector("#wcBox .wc-mail");
    wcDownload(`report-${mdYmd(new Date())}.eml`, wcEml(mail.innerHTML, mail.innerText), "message/rfc822");
    showToast("Downloaded. Open it in Outlook, then add who it's going to.", "success");
  }
}
