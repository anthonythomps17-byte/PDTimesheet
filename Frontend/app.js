
// MISSING FUNCTION HOTFIX
// Older buttons still call this name. Keep it as a safe wrapper.
async function loadProjectFinancialDashboard() {
  try {
    if (typeof loadProjectControlData === "function") {
      projectAnalytics = await loadProjectControlData();
    } else if (api && typeof api.getProjectControlCards === "function") {
      projectAnalytics = await api.getProjectControlCards();
    } else if (api && typeof api.getProjectAnalytics === "function") {
      projectAnalytics = await api.getProjectAnalytics();
    }

    if (typeof renderDashboardProjectCards === "function") {
      await renderDashboardProjectCards();
    }

    if (typeof renderProjects === "function") {
      renderProjects();
    }

    if (typeof loadDashboard === "function") {
      await loadDashboard();
    }

    if (typeof loadReport === "function") {
      await loadReport();
    }
  } catch (err) {
    console.error("loadProjectFinancialDashboard failed:", err);
    if (typeof show === "function") {
      show({ error: err.message });
    }
  }
}

async function refreshProjectFinancialDashboard() {
  return loadProjectFinancialDashboard();
}



// PROJECT FIELD NORMALISATION HOTFIX
// Allows project dashboard/cards to handle camelCase, PascalCase, and mixed API results.
function pickField(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) {
      return row[name];
    }
  }
  return null;
}

function pickNumber(row, ...names) {
  const value = pickField(row, ...names);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normaliseProjectRow(project) {
  const projectId = pickField(project, "projectId", "ProjectId");
  const projectCode = pickField(project, "projectCode", "ProjectCode") || "";
  const projectName = pickField(project, "projectName", "ProjectName") || "Unnamed project";
  const internalOrderNumber = pickField(project, "internalOrderNumber", "InternalOrderNumber") || "";
  const projectManagerUserId = pickField(project, "projectManagerUserId", "ProjectManagerUserId");

  const status = pickField(project, "status", "Status") || "Active";
  const isActiveRaw = pickField(project, "isActive", "IsActive");
  const isActive = isActiveRaw === null ? true : Boolean(isActiveRaw);

  const budgetHours = pickNumber(project, "budgetHours", "BudgetHours");
  const budgetCost = pickNumber(project, "budgetCost", "BudgetCost");

  const actualHours = pickNumber(
    project,
    "actualHours",
    "ActualHours",
    "submittedTimesheetHours",
    "SubmittedTimesheetHours",
    "hoursUsed",
    "HoursUsed"
  );

  const actualCost = pickNumber(
    project,
    "actualCost",
    "ActualCost",
    "actualSpend",
    "ActualSpend",
    "projectSpend",
    "ProjectSpend",
    "costSpend",
    "CostSpend",
    "totalDetectedSpend",
    "TotalDetectedSpend",
    "totalSpend",
    "TotalSpend"
  );

  const remainingHours =
    pickField(project, "remainingHours", "RemainingHours") !== null
      ? pickNumber(project, "remainingHours", "RemainingHours")
      : budgetHours - actualHours;

  const remainingCost =
    pickField(project, "remainingCost", "RemainingCost") !== null
      ? pickNumber(project, "remainingCost", "RemainingCost")
      : budgetCost - actualCost;

  const hoursPercent =
    budgetHours > 0
      ? (actualHours / budgetHours) * 100
      : pickNumber(project, "percentUsed", "PercentUsed", "hoursBudgetPercent", "HoursBudgetPercent");

  const costPercent =
    budgetCost > 0
      ? (actualCost / budgetCost) * 100
      : pickNumber(project, "costPercentUsed", "CostPercentUsed", "costBudgetPercent", "CostBudgetPercent", "spendPercent", "SpendPercent");

  const startDate = pickField(project, "startDate", "StartDate");
  const targetEndDate = pickField(project, "targetEndDate", "TargetEndDate");

  let timeUsedPercent = pickNumber(project, "timeUsedPercent", "TimeUsedPercent");

  if (!timeUsedPercent && startDate && targetEndDate) {
    const start = new Date(startDate);
    const end = new Date(targetEndDate);
    const today = new Date();

    if (end > start) {
      timeUsedPercent = Math.max(0, Math.min(100, ((today - start) / (end - start)) * 100));
    }
  }

  let riskClass = "green";

  if (hoursPercent >= 100 || costPercent >= 100 || timeUsedPercent >= 100) {
    riskClass = "red";
  } else if (hoursPercent >= 75 || costPercent >= 75 || timeUsedPercent >= 75) {
    riskClass = "amber";
  }

  const suppliedRisk = String(pickField(project, "riskLevel", "RiskLevel") || "").toLowerCase();
  if (suppliedRisk.includes("red")) riskClass = "red";
  if (suppliedRisk.includes("amber")) riskClass = "amber";

  const budgetRisk =
    pickField(project, "budgetRisk", "BudgetRisk") ||
    (costPercent >= 100
      ? "Cost budget exceeded"
      : costPercent >= 75
        ? "Cost approaching budget"
        : "Cost on track");

  const timeRisk =
    pickField(project, "timeRisk", "TimeRisk") ||
    (hoursPercent >= 100
      ? "Time budget exceeded"
      : hoursPercent >= 75
        ? "Time approaching budget"
        : "Time on track");

  return {
    raw: project,
    projectId,
    projectCode,
    projectName,
    internalOrderNumber,
    projectManagerUserId,
    budgetHours,
    budgetCost,
    actualHours,
    actualCost,
    remainingHours,
    remainingCost,
    hoursPercent,
    costPercent,
    timeUsedPercent,
    riskClass,
    budgetRisk,
    timeRisk,
    status,
    isActive,
    startDate,
    targetEndDate
  };
}

function getProjectManagerNameFlexible(userId) {
  const id = Number(userId);
  const manager = (users || []).find(u => Number(u.userId ?? u.UserId) === id);
  return manager
    ? (manager.fullName || manager.FullName || manager.username || manager.Username)
    : "Not assigned";
}

// NAVIGATION HOTFIX - keeps tabs working even if a later widget has an error
function initialiseNavigation() {
  const buttons = document.querySelectorAll(".nav-btn");
  const sections = document.querySelectorAll(".page-section");

  buttons.forEach(button => {
    button.onclick = () => {
      const targetPage = button.dataset.page;

      buttons.forEach(btn => btn.classList.remove("active"));
      button.classList.add("active");

      sections.forEach(section => {
        section.classList.remove("active-page");
        section.style.display = "none";
      });

      const target = document.getElementById(targetPage);
      if (target) {
        target.classList.add("active-page");
        target.style.display = "block";
      }
    };
  });

  const activeButton = document.querySelector(".nav-btn.active") || buttons[0];
  if (activeButton) {
    activeButton.click();
  }
}

document.addEventListener("DOMContentLoaded", initialiseNavigation);

let currentUser = null;
let currentUserId = null;

let projects = [];
let projectAnalytics = [];
let projectFinancialDashboard = null;
let departments = [];
let users = [];
let currentTimesheet = null;
let currentAllocation = null;
let currentExtraHoursBalance = 0;
let currentTeamHolidayData = [];
let bankHolidays = [];
let currentReportData = null;
let currentDonutMode = "all";

let costAccountCodes = [];
let costCentres = [];
let currentCostReports = [];

let calendarMonth = new Date();
calendarMonth.setDate(1);

const loginScreen = document.getElementById("loginScreen");
const appScreen = document.getElementById("appScreen");
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const loginMessage = document.getElementById("loginMessage");
const usernameInput = document.getElementById("usernameInput");
const passwordInput = document.getElementById("passwordInput");
const userBadge = document.getElementById("userBadge");

const navButtons = document.querySelectorAll(".nav-btn");
const pageSections = document.querySelectorAll(".page-section");

const weekStartInput = document.getElementById("weekStart");
const rowsBody = document.getElementById("timesheetRows");
const output = document.getElementById("output");
const totalHoursEl = document.getElementById("totalHours");
const weekStatus = document.getElementById("weekStatus");

const baseHoursEl = document.getElementById("baseHours");
const bankHolidayDeductionEl = document.getElementById("bankHolidayDeduction");
const holidayDeductionEl = document.getElementById("holidayDeduction");
const allocatedHoursEl = document.getElementById("allocatedHours");
const hoursDifferenceEl = document.getElementById("hoursDifference");
const extraHoursBalanceEl = document.getElementById("extraHoursBalance");

const holidayStart = document.getElementById("holidayStart");
const holidayEnd = document.getElementById("holidayEnd");
const holidayHours = document.getElementById("holidayHours");
const holidayHalfDay = document.getElementById("holidayHalfDay");
const holidayUseExtraHours = document.getElementById("holidayUseExtraHours");
const holidayNotes = document.getElementById("holidayNotes");
const myHolidays = document.getElementById("myHolidays");
const teamHolidays = document.getElementById("teamHolidays");

const annualAllowanceDays = document.getElementById("annualAllowanceDays");
const annualLeaveTakenDays = document.getElementById("annualLeaveTakenDays");
const annualLeaveRemainingDays = document.getElementById("annualLeaveRemainingDays");
const holidayExtraHoursBalance = document.getElementById("holidayExtraHoursBalance");
const annualLeaveLedger = document.getElementById("annualLeaveLedger");
const extraHoursLedger = document.getElementById("extraHoursLedger");


const teamCalendar = document.getElementById("teamCalendar");
const calendarMonthLabel = document.getElementById("calendarMonthLabel");
const prevMonthBtn = document.getElementById("prevMonthBtn");
const nextMonthBtn = document.getElementById("nextMonthBtn");

const dashWorked = document.getElementById("dashWorked");
const dashAllocated = document.getElementById("dashAllocated");
const dashUtilisation = document.getElementById("dashUtilisation");
const dashExtraHours = document.getElementById("dashExtraHours");
const dashHolidayCount = document.getElementById("dashHolidayCount");
const dashProjectSplit = document.getElementById("dashProjectSplit");
const dashDepartmentSplit = document.getElementById("dashDepartmentSplit");

const reportRangeSelect = document.getElementById("reportRangeSelect");
const reportFromDate = document.getElementById("reportFromDate");
const reportToDate = document.getElementById("reportToDate");
const loadReportBtn = document.getElementById("loadReportBtn");
const exportReportBtn = document.getElementById("exportReportBtn");
const projectSupportDonut = document.getElementById("projectSupportDonut");
const dashboardProjectCards = document.getElementById("dashboardProjectCards");
const dashboardExtraHoursLedger = document.getElementById("dashboardExtraHoursLedger");
const dashboardTimesheetLedger = document.getElementById("dashboardTimesheetLedger");
const monthlyTrendChart = document.getElementById("monthlyTrendChart");

const adminProjectCount = document.getElementById("adminProjectCount");
const adminDepartmentCount = document.getElementById("adminDepartmentCount");
const adminUserCount = document.getElementById("adminUserCount");

const projectId = document.getElementById("projectId");
const projectCode = document.getElementById("projectCode");
const projectName = document.getElementById("projectName");
const projectInternalOrderNumber = document.getElementById("projectInternalOrderNumber");
const projectManager = document.getElementById("projectManager");
const projectBudgetHours = document.getElementById("projectBudgetHours");
const projectBudgetCost = document.getElementById("projectBudgetCost");
const projectStartDate = document.getElementById("projectStartDate");
const projectTargetEndDate = document.getElementById("projectTargetEndDate");
const projectStatus = document.getElementById("projectStatus");
const saveProjectBtn = document.getElementById("saveProjectBtn");
const clearProjectBtn = document.getElementById("clearProjectBtn");
const projectList = document.getElementById("projectList");

const refreshProjectFinanceBtn = document.getElementById("refreshProjectFinanceBtn");
const financeTotalBudget = document.getElementById("financeTotalBudget");
const financeTotalSpend = document.getElementById("financeTotalSpend");
const financeRemainingCost = document.getElementById("financeRemainingCost");
const financeHoursUsed = document.getElementById("financeHoursUsed");
const financeAtRiskCount = document.getElementById("financeAtRiskCount");
const projectSpendSplitChart = document.getElementById("projectSpendSplitChart");
const projectMonthlyCostTrend = document.getElementById("projectMonthlyCostTrend");
const projectFinancialRiskList = document.getElementById("projectFinancialRiskList");

const costLoggedUser = document.getElementById("costLoggedUser");
const costType = document.getElementById("costType");
const costTypeToggle = document.getElementById("costTypeToggle");
const capexAccountGroup = document.getElementById("capexAccountGroup");
const opexAccountGroup = document.getElementById("opexAccountGroup");
const costCentreGroup = document.getElementById("costCentreGroup");
const costInternalAccount = document.getElementById("costInternalAccount");
const costOpexAccount = document.getElementById("costOpexAccount");
const costOpexAccountList = document.getElementById("costOpexAccountList");
const costCentre = document.getElementById("costCentre");
const costCentreList = document.getElementById("costCentreList");
const costDepartment = document.getElementById("costDepartment");
const costProject = document.getElementById("costProject");
const costReqNumber = document.getElementById("costReqNumber");
const costReqDate = document.getElementById("costReqDate");
const costSupplier = document.getElementById("costSupplier");
const costAmount = document.getElementById("costAmount");
const costNotes = document.getElementById("costNotes");
const saveCostBtn = document.getElementById("saveCostBtn");
const clearCostBtn = document.getElementById("clearCostBtn");
const loadCostsBtn = document.getElementById("loadCostsBtn");
const costRangeSelect = document.getElementById("costRangeSelect");
const costFilterFrom = document.getElementById("costFilterFrom");
const costFilterTo = document.getElementById("costFilterTo");
const costFilterType = document.getElementById("costFilterType");
const costReportsList = document.getElementById("costReportsList");
const costTotalAmount = document.getElementById("costTotalAmount");
const costCapexAmount = document.getElementById("costCapexAmount");
const costOpexAmount = document.getElementById("costOpexAmount");
const costReportCount = document.getElementById("costReportCount");
const supplierSpendChart = document.getElementById("supplierSpendChart");
const account13701Chart = document.getElementById("account13701Chart");
const account13701DepartmentChart = document.getElementById("account13701DepartmentChart");
const account13701SupplierChart = document.getElementById("account13701SupplierChart");
const account14201Chart = document.getElementById("account14201Chart");
const capexInternalOrderChart = document.getElementById("capexInternalOrderChart");
const capexOpexChart = document.getElementById("capexOpexChart");

safeBind(loginBtn, "click", login);
safeBind(logoutBtn, "click", logout);

safeBind(document.getElementById("loadBtn"), "click", loadWeek);
safeBind(document.getElementById("saveBtn"), "click", saveWeek);
safeBind(document.getElementById("submitBtn"), "click", submitWeek);
safeBind(document.getElementById("reopenBtn"), "click", reopenWeek);
safeBind(document.getElementById("addSaturdayBtn"), "click", () => addWeekendDay(5));
safeBind(document.getElementById("addSundayBtn"), "click", () => addWeekendDay(6));

safeBind(document.getElementById("bookHolidayBtn"), "click", bookHoliday);
safeBind(document.getElementById("loadHolidaysBtn"), "click", loadHolidays);
safeBind(document.getElementById("refreshDashboardBtn"), "click", loadDashboard);

safeBind(loadReportBtn, "click", loadReport);
safeBind(exportReportBtn, "click", exportReportCsv);
safeBind(reportRangeSelect, "change", setReportDatesFromRange);

safeBind(saveProjectBtn, "click", saveProject);
safeBind(clearProjectBtn, "click", clearProjectForm);
safeBind(refreshProjectFinanceBtn, "click", loadProjectFinancialDashboard);

safeBind(saveCostBtn, "click", saveCostReport);
safeBind(clearCostBtn, "click", clearCostForm);
safeBind(loadCostsBtn, "click", loadCostReports);
safeBind(costRangeSelect, "change", setCostDatesFromRange);

if (costTypeToggle) {
  costTypeToggle.querySelectorAll(".segment").forEach(button => {
    button.addEventListener("click", () => setCostType(button.dataset.costType));
  });
}

navButtons.forEach(button => {
  button.addEventListener("click", () => {
    const targetPage = button.dataset.page;

    navButtons.forEach(btn => btn.classList.remove("active"));
    button.classList.add("active");

    pageSections.forEach(section => {
      section.classList.remove("active-page");
    });

    const target = document.getElementById(targetPage);
    if (target) {
      target.classList.add("active-page");
    }
  });
});

safeBind(prevMonthBtn, "click", async () => {
  calendarMonth.setMonth(calendarMonth.getMonth() - 1);
  await loadBankHolidays();
  renderTeamCalendar(currentTeamHolidayData);
});

safeBind(nextMonthBtn, "click", async () => {
  calendarMonth.setMonth(calendarMonth.getMonth() + 1);
  await loadBankHolidays();
  renderTeamCalendar(currentTeamHolidayData);
});

function safeBind(element, eventName, handler) {
  if (element) {
    element.addEventListener(eventName, handler);
  }
}

function show(data) {
  if (output) {
    output.textContent = JSON.stringify(data, null, 2);
  }
}

async function login() {
  try {
    if (loginMessage) loginMessage.textContent = "";

    const result = await api.login(usernameInput.value, passwordInput.value);

    currentUser = result.user;
    currentUserId = currentUser.userId;

    showApp();
    await initialiseApp();
  } catch (err) {
    if (loginMessage) {
      loginMessage.textContent = "Login failed. Check username and password.";
    }
    show({ error: err.message });
  }
}

function logout() {
  api.logout();
  currentUser = null;
  currentUserId = null;

  if (appScreen) appScreen.style.display = "none";
  if (loginScreen) loginScreen.style.display = "flex";
}

function showApp() {
  if (loginScreen) loginScreen.style.display = "none";
  if (appScreen) appScreen.style.display = "block";

  if (userBadge && currentUser) {
    const roles = Array.isArray(currentUser.roles) ? currentUser.roles.join(", ") : "User";
    userBadge.textContent = `${currentUser.fullName} (${roles})`;
  }
}

function formatDate(date) {
  return date.toISOString().split("T")[0];
}

function formatApiDate(value) {
  if (!value) return "";
  return String(value).split("T")[0];
}

function normaliseDateOnly(value) {
  if (!value) return "";
  if (value instanceof Date) return formatDateLocal(value);
  return String(value).split("T")[0].split(" ")[0];
}

function formatDateLocal(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getBankHolidayDate(row) {
  return normaliseDateOnly(
    row?.holidayDate ??
    row?.HolidayDate ??
    row?.date ??
    row?.Date
  );
}

function getBankHolidayName(row) {
  return row?.holidayName ?? row?.HolidayName ?? row?.name ?? row?.Name ?? "Bank Holiday";
}


function formatNumber(value) {
  return Number(value || 0).toFixed(2);
}

function formatCurrency(value) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: 0
  }).format(Number(value || 0));
}

function createOptions(items, idField, nameField, selectedId) {
  return `
    <option value="">--</option>
    ${items.map(item => `
      <option value="${item[idField]}" ${item[idField] === selectedId ? "selected" : ""}>
        ${item[nameField]}
      </option>
    `).join("")}
  `;
}

function getWeekDates() {
  if (!weekStartInput || !weekStartInput.value) return [];

  const start = new Date(weekStartInput.value);
  const dates = [];

  for (let i = 0; i < 5; i++) {
    const day = new Date(start);
    day.setDate(start.getDate() + i);
    dates.push(formatDate(day));
  }

  return dates;
}

function createEntryRow(dateText, entry = null) {
  const row = document.createElement("tr");
  row.dataset.date = dateText;

  row.innerHTML = `
    <td class="entry-date-cell"><strong>${getDayName(dateText)}</strong><span>${formatDisplayDateUk(dateText)}</span></td>

    <td>
      <select class="workType">
        <option value="Project" ${entry?.workType === "Project" ? "selected" : ""}>Project</option>
        <option value="DepartmentSupport" ${entry?.workType === "DepartmentSupport" ? "selected" : ""}>Department Support</option>
      </select>
    </td>

    <td>
      <select class="projectId">
        ${createOptions(projects.filter(p => p.isActive !== false), "projectId", "projectName", entry?.projectId)}
      </select>
    </td>

    <td>
      <select class="departmentId">
        ${createOptions(departments, "departmentId", "departmentName", entry?.departmentId)}
      </select>
    </td>

    <td>
      <input class="hours" type="number" step="0.25" min="0" value="${entry?.hours ?? 0}" />
    </td>

    <td>
      <input class="notes" type="text" value="${entry?.notes ?? ""}" />
    </td>

    <td>
      <button class="deleteRowBtn secondary" type="button">Delete</button>
    </td>
  `;

  row.querySelector(".deleteRowBtn").addEventListener("click", () => {
    row.remove();
    updateTotal();
    updateDayTotals();
    updateAllocationDisplay();
    renderHolidayExtraHoursBalance(extra);
  });

  return row;
}

function createDayHeaderRow(dateText) {
  const row = document.createElement("tr");
  row.className = "day-header-row";
  row.dataset.dayHeader = dateText;

  const dayName = getDayName(dateText);
  const displayDate = formatDisplayDateUk(dateText);

  row.innerHTML = `
    <td colspan="7">
      <div class="day-header enhanced-day-header">
        <div class="day-header-title">
          <strong>${dayName}</strong>
          <span>${displayDate}</span>
        </div>

        <div class="day-header-meta">
          <span>Day total: <strong class="day-total" data-day-total="${dateText}">0.00</strong> hrs</span>
          <span class="day-leave-pill" data-day-leave="${dateText}" style="display:none;">Annual Leave</span>
          <button type="button" class="addEntryBtn" data-date="${dateText}">+ Add Entry</button>
        </div>
      </div>
    </td>
  `;

  row.querySelector(".addEntryBtn").addEventListener("click", () => {
    const newRow = createEntryRow(dateText);
    row.after(newRow);
    updateTotal();
    updateDayTotals();
    updateAllocationDisplay();
  });

  return row;
}
function renderWeek(timesheet) {
  currentTimesheet = timesheet;
  currentAllocation = timesheet.allocationBreakdown || {
    baseWeeklyHours: timesheet.allocatedHours || 37.5,
    bankHolidayDeduction: 0,
    holidayDeduction: 0,
    allocatedHours: timesheet.allocatedHours || 37.5
  };

  if (!rowsBody) return;
  rowsBody.innerHTML = "";

  const weekDates = getWeekDates();

  weekDates.forEach(dateText => {
    const isBankHoliday = bankHolidays.some(b => getBankHolidayDate(b) === dateText);
    const dayEntries = timesheet.entries?.filter(e => e.entryDate.startsWith(dateText)) || [];

    if (isBankHoliday && dayEntries.length === 0) {
      return;
    }

    const headerRow = createDayHeaderRow(dateText);
    rowsBody.appendChild(headerRow);

    if (dayEntries.length === 0) {
      rowsBody.appendChild(createEntryRow(dateText));
    } else {
      dayEntries.forEach(entry => {
        rowsBody.appendChild(createEntryRow(dateText, entry));
      });
    }
  });

  updateTotal();
  updateDayTotals();
  updateAllocationDisplay();
  annotateWeekHolidays();

  if (weekStatus) {
    weekStatus.classList.remove("status-submitted", "status-not-submitted", "status-new");

    if (!timesheet.exists) {
      weekStatus.textContent = "New week — not submitted";
      weekStatus.classList.add("status-new", "status-not-submitted");
    } else if (timesheet.submitted) {
      weekStatus.textContent = "SUBMITTED — this week is locked";
      weekStatus.classList.add("status-submitted");
    } else {
      weekStatus.textContent = "NOT SUBMITTED — editable draft";
      weekStatus.classList.add("status-not-submitted");
    }
  }

  setGridLocked(timesheet.submitted);
}


function annotateWeekHolidays() {
  if (!rowsBody || !currentTeamHolidayData || !currentUserId) return;

  const weekDates = getWeekDates();
  const myBookedHolidays = currentTeamHolidayData.filter(h =>
    Number(h.userId ?? h.UserId) === Number(currentUserId) &&
    String(h.status ?? h.Status) === "Booked"
  );

  weekDates.forEach(dateText => {
    const leaveHours = myBookedHolidays.reduce((sum, holiday) => {
      return sum + getHolidayDayHours(holiday, dateText);
    }, 0);

    const pill = rowsBody.querySelector(`[data-day-leave="${dateText}"]`);

    if (pill && leaveHours > 0) {
      pill.style.display = "inline-flex";
      pill.textContent = `Annual Leave ${formatNumber(leaveHours)} hrs`;
    } else if (pill) {
      pill.style.display = "none";
    }
  });
}

function setGridLocked(isLocked) {
  if (!rowsBody) return;

  const inputs = rowsBody.querySelectorAll("input, select, button");
  inputs.forEach(input => {
    input.disabled = isLocked;
  });

  const saveBtn = document.getElementById("saveBtn");
  const submitBtn = document.getElementById("submitBtn");
  const reopenBtn = document.getElementById("reopenBtn");

  if (saveBtn) saveBtn.disabled = isLocked;
  if (submitBtn) submitBtn.disabled = isLocked;

  if (reopenBtn) {
    reopenBtn.disabled = !isLocked;
    reopenBtn.style.display = "inline-block";
  }
}

function getWorkedHours() {
  return [...document.querySelectorAll(".hours")]
    .map(input => Number(input.value || 0))
    .reduce((a, b) => a + b, 0);
}

function updateTotal() {
  if (totalHoursEl) {
    totalHoursEl.textContent = formatNumber(getWorkedHours());
  }
}

function updateAllocationDisplay() {
  const workedHours = getWorkedHours();
  const allocatedHours = Number(currentAllocation?.allocatedHours || 0);
  const difference = workedHours - allocatedHours;

  if (baseHoursEl) baseHoursEl.textContent = formatNumber(currentAllocation?.baseWeeklyHours);
  if (bankHolidayDeductionEl) bankHolidayDeductionEl.textContent = formatNumber(currentAllocation?.bankHolidayDeduction);
  if (holidayDeductionEl) holidayDeductionEl.textContent = formatNumber(currentAllocation?.holidayDeduction);
  if (allocatedHoursEl) allocatedHoursEl.textContent = formatNumber(allocatedHours);
  if (totalHoursEl) totalHoursEl.textContent = formatNumber(workedHours);
  if (hoursDifferenceEl) hoursDifferenceEl.textContent = `${difference >= 0 ? "+" : ""}${formatNumber(difference)}`;
  if (extraHoursBalanceEl) extraHoursBalanceEl.textContent = formatNumber(currentExtraHoursBalance);
}

function updateDayTotals() {
  if (!rowsBody) return;

  const dates = getWeekDates();

  dates.forEach(dateText => {
    const dayTotal = [...rowsBody.querySelectorAll(`tr[data-date="${dateText}"] .hours`)]
      .map(input => Number(input.value || 0))
      .reduce((a, b) => a + b, 0);

    const totalEl = rowsBody.querySelector(`[data-day-total="${dateText}"]`);

    if (totalEl) {
      totalEl.textContent = dayTotal.toFixed(2);
    }
  });
}

if (rowsBody) {
  rowsBody.addEventListener("input", () => {
    updateTotal();
    updateDayTotals();
    updateAllocationDisplay();
  });
}


async function loadProjectControlData() {
  try {
    if (api.getProjectControlCards) {
      const data = await api.getProjectControlCards();
      if (Array.isArray(data) && data.length) return data;
      if (data && Array.isArray(data.projects) && data.projects.length) return data.projects;
    }
  } catch (err) {
    console.warn("Project control cards endpoint failed, falling back to analytics.", err);
  }

  try {
    if (api.getProjectAnalytics) {
      const data = await api.getProjectAnalytics();
      if (Array.isArray(data)) return data;
      if (data && Array.isArray(data.projects)) return data.projects;
    }
  } catch (err) {
    console.warn("Project analytics endpoint failed.", err);
  }

  return projects || [];
}


async function initialiseApp() {
  try {
    projects = await api.getProjects();

    try {
      projectAnalytics = await loadProjectControlData();
    } catch {
      projectAnalytics = [];
    }

    departments = await api.getDepartments();

    try {
      users = await api.getUsers();
    } catch {
      users = [];
    }

    if ((!users || users.length === 0) && currentUser) {
      users = [{
        userId: currentUser.userId,
        username: currentUser.username,
        fullName: currentUser.fullName,
        email: currentUser.email || null,
        departmentId: currentUser.departmentId || null,
        workingPatternId: currentUser.workingPatternId || null,
        isActive: true
      }];
    }

    renderProjectManagerOptions();
    await loadCostLookups();

    await loadExtraHours();
    await loadBankHolidays();
    await loadWeek();
    await loadHolidays();
    await loadDashboard();

    setReportDatesFromRange();
    await loadReport();
    await loadAdminCounters();

    await loadProjectFinancialDashboard();
    renderProjects();
    initialiseCostDefaults();
    await loadCostReports();
  } catch (err) {
    show({ error: err.message });
  }
}

async function refreshProjects() {
  projects = await api.getProjects();

  try {
    projectAnalytics = await loadProjectControlData();
  } catch {
    projectAnalytics = [];
  }

  await loadProjectFinancialDashboard();
  renderProjects();
  renderProjectManagerOptions();
  await loadAdminCounters();
}

async function loadAdminCounters() {
  if (adminProjectCount) adminProjectCount.textContent = projects.length;
  if (adminDepartmentCount) adminDepartmentCount.textContent = departments.length;
  if (adminUserCount) adminUserCount.textContent = users.length;
}

async function loadExtraHours() {
  try {
    const extra = await api.getExtraHours(currentUserId);
    currentExtraHoursBalance = Number(extra.balance || 0);
    updateAllocationDisplay();
  } catch {
    currentExtraHoursBalance = 0;
  }
}

async function loadBankHolidays() {
  try {
    if (!api.getBankHolidays) {
      bankHolidays = [];
      return;
    }

    const year = calendarMonth.getFullYear();
    bankHolidays = await api.getBankHolidays(`${year}-01-01`, `${year}-12-31`);
  } catch {
    bankHolidays = [];
  }
}

async function loadWeek() {
  try {
    if (!weekStartInput) return;

    const weekStartDate = weekStartInput.value;
    const weekYear = new Date(weekStartDate).getFullYear();
    if (api.getBankHolidays) {
      bankHolidays = await api.getBankHolidays(`${weekYear}-01-01`, `${weekYear}-12-31`);
    }
    const timesheet = await api.getTimesheet(currentUserId, weekStartDate);

    currentAllocation = timesheet.allocationBreakdown;
    await loadExtraHours();

    renderWeek(timesheet);
    show(timesheet);
  } catch (err) {
    show({ error: err.message });
  }
}

function collectEntries() {
  if (!rowsBody) return [];

  return [...rowsBody.querySelectorAll("tr[data-date]")].map(row => {
    const workType = row.querySelector(".workType").value;
    const projectValue = row.querySelector(".projectId").value;
    const departmentValue = row.querySelector(".departmentId").value;

    return {
      entryDate: row.dataset.date,
      workType,
      projectId: projectValue ? Number(projectValue) : null,
      departmentId: departmentValue ? Number(departmentValue) : null,
      hours: Number(row.querySelector(".hours").value || 0),
      notes: row.querySelector(".notes").value
    };
  });
}

async function saveWeek() {
  try {
    const body = {
      userId: currentUserId,
      weekStartDate: weekStartInput.value,
      allocatedHours: Number(currentAllocation?.allocatedHours || 37.5),
      entries: collectEntries()
    };

    const result = await api.saveTimesheet(body);
    show(result);
    await loadWeek();
    await loadDashboard();
    await loadReport();
  } catch (err) {
    show({ error: err.message });
  }
}

async function submitWeek() {
  try {
    const body = {
      userId: currentUserId,
      weekStartDate: weekStartInput.value
    };

    const result = await api.submitTimesheet(body);
    show(result);
    await loadExtraHours();
    await loadWeek();
    await loadDashboard();
    await loadReport();
  } catch (err) {
    show({ error: err.message });
  }
}

async function reopenWeek() {
  try {
    const body = {
      userId: currentUserId,
      weekStartDate: weekStartInput.value
    };

    const result = await api.reopenTimesheet(body);
    show(result);
    await loadExtraHours();
    await loadWeek();
    await loadDashboard();
    await loadReport();
  } catch (err) {
    show({ error: err.message });
  }
}

async function bookHoliday() {
  try {
    if (!holidayStart.value || !holidayEnd.value) {
      show({ error: "Please select start and end date." });
      return;
    }

    const body = {
      userId: currentUserId,
      startDate: holidayStart.value,
      endDate: holidayEnd.value,
      hoursPerDay: Number(holidayHours.value || 7.5),
      isHalfDay: holidayHalfDay.checked,
      usesExtraHoursWorked: holidayUseExtraHours.checked,
      notes: holidayNotes.value
    };

    const result = await api.bookHoliday(body);
    show(result);

    holidayNotes.value = "";

    await loadExtraHours();
    await loadHolidays();
    await loadWeek();
    await loadDashboard();
    await loadReport();
  } catch (err) {
    show({ error: err.message });
  }
}

async function cancelHoliday(id) {
  try {
    const result = await api.cancelHoliday(id);
    show(result);

    await loadExtraHours();
    await loadHolidays();
    await loadWeek();
    await loadDashboard();
    await loadReport();
  } catch (err) {
    show({ error: err.message });
  }
}

async function loadHolidays() {
  try {
    const mine = await api.getMyHolidays(currentUserId);
    const team = await api.getTeamHolidays();

    currentTeamHolidayData = team;

    renderMyHolidays(mine);
    renderTeamHolidays(team);
    renderTeamCalendar(team);
    annotateWeekHolidays();
    renderHolidayBalances(mine);
  } catch (err) {
    show({ error: err.message });
  }
}

function renderMyHolidays(holidays) {
  if (!myHolidays) return;

  if (!holidays.length) {
    myHolidays.innerHTML = "No holidays booked.";
    return;
  }

  myHolidays.innerHTML = holidays.map(h => `
    <div class="holiday-card ${String(h.status).toLowerCase()}">
      <div class="holiday-card-header">
        <strong>${formatApiDate(h.startDate)} to ${formatApiDate(h.endDate)}</strong>
        <span class="holiday-status">${h.status}</span>
      </div>

      <div class="holiday-meta">
        Hours/day: ${h.hoursPerDay} |
        Half day: ${h.isHalfDay ? "Yes" : "No"} |
        Extra hours: ${h.usesExtraHoursWorked ? "Yes" : "No"}
      </div>

      ${h.notes ? `<div class="holiday-meta">Notes: ${h.notes}</div>` : ""}

      <div class="holiday-actions">
        ${h.status === "Booked"
          ? `<button onclick="cancelHoliday(${h.holidayRequestId})" class="secondary">Cancel</button>`
          : ""}
      </div>
    </div>
  `).join("");
}

function renderTeamHolidays(holidays) {
  if (!teamHolidays) return;

  const booked = holidays.filter(h => h.status === "Booked");

  if (!booked.length) {
    teamHolidays.innerHTML = "No team holidays booked.";
    return;
  }

  teamHolidays.innerHTML = booked.map(h => `
    <div class="holiday-card booked">
      <div class="holiday-card-header">
        <strong>${h.fullName}</strong>
        <span class="holiday-status">${h.status}</span>
      </div>

      <div class="holiday-meta">
        ${formatApiDate(h.startDate)} to ${formatApiDate(h.endDate)}
      </div>

      <div class="holiday-meta">
        Hours/day: ${h.hoursPerDay} |
        Half day: ${h.isHalfDay ? "Yes" : "No"} |
        Extra hours: ${h.usesExtraHoursWorked ? "Yes" : "No"}
      </div>
    </div>
  `).join("");
}

function getPersonColour(userId) {
  const palette = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626", "#7c3aed", "#0891b2", "#be123c", "#65a30d"];
  const index = users.findIndex(u => u.userId === userId);
  return palette[(index >= 0 ? index : userId) % palette.length];
}

function renderTeamCalendar(holidays) {
  if (!teamCalendar || !calendarMonthLabel) return;

  const monthStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);

  calendarMonthLabel.textContent = monthStart.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric"
  });

  teamCalendar.innerHTML = "";

  const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  dayNames.forEach(day => {
    const cell = document.createElement("div");
    cell.className = "calendar-day-name";
    cell.textContent = day;
    teamCalendar.appendChild(cell);
  });

  const startOffset = (monthStart.getDay() + 6) % 7;
  const gridStart = new Date(monthStart);
  gridStart.setDate(monthStart.getDate() - startOffset);

  for (let i = 0; i < 42; i++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + i);

    const dateText = formatDateLocal(date);
    const isOutsideMonth = date.getMonth() !== calendarMonth.getMonth();
    const bankHoliday = bankHolidays.find(b => getBankHolidayDate(b) === dateText);

    const cell = document.createElement("div");
    cell.className = `calendar-cell ${isOutsideMonth ? "outside-month" : ""} ${bankHoliday ? "bank-holiday" : ""}`;

    const dateLabel = document.createElement("div");
    dateLabel.className = "calendar-date";
    dateLabel.textContent = date.getDate();
    cell.appendChild(dateLabel);

    if (bankHoliday) {
      const bh = document.createElement("div");
      bh.className = "calendar-bank-holiday";
      bh.textContent = getBankHolidayName(bankHoliday);
      cell.appendChild(bh);
    }

    const holidaysOnDay = holidays.filter(h => {
      if (h.status !== "Booked") return false;

      const start = formatApiDate(h.startDate);
      const end = formatApiDate(h.endDate);

      return dateText >= start && dateText <= end;
    });

    holidaysOnDay.forEach(h => {
      const item = document.createElement("div");
      item.className = `calendar-holiday ${h.isHalfDay ? "half-day" : ""}`;
      item.style.borderLeftColor = getPersonColour(h.userId);
      item.textContent = `${h.fullName}${h.isHalfDay ? " (½)" : ""}`;
      item.title = `${h.fullName}: ${formatApiDate(h.startDate)} to ${formatApiDate(h.endDate)}`;
      cell.appendChild(item);
    });

    if (!bankHoliday) {
      cell.addEventListener("click", () => {
        if (!holidayStart.value || (holidayStart.value && holidayEnd.value)) {
          holidayStart.value = dateText;
          holidayEnd.value = "";
        } else {
          holidayEnd.value = dateText;
          if (holidayEnd.value < holidayStart.value) {
            const temp = holidayStart.value;
            holidayStart.value = holidayEnd.value;
            holidayEnd.value = temp;
          }
        }
      });
    }

    teamCalendar.appendChild(cell);
  }
}

async function loadDashboard() {
  try {
    if (api.getDepartmentDashboard) {
      const dept = await api.getDepartmentDashboard();

      if (dashWorked) dashWorked.textContent = formatNumber(dept.totalWorked);
      if (dashAllocated) dashAllocated.textContent = formatNumber(dept.totalAllocated);
      if (dashUtilisation) dashUtilisation.textContent = `${formatNumber(dept.utilisationPercent)}%`;
      if (dashExtraHours) dashExtraHours.textContent = formatNumber(currentExtraHoursBalance);

      renderSplitList(dashProjectSplit, dept.projectSplit);
      renderSplitList(dashDepartmentSplit, dept.departmentSupportSplit || dept.departmentSplit);
    }
  } catch (err) {
    show({ error: err.message });
  }
}

function setReportDatesFromRange() {
  if (!reportRangeSelect || !reportFromDate || !reportToDate) return;

  const today = new Date();
  let from = new Date(today);
  let to = new Date(today);

  const day = today.getDay();
  const mondayOffset = (day + 6) % 7;

  switch (reportRangeSelect.value) {
    case "thisWeek":
      from = new Date(today);
      from.setDate(today.getDate() - mondayOffset);
      break;

    case "lastWeek":
      from = new Date(today);
      from.setDate(today.getDate() - mondayOffset - 7);
      to = new Date(from);
      to.setDate(from.getDate() + 6);
      break;

    case "month":
      from = new Date(today.getFullYear(), today.getMonth(), 1);
      break;

    case "lastMonth":
      from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      to = new Date(today.getFullYear(), today.getMonth(), 0);
      break;

    case "quarter":
      from = new Date(today);
      from.setMonth(from.getMonth() - 3);
      break;

    case "ytd": {
      const year = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
      from = new Date(year, 3, 1);
      break;
    }

    case "custom":
      return;

    default:
      from = new Date(today.getFullYear(), today.getMonth(), 1);
      break;
  }

  reportFromDate.value = formatDate(from);
  reportToDate.value = formatDate(to);
}

function getSelectedReportUserIds() {
  const allCheckboxes = document.querySelectorAll(".person-filter-checkbox");
  const checked = document.querySelectorAll(".person-filter-checkbox:checked");

  if (!allCheckboxes.length) {
    return "";
  }

  return [...checked].map(cb => cb.value).join(",");
}

function renderPersonFilters(report) {
  const container = document.getElementById("personFilterChips");
  if (!container) return;

  const existingChecked = [...document.querySelectorAll(".person-filter-checkbox:checked")].map(cb => Number(cb.value));
  const reportUsers = users && users.length ? users : (report.users || []);
  const shouldDefaultAll = existingChecked.length === 0 && container.dataset.initialised !== "true";

  container.innerHTML = reportUsers.map(user => {
    const checked = shouldDefaultAll || existingChecked.includes(user.userId);
    return `
      <label class="person-filter-chip" style="--person-colour:${getPersonColour(user.userId)}">
        <input type="checkbox" class="person-filter-checkbox" value="${user.userId}" ${checked ? "checked" : ""} />
        <span>${user.fullName}</span>
      </label>
    `;
  }).join("");

  container.dataset.initialised = "true";

  container.querySelectorAll(".person-filter-checkbox").forEach(cb => {
    cb.addEventListener("change", loadReport);
  });
}
async function loadReport() {
  try {
    if (!reportFromDate || !reportToDate) return;

    const from = reportFromDate.value;
    const to = reportToDate.value;

    if (!from || !to) {
      show({ error: "Please select report from/to dates." });
      return;
    }

    let report;

    if (api.getTeamDashboardReport) {
      const selectedIds = getSelectedReportUserIds();
      report = await api.getTeamDashboardReport(from, to, selectedIds);
    } else if (api.getDashboardReport) {
      report = await api.getDashboardReport(currentUserId, from, to);
    } else {
      report = await api.getDepartmentDashboard();
    }

    currentReportData = report;

    renderPersonFilters(report);
    renderReportCharts(report);
    renderDashboardReportSummary(report);
    renderDashboardProjectCards();
    renderDashboardLedgers(report);
  } catch (err) {
    show({ error: err.message });
  }
}


function renderDashboardReportSummary(report) {
  if (dashWorked) dashWorked.textContent = formatNumber(report.totalWorked);
  if (dashAllocated) dashAllocated.textContent = formatNumber(report.totalAllocated);
  if (dashUtilisation) dashUtilisation.textContent = `${formatNumber(report.utilisationPercent)}%`;
  if (dashHolidayCount) dashHolidayCount.textContent = `${report.holidayCount || 0} / ${formatNumber(report.holidayHours || 0)} hrs`;
  if (dashExtraHours) dashExtraHours.textContent = formatNumber(report.extraHoursBalance || 0);

  renderSplitList(dashProjectSplit, report.projectSplit);
  renderSplitList(dashDepartmentSplit, report.departmentSplit || report.departmentSupportSplit);
}

async function renderDashboardProjectCards() {
  if (!dashboardProjectCards) return;

  try {
    const source = await loadProjectControlData();
    const projectsData = (Array.isArray(source) ? source : source.projects || []).map(normaliseProjectRow);

    if (!projectsData.length) {
      dashboardProjectCards.innerHTML = `<div class="empty-chart-state">No project financial data available.</div>`;
      return;
    }

    dashboardProjectCards.innerHTML = projectsData.map(project => {
      const riskClass = project.riskClass;
      const manager = getProjectManagerNameFlexible(project.projectManagerUserId);

      return `
        <div class="dashboard-project-card ${riskClass} project-risk-${riskClass}">
          <div class="dashboard-project-card-header">
            <div>
              <strong>${project.projectName}</strong>
              <span>${project.projectCode || "No code"}${project.internalOrderNumber ? " | IO: " + project.internalOrderNumber : ""}</span>
            </div>
            <em>${riskClass.toUpperCase()}</em>
          </div>

          <div class="project-card-manager">Manager: <strong>${manager}</strong></div>

          <div class="dashboard-project-numbers">
            <div><span>Hours</span><strong>${formatNumber(project.actualHours)} / ${formatNumber(project.budgetHours)}</strong></div>
            <div><span>Spend</span><strong>${formatCurrency(project.actualCost)} / ${formatCurrency(project.budgetCost)}</strong></div>
            <div><span>Remaining</span><strong>${formatCurrency(project.remainingCost)}</strong></div>
          </div>

          <div class="mini-burn-row">
            <span>Time vs Budget</span>
            <strong>${formatNumber(project.hoursPercent)}%</strong>
            <div class="mini-burn-track"><div class="mini-burn-fill ${riskClass}" style="width:${Math.min(project.hoursPercent, 100)}%"></div></div>
          </div>

          <div class="mini-burn-row">
            <span>Spend vs Budget</span>
            <strong>${formatNumber(project.costPercent)}%</strong>
            <div class="mini-burn-track"><div class="mini-burn-fill ${riskClass}" style="width:${Math.min(project.costPercent, 100)}%"></div></div>
          </div>

          <div class="dashboard-project-card-footer">
            <span>${project.budgetRisk}</span>
            <span>${project.timeRisk}</span>
          </div>
        </div>
      `;
    }).join("");
  } catch (err) {
    dashboardProjectCards.innerHTML = `<div class="empty-chart-state">Project financial cards could not be loaded: ${err.message}</div>`;
  }
}
function renderDashboardLedgers(report) {
  renderExtraHoursLedger(report.extraHoursLedger || []);
  renderTimesheetEntryLedger(report.timesheetEntryLedger || []);
}

function renderExtraHoursLedger(rows) {
  if (!dashboardExtraHoursLedger) return;

  if (!rows.length) {
    dashboardExtraHoursLedger.innerHTML = `<div class="empty-chart-state">No extra hours ledger entries in selected range.</div>`;
    return;
  }

  dashboardExtraHoursLedger.innerHTML = `
    <table class="ledger-table">
      <thead><tr><th>Date</th><th>Person</th><th>Type</th><th>Hours</th><th>Reason</th></tr></thead>
      <tbody>
        ${rows.map(r => `
          <tr>
            <td>${formatApiDate(r.entryDate)}</td>
            <td>${r.fullName || ""}</td>
            <td>${r.entryType || ""}</td>
            <td>${formatNumber(r.hours)}</td>
            <td>${r.reason || ""}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderTimesheetEntryLedger(rows) {
  if (!dashboardTimesheetLedger) return;

  if (!rows.length) {
    dashboardTimesheetLedger.innerHTML = `<div class="empty-chart-state">No timesheet entries in selected range.</div>`;
    return;
  }

  dashboardTimesheetLedger.innerHTML = `
    <table class="ledger-table wide-ledger-table">
      <thead>
        <tr>
          <th>Week Start</th><th>Date</th><th>Person</th><th>Submitted</th><th>Work Type</th><th>Project</th><th>Department</th><th>Hours</th><th>Notes</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(r => `
          <tr>
            <td>${formatApiDate(r.weekStartDate)}</td>
            <td>${formatApiDate(r.entryDate)}</td>
            <td>${r.fullName || ""}</td>
            <td>${r.submitted ? "Yes" : "No"}</td>
            <td>${r.workType || ""}</td>
            <td>${r.projectName || ""}</td>
            <td>${r.departmentName || ""}</td>
            <td>${formatNumber(r.hours)}</td>
            <td>${r.notes || ""}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderReportCharts(report) {
  renderProjectSupportDonut(report);
  renderMonthlyTrend(report);
}

const chartPalette = ["#2563eb", "#60a5fa", "#1d4ed8", "#38bdf8", "#818cf8", "#0ea5e9", "#3b82f6", "#4f46e5"];
const supportPalette = ["#16a34a", "#22c55e", "#14b8a6", "#84cc16", "#10b981", "#65a30d", "#059669", "#2dd4bf"];

function renderProjectSupportDonut(report) {
  if (!projectSupportDonut) return;

  const project = Number(report.projectHours || 0);
  const support = Number(report.supportHours || 0);
  const total = project + support;

  if (total <= 0) {
    projectSupportDonut.innerHTML = `<div class="empty-chart-state">No data for selected period.</div>`;
    return;
  }

  const projectDetails = (report.projectSplit || []).map((item, index) => ({
    label: item.name,
    value: Number(item.hours || 0),
    colour: chartPalette[index % chartPalette.length]
  }));

  const departmentDetails = (report.departmentSplit || report.departmentSupportSplit || []).map((item, index) => ({
    label: item.name,
    value: Number(item.hours || 0),
    colour: supportPalette[index % supportPalette.length]
  }));

  const innerSegments = [
    { label: "Project Work", value: project, colour: "#2563eb", mode: "project" },
    { label: "Department Support", value: support, colour: "#16a34a", mode: "support" }
  ].filter(s => s.value > 0);

  let outerSegments = [];
  let outerTotal = total;

  if (currentDonutMode === "project") {
    outerSegments = projectDetails;
    outerTotal = project;
  } else if (currentDonutMode === "support") {
    outerSegments = departmentDetails;
    outerTotal = support;
  } else {
    outerSegments = [...projectDetails, ...departmentDetails];
    outerTotal = total;
  }

  outerSegments = outerSegments.filter(s => s.value > 0);

  const innerSvg = buildDonutSegments(innerSegments, total, 62, 18, true);
  const outerSvg = buildDonutSegments(outerSegments, outerTotal, 84, 18, false);

  const title = currentDonutMode === "project"
    ? "Project work breakdown"
    : currentDonutMode === "support"
      ? "Department support breakdown"
      : "Full time allocation breakdown";

  projectSupportDonut.innerHTML = `
    <div class="donut-mode-toolbar">
      <button class="donut-mode-btn ${currentDonutMode === "all" ? "active" : ""}" onclick="setDonutMode('all')">All</button>
      <button class="donut-mode-btn ${currentDonutMode === "project" ? "active" : ""}" onclick="setDonutMode('project')">Projects</button>
      <button class="donut-mode-btn ${currentDonutMode === "support" ? "active" : ""}" onclick="setDonutMode('support')">Departments</button>
    </div>

    <div class="double-donut-layout">
      <div class="double-donut-card">
        <svg class="double-donut-svg" viewBox="0 0 220 220" role="img" aria-label="Double ring allocation donut">
          <circle cx="110" cy="110" r="84" class="donut-track"></circle>
          <circle cx="110" cy="110" r="62" class="donut-track inner-track"></circle>
          ${outerSvg}
          ${innerSvg}
          <circle cx="110" cy="110" r="38" class="donut-centre"></circle>
          <text x="110" y="104" text-anchor="middle" class="donut-centre-value">${formatNumber(currentDonutMode === "project" ? project : currentDonutMode === "support" ? support : total)}</text>
          <text x="110" y="124" text-anchor="middle" class="donut-centre-label">hours</text>
        </svg>
      </div>

      <div class="allocation-summary-panel">
        <strong>${title}</strong>
        <div class="allocation-summary-row clickable" onclick="setDonutMode('project')">
          <span><i class="legend-dot blue"></i>Project Work</span>
          <strong>${formatNumber(project)} hrs</strong>
          <em>${formatNumber((project / total) * 100)}%</em>
        </div>

        <div class="allocation-summary-row clickable" onclick="setDonutMode('support')">
          <span><i class="legend-dot green"></i>Department Support</span>
          <strong>${formatNumber(support)} hrs</strong>
          <em>${formatNumber((support / total) * 100)}%</em>
        </div>

        <div class="donut-key-note">
          Click the inner ring or buttons to show a full detail ring for projects or department support.
        </div>
      </div>
    </div>

    <div class="double-donut-legend">
      ${outerSegments.map(item => `
        <div class="double-donut-legend-item">
          <span class="legend-dot" style="background:${item.colour}"></span>
          <span>${item.label}</span>
          <strong>${formatNumber(item.value)} hrs</strong>
        </div>
      `).join("")}
    </div>
  `;
}

function setDonutMode(mode) {
  currentDonutMode = mode || "all";
  if (currentReportData) {
    renderProjectSupportDonut(currentReportData);
  }
}

function buildDonutSegments(segments, total, radius, strokeWidth, isInner = false) {
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return segments.map(segment => {
    const value = Number(segment.value || 0);
    const length = total > 0 ? (value / total) * circumference : 0;
    const gap = segments.length > 1 ? 2 : 0;
    const dashLength = Math.max(length - gap, 0);
    const dashArray = `${dashLength} ${circumference - dashLength}`;
    const dashOffset = -offset;
    const click = isInner && segment.mode ? `onclick="setDonutMode('${segment.mode}')" style="cursor:pointer"` : "";

    offset += length;

    return `
      <circle
        cx="110"
        cy="110"
        r="${radius}"
        fill="none"
        stroke="${segment.colour}"
        stroke-width="${strokeWidth}"
        stroke-linecap="round"
        stroke-dasharray="${dashArray}"
        stroke-dashoffset="${dashOffset}"
        transform="rotate(-90 110 110)"
        ${click}
      >
        <title>${segment.label}: ${formatNumber(value)} hrs</title>
      </circle>
    `;
  }).join("");
}

function renderMonthlyTrend(report) {
  if (!monthlyTrendChart) return;

  const items = report.monthlyTrend || [];

  if (!items.length) {
    monthlyTrendChart.innerHTML = `<div class="holiday-meta">No monthly trend data.</div>`;
    return;
  }

  const max = Math.max(...items.map(i => Math.max(Number(i.worked || 0), Number(i.allocated || 0))));

  monthlyTrendChart.innerHTML = items.map(item => {
    const workedPercent = max > 0 ? (Number(item.worked) / max) * 100 : 0;
    const allocatedPercent = max > 0 ? (Number(item.allocated) / max) * 100 : 0;

    return `
      <div class="trend-row">
        <div class="trend-label">${item.month}</div>
        <div class="trend-bars">
          <div class="trend-bar allocated" style="width:${allocatedPercent}%">
            <span>Allocated ${formatNumber(item.allocated)}</span>
          </div>
          <div class="trend-bar worked" style="width:${workedPercent}%">
            <span>Worked ${formatNumber(item.worked)}</span>
          </div>
        </div>
        <div class="trend-util">${formatNumber(item.utilisationPercent)}%</div>
      </div>
    `;
  }).join("");
}

function exportReportCsv() {
  if (!currentReportData) {
    show({ error: "Load a report before exporting." });
    return;
  }

  const rows = [];

  rows.push(["Report From", currentReportData.from]);
  rows.push(["Report To", currentReportData.to]);
  rows.push(["Total Worked", currentReportData.totalWorked]);
  rows.push(["Total Allocated", currentReportData.totalAllocated]);
  rows.push(["Utilisation %", currentReportData.utilisationPercent]);
  rows.push([]);
  rows.push(["Project Split"]);
  rows.push(["Name", "Hours"]);

  (currentReportData.projectSplit || []).forEach(item => {
    rows.push([item.name, item.hours]);
  });

  rows.push([]);
  rows.push(["Department Support Split"]);
  rows.push(["Name", "Hours"]);

  (currentReportData.departmentSplit || currentReportData.departmentSupportSplit || []).forEach(item => {
    rows.push([item.name, item.hours]);
  });

  rows.push([]);
  rows.push(["Monthly Trend"]);
  rows.push(["Month", "Worked", "Allocated", "Utilisation %"]);

  (currentReportData.monthlyTrend || []).forEach(item => {
    rows.push([item.month, item.worked, item.allocated, item.utilisationPercent]);
  });

  const csv = rows.map(row =>
    row.map(value => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",")
  ).join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `process-development-report-${reportFromDate.value}-to-${reportToDate.value}.csv`;
  link.click();

  URL.revokeObjectURL(url);
}

function renderSplitList(container, items) {
  if (!container) return;

  if (!items || items.length === 0) {
    container.innerHTML = `<div class="holiday-meta">No data yet.</div>`;
    return;
  }

  const max = Math.max(...items.map(i => Number(i.hours || 0)));

  container.innerHTML = items.map(item => {
    const percent = max > 0 ? (Number(item.hours) / max) * 100 : 0;

    return `
      <div class="split-row">
        <div class="split-row-top">
          <span>${item.name}</span>
          <strong>${formatNumber(item.hours)} hrs</strong>
        </div>
        <div class="split-bar">
          <div class="split-bar-fill" style="width:${percent}%"></div>
        </div>
      </div>
    `;
  }).join("");
}


function getField(row, camelName, pascalName) {
  if (!row) return null;
  return row[camelName] ?? row[pascalName] ?? null;
}


function renderHolidayBalances(holidays) {
  const annualAllowanceDaysValue = 26;
  const standardDayHours = 7.5;
  const annualAllowanceHours = annualAllowanceDaysValue * standardDayHours;

  const bookedAnnual = (holidays || []).filter(h =>
    String(h.status ?? h.Status) === "Booked" &&
    !Boolean(h.usesExtraHoursWorked ?? h.UsesExtraHoursWorked)
  );

  const takenHours = bookedAnnual.reduce((sum, h) => {
    const startText = normaliseDateOnly(h.startDate ?? h.StartDate);
    const endText = normaliseDateOnly(h.endDate ?? h.EndDate);
    const start = new Date(`${startText}T12:00:00`);
    const end = new Date(`${endText}T12:00:00`);
    const hoursPerDay = Number(h.hoursPerDay ?? h.HoursPerDay ?? standardDayHours);
    const isHalfDay = Boolean(h.isHalfDay ?? h.IsHalfDay);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return sum;

    const dayCount = Math.floor((end - start) / 86400000) + 1;
    return sum + (isHalfDay ? hoursPerDay / 2 : dayCount * hoursPerDay);
  }, 0);

  const remainingHours = Math.max(annualAllowanceHours - takenHours, 0);

  if (annualAllowanceDays) annualAllowanceDays.textContent = `${annualAllowanceDaysValue} days`;
  if (annualLeaveTakenDays) annualLeaveTakenDays.textContent = `${formatNumber(takenHours / standardDayHours)} days`;
  if (annualLeaveRemainingDays) annualLeaveRemainingDays.textContent = `${formatNumber(remainingHours / standardDayHours)} days`;

  renderAnnualLeaveLedger(holidays || []);
}

function renderAnnualLeaveLedger(holidays) {
  if (!annualLeaveLedger) return;

  if (!holidays || holidays.length === 0) {
    annualLeaveLedger.innerHTML = `<div class="empty-chart-state">No annual leave records found.</div>`;
    return;
  }

  annualLeaveLedger.innerHTML = `
    <table class="ledger-table">
      <thead>
        <tr>
          <th>Start</th>
          <th>End</th>
          <th>Hours/day</th>
          <th>Half day</th>
          <th>Extra hours used</th>
          <th>Status</th>
          <th>Notes</th>
        </tr>
      </thead>
      <tbody>
        ${holidays.map(h => `
          <tr>
            <td>${formatDisplayDateUk(h.startDate ?? h.StartDate)}</td>
            <td>${formatDisplayDateUk(h.endDate ?? h.EndDate)}</td>
            <td>${formatNumber(h.hoursPerDay ?? h.HoursPerDay ?? 0)}</td>
            <td>${(h.isHalfDay ?? h.IsHalfDay) ? "Yes" : "No"}</td>
            <td>${(h.usesExtraHoursWorked ?? h.UsesExtraHoursWorked) ? "Yes" : "No"}</td>
            <td>${h.status ?? h.Status}</td>
            <td>${h.notes ?? h.Notes ?? ""}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderHolidayExtraHoursBalance(extra) {
  const balance = Number(extra?.balance ?? extra?.Balance ?? currentExtraHoursBalance ?? 0);

  if (holidayExtraHoursBalance) {
    holidayExtraHoursBalance.textContent = `${formatNumber(balance)} hrs`;
  }

  renderExtraHoursLedger(extra?.ledger ?? extra?.Ledger ?? []);
}

function renderExtraHoursLedger(ledger) {
  if (!extraHoursLedger) return;

  if (!ledger || ledger.length === 0) {
    extraHoursLedger.innerHTML = `<div class="empty-chart-state">No extra hours records found.</div>`;
    return;
  }

  extraHoursLedger.innerHTML = `
    <table class="ledger-table">
      <thead>
        <tr>
          <th>Date</th>
          <th>Hours</th>
          <th>Type</th>
          <th>Reason</th>
          <th>Created</th>
        </tr>
      </thead>
      <tbody>
        ${ledger.map(e => `
          <tr>
            <td>${formatDisplayDateUk(e.entryDate ?? e.EntryDate)}</td>
            <td>${formatNumber(e.hours ?? e.Hours)}</td>
            <td>${e.entryType ?? e.EntryType ?? ""}</td>
            <td>${e.reason ?? e.Reason ?? ""}</td>
            <td>${formatDisplayDateUk(e.createdAt ?? e.CreatedAt)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

// COST REPORTING

function initialiseCostDefaults() {
  if (!costType) return;

  if (costLoggedUser && currentUser) {
    costLoggedUser.textContent = currentUser.fullName || currentUser.username || "Current user";
  }

  const today = new Date();
  const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);

  if (costReqDate && !costReqDate.value) {
    costReqDate.value = formatDate(today);
  }

  if (costFilterFrom && !costFilterFrom.value) {
    costFilterFrom.value = formatDate(firstOfMonth);
  }

  if (costFilterTo && !costFilterTo.value) {
    costFilterTo.value = formatDate(today);
  }

  setCostType(costType.value || "CAPEX");
  setCostDatesFromRange();
}

async function loadCostLookups() {
  try {
    if (!costOpexAccount || !costCentre || !costDepartment || !api.getCostAccountCodes) {
      return;
    }

    costAccountCodes = await api.getCostAccountCodes();
    costCentres = await api.getCostCentres();

    if (costOpexAccountList) {
      costOpexAccountList.innerHTML = costAccountCodes.map(code => {
        const accountCode = getField(code, "accountCode", "AccountCode");
        const description = getField(code, "accountDescription", "AccountDescription") || "";
        return `<option value="${accountCode}">${description}</option>`;
      }).join("");
    }

    if (costCentreList) {
      costCentreList.innerHTML = costCentres.map(cc => {
        const centreCode = getField(cc, "costCentreCode", "CostCentreCode");
        const description = getField(cc, "costCentreDescription", "CostCentreDescription") || "";
        return `<option value="${centreCode}">${description}</option>`;
      }).join("");
    }

    costDepartment.innerHTML = `
      <option value="">-- Optional department --</option>
      ${departments.map(dept => {
        const id = getField(dept, "departmentId", "DepartmentId");
        const name = getField(dept, "departmentName", "DepartmentName");
        return `<option value="${id}">${name}</option>`;
      }).join("")}
    `;

    if (costProject) {
      costProject.innerHTML = `
        <option value="">-- Optional linked project --</option>
        ${projects.map(project => `
          <option value="${project.projectId}">
            ${project.projectCode || ""} ${project.projectName}
          </option>
        `).join("")}
      `;
    }
  } catch (err) {
    show({ error: err.message });
  }
}
function setCostType(type) {
  const selected = (type || "CAPEX").toUpperCase();

  if (costType) costType.value = selected;

  if (costTypeToggle) {
    costTypeToggle.querySelectorAll(".segment").forEach(button => {
      button.classList.toggle("active", button.dataset.costType === selected);
    });
  }

  if (capexAccountGroup) capexAccountGroup.style.display = selected === "CAPEX" ? "block" : "none";
  if (opexAccountGroup) opexAccountGroup.style.display = selected === "OPEX" ? "block" : "none";
  if (costCentreGroup) costCentreGroup.style.display = selected === "OPEX" ? "block" : "none";

  if (selected === "CAPEX") {
    if (costOpexAccount) costOpexAccount.value = "";
    if (costCentre) costCentre.value = "";
  } else {
    if (costInternalAccount) costInternalAccount.value = "";
  }
}

function clearCostForm() {
  if (!costType) return;

  setCostType("CAPEX");
  costInternalAccount.value = "";
  costOpexAccount.value = "";
  costCentre.value = "";
  costDepartment.value = "";
  if (costProject) costProject.value = "";
  costReqNumber.value = "";
  costReqDate.value = formatDate(new Date());
  costSupplier.value = "";
  costAmount.value = "";
  costNotes.value = "";
}

function collectCostReportForm() {
  const selectedType = costType.value;
  const opexAccountValue = selectedType === "OPEX" ? extractCode(costOpexAccount.value) : null;
  const costCentreValue = selectedType === "OPEX" ? extractCode(costCentre.value) : null;

  return {
    costType: selectedType,
    internalAccountNumber: selectedType === "CAPEX" ? costInternalAccount.value.trim() : null,
    opexAccountNumber: opexAccountValue,
    costCentreCode: costCentreValue,
    departmentId: costDepartment.value ? Number(costDepartment.value) : null,
    projectId: costProject && costProject.value ? Number(costProject.value) : null,
    requisitionNumber: costReqNumber.value.trim(),
    requisitionDate: costReqDate.value || null,
    supplierName: costSupplier.value.trim() || null,
    amount: costAmount.value ? Number(costAmount.value) : null,
    notes: costNotes.value.trim() || null,
    createdByUserId: currentUserId
  };
}

function extractCode(value) {
  if (!value) return null;
  return String(value).split(" - ")[0].trim();
}
async function saveCostReport() {
  try {
    const body = collectCostReportForm();

    if (!body.requisitionNumber) {
      show({ error: "Requisition number is required." });
      return;
    }

    if (body.costType === "CAPEX" && !body.internalAccountNumber) {
      show({ error: "Internal account number is required for CAPEX." });
      return;
    }

    if (body.costType === "OPEX" && (!body.opexAccountNumber || !body.costCentreCode)) {
      show({ error: "OPEX account and cost centre are required for OPEX." });
      return;
    }

    const result = await api.createCostReport(body);
    show(result);
    clearCostForm();
    await loadCostReports();
  } catch (err) {
    show({ error: err.message });
  }
}


function setCostDatesFromRange() {
  if (!costRangeSelect || !costFilterFrom || !costFilterTo) return;

  const today = new Date();
  let from = new Date(today);
  let to = new Date(today);
  const day = today.getDay();
  const mondayOffset = (day + 6) % 7;

  switch (costRangeSelect.value) {
    case "thisWeek":
      from.setDate(today.getDate() - mondayOffset);
      break;

    case "lastWeek":
      from.setDate(today.getDate() - mondayOffset - 7);
      to = new Date(from);
      to.setDate(from.getDate() + 6);
      break;

    case "lastMonth":
      from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      to = new Date(today.getFullYear(), today.getMonth(), 0);
      break;

    case "quarter":
      from = new Date(today);
      from.setMonth(from.getMonth() - 3);
      break;

    case "ytd": {
      const year = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
      from = new Date(year, 3, 1);
      break;
    }

    case "custom":
      return;

    case "thisMonth":
    default:
      from = new Date(today.getFullYear(), today.getMonth(), 1);
      break;
  }

  costFilterFrom.value = formatDateLocal(from);
  costFilterTo.value = formatDateLocal(to);
}

async function loadCostReports() {
  try {
    if (!costFilterFrom || !costFilterTo || !costReportsList || !api.getCostReports) {
      return;
    }

    const from = costFilterFrom.value || formatDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    const to = costFilterTo.value || formatDate(new Date());
    const type = costFilterType.value || "";

    currentCostReports = await api.getCostReports(from, to, type);
    const summary = await api.getCostSummary(from, to);

    renderCostSummary(summary);
    renderCostCharts(currentCostReports);
    renderCostReports(currentCostReports);
  } catch (err) {
    show({ error: err.message });
  }
}

function renderCostSummary(summary) {
  const rows = Array.isArray(summary) ? summary : [];

  const capex = rows.find(r => (r.costType || r.CostType) === "CAPEX");
  const opex = rows.find(r => (r.costType || r.CostType) === "OPEX");

  const capexAmount = Number(capex?.totalAmount ?? capex?.TotalAmount ?? 0);
  const opexAmount = Number(opex?.totalAmount ?? opex?.TotalAmount ?? 0);
  const reportCount = rows.reduce((sum, row) => sum + Number(row.reportCount ?? row.ReportCount ?? 0), 0);

  if (costTotalAmount) costTotalAmount.textContent = formatCurrency(capexAmount + opexAmount);
  if (costCapexAmount) costCapexAmount.textContent = formatCurrency(capexAmount);
  if (costOpexAmount) costOpexAmount.textContent = formatCurrency(opexAmount);
  if (costReportCount) costReportCount.textContent = reportCount;
}

function renderCostReports(reports) {
  if (!costReportsList) return;

  if (!reports || reports.length === 0) {
    costReportsList.innerHTML = `
      <div class="empty-chart-state">
        No cost reports found for the selected period.
      </div>
    `;
    return;
  }

  costReportsList.innerHTML = `
    <div class="condensed-table-scroll">
      <table class="ledger-table compact-ledger-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Req No.</th>
            <th>Date</th>
            <th>Supplier</th>
            <th>Amount</th>
            <th>Project</th>
            <th>Internal Order</th>
            <th>OPEX Account</th>
            <th>Cost Centre</th>
            <th>Department</th>
            <th>Logged By</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          ${reports.map(row => {
            const costTypeValue = row.costType || row.CostType || "";
            const reqNumber = row.requisitionNumber || row.RequisitionNumber || "";
            const date = formatDisplayDateUk(row.requisitionDate || row.RequisitionDate);
            const supplier = row.supplierName || row.SupplierName || "";
            const amount = Number(row.amount || row.Amount || 0);
            const projectName = row.projectName || row.ProjectName || "";
            const internalOrder = row.internalAccountNumber || row.InternalAccountNumber || "";
            const opexAccount = row.opexAccountNumber || row.OpexAccountNumber || "";
            const costCentre = row.costCentreCode || row.CostCentreCode || "";
            const department = row.departmentName || row.DepartmentName || "";
            const loggedBy = row.createdByName || row.CreatedByName || "";
            const notes = row.notes || row.Notes || "";

            return `
              <tr>
                <td><span class="cost-type-pill ${costTypeValue.toLowerCase()}">${costTypeValue}</span></td>
                <td>${reqNumber}</td>
                <td>${date}</td>
                <td>${supplier}</td>
                <td><strong>${formatCurrency(amount)}</strong></td>
                <td>${projectName}</td>
                <td>${internalOrder}</td>
                <td>${opexAccount}</td>
                <td>${costCentre}</td>
                <td>${department}</td>
                <td>${loggedBy}</td>
                <td>${notes}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}
// PROJECT MANAGEMENT

function renderProjectManagerOptions() {
  if (!projectManager) return;

  let selectableUsers = Array.isArray(users) ? users : [];

  if (selectableUsers.length === 0 && currentUser) {
    selectableUsers = [{
      userId: currentUser.userId,
      fullName: currentUser.fullName || currentUser.username || "Current User"
    }];
  }

  projectManager.innerHTML = `
    <option value="">-- No manager selected --</option>
    ${selectableUsers.map(user => `
      <option value="${user.userId}">${user.fullName || user.username || "Unnamed user"}</option>
    `).join("")}
  `;
}

function getProjectManagerName(userId) {
  const manager = users.find(u => u.userId === userId);
  return manager ? manager.fullName : "Not assigned";
}

function clearProjectForm() {
  if (!projectId) return;

  projectId.value = "";
  projectCode.value = "";
  projectName.value = "";
  if (projectInternalOrderNumber) projectInternalOrderNumber.value = "";
  projectManager.value = "";
  projectBudgetHours.value = "";
  projectBudgetCost.value = "";
  projectStartDate.value = "";
  projectTargetEndDate.value = "";
  projectStatus.value = "Active";
  saveProjectBtn.textContent = "Save Project";
}

function loadProjectIntoForm(id) {
  const rawProject = projects.find(p => Number(p.projectId ?? p.ProjectId) === Number(id)) || projectAnalytics.find(p => Number(p.projectId ?? p.ProjectId) === Number(id));
  const project = rawProject ? normaliseProjectRow(rawProject) : null;

  if (!project) return;

  projectId.value = project.projectId;
  projectCode.value = project.projectCode || "";
  projectName.value = project.projectName || "";
  if (projectInternalOrderNumber) projectInternalOrderNumber.value = project.internalOrderNumber || "";
  projectManager.value = project.projectManagerUserId || "";
  projectBudgetHours.value = project.budgetHours || "";
  projectBudgetCost.value = project.budgetCost || "";
  projectStartDate.value = formatApiDate(project.startDate);
  projectTargetEndDate.value = formatApiDate(project.targetEndDate);
  projectStatus.value = project.status || "Active";
  saveProjectBtn.textContent = "Update Project";

  const adminButton = document.querySelector('[data-page="adminPage"]');
  if (adminButton) adminButton.click();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function collectProjectForm() {
  return {
    projectCode: projectCode.value || null,
    projectName: projectName.value,
    internalOrderNumber: projectInternalOrderNumber ? projectInternalOrderNumber.value.trim() || null : null,
    projectManagerUserId: projectManager.value ? Number(projectManager.value) : null,
    budgetHours: projectBudgetHours.value ? Number(projectBudgetHours.value) : null,
    budgetCost: projectBudgetCost.value ? Number(projectBudgetCost.value) : null,
    startDate: projectStartDate.value || null,
    targetEndDate: projectTargetEndDate.value || null,
    status: projectStatus.value
  };
}

async function saveProject() {
  try {
    if (!projectName.value.trim()) {
      show({ error: "Project name is required." });
      return;
    }

    const body = collectProjectForm();

    let result;

    if (projectId.value) {
      body.projectId = Number(projectId.value);
      body.isActive = projectStatus.value !== "Inactive";
      result = await api.updateProject(body);
    } else {
      result = await api.createProject(body);
    }

    show(result);
    clearProjectForm();
    await refreshProjects();
    await loadDashboard();
    await loadReport();
    await loadWeek();
  } catch (err) {
    show({ error: err.message });
  }
}

async function deactivateProject(id) {
  try {
    const result = await api.deactivateProject(id);
    show(result);
    await refreshProjects();
    await loadWeek();
  } catch (err) {
    show({ error: err.message });
  }
}

async function reactivateProject(id) {
  try {
    const result = await api.reactivateProject(id);
    show(result);
    await refreshProjects();
    await loadWeek();
  } catch (err) {
    show({ error: err.message });
  }
}

function renderProjects() {
  if (!projectList) return;

  const source = projectAnalytics && projectAnalytics.length ? projectAnalytics : projects;

  if (!source.length) {
    projectList.innerHTML = `<div class="holiday-meta">No projects found.</div>`;
    return;
  }

  projectList.innerHTML = source.map(row => {
    const project = normaliseProjectRow(row);
    const isInactive = !project.isActive || project.status === "Inactive";
    const riskClass = project.riskClass;

    return `
      <div class="project-card project-risk-${riskClass}">
        <div class="project-card-header">
          <div>
            <div class="project-title">${project.projectName}</div>
            <div class="project-code">${project.projectCode || "No code"}${project.internalOrderNumber ? " | IO: " + project.internalOrderNumber : ""}</div>
          </div>

          <div class="project-status-wrap">
            <span class="project-status ${isInactive ? "inactive" : ""}">
              ${project.status || (project.isActive ? "Active" : "Inactive")}
            </span>
            <span class="risk-badge ${riskClass}">
              ${riskClass.toUpperCase()}
            </span>
          </div>
        </div>

        <div class="project-burn">
          <div class="project-burn-top">
            <strong>Time Burn</strong>
            <span>${formatNumber(project.hoursPercent)}%</span>
          </div>
          <div class="project-burn-bar">
            <div class="project-burn-fill ${riskClass}" style="width:${Math.min(project.hoursPercent, 100)}%"></div>
          </div>
        </div>

        <div class="project-burn">
          <div class="project-burn-top">
            <strong>Cost Burn</strong>
            <span>${formatNumber(project.costPercent)}%</span>
          </div>
          <div class="project-burn-bar">
            <div class="project-burn-fill ${riskClass}" style="width:${Math.min(project.costPercent, 100)}%"></div>
          </div>
        </div>

        <div class="project-meta-grid">
          <div class="project-meta">
            <span>Internal Order</span>
            <strong>${project.internalOrderNumber || "--"}</strong>
          </div>

          <div class="project-meta">
            <span>Manager</span>
            <strong>${getProjectManagerNameFlexible(project.projectManagerUserId)}</strong>
          </div>

          <div class="project-meta">
            <span>Budget Hours</span>
            <strong>${formatNumber(project.budgetHours)}</strong>
          </div>

          <div class="project-meta">
            <span>Actual Hours</span>
            <strong>${formatNumber(project.actualHours)}</strong>
          </div>

          <div class="project-meta">
            <span>Remaining Hours</span>
            <strong>${formatNumber(project.remainingHours)}</strong>
          </div>

          <div class="project-meta">
            <span>Budget Cost</span>
            <strong>${formatCurrency(project.budgetCost)}</strong>
          </div>

          <div class="project-meta">
            <span>Actual Spend</span>
            <strong>${formatCurrency(project.actualCost)}</strong>
          </div>

          <div class="project-meta">
            <span>Remaining Cost</span>
            <strong>${formatCurrency(project.remainingCost)}</strong>
          </div>

          <div class="project-meta">
            <span>Start Date</span>
            <strong>${formatApiDate(project.startDate) || "--"}</strong>
          </div>

          <div class="project-meta">
            <span>Target End</span>
            <strong>${formatApiDate(project.targetEndDate) || "--"}</strong>
          </div>
        </div>

        <div class="project-actions">
          <button onclick="loadProjectIntoForm(${project.projectId})">Edit</button>

          ${isInactive
            ? `<button onclick="reactivateProject(${project.projectId})" class="secondary">Reactivate</button>`
            : `<button onclick="deactivateProject(${project.projectId})" class="secondary">Deactivate</button>`
          }
        </div>
      </div>
    `;
  }).join("");
}
function autoLoginFromStorage() {
  const storedUser = api.currentUser();

  if (!storedUser) return;

  currentUser = storedUser;
  currentUserId = currentUser.userId;

  showApp();
  initialiseApp();
}

try {
  initialiseNavigation();
  autoLoginFromStorage();
} catch (err) {
  console.error("Startup error:", err);
  initialiseNavigation();
  show({ error: err.message });
}


// BACKWARDS-COMPATIBILITY BUTTON ALIASES
if (typeof window !== "undefined") {
  window.loadProjectFinancialDashboard = loadProjectFinancialDashboard;
  window.refreshProjectFinancialDashboard = refreshProjectFinancialDashboard;
}



/* ============================================================
   FRONTEND CORE RECOVERY PATCH
   This deliberately overrides fragile patched functions at the end
   of the file so the main app functions are restored.
   ============================================================ */

function pdPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return null;
}

function pdNum(row, ...names) {
  const v = pdPick(row, ...names);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pdDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function pdUkDate(value) {
  const d = pdDateOnly(value);
  const parts = d.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : d;
}

function pdDayName(value) {
  const d = pdDateOnly(value);
  if (!d) return "";
  return new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long" });
}

function pdFieldId(row, camel, pascal) {
  return pdPick(row, camel, pascal);
}

function pdSetHtml(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

function pdSetText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function pdProjectOptions(selectedId) {
  return `
    <option value="">-- Select project --</option>
    ${(projects || []).filter(p => pdPick(p, "isActive", "IsActive") !== false).map(p => {
      const id = pdPick(p, "projectId", "ProjectId");
      const name = pdPick(p, "projectName", "ProjectName") || "";
      return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${name}</option>`;
    }).join("")}
  `;
}

function pdDepartmentOptions(selectedId) {
  return `
    <option value="">-- Select department --</option>
    ${(departments || []).map(d => {
      const id = pdPick(d, "departmentId", "DepartmentId");
      const name = pdPick(d, "departmentName", "DepartmentName") || "";
      return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${name}</option>`;
    }).join("")}
  `;
}

function pdGetWeekDates() {
  const weekInput = document.getElementById("weekStart");
  if (!weekInput || !weekInput.value) return [];

  const start = new Date(`${weekInput.value}T12:00:00`);
  const dates = [];

  for (let i = 0; i < 5; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push(pdDateOnly(d.toISOString()));
  }

  return dates;
}

function pdCreateEntryRow(dateText, entry = null) {
  const row = document.createElement("tr");
  row.dataset.date = dateText;

  const workType = pdPick(entry, "workType", "WorkType") || "Project";
  const projectId = pdPick(entry, "projectId", "ProjectId");
  const departmentId = pdPick(entry, "departmentId", "DepartmentId");
  const hours = pdPick(entry, "hours", "Hours") ?? 0;
  const notes = pdPick(entry, "notes", "Notes") ?? "";

  row.innerHTML = `
    <td class="entry-date-cell">
      <strong>${pdDayName(dateText)}</strong>
      <span>${pdUkDate(dateText)}</span>
    </td>
    <td>
      <select class="workType">
        <option value="Project" ${workType === "Project" ? "selected" : ""}>Project</option>
        <option value="DepartmentSupport" ${workType === "DepartmentSupport" ? "selected" : ""}>Department Support</option>
      </select>
    </td>
    <td><select class="projectId">${pdProjectOptions(projectId)}</select></td>
    <td><select class="departmentId">${pdDepartmentOptions(departmentId)}</select></td>
    <td><input class="hours" type="number" step="0.25" min="0" value="${hours}" /></td>
    <td><input class="notes" type="text" value="${String(notes).replaceAll('"', '&quot;')}" /></td>
    <td><button class="deleteRowBtn secondary" type="button">Delete</button></td>
  `;

  row.querySelector(".deleteRowBtn").onclick = () => {
    row.remove();
    if (typeof updateTotal === "function") updateTotal();
    if (typeof updateDayTotals === "function") updateDayTotals();
    if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();
  };

  return row;
}

function pdCreateDayHeaderRow(dateText) {
  const row = document.createElement("tr");
  row.className = "day-header-row";
  row.dataset.dayHeader = dateText;

  row.innerHTML = `
    <td colspan="7">
      <div class="day-header enhanced-day-header">
        <div class="day-header-title">
          <strong>${pdDayName(dateText)}</strong>
          <span>${pdUkDate(dateText)}</span>
        </div>
        <div class="day-header-meta">
          <span>Day total: <strong class="day-total" data-day-total="${dateText}">0.00</strong> hrs</span>
          <span class="day-leave-pill" data-day-leave="${dateText}" style="display:none;">Annual Leave</span>
          <button type="button" class="addEntryBtn">+ Add Entry</button>
        </div>
      </div>
    </td>
  `;

  row.querySelector(".addEntryBtn").onclick = () => {
    row.after(pdCreateEntryRow(dateText));
    if (typeof updateTotal === "function") updateTotal();
    if (typeof updateDayTotals === "function") updateDayTotals();
    if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();
  };

  return row;
}

function renderWeek(timesheet) {
  currentTimesheet = timesheet || {};
  currentAllocation = pdPick(timesheet, "allocationBreakdown", "AllocationBreakdown") || {
    baseWeeklyHours: pdNum(timesheet, "allocatedHours", "AllocatedHours") || 37.5,
    bankHolidayDeduction: 0,
    holidayDeduction: 0,
    allocatedHours: pdNum(timesheet, "allocatedHours", "AllocatedHours") || 37.5
  };

  const body = document.getElementById("timesheetRows");
  if (!body) return;

  body.innerHTML = "";

  const rawEntries = pdPick(timesheet, "entries", "Entries") || [];
  const weekDates = pdGetWeekDates();

  weekDates.forEach(dateText => {
    const dayEntries = rawEntries.filter(e => pdDateOnly(pdPick(e, "entryDate", "EntryDate")) === dateText);

    body.appendChild(pdCreateDayHeaderRow(dateText));

    if (dayEntries.length) {
      dayEntries.forEach(e => body.appendChild(pdCreateEntryRow(dateText, e)));
    } else {
      body.appendChild(pdCreateEntryRow(dateText));
    }
  });

  if (typeof updateTotal === "function") updateTotal();
  if (typeof updateDayTotals === "function") updateDayTotals();
  if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();
  pdAnnotateWeekHolidays();

  const status = document.getElementById("weekStatus");
  if (status) {
    status.classList.remove("status-submitted", "status-not-submitted", "status-new");
    const exists = Boolean(pdPick(timesheet, "exists", "Exists"));
    const submitted = Boolean(pdPick(timesheet, "submitted", "Submitted"));

    if (!exists) {
      status.textContent = "New week — not submitted";
      status.classList.add("status-new", "status-not-submitted");
    } else if (submitted) {
      status.textContent = "SUBMITTED — this week is locked";
      status.classList.add("status-submitted");
    } else {
      status.textContent = "NOT SUBMITTED — editable draft";
      status.classList.add("status-not-submitted");
    }
  }

  if (typeof setGridLocked === "function") {
    setGridLocked(Boolean(pdPick(timesheet, "submitted", "Submitted")));
  }
}

function collectEntries() {
  const body = document.getElementById("timesheetRows");
  if (!body) return [];

  return [...body.querySelectorAll("tr[data-date]")].map(row => {
    const workType = row.querySelector(".workType")?.value || "";
    const projectValue = row.querySelector(".projectId")?.value || "";
    const departmentValue = row.querySelector(".departmentId")?.value || "";
    const hours = Number(row.querySelector(".hours")?.value || 0);

    return {
      entryDate: row.dataset.date,
      workType,
      projectId: projectValue ? Number(projectValue) : null,
      departmentId: departmentValue ? Number(departmentValue) : null,
      hours,
      notes: row.querySelector(".notes")?.value || ""
    };
  }).filter(e => e.hours > 0);
}

async function loadWeek() {
  try {
    const weekInput = document.getElementById("weekStart");
    if (!weekInput || !weekInput.value) {
      show({ error: "Please select a week start date first." });
      return;
    }

    const weekStartDate = weekInput.value;
    const year = new Date(`${weekStartDate}T12:00:00`).getFullYear();

    if (api.getBankHolidays) {
      bankHolidays = await api.getBankHolidays(`${year}-01-01`, `${year}-12-31`);
    }

    const timesheet = await api.getTimesheet(currentUserId, weekStartDate);

    await loadExtraHours();
    renderWeek(timesheet);
    show({ message: "Timesheet week loaded.", weekStartDate, entriesLoaded: (timesheet.entries || timesheet.Entries || []).length });
  } catch (err) {
    console.error("loadWeek failed", err);
    show({ error: err.message });
  }
}

async function saveWeek() {
  try {
    const weekInput = document.getElementById("weekStart");
    const entries = collectEntries();

    const body = {
      userId: currentUserId,
      weekStartDate: weekInput.value,
      allocatedHours: Number(currentAllocation?.allocatedHours ?? currentAllocation?.AllocatedHours ?? 37.5),
      entries
    };

    const result = await api.saveTimesheet(body);
    show(result);
    await loadWeek();
    await loadDashboard();
    await loadReport();
  } catch (err) {
    console.error("saveWeek failed", err);
    show({ error: err.message });
  }
}

function pdAnnotateWeekHolidays() {
  const body = document.getElementById("timesheetRows");
  if (!body || !Array.isArray(currentTeamHolidayData)) return;

  const dates = pdGetWeekDates();
  const myHolidays = currentTeamHolidayData.filter(h =>
    Number(pdPick(h, "userId", "UserId")) === Number(currentUserId) &&
    String(pdPick(h, "status", "Status")) === "Booked"
  );

  dates.forEach(dateText => {
    const hours = myHolidays.reduce((sum, h) => {
      const start = pdDateOnly(pdPick(h, "startDate", "StartDate"));
      const end = pdDateOnly(pdPick(h, "endDate", "EndDate"));
      if (dateText < start || dateText > end) return sum;
      const perDay = Number(pdPick(h, "hoursPerDay", "HoursPerDay") || 7.5);
      const half = Boolean(pdPick(h, "isHalfDay", "IsHalfDay"));
      return sum + (half ? perDay / 2 : perDay);
    }, 0);

    const pill = body.querySelector(`[data-day-leave="${dateText}"]`);
    if (pill && hours > 0) {
      pill.style.display = "inline-flex";
      pill.textContent = `Annual Leave ${formatNumber(hours)} hrs`;
    } else if (pill) {
      pill.style.display = "none";
    }
  });
}

function renderTeamCalendar(holidays = []) {
  const cal = document.getElementById("teamCalendar");
  const label = document.getElementById("calendarMonthLabel");
  if (!cal) return;

  cal.innerHTML = "";

  if (label) {
    label.textContent = calendarMonth.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  }

  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach(day => {
    const cell = document.createElement("div");
    cell.className = "calendar-day-name";
    cell.textContent = day;
    cal.appendChild(cell);
  });

  const monthStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1, 12, 0, 0);
  const startOffset = (monthStart.getDay() + 6) % 7;
  const gridStart = new Date(monthStart);
  gridStart.setDate(monthStart.getDate() - startOffset);

  for (let i = 0; i < 42; i++) {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + i);

    const dateText = pdDateOnly(date.toISOString());
    const outside = date.getMonth() !== calendarMonth.getMonth();
    const bankHoliday = (bankHolidays || []).find(b => pdDateOnly(pdPick(b, "holidayDate", "HolidayDate")) === dateText);

    const cell = document.createElement("div");
    cell.className = `calendar-cell ${outside ? "outside-month" : ""} ${bankHoliday ? "bank-holiday" : ""}`;
    cell.dataset.date = dateText;

    cell.innerHTML = `<div class="calendar-date">${date.getDate()}</div>`;

    if (bankHoliday) {
      const bhName = pdPick(bankHoliday, "holidayName", "HolidayName") || "Bank Holiday";
      cell.innerHTML += `<div class="calendar-bank-holiday">${bhName}</div>`;
    }

    (holidays || []).filter(h => {
      if (String(pdPick(h, "status", "Status")) !== "Booked") return false;
      const start = pdDateOnly(pdPick(h, "startDate", "StartDate"));
      const end = pdDateOnly(pdPick(h, "endDate", "EndDate"));
      return dateText >= start && dateText <= end;
    }).forEach(h => {
      const fullName = pdPick(h, "fullName", "FullName") || "Holiday";
      const half = Boolean(pdPick(h, "isHalfDay", "IsHalfDay"));
      const userId = pdPick(h, "userId", "UserId");
      const item = document.createElement("div");
      item.className = `calendar-holiday ${half ? "half-day" : ""}`;
      item.style.borderLeftColor = typeof getPersonColour === "function" ? getPersonColour(userId) : "#2563eb";
      item.textContent = `${fullName}${half ? " (½)" : ""}`;
      cell.appendChild(item);
    });

    if (!bankHoliday) {
      cell.onclick = () => {
        const startInput = document.getElementById("holidayStart");
        const endInput = document.getElementById("holidayEnd");

        if (!startInput || !endInput) return;

        if (!startInput.value || (startInput.value && endInput.value)) {
          startInput.value = dateText;
          endInput.value = "";
        } else {
          endInput.value = dateText;
          if (endInput.value < startInput.value) {
            const tmp = startInput.value;
            startInput.value = endInput.value;
            endInput.value = tmp;
          }
        }
      };
    }

    cal.appendChild(cell);
  }
}

async function loadHolidays() {
  try {
    await loadBankHolidays();

    const mine = await api.getMyHolidays(currentUserId);
    const team = await api.getTeamHolidays();

    currentTeamHolidayData = team || [];

    if (typeof renderMyHolidays === "function") renderMyHolidays(mine || []);
    if (typeof renderTeamHolidays === "function") renderTeamHolidays(team || []);
    renderTeamCalendar(team || []);
    pdRenderHolidayBalances(mine || []);
    pdAnnotateWeekHolidays();
  } catch (err) {
    console.error("loadHolidays failed", err);
    show({ error: err.message });
  }
}

function pdRenderHolidayBalances(holidays) {
  const allowanceDays = 26;
  const dayHours = 7.5;
  const allowanceHours = allowanceDays * dayHours;

  const takenHours = (holidays || []).filter(h =>
    String(pdPick(h, "status", "Status")) === "Booked" &&
    !Boolean(pdPick(h, "usesExtraHoursWorked", "UsesExtraHoursWorked"))
  ).reduce((sum, h) => {
    const start = new Date(`${pdDateOnly(pdPick(h, "startDate", "StartDate"))}T12:00:00`);
    const end = new Date(`${pdDateOnly(pdPick(h, "endDate", "EndDate"))}T12:00:00`);
    const days = Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())
      ? 0
      : Math.floor((end - start) / 86400000) + 1;
    const perDay = Number(pdPick(h, "hoursPerDay", "HoursPerDay") || dayHours);
    const half = Boolean(pdPick(h, "isHalfDay", "IsHalfDay"));
    return sum + (half ? perDay / 2 : days * perDay);
  }, 0);

  pdSetText("annualAllowanceDays", `${allowanceDays} days`);
  pdSetText("annualLeaveTakenDays", `${formatNumber(takenHours / dayHours)} days`);
  pdSetText("annualLeaveRemainingDays", `${formatNumber(Math.max((allowanceHours - takenHours) / dayHours, 0))} days`);

  const ledger = document.getElementById("annualLeaveLedger");
  if (ledger) {
    ledger.innerHTML = `
      <div class="condensed-table-scroll">
        <table class="ledger-table compact-ledger-table">
          <thead><tr><th>Start</th><th>End</th><th>Hours/day</th><th>Half day</th><th>Uses extra</th><th>Status</th><th>Notes</th></tr></thead>
          <tbody>
            ${(holidays || []).map(h => `
              <tr>
                <td>${pdUkDate(pdPick(h, "startDate", "StartDate"))}</td>
                <td>${pdUkDate(pdPick(h, "endDate", "EndDate"))}</td>
                <td>${formatNumber(pdPick(h, "hoursPerDay", "HoursPerDay") || 0)}</td>
                <td>${pdPick(h, "isHalfDay", "IsHalfDay") ? "Yes" : "No"}</td>
                <td>${pdPick(h, "usesExtraHoursWorked", "UsesExtraHoursWorked") ? "Yes" : "No"}</td>
                <td>${pdPick(h, "status", "Status") || ""}</td>
                <td>${pdPick(h, "notes", "Notes") || ""}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }
}

async function loadExtraHours() {
  try {
    if (!api.getExtraHours || !currentUserId) return;

    const extra = await api.getExtraHours(currentUserId);
    const ledger = pdPick(extra, "ledger", "Ledger") || [];
    const calculated = ledger.reduce((sum, row) => sum + Number(pdPick(row, "hours", "Hours") || 0), 0);

    currentExtraHoursBalance = Number(pdPick(extra, "balance", "Balance") ?? calculated ?? 0);

    pdSetText("extraHoursBalance", formatNumber(currentExtraHoursBalance));
    pdSetText("holidayExtraHoursBalance", `${formatNumber(currentExtraHoursBalance)} hrs`);

    const el = document.getElementById("extraHoursLedger");
    if (el) {
      el.innerHTML = `
        <div class="condensed-table-scroll">
          <table class="ledger-table compact-ledger-table">
            <thead><tr><th>Date</th><th>Hours</th><th>Type</th><th>Reason</th><th>Created</th></tr></thead>
            <tbody>
              ${ledger.map(r => `
                <tr>
                  <td>${pdUkDate(pdPick(r, "entryDate", "EntryDate"))}</td>
                  <td>${formatNumber(pdPick(r, "hours", "Hours") || 0)}</td>
                  <td>${pdPick(r, "entryType", "EntryType") || ""}</td>
                  <td>${pdPick(r, "reason", "Reason") || ""}</td>
                  <td>${pdUkDate(pdPick(r, "createdAt", "CreatedAt"))}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();
  } catch (err) {
    console.error("loadExtraHours failed", err);
  }
}

async function loadCostReports() {
  try {
    if (!api.getCostReports) {
      show({ error: "Cost API functions are missing from api.js" });
      return;
    }

    const fromInput = document.getElementById("costFilterFrom");
    const toInput = document.getElementById("costFilterTo");
    const typeInput = document.getElementById("costFilterType");

    const from = fromInput?.value || "2000-01-01";
    const to = toInput?.value || pdDateOnly(new Date().toISOString());
    const type = typeInput?.value || "";

    let reports = await api.getCostReports(from, to, type);

    if (!Array.isArray(reports) || reports.length === 0) {
      reports = await api.getCostReports("2000-01-01", pdDateOnly(new Date().toISOString()), type);
    }

    currentCostReports = reports || [];

    try {
      const summary = api.getCostSummary ? await api.getCostSummary(from, to) : [];
      if (typeof renderCostSummary === "function") renderCostSummary(summary);
    } catch {}

    if (typeof renderCostCharts === "function") renderCostCharts(currentCostReports);
    if (typeof renderCostReports === "function") renderCostReports(currentCostReports);

    show({ message: "Cost reports loaded.", rows: currentCostReports.length });
  } catch (err) {
    console.error("loadCostReports failed", err);
    show({ error: err.message });
  }
}

function pdRebindCoreButtons() {
  const bindClick = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };

  bindClick("loadBtn", loadWeek);
  bindClick("saveBtn", saveWeek);
  bindClick("submitBtn", submitWeek);
  bindClick("reopenBtn", reopenWeek);
  bindClick("bookHolidayBtn", bookHoliday);
  bindClick("loadHolidaysBtn", loadHolidays);
  bindClick("loadCostsBtn", loadCostReports);

  document.querySelectorAll(".nav-btn").forEach(button => {
    button.onclick = () => {
      const targetPage = button.dataset.page;
      document.querySelectorAll(".nav-btn").forEach(btn => btn.classList.remove("active"));
      button.classList.add("active");

      document.querySelectorAll(".page-section").forEach(section => {
        section.classList.remove("active-page");
        section.style.display = "none";
      });

      const target = document.getElementById(targetPage);
      if (target) {
        target.classList.add("active-page");
        target.style.display = "block";
      }
    };
  });
}

document.addEventListener("DOMContentLoaded", pdRebindCoreButtons);
setTimeout(pdRebindCoreButtons, 500);
setTimeout(() => {
  try {
    if (currentUserId) {
      loadWeek();
      loadHolidays();
      loadCostReports();
    }
  } catch (err) {
    console.warn("Post-load refresh skipped:", err);
  }
}, 1500);



/* ============================================================
   HOLIDAY CALENDAR + COST REPORT FINAL FIX
   Appended last so it overrides previous fragile handlers.
   ============================================================ */

function finalFindElement(...ids) {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) return el;
  }
  return null;
}

function finalDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function finalTodayIso() {
  return finalDateOnly(new Date().toISOString());
}

function finalMonthStartIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function finalUkDate(value) {
  const d = finalDateOnly(value);
  const parts = d.split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : d;
}

function finalPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return null;
}

function finalNumber(row, ...names) {
  const n = Number(finalPick(row, ...names));
  return Number.isFinite(n) ? n : 0;
}

function finalSetHolidayInputs(dateText) {
  const startInput = finalFindElement(
    "holidayStart",
    "holidayStartDate",
    "holidayFrom",
    "holidayFromDate",
    "holidayStartInput"
  );

  const endInput = finalFindElement(
    "holidayEnd",
    "holidayEndDate",
    "holidayTo",
    "holidayToDate",
    "holidayEndInput"
  );

  if (!startInput || !endInput) {
    console.warn("Holiday date inputs not found. Expected holidayStart/holidayEnd or equivalent.");
    show({ error: "Holiday start/end input fields were not found on this page." });
    return;
  }

  if (!startInput.value || (startInput.value && endInput.value)) {
    startInput.value = dateText;
    endInput.value = "";
    show({ message: `Holiday start selected: ${finalUkDate(dateText)}` });
  } else {
    endInput.value = dateText;

    if (endInput.value < startInput.value) {
      const tmp = startInput.value;
      startInput.value = endInput.value;
      endInput.value = tmp;
    }

    show({
      message: `Holiday range selected: ${finalUkDate(startInput.value)} to ${finalUkDate(endInput.value)}`
    });
  }

  startInput.dispatchEvent(new Event("change", { bubbles: true }));
  endInput.dispatchEvent(new Event("change", { bubbles: true }));
}

function finalBindCalendarCells() {
  document.querySelectorAll(".calendar-cell").forEach(cell => {
    const isBankHoliday = cell.classList.contains("bank-holiday");
    const dateText = cell.dataset.date || cell.getAttribute("data-date");

    if (!dateText || isBankHoliday) return;

    cell.style.cursor = "pointer";
    cell.onclick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      finalSetHolidayInputs(dateText);
    };
  });
}

const originalRenderTeamCalendarFinal = typeof renderTeamCalendar === "function" ? renderTeamCalendar : null;

renderTeamCalendar = function(holidays = []) {
  if (originalRenderTeamCalendarFinal) {
    originalRenderTeamCalendarFinal(holidays);
  }

  finalBindCalendarCells();
  setTimeout(finalBindCalendarCells, 100);
};

async function finalLoadCostsDirect() {
  const fromEl = finalFindElement("costFilterFrom", "costFrom", "costDateFrom");
  const toEl = finalFindElement("costFilterTo", "costTo", "costDateTo");
  const typeEl = finalFindElement("costFilterType", "costTypeFilter");

  const from = fromEl?.value || finalMonthStartIso();
  const to = toEl?.value || finalTodayIso();
  const type = typeEl?.value || "";

  if (!api || typeof api.getCostReports !== "function") {
    show({ error: "api.getCostReports is missing. Replace api.js from this pack." });
    return [];
  }

  let reports = [];

  try {
    reports = await api.getCostReports(from, to, type);
  } catch (err) {
    console.warn("Filtered cost report load failed, trying all-time fallback.", err);
  }

  if (!Array.isArray(reports) || reports.length === 0) {
    reports = await api.getCostReports("2000-01-01", finalTodayIso(), type);
  }

  currentCostReports = Array.isArray(reports) ? reports : [];

  finalRenderCostReports(currentCostReports);

  if (typeof renderCostCharts === "function") {
    try { renderCostCharts(currentCostReports); } catch (err) { console.warn("Cost charts failed", err); }
  }

  show({ message: "Cost reports loaded.", rows: currentCostReports.length });
  return currentCostReports;
}

function finalRenderCostReports(reports) {
  const target = finalFindElement("costReportsList", "costReportList", "costLedger", "costReportLedger");
  if (!target) {
    console.warn("Cost reports target element not found.");
    return;
  }

  if (!reports || reports.length === 0) {
    target.innerHTML = `<div class="empty-chart-state">No cost reports found.</div>`;
    return;
  }

  target.innerHTML = `
    <div class="condensed-table-scroll">
      <table class="ledger-table compact-ledger-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Req No.</th>
            <th>Date</th>
            <th>Supplier</th>
            <th>Amount</th>
            <th>Project Id</th>
            <th>Internal Order</th>
            <th>OPEX Account</th>
            <th>Cost Centre</th>
            <th>Department</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          ${reports.map(r => `
            <tr>
              <td>${finalPick(r, "costType", "CostType") || ""}</td>
              <td>${finalPick(r, "requisitionNumber", "RequisitionNumber") || ""}</td>
              <td>${finalUkDate(finalPick(r, "requisitionDate", "RequisitionDate"))}</td>
              <td>${finalPick(r, "supplierName", "SupplierName") || ""}</td>
              <td><strong>${typeof formatCurrency === "function" ? formatCurrency(finalNumber(r, "amount", "Amount")) : finalNumber(r, "amount", "Amount")}</strong></td>
              <td>${finalPick(r, "projectId", "ProjectId") || ""}</td>
              <td>${finalPick(r, "internalAccountNumber", "InternalAccountNumber") || ""}</td>
              <td>${finalPick(r, "opexAccountNumber", "OpexAccountNumber") || ""}</td>
              <td>${finalPick(r, "costCentreCode", "CostCentreCode") || ""}</td>
              <td>${finalPick(r, "departmentId", "DepartmentId") || ""}</td>
              <td>${finalPick(r, "notes", "Notes") || ""}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

loadCostReports = finalLoadCostsDirect;

function finalBindCostButtons() {
  const btn = finalFindElement("loadCostsBtn", "loadCostReportsBtn", "loadCostReportBtn");
  if (btn) btn.onclick = finalLoadCostsDirect;
}

document.addEventListener("DOMContentLoaded", () => {
  finalBindCalendarCells();
  finalBindCostButtons();
});

setTimeout(() => {
  finalBindCalendarCells();
  finalBindCostButtons();
}, 500);

setTimeout(() => {
  finalBindCalendarCells();
  finalBindCostButtons();
}, 1500);



/* ============================================================
   DATE HELPER + HOLIDAY CLICK + COST LEDGER PATCH
   Fixes missing formatDisplayDateUk and forces old renderCostReports
   to use a safe renderer.
   ============================================================ */

function formatDisplayDateUk(value) {
  if (!value) return "";
  const dateText = String(value).split("T")[0].split(" ")[0];
  const parts = dateText.split("-");
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return dateText;
}

function finalSafePick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function finalSafeNumber(row, ...names) {
  const n = Number(finalSafePick(row, ...names));
  return Number.isFinite(n) ? n : 0;
}

function bindHolidayCalendarClicksHard() {
  const startInput =
    document.getElementById("holidayStart") ||
    document.getElementById("holidayStartDate") ||
    document.getElementById("holidayFrom") ||
    document.getElementById("holidayFromDate");

  const endInput =
    document.getElementById("holidayEnd") ||
    document.getElementById("holidayEndDate") ||
    document.getElementById("holidayTo") ||
    document.getElementById("holidayToDate");

  document.querySelectorAll(".calendar-cell").forEach(cell => {
    const dateText = cell.dataset.date || cell.getAttribute("data-date");

    if (!dateText || cell.classList.contains("bank-holiday")) return;

    cell.style.cursor = "pointer";

    cell.onclick = () => {
      if (!startInput || !endInput) {
        show({ error: "Holiday start/end fields could not be found." });
        return;
      }

      if (!startInput.value || (startInput.value && endInput.value)) {
        startInput.value = dateText;
        endInput.value = "";
        show({ message: `Holiday start selected: ${formatDisplayDateUk(dateText)}` });
      } else {
        endInput.value = dateText;

        if (endInput.value < startInput.value) {
          const temp = startInput.value;
          startInput.value = endInput.value;
          endInput.value = temp;
        }

        show({ message: `Holiday range selected: ${formatDisplayDateUk(startInput.value)} to ${formatDisplayDateUk(endInput.value)}` });
      }

      startInput.dispatchEvent(new Event("input", { bubbles: true }));
      startInput.dispatchEvent(new Event("change", { bubbles: true }));
      endInput.dispatchEvent(new Event("input", { bubbles: true }));
      endInput.dispatchEvent(new Event("change", { bubbles: true }));
    };
  });
}

const oldRenderTeamCalendarHardFix = typeof renderTeamCalendar === "function" ? renderTeamCalendar : null;

renderTeamCalendar = function(holidays = []) {
  if (oldRenderTeamCalendarHardFix) oldRenderTeamCalendarHardFix(holidays);
  bindHolidayCalendarClicksHard();
  setTimeout(bindHolidayCalendarClicksHard, 100);
  setTimeout(bindHolidayCalendarClicksHard, 500);
};

function renderCostReports(reports) {
  const target =
    document.getElementById("costReportsList") ||
    document.getElementById("costReportList") ||
    document.getElementById("costLedger") ||
    document.getElementById("costReportLedger");

  if (!target) {
    console.warn("Cost ledger target not found.");
    return;
  }

  if (!Array.isArray(reports) || reports.length === 0) {
    target.innerHTML = `<div class="empty-chart-state">No cost reports found.</div>`;
    return;
  }

  target.innerHTML = `
    <div class="condensed-table-scroll">
      <table class="ledger-table compact-ledger-table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Req No.</th>
            <th>Date</th>
            <th>Supplier</th>
            <th>Amount</th>
            <th>Project</th>
            <th>Internal Order</th>
            <th>OPEX Account</th>
            <th>Cost Centre</th>
            <th>Department</th>
            <th>Logged By</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          ${reports.map(row => {
            const amount = finalSafeNumber(row, "amount", "Amount");
            return `
              <tr>
                <td>${finalSafePick(row, "costType", "CostType")}</td>
                <td>${finalSafePick(row, "requisitionNumber", "RequisitionNumber")}</td>
                <td>${formatDisplayDateUk(finalSafePick(row, "requisitionDate", "RequisitionDate"))}</td>
                <td>${finalSafePick(row, "supplierName", "SupplierName")}</td>
                <td><strong>${typeof formatCurrency === "function" ? formatCurrency(amount) : amount.toFixed(2)}</strong></td>
                <td>${finalSafePick(row, "projectName", "ProjectName", "projectId", "ProjectId")}</td>
                <td>${finalSafePick(row, "internalAccountNumber", "InternalAccountNumber")}</td>
                <td>${finalSafePick(row, "opexAccountNumber", "OpexAccountNumber")}</td>
                <td>${finalSafePick(row, "costCentreCode", "CostCentreCode")}</td>
                <td>${finalSafePick(row, "departmentName", "DepartmentName", "departmentId", "DepartmentId")}</td>
                <td>${finalSafePick(row, "createdByName", "CreatedByName", "createdByUserId", "CreatedByUserId")}</td>
                <td>${finalSafePick(row, "notes", "Notes")}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

async function loadCostReportsHardFix() {
  try {
    const fromEl = document.getElementById("costFilterFrom");
    const toEl = document.getElementById("costFilterTo");
    const typeEl = document.getElementById("costFilterType");

    const today = new Date();
    const from = fromEl?.value || `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
    const to = toEl?.value || String(today.toISOString()).split("T")[0];
    const type = typeEl?.value || "";

    let reports = [];

    try {
      reports = await api.getCostReports(from, to, type);
    } catch (err) {
      console.warn("Cost report filtered load failed:", err);
    }

    if (!Array.isArray(reports) || reports.length === 0) {
      reports = await api.getCostReports("2000-01-01", to, type);
    }

    currentCostReports = reports;
    renderCostReports(reports);

    if (typeof renderCostCharts === "function") {
      try { renderCostCharts(reports); } catch (err) { console.warn("Cost charts failed:", err); }
    }

    show({ message: "Cost reports loaded.", rows: reports.length });
  } catch (err) {
    console.error("loadCostReportsHardFix failed:", err);
    show({ error: err.message });
  }
}

loadCostReports = loadCostReportsHardFix;

function bindCostButtonHardFix() {
  const btn =
    document.getElementById("loadCostsBtn") ||
    document.getElementById("loadCostReportsBtn") ||
    document.getElementById("loadCostReportBtn");

  if (btn) btn.onclick = loadCostReportsHardFix;
}

document.addEventListener("DOMContentLoaded", () => {
  bindHolidayCalendarClicksHard();
  bindCostButtonHardFix();
});

setTimeout(() => {
  bindHolidayCalendarClicksHard();
  bindCostButtonHardFix();
}, 500);

setTimeout(() => {
  bindHolidayCalendarClicksHard();
  bindCostButtonHardFix();
}, 1500);




/* ============================================================
   FINAL TIMESHEET / HOLIDAY / COST REPAIR
   Purpose:
   - Holiday calendar click works using event delegation, not fragile per-cell binding.
   - Annual leave and bank holidays are greyed out in timesheet.
   - Bank holidays allow deliberate extra-hours entries only.
   - Cost report charts render from the data already loaded.
   ============================================================ */

function finalRepairPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function finalRepairNum(row, ...names) {
  const n = Number(finalRepairPick(row, ...names));
  return Number.isFinite(n) ? n : 0;
}

function finalRepairDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function finalRepairUkDate(value) {
  const d = finalRepairDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function finalRepairDayName(value) {
  const d = finalRepairDateOnly(value);
  if (!d) return "";
  return new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long" });
}

function finalRepairMoney(value) {
  const n = Number(value || 0);
  if (typeof formatCurrency === "function") return formatCurrency(n);
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function finalRepairNumber(value) {
  const n = Number(value || 0);
  if (typeof formatNumber === "function") return formatNumber(n);
  return n.toFixed(2);
}

function finalRepairShow(message) {
  if (typeof show === "function") show(message);
  else console.log(message);
}

function finalRepairGetWeekDates() {
  const input = document.getElementById("weekStart");
  if (!input || !input.value) return [];

  const start = new Date(`${input.value}T12:00:00`);
  const dates = [];

  for (let i = 0; i < 5; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push(finalRepairDateOnly(d.toISOString()));
  }

  return dates;
}

function finalRepairIsBankHoliday(dateText) {
  return (bankHolidays || []).find(b => finalRepairDateOnly(finalRepairPick(b, "holidayDate", "HolidayDate")) === dateText);
}

function finalRepairUserLeaveHours(dateText) {
  const holidays = Array.isArray(currentTeamHolidayData) ? currentTeamHolidayData : [];

  return holidays
    .filter(h =>
      Number(finalRepairPick(h, "userId", "UserId")) === Number(currentUserId) &&
      String(finalRepairPick(h, "status", "Status")) === "Booked"
    )
    .reduce((sum, h) => {
      const start = finalRepairDateOnly(finalRepairPick(h, "startDate", "StartDate"));
      const end = finalRepairDateOnly(finalRepairPick(h, "endDate", "EndDate"));

      if (!start || !end || dateText < start || dateText > end) return sum;

      const hours = Number(finalRepairPick(h, "hoursPerDay", "HoursPerDay") || 7.5);
      const half = Boolean(finalRepairPick(h, "isHalfDay", "IsHalfDay"));

      return sum + (half ? hours / 2 : hours);
    }, 0);
}

function finalRepairProjectOptions(selectedId) {
  return `
    <option value="">-- Select project --</option>
    ${(projects || []).map(p => {
      const id = finalRepairPick(p, "projectId", "ProjectId");
      const name = finalRepairPick(p, "projectName", "ProjectName");
      return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${name}</option>`;
    }).join("")}
  `;
}

function finalRepairDepartmentOptions(selectedId) {
  return `
    <option value="">-- Select department --</option>
    ${(departments || []).map(d => {
      const id = finalRepairPick(d, "departmentId", "DepartmentId");
      const name = finalRepairPick(d, "departmentName", "DepartmentName");
      return `<option value="${id}" ${String(id) === String(selectedId || "") ? "selected" : ""}>${name}</option>`;
    }).join("")}
  `;
}

function finalRepairCreateEntryRow(dateText, entry = null, options = {}) {
  const row = document.createElement("tr");
  row.dataset.date = dateText;
  row.dataset.extraHolidayEntry = options.extraHolidayEntry ? "true" : "false";

  const workType = finalRepairPick(entry, "workType", "WorkType") || "Project";
  const projectId = finalRepairPick(entry, "projectId", "ProjectId");
  const departmentId = finalRepairPick(entry, "departmentId", "DepartmentId");
  const hours = finalRepairPick(entry, "hours", "Hours") || "";
  const notes = finalRepairPick(entry, "notes", "Notes") || (options.extraHolidayEntry ? "Extra hours worked on bank holiday" : "");

  row.innerHTML = `
    <td class="entry-date-cell">
      <strong>${finalRepairDayName(dateText)}</strong>
      <span>${finalRepairUkDate(dateText)}</span>
      ${options.extraHolidayEntry ? `<em class="extra-hours-tag">Extra hours</em>` : ""}
    </td>
    <td>
      <select class="workType">
        <option value="Project" ${workType === "Project" ? "selected" : ""}>Project</option>
        <option value="DepartmentSupport" ${workType === "DepartmentSupport" ? "selected" : ""}>Department Support</option>
      </select>
    </td>
    <td><select class="projectId">${finalRepairProjectOptions(projectId)}</select></td>
    <td><select class="departmentId">${finalRepairDepartmentOptions(departmentId)}</select></td>
    <td><input class="hours" type="number" step="0.25" min="0" value="${hours}" /></td>
    <td><input class="notes" type="text" value="${String(notes).replaceAll('"', '&quot;')}" /></td>
    <td><button type="button" class="deleteRowBtn secondary">Delete</button></td>
  `;

  row.querySelector(".deleteRowBtn").onclick = () => {
    row.remove();
    if (typeof updateTotal === "function") updateTotal();
    if (typeof updateDayTotals === "function") updateDayTotals();
    if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();
  };

  return row;
}

function finalRepairCreateBlockedDayRow(dateText, type, label, details, existingEntries = []) {
  const row = document.createElement("tr");
  row.className = `blocked-day-row blocked-${type}`;
  row.dataset.blockedDate = dateText;

  const allowBankHolidayExtra = type === "bank-holiday";

  row.innerHTML = `
    <td colspan="7">
      <div class="blocked-day-panel">
        <div>
          <strong>${finalRepairDayName(dateText)} - ${finalRepairUkDate(dateText)}</strong>
          <span>${label}</span>
          ${details ? `<em>${details}</em>` : ""}
        </div>
        ${allowBankHolidayExtra ? `<button type="button" class="addBankHolidayExtraBtn">+ Add extra-hours entry</button>` : ""}
      </div>
    </td>
  `;

  if (allowBankHolidayExtra) {
    row.querySelector(".addBankHolidayExtraBtn").onclick = () => {
      const entryRow = finalRepairCreateEntryRow(dateText, null, { extraHolidayEntry: true });
      row.after(entryRow);
      if (typeof updateTotal === "function") updateTotal();
      if (typeof updateDayTotals === "function") updateDayTotals();
      if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();
    };
  }

  return row;
}

function finalRepairCreateNormalDayHeader(dateText) {
  const row = document.createElement("tr");
  row.className = "day-header-row";
  row.dataset.dayHeader = dateText;

  row.innerHTML = `
    <td colspan="7">
      <div class="day-header enhanced-day-header">
        <div class="day-header-title">
          <strong>${finalRepairDayName(dateText)}</strong>
          <span>${finalRepairUkDate(dateText)}</span>
        </div>
        <div class="day-header-meta">
          <span>Day total: <strong class="day-total" data-day-total="${dateText}">0.00</strong> hrs</span>
          <button type="button" class="addEntryBtn">+ Add Entry</button>
        </div>
      </div>
    </td>
  `;

  row.querySelector(".addEntryBtn").onclick = () => {
    row.after(finalRepairCreateEntryRow(dateText));
    if (typeof updateTotal === "function") updateTotal();
    if (typeof updateDayTotals === "function") updateDayTotals();
    if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();
  };

  return row;
}

renderWeek = function(timesheet) {
  currentTimesheet = timesheet || {};

  currentAllocation = finalRepairPick(timesheet, "allocationBreakdown", "AllocationBreakdown") || {
    allocatedHours: finalRepairNum(timesheet, "allocatedHours", "AllocatedHours") || 37.5
  };

  const body = document.getElementById("timesheetRows");
  if (!body) return;

  body.innerHTML = "";

  const entries = finalRepairPick(timesheet, "entries", "Entries") || [];
  const dates = finalRepairGetWeekDates();

  dates.forEach(dateText => {
    const bankHoliday = finalRepairIsBankHoliday(dateText);
    const leaveHours = finalRepairUserLeaveHours(dateText);
    const dayEntries = entries.filter(e => finalRepairDateOnly(finalRepairPick(e, "entryDate", "EntryDate")) === dateText);

    if (leaveHours > 0) {
      body.appendChild(finalRepairCreateBlockedDayRow(
        dateText,
        "annual-leave",
        `Annual Leave - ${finalRepairNumber(leaveHours)} hrs`,
        "This day is locked. Time cannot be booked against annual leave."
      ));

      // Show any existing data read-only to avoid hiding historical mistakes.
      dayEntries.forEach(e => {
        const readonlyRow = finalRepairCreateEntryRow(dateText, e);
        readonlyRow.classList.add("read-only-entry-row");
        readonlyRow.dataset.blocked = "true";
        readonlyRow.querySelectorAll("input, select, button").forEach(el => el.disabled = true);
        body.appendChild(readonlyRow);
      });

      return;
    }

    if (bankHoliday) {
      const bankName = finalRepairPick(bankHoliday, "holidayName", "HolidayName") || "Bank Holiday";

      body.appendChild(finalRepairCreateBlockedDayRow(
        dateText,
        "bank-holiday",
        `Bank Holiday - ${bankName}`,
        "Standard time is locked. Use extra-hours entry if work was carried out."
      ));

      dayEntries.forEach(e => {
        body.appendChild(finalRepairCreateEntryRow(dateText, e, { extraHolidayEntry: true }));
      });

      return;
    }

    body.appendChild(finalRepairCreateNormalDayHeader(dateText));

    if (dayEntries.length) {
      dayEntries.forEach(e => body.appendChild(finalRepairCreateEntryRow(dateText, e)));
    } else {
      body.appendChild(finalRepairCreateEntryRow(dateText));
    }
  });

  if (typeof updateTotal === "function") updateTotal();
  if (typeof updateDayTotals === "function") updateDayTotals();
  if (typeof updateAllocationDisplay === "function") updateAllocationDisplay();

  const status = document.getElementById("weekStatus");
  if (status) {
    status.classList.remove("status-submitted", "status-not-submitted", "status-new");
    const exists = Boolean(finalRepairPick(timesheet, "exists", "Exists"));
    const submitted = Boolean(finalRepairPick(timesheet, "submitted", "Submitted"));

    if (!exists) {
      status.textContent = "New week - not submitted";
      status.classList.add("status-new", "status-not-submitted");
    } else if (submitted) {
      status.textContent = "SUBMITTED - this week is locked";
      status.classList.add("status-submitted");
    } else {
      status.textContent = "NOT SUBMITTED - editable draft";
      status.classList.add("status-not-submitted");
    }
  }

  if (typeof setGridLocked === "function") {
    setGridLocked(Boolean(finalRepairPick(timesheet, "submitted", "Submitted")));
  }
};

collectEntries = function() {
  const body = document.getElementById("timesheetRows");
  if (!body) return [];

  return [...body.querySelectorAll("tr[data-date]")]
    .filter(row => row.dataset.blocked !== "true")
    .map(row => {
      const hours = Number(row.querySelector(".hours")?.value || 0);
      const workType = row.querySelector(".workType")?.value || "";
      const projectValue = row.querySelector(".projectId")?.value || "";
      const departmentValue = row.querySelector(".departmentId")?.value || "";

      return {
        entryDate: row.dataset.date,
        workType,
        projectId: projectValue ? Number(projectValue) : null,
        departmentId: departmentValue ? Number(departmentValue) : null,
        hours,
        notes: row.querySelector(".notes")?.value || ""
      };
    })
    .filter(e => e.hours > 0);
};

function finalRepairFindHolidayInputs() {
  const start =
    document.getElementById("holidayStart") ||
    document.getElementById("holidayStartDate") ||
    document.querySelector("#holidayPlanner input[type='date']") ||
    document.querySelector("#holidaysPage input[type='date']") ||
    document.querySelector(".holiday-page input[type='date']");

  let end =
    document.getElementById("holidayEnd") ||
    document.getElementById("holidayEndDate");

  if (!end) {
    const scope =
      document.getElementById("holidayPlanner") ||
      document.getElementById("holidaysPage") ||
      document.querySelector(".holiday-page") ||
      document;

    const dateInputs = [...scope.querySelectorAll("input[type='date']")];
    end = dateInputs.find(input => input !== start);
  }

  return { start, end };
}

function finalRepairCalendarClickHandler(event) {
  const cell = event.target.closest(".calendar-cell, [data-date]");

  if (!cell) return;
  if (cell.classList.contains("bank-holiday")) return;

  const calendar =
    document.getElementById("teamCalendar") ||
    document.querySelector(".team-calendar") ||
    document.querySelector(".holiday-calendar");

  if (calendar && !calendar.contains(cell)) return;

  const dateText = cell.dataset.date || cell.getAttribute("data-date");
  if (!dateText) return;

  event.preventDefault();
  event.stopPropagation();

  const { start, end } = finalRepairFindHolidayInputs();

  if (!start || !end) {
    finalRepairShow({ error: "Could not find holiday start/end date inputs." });
    return;
  }

  if (!start.value || (start.value && end.value)) {
    start.value = dateText;
    end.value = "";
    finalRepairShow({ message: `Holiday start selected: ${finalRepairUkDate(dateText)}` });
  } else {
    end.value = dateText;
    if (end.value < start.value) {
      const tmp = start.value;
      start.value = end.value;
      end.value = tmp;
    }
    finalRepairShow({ message: `Holiday range selected: ${finalRepairUkDate(start.value)} to ${finalRepairUkDate(end.value)}` });
  }

  start.dispatchEvent(new Event("input", { bubbles: true }));
  start.dispatchEvent(new Event("change", { bubbles: true }));
  end.dispatchEvent(new Event("input", { bubbles: true }));
  end.dispatchEvent(new Event("change", { bubbles: true }));
}

document.addEventListener("click", finalRepairCalendarClickHandler, true);

function finalRepairGroupSum(reports, keyFn, filterFn = null) {
  const map = new Map();

  (reports || [])
    .filter(r => !filterFn || filterFn(r))
    .forEach(r => {
      const key = keyFn(r) || "Not specified";
      const amount = finalRepairNum(r, "amount", "Amount");
      map.set(key, (map.get(key) || 0) + amount);
    });

  return [...map.entries()]
    .map(([name, value]) => ({ name, value }))
    .filter(x => x.value !== 0)
    .sort((a, b) => b.value - a.value);
}

function finalRepairRenderBarList(target, title, rows) {
  if (!target) return;

  const max = Math.max(...rows.map(r => r.value), 1);

  target.innerHTML = `
    <div class="mini-chart-card">
      <h4>${title}</h4>
      ${rows.length === 0 ? `<div class="empty-chart-state">No data.</div>` : rows.map(r => `
        <div class="mini-chart-row">
          <div class="mini-chart-label">
            <span>${r.name}</span>
            <strong>${finalRepairMoney(r.value)}</strong>
          </div>
          <div class="mini-chart-track">
            <div class="mini-chart-fill" style="width:${Math.max((r.value / max) * 100, 3)}%"></div>
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

renderCostCharts = function(reports) {
  const data = Array.isArray(reports) ? reports : [];

  const supplierRows = finalRepairGroupSum(data, r => finalRepairPick(r, "supplierName", "SupplierName"));
  const capexRows = finalRepairGroupSum(data, r => finalRepairPick(r, "internalAccountNumber", "InternalAccountNumber"), r => String(finalRepairPick(r, "costType", "CostType")).toUpperCase() === "CAPEX");
  const capexOpexRows = finalRepairGroupSum(data, r => finalRepairPick(r, "costType", "CostType") || "Unknown");
  const account13701CostCentre = finalRepairGroupSum(data, r => finalRepairPick(r, "costCentreCode", "CostCentreCode"), r =>
    String(finalRepairPick(r, "opexAccountNumber", "OpexAccountNumber", "internalAccountNumber", "InternalAccountNumber")).includes("13701")
  );
  const account13701Supplier = finalRepairGroupSum(data, r => finalRepairPick(r, "supplierName", "SupplierName"), r =>
    String(finalRepairPick(r, "opexAccountNumber", "OpexAccountNumber", "internalAccountNumber", "InternalAccountNumber")).includes("13701")
  );
  const account14201CostCentre = finalRepairGroupSum(data, r => finalRepairPick(r, "costCentreCode", "CostCentreCode"), r =>
    String(finalRepairPick(r, "opexAccountNumber", "OpexAccountNumber", "internalAccountNumber", "InternalAccountNumber")).includes("14201")
  );

  finalRepairRenderBarList(document.getElementById("supplierSpendChart"), "Spend by Supplier", supplierRows.slice(0, 10));
  finalRepairRenderBarList(document.getElementById("capexInternalOrderChart"), "CAPEX by Internal Order", capexRows.slice(0, 10));
  finalRepairRenderBarList(document.getElementById("capexOpexChart"), "CAPEX vs OPEX", capexOpexRows);
  finalRepairRenderBarList(document.getElementById("account13701Chart"), "13701 by Cost Centre", account13701CostCentre.slice(0, 10));
  finalRepairRenderBarList(document.getElementById("account13701SupplierChart"), "13701 by Supplier", account13701Supplier.slice(0, 10));
  finalRepairRenderBarList(document.getElementById("account14201Chart"), "14201 by Cost Centre", account14201CostCentre.slice(0, 10));
};

async function finalRepairLoadCostReports() {
  try {
    const fromEl = document.getElementById("costFilterFrom");
    const toEl = document.getElementById("costFilterTo");
    const typeEl = document.getElementById("costFilterType");

    const today = new Date();
    const todayIso = finalRepairDateOnly(today.toISOString());
    const monthStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;

    const from = fromEl?.value || monthStart;
    const to = toEl?.value || todayIso;
    const type = typeEl?.value || "";

    let reports = [];

    try {
      reports = await api.getCostReports(from, to, type);
    } catch (err) {
      console.warn("Filtered cost load failed, using all-time fallback.", err);
    }

    if (!Array.isArray(reports) || reports.length === 0) {
      reports = await api.getCostReports("2000-01-01", todayIso, type);
    }

    currentCostReports = reports || [];

    const capex = currentCostReports.filter(r => String(finalRepairPick(r, "costType", "CostType")).toUpperCase() === "CAPEX").reduce((s, r) => s + finalRepairNum(r, "amount", "Amount"), 0);
    const opex = currentCostReports.filter(r => String(finalRepairPick(r, "costType", "CostType")).toUpperCase() === "OPEX").reduce((s, r) => s + finalRepairNum(r, "amount", "Amount"), 0);

    if (document.getElementById("costTotalAmount")) document.getElementById("costTotalAmount").textContent = finalRepairMoney(capex + opex);
    if (document.getElementById("costCapexAmount")) document.getElementById("costCapexAmount").textContent = finalRepairMoney(capex);
    if (document.getElementById("costOpexAmount")) document.getElementById("costOpexAmount").textContent = finalRepairMoney(opex);
    if (document.getElementById("costReportCount")) document.getElementById("costReportCount").textContent = currentCostReports.length;

    renderCostCharts(currentCostReports);
    renderCostReports(currentCostReports);

    finalRepairShow({ message: "Cost reports loaded.", rows: currentCostReports.length });
  } catch (err) {
    console.error("finalRepairLoadCostReports failed", err);
    finalRepairShow({ error: err.message });
  }
}

loadCostReports = finalRepairLoadCostReports;

function finalRepairRebindButtons() {
  const costBtn = document.getElementById("loadCostsBtn") || document.getElementById("loadCostReportsBtn");
  if (costBtn) costBtn.onclick = finalRepairLoadCostReports;

  const loadBtn = document.getElementById("loadBtn");
  if (loadBtn && typeof loadWeek === "function") loadBtn.onclick = loadWeek;

  const saveBtn = document.getElementById("saveBtn");
  if (saveBtn && typeof saveWeek === "function") saveBtn.onclick = saveWeek;
}

document.addEventListener("DOMContentLoaded", finalRepairRebindButtons);
setTimeout(finalRepairRebindButtons, 500);
setTimeout(finalRepairRebindButtons, 1500);




/* ============================================================
   HOLIDAY SELECTION SUMMARY + DUPLICATE CLICK FIX
   - Uses ONE calendar click handler only.
   - Highlights selected start/end/range.
   - Shows booking summary before booking.
   - Labels calendar entries as Annual Leave or Extra Hours Leave.
   ============================================================ */

let holidayClickLock = false;

function hsPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function hsDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function hsUkDate(value) {
  const d = hsDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function hsGetHolidayInputs() {
  const start =
    document.getElementById("holidayStart") ||
    document.getElementById("holidayStartDate") ||
    document.getElementById("holidayFrom") ||
    document.getElementById("holidayFromDate");

  const end =
    document.getElementById("holidayEnd") ||
    document.getElementById("holidayEndDate") ||
    document.getElementById("holidayTo") ||
    document.getElementById("holidayToDate");

  const usesExtra =
    document.getElementById("usesExtraHoursWorked") ||
    document.getElementById("holidayUsesExtraHours") ||
    document.getElementById("useExtraHoursWorked");

  const halfDay =
    document.getElementById("holidayHalfDay") ||
    document.getElementById("isHalfDay");

  return { start, end, usesExtra, halfDay };
}

function hsWorkingDaysBetween(startText, endText) {
  if (!startText || !endText) return [];

  const days = [];
  const start = new Date(`${startText}T12:00:00`);
  const end = new Date(`${endText}T12:00:00`);

  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = hsDateOnly(d.toISOString());
    const day = d.getDay();
    const isWeekend = day === 0 || day === 6;
    const isBankHoliday = (bankHolidays || []).some(b => hsDateOnly(hsPick(b, "holidayDate", "HolidayDate")) === iso);

    if (!isWeekend && !isBankHoliday) {
      days.push(iso);
    }
  }

  return days;
}

function hsEnsureSummaryPanel() {
  let panel = document.getElementById("holidaySelectionSummary");

  if (panel) return panel;

  const bookButton =
    document.getElementById("bookHolidayBtn") ||
    document.querySelector("button[onclick*='bookHoliday']");

  panel = document.createElement("div");
  panel.id = "holidaySelectionSummary";
  panel.className = "holiday-selection-summary";
  panel.innerHTML = `
    <strong>No holiday range selected</strong>
    <span>Click a start date and end date on the calendar.</span>
  `;

  if (bookButton && bookButton.parentElement) {
    bookButton.parentElement.insertBefore(panel, bookButton);
  } else {
    const page =
      document.getElementById("holidaysPage") ||
      document.getElementById("holidayPage") ||
      document.body;
    page.prepend(panel);
  }

  return panel;
}

function hsUpdateSelectedCalendarRange() {
  const { start, end, usesExtra, halfDay } = hsGetHolidayInputs();
  const startText = start?.value || "";
  const endText = end?.value || "";
  const finalEnd = endText || startText;

  document.querySelectorAll(".calendar-cell").forEach(cell => {
    const d = cell.dataset.date || cell.getAttribute("data-date");

    cell.classList.remove("holiday-selected-start", "holiday-selected-end", "holiday-selected-range");

    if (!d || !startText) return;

    if (d === startText) cell.classList.add("holiday-selected-start");
    if (endText && d === endText) cell.classList.add("holiday-selected-end");
    if (endText && d > startText && d < endText) cell.classList.add("holiday-selected-range");
  });

  const panel = hsEnsureSummaryPanel();

  if (!startText) {
    panel.innerHTML = `
      <strong>No holiday range selected</strong>
      <span>Click a start date and end date on the calendar.</span>
    `;
    return;
  }

  const selectedDays = hsWorkingDaysBetween(startText, finalEnd);
  const isHalfDay = Boolean(halfDay?.checked);
  const days = isHalfDay ? 0.5 : selectedDays.length;
  const hours = isHalfDay ? 3.75 : selectedDays.length * 7.5;
  const leaveType = usesExtra?.checked ? "Extra Hours Leave" : "Annual Leave";

  panel.innerHTML = `
    <div>
      <strong>${leaveType} booking summary</strong>
      <span>Start: <b>${hsUkDate(startText)}</b> | End: <b>${hsUkDate(finalEnd)}</b></span>
      <span>Deduction: <b>${days}</b> day(s) / <b>${hours.toFixed(2)}</b> hour(s) from ${leaveType}</span>
    </div>
  `;
}

function hsHandleCalendarClick(event) {
  const cell = event.target.closest(".calendar-cell");
  if (!cell) return;

  const calendar =
    document.getElementById("teamCalendar") ||
    document.querySelector(".team-calendar") ||
    document.querySelector(".holiday-calendar");

  if (calendar && !calendar.contains(cell)) return;

  const dateText = cell.dataset.date || cell.getAttribute("data-date");

  if (!dateText || cell.classList.contains("bank-holiday")) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  event.stopPropagation();

  if (holidayClickLock) return;
  holidayClickLock = true;
  setTimeout(() => { holidayClickLock = false; }, 250);

  const { start, end } = hsGetHolidayInputs();

  if (!start || !end) {
    if (typeof show === "function") {
      show({ error: "Holiday start/end fields could not be found." });
    }
    return;
  }

  if (!start.value || (start.value && end.value)) {
    start.value = dateText;
    end.value = "";
  } else {
    end.value = dateText;

    if (end.value < start.value) {
      const tmp = start.value;
      start.value = end.value;
      end.value = tmp;
    }
  }

  start.dispatchEvent(new Event("input", { bubbles: true }));
  start.dispatchEvent(new Event("change", { bubbles: true }));
  end.dispatchEvent(new Event("input", { bubbles: true }));
  end.dispatchEvent(new Event("change", { bubbles: true }));

  hsUpdateSelectedCalendarRange();
}

function hsPatchCalendarHolidayLabels() {
  document.querySelectorAll(".calendar-holiday").forEach(item => {
    if (item.dataset.leaveTypePatched === "true") return;

    const text = item.textContent || "";
    const parent = item.closest(".calendar-cell");
    const dateText = parent?.dataset.date || parent?.getAttribute("data-date") || "";

    const matching = (currentTeamHolidayData || []).find(h => {
      const start = hsDateOnly(hsPick(h, "startDate", "StartDate"));
      const end = hsDateOnly(hsPick(h, "endDate", "EndDate"));
      const fullName = hsPick(h, "fullName", "FullName");
      return dateText >= start && dateText <= end && text.includes(fullName);
    });

    const usesExtra = matching && Boolean(hsPick(matching, "usesExtraHoursWorked", "UsesExtraHoursWorked"));
    const half = matching && Boolean(hsPick(matching, "isHalfDay", "IsHalfDay"));

    const label = usesExtra ? "Extra Hours Leave" : "Annual Leave";

    item.innerHTML = `
      <span class="calendar-holiday-name">${text.replace(" (½)", "")}</span>
      <span class="calendar-holiday-type ${usesExtra ? "extra" : "annual"}">${label}${half ? " - ½ day" : ""}</span>
    `;

    item.classList.add(usesExtra ? "extra-hours-leave" : "annual-leave");
    item.dataset.leaveTypePatched = "true";
  });
}

const hsOldRenderTeamCalendar = typeof renderTeamCalendar === "function" ? renderTeamCalendar : null;

renderTeamCalendar = function(holidays = []) {
  if (hsOldRenderTeamCalendar) {
    hsOldRenderTeamCalendar(holidays);
  }

  hsPatchCalendarHolidayLabels();
  hsUpdateSelectedCalendarRange();
};

function hsInstallSingleCalendarClickHandler() {
  document.removeEventListener("click", finalRepairCalendarClickHandler, true);
  document.removeEventListener("click", hsHandleCalendarClick, true);
  document.addEventListener("click", hsHandleCalendarClick, true);

  const { start, end, usesExtra, halfDay } = hsGetHolidayInputs();

  [start, end, usesExtra, halfDay].forEach(el => {
    if (!el) return;
    el.removeEventListener("change", hsUpdateSelectedCalendarRange);
    el.addEventListener("change", hsUpdateSelectedCalendarRange);
  });

  hsEnsureSummaryPanel();
  hsUpdateSelectedCalendarRange();
}

const hsOldBookHoliday = typeof bookHoliday === "function" ? bookHoliday : null;

bookHoliday = async function() {
  const { start, end } = hsGetHolidayInputs();

  if (start?.value && !end?.value) {
    end.value = start.value;
  }

  await hsOldBookHoliday();

  // Do not clear summary immediately; user can see what was booked.
  hsUpdateSelectedCalendarRange();
};

document.addEventListener("DOMContentLoaded", hsInstallSingleCalendarClickHandler);
setTimeout(hsInstallSingleCalendarClickHandler, 500);
setTimeout(hsInstallSingleCalendarClickHandler, 1500);




/* ============================================================
   HOLIDAY EXTRA-HOURS SUMMARY + PROJECT FINANCE PAGE FIX
   - Holiday summary now detects the actual extra-hours selector/checkbox.
   - Top holiday booking section is tidied into a cleaner summary panel.
   - Project finance page is rendered directly from projects + submitted time + cost reports.
   ============================================================ */

function hxPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function hxNum(row, ...names) {
  const n = Number(hxPick(row, ...names));
  return Number.isFinite(n) ? n : 0;
}

function hxDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function hxUkDate(value) {
  const d = hxDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function hxMoney(value) {
  const n = Number(value || 0);
  if (typeof formatCurrency === "function") return formatCurrency(n);
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function hxNumber(value) {
  const n = Number(value || 0);
  if (typeof formatNumber === "function") return formatNumber(n);
  return n.toFixed(2);
}

function hxFindExtraHoursControl() {
  const byId =
    document.getElementById("usesExtraHoursWorked") ||
    document.getElementById("holidayUsesExtraHours") ||
    document.getElementById("useExtraHoursWorked") ||
    document.getElementById("usesExtraHours") ||
    document.getElementById("extraHoursHoliday") ||
    document.getElementById("holidayExtraHours");

  if (byId) return byId;

  const candidates = [...document.querySelectorAll("input, select")].filter(el => {
    const text = [
      el.id,
      el.name,
      el.value,
      el.closest("label")?.innerText,
      el.parentElement?.innerText
    ].join(" ").toLowerCase();

    return text.includes("extra") && text.includes("hour");
  });

  return candidates[0] || null;
}

function hxIsExtraHoursSelected() {
  const el = hxFindExtraHoursControl();

  if (!el) return false;

  if (el.type === "checkbox" || el.type === "radio") {
    return Boolean(el.checked);
  }

  const value = String(el.value || "").toLowerCase();
  return value.includes("extra") || value === "true" || value === "1" || value === "yes";
}

function hxFindHalfDayControl() {
  return (
    document.getElementById("holidayHalfDay") ||
    document.getElementById("isHalfDay") ||
    [...document.querySelectorAll("input, select")].find(el => {
      const text = [el.id, el.name, el.closest("label")?.innerText, el.parentElement?.innerText].join(" ").toLowerCase();
      return text.includes("half") && text.includes("day");
    })
  );
}

function hxIsHalfDaySelected() {
  const el = hxFindHalfDayControl();
  if (!el) return false;
  if (el.type === "checkbox" || el.type === "radio") return Boolean(el.checked);
  return String(el.value || "").toLowerCase().includes("half");
}

function hxHolidayInputs() {
  const start =
    document.getElementById("holidayStart") ||
    document.getElementById("holidayStartDate") ||
    document.getElementById("holidayFrom") ||
    document.getElementById("holidayFromDate");

  const end =
    document.getElementById("holidayEnd") ||
    document.getElementById("holidayEndDate") ||
    document.getElementById("holidayTo") ||
    document.getElementById("holidayToDate");

  return { start, end };
}

function hxWorkingDaysBetween(startText, endText) {
  if (!startText || !endText) return [];

  const days = [];
  const start = new Date(`${startText}T12:00:00`);
  const end = new Date(`${endText}T12:00:00`);

  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = hxDateOnly(d.toISOString());
    const day = d.getDay();
    const isWeekend = day === 0 || day === 6;
    const isBankHoliday = (bankHolidays || []).some(b => hxDateOnly(hxPick(b, "holidayDate", "HolidayDate")) === iso);

    if (!isWeekend && !isBankHoliday) days.push(iso);
  }

  return days;
}

function hxEnsureHolidayTopPanel() {
  let panel = document.getElementById("holidaySelectionSummary");

  if (!panel) {
    panel = document.createElement("div");
    panel.id = "holidaySelectionSummary";

    const page =
      document.getElementById("holidaysPage") ||
      document.getElementById("holidayPage") ||
      document.querySelector(".holiday-page") ||
      document.body;

    page.prepend(panel);
  }

  panel.className = "holiday-selection-summary polished-holiday-summary";
  return panel;
}

function hxUpdateHolidaySummary() {
  const { start, end } = hxHolidayInputs();
  const startText = start?.value || "";
  const endText = end?.value || "";
  const finalEnd = endText || startText;
  const panel = hxEnsureHolidayTopPanel();

  document.querySelectorAll(".calendar-cell").forEach(cell => {
    const d = cell.dataset.date || cell.getAttribute("data-date");
    cell.classList.remove("holiday-selected-start", "holiday-selected-end", "holiday-selected-range");

    if (!d || !startText) return;

    if (d === startText) cell.classList.add("holiday-selected-start");
    if (endText && d === endText) cell.classList.add("holiday-selected-end");
    if (endText && d > startText && d < endText) cell.classList.add("holiday-selected-range");
  });

  if (!startText) {
    panel.innerHTML = `
      <div class="holiday-summary-icon">📅</div>
      <div class="holiday-summary-main">
        <strong>Select holiday dates</strong>
        <span>Click a start date and end date on the planner calendar.</span>
      </div>
    `;
    return;
  }

  const selectedWorkingDays = hxWorkingDaysBetween(startText, finalEnd);
  const isHalfDay = hxIsHalfDaySelected();
  const usesExtra = hxIsExtraHoursSelected();
  const days = isHalfDay ? 0.5 : selectedWorkingDays.length;
  const hours = isHalfDay ? 3.75 : selectedWorkingDays.length * 7.5;
  const leaveType = usesExtra ? "Extra Hours Leave" : "Annual Leave";
  const badgeClass = usesExtra ? "extra" : "annual";

  panel.innerHTML = `
    <div class="holiday-summary-icon ${badgeClass}">${usesExtra ? "⏱" : "🌴"}</div>
    <div class="holiday-summary-main">
      <div class="holiday-summary-title-row">
        <strong>${leaveType} booking summary</strong>
        <span class="holiday-type-badge ${badgeClass}">${leaveType}</span>
      </div>
      <div class="holiday-summary-grid">
        <div><span>Start</span><b>${hxUkDate(startText)}</b></div>
        <div><span>End</span><b>${hxUkDate(finalEnd)}</b></div>
        <div><span>Deduction</span><b>${days} day(s)</b></div>
        <div><span>Hours</span><b>${hours.toFixed(2)} hrs</b></div>
      </div>
    </div>
  `;
}

function hxPatchHolidayTypeListeners() {
  const controls = [
    hxFindExtraHoursControl(),
    hxFindHalfDayControl(),
    ...document.querySelectorAll("input, select")
  ].filter(Boolean);

  controls.forEach(el => {
    if (el.dataset.hxListener === "true") return;
    el.dataset.hxListener = "true";
    el.addEventListener("change", hxUpdateHolidaySummary);
    el.addEventListener("input", hxUpdateHolidaySummary);
    el.addEventListener("click", () => setTimeout(hxUpdateHolidaySummary, 50));
  });

  hxUpdateHolidaySummary();
}

const hxOldUpdateSelectedCalendarRange = typeof hsUpdateSelectedCalendarRange === "function" ? hsUpdateSelectedCalendarRange : null;
hsUpdateSelectedCalendarRange = function() {
  if (hxOldUpdateSelectedCalendarRange) {
    try { hxOldUpdateSelectedCalendarRange(); } catch {}
  }
  hxUpdateHolidaySummary();
};

const hxOldInstallSingleCalendarClickHandler = typeof hsInstallSingleCalendarClickHandler === "function" ? hsInstallSingleCalendarClickHandler : null;
hsInstallSingleCalendarClickHandler = function() {
  if (hxOldInstallSingleCalendarClickHandler) hxOldInstallSingleCalendarClickHandler();
  hxPatchHolidayTypeListeners();
};

function hxGroupByProjectSpend(costReports) {
  const map = new Map();

  (costReports || []).forEach(c => {
    const projectId = hxPick(c, "projectId", "ProjectId");
    const amount = hxNum(c, "amount", "Amount");

    if (!projectId) return;

    map.set(Number(projectId), (map.get(Number(projectId)) || 0) + amount);
  });

  return map;
}

async function hxLoadProjectFinanceData() {
  let projectRows = [];

  try {
    if (typeof loadProjectControlData === "function") {
      projectRows = await loadProjectControlData();
    } else if (api.getProjectControlCards) {
      projectRows = await api.getProjectControlCards();
    } else if (api.getProjectAnalytics) {
      projectRows = await api.getProjectAnalytics();
    } else if (api.getProjects) {
      projectRows = await api.getProjects();
    }
  } catch (err) {
    console.warn("Project finance project data load failed:", err);
  }

  let costRows = [];

  try {
    if (api.getCostReports) {
      const today = hxDateOnly(new Date().toISOString());
      costRows = await api.getCostReports("2000-01-01", today, "");
    }
  } catch (err) {
    console.warn("Project finance cost data load failed:", err);
  }

  return {
    projects: Array.isArray(projectRows) ? projectRows : (projectRows?.projects || []),
    costs: Array.isArray(costRows) ? costRows : []
  };
}

function hxNormaliseProjectFinanceRow(project, costByProject) {
  const normal = typeof normaliseProjectRow === "function"
    ? normaliseProjectRow(project)
    : {
        projectId: hxPick(project, "projectId", "ProjectId"),
        projectCode: hxPick(project, "projectCode", "ProjectCode"),
        projectName: hxPick(project, "projectName", "ProjectName"),
        projectManagerUserId: hxPick(project, "projectManagerUserId", "ProjectManagerUserId"),
        budgetHours: hxNum(project, "budgetHours", "BudgetHours"),
        budgetCost: hxNum(project, "budgetCost", "BudgetCost"),
        actualHours: hxNum(project, "actualHours", "ActualHours", "submittedTimesheetHours", "SubmittedTimesheetHours"),
        actualCost: hxNum(project, "actualCost", "ActualCost", "projectSpend", "ProjectSpend", "totalSpend", "TotalSpend"),
        startDate: hxPick(project, "startDate", "StartDate"),
        targetEndDate: hxPick(project, "targetEndDate", "TargetEndDate"),
        status: hxPick(project, "status", "Status") || "Active"
      };

  const projectId = Number(normal.projectId || hxPick(project, "projectId", "ProjectId"));
  const linkedCost = costByProject.get(projectId) || 0;

  if (!normal.actualCost && linkedCost) normal.actualCost = linkedCost;

  normal.remainingHours = normal.budgetHours - normal.actualHours;
  normal.remainingCost = normal.budgetCost - normal.actualCost;
  normal.hoursPercent = normal.budgetHours > 0 ? (normal.actualHours / normal.budgetHours) * 100 : 0;
  normal.costPercent = normal.budgetCost > 0 ? (normal.actualCost / normal.budgetCost) * 100 : 0;

  normal.riskClass =
    normal.hoursPercent >= 100 || normal.costPercent >= 100 ? "red" :
    normal.hoursPercent >= 75 || normal.costPercent >= 75 ? "amber" :
    "green";

  return normal;
}

function hxFindProjectFinanceTarget() {
  return (
    document.getElementById("projectFinanceCards") ||
    document.getElementById("projectFinanceList") ||
    document.getElementById("projectFinancialDashboard") ||
    document.getElementById("dashboardProjectCards") ||
    document.querySelector("#projectFinancePage .project-list") ||
    document.querySelector("#projectFinancePage") ||
    document.querySelector("#projectsPage")
  );
}

function hxRenderProjectFinanceCards(projects, costs) {
  const target = hxFindProjectFinanceTarget();

  if (!target) {
    console.warn("Project finance target not found.");
    return;
  }

  const costByProject = hxGroupByProjectSpend(costs);
  const rows = (projects || []).map(p => hxNormaliseProjectFinanceRow(p, costByProject));

  if (!rows.length) {
    target.innerHTML = `<div class="empty-chart-state">No project finance data found.</div>`;
    return;
  }

  target.innerHTML = `
    <div class="project-finance-grid">
      ${rows.map(p => `
        <div class="project-finance-card ${p.riskClass}">
          <div class="project-finance-head">
            <div>
              <strong>${p.projectName || "Unnamed project"}</strong>
              <span>${p.projectCode || "No project code"}</span>
            </div>
            <em>${p.riskClass.toUpperCase()}</em>
          </div>

          <div class="project-finance-metrics">
            <div><span>Budget Hours</span><b>${hxNumber(p.budgetHours)}</b></div>
            <div><span>Actual Hours</span><b>${hxNumber(p.actualHours)}</b></div>
            <div><span>Budget Cost</span><b>${hxMoney(p.budgetCost)}</b></div>
            <div><span>Actual Spend</span><b>${hxMoney(p.actualCost)}</b></div>
          </div>

          <div class="finance-burn">
            <div><span>Time Burn</span><b>${hxNumber(p.hoursPercent)}%</b></div>
            <div class="finance-track"><div class="finance-fill ${p.riskClass}" style="width:${Math.min(p.hoursPercent, 100)}%"></div></div>
          </div>

          <div class="finance-burn">
            <div><span>Cost Burn</span><b>${hxNumber(p.costPercent)}%</b></div>
            <div class="finance-track"><div class="finance-fill ${p.riskClass}" style="width:${Math.min(p.costPercent, 100)}%"></div></div>
          </div>

          <div class="project-finance-footer">
            <span>Remaining Hours: <b>${hxNumber(p.remainingHours)}</b></span>
            <span>Remaining Cost: <b>${hxMoney(p.remainingCost)}</b></span>
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

async function hxLoadProjectFinancePage() {
  try {
    const data = await hxLoadProjectFinanceData();
    hxRenderProjectFinanceCards(data.projects, data.costs);
  } catch (err) {
    console.error("Project finance page load failed:", err);
    const target = hxFindProjectFinanceTarget();
    if (target) target.innerHTML = `<div class="empty-chart-state">Project finance failed to load: ${err.message}</div>`;
  }
}

loadProjectFinancialDashboard = async function() {
  await hxLoadProjectFinancePage();

  if (typeof renderDashboardProjectCards === "function") {
    try { await renderDashboardProjectCards(); } catch {}
  }
};

function hxBindProjectFinanceTab() {
  document.querySelectorAll(".nav-btn").forEach(btn => {
    if (btn.dataset.hxProjectListener === "true") return;
    btn.dataset.hxProjectListener = "true";

    btn.addEventListener("click", () => {
      const page = String(btn.dataset.page || "").toLowerCase();
      if (page.includes("project")) {
        setTimeout(hxLoadProjectFinancePage, 100);
      }
    });
  });

  const refreshButtons = [...document.querySelectorAll("button")].filter(btn =>
    String(btn.innerText || "").toLowerCase().includes("project finance") ||
    String(btn.innerText || "").toLowerCase().includes("financial")
  );

  refreshButtons.forEach(btn => {
    btn.onclick = hxLoadProjectFinancePage;
  });
}

document.addEventListener("DOMContentLoaded", () => {
  hxPatchHolidayTypeListeners();
  hxBindProjectFinanceTab();
});

setTimeout(() => {
  hxPatchHolidayTypeListeners();
  hxBindProjectFinanceTab();
  hxLoadProjectFinancePage();
}, 1000);

setTimeout(() => {
  hxPatchHolidayTypeListeners();
  hxBindProjectFinanceTab();
}, 2500);




/* ============================================================
   FULL STABILISATION FRONTEND FIX
   Integrated at bottom of full app.js.
   ============================================================ */

let hardHolidaySubmitLock = false;
let hardHolidaySubmitKey = "";
let hardHolidaySubmitTime = 0;

function hardDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function hardGetHolidayInputs() {
  const start =
    document.getElementById("holidayStart") ||
    document.getElementById("holidayStartDate") ||
    document.getElementById("holidayFrom") ||
    document.getElementById("holidayFromDate");

  const end =
    document.getElementById("holidayEnd") ||
    document.getElementById("holidayEndDate") ||
    document.getElementById("holidayTo") ||
    document.getElementById("holidayToDate");

  const notes =
    document.getElementById("holidayNotes") ||
    document.getElementById("holidayNote");

  const usesExtra =
    document.getElementById("usesExtraHoursWorked") ||
    document.getElementById("holidayUsesExtraHours") ||
    document.getElementById("useExtraHoursWorked") ||
    document.querySelector("input[name='usesExtraHoursWorked']") ||
    document.querySelector("input[name='holidayLeaveType'][value='extra']");

  const halfDay =
    document.getElementById("holidayHalfDay") ||
    document.getElementById("isHalfDay");

  return { start, end, notes, usesExtra, halfDay };
}

function hardUsesExtraHours() {
  const { usesExtra } = hardGetHolidayInputs();
  if (!usesExtra) return false;
  if (usesExtra.type === "checkbox" || usesExtra.type === "radio") return Boolean(usesExtra.checked);
  const v = String(usesExtra.value || "").toLowerCase();
  return v.includes("extra") || v === "true" || v === "1" || v === "yes";
}

function hardShow(payload) {
  if (typeof show === "function") show(payload);
  else if (payload?.error) alert(payload.error);
  else if (payload?.message) alert(payload.message);
}

async function hardBookHolidayOnce(event) {
  const btn = event.target.closest("button");
  if (!btn) return;

  const text = String(btn.innerText || btn.textContent || "").toLowerCase();
  const id = String(btn.id || "").toLowerCase();

  if (!(text.includes("book") && text.includes("holiday")) && !id.includes("bookholiday")) {
    return;
  }

  event.preventDefault();
  event.stopImmediatePropagation();
  event.stopPropagation();

  const { start, end, notes, halfDay } = hardGetHolidayInputs();
  const startDate = hardDateOnly(start?.value);
  const endDate = hardDateOnly(end?.value || startDate);

  if (!startDate) {
    hardShow({ error: "Select a holiday start date first." });
    return;
  }

  const storedUser = JSON.parse(localStorage.getItem("currentUser") || "{}");
  const fallbackUser = JSON.parse(localStorage.getItem("user") || "{}");
  const userId = Number(
    window.currentUserId ||
    (typeof currentUserId !== "undefined" ? currentUserId : 0) ||
    storedUser.userId ||
    fallbackUser.userId
  );

  if (!userId) {
    hardShow({ error: "Could not identify logged-in user for holiday booking." });
    return;
  }

  const body = {
    userId,
    startDate,
    endDate,
    hoursPerDay: 7.5,
    isHalfDay: Boolean(halfDay?.checked),
    usesExtraHoursWorked: hardUsesExtraHours(),
    notes: notes?.value || ""
  };

  const key = JSON.stringify(body);
  const now = Date.now();

  if (hardHolidaySubmitLock) {
    hardShow({ error: "Holiday booking is already processing. Please wait." });
    return;
  }

  if (key === hardHolidaySubmitKey && now - hardHolidaySubmitTime < 10000) {
    hardShow({ error: "Duplicate holiday booking blocked." });
    return;
  }

  hardHolidaySubmitLock = true;
  hardHolidaySubmitKey = key;
  hardHolidaySubmitTime = now;
  btn.disabled = true;

  try {
    const result = await api.bookHoliday(body);
    hardShow(result);

    if (typeof loadHolidays === "function") {
      await loadHolidays();
    }

    if (start) start.value = "";
    if (end) end.value = "";

    const summary = document.getElementById("holidaySelectionSummary");
    if (summary) {
      summary.innerHTML = "<strong>Select holiday dates</strong><span>No selection</span>";
    }
  } catch (err) {
    hardShow({ error: err.message || String(err) });
  } finally {
    setTimeout(() => {
      hardHolidaySubmitLock = false;
      btn.disabled = false;
    }, 1500);
  }
}

/* Capture phase blocks older duplicated handlers before they can run. */
document.removeEventListener("click", hardBookHolidayOnce, true);
document.addEventListener("click", hardBookHolidayOnce, true);

function restoreDashboardOriginalBlocks() {
  const dashboard =
    document.getElementById("dashboardPage") ||
    document.getElementById("dashboard");

  if (!dashboard) return;

  dashboard.querySelectorAll("[data-hidden-by-insights], .monthly-util-hidden").forEach(el => {
    el.style.display = "";
    el.classList.remove("monthly-util-hidden");
  });
}

document.addEventListener("DOMContentLoaded", restoreDashboardOriginalBlocks);
setTimeout(restoreDashboardOriginalBlocks, 500);
setTimeout(restoreDashboardOriginalBlocks, 1500);



/* ============================================================
   DASHBOARD PROJECT/COST INSIGHTS + SEARCHABLE LEDGERS
   Full replacement pack addition.
   - Does not remove the original dashboard data.
   - Replaces/hides monthly utilisation card with project/cost insights.
   - Forces time, extra-hours and cost ledgers to display and be searchable.
   ============================================================ */

let dplLastReport = null;
let dplLastCosts = [];
let dplLastProjects = [];

function dplPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function dplNum(row, ...names) {
  const n = Number(dplPick(row, ...names));
  return Number.isFinite(n) ? n : 0;
}

function dplDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function dplUkDate(value) {
  const d = dplDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function dplMoney(value) {
  const n = Number(value || 0);
  if (typeof formatCurrency === "function") return formatCurrency(n);
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dplNumber(value) {
  const n = Number(value || 0);
  if (typeof formatNumber === "function") return formatNumber(n);
  return n.toFixed(2);
}

function dplFindDashboardRoot() {
  return (
    document.getElementById("dashboardPage") ||
    document.getElementById("dashboard") ||
    document.querySelector("[data-page='dashboard']") ||
    document.querySelector("main") ||
    document.body
  );
}

function dplFindMonthlyUtilisationCard() {
  const candidates = [...document.querySelectorAll(".card, .summary-card, .metric-card, .dashboard-card, .kpi-card, section, article, div")]
    .filter(el => {
      const text = String(el.innerText || "").toLowerCase();
      return text.includes("monthly utilisation") || text.includes("monthly utilization");
    });

  // Prefer the smallest matching card, not the whole dashboard.
  return candidates.sort((a, b) => (a.innerText || "").length - (b.innerText || "").length)[0] || null;
}

function dplEnsureInsightsContainer() {
  let target = document.getElementById("projectCostInsightsCard");
  if (target) return target;

  const monthlyCard = dplFindMonthlyUtilisationCard();

  target = document.createElement("section");
  target.id = "projectCostInsightsCard";
  target.className = "project-cost-insights-card";

  if (monthlyCard && monthlyCard.parentElement) {
    monthlyCard.replaceWith(target);
  } else {
    const dashboard = dplFindDashboardRoot();
    dashboard.prepend(target);
  }

  return target;
}

function dplBuildProjectCostInsights(projects, costs) {
  const rows = Array.isArray(projects) ? projects : [];
  const costRows = Array.isArray(costs) ? costs : [];

  const capex = costRows
    .filter(c => String(dplPick(c, "costType", "CostType")).toUpperCase() === "CAPEX")
    .reduce((sum, c) => sum + dplNum(c, "amount", "Amount"), 0);

  const opex = costRows
    .filter(c => String(dplPick(c, "costType", "CostType")).toUpperCase() === "OPEX")
    .reduce((sum, c) => sum + dplNum(c, "amount", "Amount"), 0);

  const capexByOrder = new Map();
  costRows
    .filter(c => String(dplPick(c, "costType", "CostType")).toUpperCase() === "CAPEX")
    .forEach(c => {
      const order = dplPick(c, "internalAccountNumber", "InternalAccountNumber") || "No internal order";
      capexByOrder.set(order, (capexByOrder.get(order) || 0) + dplNum(c, "amount", "Amount"));
    });

  const topOrder = [...capexByOrder.entries()].sort((a, b) => b[1] - a[1])[0];

  const riskRows = rows.filter(p => {
    const risk = String(dplPick(p, "riskLevel", "RiskLevel", "riskClass")).toLowerCase();
    const time = dplNum(p, "hoursPercentUsed", "HoursPercentUsed", "hoursPercent", "PercentUsed", "percentUsed");
    const cost = dplNum(p, "costPercentUsed", "CostPercentUsed", "costPercent");
    return risk.includes("red") || risk.includes("amber") || time >= 75 || cost >= 75;
  });

  const highestRisk = riskRows[0];

  const totalProjectBudget = rows.reduce((s, p) => s + dplNum(p, "budgetCost", "BudgetCost"), 0);
  const totalProjectSpend = rows.reduce((s, p) => s + dplNum(p, "actualCost", "ActualCost", "projectSpend", "ProjectSpend", "totalSpend", "TotalSpend"), 0);

  return [
    {
      label: "CAPEX spend",
      value: dplMoney(capex),
      text: topOrder ? `Highest order: ${topOrder[0]} at ${dplMoney(topOrder[1])}` : "No CAPEX internal order spend in this range.",
      type: "capex"
    },
    {
      label: "OPEX spend",
      value: dplMoney(opex),
      text: opex > 0 ? "OPEX spend recorded in the selected range." : "No OPEX spend recorded in this range.",
      type: "opex"
    },
    {
      label: "Project cost risk",
      value: highestRisk ? "Review" : "OK",
      text: highestRisk ? `${dplPick(highestRisk, "projectName", "ProjectName")} is showing a budget/time risk.` : "No project cost risks above threshold.",
      type: highestRisk ? "risk" : "good"
    },
    {
      label: "Project spend vs budget",
      value: dplMoney(totalProjectSpend),
      text: `Total project budget shown: ${dplMoney(totalProjectBudget)}.`,
      type: "budget"
    }
  ];
}

function dplRenderProjectCostInsights(projects = [], costs = []) {
  const target = dplEnsureInsightsContainer();
  const insights = dplBuildProjectCostInsights(projects, costs);

  target.innerHTML = `
    <div class="project-cost-insights-head">
      <div>
        <h3>Project & Cost Insights</h3>
        <p>Spend, internal orders and project budget risk.</p>
      </div>
    </div>
    <div class="project-cost-insights-grid">
      ${insights.map(item => `
        <article class="project-cost-insight ${item.type}">
          <span>${item.label}</span>
          <strong>${item.value}</strong>
          <small>${item.text}</small>
        </article>
      `).join("")}
    </div>
  `;
}

/* ---------------- LEDGER RENDERING + SEARCH ---------------- */

function dplEnsureLedgerPanel() {
  let panel = document.getElementById("dashboardLedgerSearchPanel");
  if (panel) return panel;

  panel = document.createElement("section");
  panel.id = "dashboardLedgerSearchPanel";
  panel.className = "dashboard-ledger-search-panel";
  panel.innerHTML = `
    <div class="ledger-panel-head">
      <div>
        <h3>Dashboard Ledgers</h3>
        <p>Search timesheet entries, extra hours and cost report rows.</p>
      </div>
    </div>

    <details open class="ledger-search-section">
      <summary>Timesheet Entry Ledger</summary>
      <input id="timesheetLedgerSearch" class="ledger-search-input" type="search" placeholder="Search timesheet entries...">
      <div id="dashboardTimesheetLedgerFixed"></div>
    </details>

    <details class="ledger-search-section">
      <summary>Extra Hours Ledger</summary>
      <input id="extraHoursLedgerSearch" class="ledger-search-input" type="search" placeholder="Search extra hours...">
      <div id="dashboardExtraHoursLedgerFixed"></div>
    </details>

    <details class="ledger-search-section">
      <summary>Cost Report Ledger</summary>
      <input id="costReportLedgerSearch" class="ledger-search-input" type="search" placeholder="Search cost reports...">
      <div id="dashboardCostReportLedgerFixed"></div>
    </details>
  `;

  const dashboard = dplFindDashboardRoot();
  dashboard.appendChild(panel);
  return panel;
}

function dplMatch(row, query) {
  if (!query) return true;
  return JSON.stringify(row ?? {}).toLowerCase().includes(String(query).toLowerCase());
}

function dplTable(rows, columns, emptyText) {
  if (!rows || rows.length === 0) {
    return `<div class="empty-chart-state">${emptyText}</div>`;
  }

  return `
    <div class="condensed-table-scroll">
      <table class="ledger-table compact-ledger-table searchable-ledger-table">
        <thead>
          <tr>${columns.map(c => `<th>${c.label}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${rows.map(row => `
            <tr>
              ${columns.map(c => `<td>${c.format ? c.format(row) : dplPick(row, c.key, c.pascal || c.key)}</td>`).join("")}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function dplNormaliseTimesheetRows(report) {
  return (
    dplPick(report, "timesheetEntryLedger", "TimesheetEntryLedger") ||
    dplPick(report, "entryLedger", "EntryLedger") ||
    []
  );
}

function dplNormaliseExtraRows(report) {
  return dplPick(report, "extraHoursLedger", "ExtraHoursLedger") || [];
}

function dplRenderTimesheetLedger(rows, query = "") {
  const target = document.getElementById("dashboardTimesheetLedgerFixed");
  if (!target) return;

  const filtered = rows.filter(r => dplMatch(r, query));

  target.innerHTML = dplTable(filtered, [
    { label: "Date", format: r => dplUkDate(dplPick(r, "entryDate", "EntryDate")) },
    { label: "Person", format: r => dplPick(r, "fullName", "FullName", "userName", "UserName") },
    { label: "Work Type", key: "workType", pascal: "WorkType" },
    { label: "Project", key: "projectName", pascal: "ProjectName" },
    { label: "Department", key: "departmentName", pascal: "DepartmentName" },
    { label: "Hours", format: r => dplNumber(dplNum(r, "hours", "Hours")) },
    { label: "Notes", key: "notes", pascal: "Notes" }
  ], "No timesheet entries found for the selected range.");
}

function dplRenderExtraHoursLedger(rows, query = "") {
  const target = document.getElementById("dashboardExtraHoursLedgerFixed");
  if (!target) return;

  const filtered = rows.filter(r => dplMatch(r, query));

  target.innerHTML = dplTable(filtered, [
    { label: "Date", format: r => dplUkDate(dplPick(r, "entryDate", "EntryDate")) },
    { label: "Person", key: "fullName", pascal: "FullName" },
    { label: "Type", key: "entryType", pascal: "EntryType" },
    { label: "Hours", format: r => dplNumber(dplNum(r, "hours", "Hours")) },
    { label: "Reason", key: "reason", pascal: "Reason" }
  ], "No extra-hours ledger entries found for the selected range.");
}

function dplRenderCostLedger(rows, query = "") {
  const target = document.getElementById("dashboardCostReportLedgerFixed");
  if (!target) return;

  const filtered = rows.filter(r => dplMatch(r, query));

  target.innerHTML = dplTable(filtered, [
    { label: "Type", key: "costType", pascal: "CostType" },
    { label: "Req No.", key: "requisitionNumber", pascal: "RequisitionNumber" },
    { label: "Date", format: r => dplUkDate(dplPick(r, "requisitionDate", "RequisitionDate")) },
    { label: "Supplier", key: "supplierName", pascal: "SupplierName" },
    { label: "Amount", format: r => dplMoney(dplNum(r, "amount", "Amount")) },
    { label: "Project", key: "projectName", pascal: "ProjectName" },
    { label: "Internal Order", key: "internalAccountNumber", pascal: "InternalAccountNumber" },
    { label: "OPEX Account", key: "opexAccountNumber", pascal: "OpexAccountNumber" },
    { label: "Cost Centre", key: "costCentreCode", pascal: "CostCentreCode" },
    { label: "Notes", key: "notes", pascal: "Notes" }
  ], "No cost report rows found for the selected range.");
}

function dplBindLedgerSearches() {
  const timeSearch = document.getElementById("timesheetLedgerSearch");
  const extraSearch = document.getElementById("extraHoursLedgerSearch");
  const costSearch = document.getElementById("costReportLedgerSearch");

  if (timeSearch && timeSearch.dataset.bound !== "true") {
    timeSearch.dataset.bound = "true";
    timeSearch.addEventListener("input", () => dplRenderTimesheetLedger(dplNormaliseTimesheetRows(dplLastReport || {}), timeSearch.value));
  }

  if (extraSearch && extraSearch.dataset.bound !== "true") {
    extraSearch.dataset.bound = "true";
    extraSearch.addEventListener("input", () => dplRenderExtraHoursLedger(dplNormaliseExtraRows(dplLastReport || {}), extraSearch.value));
  }

  if (costSearch && costSearch.dataset.bound !== "true") {
    costSearch.dataset.bound = "true";
    costSearch.addEventListener("input", () => dplRenderCostLedger(dplLastCosts, costSearch.value));
  }
}

async function dplLoadDashboardEnhancements() {
  try {
    const from =
      (typeof reportFromDate !== "undefined" && reportFromDate?.value) ||
      document.getElementById("reportFrom")?.value ||
      document.getElementById("dashboardFrom")?.value ||
      `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-01`;

    const to =
      (typeof reportToDate !== "undefined" && reportToDate?.value) ||
      document.getElementById("reportTo")?.value ||
      document.getElementById("dashboardTo")?.value ||
      dplDateOnly(new Date().toISOString());

    const selectedIds = typeof getSelectedReportUserIds === "function" ? getSelectedReportUserIds() : "";

    const report = api.getTeamDashboardReport
      ? await api.getTeamDashboardReport(from, to, selectedIds)
      : (typeof currentReportData !== "undefined" ? currentReportData : {});

    const costs = api.getCostReports ? await api.getCostReports(from, to, "") : [];
    const projects = api.getProjectControlCards
      ? await api.getProjectControlCards()
      : (api.getProjectAnalytics ? await api.getProjectAnalytics() : []);

    dplLastReport = report || {};
    dplLastCosts = Array.isArray(costs) ? costs : [];
    dplLastProjects = Array.isArray(projects) ? projects : (projects?.projects || []);

    dplRenderProjectCostInsights(dplLastProjects, dplLastCosts);
    dplEnsureLedgerPanel();

    dplRenderTimesheetLedger(dplNormaliseTimesheetRows(dplLastReport));
    dplRenderExtraHoursLedger(dplNormaliseExtraRows(dplLastReport));
    dplRenderCostLedger(dplLastCosts);
    dplBindLedgerSearches();

    // Also populate the older containers if they exist.
    if (typeof renderExtraHoursLedger === "function") {
      try { renderExtraHoursLedger(dplNormaliseExtraRows(dplLastReport)); } catch {}
    }
    if (typeof renderTimesheetEntryLedger === "function") {
      try { renderTimesheetEntryLedger(dplNormaliseTimesheetRows(dplLastReport)); } catch {}
    }
  } catch (err) {
    console.error("Dashboard project/cost insights and ledgers failed:", err);
  }
}

const dplPreviousLoadReport = typeof loadReport === "function" ? loadReport : null;

loadReport = async function() {
  let result;
  if (dplPreviousLoadReport) {
    result = await dplPreviousLoadReport();
  }
  await dplLoadDashboardEnhancements();
  return result;
};

function dplBindDashboardEnhancementButtons() {
  const buttons = [
    document.getElementById("loadReportBtn"),
    document.getElementById("refreshDashboardBtn")
  ].filter(Boolean);

  buttons.forEach(btn => {
    if (btn.dataset.dplBound === "true") return;
    btn.dataset.dplBound = "true";
    btn.addEventListener("click", () => setTimeout(dplLoadDashboardEnhancements, 150));
  });
}

document.addEventListener("DOMContentLoaded", () => {
  dplBindDashboardEnhancementButtons();
  setTimeout(dplLoadDashboardEnhancements, 800);
});

setTimeout(() => {
  dplBindDashboardEnhancementButtons();
  dplLoadDashboardEnhancements();
}, 1800);



/* ============================================================
   HOLIDAY / TIMESHEET / COST FORM REPAIR
   Full replacement addition.
   Fixes:
   - Holiday planner vertical scaling.
   - Holiday buttons staying normal size.
   - My holidays ledger condensed to single-row cards, booked first.
   - Timesheet reopened rows can be deleted and saved.
   - Required cost fields are highlighted before API call.
   ============================================================ */

function htPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function htDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function htUkDate(value) {
  const d = htDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function htNumber(value) {
  const n = Number(value || 0);
  if (typeof formatNumber === "function") return formatNumber(n);
  return n.toFixed(2);
}

function htMoney(value) {
  const n = Number(value || 0);
  if (typeof formatCurrency === "function") return formatCurrency(n);
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function htShow(payload) {
  if (typeof show === "function") show(payload);
  else if (payload?.error) alert(payload.error);
  else if (payload?.message) alert(payload.message);
}

/* ---------------- HOLIDAY PLANNER SCALING ---------------- */

function htGetHolidaySelectionElements() {
  return {
    start: document.getElementById("holidayStart") ||
      document.getElementById("holidayStartDate") ||
      document.getElementById("holidayFrom") ||
      document.getElementById("holidayFromDate"),

    end: document.getElementById("holidayEnd") ||
      document.getElementById("holidayEndDate") ||
      document.getElementById("holidayTo") ||
      document.getElementById("holidayToDate"),

    hours: document.getElementById("holidayHours") ||
      document.getElementById("holidayHoursPerDay"),

    halfDay: document.getElementById("holidayHalfDay") ||
      document.getElementById("isHalfDay"),

    useExtra: document.getElementById("holidayUseExtraHours") ||
      document.getElementById("usesExtraHoursWorked") ||
      document.getElementById("holidayUsesExtraHours") ||
      document.getElementById("useExtraHoursWorked")
  };
}

function htWorkingDaysBetween(startText, endText) {
  if (!startText || !endText) return [];

  const dates = [];
  const start = new Date(`${startText}T12:00:00`);
  const end = new Date(`${endText}T12:00:00`);

  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const iso = htDateOnly(d.toISOString());
    const day = d.getDay();
    const weekend = day === 0 || day === 6;
    const bankHoliday = (window.bankHolidays || bankHolidays || []).some(b =>
      htDateOnly(htPick(b, "holidayDate", "HolidayDate")) === iso
    );

    if (!weekend && !bankHoliday) {
      dates.push(iso);
    }
  }

  return dates;
}

function htUsesExtraHours() {
  const { useExtra } = htGetHolidaySelectionElements();
  if (!useExtra) return false;

  if (useExtra.type === "checkbox" || useExtra.type === "radio") {
    return Boolean(useExtra.checked);
  }

  const v = String(useExtra.value || "").toLowerCase();
  return v.includes("extra") || v === "true" || v === "1" || v === "yes";
}

function htEnsureHolidaySummaryBar() {
  let bar = document.getElementById("holidaySelectionSummary");

  if (!bar) {
    bar = document.createElement("div");
    bar.id = "holidaySelectionSummary";

    const target =
      document.getElementById("holidayPlanner") ||
      document.getElementById("holidaysPage") ||
      document.querySelector(".holiday-planner") ||
      document.querySelector("main") ||
      document.body;

    target.prepend(bar);
  }

  bar.classList.add("holiday-selection-summary-horizontal-fixed");
  return bar;
}

function htUpdateHolidaySummaryBar() {
  const { start, end, hours, halfDay } = htGetHolidaySelectionElements();
  const startText = htDateOnly(start?.value);
  const endText = htDateOnly(end?.value || startText);
  const bar = htEnsureHolidaySummaryBar();

  if (!startText) {
    bar.innerHTML = `
      <strong>Holiday selection</strong>
      <span>No dates selected</span>
      <span>Click the calendar to choose a start and end date.</span>
    `;
    return;
  }

  const days = htWorkingDaysBetween(startText, endText).length;
  const hoursPerDay = Number(hours?.value || 7.5);
  const isHalfDay = Boolean(halfDay?.checked);
  const totalHours = isHalfDay ? hoursPerDay / 2 : days * hoursPerDay;
  const leaveType = htUsesExtraHours() ? "Extra Hours Leave" : "Annual Leave";

  bar.innerHTML = `
    <strong>${leaveType}</strong>
    <span>Start: <b>${htUkDate(startText)}</b></span>
    <span>End: <b>${htUkDate(endText)}</b></span>
    <span>Duration: <b>${days}</b> working day(s)</span>
    <span>Hours: <b>${htNumber(totalHours)}</b></span>
  `;
}

function htClearHolidaySelectionUi() {
  const { start, end } = htGetHolidaySelectionElements();

  if (start) start.value = "";
  if (end) end.value = "";

  document.querySelectorAll(".calendar-cell, [data-date]").forEach(cell => {
    cell.classList.remove("holiday-selected-start", "holiday-selected-end", "holiday-selected-range", "selected");
  });

  htUpdateHolidaySummaryBar();
}

function htBindHolidayLayoutEvents() {
  const { start, end, hours, halfDay, useExtra } = htGetHolidaySelectionElements();

  [start, end, hours, halfDay, useExtra].filter(Boolean).forEach(el => {
    if (el.dataset.htHolidayBound === "true") return;
    el.dataset.htHolidayBound = "true";
    el.addEventListener("change", htUpdateHolidaySummaryBar);
    el.addEventListener("input", htUpdateHolidaySummaryBar);
    el.addEventListener("click", () => setTimeout(htUpdateHolidaySummaryBar, 50));
  });

  [...document.querySelectorAll("button")].forEach(btn => {
    const txt = String(btn.innerText || btn.textContent || "").toLowerCase();

    if (txt.includes("clear") && txt.includes("selection")) {
      btn.onclick = (e) => {
        e.preventDefault();
        htClearHolidaySelectionUi();
      };
    }
  });

  htUpdateHolidaySummaryBar();
}

/* ---------------- MY HOLIDAYS LEDGER COMPACT, BOOKED FIRST ---------------- */

function htHolidaySortValue(h) {
  const status = String(htPick(h, "status", "Status")).toLowerCase();
  const start = htDateOnly(htPick(h, "startDate", "StartDate"));

  if (status === "booked") return `0-${start}`;
  return `1-${start}`;
}

function htHolidayTypeText(h) {
  return htPick(h, "usesExtraHoursWorked", "UsesExtraHoursWorked") ? "Extra Hours Leave" : "Annual Leave";
}

function htHolidayRowClass(h) {
  const status = String(htPick(h, "status", "Status")).toLowerCase();
  const extra = htPick(h, "usesExtraHoursWorked", "UsesExtraHoursWorked") ? "extra" : "annual";
  return `holiday-ledger-row ${status} ${extra}`;
}

renderMyHolidays = function(holidays) {
  if (!myHolidays) return;

  const rows = [...(holidays || [])].sort((a, b) => htHolidaySortValue(a).localeCompare(htHolidaySortValue(b)));

  if (!rows.length) {
    myHolidays.innerHTML = `<div class="empty-chart-state">No holidays booked.</div>`;
    return;
  }

  myHolidays.innerHTML = `
    <div class="holiday-ledger-compact">
      ${rows.map(h => {
        const id = htPick(h, "holidayRequestId", "HolidayRequestId");
        const status = htPick(h, "status", "Status") || "";
        const notes = htPick(h, "notes", "Notes") || "";
        return `
          <div class="${htHolidayRowClass(h)}">
            <div class="holiday-ledger-main">
              <strong>${htUkDate(htPick(h, "startDate", "StartDate"))} → ${htUkDate(htPick(h, "endDate", "EndDate"))}</strong>
              <span>${htHolidayTypeText(h)}</span>
              <span>Hours/day: ${htNumber(htPick(h, "hoursPerDay", "HoursPerDay"))}</span>
              <span>Half day: ${htPick(h, "isHalfDay", "IsHalfDay") ? "Yes" : "No"}</span>
              <span class="holiday-status-pill">${status}</span>
              ${notes ? `<span class="holiday-notes-inline">Notes: ${notes}</span>` : ""}
            </div>
            <div class="holiday-ledger-actions">
              ${String(status).toLowerCase() === "booked"
                ? `<button type="button" class="secondary compact-cancel-btn" onclick="cancelHoliday(${id})">Cancel</button>`
                : ""}
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
};

/* ---------------- TIMESHEET DELETE + SAVE REPAIR ---------------- */

function htAddTimesheetDeleteButtons() {
  if (!rowsBody) return;

  const rows = [...rowsBody.querySelectorAll("tr[data-date]")];

  rows.forEach(row => {
    if (row.querySelector(".timesheet-delete-entry")) return;

    const td = document.createElement("td");
    td.className = "timesheet-delete-cell";
    td.innerHTML = `<button type="button" class="secondary timesheet-delete-entry" title="Delete this entry">Delete</button>`;

    row.appendChild(td);

    td.querySelector("button").addEventListener("click", () => {
      row.dataset.deleted = "true";
      row.remove();
      htUpdateTimesheetTotalsAfterEdit();
    });
  });

  const table = rowsBody.closest("table");
  const header = table?.querySelector("thead tr");

  if (header && !header.querySelector(".timesheet-delete-header")) {
    const th = document.createElement("th");
    th.className = "timesheet-delete-header";
    th.textContent = "Action";
    header.appendChild(th);
  }
}

function htUpdateTimesheetTotalsAfterEdit() {
  if (typeof updateAllocationDisplay === "function") {
    updateAllocationDisplay();
  }

  if (typeof calculateWeekTotals === "function") {
    try { calculateWeekTotals(); } catch {}
  }
}

const htOldRenderWeek = typeof renderWeek === "function" ? renderWeek : null;
if (htOldRenderWeek) {
  renderWeek = function(timesheet) {
    htOldRenderWeek(timesheet);
    setTimeout(htAddTimesheetDeleteButtons, 50);
  };
}

const htOldAddEntry = typeof addEntry === "function" ? addEntry : null;
if (htOldAddEntry) {
  addEntry = function(date) {
    const result = htOldAddEntry(date);
    setTimeout(htAddTimesheetDeleteButtons, 50);
    return result;
  };
}

function htCollectEntriesForSave() {
  if (!rowsBody) return [];

  return [...rowsBody.querySelectorAll("tr[data-date]")]
    .filter(row => row.dataset.deleted !== "true")
    .map(row => {
      const workType = row.querySelector(".workType")?.value || "";
      const projectValue = row.querySelector(".projectId")?.value || "";
      const departmentValue = row.querySelector(".departmentId")?.value || "";
      const hours = Number(row.querySelector(".hours")?.value || 0);
      const notes = row.querySelector(".notes")?.value || "";

      return {
        entryDate: row.dataset.date,
        workType,
        projectId: projectValue ? Number(projectValue) : null,
        departmentId: departmentValue ? Number(departmentValue) : null,
        hours,
        notes
      };
    })
    .filter(entry => entry.hours > 0);
}

collectEntries = htCollectEntriesForSave;

saveWeek = async function() {
  try {
    const entries = htCollectEntriesForSave();

    const body = {
      userId: currentUserId,
      weekStartDate: weekStartInput.value,
      allocatedHours: Number(currentAllocation?.allocatedHours || currentAllocation?.AllocatedHours || 37.5),
      entries
    };

    const result = await api.saveTimesheet(body);
    htShow(result);

    // Reload from SQL after save so deleted rows stay deleted.
    await loadWeek();

    if (typeof loadDashboard === "function") await loadDashboard();
    if (typeof loadReport === "function") await loadReport();
  } catch (err) {
    htShow({ error: err.message });
  }
};

/* Add an easy this-week/last-week toggle beside Load Week */
function htMondayOfDate(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = (day + 6) % 7;
  d.setDate(d.getDate() - diff);
  return d;
}

function htFormatLocalDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function htAddWeekToggles() {
  if (!weekStartInput || document.getElementById("timesheetWeekQuickToggles")) return;

  const wrap = document.createElement("div");
  wrap.id = "timesheetWeekQuickToggles";
  wrap.className = "timesheet-week-quick-toggles";
  wrap.innerHTML = `
    <button type="button" class="secondary" data-week-toggle="this">This week</button>
    <button type="button" class="secondary" data-week-toggle="last">Last week</button>
  `;

  weekStartInput.insertAdjacentElement("afterend", wrap);

  wrap.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-week-toggle]");
    if (!btn) return;

    const today = new Date();
    const monday = htMondayOfDate(today);

    if (btn.dataset.weekToggle === "last") {
      monday.setDate(monday.getDate() - 7);
    }

    weekStartInput.value = htFormatLocalDate(monday);
    await loadWeek();
  });
}

/* ---------------- COST REQUIRED FIELD VALIDATION ---------------- */

function htClearCostValidation() {
  document.querySelectorAll(".field-error").forEach(el => el.remove());
  document.querySelectorAll(".input-error").forEach(el => el.classList.remove("input-error"));
}

function htSetCostError(el, message) {
  if (!el) return;
  el.classList.add("input-error");

  const existing = el.parentElement?.querySelector(".field-error");
  if (existing) {
    existing.textContent = message;
    return;
  }

  const msg = document.createElement("div");
  msg.className = "field-error";
  msg.textContent = message;
  el.insertAdjacentElement("afterend", msg);
}

function htValidateCostForm() {
  htClearCostValidation();

  const errors = [];
  const selectedType = costType?.value || "";

  function requireField(el, message) {
    const value = String(el?.value || "").trim();
    if (!value) {
      htSetCostError(el, message);
      errors.push(message);
    }
  }

  requireField(costType, "Cost type is required.");
  requireField(costReqNumber, "Requisition number is required.");
  requireField(costReqDate, "Requisition date is required.");
  requireField(costSupplier, "Supplier is required.");
  requireField(costAmount, "Amount is required.");

  if (selectedType === "CAPEX") {
    requireField(costInternalAccount, "Internal order / account number is required for CAPEX.");
  }

  if (selectedType === "OPEX") {
    requireField(costOpexAccount, "OPEX account number is required.");
    requireField(costCentre, "Cost centre is required.");
    requireField(costDepartment, "Department is required.");
  }

  const amountValue = Number(costAmount?.value || 0);
  if (costAmount && costAmount.value && (!Number.isFinite(amountValue) || amountValue <= 0)) {
    htSetCostError(costAmount, "Amount must be greater than zero.");
    errors.push("Amount must be greater than zero.");
  }

  return errors;
}

const htOldSaveCostReport = typeof saveCostReport === "function" ? saveCostReport : null;

saveCostReport = async function() {
  try {
    const errors = htValidateCostForm();

    if (errors.length) {
      htShow({ error: `Please complete the required fields: ${errors.join(" ")}` });
      return;
    }

    const body = collectCostReportForm();
    const result = await api.createCostReport(body);

    htShow(result);

    if (typeof clearCostForm === "function") {
      clearCostForm();
    }

    if (typeof loadCostReports === "function") {
      await loadCostReports();
    }

    if (typeof loadReport === "function") {
      await loadReport();
    }
  } catch (err) {
    htShow({ error: err.message });
  }
};

/* ---------------- INIT ---------------- */

function htRepairInit() {
  htBindHolidayLayoutEvents();
  htAddTimesheetDeleteButtons();
  htAddWeekToggles();

  [costType, costReqNumber, costReqDate, costSupplier, costAmount, costInternalAccount, costOpexAccount, costCentre, costDepartment]
    .filter(Boolean)
    .forEach(el => {
      if (el.dataset.htCostValidationBound === "true") return;
      el.dataset.htCostValidationBound = "true";
      el.addEventListener("input", htClearCostValidation);
      el.addEventListener("change", htClearCostValidation);
    });
}

document.addEventListener("DOMContentLoaded", htRepairInit);
setTimeout(htRepairInit, 500);
setTimeout(htRepairInit, 1500);
setTimeout(htRepairInit, 3000);



/* ============================================================
   TIMESHEET EDIT / TEAM HOLIDAY LIST / COST SEARCH / DASHBOARD DROPDOWN CLEANUP
   Full replacement addition.
   ============================================================ */

function tePick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function teDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function teUkDate(value) {
  const d = teDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function teNumber(value) {
  const n = Number(value || 0);
  if (typeof formatNumber === "function") return formatNumber(n);
  return n.toFixed(2);
}

function teMoney(value) {
  const n = Number(value || 0);
  if (typeof formatCurrency === "function") return formatCurrency(n);
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function teShow(payload) {
  if (typeof show === "function") show(payload);
  else if (payload?.error) alert(payload.error);
  else if (payload?.message) alert(payload.message);
}

/* ---------------- HARD FIX: TIMESHEET EDITING AFTER REOPEN ---------------- */

function teGetEntryRows() {
  if (typeof rowsBody === "undefined" || !rowsBody) return [];
  return [...rowsBody.querySelectorAll("tr[data-date]")];
}

function teGetRowValue(row, selectors) {
  for (const selector of selectors) {
    const el = row.querySelector(selector);
    if (el) return el.value;
  }
  return "";
}

function teCollectTimesheetEntriesCurrentScreen() {
  return teGetEntryRows()
    .filter(row => row.dataset.deleted !== "true")
    .map(row => {
      const entryDate = row.dataset.date || teGetRowValue(row, ["[data-entry-date]", ".entryDate", "input[type='date']"]);
      const workType = teGetRowValue(row, [".workType", ".work-type", "[name='workType']", "select[data-field='workType']"]);
      const projectRaw = teGetRowValue(row, [".projectId", ".project-id", "[name='projectId']", "select[data-field='projectId']"]);
      const departmentRaw = teGetRowValue(row, [".departmentId", ".department-id", "[name='departmentId']", "select[data-field='departmentId']"]);
      const hoursRaw = teGetRowValue(row, [".hours", ".entry-hours", "[name='hours']", "input[type='number']"]);
      const notes = teGetRowValue(row, [".notes", ".entry-notes", "[name='notes']", "textarea"]);

      return {
        entryDate: teDateOnly(entryDate),
        workType,
        projectId: projectRaw ? Number(projectRaw) : null,
        departmentId: departmentRaw ? Number(departmentRaw) : null,
        hours: Number(hoursRaw || 0),
        notes
      };
    })
    .filter(e => e.entryDate && e.hours > 0);
}

function teAddDeleteButtonsToTimesheet() {
  if (typeof rowsBody === "undefined" || !rowsBody) return;

  const table = rowsBody.closest("table");
  const header = table?.querySelector("thead tr");

  if (header && !header.querySelector(".timesheet-delete-header")) {
    const th = document.createElement("th");
    th.className = "timesheet-delete-header";
    th.textContent = "Action";
    header.appendChild(th);
  }

  teGetEntryRows().forEach(row => {
    if (row.querySelector(".timesheet-delete-entry")) return;

    const td = document.createElement("td");
    td.className = "timesheet-delete-cell";
    td.innerHTML = `<button type="button" class="secondary timesheet-delete-entry">Delete</button>`;
    row.appendChild(td);

    td.querySelector("button").addEventListener("click", async () => {
      const existingId =
        row.dataset.entryId ||
        row.dataset.timesheetEntryId ||
        teGetRowValue(row, ["[name='timesheetEntryId']", ".timesheetEntryId"]);

      row.dataset.deleted = "true";
      row.remove();

      if (existingId && api.deleteTimesheetEntry) {
        try {
          await api.deleteTimesheetEntry(Number(existingId));
        } catch (err) {
          console.warn("Immediate entry delete failed; saveWeek will still replace week entries.", err);
        }
      }

      if (typeof calculateWeekTotals === "function") {
        try { calculateWeekTotals(); } catch {}
      }
      if (typeof updateAllocationDisplay === "function") {
        try { updateAllocationDisplay(); } catch {}
      }
    });
  });
}

collectEntries = teCollectTimesheetEntriesCurrentScreen;

saveWeek = async function() {
  try {
    const entries = teCollectTimesheetEntriesCurrentScreen();

    const body = {
      userId: Number(currentUserId),
      weekStartDate: weekStartInput.value,
      allocatedHours: Number(
        tePick(typeof currentAllocation !== "undefined" ? currentAllocation : {}, "allocatedHours", "AllocatedHours") ||
        tePick(typeof currentTimesheet !== "undefined" ? currentTimesheet : {}, "allocatedHours", "AllocatedHours") ||
        37.5
      ),
      entries
    };

    const result = await api.saveTimesheet(body);
    teShow(result);

    if (typeof currentTimesheet !== "undefined") currentTimesheet = null;

    await loadWeek();
    setTimeout(teAddDeleteButtonsToTimesheet, 100);

    if (typeof loadReport === "function") setTimeout(loadReport, 250);
  } catch (err) {
    teShow({ error: err.message || String(err) });
  }
};

const tePreviousLoadWeek = typeof loadWeek === "function" ? loadWeek : null;
if (tePreviousLoadWeek) {
  loadWeek = async function() {
    if (typeof currentTimesheet !== "undefined") currentTimesheet = null;
    const result = await tePreviousLoadWeek();
    setTimeout(teAddDeleteButtonsToTimesheet, 100);
    return result;
  };
}

const tePreviousRenderWeek = typeof renderWeek === "function" ? renderWeek : null;
if (tePreviousRenderWeek) {
  renderWeek = function(timesheet) {
    const result = tePreviousRenderWeek(timesheet);
    setTimeout(teAddDeleteButtonsToTimesheet, 100);
    return result;
  };
}

const tePreviousAddEntry = typeof addEntry === "function" ? addEntry : null;
if (tePreviousAddEntry) {
  addEntry = function(date) {
    const result = tePreviousAddEntry(date);
    setTimeout(teAddDeleteButtonsToTimesheet, 100);
    return result;
  };
}

/* ---------------- TEAM PLANNER LIST: COMPACT SINGLE ROW ---------------- */

function teHolidayStatus(h) {
  return String(tePick(h, "status", "Status") || "").toLowerCase();
}

function teHolidayType(h) {
  return tePick(h, "usesExtraHoursWorked", "UsesExtraHoursWorked") ? "Extra Hours Leave" : "Annual Leave";
}

function teHolidayClass(h) {
  const status = teHolidayStatus(h);
  const extra = tePick(h, "usesExtraHoursWorked", "UsesExtraHoursWorked") ? "extra" : "annual";
  return `team-holiday-ledger-row ${status} ${extra}`;
}

function teSortHolidaysBookedFirst(rows) {
  return [...(rows || [])].sort((a, b) => {
    const aStatus = teHolidayStatus(a) === "booked" ? 0 : 1;
    const bStatus = teHolidayStatus(b) === "booked" ? 0 : 1;
    if (aStatus !== bStatus) return aStatus - bStatus;
    return teDateOnly(tePick(a, "startDate", "StartDate")).localeCompare(teDateOnly(tePick(b, "startDate", "StartDate")));
  });
}

function teRenderCompactHolidayRows(rows, includePerson = true) {
  const data = teSortHolidaysBookedFirst(rows);

  if (!data.length) {
    return `<div class="empty-chart-state">No holidays found.</div>`;
  }

  return `
    <div class="team-holiday-ledger-compact">
      ${data.map(h => `
        <div class="${teHolidayClass(h)}">
          <div class="team-holiday-main">
            ${includePerson ? `<strong>${tePick(h, "fullName", "FullName") || "Unknown"}</strong>` : ""}
            <span>${teUkDate(tePick(h, "startDate", "StartDate"))} → ${teUkDate(tePick(h, "endDate", "EndDate"))}</span>
            <span>${teHolidayType(h)}</span>
            <span>Hours/day: ${teNumber(tePick(h, "hoursPerDay", "HoursPerDay"))}</span>
            <span>Half day: ${tePick(h, "isHalfDay", "IsHalfDay") ? "Yes" : "No"}</span>
            <span class="team-holiday-status">${tePick(h, "status", "Status")}</span>
            ${tePick(h, "notes", "Notes") ? `<span class="team-holiday-notes">Notes: ${tePick(h, "notes", "Notes")}</span>` : ""}
          </div>
        </div>
      `).join("")}
    </div>
  `;
}

if (typeof renderTeamHolidays === "function") {
  const tePreviousRenderTeamHolidays = renderTeamHolidays;
  renderTeamHolidays = function(holidays) {
    const target =
      document.getElementById("teamHolidays") ||
      document.getElementById("teamHolidayList") ||
      document.getElementById("teamPlannerList") ||
      document.getElementById("teamPlannerLedger");

    if (target) {
      window.currentTeamHolidays = holidays || [];
      target.innerHTML = teRenderCompactHolidayRows(holidays, true);
      return;
    }

    return tePreviousRenderTeamHolidays(holidays);
  };
}

function teForceCompactTeamHolidayList() {
  const targets = [
    document.getElementById("teamHolidays"),
    document.getElementById("teamHolidayList"),
    document.getElementById("teamPlannerList"),
    document.getElementById("teamPlannerLedger")
  ].filter(Boolean);

  if (!targets.length) return;

  const source = window.teamHolidays || window.currentTeamHolidays || [];
  if (Array.isArray(source) && source.length) {
    targets.forEach(t => t.innerHTML = teRenderCompactHolidayRows(source, true));
  }
}

/* ---------------- COST LEDGER SEARCH ON COST PAGE ---------------- */

function teGetCostRows() {
  if (Array.isArray(window.currentCostReports)) return window.currentCostReports;
  if (typeof currentCostReports !== "undefined" && Array.isArray(currentCostReports)) return currentCostReports;
  return [];
}

function teEnsureCostLedgerSearch() {
  const ledger =
    document.getElementById("costReportsList") ||
    document.getElementById("costReportLedger") ||
    document.getElementById("costLedger");

  if (!ledger) return;

  if (!document.getElementById("costPageLedgerSearch")) {
    const input = document.createElement("input");
    input.type = "search";
    input.id = "costPageLedgerSearch";
    input.className = "ledger-search-input";
    input.placeholder = "Search cost report ledger...";
    ledger.insertAdjacentElement("beforebegin", input);
    input.addEventListener("input", () => teRenderCostLedgerSearchResults(input.value));
  }

  teRenderCostLedgerSearchResults(document.getElementById("costPageLedgerSearch")?.value || "");
}

function teRenderCostLedgerSearchResults(query = "") {
  const ledger =
    document.getElementById("costReportsList") ||
    document.getElementById("costReportLedger") ||
    document.getElementById("costLedger");

  if (!ledger) return;

  const rows = teGetCostRows().filter(r => !query || JSON.stringify(r).toLowerCase().includes(String(query).toLowerCase()));

  if (!rows.length) {
    ledger.innerHTML = `<div class="empty-chart-state">No cost report rows found.</div>`;
    return;
  }

  ledger.innerHTML = `
    <div class="condensed-table-scroll">
      <table class="ledger-table compact-ledger-table searchable-ledger-table">
        <thead>
          <tr>
            <th>Type</th><th>Req No.</th><th>Date</th><th>Supplier</th><th>Amount</th>
            <th>Project</th><th>Internal Order</th><th>OPEX Account</th><th>Cost Centre</th><th>Notes</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td>${tePick(r, "costType", "CostType")}</td>
              <td>${tePick(r, "requisitionNumber", "RequisitionNumber")}</td>
              <td>${teUkDate(tePick(r, "requisitionDate", "RequisitionDate"))}</td>
              <td>${tePick(r, "supplierName", "SupplierName")}</td>
              <td>${teMoney(tePick(r, "amount", "Amount"))}</td>
              <td>${tePick(r, "projectName", "ProjectName")}</td>
              <td>${tePick(r, "internalAccountNumber", "InternalAccountNumber")}</td>
              <td>${tePick(r, "opexAccountNumber", "OpexAccountNumber")}</td>
              <td>${tePick(r, "costCentreCode", "CostCentreCode")}</td>
              <td>${tePick(r, "notes", "Notes")}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

const tePreviousLoadCostReports = typeof loadCostReports === "function" ? loadCostReports : null;
if (tePreviousLoadCostReports) {
  loadCostReports = async function() {
    const result = await tePreviousLoadCostReports();
    setTimeout(teEnsureCostLedgerSearch, 100);
    return result;
  };
}

/* ---------------- DASHBOARD DROPDOWNS CLEANUP ---------------- */

function teCleanDashboardDuplicateDropdowns() {
  const dashboard =
    document.getElementById("dashboardPage") ||
    document.getElementById("dashboard");

  if (!dashboard) return;

  [...dashboard.querySelectorAll("details")].forEach(detail => {
    const label = String(detail.querySelector("summary")?.innerText || detail.innerText || "").toLowerCase();
    const isExtraHours = label.includes("extra hours") || label.includes("extra-hours");
    const isTimesheetLedger = label.includes("timesheet entry") || label.includes("time sheet entry") || label.includes("timesheet ledger");
    const insideLedgerPanel = Boolean(detail.closest("#dashboardLedgerSearchPanel"));

    if (!insideLedgerPanel && (isExtraHours || isTimesheetLedger)) {
      detail.remove();
    }
  });

  ["dashboardExtraHoursLedger", "extraHoursLedger", "dashboardTimesheetLedger", "timesheetLedger"].forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.closest("#dashboardLedgerSearchPanel")) {
      const parentDetails = el.closest("details");
      if (parentDetails) parentDetails.remove();
    }
  });
}

/* ---------------- INIT ---------------- */

function teRepairInit() {
  teAddDeleteButtonsToTimesheet();
  teForceCompactTeamHolidayList();
  teEnsureCostLedgerSearch();
  teCleanDashboardDuplicateDropdowns();
}

document.addEventListener("DOMContentLoaded", teRepairInit);
setTimeout(teRepairInit, 500);
setTimeout(teRepairInit, 1500);
setTimeout(teRepairInit, 3000);

if (typeof dplLoadDashboardEnhancements === "function") {
  const tePreviousDashboardEnhancements = dplLoadDashboardEnhancements;
  dplLoadDashboardEnhancements = async function() {
    const result = await tePreviousDashboardEnhancements();
    teCleanDashboardDuplicateDropdowns();
    return result;
  };
}


/* ============================================================
   HARD TIMESHEET REPLACE-WEEK OVERRIDE - FINAL
   Must be at the bottom of app.js.
   ============================================================ */

function finalTsPick(row, ...names) {
  for (const name of names) if (row && row[name] !== undefined && row[name] !== null) return row[name];
  return "";
}
function finalTsDateOnly(value) { return value ? String(value).split("T")[0].split(" ")[0] : ""; }
function finalTsShow(payload) {
  if (typeof show === "function") show(payload);
  else if (payload?.error) alert(payload.error);
  else if (payload?.message) alert(payload.message);
}
function finalTsGetRows() {
  const body = (typeof rowsBody !== "undefined" && rowsBody) || document.getElementById("timesheetRows") || document.querySelector("#timesheetTable tbody") || document.querySelector("tbody");
  if (!body) return [];
  return [...body.querySelectorAll("tr")].filter(row => row.dataset.date || row.querySelector(".hours") || row.querySelector("[name='hours']") || row.querySelector("input[type='number']"));
}
function finalTsValue(row, selectors) {
  for (const selector of selectors) {
    const el = row.querySelector(selector);
    if (el) return el.value;
  }
  return "";
}
function finalTsEntryFromRow(row) {
  const entryDate = row.dataset.date || finalTsValue(row, ["[data-entry-date]", ".entryDate", "[name='entryDate']", "input[type='date']"]);
  const workType = finalTsValue(row, [".workType", ".work-type", "[name='workType']", "select[data-field='workType']"]);
  const projectRaw = finalTsValue(row, [".projectId", ".project-id", "[name='projectId']", "select[data-field='projectId']"]);
  const departmentRaw = finalTsValue(row, [".departmentId", ".department-id", "[name='departmentId']", "select[data-field='departmentId']"]);
  const hoursRaw = finalTsValue(row, [".hours", ".entry-hours", "[name='hours']", "input[type='number']"]);
  const notes = finalTsValue(row, [".notes", ".entry-notes", "[name='notes']", "textarea"]);
  return { entryDate: finalTsDateOnly(entryDate), workType, projectId: projectRaw ? Number(projectRaw) : null, departmentId: departmentRaw ? Number(departmentRaw) : null, hours: Number(hoursRaw || 0), notes };
}
function finalTsCollectVisibleEntries() {
  return finalTsGetRows().filter(row => row.dataset.deleted !== "true").map(finalTsEntryFromRow).filter(e => e.entryDate && e.hours > 0);
}
function finalTsAddDeleteButtons() {
  finalTsGetRows().forEach(row => {
    if (row.querySelector(".final-delete-timesheet-row")) return;
    const td = document.createElement("td");
    td.className = "timesheet-delete-cell";
    td.innerHTML = `<button type="button" class="secondary final-delete-timesheet-row">Delete</button>`;
    row.appendChild(td);
    td.querySelector("button").addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      row.dataset.deleted = "true";
      row.remove();
      if (typeof calculateWeekTotals === "function") { try { calculateWeekTotals(); } catch {} }
      if (typeof updateAllocationDisplay === "function") { try { updateAllocationDisplay(); } catch {} }
    });
  });
}
collectEntries = finalTsCollectVisibleEntries;
saveWeek = async function() {
  try {
    const entries = finalTsCollectVisibleEntries();
    const weekDate = (typeof weekStartInput !== "undefined" && weekStartInput?.value) || document.getElementById("weekStartInput")?.value || document.getElementById("weekStartDate")?.value;
    const stored = JSON.parse(localStorage.getItem("currentUser") || localStorage.getItem("user") || "{}");
    const userId = Number((typeof currentUserId !== "undefined" ? currentUserId : 0) || stored.userId || stored.UserId);
    const allocatedHours = Number(finalTsPick(typeof currentAllocation !== "undefined" ? currentAllocation : {}, "allocatedHours", "AllocatedHours") || finalTsPick(typeof currentTimesheet !== "undefined" ? currentTimesheet : {}, "allocatedHours", "AllocatedHours") || 37.5);
    if (!userId || !weekDate) { finalTsShow({ error: "Cannot save: missing user or week start date." }); return; }
    const body = { userId, weekStartDate: weekDate, allocatedHours, entries };
    const result = api.replaceTimesheetWeek ? await api.replaceTimesheetWeek(body) : await api.saveTimesheet(body);
    finalTsShow(result);
    if (typeof currentTimesheet !== "undefined") currentTimesheet = null;
    if (typeof currentWeekEntries !== "undefined") currentWeekEntries = [];
    await loadWeek();
    setTimeout(finalTsAddDeleteButtons, 100);
    if (typeof loadReport === "function") setTimeout(loadReport, 250);
  } catch (err) { finalTsShow({ error: err.message || String(err) }); }
};
const finalTsOldLoadWeek = typeof loadWeek === "function" ? loadWeek : null;
if (finalTsOldLoadWeek) {
  loadWeek = async function() {
    if (typeof currentTimesheet !== "undefined") currentTimesheet = null;
    if (typeof currentWeekEntries !== "undefined") currentWeekEntries = [];
    const result = await finalTsOldLoadWeek();
    setTimeout(finalTsAddDeleteButtons, 100);
    return result;
  };
}
document.addEventListener("DOMContentLoaded", finalTsAddDeleteButtons);
setTimeout(finalTsAddDeleteButtons, 500);
setTimeout(finalTsAddDeleteButtons, 1500);
setTimeout(finalTsAddDeleteButtons, 3000);


/* ============================================================
   EXTRA HOURS / COST LAYOUT / ADMIN-PROJECT SPLIT / PROJECT FINANCE REPAIR
   ============================================================ */
function epPick(row,...names){for(const n of names){if(row&&row[n]!==undefined&&row[n]!==null)return row[n];}return "";}
function epNum(row,...names){const n=Number(epPick(row,...names));return Number.isFinite(n)?n:0;}
function epMoney(v){const n=Number(v||0);return `£${n.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2})}`;}
function epNumber(v){const n=Number(v||0);return n.toFixed(2);}
function epShow(payload){if(typeof show==="function")show(payload);else if(payload?.error)alert(payload.error);else if(payload?.message)alert(payload.message);}

const epPrevSaveWeek=typeof saveWeek==="function"?saveWeek:null;
if(epPrevSaveWeek){saveWeek=async function(){const r=await epPrevSaveWeek();try{if(typeof loadExtraHours==="function")await loadExtraHours();if(typeof loadReport==="function")await loadReport();if(typeof loadDashboard==="function")await loadDashboard();}catch(e){console.warn("Post-save refresh failed",e);}return r;};}

function epRestructureCostReportPage(){const page=document.getElementById("costReportPage")||document.getElementById("costsPage")||document.getElementById("costReportingPage");if(!page||page.dataset.epCostRestructured==="true")return;page.dataset.epCostRestructured="true";page.classList.add("cost-page-compact-layout");const filterBlock=document.getElementById("costFilters")||document.getElementById("costReportFilters")||[...page.querySelectorAll(".card,.panel,section,div")].find(x=>String(x.innerText||"").toLowerCase().includes("filter"));const formBlock=document.getElementById("newCostReport")||document.getElementById("costForm")||[...page.querySelectorAll(".card,.panel,section,form,div")].find(x=>String(x.innerText||"").toLowerCase().includes("new cost"));const ledger=document.getElementById("costReportsList")||document.getElementById("costReportLedger")||document.getElementById("costLedger");let topWrap=document.getElementById("costTopCompactWrap");if(!topWrap){topWrap=document.createElement("div");topWrap.id="costTopCompactWrap";topWrap.className="cost-top-compact-wrap";page.prepend(topWrap);} [filterBlock,formBlock].filter(Boolean).forEach(el=>{el.classList.add("cost-compact-card");topWrap.appendChild(el);});if(ledger){let ledgerCard=document.getElementById("costLedgerFullWidthCard");if(!ledgerCard){ledgerCard=document.createElement("section");ledgerCard.id="costLedgerFullWidthCard";ledgerCard.className="cost-ledger-full-width-card";ledger.parentElement.insertBefore(ledgerCard,ledger);ledgerCard.appendChild(ledger);}}}

async function epLoadProjectFinancialDashboard(){const target=document.getElementById("projectFinancialDashboard")||document.getElementById("projectFinanceDashboard")||document.getElementById("projectControlCards")||document.getElementById("projectsPage");if(!target)return;let data;try{data=api.getProjectFinancialDashboard?await api.getProjectFinancialDashboard():await api.getProjectAnalytics();}catch(err){target.innerHTML=`<div class="empty-chart-state">Project financial dashboard failed: ${err.message}</div>`;return;}const projects=epPick(data,"projects","Projects")||data||[];const summary=Array.isArray(projects)?{totalProjects:projects.length,totalBudgetHours:projects.reduce((s,p)=>s+epNum(p,"budgetHours","BudgetHours"),0),totalActualHours:projects.reduce((s,p)=>s+epNum(p,"actualHours","ActualHours"),0),totalBudgetCost:projects.reduce((s,p)=>s+epNum(p,"budgetCost","BudgetCost"),0),totalActualCost:projects.reduce((s,p)=>s+epNum(p,"actualCost","ActualCost"),0),atRiskCount:projects.filter(p=>String(epPick(p,"riskColour","RiskColour")).toLowerCase()==="red").length}:data;target.innerHTML=`<div class="project-finance-headline"><div><h2>Project Financial Dashboard</h2><p>Time, cost and budget control by project.</p></div></div><div class="project-finance-kpis"><article><span>Projects</span><strong>${epPick(summary,"totalProjects","TotalProjects")||projects.length}</strong></article><article><span>Actual Time</span><strong>${epNumber(epPick(summary,"totalActualHours","TotalActualHours"))}h</strong></article><article><span>Actual Cost</span><strong>${epMoney(epPick(summary,"totalActualCost","TotalActualCost"))}</strong></article><article><span>At Risk</span><strong>${epPick(summary,"atRiskCount","AtRiskCount")||0}</strong></article></div><div class="project-finance-grid">${projects.map(p=>{const colour=String(epPick(p,"riskColour","RiskColour")||"green").toLowerCase();const risk=epPick(p,"riskLevel","RiskLevel")||(colour==="red"?"At risk":colour==="amber"?"Potential risk":"No risk");const tp=epNum(p,"hoursPercentUsed","HoursPercentUsed","percentUsed","PercentUsed");const cp=epNum(p,"costPercentUsed","CostPercentUsed");return `<article class="project-finance-card ${colour}"><div class="project-card-top"><div><span>${epPick(p,"projectCode","ProjectCode")||"Project"}</span><h3>${epPick(p,"projectName","ProjectName")}</h3><small>${epPick(p,"projectManagerName","ProjectManagerName")||"No manager assigned"}</small></div><em>${risk}</em></div><div class="project-progress-line"><label>Time ${epNumber(tp)}%</label><div><i style="width:${Math.min(tp,120)}%"></i></div><small>${epNumber(epPick(p,"actualHours","ActualHours"))}h / ${epNumber(epPick(p,"budgetHours","BudgetHours"))}h</small></div><div class="project-progress-line"><label>Cost ${epNumber(cp)}%</label><div><i style="width:${Math.min(cp,120)}%"></i></div><small>${epMoney(epPick(p,"actualCost","ActualCost"))} / ${epMoney(epPick(p,"budgetCost","BudgetCost"))}</small></div><div class="project-meta-row"><span>Internal order: <b>${epPick(p,"internalOrderNumber","InternalOrderNumber")||"Not set"}</b></span><span>Status: <b>${epPick(p,"status","Status")||""}</b></span></div></article>`;}).join("")}</div>`;}

async function epRenderAdminOverview(){const adminPage=document.getElementById("adminPage")||document.getElementById("admin");if(!adminPage)return;let data=null;try{data=api.getAdminOverview?await api.getAdminOverview():null;}catch(e){console.error(e);}const departments=epPick(data||{},"departments","Departments")||[];const caps=epPick(data||{},"caps","Caps")||[];const apiInfo=epPick(data||{},"apiInfo","ApiInfo")||{};adminPage.innerHTML=`<section class="admin-overview-panel"><div class="admin-overview-head"><div><h2>Admin</h2><p>Department users, holiday limits and API status.</p></div></div><div class="admin-api-output"><h3>API Output</h3><div class="api-output-grid"><span>Status: <b>${epPick(apiInfo,"status","Status")||"Unknown"}</b></span><span>Environment: <b>${epPick(apiInfo,"environment","Environment")||"Unknown"}</b></span><span>Server UTC: <b>${epPick(apiInfo,"serverTimeUtc","ServerTimeUtc")||""}</b></span></div><details><summary>Available endpoints</summary><pre>${JSON.stringify(epPick(apiInfo,"endpoints","Endpoints")||[],null,2)}</pre></details></div><div class="admin-department-grid">${departments.map(d=>`<article class="admin-department-card"><div class="admin-department-card-head"><h3>${epPick(d,"departmentName","DepartmentName")}</h3><span>Max off: <b>${epPick(d,"maxPeopleOff","MaxPeopleOff")??"Not set"}</b></span></div><p>Holiday group: <b>${epPick(d,"holidayGroupName","HolidayGroupName")||"Not assigned"}</b></p><p>Users: <b>${epPick(d,"userCount","UserCount")||0}</b></p><div class="admin-users-list">${(epPick(d,"members","Members")||[]).map(m=>`<span>${epPick(m,"fullName","FullName")}</span>`).join("")||"<em>No active users assigned.</em>"}</div></article>`).join("")}</div><details class="admin-caps-ledger" open><summary>Department holiday limits</summary><div class="condensed-table-scroll"><table class="ledger-table compact-ledger-table"><thead><tr><th>Group</th><th>Max People Off</th><th>Active</th></tr></thead><tbody>${caps.map(c=>`<tr><td>${epPick(c,"holidayGroupName","HolidayGroupName")}</td><td>${epPick(c,"maxPeopleOff","MaxPeopleOff")}</td><td>${epPick(c,"isActive","IsActive")?"Yes":"No"}</td></tr>`).join("")}</tbody></table></div></details></section>`;}
function epInit(){epRestructureCostReportPage();document.querySelectorAll(".nav-btn,.tab").forEach(btn=>{if(btn.dataset.epBound==="true")return;btn.dataset.epBound="true";btn.addEventListener("click",()=>setTimeout(()=>{const page=String(btn.dataset.page||btn.textContent||"").toLowerCase();epRestructureCostReportPage();if(page.includes("admin"))epRenderAdminOverview();if(page.includes("project"))epLoadProjectFinancialDashboard();},200));});setTimeout(epLoadProjectFinancialDashboard,400);}
document.addEventListener("DOMContentLoaded",epInit);setTimeout(epInit,800);setTimeout(epInit,2000);


/* ============================================================
   DEPLOYMENT TWEAKS: DAILY EXTRA HOURS / HOLIDAY BAR / COST LAYOUT / ADMIN GROUPS / PROJECT TAB
   ============================================================ */
function dtPick(row,...names){for(const n of names){if(row&&row[n]!==undefined&&row[n]!==null)return row[n];}return "";}
function dtNum(row,...names){const n=Number(dtPick(row,...names));return Number.isFinite(n)?n:0;}
function dtMoney(v){const n=Number(v||0);return `£${n.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2})}`;}
function dtNumber(v){const n=Number(v||0);return n.toFixed(2);}
function dtShow(p){if(typeof show==="function")show(p);else if(p?.error)alert(p.error);else if(p?.message)alert(p.message);}

function dtFixHolidaySummary(){
  const bar=document.getElementById("holidaySelectionSummary"); if(!bar)return;
  bar.classList.add("holiday-summary-one-line");
  const txt=bar.innerText.replace(/\s+/g," ").trim();
  if(txt && !bar.dataset.dtFormatted){bar.dataset.dtFormatted="true";}
}

function dtCostLayout(){
  const page=document.getElementById("costReportPage")||document.getElementById("costsPage")||document.getElementById("costReportingPage"); if(!page)return;
  let wrap=document.getElementById("dtCostTopWrap"); if(!wrap){wrap=document.createElement("div");wrap.id="dtCostTopWrap";wrap.className="dt-cost-top-wrap";page.prepend(wrap);}
  const all=[...page.querySelectorAll("section,.card,.panel,form,div")];
  const reporting=all.find(x=>/cost reporting|cost report summary|spend by supplier|capex spend|opex spend/i.test(x.innerText||""));
  const filter=document.getElementById("costFilters")||document.getElementById("costReportFilters")||all.find(x=>/filter/i.test(x.innerText||""));
  const form=document.getElementById("newCostReport")||document.getElementById("costForm")||all.find(x=>/new cost|create cost|requisition/i.test(x.innerText||""));
  if(reporting && reporting!==wrap){reporting.classList.add("dt-cost-reporting-top");page.insertBefore(reporting,wrap);}
  [filter,form].filter(Boolean).forEach(el=>{el.classList.add("dt-cost-equal-card");wrap.appendChild(el);});
  const ledger=document.getElementById("costReportsList")||document.getElementById("costReportLedger")||document.getElementById("costLedger");
  if(ledger && !ledger.closest("#dtCostLedgerCard")){const card=document.createElement("section");card.id="dtCostLedgerCard";card.className="dt-cost-ledger-card";ledger.parentElement.insertBefore(card,ledger);card.appendChild(ledger);}
}

function dtEnsureProjectsTab(){
  let page=document.getElementById("projectsPage")||document.getElementById("projects");
  if(!page){page=document.createElement("section");page.id="projectsPage";page.className="page";document.querySelector("main")?.appendChild(page)||document.body.appendChild(page);}
  if(!document.getElementById("projectFinancialDashboard")){const div=document.createElement("div");div.id="projectFinancialDashboard";page.prepend(div);} 
  const nav=document.querySelector(".nav, .tabs, .sidebar, header nav");
  if(nav && ![...nav.querySelectorAll("button")].some(b=>(b.textContent||"").toLowerCase().includes("projects"))){
    const b=document.createElement("button");b.type="button";b.className="nav-btn";b.dataset.page="projects";b.textContent="Projects";b.onclick=()=>{document.querySelectorAll(".page").forEach(p=>p.style.display="none");page.style.display="block";dtLoadProjectFinance();};nav.appendChild(b);
  }
}

async function dtLoadProjectFinance(){
  const target=document.getElementById("projectFinancialDashboard")||document.getElementById("projectsPage"); if(!target)return;
  try{
    const data=api.getProjectFinancialDashboard?await api.getProjectFinancialDashboard():await api.getProjectAnalytics();
    const projects=dtPick(data,"projects","Projects")||data||[];
    target.innerHTML=`<section class="dt-projects-dashboard"><h2>Projects</h2><p>Project budget, time and cost control.</p><div class="dt-project-kpis"><article><span>Projects</span><b>${projects.length}</b></article><article><span>Actual Cost</span><b>${dtMoney(dtPick(data,"totalActualCost","TotalActualCost")||projects.reduce((s,p)=>s+dtNum(p,"actualCost","ActualCost"),0))}</b></article><article><span>Actual Time</span><b>${dtNumber(dtPick(data,"totalActualHours","TotalActualHours")||projects.reduce((s,p)=>s+dtNum(p,"actualHours","ActualHours"),0))}h</b></article><article><span>At Risk</span><b>${dtPick(data,"atRiskCount","AtRiskCount")||0}</b></article></div><div class="dt-project-grid">${projects.map(p=>{const colour=String(dtPick(p,"riskColour","RiskColour")||"green").toLowerCase();return `<article class="dt-project-card ${colour}"><div><small>${dtPick(p,"projectCode","ProjectCode")||"Project"}</small><h3>${dtPick(p,"projectName","ProjectName")}</h3><em>${dtPick(p,"riskLevel","RiskLevel")||"No risk"}</em></div><p>Manager: <b>${dtPick(p,"projectManagerName","ProjectManagerName")||"Not set"}</b></p><p>Internal order: <b>${dtPick(p,"internalOrderNumber","InternalOrderNumber")||"Not set"}</b></p><label>Time ${dtNumber(dtNum(p,"hoursPercentUsed","HoursPercentUsed"))}%</label><div class="dt-bar"><i style="width:${Math.min(dtNum(p,"hoursPercentUsed","HoursPercentUsed"),120)}%"></i></div><label>Cost ${dtNumber(dtNum(p,"costPercentUsed","CostPercentUsed"))}%</label><div class="dt-bar"><i style="width:${Math.min(dtNum(p,"costPercentUsed","CostPercentUsed"),120)}%"></i></div><p>${dtNumber(dtNum(p,"actualHours","ActualHours"))}h / ${dtNumber(dtNum(p,"budgetHours","BudgetHours"))}h &nbsp; ${dtMoney(dtNum(p,"actualCost","ActualCost"))} / ${dtMoney(dtNum(p,"budgetCost","BudgetCost"))}</p></article>`}).join("")}</div></section>`;
  }catch(e){target.innerHTML=`<div class="empty-chart-state">Project dashboard failed: ${e.message}</div>`;}
}

async function dtRenderAdminGroups(){
 const page=document.getElementById("adminPage")||document.getElementById("admin"); if(!page)return;
 try{const data=await api.getAdminOverview(); const groups=dtPick(data,"groups","Groups")||[]; const users=dtPick(data,"users","Users")||[]; const apiInfo=dtPick(data,"apiInfo","ApiInfo")||{};
 page.innerHTML=`<section class="dt-admin"><h2>Admin</h2><p>Holiday groups, max people off and API output.</p><div class="dt-api"><b>API:</b> ${dtPick(apiInfo,"status","Status")||"unknown"} | <b>Environment:</b> ${dtPick(apiInfo,"environment","Environment")||""}<details><summary>API output</summary><pre>${JSON.stringify(apiInfo,null,2)}</pre></details></div><div id="dtHolidayGroups">${groups.map(g=>dtGroupEditor(g,users)).join("")}</div><button type="button" id="dtAddHolidayGroup">+ Add group</button><button type="button" id="dtSaveHolidayGroups">Save holiday groups</button></section>`;
 document.getElementById("dtAddHolidayGroup").onclick=()=>{document.getElementById("dtHolidayGroups").insertAdjacentHTML("beforeend",dtGroupEditor({holidayGroupName:"New Group",maxPeopleOff:1,isActive:true,userIds:[]},users));};
 document.getElementById("dtSaveHolidayGroups").onclick=dtSaveHolidayGroups;
 }catch(e){page.innerHTML=`<div class="empty-chart-state">Admin failed: ${e.message}</div>`;}
}
function dtGroupEditor(g,users){const ids=(dtPick(g,"userIds","UserIds")||[]).map(Number);return `<article class="dt-group-card" data-group-id="${dtPick(g,"departmentHolidayCapId","DepartmentHolidayCapId")||""}"><div class="dt-group-head"><input class="dt-group-name" value="${dtPick(g,"holidayGroupName","HolidayGroupName")||""}"><label>Max off <input class="dt-group-max" type="number" min="0" step="1" value="${dtPick(g,"maxPeopleOff","MaxPeopleOff")||1}"></label><label>Active <input class="dt-group-active" type="checkbox" ${dtPick(g,"isActive","IsActive")!==false?"checked":""}></label></div><div class="dt-user-chips">${users.map(u=>`<label><input type="checkbox" class="dt-group-user" value="${dtPick(u,"userId","UserId")}" ${ids.includes(Number(dtPick(u,"userId","UserId")))?"checked":""}> ${dtPick(u,"fullName","FullName")}</label>`).join("")}</div></article>`}
async function dtSaveHolidayGroups(){const groups=[...document.querySelectorAll(".dt-group-card")].map(card=>({departmentHolidayCapId:card.dataset.groupId?Number(card.dataset.groupId):null,holidayGroupName:card.querySelector(".dt-group-name").value,maxPeopleOff:Number(card.querySelector(".dt-group-max").value||0),isActive:card.querySelector(".dt-group-active").checked,userIds:[...card.querySelectorAll(".dt-group-user:checked")].map(x=>Number(x.value))})); const res=await api.saveHolidayGroups(groups); dtShow(res); await dtRenderAdminGroups();}
function dtBindNav(){document.querySelectorAll(".nav-btn,.tab,button").forEach(b=>{if(b.dataset.dtBound)return;b.dataset.dtBound="1";b.addEventListener("click",()=>setTimeout(()=>{const t=(b.dataset.page||b.textContent||"").toLowerCase(); if(t.includes("admin"))dtRenderAdminGroups(); if(t.includes("project"))dtLoadProjectFinance(); dtCostLayout(); dtFixHolidaySummary();},200));});}
function dtInit(){dtFixHolidaySummary();dtCostLayout();dtEnsureProjectsTab();dtBindNav();setTimeout(dtLoadProjectFinance,1200);}
document.addEventListener("DOMContentLoaded",dtInit);setTimeout(dtInit,800);setTimeout(dtInit,2000);



/* ============================================================
   FINAL UI: COST LAYOUT, HOLIDAY SUMMARY, ADMIN GROUPS, PROJECT TAB
   Does not alter daily extra-hours calculation.
   ============================================================ */

function fuPick(row, ...names) {
  for (const name of names) {
    if (row && row[name] !== undefined && row[name] !== null) return row[name];
  }
  return "";
}

function fuNum(row, ...names) {
  const n = Number(fuPick(row, ...names));
  return Number.isFinite(n) ? n : 0;
}

function fuMoney(v) {
  const n = Number(v || 0);
  if (typeof formatCurrency === "function") return formatCurrency(n);
  return `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fuNumber(v) {
  const n = Number(v || 0);
  if (typeof formatNumber === "function") return formatNumber(n);
  return n.toFixed(2);
}

function fuDateOnly(value) {
  if (!value) return "";
  return String(value).split("T")[0].split(" ")[0];
}

function fuUkDate(value) {
  const d = fuDateOnly(value);
  const p = d.split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : d;
}

function fuShow(payload) {
  if (typeof show === "function") show(payload);
  else if (payload?.error) alert(payload.error);
  else if (payload?.message) alert(payload.message);
}

/* ---------------- HOLIDAY SUMMARY SINGLE ROW ---------------- */

function fuHolidayEls() {
  return {
    start: document.getElementById("holidayStart") || document.getElementById("holidayStartDate") || document.getElementById("holidayFrom") || document.getElementById("holidayFromDate"),
    end: document.getElementById("holidayEnd") || document.getElementById("holidayEndDate") || document.getElementById("holidayTo") || document.getElementById("holidayToDate"),
    hours: document.getElementById("holidayHours") || document.getElementById("holidayHoursPerDay"),
    extra: document.getElementById("holidayUseExtraHours") || document.getElementById("usesExtraHoursWorked") || document.getElementById("holidayUsesExtraHours") || document.getElementById("useExtraHoursWorked")
  };
}

function fuUsesExtra() {
  const { extra } = fuHolidayEls();
  if (!extra) return false;
  if (extra.type === "checkbox" || extra.type === "radio") return Boolean(extra.checked);
  const v = String(extra.value || "").toLowerCase();
  return v.includes("extra") || v === "true" || v === "1";
}

function fuWorkingDays(start, end) {
  if (!start || !end) return 0;
  const s = new Date(`${start}T12:00:00`);
  const e = new Date(`${end}T12:00:00`);
  let days = 0;

  for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
    const day = d.getDay();
    const iso = fuDateOnly(d.toISOString());
    const isWeekend = day === 0 || day === 6;
    const isBank = (window.bankHolidays || (typeof bankHolidays !== "undefined" ? bankHolidays : []) || [])
      .some(b => fuDateOnly(fuPick(b, "holidayDate", "HolidayDate")) === iso);
    if (!isWeekend && !isBank) days++;
  }
  return days;
}

function fuUpdateHolidaySummaryLine() {
  let summary = document.getElementById("holidaySelectionSummary");
  if (!summary) {
    const page = document.getElementById("holidayPlanner") || document.getElementById("holidaysPage") || document.body;
    summary = document.createElement("div");
    summary.id = "holidaySelectionSummary";
    page.prepend(summary);
  }

  summary.classList.add("holiday-summary-single-line");

  const { start, end, hours } = fuHolidayEls();
  const startDate = fuDateOnly(start?.value);
  const endDate = fuDateOnly(end?.value || startDate);
  const hpd = Number(hours?.value || 7.5);
  const days = fuWorkingDays(startDate, endDate);
  const leaveType = fuUsesExtra() ? "Extra Hours Leave" : "Annual Leave";

  if (!startDate) {
    summary.innerHTML = `<span><b>Holiday selection:</b> Select dates from the calendar.</span>`;
    return;
  }

  summary.innerHTML = `
    <span><b>${leaveType}</b></span>
    <span>Start: <b>${fuUkDate(startDate)}</b></span>
    <span>End: <b>${fuUkDate(endDate)}</b></span>
    <span>Duration: <b>${days}</b> working day(s)</span>
    <span>Hours: <b>${fuNumber(days * hpd)}</b></span>
  `;
}

/* ---------------- COST REPORTING LAYOUT ---------------- */

function fuFindCostPage() {
  return document.getElementById("costReportPage") ||
    document.getElementById("costsPage") ||
    document.getElementById("costReportingPage") ||
    [...document.querySelectorAll("section, div")].find(el => {
      const text = String(el.innerText || "").toLowerCase();
      return text.includes("cost reporting") && text.includes("new cost");
    });
}

function fuCostContains(el, words) {
  const text = String(el?.innerText || "").toLowerCase();
  return words.every(w => text.includes(w));
}

function fuRestructureCostPage() {
  const page = fuFindCostPage();
  if (!page) return;

  page.classList.add("cost-page-final-layout");

  let banner = document.getElementById("costReportingBanner");
  if (!banner) {
    banner = document.createElement("section");
    banner.id = "costReportingBanner";
    banner.className = "cost-reporting-banner";
    banner.innerHTML = `<h2>Cost Reporting</h2><p>Enter new CAPEX/OPEX costs, filter existing reports and review the full ledger.</p>`;
    page.prepend(banner);
  }

  const filterBlock =
    document.getElementById("costFilters") ||
    document.getElementById("costReportFilters") ||
    [...page.querySelectorAll(".card, .panel, section, form, div")].find(el => fuCostContains(el, ["filter"]));

  const formBlock =
    document.getElementById("newCostReport") ||
    document.getElementById("costForm") ||
    [...page.querySelectorAll(".card, .panel, section, form, div")].find(el => fuCostContains(el, ["new", "cost"]));

  const ledger =
    document.getElementById("costReportsList") ||
    document.getElementById("costReportLedger") ||
    document.getElementById("costLedger");

  let top = document.getElementById("costControlsTwoColumn");
  if (!top) {
    top = document.createElement("div");
    top.id = "costControlsTwoColumn";
    top.className = "cost-controls-two-column";
    banner.insertAdjacentElement("afterend", top);
  }

  [formBlock, filterBlock].filter(Boolean).forEach(el => {
    if (el === banner || el === top) return;
    el.classList.add("cost-control-panel-final");
    top.appendChild(el);
  });

  if (ledger) {
    let ledgerCard = document.getElementById("costLedgerContainerFinal");
    if (!ledgerCard) {
      ledgerCard = document.createElement("section");
      ledgerCard.id = "costLedgerContainerFinal";
      ledgerCard.className = "cost-ledger-container-final";
      top.insertAdjacentElement("afterend", ledgerCard);
    }

    if (!document.getElementById("costPageLedgerSearchFinal")) {
      const search = document.createElement("input");
      search.id = "costPageLedgerSearchFinal";
      search.type = "search";
      search.className = "ledger-search-input";
      search.placeholder = "Search cost report ledger...";
      ledgerCard.appendChild(search);
      search.addEventListener("input", () => fuFilterCostLedger(search.value));
    }

    ledgerCard.appendChild(ledger);
  }
}

function fuFilterCostLedger(query) {
  const q = String(query || "").toLowerCase();
  const rows = document.querySelectorAll("#costLedgerContainerFinal tbody tr, #costReportsList tbody tr, #costReportLedger tbody tr, #costLedger tbody tr");
  rows.forEach(row => {
    row.style.display = !q || String(row.innerText || "").toLowerCase().includes(q) ? "" : "none";
  });
}

/* ---------------- ADMIN HOLIDAY GROUP MANAGEMENT ---------------- */

async function fuRenderAdminPage() {
  const admin = document.getElementById("adminPage") || document.getElementById("admin");
  if (!admin) return;

  let data;
  try {
    data = await api.getAdminOverview();
  } catch (err) {
    admin.innerHTML = `<section class="admin-final-panel"><h2>Admin</h2><p class="error">Admin API failed: ${err.message}</p></section>`;
    return;
  }

  const groups = fuPick(data, "groups", "Groups") || [];
  const users = fuPick(data, "users", "Users") || [];
  const apiInfo = fuPick(data, "apiInfo", "ApiInfo") || {};

  admin.innerHTML = `
    <section class="admin-final-panel">
      <div class="admin-final-head">
        <h2>Admin</h2>
        <p>Holiday groups, max people off, user assignment and API output.</p>
      </div>

      <div class="admin-api-box">
        <h3>API Output</h3>
        <div class="admin-api-grid">
          <span>Status: <b>${fuPick(apiInfo, "status", "Status") || "Unknown"}</b></span>
          <span>Environment: <b>${fuPick(apiInfo, "environment", "Environment") || "Unknown"}</b></span>
          <span>Server UTC: <b>${fuPick(apiInfo, "serverTimeUtc", "ServerTimeUtc") || ""}</b></span>
        </div>
        <details>
          <summary>Endpoint list</summary>
          <pre>${JSON.stringify(fuPick(apiInfo, "endpoints", "Endpoints") || [], null, 2)}</pre>
        </details>
      </div>

      <div class="admin-editor-grid">
        <section class="admin-editor-card">
          <h3>Holiday Groups</h3>
          <div id="holidayGroupRows">
            ${groups.map(g => `
              <div class="holiday-group-edit-row" data-group-id="${fuPick(g, "holidayGroupId", "HolidayGroupId")}">
                <input data-group-name value="${fuPick(g, "groupName", "GroupName")}">
                <input data-group-max type="number" min="0" step="1" value="${fuPick(g, "maxPeopleOff", "MaxPeopleOff")}">
                <label><input data-group-active type="checkbox" ${fuPick(g, "isActive", "IsActive") ? "checked" : ""}> Active</label>
              </div>
            `).join("")}
          </div>
          <div class="admin-actions">
            <button type="button" id="addHolidayGroupBtn">+ Add group</button>
            <button type="button" id="saveHolidayGroupsBtn">Save groups</button>
          </div>
        </section>

        <section class="admin-editor-card">
          <h3>User Group Assignment</h3>
          <div class="admin-user-assignment-list">
            ${users.map(u => `
              <div class="admin-user-assignment-row" data-user-id="${fuPick(u, "userId", "UserId")}">
                <span>${fuPick(u, "fullName", "FullName")}</span>
                <select data-user-group>
                  <option value="">Not assigned</option>
                  ${groups.map(g => `
                    <option value="${fuPick(g, "holidayGroupId", "HolidayGroupId")}" ${String(fuPick(g, "holidayGroupId", "HolidayGroupId")) === String(fuPick(u, "holidayGroupId", "HolidayGroupId")) ? "selected" : ""}>
                      ${fuPick(g, "groupName", "GroupName")} - max ${fuPick(g, "maxPeopleOff", "MaxPeopleOff")}
                    </option>
                  `).join("")}
                </select>
              </div>
            `).join("")}
          </div>
          <div class="admin-actions">
            <button type="button" id="saveUserGroupsBtn">Save user assignments</button>
          </div>
        </section>
      </div>
    </section>
  `;

  document.getElementById("addHolidayGroupBtn").onclick = () => {
    document.getElementById("holidayGroupRows").insertAdjacentHTML("beforeend", `
      <div class="holiday-group-edit-row" data-group-id="0">
        <input data-group-name placeholder="New group name">
        <input data-group-max type="number" min="0" step="1" value="1">
        <label><input data-group-active type="checkbox" checked> Active</label>
      </div>
    `);
  };

  document.getElementById("saveHolidayGroupsBtn").onclick = async () => {
    const groups = [...document.querySelectorAll(".holiday-group-edit-row")].map(row => ({
      holidayGroupId: Number(row.dataset.groupId || 0),
      groupName: row.querySelector("[data-group-name]").value,
      maxPeopleOff: Number(row.querySelector("[data-group-max]").value || 0),
      isActive: row.querySelector("[data-group-active]").checked
    }));
    const result = await api.saveHolidayGroups(groups);
    fuShow(result);
    await fuRenderAdminPage();
  };

  document.getElementById("saveUserGroupsBtn").onclick = async () => {
    const assignments = [...document.querySelectorAll(".admin-user-assignment-row")].map(row => ({
      userId: Number(row.dataset.userId),
      holidayGroupId: row.querySelector("[data-user-group]").value ? Number(row.querySelector("[data-user-group]").value) : null
    }));
    const result = await api.saveUserHolidayGroups(assignments);
    fuShow(result);
    await fuRenderAdminPage();
  };
}

/* ---------------- PROJECTS TAB ---------------- */

async function fuRenderProjectsTab() {
  const projects = document.getElementById("projectsPage") || document.getElementById("projects");
  if (!projects) return;

  let data;
  try {
    data = await api.getProjectFinancialDashboard();
  } catch (err) {
    projects.innerHTML = `<section class="projects-final-panel"><h2>Projects</h2><p class="error">Project dashboard failed: ${err.message}</p></section>`;
    return;
  }

  const rows = fuPick(data, "projects", "Projects") || [];

  projects.innerHTML = `
    <section class="projects-final-panel">
      <div class="projects-final-head">
        <h2>Projects</h2>
        <p>Project dashboard, time and cost control.</p>
      </div>

      <div class="project-finance-kpis-final">
        <article><span>Projects</span><strong>${fuPick(data, "totalProjects", "TotalProjects") || rows.length}</strong></article>
        <article><span>Actual Hours</span><strong>${fuNumber(fuPick(data, "totalActualHours", "TotalActualHours"))}h</strong></article>
        <article><span>Actual Cost</span><strong>${fuMoney(fuPick(data, "totalActualCost", "TotalActualCost"))}</strong></article>
        <article><span>At Risk</span><strong>${fuPick(data, "atRiskCount", "AtRiskCount") || 0}</strong></article>
      </div>

      <div class="project-finance-grid-final">
        ${rows.map(p => {
          const colour = String(fuPick(p, "riskColour", "RiskColour") || "green").toLowerCase();
          return `
            <article class="project-finance-card-final ${colour}">
              <div class="project-final-top">
                <div>
                  <span>${fuPick(p, "projectCode", "ProjectCode") || "Project"}</span>
                  <h3>${fuPick(p, "projectName", "ProjectName")}</h3>
                  <small>${fuPick(p, "projectManagerName", "ProjectManagerName") || "No manager assigned"}</small>
                </div>
                <em>${fuPick(p, "riskLevel", "RiskLevel")}</em>
              </div>

              <div class="project-final-progress">
                <label>Time ${fuNumber(fuPick(p, "hoursPercentUsed", "HoursPercentUsed"))}%</label>
                <div><i style="width:${Math.min(fuNum(p, "hoursPercentUsed", "HoursPercentUsed"), 120)}%"></i></div>
                <small>${fuNumber(fuPick(p, "actualHours", "ActualHours"))}h / ${fuNumber(fuPick(p, "budgetHours", "BudgetHours"))}h</small>
              </div>

              <div class="project-final-progress">
                <label>Cost ${fuNumber(fuPick(p, "costPercentUsed", "CostPercentUsed"))}%</label>
                <div><i style="width:${Math.min(fuNum(p, "costPercentUsed", "CostPercentUsed"), 120)}%"></i></div>
                <small>${fuMoney(fuPick(p, "actualCost", "ActualCost"))} / ${fuMoney(fuPick(p, "budgetCost", "BudgetCost"))}</small>
              </div>

              <div class="project-final-meta">
                <span>Internal order: <b>${fuPick(p, "internalOrderNumber", "InternalOrderNumber") || "Not set"}</b></span>
                <span>Status: <b>${fuPick(p, "status", "Status") || ""}</b></span>
              </div>
            </article>
          `;
        }).join("")}
      </div>
    </section>
  `;
}

function fuBindFinalUi() {
  fuUpdateHolidaySummaryLine();
  fuRestructureCostPage();

  const { start, end, hours, extra } = fuHolidayEls();
  [start, end, hours, extra].filter(Boolean).forEach(el => {
    if (el.dataset.fuBound === "true") return;
    el.dataset.fuBound = "true";
    el.addEventListener("change", fuUpdateHolidaySummaryLine);
    el.addEventListener("input", fuUpdateHolidaySummaryLine);
    el.addEventListener("click", () => setTimeout(fuUpdateHolidaySummaryLine, 50));
  });

  document.querySelectorAll(".nav-btn, .tab").forEach(btn => {
    if (btn.dataset.fuNavBound === "true") return;
    btn.dataset.fuNavBound = "true";
    btn.addEventListener("click", () => {
      setTimeout(() => {
        const page = String(btn.dataset.page || btn.textContent || "").toLowerCase();
        fuUpdateHolidaySummaryLine();
        fuRestructureCostPage();
        if (page.includes("admin")) fuRenderAdminPage();
        if (page.includes("project")) fuRenderProjectsTab();
      }, 200);
    });
  });

  const active = String(document.querySelector(".nav-btn.active, .tab.active")?.dataset.page || "").toLowerCase();
  if (active.includes("admin")) fuRenderAdminPage();
  if (active.includes("project")) fuRenderProjectsTab();
}

document.addEventListener("DOMContentLoaded", fuBindFinalUi);
setTimeout(fuBindFinalUi, 800);
setTimeout(fuBindFinalUi, 2000);
