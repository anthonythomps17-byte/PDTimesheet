// ============================================================
// PROJECT PHASES — stages of a project (Design, Build, …) with their own dates and people.
// "Phases" tab in the project detail drawer, plus helpers the project forms use: while a
// project has phases its dates are set by them, and taking someone off the team takes them
// off its phases.
// ============================================================

const PH_NAMES = ["Scoping", "Design", "Procurement", "Build", "Install & commissioning", "Trials", "Handover"];

const phState = { view: null, projectId: 0, editingId: null, onChange: null, note: "" };

function phEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function phD(s)   { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); }
function phFmt(s, withYear) {
  return s ? phD(s).toLocaleDateString("en-GB", withYear ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" }) : "—";
}
function phRange(start, end) {
  const y = phD(start).getFullYear() !== phD(end).getFullYear() || phD(start).getFullYear() !== new Date().getFullYear();
  return `${phFmt(start, y)} – ${phFmt(end, y)}`;
}
function phWeeks(start, end) {
  const days = Math.round((phD(end) - phD(start)) / 86400000) + 1;
  if (days < 7) return `${days} day${days === 1 ? "" : "s"}`;
  const w = Math.round(days / 7);   // Mon 7 Sep – Fri 30 Oct reads as 8 weeks
  return `${w} wk${w === 1 ? "" : "s"}`;
}

function phFetch(projectId) { return apiRequest(`/api/projects/${projectId}/phases`); }

// ── Helpers for the project forms ─────────────────────────────────────────────

// Lock a form's start/end inputs when the project has phases. Resolves to the phase view
// (or null if phases couldn't be loaded, e.g. before the tables exist).
async function phLockProjectDates(projectId, startInput, endInput) {
  if (!projectId || !startInput || !endInput) return null;
  [startInput, endInput].forEach(el => el.closest("label")?.querySelector(".ph-set-by")?.remove());
  let view = null;
  try { view = await phFetch(projectId); } catch { return null; }
  const locked = !!view?.project?.datesSetByPhases;
  [startInput, endInput].forEach(el => {
    el.readOnly = locked;
    el.style.background = locked ? "#f7fafd" : "";
    el.style.color = locked ? "#5b6e84" : "";
    el.title = locked ? "Set by the project's phases — change the phases to move these dates." : "";
    if (locked) el.insertAdjacentHTML("afterend", `<span class="ph-set-by">Set by phases</span>`);
  });
  if (locked) {
    if (view.project.start) startInput.value = view.project.start;
    if (view.project.end)   endInput.value   = view.project.end;
  }
  return view;
}

// Before saving a team change: anyone being removed who is on phases comes off them too, so ask.
function phConfirmTeamRemoval(view, newTeamUserIds) {
  if (!view?.phases?.length) return true;
  const keep = new Set(newTeamUserIds.map(Number));
  const leaving = new Map();
  view.phases.forEach(ph => ph.members.forEach(m => {
    if (!keep.has(Number(m.id))) leaving.set(m.name, [...(leaving.get(m.name) || []), ph.name]);
  }));
  if (!leaving.size) return true;
  const lines = [...leaving].map(([name, phases]) => `• ${name}: ${phases.join(", ")}`).join("\n");
  return confirm(`Taking these people off the project team also removes them from its phases:\n\n${lines}\n\nContinue?`);
}

// ── Phases tab ────────────────────────────────────────────────────────────────

async function projLoadPhasesTab(content, projectId, onChange) {
  phState.projectId = Number(projectId);
  phState.onChange  = onChange || null;
  phState.editingId = null;
  phState.note      = "";
  try {
    phState.view = await phFetch(projectId);
  } catch (err) {
    content.innerHTML = `<p style="color:var(--red);">Couldn't load phases: ${phEsc(err.message)}</p>`;
    return;
  }
  phRender(content);
}

function phRender(content) {
  content = content || document.getElementById("projDetailContent");
  const v = phState.view;
  if (!content || !v) return;
  const phases = v.phases || [];

  const datesLine = v.project.start && v.project.end
    ? `<b>${phRange(v.project.start, v.project.end)}</b>`
    : `<span style="color:var(--slate);">No dates yet</span>`;
  const head = `
    <div class="ph-head">
      <div>
        <div class="ph-label">Project dates</div>
        <div>${datesLine} ${v.project.datesSetByPhases ? `<span class="ph-set-by">Set by phases</span>` : ""}</div>
      </div>
      ${v.canEdit && phState.editingId === null ? `<button type="button" class="primary-btn ph-add" data-ph="add">+ Add phase</button>` : ""}
    </div>
    <p class="ph-help">${phases.length
      ? "The project starts with its earliest phase and ends with its latest. People show on the Team Overview only for the phases they're on."
      : "Split the project into stages, each with its own dates and people. Once it has a phase, the project's dates follow its phases."}</p>
    ${phState.note ? `<div class="ph-note">${phEsc(phState.note)}</div>` : ""}`;

  const form = phState.editingId !== null ? phFormHtml() : "";
  const list = phases.length ? phMiniTimeline(phases, v.project) + phases.map((ph, i) => phRowHtml(ph, i, phases.length, v.canEdit)).join("")
    : (form ? "" : `<p style="color:var(--slate);padding:8px 0;">No phases yet.</p>`);

  content.innerHTML = `<div class="ph-wrap">${head}${phState.editingId === 0 ? form : ""}${list}</div>`;
  if (phState.editingId > 0) {
    const row = content.querySelector(`[data-ph-row="${phState.editingId}"]`);
    if (row) row.outerHTML = form;
  }
  if (!v.canEdit) content.querySelector(".ph-wrap").insertAdjacentHTML("beforeend",
    `<p class="ph-help" style="margin-top:12px;">Only managers, admins or this project's manager can change phases.</p>`);

  content.onclick = phOnClick;
  const nameInput = content.querySelector("#phName");
  if (nameInput) nameInput.focus();
}

// A thin bar per phase across the project's span, with a today marker
function phMiniTimeline(phases, project) {
  const s = phD(project.start || phases[0].start), e = phD(project.end || phases[0].end);
  const span = Math.max(1, (e - s) / 86400000 + 1);
  const pos = d => Math.max(0, Math.min(100, ((phD(d) - s) / 86400000) / span * 100));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayPct = ((today - s) / 86400000) / span * 100;
  const rows = phases.map((ph, i) => {
    const left = pos(ph.start), width = Math.max(1.2, pos(ph.end) + 100 / span - left);
    return `<div class="ph-mini-row" title="${phEsc(ph.name)} · ${phRange(ph.start, ph.end)}">
      <span class="ph-mini-name">${phEsc(ph.name)}</span>
      <span class="ph-mini-track"><i class="ph-c${i % 6}" style="left:${left}%;width:${Math.min(width, 100 - left)}%"></i></span>
    </div>`;
  }).join("");
  return `<div class="ph-mini">${rows}
    ${todayPct >= 0 && todayPct <= 100 ? `<b class="ph-mini-today" style="left:calc(var(--ph-name) + (100% - 24px - var(--ph-name)) * ${(todayPct / 100).toFixed(4)})" title="Today"></b>` : ""}
    <div class="ph-mini-axis"><span>${phFmt(project.start || phases[0].start, true)}</span><span>${phFmt(project.end || phases[0].end, true)}</span></div>
  </div>`;
}

function phRowHtml(ph, i, count, canEdit) {
  const chips = ph.members.length
    ? ph.members.map(m => `<span class="ph-chip">${phEsc(m.name)}${m.hours > 0 ? ` · ${Number(m.hours)} h` : ""}${m.start && m.end ? ` · ${phRange(m.start, m.end)}` : ""}</span>`).join("")
    : `<span class="ph-none">No one on this phase yet</span>`;
  return `<div class="ph-row" data-ph-row="${ph.id}">
    ${canEdit ? `<div class="ph-order">
      <button type="button" data-ph="up" data-id="${ph.id}" ${i === 0 ? "disabled" : ""} aria-label="Move up">▲</button>
      <button type="button" data-ph="down" data-id="${ph.id}" ${i === count - 1 ? "disabled" : ""} aria-label="Move down">▼</button>
    </div>` : ""}
    <div class="ph-main">
      <div class="ph-title"><i class="ph-dot ph-c${i % 6}"></i><b>${phEsc(ph.name)}</b>
        <span class="ph-dates">${phRange(ph.start, ph.end)} · ${phWeeks(ph.start, ph.end)}</span></div>
      <div class="ph-chips">${chips}</div>
      ${ph.notes ? `<div class="ph-notes">${phEsc(ph.notes)}</div>` : ""}
    </div>
    ${canEdit ? `<div class="ph-actions">
      <button type="button" class="secondary-btn" data-ph="edit" data-id="${ph.id}">Edit</button>
      <button type="button" class="danger-btn" data-ph="delete" data-id="${ph.id}">Delete</button>
    </div>` : ""}
  </div>`;
}

function phFormHtml() {
  const v = phState.view;
  const ph = (v.phases || []).find(p => p.id === phState.editingId);
  const last = (v.phases || []).reduce((a, p) => (!a || p.end > a ? p.end : a), null);
  const defStart = ph?.start || last || v.project.start || "";
  const defEnd   = ph?.end || "";
  const chosen   = new Set((ph?.members || []).map(m => m.id));
  const memberOf = new Map((ph?.members || []).map(m => [m.id, m]));
  const withHours = !!v.phaseHours;    // false until the API that saves them is running
  const withDates = !!v.memberDates;   // likewise for each person's own dates
  // Each person: tick them onto the phase, and optionally give them hours of their own on it and
  // their own dates within it (blank = the whole phase)
  const person = p => {
    const m = memberOf.get(p.id), on = chosen.has(p.id), off = on ? "" : "disabled";
    return `<span class="ph-pickrow">
      <label class="ph-pick${on ? " on" : ""}">
        <input type="checkbox" value="${p.id}" ${on ? "checked" : ""}> ${phEsc(p.name)}</label>
      ${withHours ? `<input type="number" class="ph-hrs" data-ph-hrs="${p.id}" min="0" max="9999" step="0.5" inputmode="decimal"
        value="${m?.hours > 0 ? Number(m.hours) : ""}" placeholder="h" title="Hours for ${phEsc(p.name)} on this phase (optional)"
        aria-label="Hours for ${phEsc(p.name)} on this phase" ${off}>` : ""}
      ${withDates ? `<span class="ph-own">
        <input type="date" class="ph-own-d" data-ph-from="${p.id}" value="${m?.start || ""}" ${off}
          title="${phEsc(p.name)} from (blank = the phase's start)" aria-label="${phEsc(p.name)} from">
        <span aria-hidden="true">–</span>
        <input type="date" class="ph-own-d" data-ph-to="${p.id}" value="${m?.end || ""}" ${off}
          title="${phEsc(p.name)} to (blank = the phase's end)" aria-label="${phEsc(p.name)} to"></span>` : ""}</span>`;
  };
  const team   = v.people.filter(p => p.allocated);
  const others = v.people.filter(p => !p.allocated);
  return `<form class="ph-form" id="phForm" novalidate>
    <div class="ph-form-title">${ph ? "Edit phase" : "Add phase"}</div>
    <div class="ph-grid">
      <label class="ph-span">Phase name
        <input id="phName" list="phNameList" maxlength="100" value="${phEsc(ph?.name || "")}" placeholder="Pick one or type your own" required>
        <datalist id="phNameList">${PH_NAMES.map(n => `<option value="${phEsc(n)}">`).join("")}</datalist>
      </label>
      <label>Start<input id="phStart" type="date" value="${defStart}" required></label>
      <label>End<input id="phEnd" type="date" value="${defEnd}" required></label>
      <div class="ph-span">
        <div class="ph-label">People on this phase</div>
        ${withHours ? `<p class="ph-help ph-hrs-help">Hours are optional: extra time for that person on this phase only, such as an overrun. They're spread over the phase's weeks (or over their own dates, if you set them) on the Team Overview and become a weekly task in their My Work, on top of their planned hours on the project. Leave blank for none.${withDates ? " Dates are optional too: when someone is only needed for part of the phase. Blank means the whole phase." : ""}</p>` : ""}
        ${team.length ? `<div class="ph-sub">Project team</div><div class="ph-picks${withHours ? " ph-picks-list" : ""}">${team.map(person).join("")}</div>` : ""}
        ${others.length ? `<div class="ph-sub">Process Development team <span>· added to the project with 0 planned hours</span></div><div class="ph-picks${withHours ? " ph-picks-list" : ""}">${others.map(person).join("")}</div>` : ""}
      </div>
      <label class="ph-span">Notes <span class="ph-opt">(optional)</span>
        <textarea id="phNotes" rows="2" maxlength="500">${phEsc(ph?.notes || "")}</textarea>
      </label>
    </div>
    <div class="ph-form-msg" id="phMsg"></div>
    <div class="ph-form-btns">
      <button type="button" class="secondary-btn" data-ph="cancel">Cancel</button>
      <button type="submit" class="primary-btn" id="phSaveBtn">${ph ? "Save phase" : "Add phase"}</button>
    </div>
  </form>`;
}

async function phPost(path, body) {
  const res = await apiRequest(path, { method: "POST", body: JSON.stringify(body) });
  if (res?.view) phState.view = res.view;
  if (phState.onChange) phState.onChange(phState.view);
  return res;
}

async function phOnClick(e) {
  const pick = e.target.closest(".ph-pick input");
  if (pick) {
    pick.closest(".ph-pick").classList.toggle("on", pick.checked);
    const row = pick.closest(".ph-pickrow");
    row?.querySelectorAll(".ph-hrs, .ph-own-d").forEach(el => { el.disabled = !pick.checked; });
    if (pick.checked) row?.querySelector(".ph-hrs")?.focus();
    return;
  }
  const btn = e.target.closest("[data-ph]");
  if (!btn) return;
  const id = Number(btn.dataset.id || 0);
  const v = phState.view;
  const act = btn.dataset.ph;

  if (act === "add")    { phState.editingId = 0;  phState.note = ""; phRender(); return; }
  if (act === "edit")   { phState.editingId = id; phState.note = ""; phRender(); return; }
  if (act === "cancel") { phState.editingId = null; phRender(); return; }

  if (act === "delete") {
    const ph = v.phases.find(p => p.id === id);
    if (!ph) return;
    const left = v.phases.length - 1;
    if (!confirm(`Delete the "${ph.name}" phase?\n\n${ph.members.length ? `${ph.members.length} ${ph.members.length === 1 ? "person comes" : "people come"} off it. ` : ""}${left ? "The project's dates will follow the phases that are left." : "It's the last phase, so the project keeps its current dates and you can edit them again."}`)) return;
    try { await phPost("/api/projects/phases/delete", { projectPhaseId: id }); phState.note = ""; showToast("Phase deleted.", "success"); }
    catch (err) { showToast(err.message, "error"); }
    phRender();
    return;
  }

  if (act === "up" || act === "down") {
    const ids = v.phases.map(p => p.id);
    const i = ids.indexOf(id), j = act === "up" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try { await phPost("/api/projects/phases/reorder", { projectId: phState.projectId, phaseIds: ids }); }
    catch (err) { showToast(err.message, "error"); }
    phRender();
  }
}

document.addEventListener("submit", async e => {
  if (e.target.id !== "phForm") return;
  e.preventDefault();
  const msg = document.getElementById("phMsg");
  const name  = document.getElementById("phName").value.trim();
  const start = document.getElementById("phStart").value;
  const end   = document.getElementById("phEnd").value;
  const notes = document.getElementById("phNotes").value.trim();
  const memberIds = [...document.querySelectorAll("#phForm .ph-pick input:checked")].map(i => Number(i.value));
  const memberHours = memberIds.map(id => {
    const raw = document.querySelector(`#phForm [data-ph-hrs="${id}"]`)?.value.trim();
    const from = document.querySelector(`#phForm [data-ph-from="${id}"]`)?.value || null;
    const to   = document.querySelector(`#phForm [data-ph-to="${id}"]`)?.value || null;
    return { userId: id, hours: raw ? Number(raw) : null, start: from, end: to };
  });
  const fail = text => { msg.textContent = text; };
  if (!name)          return fail("Give the phase a name.");
  if (!start || !end) return fail("Choose a start and an end date.");
  if (end < start)    return fail("The end date must be on or after the start date.");
  if (memberHours.some(m => m.hours != null && !(m.hours >= 0 && m.hours <= 9999)))
    return fail("Hours must be a number between 0 and 9,999.");
  const outside = memberHours.find(m => (m.start && (m.start < start || m.start > end)) || (m.end && (m.end < start || m.end > end)) || (m.start && m.end && m.end < m.start));
  if (outside) return fail("A person's dates must be inside the phase's dates, with the end on or after the start.");

  const btn = document.getElementById("phSaveBtn");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    const res = await phPost("/api/projects/phases/save", {
      projectId: phState.projectId, projectPhaseId: phState.editingId || 0,
      phaseName: name, startDate: start, endDate: end, notes: notes || null, memberIds, memberHours
    });
    const added = res?.addedToTeam || [];
    phState.note = added.length
      ? `Added ${added.join(", ")} to the project team with 0 planned hours on the project. Hours you gave them on this phase are theirs to work to; set project hours with Edit project only if they'll work outside this phase.`
      : "";
    phState.editingId = null;
    showToast(res?.message || "Phase saved.", "success");
    phRender();
  } catch (err) {
    btn.disabled = false; btn.textContent = phState.editingId ? "Save phase" : "Add phase";
    fail(err.message);
  }
});
