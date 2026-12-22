// Same API as the Process Development app, so users sign in with their PD
// username and password. The session uses the same storage keys as PD, so if
// both sites are served from the same host a PD sign-in carries over.
// A copy opened from this PC (localhost) uses the API on this PC, so a test copy never reaches the live
// server. Set window.PD_API_BASE before this script to use another address.
const API_BASE = window.PD_API_BASE ||
  (["localhost", "127.0.0.1"].includes(location.hostname) ? "http://localhost:5088" : "http://192.168.3.240:5088");

const apiState = {
  token: localStorage.getItem("pd_token") || "",
  user:  JSON.parse(localStorage.getItem("pd_user") || "null")
};

function setSession(token, user) {
  apiState.token = token || "";
  apiState.user  = user  || null;

  // PD also writes the older "token" / "currentUser" keys; keep them in step.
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

// ── Core request ──────────────────────────────────────────────────────────────

async function apiRequest(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {})
  };

  if (apiState.token) {
    headers.Authorization = `Bearer ${apiState.token}`;
  }

  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });

  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    const message =
      data?.message || data?.error || data?.detail || data?.title ||
      (typeof data === "string" ? data : "") ||
      `${options.method || "GET"} failed: ${path}`;
    const error = new Error(message);
    error.status = response.status;   // e.g. 409 = "short of labour, book anyway?"
    error.data = data;
    throw error;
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

  // ── Maintenance planning (/api/mnt) ───────────────────────────────────────
  mntMeta: () => apiRequest("/api/mnt/meta"),
  mntGet:  path => apiRequest(`/api/mnt${path}`),
  mntPost: (path, body) => apiRequest(`/api/mnt${path}`, { method: "POST", body: JSON.stringify(body ?? {}) }),
  mntPut:  (path, body) => apiRequest(`/api/mnt${path}`, { method: "PUT", body: JSON.stringify(body ?? {}) }),
  mntDel:  path => apiRequest(`/api/mnt${path}`, { method: "DELETE" })
};
