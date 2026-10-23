const pageModules = {
  runHours: runHoursModule
};

const pageMeta = {
  home: {
    title: "Home",
    subtitle: "Maintenance and planning overview."
  },
  runHours: {
    title: "Run Hours",
    subtitle: "Machine run hours from SCADA, updated hourly."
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

function navigateTo(pageName) {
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
    pageModules[page].load();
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
