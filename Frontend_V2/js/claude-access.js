// ============================================================
// CLAUDE ACCESS — on My Dashboard, for people with the McpAccess flag: make and revoke the
// personal keys Claude Code uses to reach the PD MCP endpoint (/mcp). A key is shown once.
// ============================================================

const caState = { keys: [], newKey: null };

function caEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function caWhen(v) {
  if (!v) return "never";
  const s = String(v);
  return new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + "Z")
    .toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function caCommand(key) {
  return `claude mcp add --scope user --transport http pd-app ${window.API_BASE}/mcp --header "X-PD-Key: ${key}"`;
}

// Plain-text copy that also works over PC5's plain HTTP
async function caCopyText(text) {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.cssText = "position:fixed;left:-10000px;top:0;";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove();
  return ok;
}

function caRender() {
  const host = document.getElementById("claudeAccessHost");
  const active = caState.keys.filter(k => !k.revoked);
  const k = caState.newKey;
  host.innerHTML = `
    <section class="card ca-card">
      <h3>Claude access</h3>
      <p class="ca-muted">Lets Claude Code on your PC read and update your My Day tasks, log time, sum up your hours and draft meetings, acting as you.
        Claude only sees titles, dates, hours, statuses and names: never holidays or individual rates, and costs only if an admin turns on cost access for a manager.
        Meetings it makes stay drafts until you issue them here. Use a <strong>Local</strong> Code session or the claude terminal: Chat and cloud sessions can't reach the PD server.</p>

      ${k ? `<div class="ca-new">
        <strong>Your new key: copy it now, it won't be shown again.</strong>
        <code class="ca-key">${caEsc(k.key)}</code>
        <p class="ca-muted">To connect Claude Code, run this once in PowerShell on your PC (not as administrator):</p>
        <code class="ca-key">${caEsc(caCommand(k.key))}</code>
        <div class="ca-actions">
          <button type="button" class="primary-btn" data-ca-copy="cmd">Copy command</button>
          <button type="button" class="secondary-btn" data-ca-copy="key">Copy key only</button>
          <button type="button" class="secondary-btn" data-ca-done>Done</button>
        </div>
        <p class="ca-muted">Then ask Claude things like "what's on my plate today?" or "add a task to check coater tension on the mini coating line for Friday, 2 hours",
          or pick a shortcut from its / menu: pd_morning_brief, pd_write_minutes, pd_month_end_hours.</p>
      </div>` : ""}

      ${caState.keys.length ? `<table class="ca-table">
        <thead><tr><th>Name</th><th>Key</th><th>Made</th><th>Last used</th><th></th></tr></thead>
        <tbody>${caState.keys.map(x => `<tr class="${x.revoked ? "ca-revoked" : ""}">
          <td>${caEsc(x.label)}</td><td><code>${caEsc(x.keyPrefix)}…</code></td>
          <td>${caWhen(x.createdAt)}</td><td>${x.revoked ? `revoked ${caWhen(x.revokedAt)}` : caWhen(x.lastUsedAt)}</td>
          <td>${x.revoked ? "" : `<button type="button" class="secondary-btn" data-ca-revoke="${x.id}">Revoke</button>`}</td>
        </tr>`).join("")}</tbody></table>` : `<p class="ca-muted">You have no keys yet.</p>`}

      ${active.length < 5 ? `<form id="caForm" class="ca-form" autocomplete="off">
        <input name="label" maxlength="100" placeholder="Name it, e.g. Claude Code on PC5" />
        <button type="submit" class="secondary-btn">Create key</button>
      </form>` : `<p class="ca-muted">You have 5 keys. Revoke one to make another.</p>`}
    </section>`;
}

async function caReload() {
  caState.keys = await apiRequest("/api/me/api-keys");
  caRender();
}

const claudeAccessModule = {
  async load() {
    const host = document.getElementById("claudeAccessHost");
    if (!host) return;
    await featuresReady();
    if (!hasFeature("McpAccess")) { host.innerHTML = ""; return; }
    try {
      await caReload();
    } catch (e) {
      host.innerHTML = `<section class="card ca-card"><h3>Claude access</h3><p class="ca-muted">${caEsc(e.message)}</p></section>`;
      return;
    }
    if (host.dataset.bound) return;
    host.dataset.bound = "1";

    host.addEventListener("submit", async e => {
      if (e.target.id !== "caForm") return;
      e.preventDefault();
      try {
        const res = await apiRequest("/api/me/api-keys", { method: "POST", body: JSON.stringify({ label: e.target.elements.label.value }) });
        caState.newKey = { key: res.key, label: res.label };
        await caReload();
      } catch (err) { showToast(err.message, "error"); }
    });

    host.addEventListener("click", async e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.caCopy) {
        const text = b.dataset.caCopy === "cmd" ? caCommand(caState.newKey.key) : caState.newKey.key;
        showToast(await caCopyText(text) ? "Copied." : "Couldn't copy: select it and press Ctrl+C.", "info");
      } else if (b.dataset.caDone !== undefined) {
        caState.newKey = null;
        caRender();
      } else if (b.dataset.caRevoke) {
        if (!confirm("Revoke this key? Claude stops working with it straight away.")) return;
        try {
          const res = await apiRequest(`/api/me/api-keys/${b.dataset.caRevoke}/revoke`, { method: "POST" });
          showToast(res.message, "success");
          await caReload();
        } catch (err) { showToast(err.message, "error"); }
      }
    });
  }
};

window.claudeAccessModule = claudeAccessModule;
