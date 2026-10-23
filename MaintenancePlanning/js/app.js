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

document.addEventListener("DOMContentLoaded", async () => {
  initialiseAuth();
  document.getElementById("refreshApiBtn").addEventListener("click", checkApiHealth);
  await checkApiHealth();
});
