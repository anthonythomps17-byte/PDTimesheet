// ============================================================
// MEETINGS — project (or general) meetings: attendees, markdown minutes, decisions and actions.
// Actions are tasks: drafts until the meeting is issued, then on their owners' My Day.
// Copy and Open in Outlook use the server's minutes-html / eml, so both match the PDF.
// Opens at #meetings (the list) or #meetings/{id} (one meeting), e.g. from the emailed link.
// ============================================================

const mtState = {
  view: "list",          // list | meeting
  pendingId: null,       // meeting to open on the next load (from the address)
  newFor: undefined,     // project id to start a new meeting for (null = general)
  filter: "",            // list filter: "" all, "general", or a project id
  lookups: null,
  list: [],
  d: null,               // /api/meetings/{id}
  dirty: false,
  revising: false,       // editing an issued meeting (saves as a new revision)
  preview: false
};

function mtEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function mtYmd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function mtUkDate(v) {
  const s = String(v || "").split("T")[0].split("-");
  return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : "";
}
function mtH(h) {   // 1.5 → "1.5h"
  return `${Math.round(Number(h || 0) * 100) / 100}h`;
}
// " · Hours: 12h est · 8h logged · 6h left · forecast 14h" for the project's Actions tab
function mtPaHoursText(h) {
  if (!h || (!h.est && !h.logged)) return "";
  const over = h.est > 0 && h.forecast > h.est;
  return ` · Hours: ${mtH(h.est)} est · ${mtH(h.logged)} logged · ${mtH(h.left)} left · <span class="${over ? "mt-over" : ""}" title="Logged plus hours left">forecast ${mtH(h.forecast)}${over ? ` (+${mtH(h.forecast - h.est)})` : ""}</span>${h.overrunning ? ` · ${h.overrunning} overrunning` : ""}`;
}
function mtWhen(v) {   // "2026-10-28T14:00" (local, from the server) → "Wed 28/10/2026 14:00"
  if (!v) return "";
  const [d, t] = String(v).split("T");
  const date = new Date(`${d}T00:00:00`);
  const time = t && t.slice(0, 5) !== "00:00" ? ` ${t.slice(0, 5)}` : "";
  return `${date.toLocaleDateString("en-GB", { weekday: "short" })} ${mtUkDate(d)}${time}`;
}
function mtUtc(v) {
  const s = String(v || "");
  return new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + "Z");
}
function mtStamp(v) {
  return v ? mtUtc(v).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
}

// Read the address: #meetings/12 opens meeting 12
function mtReadHash() {
  const m = location.hash.match(/^#meetings\/(\d+)/);
  if (m) mtState.pendingId = Number(m[1]);
}
function mtSetHash(id) {
  history.replaceState(null, "", id ? `#meetings/${id}` : "#meetings");
}
mtReadHash();
window.addEventListener("hashchange", () => {
  if (!location.hash.startsWith("#meetings")) return;
  mtReadHash();
  navigateTo("meetings");
});

// ── Minutes markdown (same rules as MiniMarkdown in MeetingRules.cs) ─────────

function mtInline(text) {
  return mtEsc(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^\w*])[*_](?![\s*_])(.+?)(?<![\s*_])[*_](?![\w*])/g, "$1<i>$2</i>");
}

function mtMarkdown(src) {
  const out = [];
  let para = [], list = "";
  const closeList = () => { if (list) { out.push(`</${list}>`); list = ""; } };
  const flush = () => { if (para.length) { closeList(); out.push(`<p>${mtInline(para.join(" "))}</p>`); para = []; } };
  for (const raw of String(src || "").replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) { flush(); continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flush(); closeList(); out.push(`<h${m[1].length + 3}>${mtInline(m[2].trim())}</h${m[1].length + 3}>`); }
    else if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { flush(); if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; } out.push(`<li>${mtInline(m[1].trim())}</li>`); }
    else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)$/))) { flush(); if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; } out.push(`<li>${mtInline(m[2].trim())}</li>`); }
    else { closeList(); para.push(line.trim()); }
  }
  flush(); closeList();
  return out.join("") || `<p class="mt-muted"><i>No minutes yet.</i></p>`;
}

// ── Files, clipboard ─────────────────────────────────────────────────────────

async function mtDownload(path) {
  const res = await fetch(`${window.API_BASE}${path}`, { headers: { Authorization: `Bearer ${window.apiState?.token || ""}` } });
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try { const j = await res.json(); msg = j.message || j.detail || msg; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  const cd = res.headers.get("Content-Disposition") || "";
  const star = cd.match(/filename\*=UTF-8''([^;]+)/i);
  const plain = cd.match(/filename="?([^";]+)"?/i);
  const name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : "download";
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Rich copy (HTML + plain text). PC5 serves over plain HTTP, where navigator.clipboard isn't
// available, so the fallback selects a hidden rendered copy and uses execCommand("copy"),
// which keeps the formatting when pasted into Outlook.
async function mtCopy(html, text) {
  if (window.isSecureContext && navigator.clipboard?.write && window.ClipboardItem) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([text], { type: "text/plain" })
      })]);
      return true;
    } catch { /* fall through */ }
  }
  const div = document.createElement("div");
  div.contentEditable = "true";
  div.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;background:#fff;";
  div.innerHTML = html;
  document.body.appendChild(div);
  const range = document.createRange();
  range.selectNodeContents(div);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  sel.removeAllRanges();
  div.remove();
  return ok;
}

// ── Lookups ──────────────────────────────────────────────────────────────────

async function mtLoadLookups(force = false) {
  if (!mtState.lookups || force) mtState.lookups = await apiRequest("/api/meetings/lookups");
  return mtState.lookups;
}
function mtUser(id) {
  return (mtState.lookups?.users || []).find(u => u.userId === id);
}
function mtProjectOptions(selected, generalLabel = "General / team meeting (no project)") {
  return `<option value="">${generalLabel}</option>` + (mtState.lookups?.projects || []).map(p =>
    `<option value="${p.projectId}" ${String(p.projectId) === String(selected ?? "") ? "selected" : ""}>${mtEsc(p.name)}</option>`).join("");
}
function mtPhaseOptions(projectId, selected) {
  const list = (mtState.lookups?.phases || []).filter(p => String(p.projectId) === String(projectId ?? ""));
  return `<option value="">No phase</option>` + list.map(p =>
    `<option value="${p.phaseId}" ${String(p.phaseId) === String(selected ?? "") ? "selected" : ""}>${mtEsc(p.name)}</option>`).join("");
}
function mtOwnerOptions(selectedUserId, external) {
  const users = mtState.lookups?.users || [];
  return `<option value="">— Owner —</option>` + users.map(u =>
    `<option value="${u.userId}" ${u.userId === selectedUserId ? "selected" : ""}>${mtEsc(u.name)}${u.hasMyTasks ? "" : " (no My Tasks)"}</option>`).join("")
    + `<option value="ext" ${external ? "selected" : ""}>Someone outside PD…</option>`;
}

// ── List ─────────────────────────────────────────────────────────────────────

function mtListHtml() {
  const rows = mtState.list;
  return `
    <section class="card mt-toolbar">
      <label>Show
        <select id="mtFilter">
          <option value="" ${mtState.filter === "" ? "selected" : ""}>All meetings</option>
          <option value="general" ${mtState.filter === "general" ? "selected" : ""}>General / team meetings</option>
          ${(mtState.lookups?.projects || []).map(p => `<option value="${p.projectId}" ${String(mtState.filter) === String(p.projectId) ? "selected" : ""}>${mtEsc(p.name)}</option>`).join("")}
        </select>
      </label>
      <button type="button" class="primary-btn" id="mtNewBtn">New meeting</button>
    </section>
    <div id="mtNewHost"></div>
    <section class="card">
      ${rows.length ? `<div style="overflow-x:auto;"><table class="mt-table">
        <thead><tr><th>Date</th><th>Meeting</th><th>Project</th><th>Status</th><th>Attended</th><th>Actions open</th></tr></thead>
        <tbody>${rows.map(r => `
          <tr data-mt-open="${r.id}" tabindex="0">
            <td>${mtWhen(r.meetingDate)}</td>
            <td><strong>${mtEsc(r.title)}</strong>${r.location ? `<span class="mt-sub">${mtEsc(r.location)}</span>` : ""}</td>
            <td>${mtEsc(r.projectName || "General")}</td>
            <td>${r.status === "Issued" ? `<span class="mt-badge mt-issued">Issued${r.revision ? ` · rev ${r.revision}` : ""}</span>` : `<span class="mt-badge mt-draft">Draft</span>`}</td>
            <td>${r.attendeeCount}</td>
            <td>${r.openActions} / ${r.totalActions}</td>
          </tr>`).join("")}</tbody>
      </table></div>` : `<div class="mt-muted">No meetings yet.</div>`}
    </section>`;
}

function mtNewFormHtml(projectId) {
  const now = new Date();
  now.setMinutes(now.getMinutes() < 30 ? 0 : 30, 0, 0);
  const local = `${mtYmd(now)}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return `
    <form class="card mt-grid" id="mtNewForm" autocomplete="off">
      <h3 class="mt-wide">New meeting</h3>
      <label class="mt-wide">Title<input name="title" maxlength="200" required placeholder="e.g. Coating trial progress review" /></label>
      <label>Date and time<input type="datetime-local" name="meetingDate" value="${local}" required /></label>
      <label>Location<input name="location" maxlength="200" placeholder="e.g. PD office / Teams" /></label>
      <label>Project<select name="projectId">${mtProjectOptions(projectId)}</select></label>
      <label>Phase<select name="phaseId">${mtPhaseOptions(projectId, null)}</select></label>
      <div class="mt-wide mt-actions">
        <button type="submit" class="primary-btn">Create draft</button>
        <button type="button" class="secondary-btn" data-mt-new-cancel>Cancel</button>
      </div>
    </form>`;
}

async function mtShowList() {
  mtState.view = "list";
  mtState.d = null;
  mtSetHash(null);
  const host = document.getElementById("meetingsContent");
  const q = mtState.filter === "general" ? "?general=true" : mtState.filter ? `?projectId=${mtState.filter}` : "";
  try {
    mtState.list = await apiRequest(`/api/meetings${q}`);
  } catch (e) {
    host.innerHTML = `<div class="card"><h3>Meetings failed to load</h3><p>${mtEsc(e.message)}</p></div>`;
    return;
  }
  host.innerHTML = mtListHtml();
  if (mtState.newFor !== undefined) {
    document.getElementById("mtNewHost").innerHTML = mtNewFormHtml(mtState.newFor);
    mtState.newFor = undefined;
    document.querySelector("#mtNewForm [name=title]")?.focus();
  }
}

// ── One meeting ──────────────────────────────────────────────────────────────

function mtLocked() {
  const m = mtState.d?.meeting;
  return !m?.canEdit || (m.status === "Issued" && !mtState.revising);
}

function mtAttendeeRow(a, i, locked) {
  const user = a.userId ? mtUser(a.userId) : null;
  const noEmail = !a.email && !(a.userId ? user?.hasEmail : a.externalEmail);
  return `<div class="mt-att" data-att="${i}">
    <span class="mt-att-name">${mtEsc(a.name || a.externalName)}${a.userId ? "" : ` <span class="mt-tag">outside PD</span>`}</span>
    ${a.userId ? "" : `<input data-att-email="${i}" value="${mtEsc(a.externalEmail || "")}" placeholder="email (optional)" ${locked ? "disabled" : ""} />`}
    ${noEmail && a.userId ? `<span class="mt-tag mt-tag-warn" title="Won't be on the email draft">no email</span>` : ""}
    <select data-att-attendance="${i}" ${locked ? "disabled" : ""}>
      <option ${a.attendance === "Attended" ? "selected" : ""}>Attended</option>
      <option ${a.attendance === "Apologies" ? "selected" : ""}>Apologies</option>
    </select>
    ${locked ? "" : `<button type="button" class="mt-x" data-att-remove="${i}" title="Remove">×</button>`}
  </div>`;
}

function mtActionRow(a, issued, canEdit) {
  const ext = !a.ownerUserId && a.externalOwnerName;
  const flags = [
    a.isDraft ? "" : a.status === "Done" ? `<span class="mt-tag mt-tag-ok">Done</span>` : "",
    a.overdue ? `<span class="mt-tag mt-tag-bad">Overdue</span>` : "",
    a.noMyTasks ? `<span class="mt-tag mt-tag-warn" title="This owner doesn't have My Tasks, so it won't reach their My Day">no My Tasks access — chase manually</span>` : "",
    ext ? `<span class="mt-tag">outside PD — chase manually</span>` : "",
    a.status === "WithOthers" ? `<span class="mt-tag" title="The owner stays accountable and chases it">with ${mtEsc(a.withName || "someone")}</span>` : ""
  ].join("");
  const dis = canEdit ? "" : "disabled";
  return `<tr data-action="${a.id}">
    <td><input data-af="text" value="${mtEsc(a.text)}" maxlength="200" ${dis} /><div class="mt-flags">${flags}</div></td>
    <td>
      <select data-af="owner" ${dis}>${mtOwnerOptions(a.ownerUserId, ext)}</select>
      <input data-af="external" class="${ext ? "" : "hidden"}" value="${mtEsc(a.externalOwnerName || "")}" placeholder="Name and company" maxlength="200" ${dis} />
    </td>
    <td><input type="date" data-af="due" value="${a.dueDate || ""}" ${dis} /></td>
    <td><input type="number" data-af="est" min="0.25" step="0.25" value="${a.estHours ?? ""}" ${dis} /></td>
    ${issued ? `<td><select data-af="status" ${dis}>${["ToDo", "InProgress", "Done"].map(s =>
      `<option value="${s}" ${a.status === s ? "selected" : ""}>${s === "ToDo" ? "To do" : s === "InProgress" ? "In progress" : s}</option>`).join("")}
      ${a.status === "Blocked" ? `<option value="Blocked" selected disabled>Blocked</option>` : ""}
      ${a.status === "WithOthers" ? `<option value="WithOthers" selected>With others</option>` : ""}</select></td>` : ""}
    <td>${canEdit ? `<button type="button" class="mt-x" data-action-remove="${a.id}" title="Remove action">×</button>` : ""}</td>
  </tr>`;
}

// Open actions from the project's earlier meetings. On a draft they're live and can be closed,
// re-dated, reassigned or commented on here; once issued they show as they stood at issue.
function mtCarriedHtml() {
  const { meeting: m, carried = [], carriedFrozen } = mtState.d;
  const live = !carriedFrozen && m.canEdit;
  const rows = carried.map(c => {
    const ext = !c.ownerUserId && c.externalOwnerName;
    const flags = [
      c.overdue ? `<span class="mt-tag mt-tag-bad">Overdue</span>` : "",
      c.noMyTasks ? `<span class="mt-tag mt-tag-warn">no My Tasks access — chase manually</span>` : "",
      ext && !carriedFrozen ? `<span class="mt-tag">outside PD — chase manually</span>` : ""
    ].join("");
    const status = c.status === "ToDo" ? "To do" : c.status === "InProgress" ? "In progress"
      : c.status === "WithOthers" ? `With ${c.withName || "others"}` : c.status;
    return `<tr data-cf-row="${c.taskId}" class="${c.overdue ? "mt-row-overdue" : ""}">
      <td><strong>${mtEsc(c.text)}</strong>
        <span class="mt-sub">From <a href="#meetings/${c.sourceMeetingId}">${mtEsc(c.sourceMeetingTitle)}</a> · ${mtUkDate(c.sourceMeetingDate)}</span>
        ${c.latestComment ? `<span class="mt-sub mt-latest">Latest: ${mtEsc(c.latestComment)}</span>` : ""}
        ${flags ? `<div class="mt-flags">${flags}</div>` : ""}</td>
      <td>${live
        ? `<select data-cf="owner">${mtOwnerOptions(c.ownerUserId, ext)}</select>
           <input data-cf="external" class="${ext ? "" : "hidden"}" value="${mtEsc(c.externalOwnerName || "")}" placeholder="Name and company" maxlength="200" />`
        : mtEsc(c.ownerName)}</td>
      <td>${live ? `<input type="date" data-cf="due" value="${c.dueDate || ""}" />` : mtUkDate(c.dueDate) || "–"}</td>
      <td>${mtEsc(status)}</td>
      ${live ? `<td class="mt-cf-buttons">
        <button type="button" class="secondary-btn" data-cf-close="${c.taskId}">Close</button>
        <button type="button" class="secondary-btn" data-cf-comment="${c.taskId}">Comment</button></td>` : ""}
    </tr>`;
  }).join("");

  return `<section class="card mt-section">
    <h3>${carriedFrozen ? "Previous actions (status when issued)" : "Actions carried forward"} <span class="mt-count">${carried.length}</span></h3>
    <p class="mt-muted">${carriedFrozen
      ? "Open actions from this project's earlier meetings, as they stood when this meeting was issued."
      : "Open actions from this project's earlier meetings. Changes save straight to the action and its owner's My Day."}</p>
    ${carried.length ? `<div class="mt-scroll"><table class="mt-table mt-carried-table">
      <thead><tr><th>Action</th><th>Owner</th><th>Due</th><th>Status</th>${live ? "<th></th>" : ""}</tr></thead>
      <tbody>${rows}</tbody></table></div>` : `<div class="mt-muted">No open actions from earlier meetings.</div>`}
  </section>`;
}

function mtMeetingHtml() {
  const { meeting: m, attendees, decisions, actions, revisions } = mtState.d;
  const issued = m.status === "Issued";
  const locked = mtLocked();
  const dis = locked ? "disabled" : "";
  const usersNotIn = (mtState.lookups?.users || []).filter(u => !attendees.some(a => a.userId === u.userId));

  return `
    <div class="mt-back"><button type="button" class="secondary-btn" data-mt-back>← All meetings</button></div>

    ${issued
      ? `<div class="mt-banner mt-banner-issued">Issued ${mtStamp(m.issuedAt)}${m.issuedByName ? ` by ${mtEsc(m.issuedByName)}` : ""}${m.revision ? ` · Revision ${m.revision}` : ""}.
          ${mtState.revising ? "<strong>Editing — saving makes a new revision.</strong>" : "The minutes are locked."}
          ${m.canEdit && !mtState.revising ? `<button type="button" class="secondary-btn" data-mt-revise>Revise minutes</button>` : ""}</div>`
      : `<div class="mt-banner mt-banner-draft"><strong>DRAFT</strong> — actions stay hidden from their owners until the meeting is issued.</div>`}

    <form id="mtForm" class="card mt-grid" autocomplete="off">
      <label class="mt-wide">Title<input name="title" maxlength="200" value="${mtEsc(m.title)}" required ${dis} /></label>
      <label>Date and time<input type="datetime-local" name="meetingDate" value="${m.meetingDate}" required ${dis} /></label>
      <label>Location<input name="location" maxlength="200" value="${mtEsc(m.location || "")}" ${dis} /></label>
      <div class="mt-field"><span>Project</span>
        <div class="mt-project">${m.projectName ? mtEsc(m.projectName) : "General / team meeting"}
          ${m.projectFolderUrl ? ` · <a href="${mtEsc(m.projectFolderUrl)}" target="_blank" rel="noopener">Project folder ↗</a>` : ""}</div>
      </div>
      <label>Phase<select name="phaseId" ${dis || (!m.projectId ? "disabled" : "")}>${mtPhaseOptions(m.projectId, m.phaseId)}</select></label>

      <div class="mt-wide mt-section">
        <h3>Attendees</h3>
        <div id="mtAttendees">${attendees.map((a, i) => mtAttendeeRow(a, i, locked)).join("") || `<div class="mt-muted">No one yet.</div>`}</div>
        ${locked ? "" : `<div class="mt-add-row">
          <select id="mtAddUser"><option value="">Add someone from PD…</option>${usersNotIn.map(u => `<option value="${u.userId}">${mtEsc(u.name)}</option>`).join("")}</select>
          <input id="mtAddExtName" placeholder="…or someone outside PD: name" maxlength="200" />
          <input id="mtAddExtEmail" placeholder="email (optional)" maxlength="250" />
          <button type="button" class="secondary-btn" data-mt-add-ext>Add</button>
        </div>`}
      </div>

      <div class="mt-wide mt-section">
        <div class="mt-minutes-head">
          <h3>Minutes</h3>
          <div class="mt-tabs">
            <button type="button" class="${mtState.preview ? "" : "active"}" data-mt-preview="0">Write</button>
            <button type="button" class="${mtState.preview ? "active" : ""}" data-mt-preview="1">Preview</button>
          </div>
        </div>
        <textarea name="minutes" rows="14" class="${mtState.preview ? "hidden" : ""}" ${dis}
          placeholder="# Heading&#10;- bullet point&#10;1. numbered point&#10;**bold** and *italic*">${mtEsc(m.minutes || "")}</textarea>
        <div id="mtPreview" class="mt-preview ${mtState.preview ? "" : "hidden"}">${mtMarkdown(m.minutes)}</div>
      </div>

      <div class="mt-wide mt-section">
        <h3>Decisions</h3>
        <div id="mtDecisions">${decisions.map((d, i) => `<div class="mt-dec"><span>${i + 1}.</span><input data-dec="${i}" value="${mtEsc(d)}" maxlength="1000" ${dis} />${locked ? "" : `<button type="button" class="mt-x" data-dec-remove="${i}">×</button>`}</div>`).join("") || `<div class="mt-muted">None yet.</div>`}</div>
        ${locked ? "" : `<button type="button" class="secondary-btn" data-mt-add-dec>Add decision</button>`}
      </div>

      <div class="mt-wide mt-section mt-background">
        <h3>Background / research</h3>
        <p class="mt-muted">Context gathered for the meeting. It prints in its own section after the minutes, never as part of them.</p>
        ${mtState.preview || locked
          ? (m.background ? `<div class="mt-preview">${mtMarkdown(m.background)}</div>` : `<div class="mt-muted">None.</div>`)
          : `<textarea name="background" rows="5" placeholder="Research, links and context, e.g. supplier options found before the meeting (with sources)">${mtEsc(m.background || "")}</textarea>`}
        ${(mtState.d.notes || []).length ? `<div class="mt-notes-linked"><strong>Project notes for this meeting</strong>${mtState.d.notes.map(mtNoteHtml).join("")}</div>` : ""}
      </div>

      ${m.canEdit && (!issued || mtState.revising) ? `<div class="mt-wide mt-actions">
        <button type="submit" class="primary-btn">${issued ? `Save as revision ${m.revision + 1}` : "Save draft"}</button>
        ${mtState.revising ? `<button type="button" class="secondary-btn" data-mt-cancel-revise>Cancel</button>` : ""}
        <span class="mt-dirty ${mtState.dirty ? "" : "hidden"}">Unsaved changes</span>
      </div>` : ""}
    </form>

    ${m.projectId ? mtCarriedHtml() : ""}

    <section class="card mt-section">
      <h3>Actions <span class="mt-count">${actions.filter(a => a.status !== "Done").length} open / ${actions.length}</span></h3>
      <p class="mt-muted">Changes save as you go. ${issued ? "Owners see these on My Day." : "Every action needs an owner before you can issue. The due date is optional: undated actions show under No date on the owner's My Day."}</p>
      <table class="mt-table mt-actions-table">
        <thead><tr><th>Action</th><th>Owner</th><th>Due</th><th>Est. h</th>${issued ? "<th>Status</th>" : ""}<th></th></tr></thead>
        <tbody>${actions.map(a => mtActionRow(a, issued, m.canEdit)).join("") || `<tr><td colspan="6" class="mt-muted">No actions yet.</td></tr>`}</tbody>
      </table>
      ${m.canEdit ? `<form id="mtActionForm" class="mt-add-action" autocomplete="off">
        <input name="text" maxlength="200" placeholder="New action…" required />
        <select name="owner">${mtOwnerOptions(null, false)}</select>
        <input name="external" class="hidden" placeholder="Name and company" maxlength="200" />
        <input type="date" name="due" />
        <input type="number" name="est" min="0.25" step="0.25" placeholder="Est. h" />
        <button type="submit" class="secondary-btn">Add action</button>
      </form>` : ""}
    </section>

    <section class="card mt-output">
      <div class="mt-actions">
        ${!issued && m.canEdit ? `<button type="button" class="primary-btn" data-mt-issue>Issue minutes</button>` : ""}
        <button type="button" class="secondary-btn" data-mt-pdf>Download PDF</button>
        <button type="button" class="secondary-btn" data-mt-copy="all">Copy</button>
        <button type="button" class="secondary-btn" data-mt-copy="actions">Copy actions only</button>
        <button type="button" class="secondary-btn" data-mt-eml>Open in Outlook</button>
        <a href="#" data-mt-mailto>Plain email</a>
      </div>
      <p class="mt-muted">
        ${m.emailDraftGeneratedAt ? `Email draft generated ${mtStamp(m.emailDraftGeneratedAt)}${m.emailDraftGeneratedByName ? ` by ${mtEsc(m.emailDraftGeneratedByName)}` : ""}. ` : ""}
        ${m.pdfFile ? `Issued PDF saved on PC5 at <code>${mtEsc(m.pdfFile)}</code>${m.projectFolderUrl ? " — upload it to the project folder." : "."}` : ""}
        ${!issued ? "Draft copies, PDFs and emails carry a DRAFT banner." : ""}
      </p>
      ${revisions.length ? `<p class="mt-muted">Earlier versions kept: ${revisions.map(r => `rev ${r.revision} (replaced ${mtStamp(r.changedAt)}${r.changedByName ? ` by ${mtEsc(r.changedByName)}` : ""})`).join(", ")}.</p>` : ""}
    </section>
    <p class="mt-muted mt-foot">Set up by ${mtEsc(m.createdByName || "")} · ${mtStamp(m.createdAt)}</p>`;
}

function mtRenderMeeting() {
  document.getElementById("meetingsContent").innerHTML = mtMeetingHtml();
}

async function mtOpen(id) {
  const host = document.getElementById("meetingsContent");
  host.innerHTML = `<div class="card mt-muted">Loading meeting…</div>`;
  try {
    await mtLoadLookups();
    mtState.d = await apiRequest(`/api/meetings/${id}`);
  } catch (e) {
    host.innerHTML = `<div class="card"><h3>That meeting couldn't be opened</h3><p>${mtEsc(e.message)}</p>
      <button type="button" class="secondary-btn" data-mt-back>← All meetings</button></div>`;
    return;
  }
  mtState.view = "meeting";
  mtState.dirty = false;
  mtState.revising = false;
  mtState.preview = mtState.d.meeting.status === "Issued";
  mtSetHash(id);
  mtRenderMeeting();
}

// Current header / attendees / minutes / decisions from the form (attendees and decisions are
// kept in mtState.d as they're edited, so re-renders don't lose them)
function mtCollect() {
  const f = document.getElementById("mtForm");
  const d = mtState.d;
  return {
    title: f.elements.title.value,
    meetingDate: f.meetingDate.value,
    location: f.location.value,
    phaseId: f.phaseId.value ? Number(f.phaseId.value) : null,
    minutes: f.minutes.value,
    background: f.background ? f.background.value : (mtState.d.meeting.background ?? ""),
    attendees: d.attendees.map(a => ({ userId: a.userId || null, externalName: a.userId ? null : a.externalName, externalEmail: a.userId ? null : a.externalEmail, attendance: a.attendance })),
    decisions: d.decisions
  };
}

// Keep typed values when the page re-renders for an attendee / decision change
function mtSyncForm() {
  const f = document.getElementById("mtForm");
  if (!f || mtLocked()) return;
  const m = mtState.d.meeting;
  m.title = f.elements.title.value;
  m.meetingDate = f.meetingDate.value;
  m.location = f.location.value;
  m.phaseId = f.phaseId.value ? Number(f.phaseId.value) : null;
  m.minutes = f.minutes.value;
  if (f.background) m.background = f.background.value;
  document.querySelectorAll("[data-dec]").forEach(el => { mtState.d.decisions[Number(el.dataset.dec)] = el.value; });
  document.querySelectorAll("[data-att-email]").forEach(el => { mtState.d.attendees[Number(el.dataset.attEmail)].externalEmail = el.value; });
}

async function mtSave() {
  mtSyncForm();
  const id = mtState.d.meeting.id;
  if (mtState.d.meeting.status === "Issued" && !confirm(`Save these changes as revision ${mtState.d.meeting.revision + 1}? The current version is kept.`)) return false;
  try {
    const res = await apiRequest(`/api/meetings/${id}`, { method: "PUT", body: JSON.stringify(mtCollect()) });
    mtState.d = res.detail;
    mtState.dirty = false;
    mtState.revising = false;
    mtRenderMeeting();
    showToast(res.message, res.message.includes("couldn't") ? "error" : "success");
    return true;
  } catch (e) {
    showToast(e.message, "error");
    return false;
  }
}

// Take the server's actions, carried-forward list and status, but keep what's being typed in the
// header, attendees, minutes and decisions (they save separately, with Save draft)
function mtMerge(detail) {
  mtSyncForm();
  const keep = mtState.d.meeting;
  mtState.d.actions = detail.actions;
  mtState.d.carried = detail.carried;
  mtState.d.carriedFrozen = detail.carriedFrozen;
  mtState.d.meeting = { ...detail.meeting, title: keep.title, meetingDate: keep.meetingDate, location: keep.location, phaseId: keep.phaseId, minutes: keep.minutes };
}

// One of the carried-forward rows: close, redate, reassign or comment
// quiet: no "done" message (an Undo toast already said it)
async function mtCarried(taskId, body, quiet = false) {
  try {
    const res = await apiRequest(`/api/meetings/${mtState.d.meeting.id}/carried/${taskId}`, { method: "POST", body: JSON.stringify(body) });
    mtMerge(res.detail);
    mtRenderMeeting();
    if (!quiet) showToast(res.message, "success");
    return true;
  } catch (e) {
    showToast(e.message, "error");
    return false;
  }
}

async function mtSaveAction(row) {
  const id = Number(row.dataset.action);
  const owner = row.querySelector("[data-af=owner]").value;
  const body = {
    text: row.querySelector("[data-af=text]").value,
    ownerUserId: owner && owner !== "ext" ? Number(owner) : null,
    externalOwnerName: owner === "ext" ? row.querySelector("[data-af=external]").value : null,
    dueDate: row.querySelector("[data-af=due]").value || null,
    estHours: row.querySelector("[data-af=est]").value ? Number(row.querySelector("[data-af=est]").value) : null,
    status: row.querySelector("[data-af=status]")?.value || null
  };
  if (owner === "ext" && !body.externalOwnerName.trim()) return;   // wait for the name
  if (body.status === "Blocked") body.status = null;
  try {
    const res = await apiRequest(`/api/meetings/${mtState.d.meeting.id}/actions/${id}`, { method: "PUT", body: JSON.stringify(body) });
    mtMerge(res.detail);
    mtRenderMeeting();
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function mtIssue() {
  if (mtState.dirty && !(await mtSave())) return;
  const id = mtState.d.meeting.id;
  try {
    const res = await apiRequest(`/api/meetings/${id}/issue`, { method: "POST" });
    mtState.d = res.detail;
    mtState.preview = true;
    mtRenderMeeting();
    const notes = [
      res.pdfFile ? `The PDF is saved on PC5 at <code>${mtEsc(res.pdfFile)}</code>.` : `The PDF couldn't be saved on PC5${res.pdfError ? ` (${mtEsc(res.pdfError)})` : ""} — use Download PDF.`,
      res.chaseManually?.length ? `No My Tasks access, so chase manually: ${res.chaseManually.map(mtEsc).join(", ")}.` : ""
    ].filter(Boolean).map(n => `<p class="mt-muted">${n}</p>`).join("");
    const modal = mdModal(`
      <h3>Minutes issued</h3>
      <p>${mtEsc(res.message)}</p>${notes}
      <p><strong>Open email to attendees now?</strong></p>
      <div class="md-actions">
        <button type="button" class="primary-btn" data-yes>Open in Outlook</button>
        <button type="button" class="secondary-btn" data-no>Not now</button>
      </div>`);
    modal.querySelector("[data-no]").addEventListener("click", mdCloseModal);
    modal.querySelector("[data-yes]").addEventListener("click", async () => { mdCloseModal(); await mtEml(); });
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function mtEml() {
  try {
    await mtDownload(`/api/meetings/${mtState.d.meeting.id}/eml`);
    showToast("Email draft downloaded. Open it to get an Outlook draft with the PDF attached.", "success");
    mtState.d = await apiRequest(`/api/meetings/${mtState.d.meeting.id}`);
    if (!mtState.dirty) mtRenderMeeting();
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function mtMailto() {
  try {
    const r = await apiRequest(`/api/meetings/${mtState.d.meeting.id}/minutes-html`);
    const d = mtState.d;
    const open = d.actions.filter(a => a.status !== "Done").length;
    let body = `${d.meeting.title}\n${mtWhen(d.meeting.meetingDate)}\n${d.actions.length} action${d.actions.length === 1 ? "" : "s"} (${open} open).\n\n`
      + `Minutes: ${r.link}\n\n(Paste the full minutes here with the Copy button.)`;
    const to = r.recipients.map(x => x.email).join(",");
    let url = `mailto:${encodeURIComponent(to).replace(/%40/g, "@").replace(/%2C/g, ",")}?subject=${encodeURIComponent(r.subject)}&body=${encodeURIComponent(body)}`;
    while (url.length > 1500 && body.length > 40) {   // keep it short enough for every mail client
      body = body.slice(0, body.length - 50);
      url = `mailto:${encodeURIComponent(to).replace(/%40/g, "@").replace(/%2C/g, ",")}?subject=${encodeURIComponent(r.subject)}&body=${encodeURIComponent(body)}`;
    }
    window.location.href = url;
    if (r.noEmail.length) showToast(`No email address for: ${r.noEmail.join(", ")}`, "info");
  } catch (e) {
    showToast(e.message, "error");
  }
}

// ── Events ───────────────────────────────────────────────────────────────────

function mtBind() {
  const host = document.getElementById("meetingsContent");
  if (host.dataset.bound) return;
  host.dataset.bound = "1";

  host.addEventListener("click", async e => {
    const row = e.target.closest("[data-mt-open]");
    if (row && !e.target.closest("button, a, input, select")) { await mtOpen(Number(row.dataset.mtOpen)); return; }
    const el = e.target.closest("button, a");
    if (!el) return;
    const ds = el.dataset;

    if (ds.mtBack !== undefined) {
      if (mtState.dirty && !confirm("Leave without saving your changes?")) return;
      await mtShowList();
    } else if (el.id === "mtNewBtn") {
      document.getElementById("mtNewHost").innerHTML = mtNewFormHtml(
        mtState.filter && mtState.filter !== "general" ? Number(mtState.filter) : null);
      document.querySelector("#mtNewForm [name=title]")?.focus();
    } else if (ds.mtNewCancel !== undefined) {
      document.getElementById("mtNewHost").innerHTML = "";
    } else if (ds.mtRevise !== undefined) {
      mtState.revising = true; mtState.preview = false; mtRenderMeeting();
    } else if (ds.mtCancelRevise !== undefined) {
      await mtOpen(mtState.d.meeting.id);
    } else if (ds.mtPreview !== undefined) {
      mtSyncForm();
      mtState.preview = ds.mtPreview === "1";
      mtRenderMeeting();
    } else if (ds.mtAddExt !== undefined) {
      const name = document.getElementById("mtAddExtName").value.trim();
      if (!name) { showToast("Type the person's name.", "error"); return; }
      mtSyncForm();
      mtState.d.attendees.push({ userId: null, name, externalName: name, externalEmail: document.getElementById("mtAddExtEmail").value.trim(), attendance: "Attended" });
      mtState.dirty = true;
      mtRenderMeeting();
    } else if (ds.attRemove !== undefined) {
      mtSyncForm();
      mtState.d.attendees.splice(Number(ds.attRemove), 1);
      mtState.dirty = true;
      mtRenderMeeting();
    } else if (ds.mtAddDec !== undefined) {
      mtSyncForm();
      mtState.d.decisions.push("");
      mtState.dirty = true;
      mtRenderMeeting();
      [...document.querySelectorAll("[data-dec]")].pop()?.focus();
    } else if (ds.decRemove !== undefined) {
      mtSyncForm();
      mtState.d.decisions.splice(Number(ds.decRemove), 1);
      mtState.dirty = true;
      mtRenderMeeting();
    } else if (ds.actionRemove !== undefined) {
      // Gone at once with Undo for 5 s, then saved as cancelled (kept in the history)
      const tr = el.closest("tr");
      const text = tr.querySelector("[data-af=text]")?.value?.trim() || "the action";
      pdUndoable({
        message: `Removed “${text.length > 40 ? text.slice(0, 38) + "…" : text}”`,
        apply: () => { tr.hidden = true; },
        revert: () => { tr.hidden = false; },
        commit: async () => {
          tr.querySelector("[data-af=status]")?.remove();
          const status = document.createElement("input");
          status.type = "hidden"; status.dataset.af = "status"; status.value = "Cancelled";
          tr.appendChild(status);
          await mtSaveAction(tr);
        }
      });
    } else if (ds.cfClose) {
      // Closed at once with Undo for 5 s; it's saved when the Undo goes
      const id = Number(ds.cfClose);
      const tr = el.closest("tr");
      pdUndoable({
        message: "Action closed as done",
        apply: () => { if (tr) tr.hidden = true; },
        revert: () => { if (tr) tr.hidden = false; },
        commit: async () => { if (!(await mtCarried(id, { do: "close" }, true)) && tr) tr.hidden = false; }
      });
    } else if (ds.cfComment) {
      const id = Number(ds.cfComment);
      const c = mtState.d.carried.find(x => x.taskId === id);
      const modal = mdModal(`
        <h3>Comment on this action</h3>
        <p class="mt-muted">${mtEsc(c?.text || "")}</p>
        <form id="mtCfCommentForm" class="form-stack">
          <textarea name="text" rows="3" maxlength="2000" required placeholder="e.g. Supplier has confirmed delivery for next week"></textarea>
          <div class="md-actions"><button type="submit" class="primary-btn">Add comment</button><button type="button" class="secondary-btn" data-no>Cancel</button></div>
        </form>`);
      modal.querySelector("[data-no]").addEventListener("click", mdCloseModal);
      modal.querySelector("#mtCfCommentForm").addEventListener("submit", async ev => {
        ev.preventDefault();
        const text = ev.target.elements.text.value.trim();
        if (text && await mtCarried(id, { do: "comment", text })) mdCloseModal();
      });
    } else if (ds.mtIssue !== undefined) {
      await mtIssue();
    } else if (ds.mtPdf !== undefined) {
      try { await mtDownload(`/api/meetings/${mtState.d.meeting.id}/pdf`); } catch (err) { showToast(err.message, "error"); }
    } else if (ds.mtCopy) {
      try {
        const r = await apiRequest(`/api/meetings/${mtState.d.meeting.id}/minutes-html`);
        const ok = ds.mtCopy === "actions" ? await mtCopy(r.actionsHtml, r.actionsText) : await mtCopy(r.html, r.text);
        showToast(ok ? (ds.mtCopy === "actions" ? "Actions copied. Paste them into Outlook." : "Minutes copied. Paste them into Outlook.")
                     : "Couldn't copy. Try Download PDF or Open in Outlook.", ok ? "success" : "error");
      } catch (err) { showToast(err.message, "error"); }
    } else if (ds.mtEml !== undefined) {
      await mtEml();
    } else if (ds.mtMailto !== undefined) {
      e.preventDefault();
      await mtMailto();
    }
  });

  host.addEventListener("keydown", async e => {
    const row = e.target.closest?.("[data-mt-open]");
    if (row && e.key === "Enter") await mtOpen(Number(row.dataset.mtOpen));
  });

  host.addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target;
    if (f.id === "mtNewForm") {
      try {
        const res = await apiRequest("/api/meetings", {
          method: "POST",
          body: JSON.stringify({
            title: f.elements.title.value, meetingDate: f.meetingDate.value, location: f.location.value,
            projectId: f.projectId.value ? Number(f.projectId.value) : null,
            phaseId: f.phaseId.value ? Number(f.phaseId.value) : null
          })
        });
        showToast(res.message, "success");
        await mtOpen(res.id);
      } catch (err) { showToast(err.message, "error"); }
    } else if (f.id === "mtForm") {
      await mtSave();
    } else if (f.id === "mtActionForm") {
      const owner = f.owner.value;
      try {
        const res = await apiRequest(`/api/meetings/${mtState.d.meeting.id}/actions`, {
          method: "POST",
          body: JSON.stringify({
            text: f.elements.text.value,
            ownerUserId: owner && owner !== "ext" ? Number(owner) : null,
            externalOwnerName: owner === "ext" ? f.external.value : null,
            dueDate: f.due.value || null,
            estHours: f.est.value ? Number(f.est.value) : null
          })
        });
        mtMerge(res.detail);
        mtRenderMeeting();
        document.querySelector("#mtActionForm [name=text]")?.focus();
      } catch (err) { showToast(err.message, "error"); }
    }
  });

  host.addEventListener("change", async e => {
    const el = e.target;
    if (el.id === "mtFilter") { mtState.filter = el.value; await mtShowList(); return; }

    // Carried-forward rows save straight to the action
    const cfRow = el.closest("tr[data-cf-row]");
    if (cfRow) {
      const id = Number(cfRow.dataset.cfRow);
      if (el.dataset.cf === "due" && el.value) await mtCarried(id, { do: "redate", dueDate: el.value });
      if (el.dataset.cf === "owner") {
        const box = cfRow.querySelector("[data-cf=external]");
        box.classList.toggle("hidden", el.value !== "ext");
        if (el.value === "ext") box.focus();
        else if (el.value) await mtCarried(id, { do: "reassign", ownerUserId: Number(el.value) });
      }
      if (el.dataset.cf === "external" && el.value.trim()) await mtCarried(id, { do: "reassign", externalOwnerName: el.value });
      return;
    }
    if (el.form?.id === "mtNewForm" && el.name === "projectId") { el.form.phaseId.innerHTML = mtPhaseOptions(el.value || null, null); return; }
    if (el.id === "mtAddUser" && el.value) {
      mtSyncForm();
      const u = mtUser(Number(el.value));
      mtState.d.attendees.push({ userId: u.userId, name: u.name, attendance: "Attended" });
      mtState.dirty = true;
      mtRenderMeeting();
      return;
    }
    if (el.dataset.attAttendance !== undefined) {
      mtState.d.attendees[Number(el.dataset.attAttendance)].attendance = el.value;
      mtState.dirty = true;
      return;
    }
    // Owner "Someone outside PD…" shows the name box
    if (el.dataset.af === "owner" || (el.form?.id === "mtActionForm" && el.name === "owner")) {
      const box = el.parentElement.querySelector("[data-af=external]") || el.form?.external;
      box?.classList.toggle("hidden", el.value !== "ext");
      if (el.value === "ext") { box?.focus(); if (el.dataset.af) return; }
    }
    const row = el.closest("tr[data-action]");
    if (row) await mtSaveAction(row);
  });

  host.addEventListener("input", e => {
    if (e.target.closest("#mtForm")) {
      mtState.dirty = true;
      document.querySelector(".mt-dirty")?.classList.remove("hidden");
    }
  });

  window.addEventListener("beforeunload", e => {
    if (mtState.view === "meeting" && mtState.dirty) { e.preventDefault(); e.returnValue = ""; }
  });
}

// ── Project drawer › a meeting's minutes ────────────────────────────────────
// Read the minutes inside the drawer (same HTML as the email and PDF), with Back to the list
// it came from, so looking at a meeting never leaves the project.

async function mtDrawerMeeting(content, meetingId, backLabel, back) {
  content.innerHTML = `<div class="mt-muted" style="padding:16px;">Loading the minutes…</div>`;
  let r;
  try {
    r = await apiRequest(`/api/meetings/${meetingId}/minutes-html`);
  } catch (e) {
    content.innerHTML = `<div class="mt-muted" style="padding:16px;">${mtEsc(e.message)}</div>`;
    return;
  }
  content.innerHTML = `
    <div class="mt-drawer-bar">
      <button type="button" class="secondary-btn" data-dm-back>← ${mtEsc(backLabel)}</button>
      <span class="mt-drawer-bar-right">
        <button type="button" class="secondary-btn" data-dm-pdf>PDF</button>
        <button type="button" class="primary-btn" data-dm-open>Open in Meetings</button>
      </span>
    </div>
    <div class="mt-drawer-minutes">${r.html}</div>`;
  content.querySelector("[data-dm-back]").addEventListener("click", back);
  content.querySelector("[data-dm-pdf]").addEventListener("click", async () => {
    try { await mtDownload(`/api/meetings/${meetingId}/pdf`); } catch (e) { showToast(e.message, "error"); }
  });
  content.querySelector("[data-dm-open]").addEventListener("click", () => {
    document.getElementById("projDetailClose")?.click();
    mtState.pendingId = meetingId;
    navigateTo("meetings");
  });
}

// ── Project drawer › Meetings tab ───────────────────────────────────────────

async function meetingsProjectTab(content, projectId) {
  let rows;
  try {
    rows = await apiRequest(`/api/projects/${projectId}/meetings`);
  } catch (e) {
    content.innerHTML = `<div class="mt-muted" style="padding:16px;">${mtEsc(e.message)}</div>`;
    return;
  }
  content.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <strong>${rows.length} meeting${rows.length === 1 ? "" : "s"}</strong>
      <button type="button" class="primary-btn" data-ptm-new>New meeting</button>
    </div>
    ${rows.length ? `<table class="ledger-table"><thead><tr><th>Date</th><th>Meeting</th><th>Status</th><th>Actions open</th></tr></thead><tbody>
      ${rows.map(r => `<tr data-ptm-open="${r.id}" style="cursor:pointer;" title="Read the minutes">
        <td>${mtWhen(r.meetingDate)}</td><td>${mtEsc(r.title)}</td>
        <td>${r.status}${r.revision ? ` (rev ${r.revision})` : ""}</td><td>${r.openActions} / ${r.totalActions}</td></tr>`).join("")}
    </tbody></table>` : `<div class="mt-muted">No meetings for this project yet.</div>`}`;
  content.querySelector("[data-ptm-new]").addEventListener("click", () => {
    document.getElementById("projDetailClose")?.click();
    mtState.newFor = projectId; mtState.filter = String(projectId); mtState.pendingId = null;
    navigateTo("meetings");
  });
  content.querySelectorAll("[data-ptm-open]").forEach(tr =>
    tr.addEventListener("click", () => mtDrawerMeeting(content, Number(tr.dataset.ptmOpen), "All meetings", () => meetingsProjectTab(content, projectId))));
}

// ── Project drawer › Notes tab ──────────────────────────────────────────────
// Research and context for the project, newest first; kept apart from minutes. Claude's
// research comes in through pd_add_project_note. A note can be linked to one of the project's
// meetings, and then also shows under that meeting's Background section.

const MT_NOTE_SOURCES = { Research: "Research via Claude", Mcp: "Added by Claude", Manual: "" };

function mtNoteHtml(n) {
  const when = mtUtc(n.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
  return `
    <article class="mt-note" data-note="${n.id}">
      <header>
        <strong>${mtEsc(n.title)}</strong>
        ${MT_NOTE_SOURCES[n.source] ? `<span class="mt-tag mt-tag-research">${MT_NOTE_SOURCES[n.source]}</span>` : ""}
        <span class="mt-muted">${mtEsc(n.createdByName || "")} · ${when}${n.meetingId ? ` · for <a href="#meetings/${n.meetingId}">${mtEsc(n.meetingTitle || "a meeting")}</a>` : ""}</span>
      </header>
      ${n.body ? `<div class="mt-preview mt-note-body">${mtMarkdown(n.body)}</div>` : ""}
      ${n.links?.length ? `<ul class="mt-note-links">${n.links.map(l => `<li><a href="${mtEsc(l)}" target="_blank" rel="noopener noreferrer">${mtEsc(l)}</a></li>`).join("")}</ul>` : ""}
    </article>`;
}

async function meetingsProjectNotesTab(content, projectId) {
  let notes, meetings = [];
  try {
    [notes, meetings] = await Promise.all([
      apiRequest(`/api/projects/${projectId}/notes`),
      window.hasFeature?.("Meetings") ? apiRequest(`/api/projects/${projectId}/meetings`).catch(() => []) : Promise.resolve([])
    ]);
  } catch (e) {
    content.innerHTML = `<div class="mt-muted" style="padding:16px;">${mtEsc(e.message)}</div>`;
    return;
  }
  let editing = null;   // a note's id, "new", or null
  const meetingOptions = sel => `<option value="">No meeting</option>${meetings.map(m =>
    `<option value="${m.id}" ${Number(sel) === m.id ? "selected" : ""}>${mtWhen(m.meetingDate)} · ${mtEsc(m.title)}</option>`).join("")}`;
  const form = n => `
    <form class="mt-note-form" data-note-form="${n?.id || "new"}" autocomplete="off">
      <label>Title<input name="title" maxlength="200" value="${mtEsc(n?.title || "")}" required /></label>
      <label>Note <span class="mt-muted">(markdown: # heading, - bullet, **bold**)</span><textarea name="body" rows="8">${mtEsc(n?.body || "")}</textarea></label>
      <label>Links <span class="mt-muted">(one per line)</span><textarea name="links" rows="3" placeholder="https://…">${mtEsc((n?.links || []).join("\n"))}</textarea></label>
      ${meetings.length ? `<label>Show under a meeting's Background<select name="meetingId">${meetingOptions(n?.meetingId)}</select></label>` : ""}
      <div class="mt-actions">
        <button type="submit" class="primary-btn">${n ? "Save note" : "Add note"}</button>
        <button type="button" class="secondary-btn" data-note-cancel>Cancel</button>
        ${n?.canEdit ? `<button type="button" class="secondary-btn mt-danger" data-note-remove="${n.id}">Remove</button>` : ""}
      </div>
    </form>`;
  const draw = () => {
    content.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;">
        <span><strong>${notes.length} note${notes.length === 1 ? "" : "s"}</strong>
          <span class="mt-muted"> · research and context, kept apart from meeting minutes</span></span>
        ${editing ? "" : `<button type="button" class="primary-btn" data-note-new>Add note</button>`}
      </div>
      ${editing === "new" ? form(null) : ""}
      <div class="mt-notes">${notes.map(n => editing === n.id ? form(n)
        : mtNoteHtml(n).replace("</header>", `${n.canEdit && !editing ? `<button type="button" class="mt-note-edit" data-note-edit="${n.id}">Edit</button>` : ""}</header>`)).join("")
        || (editing ? "" : `<div class="mt-muted">No notes yet. Ask Claude to research something for this project, or add one here.</div>`)}</div>`;
  };
  const reload = async () => { notes = await apiRequest(`/api/projects/${projectId}/notes`); editing = null; draw(); };
  draw();

  content.onclick = async e => {
    const el = e.target.closest("button");
    if (!el) return;
    if (el.dataset.noteNew !== undefined) { editing = "new"; draw(); content.querySelector("input[name=title]")?.focus(); }
    else if (el.dataset.noteEdit) { editing = Number(el.dataset.noteEdit); draw(); }
    else if (el.dataset.noteCancel !== undefined) { editing = null; draw(); }
    else if (el.dataset.noteRemove) {
      if (!confirm("Remove this note? It can't be brought back.")) return;
      try {
        const res = await apiRequest(`/api/projects/${projectId}/notes/${el.dataset.noteRemove}`, { method: "DELETE" });
        showToast(res.message, "success");
        await reload();
      } catch (err) { showToast(err.message, "error"); }
    }
  };
  content.onsubmit = async e => {
    const f = e.target.closest("[data-note-form]");
    if (!f) return;
    e.preventDefault();
    const id = f.dataset.noteForm;
    const body = {
      title: f.elements.title.value, body: f.elements.body.value,
      links: f.elements.links.value.split("\n").map(s => s.trim()).filter(Boolean),
      meetingId: f.elements.meetingId?.value ? Number(f.elements.meetingId.value) : null
    };
    try {
      const res = await apiRequest(`/api/projects/${projectId}/notes${id === "new" ? "" : `/${id}`}`,
        { method: id === "new" ? "POST" : "PUT", body: JSON.stringify(body) });
      showToast(res.message, "success");
      await reload();
    } catch (err) { showToast(err.message, "error"); }
  };
}

// ── Project drawer › Actions tab ────────────────────────────────────────────
// Every published meeting action on the project, filtered by owner, status, meeting or overdue.
// Status, owner and due date change in place (where canEdit), comments open a small prompt,
// and the meeting name shows its minutes in the drawer.

const MT_STATUS_FILTERS = [
  ["open", "Open"], ["all", "All"], ["ToDo", "To do"], ["InProgress", "In progress"], ["Blocked", "Blocked"], ["Done", "Done"]
];
const MT_ACTION_STATUSES = [["ToDo", "To do"], ["InProgress", "In progress"], ["Blocked", "Blocked"], ["Done", "Done"]];

// "Actions (3 open · 1 overdue)" on the tab itself
async function meetingsActionsTabCount(projectId, counts) {
  const tab = document.querySelector('.proj-detail-tab[data-tab="actions"]');
  if (!tab) return;
  try {
    const r = counts || await apiRequest(`/api/projects/${projectId}/actions`);
    tab.textContent = `Actions (${r.open} open${r.overdue ? ` · ${r.overdue} overdue` : ""})`;
  } catch { /* the tab still works without counts */ }
}

// Kept across a trip to a meeting's minutes and back
const mtPaFilter = { projectId: null, owner: "", status: "open", meeting: "", overdue: false };

async function meetingsProjectActionsTab(content, projectId) {
  let data;
  try {
    [data] = await Promise.all([apiRequest(`/api/projects/${projectId}/actions`), mtLoadLookups()]);
  } catch (e) {
    content.innerHTML = `<div class="mt-muted" style="padding:16px;">${mtEsc(e.message)}</div>`;
    return;
  }
  const all = data.actions;
  const f = mtPaFilter;
  if (f.projectId !== projectId) Object.assign(f, { projectId, owner: "", status: "open", meeting: "", overdue: false });
  // Tasks added for the project in My Day (or on the phone, or by Claude) have no source meeting
  const meetings = [...new Map(all.filter(a => a.sourceMeetingId).map(a => [a.sourceMeetingId, a])).values()]
    .sort((a, b) => b.sourceMeetingDate.localeCompare(a.sourceMeetingDate));
  const hasTasks = all.some(a => !a.sourceMeetingId);
  const label = s => MT_ACTION_STATUSES.find(x => x[0] === s)?.[1] || s;
  const today = mtYmd(new Date());
  const counts = () => {
    const open = all.filter(a => a.status !== "Done").length;
    const overdue = all.filter(a => a.overdue).length;
    return { open, overdue };
  };

  const head = () => {
    const owners = [...new Set(all.map(a => a.ownerName))].sort();
    const c = counts();
    return `
      <div class="mt-pa-filters">
        <label>Owner<select data-pa="owner"><option value="">Everyone</option>${owners.map(o => `<option ${o === f.owner ? "selected" : ""}>${mtEsc(o)}</option>`).join("")}</select></label>
        <label>Status<select data-pa="status">${MT_STATUS_FILTERS.map(([v, t]) => `<option value="${v}" ${v === f.status ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label>From<select data-pa="meeting"><option value="">Everywhere</option>${hasTasks
          ? `<option value="task" ${f.meeting === "task" ? "selected" : ""}>Not from a meeting</option>` : ""}${meetings.map(m =>
          `<option value="${m.sourceMeetingId}" ${String(m.sourceMeetingId) === f.meeting ? "selected" : ""}>${mtUkDate(m.sourceMeetingDate)} · ${mtEsc(m.sourceMeetingTitle)}</option>`).join("")}</select></label>
        <label class="mt-pa-check"><input type="checkbox" data-pa="overdue" ${f.overdue ? "checked" : ""} /> Overdue only</label>
        <button type="button" class="secondary-btn" data-pa-page style="margin-left:auto;" title="Open these on the Actions page, with print and history">Open on Actions page ↗</button>
      </div>
      <div class="mt-muted" style="margin:6px 0 10px;">${c.open} open · ${c.overdue} overdue · ${all.length} in total${mtPaHoursText(data.hours)}</div>`;
  };

  const card = a => {
    const ext = !a.ownerUserId && a.externalOwnerName;
    const owner = a.canEdit
      ? `<select data-pa-owner aria-label="Owner">${mtOwnerOptions(a.ownerUserId, ext)}</select>
         <input data-pa-external class="${ext ? "" : "hidden"}" value="${mtEsc(a.externalOwnerName || "")}" placeholder="Name and company" maxlength="200" />`
      : `<span>${mtEsc(a.ownerName)}</span>`;
    const due = a.canEdit
      ? `<input type="date" data-pa-due value="${a.dueDate || ""}" aria-label="Due date" />`
      : `<span>${a.dueDate ? mtUkDate(a.dueDate) : "No due date"}</span>`;
    const status = a.canEdit
      ? `<select data-pa-status class="mt-pa-status mt-pa-s-${a.status}" aria-label="Status">${MT_ACTION_STATUSES.map(([v, t]) =>
          `<option value="${v}" ${v === a.status ? "selected" : ""}>${t}</option>`).join("")}
          ${a.status === "WithOthers" ? `<option value="WithOthers" selected>With others</option>` : ""}</select>`
      : `<span class="mt-tag">${a.status === "WithOthers" ? "With others" : label(a.status)}</span>`;
    return `
      <div class="mt-pa-card ${a.overdue ? "mt-pa-overdue" : ""} ${a.status === "Done" ? "mt-pa-done" : ""}" data-pa-task="${a.taskId}">
        <div class="mt-pa-top">
          <div class="mt-pa-text">${mtEsc(a.text)}
            ${a.overdue ? `<span class="mt-tag mt-tag-bad">Overdue</span>` : ""}
            ${a.noMyTasks ? `<span class="mt-tag mt-tag-warn">chase manually</span>` : ""}</div>
          ${status}
        </div>
        ${a.status === "Blocked" && a.blockedReason ? `<div class="mt-pa-blocked">Blocked: ${mtEsc(a.blockedReason)}</div>` : ""}
        ${a.status === "WithOthers" ? `<div class="mt-pa-blocked" style="color:var(--purple-dark);">With ${mtEsc(a.withName || "someone")}${a.nextChaseDate ? ` · next chase ${mtUkDate(a.nextChaseDate)}` : ""}${a.chaseCount ? ` · chased ${a.chaseCount}×` : ""} (hand-offs and chases are on the Actions page)</div>` : ""}
        <div class="mt-pa-fields">
          <label>Owner ${owner}</label>
          <label>Due ${due}</label>
          ${a.estHours != null || a.loggedHours > 0 ? `<span class="mt-pa-hours" title="Logged / estimate · hours left">${a.loggedHours > 0 ? `${mtH(a.loggedHours)} / ` : ""}${a.estHours != null ? `${mtH(a.estHours)} est` : "no estimate"}${a.status !== "Done" && a.remainingHours != null && a.loggedHours > 0 ? ` · ${mtH(a.remainingHours)} left` : ""}${a.estimateState === "Overrunning" ? ` <span class="mt-tag mt-tag-warn">+${mtH(a.varianceHours)}${a.variancePct != null ? ` (+${a.variancePct}%)` : ""}</span>` : a.estimateState === "FinishedOver" ? ` <span class="mt-tag mt-tag-warn">${a.variancePct != null ? `+${a.variancePct}% over` : "over"}</span>` : ""}</span>` : ""}
          ${a.canEdit ? `<button type="button" class="secondary-btn" data-pa-comment>Comment…</button>` : ""}
        </div>
        <div class="mt-pa-foot">
          ${a.sourceMeetingId
            ? `From <a href="#" data-pa-open="${a.sourceMeetingId}">${mtEsc(a.sourceMeetingTitle)}</a> · ${mtUkDate(a.sourceMeetingDate)}`
            : `Task added ${mtUkDate(a.sourceMeetingDate)}`}
          ${a.latestComment ? `<span class="mt-latest">Latest: ${mtEsc(a.latestComment)}</span>` : ""}
        </div>
      </div>`;
  };

  const draw = () => {
    const rows = all.filter(a =>
      (!f.owner || a.ownerName === f.owner) &&
      (f.status === "all" || (f.status === "open" ? a.status !== "Done" : a.status === f.status)) &&
      (!f.meeting || (f.meeting === "task" ? !a.sourceMeetingId : String(a.sourceMeetingId) === f.meeting)) &&
      (!f.overdue || a.overdue));
    content.innerHTML = head() + (rows.length ? `<div class="mt-pa-list">${rows.map(card).join("")}</div>`
      : `<div class="mt-muted">No actions match.</div>`);
    meetingsActionsTabCount(projectId, counts());
  };

  // One change to one action; the reply is the action as it is now
  const change = async (taskId, body) => {
    try {
      const r = await apiRequest(`/api/projects/${projectId}/actions/${taskId}`, { method: "POST", body: JSON.stringify(body) });
      const i = all.findIndex(a => a.taskId === taskId);
      if (i >= 0) all[i] = r.action;
      showToast(r.message, "success");
      draw();
      return true;
    } catch (e) {
      showToast(e.message, "error");
      draw();
      return false;
    }
  };

  // A small prompt for a comment or a blocked reason
  const ask = (a, title, placeholder, button, send) => {
    const modal = mdModal(`
      <h3>${title}</h3>
      <p class="mt-muted">${mtEsc(a.text)}</p>
      <form class="form-stack" data-pa-ask>
        <textarea name="text" rows="3" maxlength="2000" required placeholder="${placeholder}"></textarea>
        <div class="md-actions"><button type="submit" class="primary-btn">${button}</button><button type="button" class="secondary-btn" data-no>Cancel</button></div>
      </form>`);
    modal.querySelector("[data-no]").addEventListener("click", () => { mdCloseModal(); draw(); });
    modal.querySelector("[data-pa-ask]").addEventListener("submit", async ev => {
      ev.preventDefault();
      const text = ev.target.elements.text.value.trim();
      if (text && await send(text)) mdCloseModal();
    });
  };

  content.onchange = async e => {
    const el = e.target;
    const k = el.dataset.pa;
    if (k) {
      f[k] = k === "overdue" ? el.checked : el.value;
      draw();
      return;
    }
    const cardEl = el.closest("[data-pa-task]");
    if (!cardEl) return;
    const id = Number(cardEl.dataset.paTask);
    const a = all.find(x => x.taskId === id);
    if (el.matches("[data-pa-status]")) {
      if (el.value === "Blocked") ask(a, "What's it blocked by?", "e.g. Waiting for parts from the supplier", "Mark blocked",
        text => change(id, { do: "status", status: "Blocked", text }));
      else await change(id, { do: "status", status: el.value });
    } else if (el.matches("[data-pa-due]")) {
      if (el.value && el.value < today && !confirm("That date is in the past, so the action will show as overdue. Keep it?")) { el.value = a.dueDate || ""; return; }
      await change(id, { do: "redate", dueDate: el.value || null });
    } else if (el.matches("[data-pa-owner]")) {
      const box = cardEl.querySelector("[data-pa-external]");
      box.classList.toggle("hidden", el.value !== "ext");
      if (el.value === "ext") box.focus();
      else if (el.value) await change(id, { do: "reassign", ownerUserId: Number(el.value) });
    } else if (el.matches("[data-pa-external]") && el.value.trim()) {
      await change(id, { do: "reassign", externalOwnerName: el.value });
    }
  };
  content.onclick = e => {
    if (e.target.closest("[data-pa-page]")) { actionsOpenProject(projectId); return; }
    const open = e.target.closest("[data-pa-open]");
    if (open) {
      e.preventDefault();
      mtDrawerMeeting(content, Number(open.dataset.paOpen), "Back to actions", () => meetingsProjectActionsTab(content, projectId));
      return;
    }
    if (e.target.closest("[data-pa-comment]")) {
      const id = Number(e.target.closest("[data-pa-task]").dataset.paTask);
      const a = all.find(x => x.taskId === id);
      ask(a, "Comment on this action", "e.g. Supplier has confirmed delivery for next week", "Add comment", text => change(id, { do: "comment", text }));
    }
  };
  draw();
}

const meetingsModule = {
  // False when it last said "not enabled", so features.js loads it again after sign-in.
  // Set before the await, so a sign-in during the first load doesn't start a second one.
  shown: false,
  async load() {
    const host = document.getElementById("meetingsContent");
    this.shown = true;
    await featuresReady();
    if (!hasFeature("Meetings")) {
      host.innerHTML = featureNotEnabledHtml("Meetings");
      this.shown = false;
      return;
    }
    mtBind();
    try { await mtLoadLookups(true); } catch (e) {
      host.innerHTML = `<div class="card"><h3>Meetings failed to load</h3><p>${mtEsc(e.message)}</p></div>`;
      return;
    }
    const id = mtState.pendingId;
    mtState.pendingId = null;
    if (id) await mtOpen(id);
    else await mtShowList();
  }
};

window.meetingsModule = meetingsModule;
window.meetingsProjectTab = meetingsProjectTab;
window.meetingsProjectActionsTab = meetingsProjectActionsTab;
window.meetingsActionsTabCount = meetingsActionsTabCount;
