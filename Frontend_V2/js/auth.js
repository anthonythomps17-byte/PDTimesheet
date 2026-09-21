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

  // Overtime Admin tab is for managers/admins only. (Shift engineers use the
  // standalone overtime.html page and don't sign in to the main platform.)
  function applyNavVisibility() {
    const canManage = (window.isManager && window.isManager()) || (window.isAdmin && window.isAdmin());
    const btn = document.querySelector('.nav-btn[data-page="overtimeAdmin"]');
    if (btn) btn.style.display = canManage ? "" : "none";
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

  logoutBtn.addEventListener("click", () => {
    setSessionSafe("", null);
    showLogin();
    document.dispatchEvent(new CustomEvent("pd:logout"));
  });

  const state = apiStateRef();

  if (state.token && state.user) {
    showApp();
    // Delay slightly so app.js listener is registered first
    setTimeout(() => document.dispatchEvent(new CustomEvent("pd:login")), 100);
  } else {
    showLogin();
  }
}
