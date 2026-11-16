// ============================================================
// FEATURE FLAGS — which switchable features the signed-in user has.
// Loaded once per page load (and on sign-in) from /api/me/features. Anything marked
// data-feature="Key" is hidden unless that feature is on. The API enforces the same flags,
// so hiding is only for tidiness.
// ============================================================

const featureState = { keys: new Set(), ready: null };

function loadFeatures() {
  featureState.ready = apiRequest("/api/me/features")
    .then(r => { featureState.keys = new Set(r?.features || []); })
    .catch(() => { featureState.keys = new Set(); })
    .then(applyFeatureVisibility);
  return featureState.ready;
}

// Waits for the first load, so a page opened straight away still gets the right answer
async function featuresReady() {
  if (!featureState.ready) await loadFeatures();
  else await featureState.ready;
}

function hasFeature(key) {
  return featureState.keys.has(key);
}

function applyFeatureVisibility() {
  document.querySelectorAll("[data-feature]").forEach(el => {
    el.classList.toggle("hidden", !hasFeature(el.dataset.feature));
  });
}

function featureNotEnabledHtml(featureName) {
  return `<div class="card fx-not-enabled">
    <h3>Not enabled — ask an admin</h3>
    <p>${featureName} isn't switched on for your account yet. An admin can turn it on under Admin › Feature access.</p>
  </div>`;
}

document.addEventListener("pd:login", async () => {
  await loadFeatures();
  // My Day is the landing page for anyone with My Tasks (and reloads if it was opened before sign-in)
  const active = document.querySelector(".nav-btn.active")?.dataset.page || "dashboard";
  if (active === "myDay" || (active === "dashboard" && hasFeature("MyTasks"))) navigateTo("myDay");
  else if (active === "meetings" && !meetingsModule.shown) navigateTo("meetings");   // it said "not enabled" before sign-in
  else if (active === "actions" && !actionsModule.shown) navigateTo("actions");
});

document.addEventListener("pd:logout", () => {
  featureState.keys = new Set();
  featureState.ready = null;
  applyFeatureVisibility();
});

window.hasFeature = hasFeature;
window.featuresReady = featuresReady;
