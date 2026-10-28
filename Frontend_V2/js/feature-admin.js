// ============================================================
// ADMIN › FEATURE ACCESS — users as rows, features as columns, a checkbox per cell.
// A ticked/unticked cell is that user's own setting; users without one follow the
// column's default. Changes take effect on the user's next page load.
// ============================================================

const featureAdminState = { data: null, filter: "" };

function faEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function faRender() {
  const host = document.getElementById("featureAdminBody");
  const d = featureAdminState.data;
  if (!host || !d) return;

  const q = featureAdminState.filter.trim().toLowerCase();
  const users = d.users.filter(u => !q || u.fullName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q));

  host.innerHTML = `
    <input class="fa-filter" id="faFilter" placeholder="Filter people…" value="${faEsc(featureAdminState.filter)}" />
    <div class="fa-wrap">
      <table class="fa-table">
        <thead><tr>
          <th>Person</th>
          ${d.features.map(f => `
            <th title="${faEsc(f.description || "")}">
              <span class="fa-feat-name">${faEsc(f.name)}</span>
              <span class="fa-feat-default">Default ${f.defaultOn ? "on" : "off"} · ${f.enabledCount} on</span>
              <span class="fa-feat-btns">
                <button type="button" class="table-action-btn" data-fa-all="${faEsc(f.key)}" data-on="1">Enable for all</button>
                <button type="button" class="table-action-btn" data-fa-all="${faEsc(f.key)}" data-on="0">Disable for all</button>
              </span>
            </th>`).join("")}
        </tr></thead>
        <tbody>
          ${users.map(u => `<tr>
            <td>${faEsc(u.fullName)}<span class="fa-user-sub">${faEsc(u.username)}</span></td>
            ${d.features.map(f => {
              const own = Object.prototype.hasOwnProperty.call(u.overrides, f.key);
              const on = own ? u.overrides[f.key] : f.defaultOn;
              return `<td class="fa-cell">
                <input type="checkbox" ${on ? "checked" : ""} data-fa-user="${u.userId}" data-fa-key="${faEsc(f.key)}"
                  aria-label="${faEsc(f.name)} for ${faEsc(u.fullName)}" />
                <span class="fa-own">${own ? "set" : "default"}</span>
              </td>`;
            }).join("")}
          </tr>`).join("") || `<tr><td colspan="${d.features.length + 1}" class="admin-muted">No one matches.</td></tr>`}
        </tbody>
      </table>
    </div>`;
}

async function faReload() {
  featureAdminState.data = await apiRequest("/api/admin/features");
  faRender();
}

const featureAdmin = {
  async load() {
    const card = document.getElementById("featureAdminCard");
    if (!card) return;
    if (!isAdmin()) { card.classList.add("hidden"); return; }

    const host = document.getElementById("featureAdminBody");
    try {
      await faReload();
    } catch (e) {
      host.innerHTML = `<p class="admin-muted">Feature access failed to load: ${faEsc(e.message)}. Has add_phase1_feature_flags_and_tasks.sql been run?</p>`;
      return;
    }
    if (host.dataset.bound) return;
    host.dataset.bound = "1";

    host.addEventListener("input", e => {
      if (e.target.id !== "faFilter") return;
      featureAdminState.filter = e.target.value;
      const pos = e.target.selectionStart;
      faRender();
      const f = document.getElementById("faFilter");
      f.focus();
      f.setSelectionRange(pos, pos);
    });

    host.addEventListener("change", async e => {
      const box = e.target;
      if (!box.dataset.faUser) return;
      box.disabled = true;
      try {
        const res = await apiRequest(`/api/admin/users/${box.dataset.faUser}/features/${encodeURIComponent(box.dataset.faKey)}`, {
          method: "PUT", body: JSON.stringify({ enabled: box.checked })
        });
        showToast(res.message, "success");
        await faReload();
      } catch (err) {
        box.checked = !box.checked;
        box.disabled = false;
        showToast(err.message, "error");
      }
    });

    host.addEventListener("click", async e => {
      const btn = e.target.closest("[data-fa-all]");
      if (!btn) return;
      const key = btn.dataset.faAll;
      const on = btn.dataset.on === "1";
      const f = featureAdminState.data.features.find(x => x.key === key);
      const note = f?.overrideCount ? ` This replaces ${f.overrideCount} individual setting${f.overrideCount === 1 ? "" : "s"}.` : "";
      if (!confirm(`${on ? "Enable" : "Disable"} ${f?.name || key} for everyone, including people added later?${note}`)) return;
      try {
        const res = await apiRequest(`/api/admin/features/${encodeURIComponent(key)}`, {
          method: "PUT", body: JSON.stringify({ defaultOn: on, clearOverrides: true })
        });
        showToast(res.message, "success");
        await faReload();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }
};

window.featureAdmin = featureAdmin;
