function initialiseAuth() {
  const loginView    = document.getElementById("loginView");
  const appShell     = document.getElementById("appShell");
  const loginForm    = document.getElementById("loginForm");
  const loginMessage = document.getElementById("loginMessage");
  const signedInUser = document.getElementById("signedInUser");
  const logoutBtn    = document.getElementById("logoutBtn");

  function showApp() {
    const user = getSessionUser();
    loginView.classList.add("hidden");
    appShell.classList.remove("hidden");
    signedInUser.textContent =
      user?.fullName || user?.FullName || user?.username || user?.Username || "Signed in";
    navigateTo("home");
  }

  function showLogin() {
    appShell.classList.add("hidden");
    loginView.classList.remove("hidden");
    signedInUser.textContent = "Not signed in";
  }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginMessage.textContent = "";

    try {
      const result = await api.login(
        document.getElementById("loginUsername").value.trim(),
        document.getElementById("loginPassword").value
      );

      setSession(result.token, result.user);
      mntMeta.invalidate();
      mntFilters.reset();
      showToast("Signed in successfully.", "success");
      showApp();
    } catch (error) {
      loginMessage.textContent = error.message;
      showToast(error.message, "error");
    }
  });

  logoutBtn.addEventListener("click", () => {
    setSession("", null);
    mntMeta.invalidate();
    mntFilters.reset();
    showLogin();
  });

  if (apiState.token && apiState.user) {
    showApp();
  } else {
    showLogin();
  }
}
