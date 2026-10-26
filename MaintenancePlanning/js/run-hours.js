// Run Hours page: each machine's total run hours from SCADA, the hours it ran over the last
// 24 hours and 7 days, and (for machines set up in maintenance planning) its service interval:
// run hours since last service and how many are left, from its run-hours task closest to due.
const runHoursModule = (() => {
  let machines = [];
  let sortBy   = "machine";

  // Red = overdue, amber = past "start planning at", green = fine, grey = no baseline yet
  const RAG_ORDER = { red: 0, amber: 1, green: 2, grey: 3 };

  function hours(value) {
    return value == null
      ? "—"
      : Number(value).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function serviceCells(s) {
    if (!s) return `<td class="muted">—</td><td class="muted">—</td><td class="muted">—</td>`;

    const every = `${fmt.hours(s.interval, 0)} h<small>${escapeHtml(s.task)}</small>`;
    if (s.rag === "grey") {
      return `<td>${every}</td><td class="muted">—</td>
        <td class="rag-cell"><span class="rag rag-grey"></span><span class="muted">${escapeHtml(s.issue || "No baseline")}</span></td>`;
    }

    const left = s.dueIn <= 0
      ? `Overdue by ${fmt.hours(-s.dueIn, 0)} h`
      : `${fmt.hours(s.dueIn, 0)} h`;
    const when = s.plannedDate ? `Planned ${fmt.day(s.plannedDate)}`
               : s.dueDate     ? `Due ≈ ${fmt.day(s.dueDate)}`
               : "";
    return `<td>${every}</td>
      <td>${fmt.hours(s.sinceService, 0)} h<small>${fmt.pct(s.pctUsed)}</small></td>
      <td class="rag-cell"><span class="rag rag-${s.rag}"></span>${left}${when ? `<small>${escapeHtml(when)}</small>` : ""}</td>`;
  }

  function compare(a, b) {
    const byName = a.machine.localeCompare(b.machine, "en", { numeric: true });
    if (sortBy !== "service") return byName;
    // Closest to service first: by colour, then fewest hours left; machines with no interval last
    const ra = a.service ? RAG_ORDER[a.service.rag] : 9;
    const rb = b.service ? RAG_ORDER[b.service.rag] : 9;
    if (ra !== rb) return ra - rb;
    const da = a.service?.dueIn ?? Infinity;
    const db = b.service?.dueIn ?? Infinity;
    return da !== db ? da - db : byName;
  }

  function renderRows() {
    const search = document.getElementById("runHoursSearch").value.trim().toLowerCase();

    const rows = machines
      .filter(m => !search
        || m.machine.toLowerCase().includes(search)
        || (m.service?.machineName || "").toLowerCase().includes(search))
      .sort(compare);

    document.getElementById("runHoursRows").innerHTML =
      rows.map(m => {
        const name = m.service?.machineName && m.service.machineName !== m.machine ? m.service.machineName : "";
        return `
        <tr>
          <td><strong>${escapeHtml(m.machine)}</strong>${name ? `<small>${escapeHtml(name)}</small>` : ""}</td>
          <td>${hours(m.runHours)}</td>
          <td>${hours(m.last24Hours)}</td>
          <td>${hours(m.last7Days)}</td>
          ${serviceCells(m.service)}
        </tr>`;
      }).join("") ||
      `<tr><td colspan="7" class="run-hours-empty">No machines match.</td></tr>`;
  }

  function render(readingAt) {
    const when = readingAt
      ? new Date(readingAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
      : "no readings yet";

    document.getElementById("runHoursContent").innerHTML = `
      <div class="card">
        <div class="run-hours-head">
          <div class="tool-group">
            <input id="runHoursSearch" type="search" placeholder="Search machine…" />
            <select id="runHoursSort" aria-label="Sort">
              <option value="machine" ${sortBy === "machine" ? "selected" : ""}>Sort by machine</option>
              <option value="service" ${sortBy === "service" ? "selected" : ""}>Closest to service first</option>
            </select>
          </div>
          <span class="run-hours-when">Latest SCADA reading: <strong>${escapeHtml(when)}</strong></span>
        </div>

        <div class="table-wrap">
          <table class="run-hours-table">
            <thead>
              <tr>
                <th>Machine</th>
                <th>Total run hours</th>
                <th>Last 24 hours</th>
                <th>Last 7 days</th>
                <th>Service every</th>
                <th>Since service</th>
                <th>Due in</th>
              </tr>
            </thead>
            <tbody id="runHoursRows"></tbody>
          </table>
        </div>

        <p class="hint">Service intervals come from Setup → Task library (run-hours tasks for the machine's type); "Since service" counts from the "Last done" hours on the Due list.</p>
      </div>`;

    document.getElementById("runHoursSearch").addEventListener("input", renderRows);
    document.getElementById("runHoursSort").addEventListener("change", e => { sortBy = e.target.value; renderRows(); });
    renderRows();
  }

  async function load() {
    const host = document.getElementById("runHoursContent");
    host.innerHTML = `<div class="card">Loading run hours…</div>`;

    try {
      const data = await api.runHoursLatest();
      machines = data?.machines || [];
      render(data?.readingAt || null);
    } catch (error) {
      host.innerHTML = `<div class="card run-hours-error">Could not load run hours: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
