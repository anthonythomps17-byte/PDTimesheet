const pageModules = {
  dashboard:  dashboardModule,
  timesheets: timesheetModule,
  holidays:   holidaysModule,
  costs:      costsModule,
  projects:   projectsModule,
  me:         meModule,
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

document.addEventListener("DOMContentLoaded", async () => {
  initialiseAuth();
  initialiseNavigation();
  await checkApiHealth();
  navigateTo("dashboard");
});

document.addEventListener("pd:login", async () => {
  await loadManagerMessage();
});