// ============================================================
// ME — PERSONAL DASHBOARD
// ============================================================

const meState = {};

function meUserId()  { const u = window.getSessionUser?.(); return Number(u?.userId||u?.UserId||0); }
function meName()    { const u = window.getSessionUser?.(); return u?.fullName||u?.FullName||u?.username||"Me"; }
function meToday()   { return new Date().toISOString().slice(0,10); }
function meFYStart() {
  const now = new Date();
  const y   = now.getMonth()+1 >= 4 ? now.getFullYear() : now.getFullYear()-1;
  return `${y}-04-01`;
}
function meWeekStart(d = new Date()) {
  const x = new Date(d);
  x.setHours(0,0,0,0);
  x.setDate(x.getDate() - ((x.getDay()+6)%7));
  // Use local date parts to avoid UTC offset shifting the date
  const y  = x.getFullYear();
  const m  = String(x.getMonth()+1).padStart(2,"0");
  const dy = String(x.getDate()).padStart(2,"0");
  return `${y}-${m}-${dy}`;
}
function meUkDate(v) {
  const s = String(v||"").split("T")[0], p = s.split("-");
  return p.length===3 ? `${p[2]}/${p[1]}/${p[0]}` : s;
}
function meMoney(v) {
  return "£"+Number(v||0).toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2});
}
function meNum(v,dp=1) { return Number(v||0).toFixed(dp); }
function mePct(a,b)    { return b>0 ? Math.min((a/b)*100,100).toFixed(1) : "0.0"; }

function meBar(pct, col) {
  const w = Math.min(Number(pct)||0, 100);
  return `<div style="height:6px;background:#f1f5f9;border-radius:999px;overflow:hidden;margin-top:4px;">
    <div style="height:100%;width:${w}%;background:${col||"#1d6fa4"};border-radius:999px;transition:width .5s;"></div>
  </div>`;
}

// Count working days between two dates (Mon-Fri, excl bank holidays)
function meWorkingDays(start, end, bankHolidays = []) {
  let count = 0;
  const s  = new Date(start + "T00:00:00");
  const e  = new Date(end   + "T00:00:00");
  // Accept Set, Array, or anything else safely
  const bh = bankHolidays instanceof Set ? bankHolidays :
             Array.isArray(bankHolidays) ? new Set(bankHolidays.map(b => String(b).split("T")[0])) :
             new Set();
  for (let d = new Date(s); d <= e; d.setDate(d.getDate()+1)) {
    const dow = d.getDay();
    if (dow > 0 && dow < 6 && !bh.has(d.toISOString().slice(0,10))) count++;
  }
  return count;
}

// ── Render ────────────────────────────────────────────────────────────────────

async function meLoad() {
  const host = document.getElementById("meContent");
  host.classList.remove("placeholder-panel");
  host.innerHTML = `<div style="padding:48px;text-align:center;color:#94a3b8;font-weight:800;">
    <div style="font-size:28px;margin-bottom:8px;">⏳</div>Loading…</div>`;

  const uid      = meUserId();
  const name     = meName();
  const today    = meToday();
  const wkStart  = meWeekStart();
  const fyStart  = meFYStart();

  try {
    const safe = (p, fallback) => apiRequest(p).catch(() => fallback);

    const [tsRes, holRes, teamHolRes, extraRes, projRes, presRes] = await Promise.all([
      safe(`/api/timesheets/user/${uid}/week/${wkStart}`, null),
      safe(`/api/holidays/user/${uid}`, []),
      safe(`/api/holidays/team`, []),
      safe(`/api/extra-hours/user/${uid}`, {}),
      safe(`/api/projects/financial-dashboard`, []),
      safe(`/api/presence/user/${uid}?from=${today}&to=2099-12-31`, [])
    ]);
    const bankRes = [];

    // ── Timesheet ─────────────────────────────────────────────────────────────
    const ts        = tsRes || {};
    const entries   = ts.entries || ts.Entries || [];
    const submitted = ts.submitted === true || ts.Submitted === true;
    const weekHours = entries.reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const projHrs   = entries.filter(e => (e.workType||e.WorkType) === "Project")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const suppHrs   = entries.filter(e => (e.workType||e.WorkType) === "DepartmentSupport")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const trainHrs  = entries.filter(e => (e.workType||e.WorkType) === "Training")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const otherHrs  = entries.filter(e => (e.workType||e.WorkType) === "Other")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const adminHrs  = entries.filter(e => (e.workType||e.WorkType) === "Admin")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const reportHrs = entries.filter(e => (e.workType||e.WorkType) === "Reporting")
                             .reduce((s,e) => s + Number(e.hours||e.Hours||0), 0);
    const allocated = Number(ts.allocatedHours || ts.AllocatedHours || 37.5);

    // ── Holidays ──────────────────────────────────────────────────────────────
    const allHols  = Array.isArray(holRes) ? holRes : [];
    const booked   = allHols.filter(h => (h.status||h.Status) === "Booked");

    // Bank holidays — handle any response shape safely
    const bankArr   = Array.isArray(bankRes) ? bankRes : [];
    const bankDates = new Set(bankArr.map(b => {
      if (!b) return "";
      if (typeof b === "string") return b.split("T")[0];
      return String(b.holidayDate||b.HolidayDate||b.date||b.Date||"").split("T")[0];
    }).filter(s => s.length === 10));

    // Count actual working days for the financial year
    const ANNUAL_ALLOWANCE = 26;
    const daysTaken = booked
      .filter(h => (h.startDate||h.StartDate||"").split("T")[0] >= fyStart)
      .reduce((s, h) => {
        if (h.isHalfDay||h.IsHalfDay) return s + 0.5;
        const sd = (h.startDate||h.StartDate||"").split("T")[0];
        const ed = (h.endDate  ||h.EndDate  ||"").split("T")[0];
        if (!sd || !ed) return s;
        let count = 0;
        const start = new Date(sd + "T00:00:00");
        const end   = new Date(ed + "T00:00:00");
        for (let d = new Date(start); d <= end; d.setDate(d.getDate()+1)) {
          const dow = d.getDay();
          const ds  = d.toISOString().slice(0,10);
          if (dow > 0 && dow < 6 && !bankDates.has(ds)) count++;
        }
        return s + count;
      }, 0);
    const daysRemaining = Math.max(0, ANNUAL_ALLOWANCE - daysTaken);

    const upcoming   = booked
      .filter(h=>(h.endDate||h.EndDate||"").split("T")[0] >= today)
      .sort((a,b)=>String(a.startDate||a.StartDate).localeCompare(String(b.startDate||b.StartDate)));

    // ── Extra hours ───────────────────────────────────────────────────────────
    const extraBal   = Number(extraRes.balance || 0);
    const accrued    = Array.isArray(extraRes.accrued) ? extraRes.accrued :
                       (Array.isArray(extraRes.ledger) ? extraRes.ledger.filter(r=>(r.entryType||r.EntryType)==="Accrued") : []);
    const holTaken   = Array.isArray(extraRes.holidayEntries) ? extraRes.holidayEntries :
                       (Array.isArray(extraRes.ledger) ? extraRes.ledger.filter(r=>(r.entryType||r.EntryType)!=="Accrued") : []);

    // ── Projects — active only ────────────────────────────────────────────────
    const projWrapper = projRes || {};
    const allProj     = Array.isArray(projWrapper) ? projWrapper : (projWrapper.projects || []);
    const myProjects  = allProj.filter(p => {
      const mgr    = Number(p.projectManagerUserId ?? p.ProjectManagerUserId ?? 0);
      const active = p.isActive !== false && p.IsActive !== false;
      return mgr === uid && active;
    });

    // ── Presence ─────────────────────────────────────────────────────────────
    const myPresence = Array.isArray(presRes) ? presRes : [];
    const teamHols   = Array.isArray(teamHolRes) ? teamHolRes : [];
    const todayAbsent= teamHols.filter(h=>
      (h.status||h.Status)==="Booked" &&
      (h.startDate||h.StartDate||"").split("T")[0] <= today &&
      (h.endDate  ||h.EndDate  ||"").split("T")[0] >= today &&
      Number(h.userId||h.UserId) !== uid
    );

    const PCFG = {
      WFH:      {label:"Working from home",emoji:"🏠",col:"#2563eb"},
      Business: {label:"Away on business", emoji:"✈️",col:"#f59e0b"},
      Sick:     {label:"Sick",             emoji:"🤒",col:"#dc2626"},
      Training: {label:"Training",         emoji:"📚",col:"#7c3aed"},
      OnSite:   {label:"On site",          emoji:"🔧",col:"#0891b2"}
    };

    const riskCol = r => r==="Red"?"#c0392b":r==="Amber"?"#e67e22":"#2a9d8f";
    const riskLbl = r => r==="Red"?"At risk":r==="Amber"?"Potential risk":"On track";

    // ── HTML ──────────────────────────────────────────────────────────────────
    host.innerHTML = `<div style="padding:0 2px;">

      <!-- Welcome banner -->
      <div style="
        background:linear-gradient(135deg,#1e3a5f 0%,#1d6fa4 50%,#2a9d8f 100%);
        border-radius:20px;padding:22px 28px;margin-bottom:20px;color:#fff;
        position:relative;overflow:hidden;box-shadow:0 6px 24px rgba(30,58,95,0.22);">
        <div style="position:absolute;top:-50px;right:-30px;width:160px;height:160px;background:rgba(255,255,255,0.04);border-radius:50%;"></div>
        <div style="position:absolute;bottom:-40px;right:100px;width:100px;height:100px;background:rgba(255,255,255,0.03);border-radius:50%;"></div>
        <div style="position:relative;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div>
            <div style="font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;opacity:.65;margin-bottom:4px;">My Dashboard</div>
            <div style="font-size:22px;font-weight:900;letter-spacing:-0.02em;">Hello, ${name.split(" ")[0]} 👋</div>
            <div style="font-size:12px;opacity:.75;font-weight:600;margin-top:2px;">${new Date().toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</div>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <div style="background:rgba(255,255,255,0.12);border-radius:14px;padding:10px 16px;text-align:center;min-width:80px;">
              <div style="font-size:20px;font-weight:900;">${meNum(weekHours)}h</div>
              <div style="font-size:10px;opacity:.75;font-weight:700;text-transform:uppercase;letter-spacing:.05em;">This week</div>
            </div>
            <div style="background:rgba(255,255,255,0.12);border-radius:14px;padding:10px 16px;text-align:center;min-width:80px;">
              <div style="font-size:20px;font-weight:900;">${daysRemaining}d</div>
              <div style="font-size:10px;opacity:.75;font-weight:700;text-transform:uppercase;letter-spacing:.05em;">Leave left</div>
            </div>
            <div style="background:rgba(255,255,255,0.12);border-radius:14px;padding:10px 16px;text-align:center;min-width:80px;">
              <div style="font-size:20px;font-weight:900;">${meNum(extraBal,1)}h</div>
              <div style="font-size:10px;opacity:.75;font-weight:700;text-transform:uppercase;letter-spacing:.05em;">Extra hrs</div>
            </div>
          </div>
        </div>
      </div>

      <!-- Two-column main layout -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px;">

        <!-- LEFT: Timesheet -->
        <div style="background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:18px;box-shadow:0 2px 8px rgba(15,23,42,0.05);">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
            <div>
              <div style="font-size:14px;font-weight:900;color:#0f172a;">⏱ This Week</div>
              <div style="font-size:11px;color:#94a3b8;margin-top:1px;">w/c ${meUkDate(wkStart)}</div>
            </div>
            <span style="
              font-size:11px;font-weight:800;border-radius:999px;padding:3px 10px;
              background:${submitted?"#f0fdf4":"#fffbeb"};
              color:${submitted?"#166534":"#92400e"};
              border:1px solid ${submitted?"#bbf7d0":"#fde68a"};">
              ${submitted?"✓ Submitted":"⚠ Not submitted"}
            </span>
          </div>

          <!-- Hours split bar -->
          <div style="display:flex;height:10px;border-radius:999px;overflow:hidden;margin-bottom:10px;background:#f1f5f9;">
            ${projHrs  > 0 ? `<div style="flex:${projHrs};background:linear-gradient(90deg,#1e3a5f,#1d6fa4);border-radius:999px 0 0 999px;" title="Project: ${meNum(projHrs)}h"></div>` : ""}
            ${suppHrs  > 0 ? `<div style="flex:${suppHrs};background:linear-gradient(90deg,#2a9d8f,#48cae4);" title="Support: ${meNum(suppHrs)}h"></div>` : ""}
            ${trainHrs > 0 ? `<div style="flex:${trainHrs};background:linear-gradient(90deg,#7c3aed,#a78bfa);" title="Training: ${meNum(trainHrs)}h"></div>` : ""}
            ${adminHrs > 0 ? `<div style="flex:${adminHrs};background:linear-gradient(90deg,#0891b2,#22d3ee);" title="Admin: ${meNum(adminHrs)}h"></div>` : ""}
            ${reportHrs > 0 ? `<div style="flex:${reportHrs};background:linear-gradient(90deg,#d97706,#fbbf24);" title="Reporting: ${meNum(reportHrs)}h"></div>` : ""}
            ${otherHrs > 0 ? `<div style="flex:${otherHrs};background:linear-gradient(90deg,#64748b,#94a3b8);" title="Other: ${meNum(otherHrs)}h"></div>` : ""}
          </div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#64748b;margin-bottom:12px;flex-wrap:wrap;gap:4px;">
            <span>🔵 Projects <b>${meNum(projHrs)}h</b></span>
            <span style="font-weight:900;color:#0f172a;">${meNum(weekHours)}h / ${meNum(allocated)}h</span>
            <span>🟢 Support <b>${meNum(suppHrs)}h</b></span>
            ${trainHrs > 0 ? `<span>🟣 Training <b>${meNum(trainHrs)}h</b></span>` : ""}
            ${adminHrs > 0 ? `<span>🔷 Admin <b>${meNum(adminHrs)}h</b></span>` : ""}
            ${reportHrs > 0 ? `<span>🟠 Reporting <b>${meNum(reportHrs)}h</b></span>` : ""}
            ${otherHrs > 0 ? `<span>⚪ Other <b>${meNum(otherHrs)}h</b></span>` : ""}
          </div>

          <!-- Entries table -->
          ${entries.length ? `
          <div style="overflow-x:auto;max-height:220px;overflow-y:auto;">
            <table class="ledger-table" style="font-size:12px;">
              <thead><tr><th>Date</th><th>Type</th><th>Hrs</th><th>Notes</th></tr></thead>
              <tbody>${entries.map(e => {
                const wt  = e.workType||e.WorkType||"";
                const hrs = Number(e.hours||e.Hours||0);
                const col = wt==="Project"?"#1d6fa4":wt==="Training"?"#7c3aed":wt==="Admin"?"#0891b2":wt==="Reporting"?"#d97706":wt==="Other"?"#64748b":"#2a9d8f";
                const lbl = wt==="Project"?"Proj":wt==="Training"?"Train":wt==="Admin"?"Admin":wt==="Reporting"?"Report":wt==="Other"?"Other":"Supp";
                return `<tr>
                  <td>${meUkDate((e.entryDate||e.EntryDate||"").split("T")[0])}</td>
                  <td><span style="background:${col}14;color:${col};border-radius:6px;padding:1px 6px;font-size:10px;font-weight:900;">${lbl}</span></td>
                  <td style="font-weight:900;">${meNum(hrs)}h</td>
                  <td style="color:#94a3b8;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${e.notes||e.Notes||""}</td>
                </tr>`;
              }).join("")}</tbody>
            </table>
          </div>` : `<div style="text-align:center;padding:20px;color:#94a3b8;font-size:13px;">No entries logged yet this week.</div>`}
        </div>

        <!-- RIGHT: Leave + Extra hours -->
        <div style="display:flex;flex-direction:column;gap:14px;">

          <!-- Upcoming leave -->
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:18px;box-shadow:0 2px 8px rgba(15,23,42,0.05);flex:1;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:6px;">
              <div style="font-size:14px;font-weight:900;color:#0f172a;">🌴 Leave</div>
              <div style="font-size:11px;color:#64748b;text-align:right;">
                <span style="font-weight:900;color:#0f172a;">${daysRemaining}d</span> remaining of ${ANNUAL_ALLOWANCE}d
                <span style="color:#94a3b8;margin-left:4px;">(${daysTaken}d taken)</span>
              </div>
            </div>
            ${meBar(mePct(daysTaken, ANNUAL_ALLOWANCE), Number(mePct(daysTaken, ANNUAL_ALLOWANCE))>=90?"#c0392b":"#1d6fa4")}
            <div style="margin-bottom:10px;"></div>
            ${upcoming.length ? upcoming.slice(0,4).map(h => {
              const s   = meUkDate((h.startDate||h.StartDate||"").split("T")[0]);
              const e   = meUkDate((h.endDate  ||h.EndDate  ||"").split("T")[0]);
              const ext = h.usesExtraHoursWorked||h.UsesExtraHoursWorked;
              const col = ext?"#7c3aed":"#2a9d8f";
              const sd  = (h.startDate||h.StartDate||"").split("T")[0];
              const ed  = (h.endDate  ||h.EndDate  ||"").split("T")[0];
              const days= (h.isHalfDay||h.IsHalfDay)?0.5:meWorkingDays(sd,ed,bankDates);
              return `<div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #f8fafc;">
                <div style="width:32px;height:32px;border-radius:10px;background:${col}14;display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0;">🌴</div>
                <div style="flex:1;">
                  <div style="font-size:12px;font-weight:800;color:#0f172a;">${s}${s!==e?` → ${e}`:""}</div>
                  <div style="font-size:11px;color:#94a3b8;">${ext?"Extra hrs":"Annual"} · ${days}d${h.isHalfDay||h.IsHalfDay?" (half)":""}</div>
                </div>
              </div>`;
            }).join("") : `<div style="text-align:center;padding:16px;color:#94a3b8;font-size:12px;">No upcoming leave booked.</div>`}
          </div>

          <!-- Extra hours balance -->
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:18px;box-shadow:0 2px 8px rgba(15,23,42,0.05);">
            <div style="font-size:14px;font-weight:900;color:#0f172a;margin-bottom:12px;">⚡ Extra Hours</div>
            <div style="display:flex;align-items:center;gap:14px;margin-bottom:12px;">
              <div style="
                width:60px;height:60px;border-radius:50%;flex-shrink:0;
                background:${extraBal>=0?"linear-gradient(135deg,#1e3a5f,#2a9d8f)":"linear-gradient(135deg,#c0392b,#e74c3c)"};
                display:flex;flex-direction:column;align-items:center;justify-content:center;
                box-shadow:0 4px 12px rgba(0,0,0,0.15);">
                <span style="font-size:14px;font-weight:900;color:#fff;">${meNum(extraBal,1)}h</span>
              </div>
              <div style="font-size:12px;color:#64748b;">
                <div>Accrued: <b>${meNum(accrued.reduce((s,e)=>s+Number(e.hours||e.Hours||0),0),2)}h</b></div>
                <div>Taken: <b>${meNum(Math.abs(holTaken.reduce((s,e)=>s+Number(e.hours||e.Hours||0),0)),2)}h</b></div>
                <div style="margin-top:4px;color:${extraBal>=0?"#2a9d8f":"#c0392b"};font-weight:800;">${extraBal>=0?"In credit":"In deficit"}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- My Projects (full width) -->
      ${myProjects.length ? `
      <div style="background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:18px;box-shadow:0 2px 8px rgba(15,23,42,0.05);margin-bottom:16px;">
        <div style="font-size:14px;font-weight:900;color:#0f172a;margin-bottom:14px;">📊 My Projects</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;">
          ${myProjects.map(p => {
            const bH = Number(p.budgetHours||p.BudgetHours||0);
            const aH = Number(p.actualHours||p.ActualHours||0);
            const bC = Number(p.budgetCost ||p.BudgetCost ||0);
            const aC = Number(p.actualCost ||p.ActualCost ||0);
            const hp = mePct(aH,bH); const cp = mePct(aC,bC);
            const r  = p.riskLevel||p.RiskLevel||p.riskColour||p.RiskColour||"";
            const rc = riskCol(r); const rl = riskLbl(r);
            const nm = p.projectName||p.ProjectName||"";
            const cd = p.projectCode||p.ProjectCode||"";
            const ed = (p.targetEndDate||p.TargetEndDate||"").split("T")[0];
            return `<div style="border:1px solid #e2e8f0;border-top:3px solid ${rc};border-radius:14px;padding:14px;background:#fafbfc;">
              <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:10px;gap:6px;">
                <div>
                  <div style="font-size:10px;color:#94a3b8;font-weight:800;text-transform:uppercase;letter-spacing:.05em;">${cd}</div>
                  <div style="font-size:13px;font-weight:900;color:#0f172a;">${nm}</div>
                </div>
                <span style="background:${rc}14;color:${rc};border:1px solid ${rc}33;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:900;white-space:nowrap;">${rl}</span>
              </div>
              <div style="margin-bottom:6px;">
                <div style="display:flex;justify-content:space-between;font-size:11px;color:#94a3b8;margin-bottom:2px;">
                  <span>Hours</span><span style="font-weight:800;color:#0f172a;">${meNum(aH)}h / ${meNum(bH)}h</span>
                </div>
                ${meBar(hp, Number(hp)>=90?"#c0392b":Number(hp)>=70?"#e67e22":"#1d6fa4")}
              </div>
              <div>
                <div style="display:flex;justify-content:space-between;font-size:11px;color:#94a3b8;margin-bottom:2px;">
                  <span>Cost</span><span style="font-weight:800;color:#0f172a;">${meMoney(aC)} / ${meMoney(bC)}</span>
                </div>
                ${meBar(cp, Number(cp)>=90?"#c0392b":Number(cp)>=70?"#e67e22":"#2a9d8f")}
              </div>
              ${ed?`<div style="font-size:11px;color:#94a3b8;margin-top:8px;">📅 ${meUkDate(ed)}</div>`:""}
            </div>`;
          }).join("")}
        </div>
      </div>` : ""}

      <!-- Bottom row: Presence + Team today -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:4px;">

        <!-- My status -->
        <div style="background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:18px;box-shadow:0 2px 8px rgba(15,23,42,0.05);">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
            <div style="font-size:14px;font-weight:900;color:#0f172a;">📍 My Status</div>
            <button id="meLogStatusBtn" class="secondary-btn" style="font-size:11px;padding:4px 12px;">Log status</button>
          </div>
          ${myPresence.length ? myPresence.slice(0,4).map(p => {
            const type = p.presenceType||p.PresenceType||"";
            const cfg  = PCFG[type]||{emoji:"📍",label:type,col:"#64748b"};
            const s    = meUkDate((p.startDate||p.StartDate||"").split("T")[0]);
            const e    = meUkDate((p.endDate  ||p.EndDate  ||"").split("T")[0]);
            const id   = p.presenceEntryId||p.PresenceEntryId;
            return `<div style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #f8fafc;">
              <span style="font-size:18px;">${cfg.emoji}</span>
              <div style="flex:1;">
                <div style="font-size:12px;font-weight:800;color:${cfg.col};">${cfg.label}</div>
                <div style="font-size:11px;color:#94a3b8;">${s}${s!==e?` → ${e}`:""}</div>
              </div>
              <button data-me-del="${id}" style="width:20px;height:20px;border:1px solid #e2e8f0;border-radius:999px;background:#f8fafc;cursor:pointer;font-size:10px;color:#94a3b8;">✕</button>
            </div>`;
          }).join("") : `<div style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;">No status logged.</div>`}
        </div>

        <!-- Team today -->
        <div style="background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:18px;box-shadow:0 2px 8px rgba(15,23,42,0.05);">
          <div style="font-size:14px;font-weight:900;color:#0f172a;margin-bottom:12px;">👥 Team Today</div>
          ${todayAbsent.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${todayAbsent.map(h => {
              const n = h.fullName||h.FullName||"Colleague";
              return `<span style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:999px;padding:5px 12px;font-size:12px;font-weight:800;color:#166534;">🌴 ${n}</span>`;
            }).join("")}
          </div>` : `<div style="text-align:center;padding:20px;color:#94a3b8;font-size:12px;">
            <div style="font-size:24px;margin-bottom:6px;">🎉</div>Everyone is in today!
          </div>`}
        </div>

      </div>
    </div>`;

    // ── Event bindings ────────────────────────────────────────────────────────
    document.getElementById("meLogStatusBtn")?.addEventListener("click", () => {
      navigateTo("holidays");
      setTimeout(() => window.holShowPresenceModal?.(), 350);
    });

    host.querySelectorAll("[data-me-del]").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (!confirm("Remove this status entry?")) return;
        try {
          await apiRequest("/api/presence/delete", {
            method: "POST",
            body: JSON.stringify({ presenceEntryId: Number(btn.dataset.meDel) })
          });
          showToast("Status removed.", "success");
          await meLoad();
        } catch(e) { showToast(e.message, "error"); }
      });
    });

  } catch(err) {
    console.error('[ME] Dashboard error:', err);
    host.innerHTML = `<div style="padding:32px;background:#fef2f2;border-radius:16px;margin:16px;">
      <div style="font-size:16px;font-weight:900;color:#c0392b;margin-bottom:8px;">⚠ Dashboard error</div>
      <div style="font-size:13px;color:#7f1d1d;font-family:monospace;">${err.message}</div>
      <div style="font-size:11px;color:#94a3b8;margin-top:8px;">Check browser console for full details.</div>
    </div>`;
  }
}

const meModule = { async load() { await meLoad(); } };
