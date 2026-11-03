// Shared bits for the maintenance planning pages: formatting, the lookup cache, the shared
// filter bar (remembered per user), a modal dialog and PDF downloads.

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
}

const fmt = {
  // "2026-10-23" -> "Fri 23 Oct"
  day(ymd) {
    if (!ymd) return "—";
    const d = new Date(`${String(ymd).slice(0, 10)}T00:00:00`);
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  },
  date(ymd) {
    if (!ymd) return "—";
    const d = new Date(`${String(ymd).slice(0, 10)}T00:00:00`);
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  },
  dateTime(value) {
    if (!value) return "—";
    return new Date(value).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  },
  // Server timestamps stored in UTC (CreatedAt, ChangedAt…) come without a zone marker
  utc(value) {
    if (!value) return "—";
    const text = String(value);
    return fmt.dateTime(/[zZ]|[+-]\d\d:\d\d$/.test(text) ? text : `${text}Z`);
  },
  hours(value, digits = 1) {
    if (value == null || value === "") return "—";
    return Number(value).toLocaleString("en-GB", { maximumFractionDigits: digits });
  },
  pct(value) {
    return value == null ? "—" : `${Number(value).toLocaleString("en-GB", { maximumFractionDigits: 1 })}%`;
  }
};

const ymd = d => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

function addDays(ymdText, days) {
  const d = new Date(`${ymdText}T00:00:00`);
  d.setDate(d.getDate() + days);
  return ymd(d);
}

function mondayOf(ymdText) {
  const d = new Date(`${ymdText}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return ymd(d);
}

// ISO week "yyyy-ww" of a date
function isoWeek(ymdText) {
  const d = new Date(`${ymdText}T00:00:00`);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));            // Thursday of the week
  const year = d.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const week = 1 + Math.round(((d - jan4) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7);
  return `${year}-${String(week).padStart(2, "0")}`;
}

// Monday of an ISO week "yyyy-ww"
function isoWeekMonday(text) {
  const [y, w] = text.split("-").map(Number);
  const jan4 = new Date(y, 0, 4);
  const monday1 = addDays(ymd(jan4), -((jan4.getDay() + 6) % 7));
  return addDays(monday1, (w - 1) * 7);
}

// <option>s for the late / missed reason codes
function reasonOptions(selected, noneLabel = "Choose…") {
  return `<option value="">${escapeHtml(noneLabel)}</option>` + mntMeta.reasons().map(r =>
    `<option value="${escapeHtml(r.code)}" ${r.code === selected ? "selected" : ""}>${escapeHtml(r.text)}</option>`).join("");
}

// ── Lookups (departments, groups, types, machines, settings) ────────────────

const mntMeta = (() => {
  let cache = null;
  let pending = null;

  async function get(force = false) {
    if (cache && !force) return cache;
    if (!pending) {
      pending = api.mntMeta().then(data => { cache = data; return data; }).finally(() => { pending = null; });
    }
    return pending;
  }

  return {
    get,
    invalidate() { cache = null; },
    isManager() { return !!cache?.isManager; },
    reasons()   { return cache?.delayReasons || []; },
    deptName(id)  { return cache?.departments.find(d => d.departmentId === id)?.name || ""; },
    groupName(id) { return cache?.groups.find(g => g.machineGroupId === id)?.name || ""; },
    typeName(id)  { return cache?.types.find(t => t.machineTypeId === id)?.name || ""; }
  };
})();

// ── Shared filter bar: ?site=&dept=&group=&type=&trade= ─────────────────────
// One selection shared by every page, remembered per user in this browser.

const mntFilters = (() => {
  const fields = ["site", "dept", "group", "type", "trade"];
  let state = null;

  function storageKey() {
    const u = getSessionUser();
    return `mnt_filters_${u?.userId ?? u?.UserId ?? u?.username ?? "anon"}`;
  }

  function current() {
    if (!state) {
      try { state = JSON.parse(localStorage.getItem(storageKey()) || "{}"); } catch { state = {}; }
    }
    return state;
  }

  function set(next) {
    state = { ...current(), ...next };
    try { localStorage.setItem(storageKey(), JSON.stringify(state)); } catch { /* private window */ }
  }

  // Query string of the non-blank filters, plus any extras
  function query(extra = {}, only = fields) {
    const params = new URLSearchParams();
    const s = current();
    only.forEach(f => { if (s[f]) params.set(f, s[f]); });
    Object.entries(extra).forEach(([k, v]) => { if (v != null && v !== "") params.set(k, v); });
    const text = params.toString();
    return text ? `?${text}` : "";
  }

  // Draws the bar into host; calls onChange after any change. show: which fields to offer.
  async function render(host, onChange, show = fields) {
    const meta = await mntMeta.get();
    const s = current();
    const opt = (value, label, selected) =>
      `<option value="${escapeHtml(value)}" ${String(selected ?? "") === String(value) ? "selected" : ""}>${escapeHtml(label)}</option>`;

    const depts  = meta.departments.filter(d => d.active && (!s.site || !d.site || d.site === s.site));
    const groups = meta.groups.filter(g => g.active && (!s.dept || String(g.departmentId) === String(s.dept)));
    const parts = {
      site:  meta.sites.length > 1 || s.site
        ? `<select data-f="site">${opt("", "All sites", s.site)}${meta.sites.map(x => opt(x, x, s.site)).join("")}</select>` : "",
      dept:  `<select data-f="dept">${opt("", "All departments", s.dept)}${depts.map(d => opt(d.departmentId, d.name, s.dept)).join("")}</select>`,
      group: `<select data-f="group">${opt("", "All groups", s.group)}${groups.map(g => opt(g.machineGroupId, g.name, s.group)).join("")}</select>`,
      type:  `<select data-f="type">${opt("", "All machine types", s.type)}${meta.types.filter(t => t.active).map(t => opt(t.machineTypeId, t.name, s.type)).join("")}</select>`,
      trade: `<select data-f="trade">${opt("", "Mech & Elec", s.trade)}${opt("Mech", "Mech", s.trade)}${opt("Elec", "Elec", s.trade)}</select>`
    };
    const any = fields.some(f => s[f]);

    host.innerHTML = `
      <div class="filter-bar">
        ${show.map(f => parts[f]).join("")}
        ${any ? `<button type="button" class="link-btn" data-f-clear>Clear filters</button>` : ""}
      </div>`;

    host.querySelectorAll("select[data-f]").forEach(sel => {
      sel.addEventListener("change", () => {
        const f = sel.dataset.f;
        const next = { [f]: sel.value };
        if (f === "site") { next.dept = ""; next.group = ""; }
        if (f === "dept") next.group = "";
        set(next);
        render(host, onChange, show);
        onChange();
      });
    });
    host.querySelector("[data-f-clear]")?.addEventListener("click", () => {
      set(Object.fromEntries(fields.map(f => [f, ""])));
      render(host, onChange, show);
      onChange();
    });
  }

  return { current, set, query, render, reset() { state = null; } };
})();

// ── Modal dialog ─────────────────────────────────────────────────────────────

const mntModal = (() => {
  let host = null;

  function close() {
    host?.remove();
    host = null;
  }

  // actions: [{ label, kind: "primary"|"secondary"|"danger", onClick(dialogEl) -> false to keep open }]
  function open({ title, body, actions = [], wide = false }) {
    close();
    host = document.createElement("div");
    host.className = "modal-backdrop";
    host.innerHTML = `
      <div class="modal ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <header class="modal-head">
          <h2>${escapeHtml(title)}</h2>
          <button type="button" class="modal-x" aria-label="Close">×</button>
        </header>
        <div class="modal-body">${body}</div>
        <div class="modal-message form-message"></div>
        <footer class="modal-actions">
          ${actions.map((a, i) => `<button type="button" class="${a.kind || "secondary"}-btn" data-a="${i}">${escapeHtml(a.label)}</button>`).join("")}
        </footer>
      </div>`;
    document.body.appendChild(host);

    const dialog = host.querySelector(".modal");
    host.querySelector(".modal-x").addEventListener("click", close);
    host.addEventListener("mousedown", e => { if (e.target === host) close(); });
    dialog.querySelectorAll("[data-a]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const action = actions[Number(btn.dataset.a)];
        if (!action.onClick) { close(); return; }
        btn.disabled = true;
        try {
          const keep = await action.onClick(dialog);
          if (keep !== false) close();
        } catch (error) {
          message(error.message);
        } finally {
          btn.disabled = false;
        }
      });
    });
    dialog.querySelector("input, select, textarea")?.focus();
    return dialog;
  }

  function message(text) {
    const el = host?.querySelector(".modal-message");
    if (el) el.textContent = text || "";
  }

  function confirm(title, text, okLabel = "OK", kind = "primary") {
    return new Promise(resolve => {
      open({
        title,
        body: `<p class="modal-text">${escapeHtml(text)}</p>`,
        actions: [
          { label: "Cancel", onClick: () => resolve(false) },
          { label: okLabel, kind, onClick: () => resolve(true) }
        ]
      });
      host.querySelector(".modal-x").addEventListener("click", () => resolve(false));
    });
  }

  document.addEventListener("keydown", e => { if (e.key === "Escape" && host) close(); });
  return { open, close, message, confirm };
})();

// Values of a form's named fields; checkboxes give true/false, number inputs numbers (or null)
function readForm(el) {
  const out = {};
  el.querySelectorAll("[name]").forEach(input => {
    if (input.type === "checkbox") out[input.name] = input.checked;
    else if (input.type === "number") out[input.name] = input.value === "" ? null : Number(input.value);
    else out[input.name] = input.value.trim() === "" ? null : input.value.trim();
  });
  return out;
}

// Shift letters: Days D, Afternoons A, Nights N (other names: their first letter; a plain "On" day: none)
function shiftCode(shift) {
  const s = String(shift || "").toLowerCase();
  if (!s || s === "on" || s === "off") return "";
  return { days: "D", afternoons: "A", nights: "N" }[s] || s[0].toUpperCase();
}

// Who's in on each shift, e.g. ["D: M1 E1", "A: E1"] (Mech, Elec, Multi-skilled; Extra = overtime/cover)
function coverLines(cover) {
  return (cover || []).map(c => {
    const label = c.shift === "Extra" ? "Extra" : shiftCode(c.shift) || "In";
    const heads = [c.mech ? `M${c.mech}` : "", c.elec ? `E${c.elec}` : "", c.multi ? `Mu${c.multi}` : ""].filter(Boolean).join(" ");
    return `${label}: ${heads}`;
  });
}

function coverText(cover) {
  return coverLines(cover).join(" · ");
}

// Toast listing jobs an absence (or labour change) affected, with a link to the plan board
function showImpacts(impacts) {
  if (!impacts?.length) return;
  const host  = document.getElementById("toastHost");
  const toast = document.createElement("div");
  toast.className = "toast error impact-toast";
  const items = impacts.map(i => `
    <li><strong>${escapeHtml(i.machine)}</strong> ${escapeHtml(i.task)} (${escapeHtml(fmt.day(i.fromDate))}):
      ${escapeHtml(i.detail)}</li>`).join("");
  toast.innerHTML = `
    <div>${impacts.length} planned job${impacts.length === 1 ? "" : "s"} affected</div>
    <ul>${items}</ul>
    <div class="impact-actions">
      <button type="button" class="link-btn" data-go>Open plan board</button>
      <button type="button" class="link-btn" data-x>Dismiss</button>
    </div>`;
  host.appendChild(toast);
  toast.querySelector("[data-go]").addEventListener("click", () => {
    toast.remove();
    navigateTo("plan", { week: isoWeek(impacts[0].fromDate) });
  });
  toast.querySelector("[data-x]").addEventListener("click", () => toast.remove());
  setTimeout(() => toast.remove(), 20000);
}

// Saves a file from an authenticated GET (PDF reports)
async function downloadFile(path, fallbackName) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: apiState.token ? { Authorization: `Bearer ${apiState.token}` } : {}
  });
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try { message = (await response.json()).message || message; } catch { /* not JSON */ }
    throw new Error(message);
  }
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = match ? decodeURIComponent(match[1]) : fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DAY_BITS = [["Mon", 1], ["Tue", 2], ["Wed", 4], ["Thu", 8], ["Fri", 16], ["Sat", 32], ["Sun", 64]];

// Reported issues: a problem found on a machine that can wait for its next service. It goes with the
// machine's next planned job, adding its days and labour (a day = one 8 h shift per person).
const mntIssues = (() => {
  const SHIFT_HOURS = 8;

  // e.g. "1 day, Elec ×2"
  function need(i) {
    return `${i.days} day${i.days === 1 ? "" : "s"}, ${i.trade}${i.people > 1 ? ` ×${i.people}` : ""}`;
  }

  // Where it is on the plan, e.g. "With Oven service, Thu 29 Oct" or "Waiting for the next planned job"
  function goesWith(i) {
    if (i.status !== "Open") return i.status === "Fixed" ? `Fixed${i.closedBy ? ` by ${i.closedBy}` : ""}` : "Removed";
    return i.planOpen ? `With ${i.task}, ${fmt.day(i.plannedDate)}` : "Waiting for the next planned job";
  }

  // Add (machineId to start on, or a choice of machines) or edit; done() after a change
  async function open({ issue = null, machineId = null, done = () => {} }) {
    const meta = await mntMeta.get();
    const i = issue || { machineId, days: 1, trade: "Mech", people: 1, note: "" };
    const machines = (meta.machines || []).filter(m => m.active || m.machineId === i.machineId)
      .sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
    const opt = (v, l, cur) => `<option value="${escapeHtml(v)}" ${String(v) === String(cur ?? "") ? "selected" : ""}>${escapeHtml(l)}</option>`;
    const send = async body => {
      const res = await (issue ? api.mntPut(`/issues/${issue.issueId}`, body) : api.mntPost("/issues", body));
      showToast(res.message, "success");
      done();
    };
    const close = status => async () => {
      const ok = status === "Fixed"
        ? await mntModal.confirm("Mark fixed", `Mark "${issue.note}" as fixed? It comes off the plan.`, "Mark fixed")
        : await mntModal.confirm("Remove issue", `Remove "${issue.note}"? It comes off the plan.`, "Remove", "danger");
      if (!ok) return;
      try {
        const res = await api.mntPost(`/issues/${issue.issueId}/close`, { status });
        showToast(res.message, "success");
        done();
      } catch (error) { showToast(error.message, "error"); }
    };

    const dlg = mntModal.open({
      title: issue ? `Issue – ${issue.machine}` : "Report an issue",
      body: `
        <div class="form-grid">
          <label class="span-2">Machine
            <select name="machineId" ${issue ? "disabled" : ""}>${issue || machineId ? "" : opt("", "— choose —", "")}${machines.map(m =>
              opt(m.machineId, `${m.code}${m.name !== m.code ? ` – ${m.name}` : ""}`, i.machineId)).join("")}</select></label>
          <label class="span-2">What's wrong / what needs doing
            <textarea name="note" maxlength="1000" rows="3" placeholder="e.g. Gearbox noisy – change the input bearing">${escapeHtml(i.note || "")}</textarea></label>
          <label>Days needed <input name="days" type="number" min="1" max="10" step="1" value="${i.days}" /></label>
          <label>Trade <select name="trade">${opt("Mech", "Mech", i.trade)}${opt("Elec", "Elec", i.trade)}</select></label>
          <label>People <input name="people" type="number" min="1" max="10" step="1" value="${i.people}" /></label>
        </div>
        <p class="hint" data-issue-hint></p>
        ${issue ? `<p class="hint">${escapeHtml(goesWith(issue))} · reported by ${escapeHtml(issue.reportedBy || "?")}, ${fmt.utc(issue.reportedAt)}</p>` : ""}`,
      actions: [
        { label: "Cancel" },
        ...(issue ? [
          { label: "Remove", kind: "danger", onClick: () => { setTimeout(close("Cancelled")); } },
          { label: "Mark fixed", onClick: () => { setTimeout(close("Fixed")); } }
        ] : []),
        {
          label: issue ? "Save" : "Report issue", kind: "primary",
          onClick: async d => {
            const f = readForm(d);
            const machine = issue ? issue.machineId : Number(f.machineId);
            if (!machine) throw new Error("Choose the machine.");
            await send({ machineId: machine, note: f.note, days: f.days ?? 1, trade: f.trade, people: f.people ?? 1 });
          }
        }
      ]
    });
    const hint = () => {
      const f = readForm(dlg);
      const days = f.days || 1, people = f.people || 1;
      dlg.querySelector("[data-issue-hint]").textContent =
        `Goes with the machine's next planned job: adds ${days} day${days === 1 ? "" : "s"} of ${people} ${f.trade} ${people === 1 ? "person" : "people"} ` +
        `(${fmt.hours(days * people * SHIFT_HOURS)} h – a day is one ${SHIFT_HOURS} h shift). If that's longer than the job, the machine is down the extra days.`;
    };
    dlg.querySelectorAll("input, select").forEach(el => el.addEventListener("input", hint));
    hint();
  }

  return { open, need, goesWith };
})();
