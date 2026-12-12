import { ADMIN_EMAIL, auth, googleProvider, db, storage } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  addDoc,
  getDocs,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  ref,
  uploadBytes,
  getDownloadURL
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";

// Global State
let currentUser = null;
let currentUserData = null;
let allResources = [];
let allUsers = [];
let siteSettings = {
  allowSignups: true,
  maintenanceMode: false,
  autoLockPaid: true
};

const page = document.body.dataset.page || "home";

// Toast Helper
function showToast(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
}

// Escape HTML to prevent XSS
function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Check if current user is Super Admin
function isAdmin(user = currentUser) {
  return Boolean(user && user.email && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

// Load Site Settings
async function loadSiteSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "site"));
    if (snap.exists()) {
      siteSettings = { ...siteSettings, ...snap.data() };
    }
  } catch (err) {
    console.warn("Settings load skipped:", err.message);
  }
}

// Ensure user document exists in Firestore
async function syncUserProfile(user, displayName = "") {
  if (!user) return null;
  const userRef = doc(db, "users", user.uid);
  const snap = await getDoc(userRef);

  if (!snap.exists()) {
    const newData = {
      uid: user.uid,
      email: user.email,
      name: displayName || user.displayName || user.email.split("@")[0],
      tier: isAdmin(user) ? "paid" : "free",
      status: "active",
      createdAt: serverTimestamp()
    };
    await setDoc(userRef, newData);
    return newData;
  }
  return snap.data();
}

// Update Navbar Auth Actions
function renderNavbarAuth() {
  const container = document.getElementById("nav-auth-actions");
  if (!container) return;

  if (!currentUser) {
    container.innerHTML = `
      <a href="login.html" class="btn btn-ghost">Login</a>
      <a href="login.html?mode=signup" class="btn btn-gradient">Sign Up</a>
    `;
    return;
  }

  const adminBtn = isAdmin()
    ? `<a href="admin.html" class="btn btn-cyan btn-sm">Admin Panel</a>`
    : "";

  const tierLabel = isAdmin()
    ? "ADMIN"
    : (currentUserData?.tier || "free").toUpperCase();

  container.innerHTML = `
    ${adminBtn}
    <span class="badge ${tierLabel === "FREE" ? "badge-free" : "badge-paid"}">${tierLabel}</span>
    <button type="button" id="nav-logout-btn" class="btn btn-outline btn-sm">Logout</button>
  `;

  document.getElementById("nav-logout-btn")?.addEventListener("click", async () => {
    await signOut(auth);
    showToast("Logged out successfully.");
    window.location.href = "index.html";
  });
}

// Fetch All Resources from Firestore
async function loadResources() {
  try {
    const q = query(collection(db, "resources"), orderBy("createdAt", "desc"));
    const snap = await getDocs(q);
    allResources = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (err) {
    console.error("Failed to load resources:", err);
    allResources = [];
  }
}

// Handle Resource Download
window.handleResourceDownload = async function (resourceId) {
  const item = allResources.find((r) => r.id === resourceId);
  if (!item) return;

  if (siteSettings.maintenanceMode && !isAdmin()) {
    showToast("Downloads are paused during maintenance.");
    return;
  }

  if (currentUserData?.status === "banned" && !isAdmin()) {
    showToast("Your account access has been revoked.");
    return;
  }

  if (item.pricing === "paid" && siteSettings.autoLockPaid && !isAdmin()) {
    if (!currentUser) {
      showToast("Please login to access Paid resources.");
      setTimeout(() => (window.location.href = "login.html"), 900);
      return;
    }
    if (currentUserData?.tier !== "paid") {
      showToast("Paid User access required! Contact Admin to upgrade.");
      return;
    }
  }

  if (!item.downloadUrl) {
    showToast("Download file is not attached yet.");
    return;
  }

  try {
    await updateDoc(doc(db, "resources", resourceId), {
      downloads: increment(1)
    });
    item.downloads = (item.downloads || 0) + 1;
  } catch (err) {
    console.warn("Download counter update skipped:", err.message);
  }

  window.open(item.downloadUrl, "_blank", "noopener,noreferrer");
  showToast(`Downloading ${item.title}...`);
};

// Build Resource Card HTML
function createResourceCardHTML(item) {
  const thumb =
    item.thumbnailUrl ||
    "data:image/svg+xml;utf8," +
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="220"><rect width="100%" height="100%" fill="#0F172A"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#38BDF8" font-family="sans-serif" font-size="20" font-weight="bold">ANSH HOST</text></svg>`
      );

  const badgeClass = item.pricing === "paid" ? "badge-paid" : "badge-free";
  const badgeText = item.pricing === "paid" ? "PAID" : "FREE";
  const softwareList = (item.software || []).slice(0, 3).join(" / ") || "Minecraft";
  const versionTags = (item.versions || [])
    .slice(0, 4)
    .map((v) => `<span class="tag">${escapeHtml(v)}</span>`)
    .join("");
  const extraVersions =
    (item.versions || []).length > 4
      ? `<span class="tag">+${item.versions.length - 4}</span>`
      : "";

  const isLocked =
    item.pricing === "paid" &&
    siteSettings.autoLockPaid &&
    !isAdmin() &&
    currentUserData?.tier !== "paid";

  return `
    <article class="resource-card">
      <img src="${thumb}" alt="${escapeHtml(item.title)}" class="card-thumb" loading="lazy" />
      <div class="card-body">
        <div class="card-top">
          <h4 class="card-title">${escapeHtml(item.title)}</h4>
          <span class="badge ${badgeClass}">${badgeText}</span>
        </div>
        <div class="card-meta">${escapeHtml((item.type || "mod").toUpperCase())} • ${escapeHtml(softwareList)}</div>
        <p class="card-desc">${escapeHtml(item.description)}</p>
        <div class="card-tags">
          ${versionTags}${extraVersions}
        </div>
        <div class="card-footer">
          <span class="downloads-count">⬇ ${item.downloads || 0} downloads</span>
          <button
            type="button"
            class="btn ${isLocked ? "btn-outline" : "btn-cyan"} btn-sm"
            onclick="window.handleResourceDownload('${item.id}')"
          >
            ${isLocked ? "🔒 Paid Only" : "Download"}
          </button>
        </div>
      </div>
    </article>
  `;
}

// ==========================================
// 1. HOME PAGE LOGIC
// ==========================================
function initHomePage() {
  const grid = document.getElementById("home-resources-grid");
  const pillsContainer = document.getElementById("home-filter-pills");
  if (!grid || !pillsContainer) return;

  let activeFilter = "all";

  function renderHomeGrid() {
    const filtered = allResources.filter((item) => {
      if (activeFilter === "all") return true;
      if (activeFilter === "mod" || activeFilter === "plugin") return item.type === activeFilter;
      if (activeFilter === "free" || activeFilter === "paid") return item.pricing === activeFilter;
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📦</div>
          <h4>No Mods or Plugins Found</h4>
          <p>Resources will appear here automatically once published from the Admin Panel.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = filtered.map(createResourceCardHTML).join("");
  }

  pillsContainer.querySelectorAll(".pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      pillsContainer.querySelectorAll(".pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeFilter = btn.dataset.filter;
      renderHomeGrid();
    });
  });

  renderHomeGrid();
}

// ==========================================
// 2. MODS & PLUGINS CATALOG LOGIC
// ==========================================
function initCatalogPage(resourceType) {
  const grid = document.getElementById("catalog-resources-grid");
  const countEl = document.getElementById("catalog-count");
  const searchInput = document.getElementById("catalog-search");
  const sortSelect = document.getElementById("catalog-sort");
  const clearBtn = document.getElementById("clear-filters-btn");
  const pricingPills = document.getElementById("pricing-filter-pills");
  if (!grid) return;

  let selectedPricing = "all";

  function getCheckedValues(containerId) {
    return Array.from(document.querySelectorAll(`#${containerId} input:checked`)).map((i) => i.value);
  }

  function renderCatalog() {
    const search = (searchInput?.value || "").trim().toLowerCase();
    const sortBy = sortSelect?.value || "newest";
    const selectedSoftware = getCheckedValues("software-filters");
    const selectedVersions = getCheckedValues("version-filters");
    const selectedCategories = getCheckedValues("category-filters");

    let list = allResources.filter((item) => item.type === resourceType);

    if (selectedPricing !== "all") {
      list = list.filter((item) => item.pricing === selectedPricing);
    }
    if (search) {
      list = list.filter(
        (item) =>
          (item.title || "").toLowerCase().includes(search) ||
          (item.description || "").toLowerCase().includes(search)
      );
    }
    if (selectedSoftware.length > 0) {
      list = list.filter((item) => (item.software || []).some((s) => selectedSoftware.includes(s)));
    }
    if (selectedVersions.length > 0) {
      list = list.filter((item) => (item.versions || []).some((v) => selectedVersions.includes(v)));
    }
    if (selectedCategories.length > 0) {
      list = list.filter((item) => selectedCategories.includes(item.category));
    }

    if (sortBy === "downloads") {
      list.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
    } else if (sortBy === "title") {
      list.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    }

    const label = resourceType === "mod" ? "mods" : "plugins";
    if (countEl) countEl.textContent = `Showing ${list.length} ${label}`;

    if (list.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${resourceType === "mod" ? "🧩" : "🔌"}</div>
          <h4>No ${resourceType === "mod" ? "Mods" : "Plugins"} Found</h4>
          <p>Uploaded ${label} matching your filters will appear here.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = list.map(createResourceCardHTML).join("");
  }

  searchInput?.addEventListener("input", renderCatalog);
  sortSelect?.addEventListener("change", renderCatalog);

  pricingPills?.querySelectorAll(".pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      pricingPills.querySelectorAll(".pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      selectedPricing = btn.dataset.pricing;
      renderCatalog();
    });
  });

  document
    .querySelectorAll("#software-filters input, #version-filters input, #category-filters input")
    .forEach((cb) => cb.addEventListener("change", renderCatalog));

  clearBtn?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    selectedPricing = "all";
    pricingPills?.querySelectorAll(".pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.pricing === "all");
    });
    document
      .querySelectorAll("#software-filters input, #version-filters input, #category-filters input")
      .forEach((cb) => (cb.checked = false));
    renderCatalog();
  });

  renderCatalog();
}

// ==========================================
// 3. LOGIN / SIGN UP PAGE LOGIC
// ==========================================
function initLoginPage() {
  const tabLogin = document.getElementById("tab-login");
  const tabSignup = document.getElementById("tab-signup");
  const nameGroup = document.getElementById("name-group");
  const optionsRow = document.getElementById("auth-options-row");
  const submitBtn = document.getElementById("auth-submit-btn");
  const switchText = document.getElementById("auth-switch-text");
  const switchLink = document.getElementById("auth-switch-link");
  const authForm = document.getElementById("auth-form");
  const authMessage = document.getElementById("auth-message");
  const googleBtn = document.getElementById("google-auth-btn");
  const forgotBtn = document.getElementById("forgot-password-btn");
  const togglePass = document.getElementById("toggle-password");
  const passInput = document.getElementById("auth-password");

  let mode = new URLSearchParams(window.location.search).get("mode") === "signup" ? "signup" : "login";

  function setMode(newMode) {
    mode = newMode;
    tabLogin?.classList.toggle("active", mode === "login");
    tabSignup?.classList.toggle("active", mode === "signup");
    nameGroup?.classList.toggle("hidden", mode === "login");
    optionsRow?.classList.toggle("hidden", mode === "signup");
    if (submitBtn) submitBtn.textContent = mode === "login" ? "Sign In →" : "Create Free Account →";
    if (switchText) switchText.textContent = mode === "login" ? "New here?" : "Already have an account?";
    if (switchLink) switchLink.textContent = mode === "login" ? "Create a free account" : "Sign In";
    if (authMessage) authMessage.textContent = "";
  }

  tabLogin?.addEventListener("click", () => setMode("login"));
  tabSignup?.addEventListener("click", () => setMode("signup"));
  switchLink?.addEventListener("click", (e) => {
    e.preventDefault();
    setMode(mode === "login" ? "signup" : "login");
  });

  togglePass?.addEventListener("click", () => {
    if (passInput) {
      passInput.type = passInput.type === "password" ? "text" : "password";
    }
  });

  googleBtn?.addEventListener("click", async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      await syncUserProfile(result.user);
      showToast("Signed in with Google!");
      window.location.href = isAdmin(result.user) ? "admin.html" : "index.html";
    } catch (err) {
      if (authMessage) {
        authMessage.style.color = "#FCA5A5";
        authMessage.textContent = err.message;
      }
    }
  });

  forgotBtn?.addEventListener("click", async () => {
    const email = document.getElementById("auth-email")?.value.trim() || "";
    if (!email) {
      if (authMessage) {
        authMessage.style.color = "#FCA5A5";
        authMessage.textContent = "Enter your email address first to reset password.";
      }
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      if (authMessage) {
        authMessage.style.color = "#34D399";
        authMessage.textContent = "Password reset link sent to your email!";
      }
    } catch (err) {
      if (authMessage) {
        authMessage.style.color = "#FCA5A5";
        authMessage.textContent = err.message;
      }
    }
  });

  authForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("auth-email")?.value.trim() || "";
    const password = passInput?.value || "";
    const username = document.getElementById("auth-name")?.value.trim() || "";

    if (mode === "signup" && !siteSettings.allowSignups) {
      if (authMessage) {
        authMessage.style.color = "#FCA5A5";
        authMessage.textContent = "New signups are currently disabled by Admin.";
      }
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    if (authMessage) authMessage.textContent = "";

    try {
      let cred;
      if (mode === "signup") {
        cred = await createUserWithEmailAndPassword(auth, email, password);
        await syncUserProfile(cred.user, username);
        showToast("Account created successfully!");
      } else {
        cred = await signInWithEmailAndPassword(auth, email, password);
        await syncUserProfile(cred.user);
        showToast("Welcome back!");
      }
      window.location.href = isAdmin(cred.user) ? "admin.html" : "index.html";
    } catch (err) {
      if (authMessage) {
        authMessage.style.color = "#FCA5A5";
        authMessage.textContent = err.message.replace("Firebase: ", "");
      }
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  setMode(mode);
}

// ==========================================
// 4. ADMIN PANEL LOGIC (Locked to sakharepurva83@gmail.com)
// ==========================================
function compressImageToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const maxW = 640;
        const scale = Math.min(1, maxW / img.width);
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function initAdminPage() {
  const lockScreen = document.getElementById("admin-lock-screen");
  const lockMsg = document.getElementById("admin-lock-message");
  const dashboard = document.getElementById("admin-dashboard");

  if (!currentUser || !isAdmin()) {
    dashboard?.classList.add("hidden");
    lockScreen?.classList.remove("hidden");
    if (currentUser && !isAdmin() && lockMsg) {
      lockMsg.innerHTML = `Access denied for <strong>${escapeHtml(currentUser.email)}</strong>. Only <strong>${ADMIN_EMAIL}</strong> can open the Admin Panel.`;
    }
    return;
  }

  lockScreen?.classList.add("hidden");
  dashboard?.classList.remove("hidden");

  // Sidebar Tabs
  const navBtns = document.querySelectorAll("[data-admin-tab]");
  const panels = document.querySelectorAll(".admin-tab-panel");
  const pageTitle = document.getElementById("admin-page-title");
  const titles = {
    upload: "Resource Management & Controls",
    uploads: "My Uploads",
    users: "User Management & Access Control",
    settings: "Site Settings"
  };

  navBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.adminTab;
      navBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      panels.forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${tab}`));
      if (pageTitle) pageTitle.textContent = titles[tab] || "Admin Panel";
    });
  });

  // Logout
  document.getElementById("admin-logout-btn")?.addEventListener("click", async () => {
    await signOut(auth);
    window.location.href = "index.html";
  });

  // Form Toggles & Chips
  let uploadType = "mod";
  let uploadPricing = "free";
  const selectedVersions = new Set();

  document.querySelectorAll("#upload-type-toggle .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#upload-type-toggle .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      uploadType = btn.dataset.value || "mod";
    });
  });

  document.querySelectorAll("#upload-pricing-toggle .pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#upload-pricing-toggle .pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      uploadPricing = btn.dataset.value || "free";
    });
  });

  document.querySelectorAll("#admin-version-chips .chip, #admin-version-chips .pill").forEach((chip) => {
    chip.addEventListener("click", () => {
      const val = chip.dataset.version || chip.dataset.value || chip.textContent.trim();
      if (!val) return;
      if (selectedVersions.has(val)) {
        selectedVersions.delete(val);
        chip.classList.remove("active");
      } else {
        selectedVersions.add(val);
        chip.classList.add("active");
      }
    });
  });

  // Render Uploads Table / List
  function renderUploadsList() {
    const container = document.getElementById("admin-uploads-list");
    if (!container) return;

    if (allResources.length === 0) {
      container.innerHTML = `<p class="muted">No resources uploaded yet.</p>`;
      return;
    }

    container.innerHTML = allResources
      .map(
        (item) => `
      <div class="admin-list-item">
        <div>
          <strong>${escapeHtml(item.title)}</strong>
          <div class="card-meta">${escapeHtml((item.type || "mod").toUpperCase())} • ${escapeHtml((item.pricing || "free").toUpperCase())} • ⬇ ${item.downloads || 0}</div>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-delete-resource="${item.id}">Delete</button>
      </div>
    `
      )
      .join("");

    container.querySelectorAll("[data-delete-resource]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.deleteResource;
        try {
          await deleteDoc(doc(db, "resources", id));
          allResources = allResources.filter((r) => r.id !== id);
          renderUploadsList();
          showToast("Resource deleted.");
        } catch (err) {
          showToast("Failed to delete: " + err.message);
        }
      });
    });
  }

  // Publish Resource Form
  const uploadForm = document.getElementById("admin-upload-form");
  uploadForm?.addEventListener("submit", async (e) => {
    e.preventDefault();

    const title = document.getElementById("resource-title")?.value.trim() || "";
    const description = document.getElementById("resource-description")?.value.trim() || "";
    const category = document.getElementById("resource-category")?.value || "General";
    const downloadUrlInput = document.getElementById("resource-download-url")?.value.trim() || "";
    const fileInput = document.getElementById("resource-file");
    const thumbInput = document.getElementById("resource-thumbnail");
    const submitBtn = uploadForm.querySelector("button[type='submit']");

    const software = Array.from(document.querySelectorAll("#admin-software-checks input:checked")).map(
      (i) => i.value
    );

    if (!title || !description) {
      showToast("Please enter title and description.");
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    showToast("Publishing resource...");

    try {
      let downloadUrl = downloadUrlInput;
      const jarFile = fileInput?.files?.[0];
      if (jarFile) {
        const storageRef = ref(storage, `resources/${Date.now()}_${jarFile.name}`);
        await uploadBytes(storageRef, jarFile);
        downloadUrl = await getDownloadURL(storageRef);
      }

      let thumbnailUrl = "";
      const thumbFile = thumbInput?.files?.[0];
      if (thumbFile) {
        thumbnailUrl = await compressImageToDataUrl(thumbFile);
      }

      const newDoc = {
        title,
        description,
        type: uploadType,
        pricing: uploadPricing,
        category,
        software,
        versions: Array.from(selectedVersions),
        downloadUrl,
        thumbnailUrl,
        downloads: 0,
        createdAt: serverTimestamp()
      };

      const docRef = await addDoc(collection(db, "resources"), newDoc);
      allResources.unshift({ id: docRef.id, ...newDoc });

      uploadForm.reset();
      selectedVersions.clear();
      document
        .querySelectorAll("#admin-version-chips .chip.active, #admin-version-chips .pill.active")
        .forEach((c) => c.classList.remove("active"));

      renderUploadsList();
      showToast("Resource published successfully!");
    } catch (err) {
      console.error("Upload failed:", err);
      showToast("Error: " + err.message);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  // Users Management
  async function loadAndRenderUsers() {
    const listEl = document.getElementById("admin-users-list");
    if (!listEl) return;

    try {
      const snap = await getDocs(collection(db, "users"));
      allUsers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (err) {
      console.warn("Users load failed:", err.message);
      listEl.innerHTML = `<p class="muted">Could not load users.</p>`;
      return;
    }

    if (allUsers.length === 0) {
      listEl.innerHTML = `<p class="muted">No users found yet.</p>`;
      return;
    }

    listEl.innerHTML = allUsers
      .map((u) => {
        const currentTier = u.tier || "free";
        const currentStatus = u.status || "active";
        return `
        <div class="admin-list-item">
          <div>
            <strong>${escapeHtml(u.name || u.email)}</strong>
            <div class="card-meta">${escapeHtml(u.email)} • Tier: ${escapeHtml(currentTier.toUpperCase())} • ${escapeHtml(currentStatus)}</div>
          </div>
          <div class="admin-actions">
            <button type="button" class="btn btn-sm btn-outline" data-toggle-tier="${u.id}" data-tier="${currentTier}">
              Set ${currentTier === "paid" ? "Free" : "Paid"}
            </button>
            <button type="button" class="btn btn-sm btn-outline" data-toggle-ban="${u.id}" data-status="${currentStatus}">
              ${currentStatus === "banned" ? "Unban" : "Ban"}
            </button>
          </div>
        </div>
      `;
      })
      .join("");

    listEl.querySelectorAll("[data-toggle-tier]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.toggleTier;
        const nextTier = btn.dataset.tier === "paid" ? "free" : "paid";
        await updateDoc(doc(db, "users", uid), { tier: nextTier });
        showToast(`User tier set to ${nextTier.toUpperCase()}`);
        loadAndRenderUsers();
      });
    });

    listEl.querySelectorAll("[data-toggle-ban]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.toggleBan;
        const nextStatus = btn.dataset.status === "banned" ? "active" : "banned";
        await updateDoc(doc(db, "users", uid), { status: nextStatus });
        showToast(`User status set to ${nextStatus}`);
        loadAndRenderUsers();
      });
    });
  }

  // Site Settings Form
  const allowSignupsEl = document.getElementById("setting-allow-signups");
  const maintenanceEl = document.getElementById("setting-maintenance-mode");
  const autoLockPaidEl = document.getElementById("setting-auto-lock-paid");

  if (allowSignupsEl) allowSignupsEl.checked = Boolean(siteSettings.allowSignups);
  if (maintenanceEl) maintenanceEl.checked = Boolean(siteSettings.maintenanceMode);
  if (autoLockPaidEl) autoLockPaidEl.checked = Boolean(siteSettings.autoLockPaid);

  document.getElementById("admin-settings-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const updated = {
      allowSignups: Boolean(allowSignupsEl?.checked),
      maintenanceMode: Boolean(maintenanceEl?.checked),
      autoLockPaid: Boolean(autoLockPaidEl?.checked)
    };
    try {
      await setDoc(doc(db, "settings", "site"), updated, { merge: true });
      siteSettings = { ...siteSettings, ...updated };
      showToast("Site settings saved!");
    } catch (err) {
      showToast("Failed to save settings: " + err.message);
    }
  });

  renderUploadsList();
  loadAndRenderUsers();
}

// ==========================================
// MAIN ENTRY POINT
// ==========================================
onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  await loadSiteSettings();

  if (user) {
    currentUserData = await syncUserProfile(user);
  } else {
    currentUserData = null;
  }

  if (siteSettings.maintenanceMode && !isAdmin() && page !== "admin") {
    const mainEl = document.querySelector("main") || document.body;
    mainEl.innerHTML = `
      <div class="empty-state" style="padding: 64px 20px;">
        <div class="empty-state-icon">🛠️</div>
        <h4>Site Under Maintenance</h4>
        <p>Ansh Host is temporarily undergoing maintenance. Please check back shortly.</p>
      </div>
    `;
    renderNavbarAuth();
    return;
  }

  renderNavbarAuth();
  await loadResources();

  if (page === "home") {
    initHomePage();
  } else if (page === "mods") {
    initCatalogPage("mod");
  } else if (page === "plugins") {
    initCatalogPage("plugin");
  } else if (page === "login") {
    initLoginPage();
  } else if (page === "admin") {
    await initAdminPage();
  }
});
