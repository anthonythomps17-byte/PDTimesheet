// ============================================================
// MY WORK › COPILOT (Copilot feature) — a copy-and-paste round trip with Microsoft Copilot, with no
// connection between the two. 1: the page writes out your facts and what to ask, you read it and copy
// it. 2: you paste Copilot's reply back and tick the changes you want; nothing changes until then.
// 3: a report is laid out so it pastes into an email. Everyone is called by their initials.
// Costs, budgets and rates are never included (see /api/my-work/facts).
// ============================================================

const wcState = { tab: "out", kind: "daily", codes: new Map(), packKey: "", reply: "", plan: null, report: "" };

const WC_KINDS = [["daily", "Daily round-up (suggests updates)"], ["weekly", "Weekly report"], ["monthly", "Monthly update"], ["project", "Project summary"], ["one", "1:1 brief"]];

const WC_RAG_RULE = "Use the RAG given in the facts. ";
const WC_ASK = {
  daily: `Below are my notes and what changed in my work today. Suggest updates to keep my task board current.

Rules:
- Use only the facts below. Do not guess. Put anything unclear in "questions".
- Lines that start "Note:" are background. Never create an action from them.
- Only suggest a change where something has really changed. Keep each text short and factual, in UK English.
- Refer to people by the initials given.
- Use project, action and risk names exactly as written below.

Reply with one JSON code block and nothing else, in this shape. Leave out any kind of change you do not need:
{"questions":["..."],"changes":[
{"type":"project","name":"exact name","set":{"progress":"what has moved on","planned":"what is next"}},
{"type":"action","name":"exact title","set":{"update":"the latest on it"}},
{"type":"new action","name":"what to do","set":{"priority":"high, normal or low","due":"YYYY-MM-DD","person":"initials","project":"exact name"}},
{"type":"risk","name":"exact title","set":{"note":"...","rag":"Red, Amber or Green"}},
{"type":"new risk","name":"title","set":{"note":"...","rag":"Red, Amber or Green","project":"exact name"}},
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
  one: `Prepare a one-page brief for my 1:1 with the person named below, using only the facts below.

Cover: progress since last time, overdue or stuck actions, projects they lead, and up to 6 good questions to ask. Plain UK English. Do not judge performance or guess.`,
  project: `Write a one-page status summary of the project named below, using only the facts below.

Cover: overall status and why, progress, issues and risks, next steps with owner and date, and decisions needed. Plain UK English. List any gaps at the end.`
};

// ── Dates and names ──────────────────────────────────────────────────────────

// Weekly: the seven days to the latest Thursday (today, on a Thursday). Monthly: this month, or last month up to the 10th.
function wcPeriod(kind, today) {
  const d = wbDay(today);
  if (kind === "daily") return [today, today];
  if (kind === "weekly") { const to = wbShift(today, -((d.getDay() + 3) % 7)); return [wbShift(to, -6), to]; }
  if (kind === "monthly") {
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

function wcPack(kind, f, { diary, hours, subject }) {
  const code = n => wcState.codes.get(n) || n || "?";
  const one = s => String(s ?? "").trim().replace(/\s*\n\s*/g, " / ");
  const out = [WC_ASK[kind], "", "--- FACTS ---",
    `Today: ${f.today}. Period: ${f.from} to ${f.to}${kind === "weekly" ? ` (week ${wcWeekNo(f.to)})` : ""}. My initials: ${code(f.me)}.`];
  if (kind === "one") out.push(`Person: ${code(f.person)}`);
  if (kind === "project") out.push(`Project: ${subject}`);
  const section = (title, lines) => { if (lines.length) out.push("", `## ${title}`, ...lines); };

  const statuses = { InProgress: "in progress", Blocked: "blocked", WithOthers: "with others" };
  const task = t => `- ${one(t.title)} [${[code(t.person || f.me), t.projectName, t.status !== "Done" && t.priority !== "Normal" ? `${t.priority.toLowerCase()} priority` : null, statuses[t.status],
    t.doneOn ? `done ${t.doneOn}` : t.dueDate ? `${t.overdue ? "OVERDUE, " : ""}due ${t.dueDate}` : null].filter(Boolean).join("; ")}]`
    + (t.blockedReason ? ` Blocked by: ${one(t.blockedReason)}` : "") + (t.with ? ` With: ${one(t.with)}${t.chase ? `, next chase ${t.chase}` : ""}` : "")
    + t.updates.map(u => `\n  - Update ${u.date} (${code(u.by)}): ${one(u.text)}`).join("");
  const changed = t => t.doneOn || t.added || t.updates.length;
  const words = f.diary.map(d => `${d.text || ""} ${d.log.join(" ")}`).join(" ").toLowerCase();
  const news = p => p.hours > 0 || p.update?.changed || f.tasks.some(t => t.projectName === p.name && changed(t)) || (diary && words.includes(p.name.toLowerCase()));
  const project = p => `- ${p.name} [${[p.lead ? `lead ${code(p.lead)}` : null, `RAG ${wcRag(p, f.risks)}`, p.stage, p.finish ? `finish ${p.finish}${p.finishPassed ? ", PASSED" : ""}` : null].filter(Boolean).join("; ")}]`
    + (hours && p.hours > 0 ? `\n  - ${kind === "one" ? "Their" : "My"} hours this period: ${p.hours}` : "")
    + (p.update ? `\n  - ${p.update.month} update${p.update.changed ? " (written or changed in this period)" : ""}: ${one(p.update.progress) || "none"}${p.update.planned ? `\n  - Planned next: ${one(p.update.planned)}` : ""}` : "");

  const shown = kind === "daily" ? f.projects.filter(news) : f.projects;
  section("Projects", shown.map(project));
  if (kind === "daily") section("Other project names (no change in this period)", f.projects.filter(p => !news(p)).map(p => `- ${p.name}`));
  section("Actions finished", f.tasks.filter(t => t.doneOn).map(task));
  const open = f.tasks.filter(t => !t.doneOn);
  section("Open actions added or updated", open.filter(changed).map(task));
  const soon = wbShift(f.to, 7);
  section("Other open actions", open.filter(t => !changed(t) && (["one", "project"].includes(kind) || t.status !== "ToDo" || (t.dueDate && t.dueDate <= soon))).map(task));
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
  const post = (path, body, method = "POST") => apiRequest(path, { method, body: JSON.stringify(body) });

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
    } else if (type === "action") {
      const t = match(f.tasks.filter(x => !x.doneOn), "title", name), update = wcStr(set.update);
      if (!t || t === "several") { skip(name || "Action", t ? "More than one open action has this title" : "There's no open action with this title"); continue; }
      if (!update || t.updates.some(u => wcSame(u.text, update))) continue;
      out.push({ title: `${t.title}: add an update`, now: update, run: () => post(`/api/tasks/${t.id}/comments`, { text: update }) });
    } else if (type === "new action" && name) {
      if (f.tasks.some(t => !t.doneOn && (wcSame(t.title, name) || wcSame(seen(t.title), name)))) { skip(name, "Already an open action"); continue; }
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

function wcOpen() {
  const manager = mdIsManager(), me = getCurrentUserId();
  const people = (mdState.lookups?.people || []).filter(p => p.userId !== me);
  const m = mdModal(`
    <div id="wcBox" class="wc">
      <div class="wc-head"><h3>Copilot</h3><button type="button" class="secondary-btn" data-wc="close">Close</button></div>
      <p class="md-muted">The app isn't connected to Copilot: you copy and paste between the two. Use Copilot signed in with your work account, and follow the company's rules on what can go into it.</p>
      <div class="md-seg" role="tablist">${[["out", "1. Ask Copilot"], ["in", "2. Paste its updates"], ["mail", "3. Make the email"]].map(([k, t]) => `<button type="button" role="tab" data-wc-tab="${k}">${t}</button>`).join("")}</div>

      <div data-wc-pane="out" class="wb-form">
        <div class="wb-two">
          <label>What do you need?<select data-wc-in="kind">${WC_KINDS.filter(k => k[0] !== "one" || people.length).map(([k, t]) => `<option value="${k}">${t}</option>`).join("")}</select></label>
          <label data-wc-for="project">Project<select data-wc-in="project">${(mdState.lookups?.projects || []).map(p => `<option value="${p.projectId}">${mdEsc(p.name)}</option>`).join("")}</select></label>
          <label data-wc-for="one">Person<select data-wc-in="person">${manager ? people.map(p => `<option value="${p.userId}">${mdEsc(p.name)}</option>`).join("") : ""}</select></label>
        </div>
        <div class="wb-two"><label>From<input type="date" data-wc-in="from" required /></label><label>To<input type="date" data-wc-in="to" required /></label></div>
        <div class="wc-ticks"><label><input type="checkbox" data-wc-in="diary" /> Diary notes</label><label><input type="checkbox" data-wc-in="hours" /> Hours by project</label></div>
        <label>What will be copied. Read it before you share it.<textarea data-wc-in="pack" rows="13" spellcheck="false"></textarea></label>
        <p class="wb-sub">Costs and budgets are never included. People in the app are shown by their initials, but check notes for first names, suppliers and anything sensitive. You can edit the text here.</p>
        <div class="md-actions"><button type="button" class="primary-btn" data-wc="copy">Copy for Copilot</button><button type="button" class="secondary-btn" data-wc="save">Save as a text file</button><span class="wb-sub" data-wc-count></span></div>
      </div>

      <div data-wc-pane="in" class="wb-form">
        <label>Paste Copilot's whole reply to a daily round-up<textarea data-wc-in="reply" rows="7" spellcheck="false"></textarea></label>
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
  ["project", "person", "from", "to", "diary", "hours"].forEach(k => { inp(k).onchange = wcBuild; });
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
  const [from, to] = wcPeriod(kind, mdYmd(new Date()));
  wcIn("from").value = from;
  wcIn("to").value = to;
  wcIn("diary").checked = kind === "daily";
  wcIn("hours").checked = false;
  document.querySelectorAll("#wcBox [data-wc-for]").forEach(l => { l.hidden = l.dataset.wcFor !== kind; });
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
  const more = kind === "project" ? `&projectId=${wcIn("project").value}` : kind === "one" ? `&personId=${wcIn("person").value}` : "";
  const key = wcState.packKey = `${kind}|${from}|${to}|${more}|${Math.random()}`;
  box.value = "Getting your facts…";
  box.disabled = true;
  wcReady(false);
  try {
    const f = await wcFacts(from, to, more);
    if (wcState.packKey !== key || !box.isConnected) return;   // something else was picked meanwhile
    wcState.codes = wcNames(f);
    box.value = wcPack(kind, f, { diary: wcIn("diary").checked, hours: wcIn("hours").checked, subject: wcIn("project").selectedOptions[0]?.textContent });
    box.disabled = false;
    wcReady(true);
    wcCount();
  } catch (e) {
    if (wcState.packKey !== key || !box.isConnected) return;
    box.value = "";
    document.querySelector("#wcBox [data-wc-count]").textContent = e.message;
  }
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
  let reply;
  try { reply = wcReadReply(wcIn("reply").value); }
  catch (e) { host.innerHTML = `<p class="wc-warn">${mdEsc(e.message)}</p>`; return; }
  host.innerHTML = `<p class="md-muted">Checking against your board…</p>`;
  try {
    // A week back, so an update already added in the last few days isn't added twice
    const today = mdYmd(new Date()), f = await wcFacts(wbShift(today, -7), today);
    wcState.plan = wcPlan(reply, f, wcNames(f));
  } catch (e) { host.innerHTML = `<p class="wc-warn">${mdEsc(e.message)}</p>`; return; }
  wcShowPlan((Array.isArray(reply.questions) ? reply.questions : []).map(wcStr).filter(Boolean));
}

const wcNotes = (title, list) => list.length ? `<div class="wc-notes"><strong>${title}</strong><ul>${list.map(x => `<li>${mdEsc(x)}</li>`).join("")}</ul></div>` : "";

function wcShowPlan(questions = []) {
  const host = document.querySelector("#wcBox [data-wc-plan]"), plan = wcState.plan;
  host.innerHTML = wcNotes("Copilot's questions", questions)
    + (plan.length ? `<div class="wc-plan">${plan.map((c, i) => c.skip
        ? `<div class="wc-change wc-skip"><span>–</span><div><b>${mdEsc(c.title)}</b><span>Skipped: ${mdEsc(c.skip)}.</span></div></div>`
        : `<label class="wc-change"><input type="checkbox" data-wc-pick="${i}" /><div><b>${mdEsc(c.title)}</b>${c.was ? `<span class="wc-was">Now: ${mdEsc(c.was)}</span>` : ""}<span>${mdEsc(c.now)}</span>
            ${c.note ? `<span class="wc-warn">${mdEsc(c.note)}</span>` : ""}${c.failed ? `<span class="wc-warn">Didn't save: ${mdEsc(c.failed)}</span>` : ""}</div></label>`).join("")}</div>`
      : `<p class="md-muted">No changes suggested.</p>`)
    + (plan.some(c => !c.skip) ? `<div class="md-actions"><button type="button" class="primary-btn" data-wc="apply">Apply ticked changes</button></div>` : "");
}

async function wcApply(button) {
  const picked = [...document.querySelectorAll("#wcBox [data-wc-pick]:checked")].map(x => wcState.plan[Number(x.dataset.wcPick)]);
  if (!picked.length) { showToast("Tick the changes you want first.", "info"); return; }
  button.disabled = true;
  let done = 0;
  for (const c of picked) {
    try { await c.run(); done++; c.done = true; } catch (e) { c.failed = e.message; }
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
  else if (b.dataset.wc === "close") mdCloseModal();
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
