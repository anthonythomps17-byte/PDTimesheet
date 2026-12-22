// Text from the database is always written into the page through this, so a name can't act as HTML
function projEsc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
// A project folder link, if it's one a browser should open (not "javascript:")
function projLink(url) {
  const u = String(url ?? "").trim();
  return /^(https?|file):/i.test(u) ? u : "";
}

function projectNumber(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function projectMoney(value) {
  return `£${projectNumber(value).toLocaleString("en-GB", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  })}`;
}

function projectHours(value) {
  return `${projectNumber(value).toFixed(1)}h`;
}

function projectPercent(value) {
  return `${projectNumber(value).toFixed(0)}%`;
}

function projectRatio(actual, budget) {
  const a = projectNumber(actual);
  const b = projectNumber(budget);
  return b > 0 ? (a / b) * 100 : 0;
}

function projectRiskClass(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("red") || text.includes("over") || text.includes("at risk")) return "red";
  if (text.includes("amber") || text.includes("near") || text.includes("potential")) return "amber";
  return "green";
}

// True when today is within the final 7 days of the current month
function projInLastWeekOfMonth() {
  const now = new Date();
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return (lastDay - now.getDate()) <= 6;
}

function projectProgressBar(percent, label = "") {
  const p = Math.max(0, Math.min(140, projectNumber(percent)));
  const risk = p > 100 ? "red" : p >= 80 ? "amber" : "green";

  return `
    <div class="project-progress-wrap">
      <div class="project-progress-meta">
        <span>${label}</span>
        <strong>${projectPercent(p)}</strong>
      </div>
      <div class="project-progress-track">
        <div class="project-progress-fill ${risk}" style="width:${Math.min(p, 100)}%"></div>
      </div>
    </div>
  `;
}

function projectAsArray(value, ...keys) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function adminPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function adminAsArray(value, ...keys) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function adminBool(value) {
  if (value === true || value === 1) return true;
  if (typeof value === "string") return ["true", "1", "yes"].includes(value.toLowerCase());
  return false;
}

function adminDateOnly(value) {
  return value ? String(value).split("T")[0].split(" ")[0] : "";
}

// ── Project dashboard state ───────────────────────────────────────────────────
const projectDashboardState = {
  search:            "",
  risk:              "all",  sort:              "risk",
  stageFilter:       "",   // lifecycle stage filter
  typeFilter:        "",   // project type filter
  fyFilter:          "",   // financial year filter
  selectedManager:   "",   // name string of selected manager; "" = current user or all
  allRawProjects:    [],   // cache — populated on first load, cleared on user change
  allUsers:          [],   // cache for manager selector
  allPatterns:       [],   // working patterns cache
  standingAllocations: [], // non-project loading per user
  allGroups:         [],   // holiday groups for report selector
  lastLoadedUserId:  0     // detect user switch
};

// ── Constants ─────────────────────────────────────────────────────────────────
const PROJ_ANNUAL_LEAVE_DAYS = 26;   // standard annual leave entitlement
const PROJ_BANK_HOLIDAY_DAYS = 8;    // standard England & Wales bank holidays
const PROJ_WEEKS_PER_YEAR    = 52;

// Calculate net available hours for a given weekly contracted hours and working days per week
function projNetAvailable(weeklyHours, workingDaysPerWeek) {
  const wh         = weeklyHours        || 37.5;
  const wd         = workingDaysPerWeek || 5;
  const hoursPerDay = wh / wd;
  const gross      = PROJ_WEEKS_PER_YEAR * wh;
  const alDeduction = PROJ_ANNUAL_LEAVE_DAYS * hoursPerDay;
  const bhDeduction = PROJ_BANK_HOLIDAY_DAYS * hoursPerDay;
  return Math.max(0, gross - alDeduction - bhDeduction);
}

// Net available hours REMAINING in the current financial year (Apr–Mar).
// Pro-rates the annual net available by the fraction of the FY still left,
// so completed/inactive projects don't skew the loading view.
function projNetAvailableRemaining(weeklyHours, workingDaysPerWeek) {
  const annual = projNetAvailable(weeklyHours, workingDaysPerWeek);
  const now    = new Date();
  // Financial year starts 1 April. If we're in Jan–Mar, FY started last calendar year.
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const fyStart = new Date(fyStartYear,     3, 1);              // 1 Apr
  const fyEnd   = new Date(fyStartYear + 1, 2, 31, 23, 59, 59); // 31 Mar next year
  const totalMs   = fyEnd - fyStart;
  const remainMs  = Math.max(0, fyEnd - now);
  const fraction  = totalMs > 0 ? remainMs / totalMs : 0;
  return Math.max(0, annual * fraction);
}

// Apply standing allocations (e.g. 10% personal development) to reduce available hours.
// allocations is an array of { percentage } for the given user.
function projApplyStandingAllocations(availableHours, allocations) {
  if (!allocations || !allocations.length) return availableHours;
  const totalPct = allocations.reduce((s, a) => s + Number(a.percentage || a.Percentage || 0), 0);
  const capped   = Math.min(totalPct, 100);
  return Math.max(0, availableHours * (1 - capped / 100));
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function projCurrentUserName() {
  const u = window.getSessionUser ? window.getSessionUser() : null;
  if (!u) return "";
  return u.fullName || u.FullName || u.username || u.Username || "";
}

function projCurrentUserId() {
  const u = window.getSessionUser ? window.getSessionUser() : null;
  if (!u) return 0;
  return Number(u.userId || u.UserId || 0);
}

function projCurrentUserPatternId() {
  const u = window.getSessionUser ? window.getSessionUser() : null;
  if (!u) return null;
  return Number(u.workingPatternId || u.WorkingPatternId || 0) || null;
}

// Project colours in a fixed order; from the ninth on they're grey (each has its name in the key)
const PROJ_PALETTE = ["#0f94a8","#d98a00","#6b5bc7","#5b8f1f","#c8457f","#3a74cc","#d2572f","#1a9c76"];
const projColour = i => PROJ_PALETTE[i] || "#a9b7c6";

// Project lifecycle stages and benefit types
const PROJ_LIFECYCLE_STAGES = ["Concept", "Development", "Delivery"];
const PROJ_TYPES = [
  "Capital Investment", "Process Improvement", "Operational Support",
  "Asset Reliability", "Digital / Automation", "Safety & Compliance",
  "R&D / Innovation", "Cost Reduction", "Capacity Increase", "Quality Improvement"
];
function projStageColour(stage) {
  switch (stage) {
    case "Concept":     return { bg: "#e4f7fa", border: "#b5e4eb", text: "#086575" };
    case "Development": return { bg: "#fff6de", border: "#f7dc95", text: "#8a5a00" };
    case "Delivery":    return { bg: "#e3f8f3", border: "#b4e6d8", text: "#0c6a51" };
    default:            return { bg: "#f7fafd", border: "#c9d7e5", text: "#5b6e84" };
  }
}
function projStageBadge(stage) {
  if (!stage) return "";
  const c = projStageColour(stage);
  return `<span style="font-size:10px;font-weight:700;color:${c.text};background:${c.bg};border:1px solid ${c.border};border-radius:999px;padding:2px 8px;white-space:nowrap;">${projEsc(stage)}</span>`;
}
function projStageOptions(sel) {
  return `<option value="">— stage —</option>` +
    PROJ_LIFECYCLE_STAGES.map(s => `<option value="${s}" ${s===sel?"selected":""}>${s}</option>`).join("");
}
function projTypeOptions(sel) {
  return `<option value="">— type —</option>` +
    PROJ_TYPES.map(t => `<option value="${t}" ${t===sel?"selected":""}>${t}</option>`).join("");
}

// Derive UK financial year (April–March) label from a yyyy-mm-dd string, e.g. "2026/27"
function projDeriveFY(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d)) return "";
  const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; // month 3 = April
  const endYear = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}/${endYear}`;
}
// Format the FY span for display: single FY or "start → end"
function projFYSpan(startDate, endDate) {
  const s = projDeriveFY(startDate);
  const e = projDeriveFY(endDate);
  if (!s && !e) return "";
  if (!e || e === s) return s;
  if (!s) return e;
  return `${s} → ${e}`;
}
// True if targetFY (e.g. "2026/27") falls within a project's [startFY, endFY] span
function projFYMatch(targetFY, startFY, endFY) {
  const yr = fy => fy ? parseInt(String(fy).split("/")[0], 10) : null;
  const t = yr(targetFY); if (t == null) return false;
  let s = yr(startFY), e = yr(endFY);
  if (s == null && e == null) return false;
  if (s == null) s = e;
  if (e == null) e = s;
  return t >= s && t <= e;
}
// Collect the distinct FYs present across projects (for the filter dropdown)
function projAvailableFYs(projects) {
  const set = new Set();
  projects.forEach(p => {
    const yr = fy => fy ? parseInt(String(fy).split("/")[0], 10) : null;
    const s = yr(p.startFY), e = yr(p.endFY);
    if (s == null && e == null) return;
    const lo = s == null ? e : s, hi = e == null ? s : e;
    for (let y = lo; y <= hi; y++) set.add(`${y}/${String((y+1)%100).padStart(2,"0")}`);
  });
  return [...set].sort();
}

// Build loading card for one named manager — REMAINING budget vs REMAINING capacity.
// Each project's contribution is max(0, budget − actual) so delivered work drops out
// and slices reflect genuine future load rather than growing as the year shrinks.
function projLoadingCard(managerName, projectsForManager, netAvailable, allocDetail) {
  const avail  = netAvailable || projNetAvailable(37.5, 5);   // capacity left after standing allocations
  const detail = allocDetail || { gross: avail, allocations: [] };
  const gross  = detail.gross || avail;                        // capacity left before standing allocations
  const stand  = detail.allocations || [];
  const standTotal = stand.reduce((s, a) => s + a.hours, 0);

  // Option A — REMAINING work vs REMAINING capacity (both forward-looking, so no drift).
  // remaining = budget − spent. Overspent projects are tracked separately so they never vanish.
  const work = projectsForManager
    .map(p => {
      const budget = p.budgetHours || 0;
      const spent  = p.actualHours || 0;
      return {
        ...p,
        budget, spent,
        remaining: Math.max(0, budget - spent),
        over: Math.max(0, spent - budget)
      };
    })
    .filter(p => p.remaining > 0 || p.over > 0)
    .sort((a, b) => b.remaining - a.remaining);   // pareto: largest remaining first

  const remainingTotal = work.reduce((s, p) => s + p.remaining, 0);
  const overTotal      = work.reduce((s, p) => s + p.over, 0);

  // Load = remaining work ÷ capacity left (both forward-looking → stable through the year)
  const unalloc    = Math.max(0, avail - remainingTotal);
  const overloaded = remainingTotal > avail;
  const loadPct    = avail > 0 ? Math.min((remainingTotal / avail) * 100, 100) : 0;

  const statusColour = overloaded ? "#d63a47" : loadPct >= 90 ? "#f0a51f" : loadPct >= 70 ? "#0a7b8e" : "#15916f";
  const statusLabel  = overloaded ? "Over capacity" : loadPct >= 90 ? "Near capacity" : loadPct >= 70 ? "Well loaded" : "Capacity available";

  // Bar sized against GROSS capacity so standing allocations show as their own blocks,
  // then remaining-work segments, then any overspend appended in red.
  const barBase = gross > 0 ? gross : 1;

  const standSorted = [...stand].sort((a, b) => b.hours - a.hours);
  const standSegments = standSorted.map(a => {
    const w = Math.min((a.hours / barBase) * 100, 100);
    return `<div class="proj-seg"
      data-label="${projEsc(a.label)} (reserved)" data-hours="${projectHours(a.hours)}" data-pct="${a.pct.toFixed(1)}"
      style="flex:0 0 ${w}%;height:100%;cursor:pointer;
             background:repeating-linear-gradient(45deg,var(--slate),var(--slate) 4px,var(--border-strong) 4px,var(--border-strong) 8px);
             border-right:1.5px solid rgba(255,255,255,0.5);transition:filter .15s;"
      onmouseover="this.style.filter='brightness(1.1)'" onmouseout="this.style.filter=''"></div>`;
  }).join("");

  // Remaining-work segments
  const segments = work.filter(p => p.remaining > 0).map((p, i) => {
    const w   = Math.min((p.remaining / barBase) * 100, 100);
    const col = projColour(i);
    const nm  = p.name || p.projectName || "";
    const pct = barBase > 0 ? ((p.remaining / barBase) * 100).toFixed(1) : "0.0";
    const tip = `${projectHours(p.remaining)} left of ${projectHours(p.budget)} (${projectHours(p.spent)} spent)`;
    return `<div class="proj-seg"
      data-label="${projEsc(nm)}" data-hours="${projEsc(tip)}" data-pct="${pct}"
      style="flex:0 0 ${w}%;height:100%;background:${col};border-right:2px solid #fff;cursor:pointer;transition:filter .15s;"
      onmouseover="this.style.filter='brightness(1.15)'" onmouseout="this.style.filter=''"></div>`;
  }).join("");

  // Overspend segment(s) — appended in red hatching so they never disappear
  const overSegments = work.filter(p => p.over > 0).map(p => {
    const w  = Math.min((p.over / barBase) * 100, 100);
    const nm = p.name || p.projectName || "";
    const tip = `${nm}: ${projectHours(p.over)} OVER budget (${projectHours(p.spent)} spent of ${projectHours(p.budget)})`;
    return `<div class="proj-seg"
      data-label="⚠ ${projEsc(nm)} over budget" data-hours="${projEsc(tip)}" data-pct="${((p.over/barBase)*100).toFixed(1)}"
      style="flex:0 0 ${w}%;height:100%;cursor:pointer;
             background:repeating-linear-gradient(45deg,var(--red),var(--red) 5px,var(--red) 5px,var(--red) 10px);
             border-right:1.5px solid rgba(255,255,255,0.4);transition:filter .15s;"
      onmouseover="this.style.filter='brightness(1.1)'" onmouseout="this.style.filter=''"></div>`;
  }).join("");

  const standLegend = standSorted.map(a =>
    `<span style="display:inline-flex;align-items:center;gap:5px;background:var(--surface-soft);border:1px dashed var(--slate);border-radius:999px;padding:3px 9px 3px 6px;font-size:11px;font-weight:700;color:var(--muted);white-space:nowrap;">
      <span style="width:8px;height:8px;border-radius:2px;background:repeating-linear-gradient(45deg,var(--slate),var(--slate) 2px,var(--border-strong) 2px,var(--border-strong) 4px);flex-shrink:0;"></span>
      ${projEsc(a.label)}<span style="color:var(--muted);font-weight:700;margin-left:2px;">${a.pct}%</span>
    </span>`
  ).join("");

  const legend = work.filter(p => p.remaining > 0).map((p, i) => {
    const col = projColour(i);
    const pct = avail > 0 ? ((p.remaining / avail) * 100).toFixed(0) : "0";
    const nm  = p.name || p.projectName || "";
    return `<span style="display:inline-flex;align-items:center;gap:5px;background:${col}14;border:1px solid ${col}33;border-radius:999px;padding:3px 9px 3px 6px;font-size:11px;font-weight:700;color:var(--text);white-space:nowrap;">
      <span style="width:7px;height:7px;border-radius:50%;background:${col};flex-shrink:0;"></span>
      ${projEsc(nm)}<span style="font-weight:700;margin-left:2px;">${pct}% (${projectHours(p.remaining)})</span>
    </span>`;
  }).join("");

  // Overspend legend pills
  const overLegend = work.filter(p => p.over > 0).map(p => {
    const nm = p.name || p.projectName || "";
    return `<span style="display:inline-flex;align-items:center;gap:5px;background:var(--red-soft);border:1px solid var(--red);border-radius:999px;padding:3px 9px 3px 6px;font-size:11px;font-weight:700;color:var(--red);white-space:nowrap;">
      <span style="width:8px;height:8px;border-radius:2px;background:repeating-linear-gradient(45deg,var(--red),var(--red) 2px,var(--red) 2px,var(--red) 4px);flex-shrink:0;"></span>
      ${projEsc(nm)} ⚠ ${projectHours(p.over)} over
    </span>`;
  }).join("");

  const anyContent = (segments || overSegments);
  const legendContent = (standLegend + legend + overLegend) ||
    `<span style="font-size:11px;color:var(--slate);">No outstanding project work.</span>`;

  return `
    <div class="project-loading-card" style="padding:16px 18px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <span style="font-size:14px;font-weight:700;color:var(--text);">${projEsc(managerName)}</span>
        <span style="font-size:11px;font-weight:600;color:${statusColour};background:${statusColour}14;border:1px solid ${statusColour}33;border-radius:999px;padding:2px 10px;">
          ${overloaded ? "⚠ " : ""}${statusLabel}
        </span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700;color:var(--slate);margin-bottom:5px;">
        <span>${projectHours(remainingTotal)} <span style="color:var(--muted);">still to do</span>${standTotal>0?` · ${projectHours(Math.round(standTotal*10)/10)} reserved`:""}</span>
        <span style="font-size:13px;font-weight:700;color:${statusColour};">${Math.round(loadPct)}%</span>
        <span>${projectHours(Math.round(gross*10)/10)} <span style="color:var(--muted);">left this year</span></span>
      </div>
      <div style="height:14px;background:var(--surface-soft);border-radius:999px;overflow:hidden;display:flex;border:1px solid var(--line);">
        ${standSegments}${segments}${overSegments}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:10px;">${legendContent}</div>
      <div style="margin-top:8px;font-size:11px;color:var(--slate);font-weight:600;">
        ${overloaded
          ? `<span style="color:var(--red);font-weight:600;">⚠ ${projectHours(Math.round((remainingTotal-avail)*10)/10)} more work remaining than capacity left</span>`
          : `${projectHours(Math.round(unalloc*10)/10)} spare capacity this year`}
        ${overTotal>0?`<span style="color:var(--red);font-weight:700;"> · ${projectHours(Math.round(overTotal*10)/10)} already over budget</span>`:""}
      </div>
    </div>
  `;
}

// Build a "time spent to date" card — actual hours booked per project this FY.
// Same segmented layout as the loading card.
function projSpentCard(managerName, projectsForManager) {
  const spentProjects = projectsForManager
    .map(p => ({ ...p, spent: p.actualHours || 0 }))
    .filter(p => p.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  const totalSpent = spentProjects.reduce((s, p) => s + p.spent, 0);

  if (totalSpent <= 0) {
    return `
      <div class="project-loading-card" style="padding:16px 18px;">
        <div style="font-size:14px;font-weight:700;color:var(--text);margin-bottom:6px;">${projEsc(managerName)}</div>
        <div style="font-size:12px;color:var(--slate);">No time booked to projects yet this financial year.</div>
      </div>`;
  }

  const segments = spentProjects.map((p, i) => {
    const w   = (p.spent / totalSpent) * 100;
    const col = projColour(i);
    const nm  = p.name || p.projectName || "";
    const pct = (w).toFixed(1);
    return `<div class="proj-seg"
      data-label="${projEsc(nm)}" data-hours="${projectHours(p.spent)} spent" data-pct="${pct}"
      style="flex:0 0 ${w}%;height:100%;background:${col};border-right:2px solid #fff;cursor:pointer;transition:filter .15s;"
      onmouseover="this.style.filter='brightness(1.15)'" onmouseout="this.style.filter=''"></div>`;
  }).join("");

  const legend = spentProjects.map((p, i) => {
    const col = projColour(i);
    const pct = ((p.spent / totalSpent) * 100).toFixed(0);
    const nm  = p.name || p.projectName || "";
    return `<span style="display:inline-flex;align-items:center;gap:5px;background:${col}14;border:1px solid ${col}33;border-radius:999px;padding:3px 9px 3px 6px;font-size:11px;font-weight:700;color:var(--text);white-space:nowrap;">
      <span style="width:7px;height:7px;border-radius:50%;background:${col};flex-shrink:0;"></span>
      ${projEsc(nm)}<span style="font-weight:700;margin-left:2px;">${projectHours(p.spent)}</span>
    </span>`;
  }).join("");

  return `
    <div class="project-loading-card" style="padding:16px 18px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <span style="font-size:14px;font-weight:700;color:var(--text);">${projEsc(managerName)}</span>
        <span style="font-size:11px;font-weight:600;color:var(--blue);background:#1d6fa414;border:1px solid #1d6fa433;border-radius:999px;padding:2px 10px;">
          ${projectHours(totalSpent)} booked
        </span>
      </div>
      <div style="height:14px;background:var(--surface-soft);border-radius:999px;overflow:hidden;display:flex;border:1px solid var(--line);">
        ${segments}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:10px;">${legend}</div>
    </div>
  `;
}

// ── Module ────────────────────────────────────────────────────────────────────
const projectsModule = {
  async load() {
    const host = document.getElementById("projectsContent");
    host.classList.remove("placeholder-panel");

    const canViewAll   = (window.isAdmin && window.isAdmin()) || (window.isManager && window.isManager());
    const currentName  = projCurrentUserName();
    const currentId    = projCurrentUserId();

    try {
      // Reload data if first visit or user switched
      if (!projectDashboardState.allRawProjects.length ||
          projectDashboardState.lastLoadedUserId !== currentId) {
        // Only reset the person filter when the logged-in user actually changed
        // (not when the cache was cleared to refresh after an edit).
        if (projectDashboardState.lastLoadedUserId !== currentId) {
          projectDashboardState.selectedManager = canViewAll ? "" : currentName;
        }
        projectDashboardState.lastLoadedUserId = currentId;

        const [data, usersResp, patternsResp, allocResp, overviewResp] = await Promise.all([
          api.projectFinancialDashboard(),
          api.users().catch(() => []),
          api.workingPatterns().catch(() => []),
          apiRequest("/api/standing-allocations").catch(() => []),
          canViewAll ? api.adminOverview().catch(() => null) : null
        ]);

        projectDashboardState.allRawProjects    = projectAsArray(
          data.projects || data.data?.projects || data, "projects"
        );
        projectDashboardState.allUsers          = Array.isArray(usersResp)    ? usersResp    : [];
        projectDashboardState.allPatterns       = Array.isArray(patternsResp) ? patternsResp : [];
        projectDashboardState.standingAllocations = Array.isArray(allocResp)  ? allocResp    : [];
        projectDashboardState.allGroups         = overviewResp?.groups || [];
      }

      const rawProjects = projectDashboardState.allRawProjects;

      // ── Map raw → normalised ──────────────────────────────────────────────
      const allProjects = rawProjects.map(p => {
        const name        = adminPick(p, "projectName",        "ProjectName")        || "Project";
        const code        = adminPick(p, "projectCode",        "ProjectCode")        || "";
        const manager     = adminPick(p, "projectManagerName", "ProjectManagerName",
                                         "managerName",        "ManagerName")        || "Not assigned";
        const managerId   = Number(adminPick(p, "projectManagerUserId", "ProjectManagerUserId") || 0);
        const budgetHours = projectNumber(adminPick(p, "budgetHours", "BudgetHours"));
        const actualHours = projectNumber(adminPick(p, "actualHours", "ActualHours",
                                                       "timeSpentHours", "TimeSpentHours"));
        const budgetCost  = projectNumber(adminPick(p, "budgetCost", "BudgetCost"));
        const actualCost  = projectNumber(adminPick(p, "actualCost", "ActualCost",
                                                       "costToDate", "CostToDate"));
        const riskText    = adminPick(p, "riskLevel", "RiskLevel", "risk", "Risk") ||
          (actualCost > budgetCost && budgetCost > 0 ? "At risk"
          : actualHours > budgetHours && budgetHours > 0 ? "At risk" : "No risk");
        return {
          raw: p, name, code, manager, managerId, budgetHours, actualHours, budgetCost, actualCost,
          taskHoursLeft: projectNumber(adminPick(p, "taskHoursLeft", "TaskHoursLeft")),
          forecastHours: projectNumber(adminPick(p, "forecastHours", "ForecastHours")),
          folderUrl:   adminPick(p, "projectFolderUrl", "ProjectFolderUrl") || "",
          stage:       adminPick(p, "lifecycleStage", "LifecycleStage") || "",
          projType:    adminPick(p, "projectType", "ProjectType") || "",
          startFY:     adminPick(p, "startFY", "StartFY") || "",
          endFY:       adminPick(p, "endFY", "EndFY") || "",
          order:       adminPick(p, "internalOrderNumber", "InternalOrderNumber") || "No order",
          riskText,
          riskClass:   projectRiskClass(adminPick(p, "riskColour", "RiskColour") || riskText),
          timePercent: projectRatio(actualHours, budgetHours),
          costPercent: projectRatio(actualCost,  budgetCost),
          isActive:    adminPick(p, "isActive", "IsActive") !== false,
          status:      adminPick(p, "status", "Status") || "Active",
          projectNumber: adminPick(p, "projectNumber", "ProjectNumber") || "",
          currentMonthUpdated: adminPick(p, "currentMonthUpdated", "CurrentMonthUpdated") === true,
          // ── Time elapsed calculation ───────────────────────────────────────
          ...(() => {
            const sd = (adminPick(p, "startDate",     "StartDate")     || "").split("T")[0];
            const ed = (adminPick(p, "targetEndDate", "TargetEndDate") || "").split("T")[0];
            if (!sd || !ed) return { startDate: sd, endDate: ed, timeElapsedPct: null, daysRemaining: null, isPastDue: false };
            const start   = new Date(sd + "T00:00:00");
            const end     = new Date(ed + "T00:00:00");
            const now     = new Date(); now.setHours(0,0,0,0);
            const total   = Math.max((end - start) / 86400000, 1);
            const elapsed = (now - start) / 86400000;
            return {
              startDate:       sd,
              endDate:         ed,
              timeElapsedPct:  Math.min(Math.round((elapsed / total) * 100), 100),
              daysRemaining:   Math.ceil((end - now) / 86400000),
              isPastDue:       now > end
            };
          })()
        };
      });

      // ── Determine which manager is being viewed ───────────────────────────
      // Regular users always see their own projects only.
      // Managers/admins can switch via dropdown; default "" means all.
      const viewingManager = canViewAll
        ? projectDashboardState.selectedManager   // "" = all people
        : currentName;                            // always locked to self

      // ── Filter projects for the selected view ─────────────────────────────
      const viewProjects = allProjects.filter(p => {
        if (!p.isActive) return false;
        if (p.status === "Complete") return false;   // listed under "Completed Projects" instead
        if (!canViewAll) {
          // Regular user: only their projects (match by userId or name)
          return p.managerId === currentId ||
                 p.manager.toLowerCase() === currentName.toLowerCase();
        }
        if (viewingManager) {
          return p.manager.toLowerCase() === viewingManager.toLowerCase();
        }
        return true; // admin/manager with no filter = all
      });

      // ── Apply search/risk/sort filters ────────────────────────────────────
      const filtered = viewProjects
        .filter(p => {
          const hay    = `${p.name} ${p.code} ${p.manager} ${p.order} ${p.riskText}`.toLowerCase();
          const searchOk = !projectDashboardState.search || hay.includes(projectDashboardState.search.toLowerCase());
          const riskOk   = projectDashboardState.risk === "all" || p.riskClass === projectDashboardState.risk;
          const stageOk  = !projectDashboardState.stageFilter || p.stage === projectDashboardState.stageFilter;
          const typeOk   = !projectDashboardState.typeFilter  || p.projType === projectDashboardState.typeFilter;
          const fyOk     = !projectDashboardState.fyFilter || projFYMatch(projectDashboardState.fyFilter, p.startFY, p.endFY);
          return searchOk && riskOk && stageOk && typeOk && fyOk;
        })
        .sort((a, b) => {
          if (projectDashboardState.sort === "name") return a.name.localeCompare(b.name);
          if (projectDashboardState.sort === "cost") return b.costPercent - a.costPercent;
          if (projectDashboardState.sort === "time") return b.timePercent - a.timePercent;
          const rank = { red: 3, amber: 2, green: 1 };
          return (rank[b.riskClass] || 0) - (rank[a.riskClass] || 0);
        });

      // ── Summary totals (based on view, not filtered) ──────────────────────
      const totalBudgetHours = viewProjects.reduce((s, p) => s + p.budgetHours, 0);
      const totalActualHours = viewProjects.reduce((s, p) => s + p.actualHours, 0);
      const totalBudgetCost  = viewProjects.reduce((s, p) => s + p.budgetCost,  0);
      const totalActualCost  = viewProjects.reduce((s, p) => s + p.actualCost,  0);

      // ── Working pattern lookup helpers ────────────────────────────────────
      // Build a map: userId → netAvailableHours using their working pattern
      const patterns = projectDashboardState.allPatterns;
      const users    = projectDashboardState.allUsers;

      function patternForUser(userId) {
        const user = users.find(u =>
          Number(adminPick(u,"userId","UserId")) === Number(userId));
        if (!user) return null;
        const patId = Number(adminPick(user,"workingPatternId","WorkingPatternId") || 0);
        return patId ? patterns.find(p => Number(adminPick(p,"workingPatternId","WorkingPatternId")) === patId) : null;
      }

      function netAvailableForUser(userId) {
        const pat = patternForUser(userId);
        let avail;
        if (!pat) {
          avail = projNetAvailableRemaining(37.5, 5);
        } else {
          const wh = Number(adminPick(pat,"weeklyHours","WeeklyHours") || 37.5);
          const wd = ["monday","tuesday","wednesday","thursday","friday","saturday","sunday"]
            .filter(day => adminBool(adminPick(pat, day, day.charAt(0).toUpperCase() + day.slice(1)))).length || 5;
          // Hours REMAINING in the year, not the full year
          avail = projNetAvailableRemaining(wh, wd);
        }
        // Deduct standing allocations (personal development, H&S etc) for this user
        const allocations = (projectDashboardState.standingAllocations || [])
          .filter(a => Number(a.userId || a.UserId) === Number(userId));
        return projApplyStandingAllocations(avail, allocations);
      }

      function netAvailableForName(managerName) {
        // Match by fullName in users list
        const user = users.find(u =>
          (adminPick(u,"fullName","FullName")||"").toLowerCase() === managerName.toLowerCase());
        if (!user) return projNetAvailableRemaining(37.5, 5);
        return netAvailableForUser(Number(adminPick(user,"userId","UserId")));
      }

      // Gross remaining hours (before standing allocations) for a user
      function grossRemainingForUser(userId) {
        const pat = patternForUser(userId);
        if (!pat) return projNetAvailableRemaining(37.5, 5);
        const wh = Number(adminPick(pat,"weeklyHours","WeeklyHours") || 37.5);
        const wd = ["monday","tuesday","wednesday","thursday","friday","saturday","sunday"]
          .filter(day => adminBool(adminPick(pat, day, day.charAt(0).toUpperCase() + day.slice(1)))).length || 5;
        return projNetAvailableRemaining(wh, wd);
      }

      // Returns { gross, allocations:[{label,hours,pct}] } for a user — for display in the bar
      function allocationDetailForUser(userId) {
        const gross = grossRemainingForUser(userId);
        const allocs = (projectDashboardState.standingAllocations || [])
          .filter(a => Number(a.userId || a.UserId) === Number(userId))
          .map(a => {
            const pct = Number(a.percentage || a.Percentage || 0);
            return { label: a.label || a.Label || "Allocation", pct, hours: gross * (pct/100) };
          });
        return { gross, allocations: allocs };
      }
      function allocationDetailForName(managerName) {
        const user = users.find(u =>
          (adminPick(u,"fullName","FullName")||"").toLowerCase() === managerName.toLowerCase());
        if (!user) return { gross: projNetAvailableRemaining(37.5,5), allocations: [] };
        return allocationDetailForUser(Number(adminPick(user,"userId","UserId")));
      }

      // ── Resource loading (for the viewed manager scope) ───────────────────
      let loadingHtml = "";
      let spentHtml   = "";
      if (viewingManager) {
        // One specific person — use their pattern
        const avail = netAvailableForName(viewingManager);
        loadingHtml = projLoadingCard(viewingManager, viewProjects, avail, allocationDetailForName(viewingManager));
        spentHtml   = projSpentCard(viewingManager, viewProjects);
      } else if (canViewAll) {
        // All people — one card per manager, each with their own pattern
        const byManager = new Map();
        allProjects.filter(p => p.isActive && p.manager !== "Not assigned" && p.budgetHours > 0)
          .forEach(p => {
            if (!byManager.has(p.manager)) byManager.set(p.manager, []);
            byManager.get(p.manager).push(p);
          });
        const sortedManagers = [...byManager.entries()]
          .sort((a, b) => {
            const allocA = a[1].reduce((s, p) => s + Math.max(0,(p.budgetHours||0)-(p.actualHours||0)), 0);
            const allocB = b[1].reduce((s, p) => s + Math.max(0,(p.budgetHours||0)-(p.actualHours||0)), 0);
            return allocB - allocA;
          });
        loadingHtml = sortedManagers
          .map(([name, projs]) => projLoadingCard(name, projs, netAvailableForName(name), allocationDetailForName(name)))
          .join("");
        // Spent cards — sort by total spent
        spentHtml = [...byManager.entries()]
          .sort((a, b) => {
            const spentA = a[1].reduce((s, p) => s + (p.actualHours||0), 0);
            const spentB = b[1].reduce((s, p) => s + (p.actualHours||0), 0);
            return spentB - spentA;
          })
          .map(([name, projs]) => projSpentCard(name, projs))
          .join("");
      } else {
        // Regular user — use signed-in user's own pattern
        const avail = netAvailableForUser(currentId);
        loadingHtml = projLoadingCard(currentName, viewProjects.filter(p => p.budgetHours > 0), avail, allocationDetailForUser(currentId));
        spentHtml   = projSpentCard(currentName, viewProjects);
      }

      // ── Person selector (managers/admins only) ────────────────────────────
      // Populate from the resource-loading people (everyone with allocations or
      // booked time), not just project managers — so any team member is selectable.
      let teamLoadingData = null;
      if (canViewAll) try { teamLoadingData = await apiRequest("/api/resource-loading").catch(() => null); } catch {}
      const teamPeopleNames = Array.isArray(teamLoadingData)
        ? [...new Set(teamLoadingData.map(r => r.userName || r.UserName).filter(Boolean))]
        : [];
      const managerNames = [...new Set([
        ...allProjects.filter(p => p.isActive && p.manager !== "Not assigned").map(p => p.manager),
        ...teamPeopleNames
      ])].sort();

      const personSelectorHtml = canViewAll ? `
        <label style="display:grid;gap:6px;color:var(--muted);font-size:12px;font-weight:700;">
          View person
          <select id="projectPersonSelect">
            <option value="">All people</option>
            ${managerNames.map(n =>
              `<option value="${projEsc(n)}" ${n === viewingManager ? "selected" : ""}>${projEsc(n)}</option>`
            ).join("")}
          </select>
        </label>` : `
        <div style="display:flex;align-items:center;min-height:38px;border:1px solid var(--border);border-radius:14px;background:var(--surface-soft);padding:8px 11px;font-weight:700;font-size:13px;">
          ${projEsc(currentName || "My projects")}
        </div>`;

      // ── Render ────────────────────────────────────────────────────────────
      host.innerHTML = `
        <div class="project-dashboard-shell">

          ${canViewAll ? `<div style="display:flex;justify-content:flex-end;">
            <button type="button" id="projNewBtn" class="primary-btn">+ New project</button>
          </div>` : ""}

          <section class="project-summary-grid">
            <article class="project-summary-card">
              <span>Projects</span>
              <strong>${viewProjects.length}</strong>
              <small>${filtered.length} shown after filters</small>
            </article>
            <article class="project-summary-card">
              <span>Time spent</span>
              <strong>${projectHours(totalActualHours)}</strong>
              <small>Budget ${projectHours(totalBudgetHours)}</small>
            </article>
            <article class="project-summary-card" data-costs>
              <span>Cost spent</span>
              <strong>${projectMoney(totalActualCost)}</strong>
              <small>Budget ${projectMoney(totalBudgetCost)}</small>
            </article>
            <article class="project-summary-card">
              <span>Highest risk</span>
              ${(() => {
                const red   = viewProjects.filter(p => p.riskClass === "red");
                const amber = viewProjects.filter(p => p.riskClass === "amber");
                const pick  = red[0] || amber[0] || null;
                if (!pick) return `<strong>None</strong><small>No projects at risk</small>`;
                const lvl = red.length ? "At risk" : "Potential risk";
                return `<strong style="font-size:15px;line-height:1.2;">${projEsc(pick.name || pick.projectName || "—")}</strong>
                        <small>${lvl}${(red.length+amber.length)>1?` · +${red.length+amber.length-1} more`:""}</small>`;
              })()}
            </article>
          </section>

          <section class="project-filter-card">
            <div>
              <h3>Project Filters</h3>
              <p>${canViewAll ? "Select a person or view all. Search and sort below." : "Your projects only. Search and sort below."}</p>
            </div>
            ${personSelectorHtml}
            <input id="projectSearchInput" type="search" placeholder="Search project, order, risk..."
              value="${projEsc(projectDashboardState.search)}" />
            <select id="projectRiskFilter">
              <option value="all"   ${projectDashboardState.risk === "all"   ? "selected" : ""}>All risk levels</option>
              <option value="red"   ${projectDashboardState.risk === "red"   ? "selected" : ""}>At risk</option>
              <option value="amber" ${projectDashboardState.risk === "amber" ? "selected" : ""}>Potential risk</option>
              <option value="green" ${projectDashboardState.risk === "green" ? "selected" : ""}>No risk</option>
            </select>
            <select id="projectStageFilter">
              <option value="">All stages</option>
              ${PROJ_LIFECYCLE_STAGES.map(s => `<option value="${s}" ${projectDashboardState.stageFilter === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
            <select id="projectTypeFilter">
              <option value="">All types</option>
              ${PROJ_TYPES.map(t => `<option value="${t}" ${projectDashboardState.typeFilter === t ? "selected" : ""}>${t}</option>`).join("")}
            </select>
            <select id="projectFYFilter">
              <option value="">All years</option>
              ${projAvailableFYs(allProjects).map(fy => `<option value="${fy}" ${projectDashboardState.fyFilter === fy ? "selected" : ""}>${fy}</option>`).join("")}
            </select>
            <select id="projectSortSelect">
              <option value="risk" ${projectDashboardState.sort === "risk" ? "selected" : ""}>Sort by risk</option>
              <option value="name" ${projectDashboardState.sort === "name" ? "selected" : ""}>Sort by name</option>
              <option value="time" ${projectDashboardState.sort === "time" ? "selected" : ""}>Sort by time used</option>
              ${canViewAll ? `<option value="cost" ${projectDashboardState.sort === "cost" ? "selected" : ""}>Sort by cost used</option>` : ""}
            </select>
          </section>

          <!-- PDF REPORT -->
          <section class="project-card" data-costs style="margin-bottom:16px;">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
              <div>
                <h3 style="margin:0;">Generate PDF Report</h3>
                <p style="margin:2px 0 0;color:var(--muted);font-size:12px;">Summary of time, costs and project updates over a chosen period.</p>
              </div>
              <button type="button" id="reportToggleBtn" class="secondary-btn">Report options ▾</button>
            </div>
            <div id="reportPanel" style="display:none;margin-top:14px;padding-top:14px;border-top:1px solid var(--line);">
              <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;padding:10px 12px;background:var(--brand-soft);border:1px solid var(--brand-line);border-radius:10px;">
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--blue-dark);">📅 Report month
                  <input type="month" id="reportMonth" style="padding:7px 10px;border:1px solid var(--brand-line);border-radius:8px;" />
                </label>
                <span style="font-size:11px;color:var(--blue-dark);padding-bottom:8px;">Pick a month for a full-month report, or use the options below for a custom range.</span>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
                <button type="button" class="report-preset secondary-btn" data-preset="month">This month</button>
                <button type="button" class="report-preset secondary-btn" data-preset="fy">This financial year</button>
                <button type="button" class="report-preset secondary-btn" data-preset="lastfy">Last financial year</button>
              </div>
              <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;">
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">From
                  <input type="date" id="reportFrom" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;" />
                </label>
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">To
                  <input type="date" id="reportTo" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;" />
                </label>
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Project (optional)
                  <select id="reportProject" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:180px;">
                    <option value="">All projects</option>
                    ${allProjects.map(p => `<option value="${adminPick(p.raw,'projectId','ProjectId')}">${projEsc(p.name)}</option>`).join("")}
                  </select>
                </label>
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Stage (optional)
                  <select id="reportStage" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:140px;">
                    <option value="">All stages</option>
                    ${PROJ_LIFECYCLE_STAGES.map(s => `<option value="${s}">${s}</option>`).join("")}
                  </select>
                </label>
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Type (optional)
                  <select id="reportType" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:160px;">
                    <option value="">All types</option>
                    ${PROJ_TYPES.map(t => `<option value="${t}">${t}</option>`).join("")}
                  </select>
                </label>
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Financial year (optional)
                  <select id="reportFY" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:130px;">
                    <option value="">All years</option>
                    ${projAvailableFYs(allProjects).map(fy => `<option value="${fy}">${fy}</option>`).join("")}
                  </select>
                </label>
                <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Who (optional)
                  <select id="reportPerson" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:200px;">
                    <option value="">All department</option>
                    ${(projectDashboardState.allGroups||[]).length ? `
                    <optgroup label="── Holiday Groups ──">
                      ${(projectDashboardState.allGroups||[]).map(g => {
                        const gid = Number(g.departmentHolidayCapId||g.DepartmentHolidayCapId||0);
                        const gname = g.holidayGroupName||g.HolidayGroupName||"Group";
                        const mc = (g.members||g.Members||g.userIds||[]).length;
                        return `<option value="g${gid}">${projEsc(gname)}${mc?` (${mc} members)`:""}</option>`;
                      }).join("")}
                    </optgroup>` : ""}
                    <optgroup label="── Individuals ──">
                      ${(projectDashboardState.allUsers||[]).map(u => `<option value="${adminPick(u,'userId','UserId')}">${projEsc(adminPick(u,'fullName','FullName')||'')}</option>`).join("")}
                    </optgroup>
                  </select>
                </label>
                <label style="display:flex;gap:6px;align-items:center;font-size:12px;font-weight:600;color:var(--muted);padding-bottom:8px;cursor:pointer;">
                  <input type="checkbox" id="reportHideOnHold" />
                  Leave out On Hold projects
                </label>
                <button type="button" id="reportGenerateBtn" class="primary-btn">Generate PDF</button>
              </div>
              <p style="margin:10px 0 0;color:var(--muted);font-size:11px;">Choosing both a project and a person filters to that person's time on that project.</p>
            </div>
          </section>
          <!-- /PDF REPORT -->

          <section class="project-card" id="teamPlannedActualSection" style="display:none;">
            <h3>Team Loading — Planned vs Actual (per person)</h3>
            <p style="color:var(--muted);font-size:12px;margin:0 0 10px;">
              Planned = hours allocated to each person across active projects. Actual = hours they've personally booked to those projects (all timesheet entries). Each person shows their own time, broken down by project — this is the planned-vs-actual comparison.
            </p>
            <div id="teamPlannedActualRows"></div>
          </section>

          <section class="project-grid">
            ${filtered.map(p => `
              <article class="project-card" data-detail-proj="${adminPick(p.raw,'projectId','ProjectId')}" style="cursor:pointer;" title="Click to view project details">
                <div class="project-card-head">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span class="risk-pill ${p.riskClass}">
                      ${p.riskClass === "red" ? "At risk" : p.riskClass === "amber" ? "Potential risk" : "No risk"}
                    </span>
                    ${projStageBadge(p.stage)}
                    ${p.status === "On Hold" ? `<span title="Project paused — excluded from planned capacity" style="font-size:10px;font-weight:700;color:var(--amber-dark);background:var(--amber-soft);border:1px solid var(--amber-line);border-radius:999px;padding:2px 8px;white-space:nowrap;">⏸ On Hold</span>` : ""}
                    ${p.status === "Complete" ? `<span title="Project complete" style="font-size:10px;font-weight:700;color:var(--green-dark);background:var(--green-soft);border:1px solid var(--green-line);border-radius:999px;padding:2px 8px;white-space:nowrap;">✓ Complete</span>` : ""}
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;">
                    ${(p.isActive && !p.currentMonthUpdated && projInLastWeekOfMonth())
                      ? `<span title="This month's update hasn't been submitted" style="font-size:10px;font-weight:700;color:var(--amber-dark);background:var(--amber-soft);border:1px solid var(--amber-line);border-radius:999px;padding:2px 8px;white-space:nowrap;">⚠ Update needed</span>`
                      : ""}
                    ${(canViewAll || p.managerId === currentId) ? '<button class="table-action-btn" style="font-size:10px;padding:2px 8px;" data-edit-proj="' + adminPick(p.raw,"projectId","ProjectId") + '">Edit</button>' : ""}
                  </div>
                </div>
                <h3>${p.projectNumber ? `<span style="color:var(--muted);font-size:12px;font-weight:600;display:block;">${projEsc(p.projectNumber)}</span>` : ""}${projEsc(p.name)}</h3>
                ${p.projType ? `<p style="margin:2px 0;"><span style="font-size:11px;font-weight:600;color:var(--muted);background:var(--surface-soft);border-radius:6px;padding:2px 8px;">${projEsc(p.projType)}</span></p>` : ""}
                ${canViewAll ? `<p><b>Manager:</b> ${projEsc(p.manager)}</p>` : ""}
                <p><b>Internal order:</b> ${projEsc(p.order)}</p>
                ${projLink(p.folderUrl) ? `<p><a href="${projEsc(projLink(p.folderUrl))}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation();" style="display:inline-flex;align-items:center;gap:5px;color:var(--blue);font-weight:600;text-decoration:none;font-size:13px;">📁 Open project folder</a></p>` : ""}
                ${projectProgressBar(p.timePercent, "Time vs budget")}
                <div data-costs>${projectProgressBar(p.costPercent, "Cost vs budget")}</div>
                ${p.timeElapsedPct !== null ? (() => {
                  const col   = p.isPastDue ? "#d63a47" : p.timeElapsedPct >= 90 ? "#f0a51f" : "#0a7b8e";
                  const label = p.isPastDue
                    ? "Past target end date"
                    : p.daysRemaining === 0
                      ? "Due today"
                      : p.daysRemaining + " days remaining";
                  return `<div style="margin:6px 0 2px;">
                    <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-bottom:3px;">
                      <span>Schedule elapsed</span>
                      <span style="color:${col};font-weight:700;">${p.timeElapsedPct}% &nbsp;·&nbsp; ${projEsc(label)}</span>
                    </div>
                    <div style="height:6px;background:var(--line);border-radius:999px;overflow:hidden;">
                      <div style="height:100%;width:${p.timeElapsedPct}%;background:${col};border-radius:999px;"></div>
                    </div>
                  </div>`;
                })() : '<div style="font-size:11px;color:var(--slate);margin:6px 0 2px;font-style:italic;">No dates set — use Edit to add start &amp; end dates</div>'}
                <div class="project-card-metrics">
                  <span>${projectHours(p.actualHours)} / ${projectHours(p.budgetHours)}${p.taskHoursLeft > 0 ? `<span title="Hours logged plus the hours left on the project's open tasks" style="display:block;font-size:11px;font-weight:700;color:${p.budgetHours > 0 && p.forecastHours > p.budgetHours ? "#d63a47" : "#5b6e84"};">Forecast ${projectHours(p.forecastHours)}${p.budgetHours > 0 && p.forecastHours > p.budgetHours ? " ⚠ over budget" : ""}</span>` : ""}</span>
                  <span data-costs>${projectMoney(p.actualCost)} / ${projectMoney(p.budgetCost)}</span>
                </div>
                ${p.endDate ? `<div style="font-size:11px;color:var(--muted);margin-top:6px;display:flex;align-items:center;gap:4px;">
                  <span>📅</span>
                  <span>Target: <b>${p.endDate.split("-").reverse().join("/")}</b></span>
                  ${p.isPastDue ? '<span style="color:var(--red);font-weight:700;margin-left:4px;">⚠ Overdue</span>' : ""}
                </div>` : ""}
              </article>
            `).join("") || `<div class="card">No projects found${viewingManager ? " for " + viewingManager : ""}.</div>`}
          </section>

          ${(() => {
            // Complete (but still active) projects: off the main grid, kept here to view or reopen
            const done = allProjects.filter(p => p.isActive && p.status === "Complete"
              && (canViewAll ? (!viewingManager || p.manager.toLowerCase() === viewingManager.toLowerCase())
                             : (p.managerId === currentId || p.manager.toLowerCase() === currentName.toLowerCase())));
            if (!done.length) return "";
            return `
            <details style="margin-top:16px;">
              <summary style="cursor:pointer;font-size:14px;font-weight:700;color:var(--muted);padding:10px 0;border-top:1px solid var(--line);list-style:none;display:flex;align-items:center;gap:8px;">
                <span style="background:var(--green-soft);color:var(--green-dark);border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;">${done.length}</span>
                Completed Projects
                <span style="font-size:11px;color:var(--slate);margin-left:auto;">▾ click to expand</span>
              </summary>
              <div style="margin-top:10px;">
                <input id="completedProjectSearch" type="search" placeholder="Search completed projects…"
                  style="width:100%;max-width:320px;margin-bottom:10px;padding:7px 12px;border:1px solid var(--line);border-radius:10px;font-size:13px;" />
                <table class="ledger-table">
                  <thead><tr>
                    <th>Project</th><th>Manager</th><th>Finished</th><th>Budget hrs</th><th>Actual hrs</th><th data-costs>Budget cost</th><th data-costs>Actual cost</th><th></th>
                  </tr></thead>
                  <tbody>
                    ${done.map(p => `
                    <tr class="completed-proj-row" data-name="${projEsc(`${p.name||""} ${p.code||""} ${p.projectNumber||""}`.toLowerCase())}">
                      <td style="font-weight:600;">${p.projectNumber ? `<span style="color:var(--muted);font-size:11px;">${projEsc(p.projectNumber)}</span> ` : ""}${projEsc(p.name)}</td>
                      <td style="color:var(--muted);">${projEsc(p.manager)}</td>
                      <td style="color:var(--muted);">${p.endDate ? p.endDate.split("-").reverse().join("/") : "—"}</td>
                      <td>${projectHours(p.budgetHours)}</td>
                      <td>${projectHours(p.actualHours)}</td>
                      <td data-costs>${projectMoney(p.budgetCost)}</td>
                      <td data-costs>${projectMoney(p.actualCost)}</td>
                      <td>
                        ${(canViewAll || p.managerId === currentId) ? `<button class="table-action-btn" style="font-size:10px;padding:2px 8px;"
                          data-edit-proj="${adminPick(p.raw,'projectId','ProjectId')}">Edit</button>` : ""}
                        <button class="table-action-btn" style="font-size:10px;padding:2px 8px;"
                          data-detail-proj="${adminPick(p.raw,'projectId','ProjectId')}">View</button>
                      </td>
                    </tr>`).join("")}
                  </tbody>
                </table>
                <p style="margin:8px 0 0;font-size:11px;color:var(--slate);">To reopen a project, Edit it and set its status back to Active.</p>
              </div>
            </details>`;
          })()}

          ${(() => {
            const inactive = allProjects.filter(p => !p.isActive);
            if (!inactive.length) return "";
            return `
            <details style="margin-top:16px;">
              <summary style="cursor:pointer;font-size:14px;font-weight:700;color:var(--muted);padding:10px 0;border-top:1px solid var(--line);list-style:none;display:flex;align-items:center;gap:8px;">
                <span style="background:var(--red-soft);color:var(--red);border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;">${inactive.length}</span>
                Inactive Projects
                <span style="font-size:11px;color:var(--slate);margin-left:auto;">▾ click to expand</span>
              </summary>
              <div style="margin-top:10px;">
                <input id="inactiveProjectSearch" type="search" placeholder="Search inactive projects…"
                  style="width:100%;max-width:320px;margin-bottom:10px;padding:7px 12px;border:1px solid var(--line);border-radius:10px;font-size:13px;" />
                <table class="ledger-table" id="inactiveProjectTable">
                  <thead><tr>
                    <th>Project</th><th>Manager</th><th>Budget hrs</th><th>Actual hrs</th><th data-costs>Budget cost</th><th data-costs>Actual cost</th><th></th>
                  </tr></thead>
                  <tbody>
                    ${inactive.map(p => `
                    <tr class="inactive-proj-row" data-name="${projEsc(`${p.name||""} ${p.code||""}`.toLowerCase())}">
                      <td style="font-weight:600;">${projEsc(p.name)}</td>
                      <td style="color:var(--muted);">${projEsc(p.manager)}</td>
                      <td>${projectHours(p.budgetHours)}</td>
                      <td>${projectHours(p.actualHours)}</td>
                      <td data-costs>${projectMoney(p.budgetCost)}</td>
                      <td data-costs>${projectMoney(p.actualCost)}</td>
                      <td>
                        ${canViewAll ? `<button class="table-action-btn" style="font-size:10px;padding:2px 8px;background:var(--green-soft);color:var(--green);border-color:var(--green-line);"
                          data-reactivate-proj="${adminPick(p.raw,'projectId','ProjectId')}">Reactivate</button>` : ""}
                        <button class="table-action-btn" style="font-size:10px;padding:2px 8px;"
                          data-detail-proj="${adminPick(p.raw,'projectId','ProjectId')}">View</button>
                      </td>
                    </tr>`).join("")}
                  </tbody>
                </table>
              </div>
            </details>`;
          })()}

        </div>
      `;

      // ── Bind controls ─────────────────────────────────────────────────────
      // PDF Report panel
      document.getElementById("reportToggleBtn")?.addEventListener("click", () => {
        const panel = document.getElementById("reportPanel");
        if (panel) panel.style.display = panel.style.display === "none" ? "block" : "none";
      });
      function setReportDates(fromStr, toStr) {
        const f = document.getElementById("reportFrom");
        const t = document.getElementById("reportTo");
        if (f) f.value = fromStr;
        if (t) t.value = toStr;
      }
      function fyBounds(offsetYears) {
        const now = new Date();
        const fyStartYear = (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1) + offsetYears;
        return { start: `${fyStartYear}-04-01`, end: `${fyStartYear + 1}-03-31` };
      }
      host.querySelectorAll(".report-preset").forEach(btn => {
        btn.addEventListener("click", () => {
          const now = new Date();
          const iso = pdYmd;
          if (btn.dataset.preset === "month") {
            setReportDates(iso(new Date(now.getFullYear(), now.getMonth(), 1)),
                           iso(new Date(now.getFullYear(), now.getMonth()+1, 0)));
          } else if (btn.dataset.preset === "fy") {
            const b = fyBounds(0);  setReportDates(b.start, b.end);
          } else if (btn.dataset.preset === "lastfy") {
            const b = fyBounds(-1); setReportDates(b.start, b.end);
          }
          const mo = document.getElementById("reportMonth"); if (mo) mo.value = "";
        });
      });
      // Month picker → fill 1st to last day of the chosen month
      document.getElementById("reportMonth")?.addEventListener("change", e => {
        const val = e.target.value; // "YYYY-MM"
        if (!val) return;
        const [y, m] = val.split("-").map(Number);
        const pad = n => String(n).padStart(2, "0");
        const lastDay = new Date(y, m, 0).getDate(); // m is 1-based → day 0 of next month
        setReportDates(`${y}-${pad(m)}-01`, `${y}-${pad(m)}-${pad(lastDay)}`);
      });
      document.getElementById("reportGenerateBtn")?.addEventListener("click", async () => {
        const from     = document.getElementById("reportFrom")?.value;
        const to       = document.getElementById("reportTo")?.value;
        const projId   = document.getElementById("reportProject")?.value;
        const stageVal = document.getElementById("reportStage")?.value;
        const typeVal  = document.getElementById("reportType")?.value;
        const fyVal    = document.getElementById("reportFY")?.value;
        const whoVal   = document.getElementById("reportPerson")?.value;
        if (!from || !to) { showToast("Pick a from and to date.", "error"); return; }
        if (from > to)    { showToast("From date must be before to date.", "error"); return; }
        const btn = document.getElementById("reportGenerateBtn");
        const orig = btn.textContent;
        btn.textContent = "Generating…"; btn.disabled = true;
        try {
          const params = new URLSearchParams({ from, to });
          if (projId) params.set("projectId", projId);
          if (stageVal) params.set("stage", stageVal);
          if (typeVal)  params.set("type", typeVal);
          if (fyVal)    params.set("fy", fyVal);
          if (document.getElementById("reportHideOnHold")?.checked) params.set("onHold", "false");
          // whoVal: "" = all, "g{id}" = holiday group, "{id}" = individual
          if (whoVal && whoVal.startsWith("g")) {
            params.set("groupId", whoVal.slice(1));
          } else if (whoVal) {
            params.set("userId", whoVal);
          }
          const res = await fetch(`${window.API_BASE}/api/reports/pdf?${params.toString()}`, {
            headers: { Authorization: `Bearer ${window.apiState?.token || ""}` }
          });
          if (!res.ok) throw new Error(`Report failed (${res.status})`);
          const blob = await res.blob();
          const url  = URL.createObjectURL(blob);
          const a    = document.createElement("a");
          a.href = url; a.download = `PD-Report-${from}-${to}.pdf`;
          document.body.appendChild(a); a.click(); a.remove();
          URL.revokeObjectURL(url);
          showToast("Report generated.", "success");
        } catch(e) {
          showToast(e.message, "error");
        } finally {
          btn.textContent = orig; btn.disabled = false;
        }
      });

      // Inactive project search
      document.getElementById("completedProjectSearch")?.addEventListener("input", e => {
        const q = e.target.value.toLowerCase();
        document.querySelectorAll(".completed-proj-row").forEach(row => {
          row.style.display = (row.dataset.name || "").includes(q) ? "" : "none";
        });
      });
      document.getElementById("inactiveProjectSearch")?.addEventListener("input", e => {
        const q = e.target.value.toLowerCase();
        document.querySelectorAll(".inactive-proj-row").forEach(row => {
          row.style.display = (row.dataset.name || "").includes(q) ? "" : "none";
        });
      });

      // Reactivate project buttons (in inactive table)
      host.querySelectorAll("[data-reactivate-proj]").forEach(btn => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (!confirm("Reactivate this project?")) return;
          try {
            await apiRequest("/api/projects/reactivate", {
              method: "POST",
              body: JSON.stringify({ projectId: Number(btn.dataset.reactivateProj) })
            });
            showToast("Project reactivated.", "success");
            projectDashboardState.allRawProjects = [];
            await projectsModule.load();
          } catch(err) { showToast(err.message, "error"); }
        });
      });

      // Segmented resource bar tooltip
      const projSegTip = document.getElementById("projSegTooltip") || (() => {
        const t = document.createElement("div");
        t.id = "projSegTooltip";
        t.style.cssText = "display:none;position:fixed;background:var(--text);color:var(--surface-soft);border-radius:10px;padding:6px 12px;font-size:12px;font-weight:700;pointer-events:none;z-index:9999;white-space:nowrap;";
        document.body.appendChild(t);
        return t;
      })();
      host.querySelectorAll(".proj-seg").forEach(seg => {
        seg.addEventListener("mousemove", e => {
          projSegTip.style.display = "block";
          projSegTip.style.left    = (e.clientX + 14) + "px";
          projSegTip.style.top     = (e.clientY - 36) + "px";
          projSegTip.textContent   = `${seg.dataset.label}: ${seg.dataset.hours} (${seg.dataset.pct}%)`;
        });
        seg.addEventListener("mouseleave", () => { projSegTip.style.display = "none"; });
      });

      document.getElementById("projNewBtn")?.addEventListener("click", () =>
        projShowEditModal({ projectManagerUserId: currentId }, projectDashboardState.allUsers));

      // Edit project buttons
      host.querySelectorAll("[data-edit-proj]").forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation(); // don't trigger card click
          const projId = Number(btn.dataset.editProj);
          const raw    = projectDashboardState.allRawProjects.find(p =>
            Number(adminPick(p, "projectId", "ProjectId")) === projId);
          if (raw) projShowEditModal(raw, projectDashboardState.allUsers);
        });
      });

      // Project card click → detail panel
      host.querySelectorAll("[data-detail-proj]").forEach(card => {
        card.addEventListener("click", () => {
          const projId = Number(card.dataset.detailProj);
          const raw    = projectDashboardState.allRawProjects.find(p =>
            Number(adminPick(p, "projectId", "ProjectId")) === projId);
          if (raw) projShowDetailPanel(raw);
        });
      });

      document.getElementById("projectPersonSelect")?.addEventListener("change", event => {
        projectDashboardState.selectedManager = event.target.value;
        projectDashboardState.search = "";
        projectsModule.load();
      });

      document.getElementById("projectSearchInput")?.addEventListener("input", event => {
        projectDashboardState.search = event.target.value;
        projectsModule.load();
      });

      document.getElementById("projectRiskFilter")?.addEventListener("change", event => {
        projectDashboardState.risk = event.target.value;
        projectsModule.load();
      });

      document.getElementById("projectStageFilter")?.addEventListener("change", event => {
        projectDashboardState.stageFilter = event.target.value;
        projectsModule.load();
      });

      document.getElementById("projectTypeFilter")?.addEventListener("change", event => {
        projectDashboardState.typeFilter = event.target.value;
        projectsModule.load();
      });

      document.getElementById("projectFYFilter")?.addEventListener("change", event => {
        projectDashboardState.fyFilter = event.target.value;
        projectsModule.load();
      });

      document.getElementById("projectSortSelect")?.addEventListener("change", event => {
        projectDashboardState.sort = event.target.value;
        projectsModule.load();
      });

      // ── Team Loading: Planned vs Actual (per-person cards) ─────────────────
      try {
        const teamData = teamLoadingData;
        const section = document.getElementById("teamPlannedActualSection");
        const rowsEl  = document.getElementById("teamPlannedActualRows");
        const heading = section ? section.querySelector("h3") : null;
        if (section && rowsEl && Array.isArray(teamData) && teamData.length) {
          // When filtered to one person, show just their card, full-width and expanded.
          const vm = (viewingManager || "").trim().toLowerCase();
          const single = vm
            ? teamData.filter(r => ((r.userName || r.UserName || "").trim().toLowerCase()) === vm)
            : null;
          if (single && single.length) {
            if (heading) heading.textContent = `Loading — ${viewingManager}`;
            rowsEl.innerHTML = single.map(p => teamLoadingCard(p, true)).join("");
          } else if (vm) {
            if (heading) heading.textContent = `Loading — ${viewingManager}`;
            rowsEl.innerHTML = `<div class="card" style="font-size:13px;color:var(--muted);">No planned allocations or booked time for ${projEsc(viewingManager)}.</div>`;
          } else {
            if (heading) heading.textContent = "Team Loading — Planned vs Actual (per person)";
            rowsEl.innerHTML = `<div class="project-loading-grid">${teamData.map(p => teamLoadingCard(p, false)).join("")}</div>`;
          }
          section.style.display = "";
        }
      } catch {}

    } catch (error) {
      host.innerHTML = `<div class="card"><h3>Project dashboard failed to load</h3><p>${projEsc(error.message)}</p></div>`;
    }
  }
};

// Per-person planned-vs-actual card, styled to match the Resource Loading cards.
function teamLoadingCard(person, detailed) {
  const num = v => Number(v || 0);
  const name    = person.userName || person.UserName || "—";
  const avail   = num(person.availableHours ?? person.AvailableHours) || 1695;
  const elapsed = num(person.elapsedCapacity ?? person.ElapsedCapacity) || avail;
  const planned = num(person.planned ?? person.Planned);
  const actual  = num(person.actual  ?? person.Actual);
  const lines   = (person.lines || person.Lines || []).map(l => ({
    kind:    l.kind    ?? l.Kind    ?? "project",
    label:   l.label   ?? l.Label   ?? "—",
    planned: num(l.planned ?? l.Planned),
    actual:  num(l.actual  ?? l.Actual),
    ever:    num(l.actualEver ?? l.ActualEver ?? l.actual ?? l.Actual)   // the project's whole life, as its planned hours are
  }));

  const STANDING_PALETTE = ["#5b6e84","#7f91a6","#a9b7c6"];
  const fmt = h => `${(Math.round(h * 10) / 10)}h`;
  // Assign each line a stable colour: projects take the project colours in order,
  // reserved time is grey, worktype (support) and leave have their own.
  let projI = 0, standI = 0;
  lines.forEach(l => {
    l.colour = l.kind === "worktype" ? "#c9d7e5"
             : l.kind === "leave"    ? "#15916f"
             : l.kind === "standing" ? STANDING_PALETTE[standI++ % STANDING_PALETTE.length]
             : projColour(projI++);
  });

  // Planned bar scales to full-year capacity; Actual bar scales to elapsed capacity to date.
  const plannedScale = Math.max(avail, planned, 1);
  const actualScale  = Math.max(elapsed, actual, 1);

  const plannedLines = lines.filter(l => l.planned > 0).sort((a, b) => b.planned - a.planned);
  const actualLines  = lines.filter(l => l.actual > 0).sort((a, b) => b.actual - a.actual);

  const seg = (arr, key, scale) => arr.map((l, i) => {
    const col = l.colour;
    const pct = (l[key] / scale) * 100;
    return `<div title="${projEsc(l.label)}: ${fmt(l[key])}" style="width:${pct}%;height:100%;background:${col};"></div>`;
  }).join("");

  const legendPills = (arr, key) => arr.map((l, i) => {
    const col = l.colour;
    const tag = l.kind === "worktype" ? " ·support"
              : l.kind === "standing" ? " ·reserved"
              : l.kind === "leave"    ? " ·leave" : "";
    // On the ACTUAL breakdown, flag a project that has exceeded its planned hours.
    const overspent = key === "actual" && l.kind === "project" && l.planned > 0 && l.ever > l.planned;
    if (overspent) {
      const pctOver = Math.round(((l.ever - l.planned) / l.planned) * 100);
      return `<span title="${projEsc(l.label)}: ${fmt(l.ever)} booked in all vs ${fmt(l.planned)} planned — over by ${pctOver}%" style="display:inline-flex;align-items:center;gap:5px;background:var(--red-soft);border:1px solid var(--red-line);border-radius:999px;padding:3px 9px 3px 6px;font-size:11px;font-weight:700;color:var(--red-dark);white-space:nowrap;">
        <span style="width:7px;height:7px;border-radius:50%;background:var(--red);flex-shrink:0;"></span>
        ${projEsc(l.label)}<span style="color:var(--red);font-weight:700;margin-left:2px;">${fmt(l.actual)} ⚠ +${pctOver}%</span>
      </span>`;
    }
    return `<span style="display:inline-flex;align-items:center;gap:5px;background:${col}14;border:1px solid ${col}33;border-radius:999px;padding:3px 9px 3px 6px;font-size:11px;font-weight:700;color:var(--text);white-space:nowrap;">
      <span style="width:7px;height:7px;border-radius:50%;background:${col};flex-shrink:0;"></span>
      ${projEsc(l.label)}<span style="font-weight:700;margin-left:2px;">${fmt(l[key])}${tag}</span>
    </span>`;
  }).join("");

  // Status = how much of the annual capacity is committed (planned ÷ full-year).
  const plannedPct = avail > 0 ? Math.round((planned / avail) * 100) : 0;
  const overPlan = planned > avail;
  const statusColour = overPlan ? "#d63a47" : (plannedPct >= 80 ? "#15916f" : "#0a7b8e");
  const statusLabel  = `${plannedPct}% of annual capacity`;

  return `
    <div class="project-loading-card" style="padding:16px 18px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <span style="font-size:14px;font-weight:700;color:var(--text);">${projEsc(name)}</span>
        <span style="font-size:11px;font-weight:600;color:${statusColour};background:${statusColour}14;border:1px solid ${statusColour}33;border-radius:999px;padding:2px 10px;">
          ${overPlan ? "⚠ " : ""}${statusLabel}
        </span>
      </div>

      <div style="display:flex;justify-content:space-between;font-size:10px;font-weight:600;color:var(--slate);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">
        <span>Planned ${fmt(planned)}</span><span style="color:var(--slate);">of ${fmt(avail)}/yr</span>
      </div>
      <div style="height:13px;background:var(--surface-soft);border-radius:999px;overflow:hidden;display:flex;border:1px solid var(--line);">
        ${seg(plannedLines, "planned", plannedScale)}
      </div>
      ${plannedLines.length ? (detailed
        ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin:6px 0 12px;">${legendPills(plannedLines, "planned")}</div>`
        : `<details style="margin:6px 0 12px;">
        <summary style="cursor:pointer;font-size:11px;font-weight:700;color:var(--muted);list-style:none;">▸ ${plannedLines.length} planned item${plannedLines.length > 1 ? "s" : ""}</summary>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;">${legendPills(plannedLines, "planned")}</div>
      </details>`) : `<div style="margin:6px 0 12px;font-size:11px;color:var(--slate);">No planned allocations.</div>`}

      <div style="display:flex;justify-content:space-between;font-size:10px;font-weight:600;color:var(--slate);text-transform:uppercase;letter-spacing:.04em;margin-bottom:3px;">
        <span>Actual ${fmt(actual)}</span><span style="color:var(--slate);">of ${fmt(elapsed)} since 1 April</span>
      </div>
      <div style="height:13px;background:var(--surface-soft);border-radius:999px;overflow:hidden;display:flex;border:1px solid var(--line);">
        ${seg(actualLines, "actual", actualScale)}
      </div>
      ${actualLines.length ? (detailed
        ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;">${legendPills(actualLines, "actual")}</div>`
        : `<details style="margin-top:6px;">
        <summary style="cursor:pointer;font-size:11px;font-weight:700;color:var(--muted);list-style:none;">▸ ${actualLines.length} time entr${actualLines.length > 1 ? "ies" : "y"}</summary>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;">${legendPills(actualLines, "actual")}</div>
      </details>`) : `<div style="margin-top:6px;font-size:11px;color:var(--slate);">No time booked yet.</div>`}
    </div>
  `;
}

// ── Project edit modal ────────────────────────────────────────────────────────

function projShowEditModal(project, allUsers) {
  const id    = adminPick(project, "projectId",          "ProjectId")          || 0;
  const code  = adminPick(project, "projectCode",         "ProjectCode")         || "";
  const name  = adminPick(project, "projectName",         "ProjectName")         || "";
  const order = adminPick(project, "internalOrderNumber", "InternalOrderNumber") || "";
  const budgH = adminPick(project, "budgetHours",         "BudgetHours")         || "";
  const budgC = adminPick(project, "budgetCost",          "BudgetCost")          || "";
  const mgrId = adminPick(project, "projectManagerUserId","ProjectManagerUserId") || "";
  const start = (adminPick(project, "startDate",     "StartDate")     || "").split("T")[0];
  const end   = (adminPick(project, "targetEndDate", "TargetEndDate") || "").split("T")[0];
  const status= adminPick(project, "status",    "Status")    || "Active";
  const active= adminPick(project, "isActive",  "IsActive")  !== false;
  const folderUrl = adminPick(project, "projectFolderUrl", "ProjectFolderUrl") || "";
  const stage = adminPick(project, "lifecycleStage", "LifecycleStage") || "";
  const ptype = adminPick(project, "projectType", "ProjectType") || "";
  const isNew = !Number(id);

  const mgrOptions = (allUsers || []).map(u => {
    const uid = Number(u.userId||u.UserId);
    const nm  = u.fullName||u.FullName||u.username||u.Username||"";
    return `<option value="${uid}" ${uid === Number(mgrId) ? "selected" : ""}>${projEsc(nm)}</option>`;
  }).join("");

  document.getElementById("projEditModal")?.remove();

  const modal = document.createElement("div");
  modal.id = "projEditModal";
  modal.style.cssText = "position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;";
  modal.innerHTML = `
    <div id="projEditBackdrop" style="position:absolute;inset:0;background:rgba(27, 43, 61,0.5);backdrop-filter:blur(3px);"></div>
    <div style="position:relative;background:#fff;border-radius:20px;box-shadow:0 32px 80px rgba(27, 43, 61,0.28);width:min(580px,95vw);max-height:85vh;display:flex;flex-direction:column;z-index:1;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:20px 24px 16px;border-bottom:1px solid var(--line);">
        <h3 style="margin:0;font-size:16px;font-weight:700;">${isNew ? "New project" : "Edit project"}</h3>
        <button id="projEditClose" style="width:32px;height:32px;border:1px solid var(--line);border-radius:999px;background:var(--surface-soft);cursor:pointer;font-size:14px;color:var(--muted);">✕</button>
      </div>
      <div style="padding:20px 24px;overflow-y:auto;flex:1;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          <input type="hidden" id="peCode" value="${projEsc(code)}" />
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);grid-column:1 / -1;">Project name
            <input id="peName" value="${projEsc(name)}" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Lifecycle stage
            <select id="peStage" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;">${projStageOptions(stage)}</select>
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Project type
            <select id="peType" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;">${projTypeOptions(ptype)}</select>
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);" title="A large project can have several internal orders: costs on any of them count against this project">Internal order(s)
            <input id="peOrder" value="${projEsc(order)}" placeholder="600659, 600660" maxlength="100" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
            <span style="font-size:11px;font-weight:600;color:var(--slate);">Separate several with commas</span>
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Project manager
            <select id="peMgr" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;">
              <option value="">No manager</option>${mgrOptions}
            </select>
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Budget hours
            <input id="peBudgH" type="number" readonly value="${budgH}" placeholder="sum of team hours" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;background:var(--surface-soft);color:var(--muted);" />
          </label>
          <label data-costs style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Budget cost (£)
            <input id="peBudgC" type="number" min="0" step="0.01" value="${budgC}" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Start date
            <input id="peStart" type="date" value="${start}" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Target end date
            <input id="peEnd" type="date" value="${end}" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Financial year
            <input id="peFY" readonly value="${projFYSpan(start, end)}" placeholder="(from dates)" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;background:var(--surface-soft);color:var(--muted);" />
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Status
            <select id="peStatus" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;">
              ${["Active","On Hold","Complete"].map(s => `<option value="${s}" ${status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);grid-column:1 / -1;">Project folder link
            <input id="peFolderUrl" type="url" placeholder="https://… (SharePoint / OneDrive)" value="${projEsc(folderUrl)}" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">Active
            <select id="peActive" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;">
              <option value="true"  ${active  ? "selected" : ""}>Active</option>
              <option value="false" ${!active ? "selected" : ""}>Inactive</option>
            </select>
          </label>
          <div style="grid-column:1 / -1;border-top:1px solid var(--line);padding-top:12px;margin-top:4px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <strong style="font-size:13px;color:var(--blue-dark);">Project team &amp; hours</strong>
              <button type="button" id="peTeamAddBtn" class="secondary-btn" style="font-size:12px;padding:3px 10px;">+ Add person</button>
            </div>
            <div id="peTeamRows"></div>
            <div style="font-size:11px;color:var(--muted);margin-top:4px;">Budget hours = sum of everyone\'s allocated hours. Add the manager here too if they will spend time on it.</div>
          </div>
        </div>
        <div id="projEditMsg" style="margin-top:10px;font-size:12px;color:var(--red);display:none;"></div>
        <div style="display:flex;gap:8px;margin-top:18px;">
          <button id="projEditSave" class="primary-btn">${isNew ? "Create project" : "Save changes"}</button>
          <button id="projEditCancel" class="secondary-btn">Cancel</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const close = () => modal.remove();
  document.getElementById("projEditClose").addEventListener("click", close);
  document.getElementById("projEditCancel").addEventListener("click", close);
  document.getElementById("projEditBackdrop").addEventListener("click", close);

  // Live-update derived FY from the modal's date fields
  const peUpdateFY = () => {
    const fyEl = document.getElementById("peFY");
    if (fyEl) fyEl.value = projFYSpan(
      document.getElementById("peStart")?.value,
      document.getElementById("peEnd")?.value
    ) || "";
  };
  document.getElementById("peStart")?.addEventListener("change", peUpdateFY);
  document.getElementById("peEnd")?.addEventListener("change", peUpdateFY);

  // With phases, the dates are set by them (read-only here)
  let pePhaseView = null;
  phLockProjectDates(id, document.getElementById("peStart"), document.getElementById("peEnd"))
    .then(v => { pePhaseView = v; peUpdateFY(); });

  // Project team rows in the modal — use the allUsers passed into this modal
  const peTeam = document.getElementById("peTeamRows");
  if (peTeam) {
    peTeam.dataset.addBtn = "peTeamAddBtn";
    projTeamBind(peTeam, allUsers || []);
    if (!isNew) apiRequest(`/api/projects/${id}/allocations`).then(list => {
      (list || []).forEach(a => {
        if (peTeam._addRow) peTeam._addRow(adminPick(a, "userId", "UserId"), adminPick(a, "allocatedHours", "AllocatedHours"));
      });
      projTeamRecalcBudget(peTeam);
    }).catch(() => {});
  }

  document.getElementById("projEditSave").addEventListener("click", async () => {
    const nameVal = document.getElementById("peName").value.trim();
    if (!nameVal) {
      const msg = document.getElementById("projEditMsg");
      msg.textContent = "Project name is required.";
      msg.style.display = "block";
      return;
    }
    const toIso = id => {
      const v = document.getElementById(id)?.value;
      if (!v) return null;
      // Ensure full ISO datetime string so .NET DateTime? deserialises correctly
      return v.length === 10 ? v + "T00:00:00" : v;
    };

    const payload = {
      projectId:           Number(id),
      projectCode:         document.getElementById("peCode").value.trim()   || null,
      projectName:         nameVal,
      internalOrderNumber: document.getElementById("peOrder").value.trim()  || null,
      projectManagerUserId:Number(document.getElementById("peMgr").value)   || null,
      budgetHours:         Number(document.getElementById("peBudgH").value) || 0,
      budgetCost:          Number(document.getElementById("peBudgC").value) || 0,
      startDate:           toIso("peStart"),
      targetEndDate:       toIso("peEnd"),
      status:              document.getElementById("peStatus").value.trim() || "Active",
      projectFolderUrl:    document.getElementById("peFolderUrl").value.trim() || null,
      lifecycleStage:      document.getElementById("peStage").value || null,
      projectType:         document.getElementById("peType").value || null,
      allocations:         (() => { const t = document.getElementById("peTeamRows"); return t ? projTeamCollect(t) : []; })(),
      isActive:            document.getElementById("peActive").value === "true"
    };
    if (!phConfirmTeamRemoval(pePhaseView, payload.allocations.map(a => a.userId))) return;
    try {
      document.getElementById("projEditSave").textContent = "Saving…";
      document.getElementById("projEditSave").disabled    = true;
      await api.saveProject(payload);
      showToast(isNew ? "Project created." : "Project updated.", "success");
      projectDashboardState.allRawProjects = [];
      close();
      await projectsModule.load();
    } catch (err) {
      const msg = document.getElementById("projEditMsg");
      msg.textContent = err.message;
      msg.style.display = "block";
      document.getElementById("projEditSave").textContent = isNew ? "Create project" : "Save changes";
      document.getElementById("projEditSave").disabled    = false;
    }
  });
}

const adminState = {
  overview: null,
  groups: [],
  users: [],
  projectData: null
};

function adminGroupId(group) {
  return Number(adminPick(group, "departmentHolidayCapId", "DepartmentHolidayCapId", "holidayGroupId", "HolidayGroupId") || 0);
}

function adminGroupName(group) {
  return adminPick(group, "holidayGroupName", "HolidayGroupName", "groupName", "GroupName");
}

function adminNormaliseGroup(group) {
  return {
    ...group,
    departmentHolidayCapId: adminGroupId(group),
    holidayGroupId: adminGroupId(group),
    holidayGroupName: adminGroupName(group),
    groupName: adminGroupName(group),
    maxPeopleOff: Number(adminPick(group, "maxPeopleOff", "MaxPeopleOff") || 1),
    isActive: adminBool(adminPick(group, "isActive", "IsActive")),
    members: adminAsArray(group.members || group.Members, "members", "Members"),
    userIds: adminAsArray(group.userIds || group.UserIds, "userIds", "UserIds").map(Number)
  };
}

function adminBuildUsersFromOverview(overview) {
  const baseUsers = adminAsArray(overview.users, "users").map(user => ({
    ...user,
    userId: Number(adminPick(user, "userId", "UserId") || 0),
    fullName: adminPick(user, "fullName", "FullName", "username", "Username"),
    username: adminPick(user, "username", "Username"),
    email: adminPick(user, "email", "Email"),
    isActive: adminBool(adminPick(user, "isActive", "IsActive", true)),
    holidayGroupId: 0,
    holidayGroupName: ""
  }));

  const usersById = new Map(baseUsers.map(user => [Number(user.userId), user]));

  adminState.groups.forEach(group => {
    const groupId = adminGroupId(group);
    const groupName = adminGroupName(group);
    const memberIds = new Set([
      ...adminAsArray(group.userIds || group.UserIds, "userIds", "UserIds").map(Number),
      ...adminAsArray(group.members || group.Members, "members", "Members").map(member => Number(adminPick(member, "userId", "UserId") || 0))
    ].filter(Boolean));

    memberIds.forEach(userId => {
      if (usersById.has(userId)) {
        const existing = usersById.get(userId);
        existing.holidayGroupId = groupId;
        existing.holidayGroupName = groupName;
      }
    });
  });

  adminAsArray(overview.unassignedUsers, "unassignedUsers").forEach(user => {
    const userId = Number(adminPick(user, "userId", "UserId") || 0);
    if (userId && !usersById.has(userId)) {
      usersById.set(userId, {
        ...user,
        userId,
        fullName: adminPick(user, "fullName", "FullName", "username", "Username"),
        username: adminPick(user, "username", "Username"),
        email: adminPick(user, "email", "Email"),
        isActive: true,
        holidayGroupId: 0,
        holidayGroupName: ""
      });
    }
  });

  return [...usersById.values()].sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || "")));
}

function adminGroupOptions(selectedId) {
  return `
    <option value="">Not assigned</option>
    ${adminState.groups.map(group => {
      const id = adminGroupId(group);
      const name = adminGroupName(group);
      const active = adminBool(adminPick(group, "isActive", "IsActive"));
      return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${projEsc(name)}${active ? "" : " (inactive)"}</option>`;
    }).join("")}
  `;
}

async function adminLoadData() {
  const [overview, projectData, roles, patterns, departments] = await Promise.all([
    api.adminOverview(),
    api.projectManagementData ? api.projectManagementData().catch(() => null) : Promise.resolve(null),
    api.adminRoles ? api.adminRoles().catch(() => []) : Promise.resolve([]),
    api.workingPatterns ? api.workingPatterns().catch(() => []) : Promise.resolve([]),
    api.departments ? api.departments().catch(() => []) : Promise.resolve([])
  ]);

  adminState.overview = overview;
  adminState.groups = adminAsArray(overview.groups || overview.holidayGroups, "groups", "holidayGroups").map(adminNormaliseGroup);
  adminState.users = adminBuildUsersFromOverview(overview);
  adminState.projectData = projectData;
  adminState.roles = adminAsArray(roles, "roles");
  adminState.patterns = adminAsArray(patterns, "patterns", "workingPatterns");
  adminState.departments = adminAsArray(departments, "departments");
}

function adminRenderApiOutput() {
  const el = document.getElementById("adminApiOutput");
  if (!el) return;
  el.textContent = JSON.stringify(adminState.overview || {}, null, 2);
}

function adminRenderGroups() {
  const host = document.getElementById("holidayGroupsEditor");
  if (!host) return;

  host.innerHTML = adminState.groups.map(group => {
    const id = adminGroupId(group);
    const name = adminGroupName(group);
    const max = Number(adminPick(group, "maxPeopleOff", "MaxPeopleOff") || 1);
    const active = adminBool(adminPick(group, "isActive", "IsActive"));

    return `
      <div class="admin-form-row" data-group-row data-group-id="${id}">
        <input data-field="groupName" value="${projEsc(name)}" />
        <input data-field="maxPeopleOff" type="number" min="0" step="1" value="${max}" />
        <select data-field="isActive">
          <option value="true" ${active ? "selected" : ""}>Active</option>
          <option value="false" ${!active ? "selected" : ""}>Inactive</option>
        </select>
        <button type="button" class="danger-btn" data-action="remove-group">Remove</button>
      </div>
    `;
  }).join("") || `<div class="empty-state">No holiday groups found. Add one below.</div>`;
}

// ── User management (create / reset password / activate / deactivate) ───────
function adminPopulateUserForm() {
  const roleSel = document.getElementById("nuRole");
  const patSel  = document.getElementById("nuPattern");
  if (roleSel) {
    const roles = adminState.roles || [];
    roleSel.innerHTML = roles.map(r => {
      const name = adminPick(r, "roleName", "RoleName", "name", "Name");
      return `<option value="${projEsc(name)}">${projEsc(name)}</option>`;
    }).join("") || `<option value="User">User</option>`;
  }
  if (patSel) {
    const pats = adminState.patterns || [];
    patSel.innerHTML = `<option value="">Default</option>` + pats.map(p => {
      const id = adminPick(p, "workingPatternId", "WorkingPatternId");
      const name = adminPick(p, "patternName", "PatternName", "name", "Name") || `Pattern ${id}`;
      return `<option value="${id}">${projEsc(name)}</option>`;
    }).join("");
  }
}

function adminRenderUserList() {
  const host = document.getElementById("adminUserList");
  if (!host) return;
  const users = adminState.users || [];
  host.innerHTML = users.length ? `
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="text-align:left;color:var(--muted);">
        <th style="padding:5px 8px;">Name</th><th style="padding:5px 8px;">Status</th><th style="padding:5px 8px;">Actions</th>
      </tr></thead>
      <tbody>${users.map(u => {
        const uid = Number(adminPick(u, "userId", "UserId") || 0);
        const name = adminPick(u, "fullName", "FullName", "username", "Username");
        const active = adminBool(adminPick(u, "isActive", "IsActive", true));
        return `<tr style="border-top:1px solid var(--border);">
          <td style="padding:5px 8px;font-weight:700;">${projEsc(name)}</td>
          <td style="padding:5px 8px;">${active ? '<span style="color:var(--green);">Active</span>' : '<span style="color:var(--red);">Inactive</span>'}</td>
          <td style="padding:5px 8px;display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="secondary-btn" style="font-size:11px;padding:2px 8px;" data-edit-user="${uid}">Edit</button>
            <button type="button" class="secondary-btn" style="font-size:11px;padding:2px 8px;" data-reset-pw="${uid}">Reset password</button>
            ${active
              ? `<button type="button" class="danger-btn" style="font-size:11px;padding:2px 8px;" data-deactivate="${uid}">Deactivate</button>`
              : `<button type="button" class="primary-btn" style="font-size:11px;padding:2px 8px;" data-reactivate="${uid}">Reactivate</button>`}
          </td>
        </tr>`;
      }).join("")}</tbody>
    </table>` : `<div class="empty-state">No users.</div>`;

  host.querySelectorAll("[data-edit-user]").forEach(b => b.addEventListener("click", () => adminOpenEditUser(Number(b.dataset.editUser))));
  host.querySelectorAll("[data-reset-pw]").forEach(b => b.addEventListener("click", async () => {
    const pw = prompt("New password for this user:");
    if (!pw) return;
    try { await api.resetUserPassword(Number(b.dataset.resetPw), pw); showToast("Password reset.", "success"); }
    catch (e) { showToast(e.message, "error"); }
  }));
  host.querySelectorAll("[data-deactivate]").forEach(b => b.addEventListener("click", async () => {
    if (!confirm("Deactivate this user?")) return;
    try { await api.deactivateUser(Number(b.dataset.deactivate)); await adminModule.load(true); showToast("User deactivated.", "success"); }
    catch (e) { showToast(e.message, "error"); }
  }));
  host.querySelectorAll("[data-reactivate]").forEach(b => b.addEventListener("click", async () => {
    try { await api.reactivateUser(Number(b.dataset.reactivate)); await adminModule.load(true); showToast("User reactivated.", "success"); }
    catch (e) { showToast(e.message, "error"); }
  }));
}

async function adminOpenEditUser(userId) {
  let u;
  try { u = await apiRequest(`/api/admin/users/${userId}`); }
  catch (e) { showToast(e.message, "error"); return; }

  const roles = adminState.roles || [];
  const pats  = adminState.patterns || [];
  const uRoles = (u.roles || u.Roles || []).map(r => String(r).toLowerCase());
  // A user with no role saved gets "No role" selected, so the form can't show the
  // first role in the list as though they had it.
  const roleOpts = `<option value="" ${uRoles.length ? "" : "selected"}>— No role —</option>` + roles.map(r => {
    const name = adminPick(r, "roleName", "RoleName", "name", "Name");
    return `<option value="${projEsc(name)}" ${uRoles.includes(String(name).toLowerCase()) ? "selected" : ""}>${projEsc(name)}</option>`;
  }).join("");
  const patOpts = `<option value="">Default</option>` + pats.map(p => {
    const id = adminPick(p, "workingPatternId", "WorkingPatternId");
    const name = adminPick(p, "patternName", "PatternName", "name", "Name") || `Pattern ${id}`;
    return `<option value="${id}" ${String(id) === String(u.workingPatternId ?? u.WorkingPatternId ?? "") ? "selected" : ""}>${projEsc(name)}</option>`;
  }).join("");

  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(27, 43, 61,.5);display:grid;place-items:center;z-index:1000;padding:20px;";
  overlay.innerHTML = `
    <div style="background:#fff;border-radius:16px;max-width:520px;width:100%;padding:22px;box-shadow:0 20px 60px rgba(0,0,0,.3);max-height:90vh;overflow:auto;">
      <h3 style="margin:0 0 14px;">Edit user — ${projEsc(u.fullName || u.FullName)}</h3>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Full name<input id="euFullName" value="${projEsc(u.fullName||u.FullName||'')}" /></label>
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Username<input id="euUsername" value="${projEsc(u.username||u.Username||'')}" /></label>
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Email<input id="euEmail" value="${projEsc(u.email||u.Email||'')}" /></label>
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">New password (blank = keep)<input id="euPassword" type="text" autocomplete="off" /></label>
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Role<select id="euRole">${roleOpts}</select></label>
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Working pattern<select id="euPattern">${patOpts}</select></label>
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Salary number<input id="euSalaryNumber" value="${projEsc(u.salaryNumber||u.SalaryNumber||'')}" /></label>
        <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Hourly rate (£)<input id="euHourlyRate" type="number" min="0" step="0.01" value="${u.hourlyRate ?? u.HourlyRate ?? ''}" /></label>
      </div>
      <div style="display:flex;gap:8px;margin-top:16px;justify-content:flex-end;">
        <button type="button" class="secondary-btn" id="euCancel">Cancel</button>
        <button type="button" class="primary-btn" id="euSave">Save changes</button>
      </div>
      <div id="euMsg" style="font-size:12px;margin-top:8px;"></div>
    </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
  document.getElementById("euCancel").addEventListener("click", close);
  document.getElementById("euSave").addEventListener("click", async () => {
    const msg = document.getElementById("euMsg");
    const role = document.getElementById("euRole").value;
    const patternV = document.getElementById("euPattern").value;
    const rateV = document.getElementById("euHourlyRate").value;
    try {
      await api.updateUser({
        userId: userId,
        fullName: document.getElementById("euFullName").value.trim(),
        username: document.getElementById("euUsername").value.trim(),
        email: document.getElementById("euEmail").value.trim() || null,
        password: document.getElementById("euPassword").value || null,
        roles: role ? [role] : [],
        workingPatternId: patternV ? Number(patternV) : null,
        salaryNumber: document.getElementById("euSalaryNumber").value.trim() || null,
        hourlyRate: rateV ? Number(rateV) : null,
        isActive: true
      });
      close();
      showToast("User updated.", "success");
      await adminModule.load(true);
    } catch (e) { msg.style.color = "#d63a47"; msg.textContent = e.message; }
  });
}

async function adminCreateUser() {
  const msg = document.getElementById("nuMsg");
  const fullName = document.getElementById("nuFullName").value.trim();
  const username = document.getElementById("nuUsername").value.trim();
  const password = document.getElementById("nuPassword").value;
  const email    = document.getElementById("nuEmail").value.trim();
  const role     = document.getElementById("nuRole").value;
  const patternV = document.getElementById("nuPattern").value;
  const salaryNumber = document.getElementById("nuSalaryNumber").value.trim();
  const hourlyRateV  = document.getElementById("nuHourlyRate").value;
  if (!fullName || !username || !password) {
    msg.style.color = "#d63a47"; msg.textContent = "Full name, username and password are required."; return;
  }
  try {
    await api.createUser({
      fullName, username, password,
      email: email || null,
      roles: role ? [role] : [],
      workingPatternId: patternV ? Number(patternV) : null,
      salaryNumber: salaryNumber || null,
      hourlyRate: hourlyRateV ? Number(hourlyRateV) : null
    });
    msg.style.color = "#15916f"; msg.textContent = "User created.";
    ["nuFullName","nuUsername","nuPassword","nuEmail","nuSalaryNumber","nuHourlyRate"].forEach(id => document.getElementById(id).value = "");
    await adminModule.load(true);
  } catch (e) { msg.style.color = "#d63a47"; msg.textContent = e.message; }
}

function adminRenderUsers() {  const host = document.getElementById("holidayGroupUserRows");
  if (!host) return;

  host.innerHTML = adminState.users.map(user => {
    const userId = Number(adminPick(user, "userId", "UserId") || 0);
    const name = adminPick(user, "fullName", "FullName", "username", "Username");
    const groupId = Number(adminPick(user, "holidayGroupId", "HolidayGroupId", "departmentHolidayCapId", "DepartmentHolidayCapId") || 0);
    const active = adminBool(adminPick(user, "isActive", "IsActive", true));

    return `
      <div class="admin-user-row" data-user-row data-user-id="${userId}">
        <strong>${projEsc(name)}</strong>
        <select data-field="holidayGroupId">${adminGroupOptions(groupId)}</select>
        <span>${active ? "Active" : "Inactive"}</span>
      </div>
    `;
  }).join("") || `<div class="empty-state">No users returned.</div>`;
}

function adminCollectAssignments() {
  return [...document.querySelectorAll("[data-user-row]")].map(row => ({
    userId: Number(row.dataset.userId),
    holidayGroupId: Number(row.querySelector("[data-field='holidayGroupId']").value || 0)
  })).filter(row => row.userId && row.holidayGroupId);
}

function adminCollectGroups() {
  const assignments = adminCollectAssignments();

  return [...document.querySelectorAll("[data-group-row]")].map(row => {
    const id = Number(row.dataset.groupId || 0);
    return {
      departmentHolidayCapId: id,
      holidayGroupId: id,
      holidayGroupName: row.querySelector("[data-field='groupName']").value.trim(),
      groupName: row.querySelector("[data-field='groupName']").value.trim(),
      maxPeopleOff: Number(row.querySelector("[data-field='maxPeopleOff']").value || 0),
      isActive: row.querySelector("[data-field='isActive']").value === "true",
      userIds: assignments.filter(a => Number(a.holidayGroupId) === id).map(a => Number(a.userId))
    };
  }).filter(group => group.groupName || group.holidayGroupName);
}

async function adminSaveGroups() {
  const groups = adminCollectGroups();
  if (!groups.length) {
    showToast("Add at least one holiday group.", "error");
    return;
  }

  await api.saveHolidayGroups(groups);
  showToast("Holiday groups saved.", "success");
  await adminModule.load(true);
}

async function adminSaveAssignments() {
  const assignments = adminCollectAssignments();
  if (!assignments.length) {
    showToast("No user-group assignments to save. Assign users to groups first.", "error");
    return;
  }
  await api.saveUserHolidayGroups(assignments);
  showToast("User holiday group assignments saved.", "success");
  await adminModule.load(true);
}

function adminAddGroupRow() {
  adminState.groups.push({
    departmentHolidayCapId: 0,
    holidayGroupId: 0,
    holidayGroupName: "New Group",
    groupName: "New Group",
    maxPeopleOff: 1,
    isActive: true,
    members: [],
    userIds: []
  });

  adminRenderGroups();
  adminRenderUsers();
}

// ── Project team allocation rows (shared by add-form and edit modal) ────────
// userList is passed explicitly so this works both in the admin section
// (adminState users) and the dashboard modal (projectDashboardState.allUsers).
function projTeamUserOptions(userList, selectedId) {
  const users = userList || [];
  return `<option value="">— select person —</option>` + users.map(u => {
    const id = u.userId ?? u.UserId;
    const nm = u.fullName || u.FullName || u.username || u.Username || `User ${id}`;
    return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${projEsc(nm)}</option>`;
  }).join("");
}
function projTeamRowHtml(userList, userId, hours) {
  return `<div class="proj-team-row" style="display:flex;gap:6px;margin-bottom:5px;align-items:center;">
    <select data-team-user style="flex:1;min-height:34px;border:1px solid var(--line);border-radius:8px;padding:4px 8px;">${projTeamUserOptions(userList, userId)}</select>
    <input data-team-hours type="number" min="0" step="0.25" value="${hours != null ? hours : ""}" placeholder="hours" style="width:90px;min-height:34px;border:1px solid var(--line);border-radius:8px;padding:4px 8px;" />
    <button type="button" data-team-remove class="danger-btn" style="font-size:11px;padding:3px 8px;">×</button>
  </div>`;
}
function projTeamRecalcBudget(container) {
  let sum = 0;
  container.querySelectorAll(".proj-team-row").forEach(r => {
    const h = parseFloat(r.querySelector("[data-team-hours]").value);
    if (!isNaN(h)) sum += h;
  });
  const bud = document.getElementById("peBudgH");
  if (bud && container.dataset.budgetTarget !== "none") bud.value = sum > 0 ? sum : "";
}
function projTeamBind(container, userList) {
  container._users = userList || [];
  const addBtn = document.getElementById(container.dataset.addBtn);
  const add = (uid, hrs) => {
    container.insertAdjacentHTML("beforeend", projTeamRowHtml(container._users, uid, hrs));
    const row = container.lastElementChild;
    row.querySelector("[data-team-remove]").addEventListener("click", () => { row.remove(); projTeamRecalcBudget(container); });
    row.querySelector("[data-team-hours]").addEventListener("input", () => projTeamRecalcBudget(container));
    row.querySelector("[data-team-user]").addEventListener("change", () => projTeamRecalcBudget(container));
  };
  container._addRow = add;
  if (addBtn && !addBtn._bound) { addBtn.addEventListener("click", () => add("", "")); addBtn._bound = true; }
}
function projTeamCollect(container) {
  const out = [];
  container.querySelectorAll(".proj-team-row").forEach(r => {
    const uid = parseInt(r.querySelector("[data-team-user]").value, 10);
    const hrs = parseFloat(r.querySelector("[data-team-hours]").value);
    if (uid > 0 && !isNaN(hrs)) out.push({ userId: uid, allocatedHours: hrs });
  });
  return out;
}

function adminProjectUserOptions(selectedId) {
  const users = adminAsArray(adminState.projectData?.users || adminState.users, "users");
  return `<option value="">Not assigned</option>` + users.map(user => {
    const id = adminPick(user, "userId", "UserId");
    const name = adminPick(user, "fullName", "FullName", "username", "Username");
    return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${projEsc(name)}</option>`;
  }).join("");
}

function adminProjectOptions(selectedId) {
  const projects = adminAsArray(adminState.projectData?.projects, "projects");
  return `<option value="">Select project</option>` + projects.map(project => {
    const id = adminPick(project, "projectId", "ProjectId");
    const code = adminPick(project, "projectCode", "ProjectCode") || "";
    const name = adminPick(project, "projectName", "ProjectName");
    return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${projEsc(name)}</option>`;
  }).join("");
}

function adminRenderAllocations() {
  const allocationHost = document.getElementById("adminAllocationRows");
  if (!allocationHost) return;

  const allocations = adminAsArray(adminState.projectData?.allocations, "allocations");
  const yearStart = adminDateOnly(adminState.projectData?.holidayYear?.start || adminState.projectData?.holidayYear?.Start);
  const yearEnd = adminDateOnly(adminState.projectData?.holidayYear?.end || adminState.projectData?.holidayYear?.End);

  allocationHost.innerHTML = allocations.map(allocation => `
    <div class="admin-allocation-row" data-allocation-row data-allocation-id="${adminPick(allocation, "projectResourceAllocationId", "ProjectResourceAllocationId") || 0}">
      <select data-field="projectId">${adminProjectOptions(adminPick(allocation, "projectId", "ProjectId"))}</select>
      <select data-field="userId">${adminProjectUserOptions(adminPick(allocation, "userId", "UserId"))}</select>
      <input data-field="allocatedHours" type="number" min="0" step="0.25" value="${projectNumber(adminPick(allocation, "allocatedHours", "AllocatedHours"))}" />
      <input data-field="notes" value="${projEsc(adminPick(allocation, "notes", "Notes") || "")}" placeholder="Notes" />
      <button type="button" class="danger-btn" data-remove-allocation>Remove</button>
    </div>
  `).join("") || `<div class="empty-state">No resource allocations yet. Add one below.</div>`;

  const year = document.getElementById("projectAllocationYearStart");
  if (year) year.textContent = yearStart ? `Allocation year: ${yearStart} to ${yearEnd}` : "";
}

function adminAddAllocationRow() {
  const host = document.getElementById("adminAllocationRows");
  const empty = host.querySelector(".empty-state");
  if (empty) empty.remove();

  host.insertAdjacentHTML("beforeend", `
    <div class="admin-allocation-row" data-allocation-row data-allocation-id="0">
      <select data-field="projectId">${adminProjectOptions("")}</select>
      <select data-field="userId">${adminProjectUserOptions("")}</select>
      <input data-field="allocatedHours" type="number" min="0" step="0.25" value="0" />
      <input data-field="notes" value="" placeholder="Notes" />
      <button type="button" class="danger-btn" data-remove-allocation>Remove</button>
    </div>
  `);
}

async function adminSaveAllocations() {
  const yearStart = adminDateOnly(adminState.projectData?.holidayYear?.start || adminState.projectData?.holidayYear?.Start);
  const allocations = [...document.querySelectorAll("[data-allocation-row]")].map(row => ({
    projectResourceAllocationId: Number(row.dataset.allocationId || 0),
    projectId: Number(row.querySelector("[data-field='projectId']").value || 0),
    userId: Number(row.querySelector("[data-field='userId']").value || 0),
    allocatedHours: Number(row.querySelector("[data-field='allocatedHours']").value || 0),
    notes: row.querySelector("[data-field='notes']").value || ""
  })).filter(a => a.projectId && a.userId && a.allocatedHours > 0);

  await api.saveProjectAllocations({
    allocationYearStart: yearStart,
    allocations
  });

  showToast("Resource allocations saved.", "success");
  await adminLoadData();
  adminRenderAllocations();
}

function adminBindEvents() {
  document.getElementById("nuCreateBtn")?.addEventListener("click", () => adminCreateUser());
  document.getElementById("addHolidayGroupBtn")?.addEventListener("click", adminAddGroupRow);
  document.getElementById("saveHolidayGroupsBtn")?.addEventListener("click", () => adminSaveGroups().catch(e => showToast(e.message, "error")), { once: true });
  document.getElementById("saveHolidayAssignmentsBtn")?.addEventListener("click", () => adminSaveAssignments().catch(e => showToast(e.message, "error")), { once: true });
  document.getElementById("refreshAdminBtn")?.addEventListener("click", () => adminModule.load(true));

  document.getElementById("holidayGroupsEditor")?.addEventListener("click", event => {
    const btn = event.target.closest("[data-action='remove-group']");
    if (!btn) return;
    const row = btn.closest("[data-group-row]");
    row.querySelector("[data-field='isActive']").value = "false";
    row.style.opacity = "0.55";
  });

  document.getElementById("adminAddAllocationBtn")?.addEventListener("click", adminAddAllocationRow);
  document.getElementById("adminSaveAllocationsBtn")?.addEventListener("click", () => adminSaveAllocations().catch(e => showToast(e.message, "error")));

  document.getElementById("adminAllocationRows")?.addEventListener("click", event => {
    const btn = event.target.closest("[data-remove-allocation]");
    if (btn) btn.closest("[data-allocation-row]").remove();
  });
}

const adminModule = {
  async load(force = false) {
    const host = document.getElementById("adminContent");
    host.classList.remove("placeholder-panel");

    host.innerHTML = `
      <div class="admin-section-stack">
        <section class="admin-toolbar-card">
          <h3>Admin</h3>
          <p class="admin-muted">Manage holiday groups, project master data, resource allocations and API diagnostics.</p>
          <button type="button" id="refreshAdminBtn" class="secondary-btn">Refresh admin data</button>
        </section>

        <!-- MANAGER MESSAGE -->
        <details class="admin-card" open>
          <summary style="cursor:pointer;font-weight:700;font-size:15px;list-style:none;display:flex;justify-content:space-between;align-items:center;">Manager's Message <span style="color:var(--muted);font-size:12px;">▾</span></summary>
          <p class="admin-muted" style="margin:8px 0 10px;">Shown at the top of every page for all users. Saved to the database — persists across restarts.</p>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <input id="managerMessageInput" style="flex:1;min-width:220px;" placeholder="Enter manager's message…" />
            <button type="button" id="saveManagerMessageBtn" class="primary-btn">Save message</button>
          </div>
        </details>

        <!-- FEATURE ACCESS (admins only; see feature-admin.js) -->
        <details class="admin-card" id="featureAdminCard" open>
          <summary style="cursor:pointer;font-weight:700;font-size:15px;list-style:none;display:flex;justify-content:space-between;align-items:center;">Feature access <span style="color:var(--muted);font-size:12px;">▾</span></summary>
          <p class="admin-muted" style="margin:8px 0 10px;">Switch features on per person. Anyone marked “default” follows the column’s default. Changes apply on their next page load.</p>
          <div id="featureAdminBody"><p class="admin-muted">Loading…</p></div>
        </details>

        <!-- USER MANAGEMENT -->
        <details class="admin-card" open>
          <summary style="cursor:pointer;font-weight:700;font-size:15px;list-style:none;display:flex;justify-content:space-between;align-items:center;">User Management <span style="color:var(--muted);font-size:12px;">▾</span></summary>
          <p class="admin-muted" style="margin:8px 0 10px;">Create platform and shift-engineer accounts, assign roles, reset passwords and activate/deactivate users.</p>

          <div style="border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:14px;">
            <strong style="font-size:13px;color:var(--blue-dark);">Add new user</strong>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px;">
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Full name
                <input id="nuFullName" placeholder="e.g. John Smith" />
              </label>
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Username
                <input id="nuUsername" placeholder="e.g. jsmith" autocomplete="off" />
              </label>
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Password
                <input id="nuPassword" type="text" placeholder="Set an initial password" autocomplete="off" />
              </label>
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Email (optional)
                <input id="nuEmail" type="email" placeholder="name@ngfeurope.com" />
              </label>
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Role
                <select id="nuRole"></select>
              </label>
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Working pattern
                <select id="nuPattern"></select>
              </label>
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Salary number
                <input id="nuSalaryNumber" placeholder="Payroll / salary no." autocomplete="off" />
              </label>
              <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Hourly rate (£)
                <input id="nuHourlyRate" type="number" min="0" step="0.01" placeholder="e.g. 18.50" />
              </label>
            </div>
            <div style="margin-top:12px;">
              <button type="button" id="nuCreateBtn" class="primary-btn">Create user</button>
              <span id="nuMsg" style="font-size:12px;margin-left:10px;"></span>
            </div>
          </div>

          <strong style="font-size:13px;color:var(--blue-dark);">Existing users</strong>
          <div id="adminUserList" style="margin-top:8px;"></div>
        </details>


        <details class="admin-card">
          <summary style="cursor:pointer;font-weight:700;font-size:15px;list-style:none;display:flex;justify-content:space-between;align-items:center;">Standing Allocations (non-project loading) <span style="color:var(--muted);font-size:12px;">▾</span></summary>
          <p class="admin-muted" style="margin:8px 0 10px;">Allocate a percentage of each person's time to non-project work (e.g. Personal Development, Health &amp; Safety). This is deducted from their available hours before project loading is calculated.</p>
          <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px;">
            <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Person
              <select id="saUser" style="min-width:160px;"></select>
            </label>
            <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">Label
              <input id="saLabel" placeholder="e.g. Personal Development" style="min-width:180px;" />
            </label>
            <label style="display:grid;gap:4px;font-size:12px;font-weight:600;color:var(--muted);">%
              <input id="saPercent" type="number" min="1" max="100" step="1" style="width:80px;" />
            </label>
            <button type="button" id="saAddBtn" class="primary-btn">Add</button>
          </div>
          <div id="saList"></div>
        </details>
          <article class="admin-card">
            <h3>Holiday Groups</h3>
            <p class="admin-muted">Set how many people are allowed off at the same time in each group.</p>
            <div id="holidayGroupsEditor"></div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
              <button type="button" id="addHolidayGroupBtn" class="secondary-btn">Add group</button>
              <button type="button" id="saveHolidayGroupsBtn" class="primary-btn">Save groups</button>
            </div>
          </article>

          <article class="admin-card">
            <h3>User Holiday Groups</h3>
            <p class="admin-muted">Assign each active user to a holiday-control group.</p>
            <div id="holidayGroupUserRows"></div>
            <div style="display:flex; justify-content:flex-end; margin-top:12px;">
              <button type="button" id="saveHolidayAssignmentsBtn" class="primary-btn">Save assignments</button>
            </div>
          </article>
        </section>

        <section class="admin-card">
          <h3>Project Resource Allocations</h3>
          <p id="projectAllocationYearStart" class="admin-muted"></p>
          <div id="adminAllocationRows" class="admin-allocation-list"></div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
            <button type="button" id="adminAddAllocationBtn" class="secondary-btn">Add allocation</button>
            <button type="button" id="adminSaveAllocationsBtn" class="primary-btn">Save allocations</button>
          </div>
        </section>

        <section class="admin-card">
          <h3>API Output</h3>
          <pre id="adminApiOutput" class="admin-api-output"></pre>
        </section>
      </div>
    `;

    try {
      await adminLoadData();
      adminRenderGroups();
      adminRenderUsers();
      adminPopulateUserForm();
      adminRenderUserList();
      adminRenderAllocations();
      adminRenderApiOutput();
      adminBindEvents();

      // Manager message — load from database
      try {
        const msgData  = await apiRequest("/api/admin/manager-message").catch(() => null);
        const msgInput = document.getElementById("managerMessageInput");
        if (msgInput && msgData?.message) msgInput.value = msgData.message;
      } catch {}

      document.getElementById("saveManagerMessageBtn")?.addEventListener("click", async () => {
        const msg = document.getElementById("managerMessageInput")?.value?.trim() || "";
        try {
          await apiRequest("/api/admin/manager-message/save", {
            method: "POST",
            body: JSON.stringify({ message: msg })
          });
          // Update topbar immediately
          const el = document.getElementById("managerMessage");
          if (el) el.innerHTML = msg ? `Manager's message: <strong>${projEsc(msg)}</strong>` : "";
          showToast("Message saved.", "success");
        } catch(e) { showToast(e.message, "error"); }
      });

      // ── Standing allocations ──────────────────────────────────────────────
      await saInit();

      // ── Feature access grid ───────────────────────────────────────────────
      await featureAdmin.load();

    } catch (error) {
      host.innerHTML = `
        <div class="admin-card">
          <h3>Admin failed to load</h3>
          <p>${projEsc(error.message)}</p>
          <p class="admin-muted">Check that /api/admin/overview and /api/projects/management-data both exist in the backend.</p>
        </div>
      `;
    }
  }
};

// ============================================================
// STANDING ALLOCATIONS UI
// ============================================================

let saAllocations = [];

async function saInit() {
  // Populate user dropdown
  const userSel = document.getElementById("saUser");
  if (userSel) {
    let users = projectDashboardState.allUsers;
    if (!users || !users.length) {
      users = await api.users().catch(() => []);
    }
    userSel.innerHTML = (users || [])
      .filter(u => adminBool(adminPick(u, "isActive", "IsActive")) !== false)
      .map(u => {
        const id   = adminPick(u, "userId", "UserId");
        const name = adminPick(u, "fullName", "FullName") || adminPick(u, "username", "Username") || `User ${id}`;
        return `<option value="${id}">${projEsc(name)}</option>`;
      }).join("");
  }

  // Wire add button
  document.getElementById("saAddBtn")?.addEventListener("click", saAddAllocation);

  // Load and render existing
  await saReload();
}

async function saReload() {
  try {
    saAllocations = await apiRequest("/api/standing-allocations").catch(() => []);
    if (!Array.isArray(saAllocations)) saAllocations = [];
  } catch { saAllocations = []; }
  saRenderList();
}

function saRenderList() {
  const host = document.getElementById("saList");
  if (!host) return;

  if (!saAllocations.length) {
    host.innerHTML = `<p class="admin-muted" style="font-size:12px;">No standing allocations set. Everyone's full remaining capacity is available for projects.</p>`;
    return;
  }

  // Group by user
  const byUser = new Map();
  saAllocations.forEach(a => {
    const name = a.userName || a.UserName || `User ${a.userId || a.UserId}`;
    if (!byUser.has(name)) byUser.set(name, []);
    byUser.get(name).push(a);
  });

  host.innerHTML = [...byUser.entries()].map(([name, allocs]) => {
    const total = allocs.reduce((s, a) => s + Number(a.percentage || a.Percentage || 0), 0);
    const rows = allocs.map(a => {
      const id    = a.standingAllocationId || a.StandingAllocationId;
      const label = a.label || a.Label;
      const pct   = Number(a.percentage || a.Percentage || 0);
      return `<div style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--surface-soft);">
        <span style="flex:1;font-size:13px;color:var(--text);">${projEsc(label)}</span>
        <span style="font-weight:700;color:var(--blue);font-size:13px;">${pct}%</span>
        <button type="button" class="table-action-btn danger" style="font-size:10px;padding:2px 8px;" data-sa-del="${id}">Remove</button>
      </div>`;
    }).join("");
    const over = total > 100;
    return `<div style="background:var(--surface-soft);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin-bottom:8px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
        <strong style="font-size:13px;color:var(--text);">${projEsc(name)}</strong>
        <span style="font-size:12px;font-weight:700;color:${over?"#d63a47":"#5b6e84"};">${over?"⚠ ":""}${total}% allocated</span>
      </div>
      ${rows}
    </div>`;
  }).join("");

  // Wire delete buttons
  host.querySelectorAll("[data-sa-del]").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Remove this standing allocation?")) return;
      try {
        await apiRequest("/api/standing-allocations/delete", {
          method: "POST",
          body: JSON.stringify({ standingAllocationId: Number(btn.dataset.saDel) })
        });
        showToast("Allocation removed.", "success");
        await saReload();
        // Refresh project loading so the change reflects immediately
        projectDashboardState.standingAllocations = saAllocations;
      } catch(e) { showToast(e.message, "error"); }
    });
  });
}

async function saAddAllocation() {
  const userId  = Number(document.getElementById("saUser")?.value || 0);
  const label   = document.getElementById("saLabel")?.value?.trim() || "";
  const percent = Number(document.getElementById("saPercent")?.value || 0);

  if (!userId)            { showToast("Select a person.", "error"); return; }
  if (!label)             { showToast("Enter a label.", "error"); return; }
  if (percent <= 0 || percent > 100) { showToast("Percentage must be 1–100.", "error"); return; }

  try {
    await apiRequest("/api/standing-allocations/save", {
      method: "POST",
      body: JSON.stringify({ userId, label, percentage: percent })
    });
    showToast("Standing allocation added.", "success");
    document.getElementById("saLabel").value   = "";
    document.getElementById("saPercent").value = "";
    await saReload();
    projectDashboardState.standingAllocations = saAllocations;
  } catch(e) { showToast(e.message, "error"); }
}

// ============================================================
// PROJECT DETAIL PANEL
// ============================================================

// A project's internal order numbers: "600659, 600660" → ["600659", "600660"] (same split as ProjectOrders.cs)
function projOrderList(field) {
  return [...new Set(String(field || "").split(/[,;\s]+/).map(s => s.trim()).filter(s => /\d/.test(s)))];
}

// Same rule as the Projects page's Edit buttons: managers/admins, or the project's own manager
function projCanEditRaw(project) {
  const canViewAll = (window.isAdmin && window.isAdmin()) || (window.isManager && window.isManager());
  return canViewAll || Number(adminPick(project, "projectManagerUserId", "ProjectManagerUserId") || 0) === projCurrentUserId();
}

// Open a project's card from anywhere (e.g. the Team Overview), optionally on a tab. Loads the
// projects and users the card needs if the Projects page hasn't been opened yet.
async function projOpenById(projectId, tab) {
  const st = projectDashboardState;
  if (!st.allRawProjects.length) {
    const [data, users] = await Promise.all([api.projectFinancialDashboard(), api.users().catch(() => [])]);
    st.allRawProjects = projectAsArray(data.projects || data.data?.projects || data, "projects");
    st.allUsers = Array.isArray(users) ? users : [];
  }
  const raw = st.allRawProjects.find(p => Number(adminPick(p, "projectId", "ProjectId")) === Number(projectId));
  if (!raw) { showToast("That project isn't on your projects list.", "error"); return; }
  await projShowDetailPanel(raw);
  if (tab) document.querySelector(`#projDetailPanel .proj-detail-tab[data-tab="${tab}"]`)?.click();
}
window.projOpenById = projOpenById;

async function projShowDetailPanel(project) {
  const id      = adminPick(project, "projectId",          "ProjectId")          || 0;
  const name    = adminPick(project, "projectName",         "ProjectName")         || "Project";
  const code    = adminPick(project, "projectCode",         "ProjectCode")         || "";
  const order   = adminPick(project, "internalOrderNumber", "InternalOrderNumber") || "";
  const manager = adminPick(project, "projectManagerName",  "ProjectManagerName")  || "";
  const managerUserId = Number(adminPick(project, "projectManagerUserId", "ProjectManagerUserId") || 0);
  const budgH   = Number(adminPick(project, "budgetHours",  "BudgetHours")  || 0);
  const budgC   = Number(adminPick(project, "budgetCost",   "BudgetCost")   || 0);
  const actH    = Number(adminPick(project, "actualHours",  "ActualHours")  || 0);
  const leftH   = Number(adminPick(project, "taskHoursLeft", "TaskHoursLeft") || 0);
  const foreH   = Number(adminPick(project, "forecastHours", "ForecastHours") || actH);
  const actC    = Number(adminPick(project, "actualCost",   "ActualCost")   || 0);
  const start   = (adminPick(project, "startDate",     "StartDate")     || "").split("T")[0];
  const end     = (adminPick(project, "targetEndDate", "TargetEndDate") || "").split("T")[0];
  const status  = adminPick(project, "status", "Status") || "";

  const fmtMoney = v => "£" + Number(v||0).toLocaleString("en-GB", {minimumFractionDigits:2, maximumFractionDigits:2});
  const fmtDate  = s => s ? s.split("-").reverse().join("/") : "—";
  const pct      = (a, b) => b > 0 ? Math.min(Math.round((a/b)*100), 100) : 0;
  const bar      = (p, col) => `<div style="height:8px;background:var(--line);border-radius:999px;overflow:hidden;margin-top:4px;">
    <div style="height:100%;width:${p}%;background:${col};border-radius:999px;"></div></div>`;

  // Remove existing panel
  document.getElementById("projDetailPanel")?.remove();

  const panel = document.createElement("div");
  panel.id = "projDetailPanel";
  panel.style.cssText = "position:fixed;inset:0;z-index:9000;display:flex;justify-content:flex-end;";
  panel.innerHTML = `
    <div id="projDetailBackdrop" style="position:absolute;inset:0;background:rgba(27, 43, 61,0.35);backdrop-filter:blur(2px);"></div>
    <div id="projDetailDrawer" style="position:relative;background:#fff;width:min(600px,95vw);height:100%;box-shadow:-8px 0 48px rgba(27, 43, 61,0.2);display:flex;flex-direction:column;transform:translateX(100%);transition:transform 0.3s cubic-bezier(.22,1,.36,1);">
      <!-- Header -->
      <div style="display:flex;align-items:center;justify-content:space-between;padding:20px 24px 16px;border-bottom:1px solid var(--line);flex-shrink:0;">
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;margin-bottom:2px;">${projEsc(code)} · ${projEsc(status)}</div>
          <h3 style="margin:0;font-size:17px;font-weight:700;">${projEsc(name)}</h3>
          ${manager ? `<div style="font-size:12px;color:var(--muted);margin-top:2px;">Manager: <b>${projEsc(manager)}</b></div>` : ""}
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-shrink:0;">
          ${projCanEditRaw(project) ? `<button id="projDetailEdit" type="button" class="secondary-btn" style="font-size:12px;padding:5px 12px;">Edit project</button>` : ""}
          <button id="projDetailClose" style="width:32px;height:32px;border:1px solid var(--line);border-radius:999px;background:var(--surface-soft);cursor:pointer;font-size:14px;color:var(--muted);flex-shrink:0;">✕</button>
        </div>
      </div>

      <!-- Scrollable body -->
      <div style="flex:1;overflow-y:auto;padding:20px 24px;">

        <!-- KPI row -->
        <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin-bottom:20px;">
          <div style="background:var(--surface-soft);border:1px solid var(--line);border-radius:14px;padding:12px 16px;">
            <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:6px;">${project.ownHoursOnly ? "My hours" : "Hours"}</div>
            <div style="font-size:20px;font-weight:700;">${actH.toFixed(1)}h <span style="font-size:13px;color:var(--muted);">/ ${budgH.toFixed(1)}h</span></div>
            ${bar(pct(actH,budgH), pct(actH,budgH)>=100?"#d63a47":pct(actH,budgH)>=75?"#f0a51f":"#0a7b8e")}
            <div style="font-size:11px;color:var(--muted);margin-top:4px;">${pct(actH,budgH)}% of budget used</div>
            ${leftH > 0 ? `<div style="font-size:11px;margin-top:2px;color:${budgH > 0 && foreH > budgH ? "#d63a47;font-weight:600" : "#5b6e84"};" title="Hours logged plus the hours left on the project's open tasks">Forecast ${foreH.toFixed(1)}h (${leftH.toFixed(1)}h left on tasks)${budgH > 0 && foreH > budgH ? ` · ${(foreH - budgH).toFixed(1)}h over budget` : ""}</div>` : ""}
          </div>
          <div data-costs style="background:var(--surface-soft);border:1px solid var(--line);border-radius:14px;padding:12px 16px;">
            <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:6px;">Cost</div>
            <div style="font-size:20px;font-weight:700;">${fmtMoney(actC)} <span style="font-size:13px;color:var(--muted);">/ ${fmtMoney(budgC)}</span></div>
            ${bar(pct(actC,budgC), pct(actC,budgC)>=100?"#d63a47":pct(actC,budgC)>=75?"#f0a51f":"#15916f")}
            <div style="font-size:11px;color:var(--muted);margin-top:4px;">${pct(actC,budgC)}% of budget used</div>
          </div>
          <div style="background:var(--surface-soft);border:1px solid var(--line);border-radius:14px;padding:12px 16px;">
            <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">Dates</div>
            <div style="font-size:13px;"><span style="color:var(--muted);">Start:</span> <b id="projDetailStart">${fmtDate(start)}</b></div>
            <div style="font-size:13px;margin-top:2px;"><span style="color:var(--muted);">Target:</span> <b id="projDetailEnd">${fmtDate(end)}</b></div>
          </div>
          <div style="background:var(--surface-soft);border:1px solid var(--line);border-radius:14px;padding:12px 16px;">
            <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:4px;">Internal Order${projOrderList(order).length > 1 ? "s" : ""}</div>
            <div style="font-size:16px;font-weight:700;overflow-wrap:anywhere;">${projEsc(projOrderList(order).join(", ") || "—")}</div>
          </div>
        </div>

        <!-- Tabs -->
        <div style="display:flex;flex-wrap:wrap;gap:0 2px;margin-bottom:16px;border-bottom:2px solid var(--line);">
          <button class="proj-detail-tab active" data-costs data-tab="costs" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--blue);border-bottom:2px solid var(--blue);margin-bottom:-2px;">Cost Entries</button>
          <button class="proj-detail-tab" data-tab="time" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">Time Entries</button>
          <button class="proj-detail-tab" data-tab="updates" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">Monthly Updates</button>
          <button class="proj-detail-tab" data-tab="phases" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">Phases</button>
          <button class="proj-detail-tab" ${projCanEditRaw(project) ? "" : "hidden"} data-tab="estimate" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">Estimate to complete</button>
          ${window.hasFeature?.("Meetings") ? `<button class="proj-detail-tab" data-tab="meetings" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">Meetings</button>` : ""}
          ${window.hasFeature?.("Meetings") ? `<button class="proj-detail-tab" data-tab="actions" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">Actions</button>` : ""}
          <button class="proj-detail-tab" data-tab="notes" style="padding:8px 10px;white-space:nowrap;border:none;background:none;cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);">Notes</button>
        </div>

        <!-- Tab content -->
        <div id="projDetailContent" style="min-height:200px;">
          <div style="padding:24px;text-align:center;color:var(--muted);">Loading…</div>
        </div>

      </div>
    </div>
  `;

  document.body.appendChild(panel);
  if (window.hasFeature?.("Meetings")) meetingsActionsTabCount(id);   // "Actions (3 open · 1 overdue)"

  // Animate in
  requestAnimationFrame(() => {
    document.getElementById("projDetailDrawer").style.transform = "translateX(0)";
  });

  const close = () => {
    const drawer = document.getElementById("projDetailDrawer");
    if (drawer) drawer.style.transform = "translateX(100%)";
    setTimeout(() => panel.remove(), 300);
    // Phase changes can move the project's dates: refresh the Projects page behind
    if (panel.dataset.changed) { projectDashboardState.allRawProjects = []; projectsModule.load(); }
    // Pages behind (the Team Overview) can redraw with the new details
    document.dispatchEvent(new CustomEvent("pd:project-card-closed", { detail: { projectId: id, changed: !!panel.dataset.changed } }));
  };

  document.getElementById("projDetailEdit")?.addEventListener("click", () => {
    panel.dataset.changed = "1";   // the edit form may change dates or the team
    projShowEditModal(project, projectDashboardState.allUsers);
  });
  document.getElementById("projDetailClose").addEventListener("click", close);
  document.getElementById("projDetailBackdrop").addEventListener("click", close);
  document.addEventListener("keydown", function esc(e) {
    if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc); }
  });

  // Tab switching
  panel.querySelectorAll(".proj-detail-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      panel.querySelectorAll(".proj-detail-tab").forEach(t => {
        t.style.color = "#5b6e84";
        t.style.fontWeight = "700";
        t.style.borderBottom = "2px solid transparent";
        t.classList.remove("active");
      });
      tab.style.color       = "#0a7b8e";
      tab.style.fontWeight  = "900";
      tab.style.borderBottom= "2px solid var(--blue)";
      tab.classList.add("active");
      projLoadDetailTab(tab.dataset.tab, id, order, fmtMoney, fmtDate, managerUserId);
    });
  });

  // Load costs tab by default, or time entries for those who can't see costs
  if (isManager()) await projLoadDetailTab("costs", id, order, fmtMoney, fmtDate, managerUserId);
  else panel.querySelector('.proj-detail-tab[data-tab="time"]').click();
}

// Month to re-select after a monthly update is saved and the Updates tab reloads
// (otherwise the picker snaps back to the current month). Used once, then cleared.
let projUpdateKeepMonth = null;

async function projLoadDetailTab(tab, projectId, orderNumber, fmtMoney, fmtDate, managerUserId) {
  const content = document.getElementById("projDetailContent");
  if (!content) return;
  content.innerHTML = '<div style="padding:24px;text-align:center;color:var(--muted);">Loading…</div>';

  try {
    if (tab === "costs") {
      // Fetch cost reports for this project
      // Fetch ALL costs with no date filter so historical entries appear
      const result = await apiRequest(`/api/costs/reports?from=2000-01-01&to=2099-12-31`);
      const all    = Array.isArray(result) ? result : result.reports || result.data || result.items || [];

      // Filter costs for this project — avoid double counting:
      // A cost is linked to the project either by ProjectId OR by InternalAccountNumber.
      // If a cost has ProjectId = this project, count it once via ProjectId only.
      // If a cost has InternalAccountNumber = order number but a DIFFERENT ProjectId (or no ProjectId), count it once.
      const projIdNum = Number(projectId);
      const orders = projOrderList(orderNumber);   // a large project can have several
      const rows = all.filter(c => {
        const pid = c.projectId != null ? Number(c.projectId) : (c.ProjectId != null ? Number(c.ProjectId) : null);
        const ian = (c.internalAccountNumber || c.InternalAccountNumber || "").trim();

        // Directly linked by ProjectId — always include
        if (pid === projIdNum) return true;

        // Linked by one of its internal order numbers only — include if NOT already counted by ProjectId
        if (ian && orders.includes(ian) && pid !== projIdNum) return true;

        return false;
      });

      const total    = rows.reduce((s, r) => s + Number(r.amount||r.Amount||0), 0);
      const capex    = rows.filter(r => (r.costType||r.CostType) === "CAPEX").reduce((s,r) => s + Number(r.amount||r.Amount||0), 0);
      const opex     = rows.filter(r => (r.costType||r.CostType) === "OPEX").reduce((s,r) => s + Number(r.amount||r.Amount||0), 0);

      if (!rows.length) {
        content.innerHTML = '<p style="color:var(--slate);padding:16px 0;">No cost entries linked to this project.</p>';
        return;
      }

      const esc = s => String(s ?? "").replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
      // Long part numbers ("SYNQTESEPT-001(NGF_BUSHING12_FIELD_WIRE)") wrap anywhere so the
      // Amount column stays inside the 600px drawer; the import's [req:] tag is hidden here
      const wrapCell = "overflow-wrap:anywhere;word-break:break-word;";
      const tableRows = rows
        .sort((a,b) => new Date(b.requisitionDate||b.RequisitionDate) - new Date(a.requisitionDate||a.RequisitionDate))
        .map(r => {
          const type  = r.costType||r.CostType||"";
          const col   = type==="CAPEX"?"#f0a51f":"#15916f";
          const reqNo = r.requisitionNumber||r.RequisitionNumber||"";
          const desc  = (r.notes||r.Notes||"").replace(/\s*\[req:[^\]]*\]/g, "");
          return `<tr>
            <td style="white-space:nowrap;">${fmtDate((r.requisitionDate||r.RequisitionDate||"").split("T")[0])}</td>
            <td style="color:var(--muted);font-size:11px;">${esc(reqNo)}</td>
            <td style="${wrapCell}">${esc(r.supplierName||r.SupplierName||"")}</td>
            <td style="${wrapCell}">${esc(desc)}</td>
            <td><span style="background:${col}22;color:${col};border-radius:999px;padding:2px 8px;font-size:10px;font-weight:700;">${esc(type)}</span></td>
            <td style="font-weight:700;text-align:right;white-space:nowrap;">${fmtMoney(r.amount||r.Amount)}</td>
          </tr>`;
        }).join("");

      // Several internal orders: what's been spent on each (lines on none of them under "Other")
      let byOrder = "";
      if (orders.length > 1) {
        const sums = new Map(orders.map(o => [o, { n: 0, t: 0 }]));
        for (const r of rows) {
          const ian = (r.internalAccountNumber || r.InternalAccountNumber || "").trim();
          const key = sums.has(ian) ? ian : "Other";
          if (!sums.has(key)) sums.set(key, { n: 0, t: 0 });
          sums.get(key).n++; sums.get(key).t += Number(r.amount || r.Amount || 0);
        }
        byOrder = `<div style="display:flex;gap:8px;margin:-6px 0 16px;flex-wrap:wrap;">${[...sums].map(([o, s]) =>
          `<div style="border:1px solid var(--line);border-radius:10px;padding:6px 12px;font-size:12px;background:#fff;">
             <span style="color:var(--muted);font-weight:600;">${esc(o)}</span>
             <b style="margin-left:6px;">${fmtMoney(s.t)}</b>
             <span style="color:var(--slate);margin-left:4px;">(${s.n})</span></div>`).join("")}</div>`;
      }

      content.innerHTML = `
        <div style="display:flex;gap:12px;margin-bottom:16px;flex-wrap:wrap;">
          <div style="background:var(--amber-soft);border:1px solid var(--amber-line);border-radius:12px;padding:10px 16px;flex:1;min-width:100px;">
            <div style="font-size:11px;font-weight:700;color:var(--amber-dark);text-transform:uppercase;">CAPEX</div>
            <div style="font-size:18px;font-weight:700;color:var(--amber-dark);">${fmtMoney(capex)}</div>
          </div>
          <div style="background:var(--green-soft);border:1px solid var(--green-line);border-radius:12px;padding:10px 16px;flex:1;min-width:100px;">
            <div style="font-size:11px;font-weight:700;color:var(--green-dark);text-transform:uppercase;">OPEX</div>
            <div style="font-size:18px;font-weight:700;color:var(--green-dark);">${fmtMoney(opex)}</div>
          </div>
          <div style="background:var(--surface-soft);border:1px solid var(--line);border-radius:12px;padding:10px 16px;flex:1;min-width:100px;">
            <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;">Total (${rows.length})</div>
            <div style="font-size:18px;font-weight:700;">${fmtMoney(total)}</div>
          </div>
        </div>
        ${byOrder}
        <div style="overflow-x:auto;">
          <table class="ledger-table">
            <thead><tr><th>Date</th><th>Req / PO</th><th>Supplier</th><th>Description</th><th>Type</th><th style="text-align:right;">Amount</th></tr></thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;

    } else if (tab === "time") {
      // Time entries tab — fetch timesheet data for this project
      const result = await apiRequest(`/api/timesheets/project/${projectId}`).catch(() => null);
      const entries = Array.isArray(result) ? result : result?.entries || result?.data || [];

      if (!entries.length) {
        content.innerHTML = '<p style="color:var(--slate);padding:16px 0;">No timesheet entries recorded against this project.</p>';
        return;
      }

      const totalH = entries.reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);

      // Group by person
      const byPerson = {};
      entries.forEach(e => {
        const name = e.fullName||e.FullName||e.userName||e.UserName||`User ${e.userId||e.UserId}`;
        if (!byPerson[name]) byPerson[name] = 0;
        byPerson[name] += Number(e.hours||e.Hours||0);
      });

      const personRows = Object.entries(byPerson)
        .sort((a,b) => b[1]-a[1])
        .map(([name, hrs]) => `<tr>
          <td><b>${projEsc(name)}</b></td>
          <td style="font-weight:700;">${hrs.toFixed(1)}h</td>
          <td style="color:var(--muted);">${totalH > 0 ? ((hrs/totalH)*100).toFixed(1) : "0.0"}%</td>
        </tr>`).join("");

      const entryRows = [...entries]
        .sort((a,b) => new Date(b.entryDate||b.EntryDate) - new Date(a.entryDate||a.EntryDate))
        .slice(0, 50)
        .map(e => `<tr>
          <td>${fmtDate((e.entryDate||e.EntryDate||"").split("T")[0])}</td>
          <td>${projEsc(e.fullName||e.FullName||"")}</td>
          <td style="font-weight:700;">${Number(e.hours||e.Hours||0).toFixed(1)}h</td>
          <td style="color:var(--muted);">${projEsc(e.notes||e.Notes||"")}</td>
        </tr>`).join("");

      content.innerHTML = `
        <div style="background:var(--brand-soft);border:1px solid var(--brand-line);border-radius:12px;padding:12px 16px;margin-bottom:16px;display:flex;gap:16px;align-items:center;">
          <div><span style="font-size:11px;font-weight:700;color:var(--blue-dark);text-transform:uppercase;">Total hours</span>
          <div style="font-size:20px;font-weight:700;color:var(--blue-dark);">${totalH.toFixed(1)}h</div></div>
          <div style="color:var(--blue-dark);font-size:12px;">${Object.keys(byPerson).length} contributor(s)</div>
        </div>

        <h4 style="font-size:13px;font-weight:700;margin:0 0 8px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;">By Person</h4>
        <table class="ledger-table" style="margin-bottom:20px;">
          <thead><tr><th>Name</th><th>Hours</th><th>% of total</th></tr></thead>
          <tbody>${personRows}</tbody>
        </table>

        <h4 style="font-size:13px;font-weight:700;margin:0 0 8px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;">Recent Entries (last 50)</h4>
        <div style="overflow-x:auto;">
          <table class="ledger-table">
            <thead><tr><th>Date</th><th>Person</th><th>Hours</th><th>Notes</th></tr></thead>
            <tbody>${entryRows}</tbody>
          </table>
        </div>`;
    } else if (tab === "phases") {
      await projLoadPhasesTab(content, projectId, view => {
        const panel = document.getElementById("projDetailPanel");
        if (panel) panel.dataset.changed = "1";
        const s = document.getElementById("projDetailStart"), e = document.getElementById("projDetailEnd");
        if (s) s.textContent = fmtDate(view?.project?.start || "");
        if (e) e.textContent = fmtDate(view?.project?.end || "");
      });
    } else if (tab === "estimate") {
      await projLoadEstimateTab(content, projectId, () => {
        const panel = document.getElementById("projDetailPanel");
        if (panel) panel.dataset.changed = "1";
      });
    } else if (tab === "notes") {
      await meetingsProjectNotesTab(content, projectId);
    } else if (tab === "actions") {
      await meetingsProjectActionsTab(content, projectId);
    } else if (tab === "meetings") {
      await meetingsProjectTab(content, projectId);
    } else if (tab === "updates") {
      const updates = await apiRequest(`/api/projects/${projectId}/updates`).catch(() => []);
      const list    = Array.isArray(updates) ? updates : [];

      // Permission: the project's lead, a manager or an admin can write (as the API)
      const myId    = getCurrentUserId();
      const canEdit = isManager() || Number(managerUserId) === Number(myId);

      // Month picker — default to current month
      const now      = new Date();
      const curMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;

      // Build month options: this month back 24 months
      const monthOpts = [];
      for (let i = 0; i < 24; i++) {
        const d  = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const my = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
        const lbl= d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
        monthOpts.push(`<option value="${my}">${lbl}</option>`);
      }

      const fmtMonthLabel = my => {
        const [y,m] = my.split("-");
        return new Date(Number(y), Number(m)-1, 1).toLocaleDateString("en-GB", { month:"long", year:"numeric" });
      };
      const fmtWhen = iso => {
        if (!iso) return "";
        const d = new Date(iso);
        return d.toLocaleDateString("en-GB", { day:"2-digit", month:"short", year:"numeric" });
      };

      const editor = canEdit ? `
        <div style="background:var(--surface-soft);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:20px;">
          <h4 style="font-size:13px;font-weight:700;margin:0 0 10px;color:var(--text);">Add / edit a monthly update</h4>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
            <label style="font-size:12px;font-weight:600;color:var(--muted);">Month
              <select id="projUpdateMonth" style="margin-left:6px;padding:6px 10px;border:1px solid var(--line);border-radius:8px;">${monthOpts.join("")}</select>
            </label>
          </div>
          <label style="display:block;font-size:12px;font-weight:600;color:var(--green);margin-bottom:4px;">Progress this month</label>
          <textarea id="projUpdateText" rows="4" placeholder="What was achieved this month — progress, blockers, decisions…"
            style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font-size:13px;font-family:inherit;resize:vertical;box-sizing:border-box;margin-bottom:12px;"></textarea>
          <label style="display:block;font-size:12px;font-weight:600;color:var(--purple);margin-bottom:4px;">Planned for next month</label>
          <textarea id="projPlannedText" rows="4" placeholder="What's planned for next month — goals, milestones, focus…"
            style="width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;font-size:13px;font-family:inherit;resize:vertical;box-sizing:border-box;"></textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;gap:10px;">
            <span id="projUpdateStatus" style="font-size:11px;font-weight:700;color:var(--slate);"></span>
            <div style="display:flex;gap:8px;">
              <button type="button" id="projUpdateSaveBtn" class="secondary-btn">Save draft</button>
              <button type="button" id="projUpdateSubmitBtn" class="primary-btn">Submit</button>
            </div>
          </div>
        </div>` : `
        <div style="background:var(--amber-soft);border:1px solid var(--amber-line);border-radius:12px;padding:10px 14px;margin-bottom:16px;font-size:12px;color:var(--amber-dark);">
          Only the project manager or an admin can write updates. You can read the history below.
        </div>`;

      const history = list.length
        ? list.map(u => {
            const my       = u.monthYear || u.MonthYear;
            const prog     = projEsc(u.updateText || u.UpdateText || "").replace(/\n/g,"<br>");
            const planned  = projEsc(u.plannedText || u.PlannedText || "").replace(/\n/g,"<br>");
            const who      = u.authorName || u.AuthorName || "Unknown";
            const when     = fmtWhen(u.updatedAt || u.UpdatedAt || u.createdAt || u.CreatedAt);
            const subd     = (u.isSubmitted ?? u.IsSubmitted) === true;
            const badge    = subd
              ? `<span style="font-size:10px;font-weight:700;color:var(--green-dark);background:var(--green-soft);border:1px solid var(--green-line);border-radius:999px;padding:2px 8px;">✓ Submitted</span>`
              : `<span style="font-size:10px;font-weight:700;color:var(--amber-dark);background:var(--amber-soft);border:1px solid var(--amber-line);border-radius:999px;padding:2px 8px;">Draft</span>`;
            return `<div style="border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin-bottom:10px;background:#fff;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;">
                <strong style="font-size:14px;color:var(--text);">${fmtMonthLabel(my)} ${badge}</strong>
                <span style="font-size:11px;color:var(--slate);">${projEsc(who)} · ${when}</span>
              </div>
              ${prog ? `<div style="font-size:13px;color:var(--muted);line-height:1.55;margin-bottom:${planned?"8px":"0"};">
                <span style="font-weight:600;color:var(--green);">Progress:</span> ${prog}</div>` : ""}
              ${planned ? `<div style="font-size:13px;color:var(--muted);line-height:1.55;">
                <span style="font-weight:600;color:var(--purple);">Planned next:</span> ${planned}</div>` : ""}
            </div>`;
          }).join("")
        : `<p style="color:var(--slate);padding:8px 0;">No updates logged yet.</p>`;

      content.innerHTML = `
        ${editor}
        <details ${list.length ? "" : "open"} style="margin-top:4px;">
          <summary style="cursor:pointer;font-size:13px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;padding:8px 0;list-style:none;display:flex;align-items:center;gap:8px;">
            <span style="background:var(--line);color:var(--muted);border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700;">${list.length}</span>
            Update History
            <span style="font-size:11px;color:var(--slate);font-weight:700;margin-left:auto;text-transform:none;letter-spacing:0;">▾ click to ${list.length ? "expand" : "view"}</span>
          </summary>
          <div style="margin-top:10px;">${history}</div>
        </details>`;

      // Pre-fill editor if an update exists for the selected month
      const monthSel    = document.getElementById("projUpdateMonth");
      const textArea    = document.getElementById("projUpdateText");
      const plannedArea = document.getElementById("projPlannedText");
      const statusEl    = document.getElementById("projUpdateStatus");
      const fillForMonth = () => {
        if (!monthSel) return;
        const existing = list.find(u => (u.monthYear||u.MonthYear) === monthSel.value);
        if (textArea)    textArea.value    = existing ? (existing.updateText  || existing.UpdateText  || "") : "";
        if (plannedArea) plannedArea.value = existing ? (existing.plannedText || existing.PlannedText || "") : "";
        if (statusEl) {
          if (!existing) { statusEl.textContent = "No update yet for this month."; statusEl.style.color = "#8fa1b5"; }
          else if ((existing.isSubmitted ?? existing.IsSubmitted) === true) { statusEl.textContent = "✓ Submitted — re-submitting will overwrite."; statusEl.style.color = "#0c6a51"; }
          else { statusEl.textContent = "Draft saved — not yet submitted."; statusEl.style.color = "#8a5a00"; }
        }
      };
      if (monthSel) {
        // Stay on the month just saved; otherwise open on the current month
        const keep = projUpdateKeepMonth;
        projUpdateKeepMonth = null;
        monthSel.value = keep && [...monthSel.options].some(o => o.value === keep) ? keep : curMonth;
        fillForMonth();
        monthSel.addEventListener("change", fillForMonth);
      }

      const saveUpdate = async (isSubmitted) => {
        const monthYear   = monthSel?.value || curMonth;
        const updateText  = textArea?.value?.trim() || "";
        const plannedText = plannedArea?.value?.trim() || "";
        if (!updateText && !plannedText) { showToast("Enter progress and/or plans first.", "error"); return; }
        if (isSubmitted && !confirm("Submit this update? Once submitted it becomes available for reporting.")) return;
        try {
          await apiRequest("/api/projects/updates/save", {
            method: "POST",
            body: JSON.stringify({
              projectId: Number(projectId),
              userId:    getCurrentUserId(),
              monthYear,
              updateText,
              plannedText,
              isSubmitted
            })
          });
          showToast(isSubmitted ? "Update submitted." : "Draft saved.", "success");
          projUpdateKeepMonth = monthYear;
          await projLoadDetailTab("updates", projectId, orderNumber, fmtMoney, fmtDate, managerUserId);
        } catch(e) { showToast(e.message, "error"); }
      };
      document.getElementById("projUpdateSaveBtn")?.addEventListener("click", () => saveUpdate(false));
      document.getElementById("projUpdateSubmitBtn")?.addEventListener("click", () => saveUpdate(true));
    }
  } catch(err) {
    content.innerHTML = `<p style="color:var(--red);">${projEsc(err.message)}</p>`;
  }
}