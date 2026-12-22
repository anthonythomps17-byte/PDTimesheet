function initialiseAuth() {
  const loginView = document.getElementById("loginView");
  const appShell = document.getElementById("appShell");
  const loginForm = document.getElementById("loginForm");
  const loginMessage = document.getElementById("loginMessage");
  const signedInUser = document.getElementById("signedInUser");
  const logoutBtn = document.getElementById("logoutBtn");

  function apiRef() {
    return window.api;
  }

  function apiStateRef() {
    return window.apiState || { token: "", user: null };
  }

  function getSessionUserSafe() {
    if (window.getSessionUser) return window.getSessionUser();
    return apiStateRef().user || null;
  }

  function setSessionSafe(token, user) {
    if (window.setSession) {
      window.setSession(token, user);
      return;
    }

    const state = apiStateRef();
    state.token = token || "";
    state.user = user || null;

    if (token) {
      localStorage.setItem("pd_token", token);
      localStorage.setItem("token", token);
    } else {
      localStorage.removeItem("pd_token");
      localStorage.removeItem("token");
    }

    if (user) {
      localStorage.setItem("pd_user", JSON.stringify(user));
      localStorage.setItem("currentUser", JSON.stringify(user));
    } else {
      localStorage.removeItem("pd_user");
      localStorage.removeItem("currentUser");
    }
  }

  function showApp() {
    const user = getSessionUserSafe();
    loginView.classList.add("hidden");
    appShell.classList.remove("hidden");
    signedInUser.textContent =
      user?.fullName ||
      user?.FullName ||
      user?.username ||
      user?.Username ||
      "Signed in";
    applyNavVisibility();
  }

  // Costs, other people's hours and the admin pages are for managers and admins only; the API enforces it.
  // (Shift engineers use the standalone overtime.html page and don't sign in to the main platform.)
  function applyNavVisibility() {
    const canManage = isManager();
    MANAGER_PAGES.forEach(page => {
      const btn = document.querySelector(`.nav-btn[data-page="${page}"]`);
      if (btn) btn.style.display = canManage ? "" : "none";
    });
    document.body.classList.toggle("no-costs", !canManage);
  }

  function showLogin() {
    appShell.classList.add("hidden");
    loginView.classList.remove("hidden");
    signedInUser.textContent = "Not signed in";
  }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginMessage.textContent = "";

    const api = apiRef();

    if (!api) {
      loginMessage.textContent = "API module not loaded. Check index.html script order.";
      showToast("API module not loaded. Check script order.", "error");
      return;
    }

    try {
      const result = await api.login(
        document.getElementById("loginUsername").value.trim(),
        document.getElementById("loginPassword").value
      );

      setSessionSafe(result.token, result.user);
      showToast("Signed in successfully.", "success");
      showApp();
      navigateTo("dashboard");
      document.dispatchEvent(new CustomEvent("pd:login"));
    } catch (error) {
      loginMessage.textContent = error.message;
      showToast(error.message, "error");
    }
  });

  document.addEventListener("pd:expired", () => {
    if (!apiStateRef().token) return;   // several requests can come back at once
    setSessionSafe("", null);
    showLogin();
    loginMessage.textContent = "Your sign-in has ended. Please sign in again.";
    document.dispatchEvent(new CustomEvent("pd:logout"));
  });

  logoutBtn.addEventListener("click", () => {
    setSessionSafe("", null);
    showLogin();
    document.dispatchEvent(new CustomEvent("pd:logout"));
  });

  // Roles are saved in the browser at sign-in. Reload them from the server so a role
  // given or taken away in Admin applies on the next page load, not the next sign-in.
  // If the server can't be reached, the saved session is kept as it was.
  async function refreshSessionUser() {
    const api = apiRef();
    if (!api?.me) return;
    try {
      const fresh = await api.me();
      if (!fresh) return;
      setSessionSafe(apiStateRef().token, { ...(getSessionUserSafe() || {}), ...fresh });
      showApp();
      const open = document.querySelector(".nav-btn.active")?.dataset.page;
      if (MANAGER_PAGES.includes(open) && !isManager()) navigateTo("dashboard");
    } catch {
      /* keep the saved session */
    }
  }

  const state = apiStateRef();

  if (state.token && state.user) {
    showApp();
    // Wait for the fresh roles before pages load, and at least briefly so the
    // app.js listener is registered first.
    Promise.all([refreshSessionUser(), new Promise(r => setTimeout(r, 100))])
      .finally(() => document.dispatchEvent(new CustomEvent("pd:login")));
  } else {
    showLogin();
  }
}
