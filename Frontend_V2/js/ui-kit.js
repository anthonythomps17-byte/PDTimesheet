// ============================================================
// UI KIT — the shared feel of the task screens (Task Tracking UX spec, Phase 1), used by My Work and
// the Actions page:
//   showToast   bottom-left messages, with an Undo or Retry button where one helps
//   pdSave      show a change at once, save it in the background, put it back if the save fails
//   pdUndoable  do it on screen now and only tell the server once the 5 s Undo has passed
//               (instead of "Are you sure?" pop-ups)
//   pdMenu      the ⋯ / right-click menu, and pdDatePick, the date popover
//   pdSkeleton  grey placeholder rows while a list loads
// Closing the tab while a save is still going warns first.
// ============================================================

const PD_TOAST_MS = 5000;
const PD_SAVE_TIMEOUT_MS = 10000;
let pdPending = 0;   // saves (and Undo windows) still going

window.addEventListener("beforeunload", e => {
  if (pdPending > 0) { e.preventDefault(); e.returnValue = ""; }
});

// opts: { action: { label, run }, duration, onClose(why) } — why is "action", "dismiss" or "timeout".
// Returns { close } so a caller can take it away early.
function showToast(message, type = "info", opts = {}) {
  const host = document.getElementById("toastHost");
  if (!host) return { close() {} };
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = message;
  toast.appendChild(text);

  let timer = null, closed = false;
  const close = (why = "timeout") => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    toast.classList.add("toast-out");
    setTimeout(() => toast.remove(), 200);
    opts.onClose?.(why);
  };
  if (opts.action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-action";
    btn.textContent = opts.action.label;
    btn.addEventListener("click", () => { close("action"); opts.action.run?.(); });
    toast.appendChild(btn);
  }
  const x = document.createElement("button");
  x.type = "button";
  x.className = "toast-x";
  x.setAttribute("aria-label", "Dismiss");
  x.textContent = "×";
  x.addEventListener("click", () => close("dismiss"));
  toast.appendChild(x);

  // Held while the pointer is on it, so there's time to reach Undo
  const ms = opts.duration ?? (type === "error" && !opts.action ? 7000 : PD_TOAST_MS);
  const start = () => { timer = setTimeout(() => close("timeout"), ms); };
  toast.addEventListener("mouseenter", () => clearTimeout(timer));
  toast.addEventListener("mouseleave", () => { if (!closed) start(); });
  host.appendChild(toast);
  // Five at most: the oldest plain ones go first
  const all = [...host.children].filter(t => !t.classList.contains("toast-out"));
  if (all.length > 5) all.find(t => !t.querySelector(".toast-action"))?.remove();
  start();
  return { close };
}

function pdTimeout(promise, ms = PD_SAVE_TIMEOUT_MS) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("the server didn't answer in time")), ms); })
  ]).finally(() => clearTimeout(timer));
}

// Show it now, save in the background. apply() changes the screen; save() calls the API; revert()
// puts the screen back when it fails (with a "Couldn't save" toast and Retry); done(result) after
// a good save. Resolves with the API's answer (or true), or false when it failed.
async function pdSave({ apply, save, revert, done }) {
  try { apply?.(); } catch (e) { console.error(e); }
  pdPending++;
  try {
    const result = await pdTimeout(save());
    try { done?.(result); } catch (e) { console.error(e); }
    return result ?? true;
  } catch (e) {
    try { revert?.(); } catch (err) { console.error(err); }
    showToast(`Couldn't save: ${e.message}`, "error", {
      duration: 8000,
      action: { label: "Retry", run: () => pdSave({ apply, save, revert, done }) }
    });
    return false;
  } finally {
    pdPending--;
  }
}

// For cancelling, closing and other changes people regret: it happens on screen at once with an Undo
// for 5 s, and commit() only runs when the toast goes. Undo calls revert(); so does a failed commit.
function pdUndoable({ message, apply, revert, commit, done }) {
  try { apply(); } catch (e) { console.error(e); }
  pdPending++;
  let settled = false;
  showToast(message, "success", {
    action: { label: "Undo" },
    onClose: async why => {
      if (settled) return;
      settled = true;
      if (why === "action") { pdPending--; try { revert(); } catch (e) { console.error(e); } return; }
      try {
        const r = await pdTimeout(commit());
        try { done?.(r); } catch (e) { console.error(e); }
      } catch (e) {
        try { revert(); } catch (err) { console.error(err); }
        showToast(`Couldn't save: ${e.message}`, "error");
      } finally {
        pdPending--;
      }
    }
  });
}

// ── Menus ────────────────────────────────────────────────────────────────────
// at: the ⋯ button (the menu lines up under it) or { x, y } for a right-click.
// items: { label, run, hint, checked, danger, disabled } | { heading } | "-" | { el } (any element); falsy ones are skipped.

function pdCloseMenu(refocus = false) {
  const m = document.getElementById("pdMenu");
  if (!m) return;
  const back = m._anchor;
  m.remove();
  document.removeEventListener("mousedown", pdMenuOutside, true);
  window.removeEventListener("scroll", pdMenuScroll, true);
  window.removeEventListener("resize", pdMenuScroll);
  if (back?.setAttribute) back.setAttribute("aria-expanded", "false");
  if (refocus && back?.focus) back.focus();
}
function pdMenuOutside(e) {
  const m = document.getElementById("pdMenu");
  if (m && !m.contains(e.target) && e.target !== m._anchor && !m._anchor?.contains?.(e.target)) pdCloseMenu();
}
function pdMenuScroll(e) {
  const m = document.getElementById("pdMenu");
  if (m && !(e?.target instanceof Node && m.contains(e.target))) pdCloseMenu();
}

function pdMenu(at, items, opts = {}) {
  const already = document.getElementById("pdMenu");
  // A second click on the same ⋯ closes it
  if (already && at instanceof Element && already._anchor === at) { pdCloseMenu(); return null; }
  pdCloseMenu();
  const menu = document.createElement("div");
  menu.id = "pdMenu";
  menu.className = `pd-menu ${opts.className || ""}`;
  menu.setAttribute("role", "menu");
  if (opts.label) menu.setAttribute("aria-label", opts.label);
  menu._anchor = at instanceof Element ? at : null;

  for (const it of items.filter(Boolean)) {
    if (it === "-") {
      if (menu.lastElementChild && !menu.lastElementChild.classList.contains("pd-menu-sep")) {
        const s = document.createElement("div");
        s.className = "pd-menu-sep";
        s.setAttribute("role", "separator");
        menu.appendChild(s);
      }
      continue;
    }
    if (it.heading) {
      const h = document.createElement("div");
      h.className = "pd-menu-head";
      h.textContent = it.heading;
      menu.appendChild(h);
      continue;
    }
    if (it.el) { menu.appendChild(it.el); continue; }
    const b = document.createElement("button");
    b.type = "button";
    b.className = `pd-menu-item ${it.danger ? "pd-menu-danger" : ""}`;
    b.setAttribute("role", it.checked != null ? "menuitemradio" : "menuitem");
    if (it.checked != null) b.setAttribute("aria-checked", String(!!it.checked));
    b.disabled = !!it.disabled;
    b.innerHTML = `<span class="pd-menu-check" aria-hidden="true">${it.checked ? "✓" : ""}</span><span class="pd-menu-label"></span>${it.hint ? `<span class="pd-menu-hint"></span>` : ""}`;
    b.querySelector(".pd-menu-label").textContent = it.label;
    if (it.hint) b.querySelector(".pd-menu-hint").textContent = it.hint;
    b.addEventListener("click", () => { pdCloseMenu(); it.run?.(); });
    menu.appendChild(b);
  }
  if (menu.lastElementChild?.classList.contains("pd-menu-sep")) menu.lastElementChild.remove();
  if (!menu.children.length) return null;

  document.body.appendChild(menu);
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  const w = menu.offsetWidth, h = menu.offsetHeight;
  let left = at instanceof Element ? r.right - w : r.left;
  let top = r.bottom + 4;
  if (left + w > innerWidth - 8) left = innerWidth - w - 8;
  if (left < 8) left = 8;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 4);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  if (menu._anchor) menu._anchor.setAttribute("aria-expanded", "true");

  menu.addEventListener("keydown", e => {
    const list = [...menu.querySelectorAll(".pd-menu-item:not(:disabled)")];
    const i = list.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); pdCloseMenu(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === "Tab") pdCloseMenu();
  });
  setTimeout(() => {
    document.addEventListener("mousedown", pdMenuOutside, true);
    window.addEventListener("scroll", pdMenuScroll, true);
    window.addEventListener("resize", pdMenuScroll);
  });
  (menu.querySelector("input") || menu.querySelector(".pd-menu-item:not(:disabled)"))?.focus();
  return menu;
}

// toISOString() is UTC, so in summer time it gives the day before for a date at midnight
function pdYmd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The date popover: Today, Tomorrow, next Monday, a week today, any date, or no date (when allowed).
// onPick(ymd | null) only runs for a different date.
function pdDatePick(at, value, onPick, { allowNone = true, label = "Due date" } = {}) {
  const now = new Date();
  const plus = n => pdYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  const day = ymd => new Date(`${ymd}T00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const pick = v => { if ((v || null) !== (value || null)) onPick(v || null); };
  const box = document.createElement("label");
  box.className = "pd-menu-date";
  box.innerHTML = `<span>Pick a date</span><input type="date" />`;
  const input = box.querySelector("input");
  input.value = value ? String(value).slice(0, 10) : "";
  input.addEventListener("change", () => { if (input.value) { pdCloseMenu(); pick(input.value); } });
  input.addEventListener("keydown", e => { if (e.key === "Enter" && input.value) { e.preventDefault(); pdCloseMenu(); pick(input.value); } });
  const cur = value ? String(value).slice(0, 10) : null;
  return pdMenu(at, [
    { heading: label },
    { label: "Today", hint: day(plus(0)), checked: cur === plus(0), run: () => pick(plus(0)) },
    { label: "Tomorrow", hint: day(plus(1)), checked: cur === plus(1), run: () => pick(plus(1)) },
    { label: "Next Monday", hint: day(plus(toMonday)), checked: cur === plus(toMonday), run: () => pick(plus(toMonday)) },
    { label: "A week today", hint: day(plus(7)), checked: cur === plus(7), run: () => pick(plus(7)) },
    allowNone && { label: "No date", checked: !cur, run: () => pick(null) },
    "-",
    { el: box }
  ], { className: "pd-menu-dates", label });
}

// Grey placeholder rows while something loads
function pdSkeleton(rows = 4, { card = true } = {}) {
  const row = i => `<div class="pd-skel-row"><span class="pd-skel" style="width:${[62, 48, 70, 55, 40][i % 5]}%"></span>
    <span class="pd-skel pd-skel-sm" style="width:${[30, 22, 36, 26, 18][i % 5]}%"></span></div>`;
  return `<div class="${card ? "card " : ""}pd-skel-list" aria-busy="true" aria-label="Loading">${Array.from({ length: rows }, (_, i) => row(i)).join("")}</div>`;
}

// A brief highlight on something that just changed
function pdFlash(el) {
  if (!el) return;
  el.classList.remove("pd-flash");
  void el.offsetWidth;
  el.classList.add("pd-flash");
}

// ── Several at once (Phase 2) ────────────────────────────────────────────────
// The same change to several items: each shows at once (apply), saves in parallel (save returns a
// promise), and any that fail go back (revert) with one message and a Retry for just those.
// message(n) is the toast after; undo(okIds), when given, puts an Undo on it.
async function pdBulk({ ids, apply, revert, save, done, message, undo }) {
  ids.forEach(id => { try { apply(id); } catch (e) { console.error(e); } });
  pdPending++;
  const results = await Promise.allSettled(ids.map(id => pdTimeout(save(id))));
  pdPending--;
  const ok = ids.filter((_, i) => results[i].status === "fulfilled");
  const bad = ids.filter((_, i) => results[i].status === "rejected");
  bad.forEach(id => { try { revert(id); } catch (e) { console.error(e); } });
  try { done?.(ok, bad); } catch (e) { console.error(e); }
  if (bad.length) {
    const why = results.find(r => r.status === "rejected").reason?.message || "it didn't save";
    showToast(`Couldn't save ${bad.length} of ${ids.length}: ${why}`, "error", {
      duration: 8000,
      action: { label: "Retry", run: () => pdBulk({ ids: bad, apply, revert, save, done, message, undo }) }
    });
  }
  if (ok.length && message) showToast(message(ok.length), "success", undo ? { action: { label: "Undo", run: () => undo(ok) } } : {});
  return ok;
}

// The floating bar while things are picked: "3 selected  Status ▾  Priority ▾ …  ✕".
// actions: [{ label, run(button), danger }]. Called again to update; count 0 takes it away.
function pdSelectionBar(count, actions, onClear) {
  let bar = document.getElementById("pdSelBar");
  if (!count) { bar?.remove(); document.body.classList.remove("pd-selecting"); return; }
  document.body.classList.add("pd-selecting");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "pdSelBar";
    bar.className = "pd-selbar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Change the selected items");
    document.body.appendChild(bar);
  }
  bar.innerHTML = `<span class="pd-selbar-count"></span>`;
  bar.querySelector(".pd-selbar-count").textContent = `${count} selected`;
  actions.filter(Boolean).forEach(a => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `pd-selbar-btn ${a.danger ? "pd-selbar-danger" : ""}`;
    b.textContent = a.label;
    b.addEventListener("click", () => a.run(b));
    bar.appendChild(b);
  });
  const x = document.createElement("button");
  x.type = "button";
  x.className = "pd-selbar-btn pd-selbar-x";
  x.setAttribute("aria-label", "Clear the selection");
  x.title = "Clear the selection (Esc)";
  x.textContent = "✕";
  x.addEventListener("click", onClear);
  bar.appendChild(x);
}

// Shift-click picks everything between the last one ticked and this one, in the order on screen.
// all: the ids in screen order; returns the ids to add.
function pdRange(all, from, to) {
  const a = all.indexOf(from), b = all.indexOf(to);
  if (a < 0 || b < 0) return [to];
  return all.slice(Math.min(a, b), Math.max(a, b) + 1);
}

// Leaving a page takes its menu and selection bar with it (pages clear their own picks)
document.addEventListener("pd:page", () => { pdCloseMenu(); pdSelectionBar(0); });
