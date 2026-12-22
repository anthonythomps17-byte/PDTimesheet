// A copy opened from this PC (localhost) uses the API on this PC, so a test copy never reaches the live
// server. Set window.PD_API_BASE before this script to use another address.
const API_BASE = window.PD_API_BASE ||
  (["localhost", "127.0.0.1"].includes(location.hostname) ? "http://localhost:5088" : "http://192.168.3.240:5088");

const apiState = {
  token:
    localStorage.getItem("pd_token") ||
    localStorage.getItem("token") ||
    "",
  user:
    JSON.parse(localStorage.getItem("pd_user") || "null") ||
    JSON.parse(localStorage.getItem("currentUser") || "null")
};

function setSession(token, user) {
  apiState.token = token || "";
  apiState.user  = user  || null;

  if (token) {
    localStorage.setItem("pd_token", token);
    localStorage.setItem("token",    token);
  } else {
    localStorage.removeItem("pd_token");
    localStorage.removeItem("token");
  }

  if (user) {
    localStorage.setItem("pd_user",     JSON.stringify(user));
    localStorage.setItem("currentUser", JSON.stringify(user));
  } else {
    localStorage.removeItem("pd_user");
    localStorage.removeItem("currentUser");
  }
}

function getSessionUser() {
  return apiState.user;
}

function getCurrentUserId() {
  const user = getSessionUser() || {};
  return Number(user.userId || user.UserId || user.id || user.Id || 0);
}

// ── Role helpers ──────────────────────────────────────────────────────────────

function getCurrentUserRoles() {
  const user = getSessionUser() || {};
  const r = user.roles || user.Roles || [];
  return Array.isArray(r) ? r.map(x => String(x).toLowerCase()) : [];
}

function isAdmin() {
  return getCurrentUserRoles().includes("admin");
}

function isManager() {
  return getCurrentUserRoles().some(r => r === "admin" || r === "manager");   // the same as the API (AccessRules.cs)
}

// ── Core request ──────────────────────────────────────────────────────────────

async function apiRequest(path, options = {}) {
  const isFormData = options.isFormData || options.body instanceof FormData;
  const headers = {
    // For FormData the browser sets the multipart Content-Type (with boundary) itself.
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(options.headers || {})
  };

  if (apiState.token) {
    headers.Authorization = `Bearer ${apiState.token}`;
  }

  const fetchOpts = { ...options, headers };
  delete fetchOpts.isFormData;
  const response = await fetch(`${API_BASE}${path}`, fetchOpts);

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    // Signed out by the server (it lasts a set time, or the account was closed): back to the sign-in page
    if (response.status === 401 && headers.Authorization && !path.startsWith("/api/auth/login")) document.dispatchEvent(new CustomEvent("pd:expired"));
    const message =
      data?.message || data?.error || data?.detail || data?.title ||
      (typeof data === "string" ? data : "") ||
      `${options.method || "GET"} failed: ${path}`;
    throw Object.assign(new Error(message), { status: response.status, data });
  }

  return data;
}

// ── API methods ───────────────────────────────────────────────────────────────

const api = {
  health: () => apiRequest("/api/health"),

  login: (username, password) =>
    apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password })
    }),

  // The signed-in user's current details and roles, read fresh from the database.
  me: () => apiRequest("/api/auth/me"),

  // ── Lookups ───────────────────────────────────────────────────────────────
  users:           () => apiRequest("/api/users"),
  departments:     () => apiRequest("/api/departments"),
  workingPatterns: () => apiRequest("/api/working-patterns"),
  workingPatternForUser: (userId) => apiRequest(`/api/working-patterns/for-user/${userId}`),

  bankHolidays: (from, to) =>
    apiRequest(`/api/bank-holidays?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),

  // ── Projects ──────────────────────────────────────────────────────────────
  projects: () => apiRequest("/api/projects"),

  // Routes to /create (projectId=0) or /update (projectId>0)
  saveProject: (project) => {
    const isNew = !project.projectId || Number(project.projectId) === 0;
    return apiRequest(isNew ? "/api/projects/create" : "/api/projects/update", {
      method: "POST",
      body: JSON.stringify(project)
    });
  },

  projectFinancialDashboard: () =>
    apiRequest("/api/projects/financial-dashboard"),

  projectManagementData: () =>
    apiRequest("/api/projects/management-data"),

  saveProjectAllocations: (body) =>
    apiRequest("/api/projects/allocations/save", {
      method: "POST",
      body: JSON.stringify(body)
    }),

  // ── Admin: overview and settings ─────────────────────────────────────────
  adminOverview: () => apiRequest("/api/admin/overview"),

  getManagerMessage: () => apiRequest("/api/admin/manager-message"),

  saveManagerMessage: (message) =>
    apiRequest("/api/admin/manager-message/save", {
      method: "POST",
      body: JSON.stringify({ message })
    }),

  getTargetUtilisation: () =>
    apiRequest("/api/settings/target-utilisation"),

  saveTargetUtilisation: (value) =>
    apiRequest("/api/settings/target-utilisation", {
      method: "POST",
      body: JSON.stringify({ value })
    }),

  // ── Admin: holiday groups ─────────────────────────────────────────────────
  saveHolidayGroups: (groups) =>
    apiRequest("/api/admin/holiday-groups/save", {
      method: "POST",
      body: JSON.stringify({ groups })
    }),

  saveUserHolidayGroups: (assignments) =>
    apiRequest("/api/admin/user-holiday-groups/save", {
      method: "POST",
      body: JSON.stringify({ assignments })
    }),

  // ── Admin: user management ────────────────────────────────────────────────
  adminUsers: () => apiRequest("/api/admin/users"),
  adminRoles: () => apiRequest("/api/admin/roles"),

  createUser: (body) =>
    apiRequest("/api/admin/users/create",        { method: "POST", body: JSON.stringify(body) }),
  updateUser: (body) =>
    apiRequest("/api/admin/users/update",         { method: "POST", body: JSON.stringify(body) }),
  deactivateUser: (userId) =>
    apiRequest("/api/admin/users/deactivate",     { method: "POST", body: JSON.stringify({ userId }) }),
  reactivateUser: (userId) =>
    apiRequest("/api/admin/users/reactivate",     { method: "POST", body: JSON.stringify({ userId }) }),
  resetUserPassword: (userId, newPassword) =>
    apiRequest("/api/admin/users/reset-password", { method: "POST", body: JSON.stringify({ userId, newPassword }) }),

  // ── Admin: audit log ──────────────────────────────────────────────────────
  getAuditLog: (entityType = "", take = 100) => {
    const p = new URLSearchParams({ take });
    if (entityType) p.set("entityType", entityType);
    return apiRequest(`/api/admin/audit-log?${p.toString()}`);
  },

  // ── Timesheets ────────────────────────────────────────────────────────────
  allocatedHours: (userId, weekStartDate) =>
    apiRequest(`/api/timesheets/allocated-hours/user/${encodeURIComponent(userId)}/week/${encodeURIComponent(weekStartDate)}`),

  timesheet: (userId, weekStartDate) =>
    apiRequest(`/api/timesheets/user/${encodeURIComponent(userId)}/week/${encodeURIComponent(weekStartDate)}`),

  replaceTimesheetWeek: (body) =>
    apiRequest("/api/timesheets/save",   { method: "POST", body: JSON.stringify(body) }),

  submitTimesheet: (body) =>
    apiRequest("/api/timesheets/submit", { method: "POST", body: JSON.stringify(body) }),

  reopenTimesheet: (body) =>
    apiRequest("/api/timesheets/reopen", { method: "POST", body: JSON.stringify(body) }),

  // ── Extra hours ───────────────────────────────────────────────────────────
  extraHours: (userId) =>
    apiRequest(`/api/extra-hours/user/${encodeURIComponent(userId)}`),

  // ── Holidays ──────────────────────────────────────────────────────────────
  myHolidays: (userId) =>
    apiRequest(`/api/holidays/user/${encodeURIComponent(userId)}`),

  teamHolidays: () =>
    apiRequest("/api/holidays/team"),

  bookHoliday: (body) =>
    apiRequest("/api/holidays/book",   { method: "POST", body: JSON.stringify(body) }),

  cancelHoliday: (holidayRequestId) =>
    apiRequest("/api/holidays/cancel", { method: "POST", body: JSON.stringify({ holidayRequestId }) }),

  // ── Costs ─────────────────────────────────────────────────────────────────
  costReports: (from, to, costType = "") => {
    const p = new URLSearchParams();
    if (from)     p.set("from",     from);
    if (to)       p.set("to",       to);
    if (costType) p.set("costType", costType);
    return apiRequest(`/api/costs/reports?${p.toString()}`);
  },

  costSummary: (from, to) => {
    const p = new URLSearchParams();
    if (from) p.set("from", from);
    if (to)   p.set("to",   to);
    return apiRequest(`/api/costs/summary?${p.toString()}`);
  },

  saveCostReport: (body) =>
    apiRequest("/api/costs/save",    { method: "POST", body: JSON.stringify(body) }),

  createCostReport: (body) =>
    apiRequest("/api/costs/reports/create", { method: "POST", body: JSON.stringify(body) }),

  updateCostReport: (body) =>
    apiRequest("/api/costs/reports/update", { method: "POST", body: JSON.stringify(body) }),

  deleteCostReport: (costReportId) =>
    apiRequest("/api/costs/reports/delete", { method: "POST", body: JSON.stringify({ costReportId }) }),

  costAccountCodes: (search = "") =>
    apiRequest(`/api/costs/account-codes${search ? `?search=${encodeURIComponent(search)}` : ""}`),

  costCentres: (search = "") =>
    apiRequest(`/api/costs/cost-centres${search ? `?search=${encodeURIComponent(search)}` : ""}`),

  // ── Dashboard ─────────────────────────────────────────────────────────────
  dashboardOverview: (from, to, userId = null, groupId = null) => {
    const p = new URLSearchParams({ from, to });
    if (userId)  p.set("userId",  userId);
    if (groupId) p.set("groupId", groupId);
    return apiRequest(`/api/dashboard/overview?${p.toString()}`);
  },

  dashboardPersonal: (userId) =>
    apiRequest(`/api/dashboard/personal/user/${encodeURIComponent(userId)}`),

  dashboardDepartment: () =>
    apiRequest("/api/dashboard/department"),

  supportBreakdown: (from, to, userId = null) => {
    const p = new URLSearchParams({ from, to });
    if (userId) p.set("userId", userId);
    return apiRequest(`/api/timesheets/support-breakdown?${p.toString()}`);
  }
};

// ── Global exports ────────────────────────────────────────────────────────────

window.API_BASE            = API_BASE;
window.apiState            = apiState;
window.setSession          = setSession;
window.getSessionUser      = getSessionUser;
window.getCurrentUserId    = getCurrentUserId;
window.getCurrentUserRoles = getCurrentUserRoles;
window.isAdmin             = isAdmin;
window.isManager           = isManager;
window.apiRequest          = apiRequest;
window.api                 = api;