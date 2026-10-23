const pageModules = {
  runHours:    runHoursModule,
  due:         dueModule,
  plan:        planBoardModule,
  complete:    completeModule,
  labour:      labourModule,
  manualHours: manualHoursModule,
  reports:     reportsModule,
  rules:       rulesModule,
  setup:       setupModule
};

const pageMeta = {
  home: {
    title: "Home",
    subtitle: "Maintenance and planning overview."
  },
  runHours: {
    title: "Run Hours",
    subtitle: "Machine run hours from SCADA, updated hourly."
  },
  due: {
    title: "Due list",
    subtitle: "Every machine and task: how much of its interval is used and when it's due."
  },
  plan: {
    title: "Plan board",
    subtitle: "Planned maintenance by day, with Mech and Elec labour against what's available."
  },
  complete: {
    title: "Complete",
    subtitle: "Work through a planned job's checklist and sign it off."
  },
  labour: {
    title: "Labour",
    subtitle: "Who's in, who's off, and the hours available for planned maintenance."
  },
  manualHours: {
    title: "Manual hours",
    subtitle: "Meter readings for machines that aren't on SCADA."
  },
  reports: {
    title: "Reports",
    subtitle: "Schedule adherence, and the weekly plan as a PDF."
  },
  rules: {
    title: "Rules",
    subtitle: "Which days machines may come down for maintenance, and how many at once."
  },
  setup: {
    title: "Setup",
    subtitle: "Departments, machines, the task library, people, shift patterns and settings."
  }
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

// params are passed to the page's load(), e.g. navigateTo("plan", { week: "2026-44" })
function navigateTo(pageName, params) {
  const page = pageName || "home";

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.page === page);
  });

  document.querySelectorAll(".page").forEach(section => {
    section.classList.toggle("active-page", section.id === `${page}Page`);
  });

  document.getElementById("pageTitle").textContent    = pageMeta[page]?.title || page;
  document.getElementById("pageSubtitle").textContent = pageMeta[page]?.subtitle || "";

  if (pageModules[page]?.load) {
    pageModules[page].load(params);
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  initialiseAuth();

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.page));
  });

  document.getElementById("refreshCurrentPageBtn").addEventListener("click", () => {
    checkApiHealth();
    navigateTo(document.querySelector(".nav-btn.active")?.dataset.page);
  });

  await checkApiHealth();
});
