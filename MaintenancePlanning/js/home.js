// Home: what's going on, from this week's plan, the due list and today's labour. Tiles for the
// headline numbers (each opens its page), then today's jobs and who's off, what needs attention,
// and the rest of the week day by day. Each source loads on its own, so one failing still leaves
// the rest.
const homeModule = (() => {
  const TYPE_LABEL = { Holiday: "Holiday", Sickness: "Sick", Training: "Training", OtherWork: "Other work", Other: "Off", Unavailable: "Off" };

  function host() { return document.getElementById("homeContent"); }

  function tile(page, number, label, sub, tone) {
    return `
      <button type="button" class="home-tile ${tone || ""}" data-go="${page}">
        <span class="ht-number">${number}</span>
        <span class="ht-label">${label}</span>
        ${sub ? `<span class="ht-sub">${sub}</span>` : ""}
      </button>`;
  }

  // One line per job: a machine's task (by its day for multi-day jobs) or a one-off job
  function jobLine(c) {
    const status = c.status === "Done" ? `<span class="flag done">Done</span>`
      : c.status === "Missed" ? `<span class="flag red">Missed</span>`
      : c.atRisk ? `<span class="flag red">At risk</span>`
      : c.labourShort ? `<span class="flag amber">Labour short</span>` : "";
    const what = c.title
      ? `${escapeHtml(c.title)}${c.contractor && !c.title.toLowerCase().includes(c.contractor.toLowerCase()) ? ` <span class="muted">· ${escapeHtml(c.contractor)}</span>` : ""}`
      : `<strong>${escapeHtml(c.machine)}</strong> ${escapeHtml(c.task)}${c.dayName ? ` <span class="muted">– ${escapeHtml(c.dayName)}</span>` : ""}`;
    return `<li><span>${what}</span>${status}</li>`;
  }

  function labourLine(d) {
    if (!d) return "";
    const need = d.loadMech + d.loadElec;
    const text = `Mech ${fmt.hours(d.loadMech)} of ${fmt.hours(d.capMech)} h · Elec ${fmt.hours(d.loadElec)} of ${fmt.hours(d.capElec)} h`;
    if (d.shortfall > 0) return `<p class="home-labour"><span class="bal short">Short ${fmt.hours(d.shortfall)} h</span> ${text}</p>`;
    return `<p class="home-labour">${need > 0 ? `<span class="bal ok">✓ Labour covered</span>` : `<span class="muted">No labour booked</span>`} ${need > 0 ? text : ""}</p>`;
  }

  function render(board, due, labour) {
    const today = board?.today || ymd(new Date());
    const parts = [];

    // ── Headline tiles ─────────────────────────────────────────────────
    const tiles = [];
    if (board) {
      const jobs = [...new Map(board.cards.map(c => [c.planId, c])).values()];   // a multi-day job once
      const done = jobs.filter(c => c.status === "Done").length;
      const missed = jobs.filter(c => c.status === "Missed").length + board.backlog.length;
      const oneOffs = (board.oneOffs || []).filter(j => j.status !== "Cancelled");
      const todays = board.cards.filter(c => c.plannedDate === today).length + oneOffs.filter(j => j.date === today).length;
      const shortDays = board.days.filter(d => d.shortfall > 0);
      tiles.push(tile("plan", todays, "jobs today", fmt.day(today)));
      tiles.push(tile("plan", `${done}/${jobs.length}`, "done this week",
        missed ? `<span class="text-red">${missed} missed</span>` : `${jobs.length - done} to go`, missed ? "bad" : ""));
      tiles.push(tile("plan", shortDays.length, shortDays.length === 1 ? "day short of labour" : "days short of labour",
        shortDays.length ? `${fmt.hours(shortDays.reduce((s, d) => s + d.shortfall, 0))} h short in all` : "this week", shortDays.length ? "bad" : "good"));
      if (board.pendingChanges) tiles.push(tile("plan", board.pendingChanges, "changes to approve", "on the Plan board", "warn"));
    }
    if (due) {
      const count = rag => due.rows.filter(r => r.rag === rag).length;
      tiles.push(tile("due", count("red"), "need attention", "overdue, at risk or not planned", count("red") ? "bad" : "good"));
      tiles.push(tile("due", count("amber"), "planned", "on the plan, not done yet"));
      if (count("grey")) tiles.push(tile("due", count("grey"), "need a last done", "can't work out when they're due", "warn"));
      const issues = due.issues || [];
      if (issues.length) tiles.push(tile("due", issues.length, issues.length === 1 ? "reported issue" : "reported issues",
        `for the next service${issues.some(i => !i.planOpen) ? ` · ${issues.filter(i => !i.planOpen).length} not on a job yet` : ""}`, "warn"));
    }
    if (tiles.length) parts.push(`<div class="home-tiles">${tiles.join("")}</div>`);

    // ── Today ──────────────────────────────────────────────────────────
    if (board || labour) {
      const day = board?.days.find(d => d.date === today);
      const jobs = board ? [...board.cards.filter(c => c.plannedDate === today),
                            ...(board.oneOffs || []).filter(j => j.date === today && j.status !== "Cancelled")] : [];
      const off = labour ? labour.people
        .map(p => ({ p, c: p.cells.find(c => c.date === today) }))
        .filter(x => x.c?.absenceType && x.c.rostered > 0) : [];
      const stillOff = labour ? labour.absences.filter(a => a.openEnded) : [];
      parts.push(`
        <div class="card">
          <h2 class="card-title">Today · ${fmt.day(today)}</h2>
          <div class="home-cols">
            <div>
              <h3 class="home-h">Jobs</h3>
              ${jobs.length ? `<ul class="home-list">${jobs.map(jobLine).join("")}</ul>` : `<p class="muted">No jobs planned today.</p>`}
              ${labourLine(day)}
            </div>
            <div>
              <h3 class="home-h">Who's off</h3>
              ${off.length ? `<ul class="home-list">${off.map(({ p, c }) => `<li><span>${escapeHtml(p.name)} <span class="muted">· ${escapeHtml(p.trade)}</span></span>
                  <span class="muted">${escapeHtml(TYPE_LABEL[c.absenceType] || c.absenceType)}${c.tentative ? " (requested)" : ""}${c.portion && c.portion !== "Full" ? ` – ${escapeHtml(c.portion)}` : ""}</span></li>`).join("")}</ul>`
                : `<p class="muted">${labour ? "Everyone rostered is in." : "Labour not available."}</p>`}
              ${stillOff.length ? `<p class="small text-red">Still off with no return date: ${stillOff.map(a => escapeHtml(a.person)).join(", ")}</p>` : ""}
            </div>
          </div>
        </div>`);
    }

    // ── Needs attention ────────────────────────────────────────────────
    const attention = [];
    if (board) {
      board.backlog.forEach(c => attention.push(`<li><span><strong>${escapeHtml(c.machine)}</strong> ${escapeHtml(c.task)}</span><span class="flag red">Missed ${fmt.day(c.plannedDate)}</span></li>`));
      board.days.filter(d => d.shortfall > 0 && d.date >= today).forEach(d =>
        attention.push(`<li><span>${fmt.day(d.date)} – not enough labour for the jobs booked</span><span class="flag red">Short ${fmt.hours(d.shortfall)} h</span></li>`));
    }
    if (due) {
      due.rows.filter(r => r.rag === "red")
        .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"))
        .forEach(r => attention.push(`<li><span><strong>${escapeHtml(r.machine)}</strong> ${escapeHtml(r.task)}
            <span class="muted">· due ${fmt.day(r.dueDate)}</span></span><span class="flag red">${escapeHtml(r.ragText)}</span></li>`));
    }
    const shown = 10;
    parts.push(`
      <div class="card">
        <h2 class="card-title">Needs attention</h2>
        ${attention.length
          ? `<ul class="home-list">${attention.slice(0, shown).join("")}</ul>
             ${attention.length > shown ? `<button type="button" class="link-btn" data-go="due">and ${attention.length - shown} more on the Due list</button>` : ""}`
          : `<p class="good">Nothing overdue, missed or short of labour.</p>`}
      </div>`);

    // ── This week, day by day ──────────────────────────────────────────
    if (board) {
      const weekStart = addDays(board.monday, -2);
      const issued = (board.issued || []).find(i => i.weekStart === weekStart);
      parts.push(`
        <div class="card">
          <div class="page-tools">
            <h2 class="card-title">This week · ${fmt.day(board.monday)} – ${fmt.day(board.sunday)}</h2>
            <span class="muted small">${issued ? `🔒 Issued by ${escapeHtml(issued.issuedBy || "?")}` : "Draft – not issued yet"}</span>
          </div>
          <div class="home-week">
            ${board.days.map(d => {
              const cards = board.cards.filter(c => c.plannedDate === d.date);
              const extra = (board.oneOffs || []).filter(j => j.date === d.date && j.status !== "Cancelled");
              const n = cards.length + extra.length;
              const doneN = cards.filter(c => c.status === "Done").length + extra.filter(j => j.status === "Done").length;
              return `
                <button type="button" class="home-day ${d.date === today ? "today" : ""} ${d.date < today ? "past" : ""}" data-go="plan">
                  <strong>${fmt.day(d.date)}</strong>
                  <span>${n ? `${n} job${n === 1 ? "" : "s"}${doneN ? ` · ${doneN} done` : ""}` : `<span class="muted">No jobs</span>`}</span>
                  ${d.shortfall > 0 ? `<span class="bal short">Short ${fmt.hours(d.shortfall)} h</span>` : n ? `<span class="bal ok">✓ Labour</span>` : ""}
                  ${cards.concat(extra).slice(0, 3).map(c => `<small>${escapeHtml(c.machine ? `${c.machine} ${c.task}` : c.title)}</small>`).join("")}
                  ${n > 3 ? `<small class="muted">+${n - 3} more</small>` : ""}
                </button>`;
            }).join("")}
          </div>
        </div>`);
    }

    host().innerHTML = parts.join("");
    host().querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => navigateTo(b.dataset.go)));
  }

  async function load() {
    const today = ymd(new Date());
    document.getElementById("homeDate").textContent =
      new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    if (!host().innerHTML) host().innerHTML = `<div class="card">Loading summary…</div>`;
    try { await mntMeta.get(); } catch { /* the calls below report their own errors */ }
    const [board, due, labour] = await Promise.allSettled([
      api.mntGet(`/plan${mntFilters.query()}`),
      api.mntGet(`/due${mntFilters.query()}`),
      api.mntGet(`/labour/capacity${mntFilters.query({ from: today, to: today }, ["site", "trade"])}`)
    ]);
    const value = r => r.status === "fulfilled" ? r.value : null;
    if (!value(board) && !value(due) && !value(labour)) {
      host().innerHTML = `<div class="card error-text">Could not load the summary: ${escapeHtml(board.reason?.message || "API not available")}</div>`;
      return;
    }
    render(value(board), value(due), value(labour));
  }

  return { load };
})();
