// ============================================================
// ESTIMATE TO COMPLETE — "Estimate to complete" tab on the project card.
// How many hours each person still needs to finish the project, from today. Once set it replaces
// their planned hours less booked: the Team Overview spreads it over their remaining weeks and
// their weekly task in My Work asks for it, counted down by time booked from today on.
// ============================================================

const etState = { view: null, projectId: 0, onChange: null };

const etEsc = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const etH   = v => `${Number(Number(v || 0).toFixed(1))}h`;
const etDay = s => s ? new Date(s.slice(0, 10) + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";

async function projLoadEstimateTab(content, projectId, onChange) {
  etState.projectId = Number(projectId);
  etState.onChange = onChange || null;
  content.innerHTML = `<div style="padding:24px;text-align:center;color:#64748b;">Loading…</div>`;
  try {
    etState.view = await apiRequest(`/api/projects/${projectId}/estimate`);
  } catch (err) {
    content.innerHTML = `<p style="color:#dc2626;">Couldn't load the estimate: ${etEsc(err.message)}</p>`;
    return;
  }
  etRender(content);
}

// What the hours would ask for a week: spread over the weeks the person has left on the project
function etPerWeek(p, hours) {
  if (hours == null || hours === "") return p.estimate ? p.perWeek : null;
  return p.weeksLeft > 0 ? Number(hours) / p.weeksLeft : null;
}

function etRender(content) {
  content = content || document.getElementById("projDetailContent");
  const v = etState.view;
  if (!content || !v) return;
  const max = Number(v.maxWeeklyHours || 25);
  const ro = !v.canEdit;
  const totalLeft = v.people.reduce((a, p) => a + (p.estimate ? Number(p.estimate.left) : 0), 0);
  const anyEst = v.people.some(p => p.estimate);

  const rows = v.people.map(p => {
    const pw = etPerWeek(p, null);
    const hot = pw != null && pw > max;
    return `<tr data-et-row="${p.id}">
      <td><b>${etEsc(p.name)}</b>${p.phaseHours > 0 ? `<div class="et-sub">+${etH(p.phaseHours)} on phases</div>` : ""}</td>
      <td class="et-num">${etH(p.planned)}</td>
      <td class="et-num">${etH(p.booked)}</td>
      <td class="et-num">
        <input type="number" class="et-in" data-et-in="${p.id}" min="0" max="99999" step="0.5" inputmode="decimal"
          value="${p.estimate ? Number(p.estimate.hours) : ""}" placeholder="—" ${ro ? "disabled" : ""}
          aria-label="Hours ${etEsc(p.name)} still needs">
      </td>
      <td class="et-num ${hot ? "et-hot" : ""}" data-et-pw="${p.id}">${pw != null ? `${etH(pw)}/wk` : p.pastEnd ? "no weeks left" : "—"}</td>
      <td class="et-sub">${p.estimate ? `Set ${etDay(p.estimate.asOf)}${p.estimate.setBy ? ` by ${etEsc(p.estimate.setBy)}` : ""} · ${etH(p.estimate.bookedSince)} booked since, ${etH(p.estimate.left)} left` : "Planned hours less booked"}</td>
    </tr>`;
  }).join("");

  content.innerHTML = `<div class="et-wrap">
    <p class="et-help">How many more hours each person needs to finish this project, counting from today. Once set, it replaces their planned hours less booked: the Team Overview spreads it over the weeks they have left, and their weekly task in My Work asks for it. Time they book from today on counts it down. Leave a box blank to go back to planned hours.</p>
    ${v.project.ended ? `<div class="et-warn">The target end date (${etDay(v.project.end)}) has passed, so there are no weeks to spread these hours over. Move the end date with <b>Edit project</b>, drag it on the Team Overview, or add a phase.</div>` : ""}
    ${anyEst ? `<div class="et-total">Estimate left: <b>${etH(totalLeft)}</b> across the team</div>` : ""}
    ${ro ? "" : `<div class="et-share">
      <label>Total hours to complete <input type="number" id="etTotal" min="0" step="1" inputmode="decimal" placeholder="e.g. 120"></label>
      <button type="button" class="secondary-btn" id="etShare" title="Split by each person's planned hours still unused, or evenly if none are left">Share across the team</button>
    </div>`}
    <div style="overflow-x:auto;"><table class="ledger-table et-table">
      <thead><tr><th>Person</th><th class="et-num">Planned</th><th class="et-num">Booked</th><th class="et-num">Still needs</th><th class="et-num">A week</th><th>Now</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="6" style="color:#94a3b8;">No one is on this project yet.</td></tr>`}</tbody>
    </table></div>
    <p class="et-help">More than ${etH(max)} a week for one person on one project is flagged as a risk on the Team Overview.</p>
    ${ro ? `<p class="et-help">Only managers, admins or this project's manager can set the estimate.</p>` : `<div class="et-save">
      <input type="text" id="etNotes" maxlength="500" placeholder="Why (optional), e.g. Overrun agreed at review 30 Nov">
      <button type="button" class="primary-btn" id="etSave">Save estimate</button>
    </div>`}
    ${v.history?.length ? `<details class="et-hist"><summary>History (${v.history.length})</summary><ul>${v.history.map(h =>
      `<li>${etDay(h.asOf)} · ${etEsc(h.person)}: ${h.hours == null ? "cleared" : etH(h.hours)}${h.setBy ? ` · by ${etEsc(h.setBy)}` : ""}${h.notes ? ` · ${etEsc(h.notes)}` : ""}</li>`).join("")}</ul></details>` : ""}
  </div>`;

  content.oninput = e => {
    const id = e.target.dataset?.etIn;
    if (!id) return;
    const p = v.people.find(x => String(x.id) === id);
    const cell = content.querySelector(`[data-et-pw="${id}"]`);
    if (!p || !cell) return;
    const pw = etPerWeek(p, e.target.value);
    cell.textContent = pw != null ? `${etH(pw)}/wk` : e.target.value !== "" ? "no weeks left" : "—";
    cell.classList.toggle("et-hot", pw != null && pw > max);
  };
  content.querySelector("#etShare")?.addEventListener("click", () => etShare(content));
  content.querySelector("#etSave")?.addEventListener("click", () => etSave(content));
}

// Split a total across the team: by each person's planned hours still unused, else planned hours,
// else evenly. Rounded to half hours; the last person takes the rounding.
function etShare(content) {
  const total = Number(content.querySelector("#etTotal")?.value);
  if (!(total > 0)) { showToast("Enter the total hours still needed first.", "error"); return; }
  const people = etState.view.people;
  if (!people.length) return;
  const unused = people.map(p => Math.max(0, Number(p.planned) + Number(p.phaseHours) - Number(p.booked)));
  const planned = people.map(p => Number(p.planned) + Number(p.phaseHours));
  const weights = unused.some(x => x > 0) ? unused : planned.some(x => x > 0) ? planned : people.map(() => 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  let given = 0;
  people.forEach((p, i) => {
    const h = i === people.length - 1 ? Math.max(0, total - given) : Math.round(total * weights[i] / sum * 2) / 2;
    given += h;
    const input = content.querySelector(`[data-et-in="${p.id}"]`);
    if (input) { input.value = h ? h : ""; input.dispatchEvent(new Event("input", { bubbles: true })); }
  });
}

async function etSave(content) {
  const people = etState.view.people.map(p => {
    const raw = content.querySelector(`[data-et-in="${p.id}"]`)?.value.trim();
    return { userId: p.id, hours: raw === "" || raw == null ? null : Number(raw) };
  });
  if (people.some(p => p.hours != null && !(p.hours >= 0 && p.hours <= 99999))) { showToast("Hours must be between 0 and 99,999.", "error"); return; }
  const btn = content.querySelector("#etSave");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    const res = await apiRequest(`/api/projects/${etState.projectId}/estimate`, {
      method: "POST", body: JSON.stringify({ people, notes: content.querySelector("#etNotes")?.value.trim() || null })
    });
    etState.view = res.view;
    etState.onChange?.();
    showToast(res.message || "Estimate saved.", "success");
    etRender(content);
  } catch (err) {
    btn.disabled = false; btn.textContent = "Save estimate";
    showToast(err.message, "error");
  }
}
