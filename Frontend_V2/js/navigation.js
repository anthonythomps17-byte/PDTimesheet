const pageMeta = {
  meetings: {
    title: "Meetings",
    subtitle: "Project and team meetings: minutes, decisions and actions."
  },
  actions: {
    title: "Actions",
    subtitle: "Every project's actions in one place: filter, chase, update and print them."
  },
  myDay: {
    title: "My Work",
    subtitle: "Your tasks for today, and your week planned out. Finish one and log its hours to your timesheet."
  },
  dashboard: {
    title: "Dashboard",
    subtitle: "Department overview and project/cost insights."
  },
  timesheets: {
    title: "Timesheets",
    subtitle: "Record project work, department support and extra hours."
  },
  holidays: {
    title: "Holiday Planner",
    subtitle: "Book annual leave and manage team availability."
  },
  costs: {
    title: "Cost Reporting",
    subtitle: "CAPEX, OPEX, suppliers, cost centres and internal orders."
  },
  projects: {
    title: "Projects",
    subtitle: "Project setup, budget control and financial dashboard."
  },
  teamOverview: {
    title: "Team Overview",
    subtitle: "Who's on which project, week by week, with logged time against the plan."
  },
  me: {
    title: "My Dashboard",
    subtitle: "Your projects, hours, leave and availability at a glance."
  },
  overtimeAdmin: {
    title: "Overtime Admin",
    subtitle: "Approve overtime, view submissions and team credit balances."
  },
  admin: {
    title: "Admin",
    subtitle: "API output, holiday groups, users and access configuration."
  }
};

// Costs, other people's hours and running the app. The API refuses these to anyone else
const MANAGER_PAGES = ["costs", "teamOverview", "overtimeAdmin", "admin"];

function navigateTo(pageName) {
  let page = pageName || "dashboard";
  if (MANAGER_PAGES.includes(page) && !isManager()) page = "dashboard";

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.page === page);
  });

  document.querySelectorAll(".page").forEach(section => {
    section.classList.toggle("active-page", section.id === `${page}Page`);
  });

  document.getElementById("pageTitle").textContent = pageMeta[page]?.title || page;
  document.getElementById("pageSubtitle").textContent = pageMeta[page]?.subtitle || "";

  // Lets pages drop page-only things (a selection bar, a side panel) when you leave them
  document.dispatchEvent(new CustomEvent("pd:page", { detail: page }));

  if (pageModules[page]?.load) {
    pageModules[page].load();
  }
}

function initialiseNavigation() {
  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.page));
  });

  document.getElementById("refreshCurrentPageBtn").addEventListener("click", () => {
    const active = document.querySelector(".nav-btn.active")?.dataset.page || "dashboard";
    navigateTo(active);
  });
}
