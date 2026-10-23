// Run Hours page: each machine's total run hours from SCADA, plus the hours it ran
// over the last 24 hours and 7 days.
const runHoursModule = (() => {
  let machines = [];

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[ch]);
  }

  function hours(value) {
    return value == null
      ? "—"
      : Number(value).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function renderRows() {
    const search = document.getElementById("runHoursSearch").value.trim().toLowerCase();

    const rows = machines
      .filter(m => !search || m.machine.toLowerCase().includes(search))
      .sort((a, b) => a.machine.localeCompare(b.machine, "en", { numeric: true }));

    document.getElementById("runHoursRows").innerHTML =
      rows.map(m => `
        <tr>
          <td><strong>${escapeHtml(m.machine)}</strong></td>
          <td>${hours(m.runHours)}</td>
          <td>${hours(m.last24Hours)}</td>
          <td>${hours(m.last7Days)}</td>
        </tr>`).join("") ||
      `<tr><td colspan="4" class="run-hours-empty">No machines match.</td></tr>`;
  }

  function render(readingAt) {
    const when = readingAt
      ? new Date(readingAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
      : "no readings yet";

    document.getElementById("runHoursContent").innerHTML = `
      <div class="card">
        <div class="run-hours-head">
          <input id="runHoursSearch" type="search" placeholder="Search machine…" />
          <span class="run-hours-when">Latest SCADA reading: <strong>${escapeHtml(when)}</strong></span>
        </div>

        <table class="run-hours-table">
          <thead>
            <tr>
              <th>Machine</th>
              <th>Total run hours</th>
              <th>Last 24 hours</th>
              <th>Last 7 days</th>
            </tr>
          </thead>
          <tbody id="runHoursRows"></tbody>
        </table>
      </div>`;

    document.getElementById("runHoursSearch").addEventListener("input", renderRows);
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
