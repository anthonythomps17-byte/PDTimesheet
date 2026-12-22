const holidaysState = {
  currentMonth: "",
  bankHolidays: [],
  myHolidays: [],
  teamHolidays: [],
  extraHours:     [],
  accrued:        [],
  holidayEntries: [],
  presenceEntries: [],   // team presence/availability
  presenceTypes:   [],   // WFH, Business, Sick, Training, OnSite
  selectedStart: "",
  selectedEnd: "",
  leaveType: "Annual",
  halfDay: false,
  hoursPerDay: 7.5,          // replaced by the person's pattern (weekly hours ÷ working days) on load
  workDays: [1, 2, 3, 4, 5], // JS day numbers the person works (0 = Sun … 6 = Sat); Mon–Fri until loaded
  patternName: "",
  annualAllowanceDays: 26
};

// ── Presence helpers ──────────────────────────────────────────────────────────

const PRESENCE_CONFIG = {
  WFH:      { label: "Working from home", emoji: "🏠", colour: "#0a7b8e", bg: "#e4f7fa" },
  Business: { label: "Away on business",  emoji: "✈️", colour: "#8a5a00", bg: "#fff6de" },
  Sick:     { label: "Sick",              emoji: "🤒", colour: "#d63a47", bg: "#ffeff0" },
  Training: { label: "Training",          emoji: "📚", colour: "#6b5bc7", bg: "#f3f1fd" },
  OnSite:   { label: "On site",           emoji: "🔧", colour: "#0a7b8e", bg: "#e4f7fa" }
};

function holPresenceForDate(dateText) {
  return holidaysState.presenceEntries.filter(p => {
    const s = holDateOnly(holPick(p, "startDate", "StartDate"));
    const e = holDateOnly(holPick(p, "endDate",   "EndDate"));
    return dateText >= s && dateText <= e;
  });
}

function holPresenceChip(p) {
  const type = holPick(p, "presenceType", "PresenceType") || "";
  const cfg  = PRESENCE_CONFIG[type] || { label: type, emoji: "📍", colour: "#5b6e84", bg: "#f7fafd" };
  const name = holPick(p, "fullName", "FullName") || "";
  return `<span class="presence-chip" style="background:${cfg.bg};color:${cfg.colour};border:1px solid ${cfg.colour}44;">${cfg.emoji} ${projEsc(name)}</span>`;
}


function holCurrentUserId() {
  let storedUser = {};
  try {
    storedUser = JSON.parse(localStorage.getItem("pd_user") || localStorage.getItem("currentUser") || "null") || {};
  } catch {
    storedUser = {};
  }

  const user =
    (window.getSessionUser ? window.getSessionUser() : null) ||
    (window.apiState ? window.apiState.user : null) ||
    storedUser ||
    {};

  return Number(user.userId || user.UserId || user.id || user.Id || 0);
}

const holidayPersonPalette = [
  { bg: "#ddf0f3", fg: "#165a6d", border: "#0f94a8" },
  { bg: "#faefdb", fg: "#705622", border: "#d98a00" },
  { bg: "#eae8f7", fg: "#3f417b", border: "#6b5bc7" },
  { bg: "#e8efe0", fg: "#385830", border: "#5b8f1f" },
  { bg: "#f7e5ed", fg: "#69375b", border: "#c8457f" },
  { bg: "#e3ecf8", fg: "#294c7d", border: "#3a74cc" },
  { bg: "#f9e7e2", fg: "#6d3f37", border: "#d2572f" },
  { bg: "#dff1ec", fg: "#1b5e57", border: "#1a9c76" }
];

function holPad(n) {
  return String(n).padStart(2, "0");
}

function holLocalDate(y, m, d) {
  return `${y}-${holPad(m)}-${holPad(d)}`;
}

function holDateOnly(value) {
  return value ? String(value).split("T")[0].split(" ")[0] : "";
}

function holAsArray(value) {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  for (const key of ["data", "items", "rows", "holidays", "teamHolidays", "requests", "result", "ledger", "extraHours", "extraHoursLedger"]) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function holPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function holBool(value) {
  if (value === true || value === 1) return true;
  if (typeof value === "string") return ["true", "1", "yes"].includes(value.toLowerCase());
  return false;
}

function holUkDate(value) {
  const d = holDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function holAddDays(dateText, days) {
  const p = dateText.split("-").map(Number);
  const d = new Date(p[0], p[1] - 1, p[2]);
  d.setDate(d.getDate() + days);
  return holLocalDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

function holMonthStart(dateText) {
  const d = dateText ? new Date(Number(dateText.slice(0, 4)), Number(dateText.slice(5, 7)) - 1, 1) : new Date();
  return holLocalDate(d.getFullYear(), d.getMonth() + 1, 1);
}

function holMonthTitle(dateText) {
  const d = new Date(Number(dateText.slice(0, 4)), Number(dateText.slice(5, 7)) - 1, 1);
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}

function holMonthRange(dateText) {
  const start = holMonthStart(dateText);
  const p = start.split("-").map(Number);
  const gridStart = new Date(p[0], p[1] - 1, 1);
  const offset = (gridStart.getDay() + 6) % 7;
  gridStart.setDate(gridStart.getDate() - offset);

  const dates = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(d.getDate() + i);
    dates.push(holLocalDate(d.getFullYear(), d.getMonth() + 1, d.getDate()));
  }
  return dates;
}

function holIsWeekend(dateText) {
  const p = dateText.split("-").map(Number);
  const day = new Date(p[0], p[1] - 1, p[2]).getDay();
  return day === 0 || day === 6;
}

function holDayOfWeek(dateText) {
  const p = dateText.split("-").map(Number);
  return new Date(p[0], p[1] - 1, p[2]).getDay();
}

// Is this one of the logged-in person's working days (per their working pattern)?
function holIsMyWorkDay(dateText) {
  return holidaysState.workDays.includes(holDayOfWeek(dateText));
}

// Does the person on a team-holiday row normally work this day? Falls back to Mon–Fri.
function holRowWorksOn(row, dateText) {
  const days = holPick(row, "workDays", "WorkDays");
  return (Array.isArray(days) && days.length ? days : [1, 2, 3, 4, 5]).includes(holDayOfWeek(dateText));
}

function holBankForDate(dateText) {
  return holidaysState.bankHolidays.find(b => holDateOnly(holPick(b, "holidayDate", "HolidayDate")) === dateText);
}

function holRowsForDate(dateText) {
  return holidaysState.teamHolidays.filter(h => {
    const start = holDateOnly(holPick(h, "startDate", "StartDate"));
    const end = holDateOnly(holPick(h, "endDate", "EndDate"));
    const status = String(holPick(h, "status", "Status") || "").toLowerCase();
    return status === "booked" && dateText >= start && dateText <= end;
  });
}

function holCurrentHolidayYear() {
  const now = new Date();
  const year = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    start: holLocalDate(year, 4, 1),
    end: holLocalDate(year + 1, 3, 31),
    label: `${year}/${String(year + 1).slice(2)}`
  };
}

function holWorkingDays(start, end) {
  if (!start || !end) return 0;

  let days = 0;
  for (let d = start; d <= end; d = holAddDays(d, 1)) {
    if (!holIsMyWorkDay(d) || holBankForDate(d)) continue;
    days++;
  }

  return holidaysState.halfDay ? days * 0.5 : days;
}

function holSelectedRangeText() {
  const start = holidaysState.selectedStart;
  const end = holidaysState.selectedEnd || start;
  const days = holWorkingDays(start, end);
  const hours = days * Number(holidaysState.hoursPerDay || 7.5);
  return { start, end, days, hours };
}

function holExtraBalance() {
  return holidaysState.extraHours.reduce((sum, row) => {
    return sum + Number(holPick(row, "hours", "Hours") || 0);
  }, 0);
}

function holPersonKey(row) {
  return String(
    holPick(row, "userId", "UserId") ||
    holPick(row, "fullName", "FullName") ||
    holPick(row, "username", "Username") ||
    "unknown"
  );
}

function holPersonStyle(row) {
  const key = holPersonKey(row);
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = ((hash << 5) - hash) + key.charCodeAt(i);
  const colour = holidayPersonPalette[Math.abs(hash) % holidayPersonPalette.length];
  return `--person-bg:${colour.bg};--person-fg:${colour.fg};--person-border:${colour.border};`;
}

function holBookedWorkingDays(row, yearStart, yearEnd) {
  let start = holDateOnly(holPick(row, "startDate", "StartDate"));
  let end = holDateOnly(holPick(row, "endDate", "EndDate"));

  if (!start || !end) return 0;
  if (end < yearStart || start > yearEnd) return 0;

  if (start < yearStart) start = yearStart;
  if (end > yearEnd) end = yearEnd;

  const isHalfDay = holBool(holPick(row, "isHalfDay", "IsHalfDay"));

  // Count only the person's working days (per their pattern), skipping bank holidays.
  let days = 0;
  for (let d = start; d <= end; d = holAddDays(d, 1)) {
    if (!holIsMyWorkDay(d) || holBankForDate(d)) continue;
    days += isHalfDay ? 0.5 : 1;
  }

  return days;
}

function holAnnualTakenDays() {
  const year = holCurrentHolidayYear();

  return holidaysState.myHolidays.reduce((sum, row) => {
    const status = String(holPick(row, "status", "Status") || "").toLowerCase();
    const extra = holBool(holPick(row, "usesExtraHoursWorked", "UsesExtraHoursWorked"));
    if (status !== "booked" || extra) return sum;
    return sum + holBookedWorkingDays(row, year.start, year.end);
  }, 0);
}

function holExtraTakenHours() {
  const year = holCurrentHolidayYear();

  return holidaysState.myHolidays.reduce((sum, row) => {
    const status = String(holPick(row, "status", "Status") || "").toLowerCase();
    const extra = holBool(holPick(row, "usesExtraHoursWorked", "UsesExtraHoursWorked"));
    if (status !== "booked" || !extra) return sum;

    const days = holBookedWorkingDays(row, year.start, year.end);
    return sum + (days * Number(holidaysState.hoursPerDay || 7.5));
  }, 0);
}

function holSortLatestFirst(a, b) {
  const aCreated = holPick(a, "createdAt", "CreatedAt") || "";
  const bCreated = holPick(b, "createdAt", "CreatedAt") || "";
  const aStart = holPick(a, "startDate", "StartDate") || "";
  const bStart = holPick(b, "startDate", "StartDate") || "";

  const byCreated = String(bCreated).localeCompare(String(aCreated));
  if (byCreated !== 0) return byCreated;

  return String(bStart).localeCompare(String(aStart));
}

function holRenderBalances() {
  const host = document.getElementById("holidayBalanceGrid");
  if (!host) return;

  const year = holCurrentHolidayYear();
  const taken = holAnnualTakenDays();
  const remaining = holidaysState.annualAllowanceDays - taken;
  const extraBal = holExtraBalance();
  const extraTaken = holExtraTakenHours();

  host.innerHTML = `
    <article class="holiday-balance-tile">
      <span>Holiday year</span>
      <strong>${year.label}</strong>
      <small>${holUkDate(year.start)} to ${holUkDate(year.end)}</small>
    </article>
    <article class="holiday-balance-tile">
      <span>Annual allocation</span>
      <strong>${holidaysState.annualAllowanceDays}</strong>
      <small>days</small>
    </article>
    <article class="holiday-balance-tile">
      <span>Annual taken</span>
      <strong>${taken.toFixed(1)}</strong>
      <small>days booked in year</small>
    </article>
    <article class="holiday-balance-tile warn">
      <span>Annual remaining</span>
      <strong>${remaining.toFixed(1)}</strong>
      <small>days left</small>
    </article>
    <article class="holiday-balance-tile extra">
      <span>Extra hours balance</span>
      <strong>${extraBal.toFixed(2)}h</strong>
      <small>${extraTaken.toFixed(2)}h booked as extra leave</small>
    </article>
  `;
}

function holUpdateSummary() {
  const el = document.getElementById("holidaySummaryRow");
  if (!el) return;

  const { start, end, days, hours } = holSelectedRangeText();
  const label = holidaysState.leaveType === "Extra" ? "Extra Hours Leave" : "Annual Leave";
  const extraBal = holExtraBalance();
  const blocked = holidaysState.leaveType === "Extra" && hours > extraBal;

  el.classList.toggle("extra", holidaysState.leaveType === "Extra");
  el.classList.toggle("blocked", blocked);

  if (!start) {
    el.innerHTML = `
      <span><b>Selection:</b> Click a start date, then click an end date.</span>
      <span>Bank holidays and your non-working days are greyed out and not selectable.</span>
    `;
    return;
  }

  el.innerHTML = `
    <span><b>${label}</b></span>
    <span>Start: <b>${holUkDate(start)}</b></span>
    <span>End: <b>${holUkDate(end)}</b></span>
    <span>Duration: <b>${days}</b> working day(s)</span>
    <span>Hours: <b>${hours.toFixed(2)}</b></span>
    <span>${holidaysState.halfDay ? "Half-day selected" : "Full-day selected"}</span>
    ${blocked ? `<span><b>Blocked:</b> only ${extraBal.toFixed(2)}h extra balance available</span>` : ""}
  `;
}

function holClearSelection() {
  holidaysState.selectedStart = "";
  holidaysState.selectedEnd = "";
  holUpdateSummary();
  holRenderCalendar();
}

function holSelectDate(dateText) {
  if (holBankForDate(dateText)) {
    showToast("Bank holidays cannot be selected for annual leave.", "error");
    return;
  }

  if (!holIsMyWorkDay(dateText)) {
    const dayName = new Date(`${dateText}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long" });
    showToast(holIsWeekend(dateText)
      ? "Weekends are not selectable for holiday booking."
      : `${dayName} isn't one of your working days${holidaysState.patternName ? ` (${holidaysState.patternName})` : ""}.`, "error");
    return;
  }

  if (!holidaysState.selectedStart || holidaysState.selectedEnd) {
    holidaysState.selectedStart = dateText;
    holidaysState.selectedEnd = "";
  } else if (dateText < holidaysState.selectedStart) {
    holidaysState.selectedEnd = holidaysState.selectedStart;
    holidaysState.selectedStart = dateText;
  } else {
    holidaysState.selectedEnd = dateText;
  }

  holUpdateSummary();
  holRenderCalendar();
}

function holIsInSelectedRange(dateText) {
  const start = holidaysState.selectedStart;
  const end = holidaysState.selectedEnd || start;
  if (!start) return false;
  return dateText >= start && dateText <= end;
}

function holRenderCalendar() {
  const grid = document.getElementById("holidayCalendarGrid");
  if (!grid) return;

  const monthStart = holidaysState.currentMonth || holMonthStart();
  document.getElementById("holidayMonthTitle").textContent = holMonthTitle(monthStart);

  const month = Number(monthStart.slice(5, 7)) - 1;
  const dates = holMonthRange(monthStart);

  grid.innerHTML = `
    ${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => `<div class="holiday-weekday">${d}</div>`).join("")}
    ${dates.map(dateText => {
      const p = dateText.split("-").map(Number);
      const d = new Date(p[0], p[1] - 1, p[2]);
      const outside = d.getMonth() !== month;
      const bank = holBankForDate(dateText);
      // A booking spans its whole date range, but a person is only actually off on
      // days they normally work — so drop rows for people who don't work this day
      // (weekends for most people, Fridays for a Mon–Thu pattern, etc.).
      const rows = bank ? [] : holRowsForDate(dateText).filter(r => holRowWorksOn(r, dateText));
      const annual = rows.filter(r => !holBool(holPick(r, "usesExtraHoursWorked", "UsesExtraHoursWorked")));
      const extra = rows.filter(r => holBool(holPick(r, "usesExtraHoursWorked", "UsesExtraHoursWorked")));
      const range = holIsInSelectedRange(dateText);
      const boundary = dateText === holidaysState.selectedStart || dateText === holidaysState.selectedEnd;
      const myNonWorking = !holIsMyWorkDay(dateText);
      // Weekends keep their existing styling; a weekday you don't work gets its own.
      const dayClass = myNonWorking ? (holIsWeekend(dateText) ? "weekend" : "non-working") : "";

      const isNonWorkingDay = holIsWeekend(dateText) || !!bank;
      const personChips = rows.slice(0, 4).map(row => {
        const name = holPick(row, "fullName", "FullName") || "Holiday";
        const extraRow = holBool(holPick(row, "usesExtraHoursWorked", "UsesExtraHoursWorked"));
        return `<span class="holiday-person-chip" style="${holPersonStyle(row)}">${extraRow ? "Extra" : "Annual"}: ${projEsc(name)}</span>`;
      }).join("");

      const more = rows.length > 4
        ? `<span class="holiday-day-label bank">+${rows.length - 4} more</span>`
        : "";

      // Presence chips — show on non-weekend days
      const presenceForDay = isNonWorkingDay ? [] : holPresenceForDate(dateText);
      const presenceChips  = presenceForDay.map(p => holPresenceChip(p)).join("");

      const labels = [
        bank ? `<span class="holiday-day-label bank">${projEsc(holPick(bank, "holidayName", "HolidayName") || "Bank Holiday")}</span>` : "",
        dayClass === "non-working" && !outside ? `<span class="holiday-day-label nonwork">Non-working day</span>` : "",
        personChips,
        presenceChips,
        more
      ].join("");

      return `
        <button type="button"
          class="holiday-day ${outside ? "outside-month" : ""} ${dayClass} ${bank ? "bank" : ""} ${range ? "range" : ""} ${boundary ? "selected" : ""} ${annual.length ? "has-annual" : ""} ${extra.length ? "has-extra" : ""}"
          data-holiday-date="${dateText}">
          <span class="holiday-day-number">${d.getDate()}</span>
          ${labels}
        </button>
      `;
    }).join("")}
  `;

  grid.querySelectorAll("[data-holiday-date]").forEach(btn => {
    btn.addEventListener("click", () => holSelectDate(btn.dataset.holidayDate));
  });
}

function holFilterRows(inputId, containerId) {
  const q = String(document.getElementById(inputId)?.value || "").toLowerCase();
  document.querySelectorAll(`#${containerId} .holiday-row`).forEach(row => {
    row.style.display = !q || String(row.innerText || "").toLowerCase().includes(q) ? "" : "none";
  });
}

function holRowHtml(row, showUser = false) {
  const extra = holBool(holPick(row, "usesExtraHoursWorked", "UsesExtraHoursWorked"));
  const status = String(holPick(row, "status", "Status") || "");
  const cancelled = status.toLowerCase() === "cancelled";
  const id = holPick(row, "holidayRequestId", "HolidayRequestId");
  const userName = holPick(row, "fullName", "FullName") || "";

  return `
    <div class="holiday-row ${extra ? "extra" : ""} ${cancelled ? "cancelled" : ""}" style="${holPersonStyle(row)}">
      ${showUser
        ? `<span class="holiday-row-user"><i class="holiday-user-dot"></i>User: <b>${projEsc(userName)}</b></span>`
        : `<span>Type: <b>${extra ? "Extra Hours" : "Annual Leave"}</b></span>`
      }
      <span>Start: <b>${holUkDate(holPick(row, "startDate", "StartDate"))}</b></span>
      <span>End: <b>${holUkDate(holPick(row, "endDate", "EndDate"))}</b></span>
      <span>${holBool(holPick(row, "isHalfDay", "IsHalfDay")) ? "<b>Half day</b>" : "<b>Full day</b>"}</span>
      <span>Status: <b>${projEsc(status)}</b></span>
      <span>Notes: ${projEsc(holPick(row, "notes", "Notes") || "")}</span>
      ${!showUser && !cancelled ? `<button type="button" class="danger-btn" data-cancel-holiday="${id}">Cancel</button>` : `<span></span>`}
    </div>
  `;
}

function holRenderLedgers() {
  const myHost = document.getElementById("myHolidayLedgerRows");
  const teamHost = document.getElementById("teamHolidayLedgerRows");

  myHost.innerHTML = holidaysState.myHolidays.length
    ? holidaysState.myHolidays.slice().sort(holSortLatestFirst).map(row => holRowHtml(row, false)).join("")
    : `<div class="empty-state">No holiday records found.</div>`;

  teamHost.innerHTML = holidaysState.teamHolidays.length
    ? holidaysState.teamHolidays.slice().sort(holSortLatestFirst).map(row => holRowHtml(row, true)).join("")
    : `<div class="empty-state">No team holiday records found.</div>`;

  document.querySelectorAll("[data-cancel-holiday]").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Cancel this holiday request?")) return;
      try {
        await api.cancelHoliday(Number(btn.dataset.cancelHoliday));
        showToast("Holiday cancelled.", "success");
        await holLoadData();
      } catch (error) {
        showToast(error.message, "error");
      }
    });
  });

  holRenderExtraHoursLedger();
}

function holUkDate(val) {
  const s = String(val || "").split("T")[0];
  const p = s.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s;
}

function holRenderExtraHoursLedger() {
  const accruedHost  = document.getElementById("extraHoursAccruedRows");
  const holEntryHost = document.getElementById("extraHoursHolidayRows");
  const balEl        = document.getElementById("extraHoursBalanceDisplay");

  const balance  = holidaysState.extraHours.reduce((s, r) => s + Number(r.hours||r.Hours||0), 0);
  if (balEl) balEl.textContent = balance.toFixed(2) + "h";

  // ── Accrued hours (timesheet-based) ───────────────────────────────────────
  if (accruedHost) {
    const rows = [...holidaysState.accrued].sort((a, b) =>
      String(b.entryDate||b.EntryDate).localeCompare(String(a.entryDate||a.EntryDate)));

    if (!rows.length) {
      accruedHost.innerHTML = '<div class="empty-state">No accrued hours yet. Extra hours accrue when you work beyond 8 hours in a day.</div>';
    } else {
      let running = 0;
      // Calculate running total oldest → newest, display newest first
      const withBalance = [...rows].reverse().map(r => {
        running += Number(r.hours||r.Hours||0);
        return { ...r, _running: running };
      }).reverse();

      accruedHost.innerHTML = `
        <div style="overflow-x:auto;">
          <table class="ledger-table">
            <thead><tr>
              <th>Week ending</th><th>Hours accrued</th>
              <th>Running balance</th><th>Week commencing</th>
            </tr></thead>
            <tbody>${withBalance.map(r => {
              const hrs     = Number(r.hours||r.Hours||0);
              const date    = holUkDate(r.entryDate||r.EntryDate);
              const reason  = r.reason||r.Reason||"";
              const col     = hrs >= 0 ? "var(--green)" : "var(--red)";
              return `<tr>
                <td>${date}</td>
                <td style="color:${col};font-weight:700;">${hrs>=0?"+":""}${hrs.toFixed(2)}h</td>
                <td style="font-weight:700;">${r._running.toFixed(2)}h</td>
                <td style="color:var(--muted);font-size:11px;">${projEsc(reason)}</td>
              </tr>`;
            }).join("")}</tbody>
          </table>
        </div>`;
    }

    // Wire search
    const search = document.getElementById("extraHoursAccruedSearch");
    if (search) {
      search.oninput = () => {
        const q = search.value.toLowerCase();
        accruedHost.querySelectorAll("tbody tr").forEach(tr => {
          tr.style.display = !q || tr.innerText.toLowerCase().includes(q) ? "" : "none";
        });
      };
    }
  }

  // ── Holiday transactions (HolidayUsed / HolidayRefund) ────────────────────
  if (holEntryHost) {
    const rows = [...holidaysState.holidayEntries].sort((a, b) =>
      String(b.entryDate||b.EntryDate).localeCompare(String(a.entryDate||a.EntryDate)));

    if (!rows.length) {
      holEntryHost.innerHTML = '<div class="empty-state">No holiday transactions. These appear when you book or cancel extra-hours leave.</div>';
    } else {
      holEntryHost.innerHTML = `
        <div style="overflow-x:auto;">
          <table class="ledger-table">
            <thead><tr>
              <th>Date</th><th>Type</th><th>Hours</th><th>Reason</th>
            </tr></thead>
            <tbody>${rows.map(r => {
              const hrs  = Number(r.hours||r.Hours||0);
              const type = r.entryType||r.EntryType||"";
              const col  = hrs >= 0 ? "var(--green)" : "var(--red)";
              const lbl  = type === "HolidayUsed"
                ? '<span style="color:var(--red);font-weight:700;">Holiday used</span>'
                : type === "HolidayRefund"
                  ? '<span style="color:var(--green);font-weight:700;">Holiday refund</span>'
                  : projEsc(type);
              return `<tr>
                <td>${holUkDate(r.entryDate||r.EntryDate)}</td>
                <td>${lbl}</td>
                <td style="color:${col};font-weight:700;">${hrs>=0?"+":""}${hrs.toFixed(2)}h</td>
                <td style="color:var(--muted);">${projEsc(r.reason||r.Reason||"")}</td>
              </tr>`;
            }).join("")}</tbody>
          </table>
        </div>`;
    }

    const search = document.getElementById("extraHoursHolidaySearch");
    if (search) {
      search.oninput = () => {
        const q = search.value.toLowerCase();
        holEntryHost.querySelectorAll("tbody tr").forEach(tr => {
          tr.style.display = !q || tr.innerText.toLowerCase().includes(q) ? "" : "none";
        });
      };
    }
  }
}

async function holLoadData() {
  const userId = holCurrentUserId();
  const month = holidaysState.currentMonth || holMonthStart();
  const range = holMonthRange(month);
  const start = holAddDays(range[0], -14);
  const end = holAddDays(range[41], 14);

  const [bankHolidays, myHolidays, teamHolidays, extraHours, presenceData, pattern] = await Promise.all([
    api.bankHolidays(start, end),
    api.myHolidays(userId),
    api.teamHolidays(),
    api.extraHours(userId),
    apiRequest(`/api/presence/team?from=${start}&to=${end}`).catch(() => []),
    api.workingPatternForUser(userId).catch(() => null)
  ]);

  // The person's working pattern drives which days count and the hours per day
  if (pattern) {
    const workDays = holPick(pattern, "workDays", "WorkDays");
    if (Array.isArray(workDays) && workDays.length) holidaysState.workDays = workDays.map(Number);
    holidaysState.hoursPerDay = Number(holPick(pattern, "dailyHours", "DailyHours") || 7.5);
    holidaysState.patternName = holPick(pattern, "patternName", "PatternName") || "";
  }

  holidaysState.bankHolidays = holAsArray(bankHolidays);
  holidaysState.myHolidays = holAsArray(myHolidays);
  holidaysState.teamHolidays = holAsArray(teamHolidays);
  // API may return split { accrued, holidayEntries, ledger } or flat array
  const extraData = extraHours || {};
  const flatLedger = Array.isArray(extraData)
    ? extraData
    : holAsArray(extraData.ledger || extraData);
  holidaysState.extraHours     = flatLedger;
  holidaysState.accrued        = Array.isArray(extraData)
    ? flatLedger.filter(r => (r.entryType||r.EntryType) === "Accrued")
    : holAsArray(extraData.accrued || flatLedger.filter(r => (r.entryType||r.EntryType) === "Accrued"));
  holidaysState.holidayEntries = Array.isArray(extraData)
    ? flatLedger.filter(r => (r.entryType||r.EntryType) !== "Accrued")
    : holAsArray(extraData.holidayEntries || flatLedger.filter(r => (r.entryType||r.EntryType) !== "Accrued"));

  holidaysState.presenceEntries = Array.isArray(presenceData) ? presenceData : [];

  holRenderBalances();
  holRenderCalendar();
  holRenderLedgers();
  holRenderPresenceToday();
  holUpdateSummary();
}

async function holBookHoliday() {
  const userId = holCurrentUserId();
  const { start, end, days, hours } = holSelectedRangeText();

  if (!start) {
    showToast("Select dates before booking.", "error");
    return;
  }

  if (days <= 0) {
    showToast("Selected range has no working days.", "error");
    return;
  }

  if (holidaysState.leaveType === "Extra" && hours > holExtraBalance()) {
    showToast(`Not enough extra-hours balance. Required ${hours.toFixed(2)}h, available ${holExtraBalance().toFixed(2)}h.`, "error");
    return;
  }

  // The backend works out the hours from the person's working pattern;
  // hoursPerDay is sent for information only.
  const payload = {
    userId,
    startDate: start,
    endDate: end,
    hoursPerDay: Number(holidaysState.hoursPerDay || 7.5),
    isHalfDay: holidaysState.halfDay,
    usesExtraHoursWorked: holidaysState.leaveType === "Extra",
    notes: document.getElementById("holidayNotes")?.value || ""
  };

  try {
    const result = await api.bookHoliday(payload);
    showToast(result.message || "Holiday booked.", "success");
    holClearSelection();
    document.getElementById("holidayNotes").value = "";
    await holLoadData();
  } catch (error) {
    showToast(error.message, "error");
  }
}

function holMoveMonth(offset) {
  const current = holidaysState.currentMonth || holMonthStart();
  const y = Number(current.slice(0, 4));
  const m = Number(current.slice(5, 7));
  const d = new Date(y, m - 1 + offset, 1);
  holidaysState.currentMonth = holLocalDate(d.getFullYear(), d.getMonth() + 1, 1);
  holLoadData().catch(error => showToast(error.message, "error"));
}

function holRenderShell() {
  const host = document.getElementById("holidayContent");
  host.classList.remove("placeholder-panel");

  holidaysState.currentMonth = holMonthStart();
  holidaysState.selectedStart = "";
  holidaysState.selectedEnd = "";

  host.innerHTML = `
    <div class="holidays-shell">
      <section class="holiday-balance-card">
        <div id="holidayBalanceGrid" class="holiday-balance-grid"></div>
      </section>

      <!-- TODAY'S STATUS PANEL -->
      <section class="presence-today-card">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
          <h3 style="margin:0;font-size:15px;font-weight:700;">Where is everyone today?</h3>
          <button type="button" id="logPresenceBtn" class="secondary-btn" style="font-size:12px;padding:6px 14px;">📍 Log my status</button>
        </div>
        <div id="presenceTodayGrid" style="display:flex;flex-wrap:wrap;gap:8px;">
          <span style="color:var(--muted);font-size:13px;">Loading…</span>
        </div>
      </section>

      <section class="holiday-top-card">
        <div class="holiday-controls-grid">
          <label>
            Leave type
            <select id="holidayLeaveType">
              <option value="Annual">Annual Leave</option>
              <option value="Extra">Extra Hours Leave</option>
            </select>
          </label>

          <label>
            Notes
            <input id="holidayNotes" placeholder="Optional note..." />
          </label>

          <label style="display:flex; gap:8px; align-items:center; min-height:38px;">
            <input id="holidayHalfDay" type="checkbox" style="width:auto; min-height:auto;" />
            Half day
          </label>

          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" id="bookHolidayBtn" class="primary-btn">Book holiday</button>
            <button type="button" id="clearHolidaySelectionBtn" class="secondary-btn">Clear selection</button>
          </div>
        </div>

        <div id="holidaySummaryRow" class="holiday-summary-row"></div>
      </section>

      <section class="holiday-calendar-card">
        <div class="holiday-calendar-header">
          <h3 id="holidayMonthTitle">Calendar</h3>
          <div class="holiday-calendar-nav">
            <button type="button" id="holidayPrevMonth" class="secondary-btn">Previous</button>
            <button type="button" id="holidayThisMonth" class="secondary-btn">This month</button>
            <button type="button" id="holidayNextMonth" class="secondary-btn">Next</button>
          </div>
        </div>
        <div id="holidayCalendarGrid" class="holiday-calendar-grid"></div>
      </section>

      <section class="holiday-ledger-card">
        <div class="holiday-ledger-grid">
          <details class="holiday-ledger-details" open>
            <summary>My Holidays</summary>
            <div class="holiday-ledger-inner">
              <input id="myHolidaySearch" class="holiday-ledger-search" type="search" placeholder="Search my holidays..." />
              <div id="myHolidayLedgerRows" class="holiday-row-list"></div>
            </div>
          </details>

          <details class="holiday-ledger-details">
            <summary>Team Planner List</summary>
            <div class="holiday-ledger-inner">
              <input id="teamHolidaySearch" class="holiday-ledger-search" type="search" placeholder="Search team planner..." />
              <div id="teamHolidayLedgerRows" class="holiday-row-list"></div>
            </div>
          </details>

          <details class="holiday-ledger-details">
            <summary>Extra Hours Accrued — Balance: <span id="extraHoursBalanceDisplay">0.00h</span></summary>
            <div class="holiday-ledger-inner">
              <p style="font-size:12px;color:var(--muted);margin:0 0 8px;">
                Running total of extra hours earned by working beyond 8h/day, or any hours on weekends and bank holidays.
                This accrues automatically each time a timesheet week is saved or submitted.
              </p>
              <input id="extraHoursAccruedSearch" class="holiday-ledger-search" type="search" placeholder="Search accrued hours..." />
              <div id="extraHoursAccruedRows"></div>
            </div>
          </details>

          <details class="holiday-ledger-details">
            <summary>Extra Hours Leave Taken</summary>
            <div class="holiday-ledger-inner">
              <p style="font-size:12px;color:var(--muted);margin:0 0 8px;">
                Hours debited when booking extra-hours leave, or refunded when cancelled.
              </p>
              <input id="extraHoursHolidaySearch" class="holiday-ledger-search" type="search" placeholder="Search transactions..." />
              <div id="extraHoursHolidayRows"></div>
            </div>
          </details>
        </div>
      </section>
    </div>
  `;

  document.getElementById("holidayLeaveType").addEventListener("change", event => {
    holidaysState.leaveType = event.target.value;
    holUpdateSummary();
  });

  document.getElementById("holidayHalfDay").addEventListener("change", event => {
    holidaysState.halfDay = event.target.checked;
    holUpdateSummary();
  });

  document.getElementById("bookHolidayBtn").addEventListener("click", () => holBookHoliday());
  document.getElementById("clearHolidaySelectionBtn").addEventListener("click", holClearSelection);
  document.getElementById("holidayPrevMonth").addEventListener("click", () => holMoveMonth(-1));
  document.getElementById("holidayNextMonth").addEventListener("click", () => holMoveMonth(1));
  document.getElementById("holidayThisMonth").addEventListener("click", () => {
    holidaysState.currentMonth = holMonthStart();
    holLoadData().catch(error => showToast(error.message, "error"));
  });

  document.getElementById("myHolidaySearch").addEventListener("input", () => holFilterRows("myHolidaySearch", "myHolidayLedgerRows"));
  document.getElementById("teamHolidaySearch").addEventListener("input", () => holFilterRows("teamHolidaySearch", "teamHolidayLedgerRows"));

  document.getElementById("logPresenceBtn").addEventListener("click", holShowPresenceModal);
}

const holidaysModule = {
  async load() {
    if (!document.getElementById("holidayCalendarGrid")) {
      holRenderShell();
    }
    await holLoadData();
  }
};

// ============================================================
// PRESENCE — RENDER TODAY'S STATUS
// ============================================================

function holRenderPresenceToday() {
  const host = document.getElementById("presenceTodayGrid");
  if (!host) return;

  const today   = holDateOnly(new Date().toISOString());
  const todayEntries = holidaysState.presenceEntries.filter(p => {
    const s = holDateOnly(holPick(p, "startDate", "StartDate"));
    const e = holDateOnly(holPick(p, "endDate",   "EndDate"));
    return today >= s && today <= e;
  });

  if (!todayEntries.length) {
    host.innerHTML = `<span style="color:var(--muted);font-size:13px;">No status logged for today — everyone is in the office or not logged.</span>`;
    return;
  }

  host.innerHTML = todayEntries.map(p => {
    const type = holPick(p, "presenceType", "PresenceType") || "";
    const cfg  = PRESENCE_CONFIG[type] || { label: type, emoji: "📍", colour: "#5b6e84", bg: "#f7fafd" };
    const name = holPick(p, "fullName", "FullName") || "";
    const note = holPick(p, "notes", "Notes") || "";
    const id   = holPick(p, "presenceEntryId", "PresenceEntryId");
    const uid  = holPick(p, "userId", "UserId");
    const isMe = Number(uid) === holCurrentUserId();

    return `<div style="background:${cfg.bg};border:1px solid ${cfg.colour}44;border-radius:14px;padding:10px 14px;display:flex;align-items:center;gap:10px;min-width:180px;">
      <span style="font-size:20px;">${cfg.emoji}</span>
      <div style="flex:1;">
        <div style="font-weight:700;font-size:13px;">${projEsc(name)}</div>
        <div style="font-size:11px;color:${cfg.colour};font-weight:600;">${projEsc(cfg.label)}</div>
        ${note ? `<div style="font-size:11px;color:var(--muted);margin-top:2px;">${projEsc(note)}</div>` : ""}
      </div>
      ${isMe ? `<button type="button" data-delete-presence="${id}" style="width:24px;height:24px;border:1px solid ${cfg.colour}44;border-radius:999px;background:#fff;cursor:pointer;font-size:12px;color:var(--muted);">✕</button>` : ""}
    </div>`;
  }).join("");

  // Delete button
  host.querySelectorAll("[data-delete-presence]").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("Remove your status for today?")) return;
      try {
        await apiRequest("/api/presence/delete", {
          method: "POST",
          body: JSON.stringify({ presenceEntryId: Number(btn.dataset.deletePresence) })
        });
        showToast("Status removed.", "success");
        await holLoadData();
      } catch(e) { showToast(e.message, "error"); }
    });
  });
}

// ============================================================
// PRESENCE — LOG STATUS MODAL
// ============================================================

function holShowPresenceModal() {
  document.getElementById("presenceModal")?.remove();

  const today = holDateOnly(new Date().toISOString());
  const typeOptions = Object.entries(PRESENCE_CONFIG).map(([key, cfg]) =>
    `<button type="button" class="presence-type-btn" data-type="${key}"
      style="background:${cfg.bg};border:2px solid transparent;border-radius:14px;padding:12px 16px;cursor:pointer;text-align:left;display:flex;align-items:center;gap:10px;transition:border-color .15s;">
      <span style="font-size:22px;">${cfg.emoji}</span>
      <span style="font-weight:700;font-size:13px;color:${cfg.colour};">${cfg.label}</span>
    </button>`
  ).join("");

  const modal = document.createElement("div");
  modal.id = "presenceModal";
  modal.style.cssText = "position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;";
  modal.innerHTML = `
    <div id="presenceBackdrop" style="position:absolute;inset:0;background:rgba(27, 43, 61,0.45);backdrop-filter:blur(3px);"></div>
    <div style="position:relative;background:#fff;border-radius:24px;box-shadow:0 32px 80px rgba(27, 43, 61,0.25);width:min(480px,95vw);max-height:85vh;display:flex;flex-direction:column;z-index:1;">
      <div style="display:flex;align-items:center;justify-content:space-between;padding:20px 24px 16px;border-bottom:1px solid var(--line);">
        <h3 style="margin:0;font-size:16px;font-weight:700;">📍 Log my status</h3>
        <button id="presenceModalClose" style="width:32px;height:32px;border:1px solid var(--line);border-radius:999px;background:var(--surface-soft);cursor:pointer;font-size:14px;color:var(--muted);">✕</button>
      </div>
      <div style="padding:20px 24px;overflow-y:auto;flex:1;">

        <p style="font-size:12px;color:var(--muted);margin:0 0 14px;">Let the team know where you are. This doesn't affect your leave balance.</p>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px;">
          ${typeOptions}
        </div>

        <div id="presenceSelectedType" style="display:none;background:var(--surface-soft);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin-bottom:14px;font-size:13px;font-weight:700;"></div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">From
            <input type="date" id="presenceStart" value="${today}" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
          </label>
          <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);">To
            <input type="date" id="presenceEnd" value="${today}" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
          </label>
        </div>

        <label style="display:grid;gap:4px;font-size:12px;font-weight:700;color:var(--muted);margin-bottom:16px;">Note (optional)
          <input type="text" id="presenceNote" placeholder="e.g. At customer site, back Thursday" style="min-height:38px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;" />
        </label>

        <div id="presenceError" style="color:var(--red);font-size:12px;margin-bottom:10px;display:none;"></div>

        <button type="button" id="savePresenceBtn" class="primary-btn" style="width:100%;" disabled>Select a status type to save</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  let selectedType = null;

  const close = () => modal.remove();
  document.getElementById("presenceModalClose").addEventListener("click", close);
  document.getElementById("presenceBackdrop").addEventListener("click", close);

  // Type selection
  modal.querySelectorAll(".presence-type-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      modal.querySelectorAll(".presence-type-btn").forEach(b => b.style.borderColor = "transparent");
      const type  = btn.dataset.type;
      const cfg   = PRESENCE_CONFIG[type];
      btn.style.borderColor = cfg.colour;
      selectedType = type;

      const selEl = document.getElementById("presenceSelectedType");
      selEl.style.display = "";
      selEl.innerHTML = `${cfg.emoji} <span style="color:${cfg.colour};">${cfg.label}</span> selected`;

      const saveBtn = document.getElementById("savePresenceBtn");
      saveBtn.disabled     = false;
      saveBtn.textContent  = `Save — ${cfg.emoji} ${cfg.label}`;
    });
  });

  document.getElementById("savePresenceBtn").addEventListener("click", async () => {
    if (!selectedType) return;
    const start = document.getElementById("presenceStart").value;
    const end   = document.getElementById("presenceEnd").value;
    const note  = document.getElementById("presenceNote").value.trim();
    const errEl = document.getElementById("presenceError");

    if (!start || !end) { errEl.textContent = "Please select dates."; errEl.style.display = ""; return; }
    if (end < start)    { errEl.textContent = "End date must be on or after start date."; errEl.style.display = ""; return; }

    errEl.style.display = "none";
    document.getElementById("savePresenceBtn").textContent = "Saving…";
    document.getElementById("savePresenceBtn").disabled = true;

    try {
      await apiRequest("/api/presence/save", {
        method: "POST",
        body: JSON.stringify({
          userId:       holCurrentUserId(),
          startDate:    start + "T00:00:00",
          endDate:      end   + "T00:00:00",
          presenceType: selectedType,
          notes:        note || null
        })
      });
      showToast("Status logged.", "success");
      close();
      await holLoadData();
    } catch(e) {
      errEl.textContent  = e.message;
      errEl.style.display = "";
      document.getElementById("savePresenceBtn").textContent = "Save";
      document.getElementById("savePresenceBtn").disabled = false;
    }
  });
}
