// Manual hours: quick meter-reading entry for machines that aren't on SCADA.
const manualHoursModule = (() => {
  let data = null;

  function host() { return document.getElementById("manualHoursContent"); }

  function render() {
    const machines = data.machines.filter(m => m.active);
    const now = new Date();
    const local = `${ymd(now)}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

    host().innerHTML = `
      <div class="grid-2 manual-grid">
        <form class="card" id="manualForm">
          <h3 class="card-title">Enter a meter reading</h3>
          ${machines.length ? `
          <div class="form-stack">
            <label>Machine <select name="machineId" required>
              <option value="">Choose…</option>
              ${machines.map(m => `<option value="${m.machineId}">${escapeHtml(m.code)} – ${escapeHtml(m.name)}</option>`).join("")}
            </select></label>
            <p class="muted small" id="manualLast"></p>
            <label>Hours on the meter <input name="hours" type="number" min="0" step="0.1" inputmode="decimal" required /></label>
            <label>Read at <input name="readingDate" type="datetime-local" value="${local}" max="${local}" /></label>
            <button type="submit" class="primary-btn big">Save reading</button>
          </div>` : `<p class="muted">No machines take manual readings. Set a machine's hours source to Manual on Setup → Machines.</p>`}
        </form>

        <div class="card">
          <div class="page-tools"><h3 class="card-title">Latest readings</h3><div id="manualFilters"></div></div>
          <table class="mnt-table compact">
            <thead><tr><th>Machine</th><th class="num">Hours</th><th>Read</th></tr></thead>
            <tbody>${data.machines.map(m => `
              <tr><td><strong>${escapeHtml(m.code)}</strong> <span class="muted">${escapeHtml(m.name)}</span></td>
                  <td class="num">${fmt.hours(m.latestHours)}</td><td>${m.latestAt ? fmt.dateTime(m.latestAt) : "never"}</td></tr>`).join("")
              || `<tr><td colspan="3" class="empty">None.</td></tr>`}</tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Recent readings</h3>
        <div class="table-wrap"><table class="mnt-table compact">
          <thead><tr><th>Machine</th><th class="num">Hours</th><th>Read at</th><th>Entered by</th></tr></thead>
          <tbody>${data.readings.map(r => `
            <tr><td>${escapeHtml(r.machine)}</td><td class="num">${fmt.hours(r.hours)}</td>
                <td>${fmt.dateTime(r.readingDate)}</td><td>${escapeHtml(r.enteredBy || "")}</td></tr>`).join("")
            || `<tr><td colspan="4" class="empty">No readings yet.</td></tr>`}</tbody>
        </table></div>
      </div>`;

    mntFilters.render(document.getElementById("manualFilters"), load, ["site", "dept", "group", "type"]);
    const form = document.getElementById("manualForm");
    const machineSel = form.querySelector("[name=machineId]");
    machineSel?.addEventListener("change", () => {
      const m = data.machines.find(x => x.machineId === Number(machineSel.value));
      document.getElementById("manualLast").textContent = m?.latestHours != null
        ? `Last reading ${fmt.hours(m.latestHours)} h on ${fmt.dateTime(m.latestAt)}` : "";
    });
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const f = readForm(form);
      try {
        const res = await api.mntPost("/manual-hours", { machineId: Number(f.machineId), hours: f.hours, readingDate: f.readingDate });
        showToast(res.message, "success");
        load();
      } catch (error) {
        showToast(error.message, "error");
      }
    });
  }

  async function load() {
    if (!host().innerHTML) host().innerHTML = `<div class="card">Loading…</div>`;
    try {
      await mntMeta.get();
      data = await api.mntGet(`/manual-hours${mntFilters.query({}, ["site", "dept", "group", "type"])}`);
      render();
    } catch (error) {
      host().innerHTML = `<div class="card error-text">Could not load readings: ${escapeHtml(error.message)}</div>`;
    }
  }

  return { load };
})();
