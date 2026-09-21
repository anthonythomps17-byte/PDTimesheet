const API_BASE = "http://localhost:5088";

function getToken() {
  return localStorage.getItem("token") || "";
}

async function apiGet(path) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Authorization": `Bearer ${getToken()}`
    }
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(text || `GET failed: ${path}`);
  }

  return text ? JSON.parse(text) : {};
}

async function apiPost(path, body) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${getToken()}`
    },
    body: JSON.stringify(body)
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(text || `POST failed: ${path}`);
  }

  return text ? JSON.parse(text) : {};
}

const api = {
  login: (username, password) =>
    apiPost("/api/auth/login", { username, password }),

  health: () =>
    apiGet("/api/health"),

  getDepartments: () =>
    apiGet("/api/departments"),

  getUsers: () =>
    apiGet("/api/users"),

  getWorkingPatterns: () =>
    apiGet("/api/working-patterns"),

  getBankHolidays: (from, to) =>
    apiGet(`/api/bank-holidays?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),

  getDepartmentHolidayCaps: () =>
    apiGet("/api/admin/department-holiday-caps"),

  getAdminOverview: () =>
    apiGet("/api/admin/overview"),

  saveHolidayGroups: (groups) =>
    apiPost("/api/admin/holiday-groups/save", { groups }),

  saveDepartmentHolidayCaps: (caps) =>
    apiPost("/api/admin/department-holiday-caps/save", { caps }),

  getProjects: () =>
    apiGet("/api/projects"),

  createProject: (project) =>
    apiPost("/api/projects/create", project),

  updateProject: (project) =>
    apiPost("/api/projects/update", project),

  deactivateProject: (projectId) =>
    apiPost("/api/projects/deactivate", { projectId }),

  reactivateProject: (projectId) =>
    apiPost("/api/projects/reactivate", { projectId }),

  getProjectAnalytics: () =>
    apiGet("/api/projects/analytics"),

  getProjectFinancialDashboard: () =>
    apiGet("/api/projects/financial-dashboard"),

  getProjectControlCards: () =>
    apiGet("/api/projects/control-cards"),

  getAllocatedHours: (userId, weekStartDate) =>
    apiGet(`/api/timesheets/allocated-hours/user/${userId}/week/${weekStartDate}`),

  getTimesheet: (userId, weekStartDate) =>
    apiGet(`/api/timesheets/user/${userId}/week/${weekStartDate}`),

  saveTimesheet: (body) =>
    apiPost("/api/timesheets/save", body),

  replaceTimesheetWeek: (body) =>
    apiPost("/api/timesheets/replace-week", body),

  submitTimesheet: (body) =>
    apiPost("/api/timesheets/submit", body),

  reopenTimesheet: (body) =>
    apiPost("/api/timesheets/reopen", body),

  deleteTimesheetEntry: (timesheetEntryId) =>
    apiPost("/api/timesheets/entry/delete", { timesheetEntryId }),

  getMyHolidays: (userId) =>
    apiGet(`/api/holidays/user/${userId}`),

  getTeamHolidays: () =>
    apiGet("/api/holidays/team"),

  bookHoliday: (body) =>
    apiPost("/api/holidays/book", body),

  cancelHoliday: (holidayRequestId) =>
    apiPost("/api/holidays/cancel", { holidayRequestId }),

  getExtraHours: (userId) =>
    apiGet(`/api/extra-hours/user/${userId}`),

  getCostReports: (from, to, costType = "") =>
    apiGet(`/api/costs/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&costType=${encodeURIComponent(costType || "")}`),

  createCostReport: (body) =>
    apiPost("/api/costs/reports/create", body),

  getCostSummary: (from, to) =>
    apiGet(`/api/costs/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),

  getCostAccountCodes: () =>
    apiGet("/api/costs/account-codes"),

  getCostCentres: () =>
    apiGet("/api/costs/cost-centres"),

  getTeamDashboardReport: (from, to, userIds = "") =>
    apiGet(`/api/dashboard/team-report?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&userIds=${encodeURIComponent(userIds || "")}`),

  getDepartmentDashboard: () =>
    apiGet("/api/dashboard/department")
};
