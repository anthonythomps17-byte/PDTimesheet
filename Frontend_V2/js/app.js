const pageModules = {
  myDay:      myDayModule,
  meetings:   meetingsModule,
  actions:    actionsModule,
  dashboard:  dashboardModule,
  timesheets: timesheetModule,
  holidays:   holidaysModule,
  costs:      costsModule,
  projects:   projectsModule,
  // My Dashboard, then the Claude access card under it (only with McpAccess)
  me:         { load: async () => { await meModule.load(); await claudeAccessModule.load(); } },
  teamOverview: teamOverviewModule,
  overtimeAdmin: overtimeAdminModule,
  admin:      adminModule
};

function showToast(message, type = "info") {
  const host  = document.getElementById("toastHost");
  const toast = document.createElement("div");
  toast.className   = `toast ${type}`;
  toast.textContent = message;
  host.appendChild(toast);
  setTimeout(() => toast.remove(), 3500);
}

async function checkApiHealth() {
  const pill = document.getElementById("apiStatusPill");
  try {
    await api.health();
    pill.textContent = "API online";
    pill.classList.add("ok");
    pill.classList.remove("error");
  } catch {
    pill.textContent = "API offline";
    pill.classList.add("error");
    pill.classList.remove("ok");
  }
}

async function loadManagerMessage() {
  try {
    const data = await apiRequest("/api/admin/manager-message").catch(() => null);
    const el   = document.getElementById("managerMessage");
    if (el && data?.message) {
      el.innerHTML = `Manager's message: <strong>${data.message}</strong>`;
    }
  } catch {}
}

// Start on the page named in the address (e.g. index.html#myDay, #meetings/12), else the dashboard.
// My Day users are moved to My Day once their features load (features.js).
function startPage() {
  const page = location.hash.replace(/^#/, "").split("/")[0];
  return pageModules[page] ? page : "dashboard";
}

document.addEventListener("DOMContentLoaded", async () => {
  initialiseAuth();
  initialiseNavigation();
  navigateTo(startPage());
  await checkApiHealth();
});

document.addEventListener("pd:login", async () => {
  await loadManagerMessage();
});