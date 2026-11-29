const API_BASE_URL = "https://marketplace-api-production-153a0a25.up.railway.app";

const storage = {
  token: "marketplace_access_token",
  userId: "marketplace_user_id",
  username: "marketplace_username",
};

const state = {
  page: 1,
  pageSize: 20,
  hasNext: false,
  isLoading: false,
  loadedCount: 0,
  tag: "",
  activeTab: "goods",
};

const elements = {
  loadingBar: document.querySelector("#loading-bar"),
  brandHome: document.querySelector("#brand-home"),
  avatarTrigger: document.querySelector("#avatar-trigger"),
  avatarCircle: document.querySelector("#avatar-circle"),
  avatarLabel: document.querySelector("#avatar-label"),
  accountPopover: document.querySelector("#account-popover"),
  popoverAvatar: document.querySelector("#popover-avatar"),
  popoverName: document.querySelector("#popover-name"),
  popoverSub: document.querySelector("#popover-sub"),
  popoverLogoutWrap: document.querySelector("#popover-logout-wrap"),
  goodsGrid: document.querySelector("#goods-grid"),
  favoritesGrid: document.querySelector("#favorites-grid"),
  transactionsList: document.querySelector("#transactions-list"),
  conversationList: document.querySelector("#conversation-list"),
  scrollSentinel: document.querySelector("#scroll-sentinel"),
  sortDropdown: document.querySelector("#sort-dropdown"),
  sortTrigger: document.querySelector("#sort-trigger"),
  sortLabel: document.querySelector("#sort-label"),
  sortInput: document.querySelector("#sort"),
  minPrice: document.querySelector("#min-price"),
  maxPrice: document.querySelector("#max-price"),
  toast: document.querySelector("#toast"),
};

function getToken() {
  return localStorage.getItem(storage.token);
}

function setLoadingBar(active) {
  if (!elements.loadingBar) return;
  elements.loadingBar.classList.toggle("is-active", active);
}

function setSession(token, userId, username = "") {
  if (token) {
    localStorage.setItem(storage.token, token);
  } else {
    localStorage.removeItem(storage.token);
  }

  if (userId) {
    localStorage.setItem(storage.userId, String(userId));
  } else {
    localStorage.removeItem(storage.userId);
  }

  if (username) {
    localStorage.setItem(storage.username, username);
  } else if (!token) {
    localStorage.removeItem(storage.username);
  }

  updateSessionState();
}

function updateSessionState() {
  const loggedIn = Boolean(getToken());
  const userId = localStorage.getItem(storage.userId);
  const username = localStorage.getItem(storage.username) || (userId ? `會員 #${userId}` : "");
  const initial = loggedIn ? (username.trim().charAt(0).toUpperCase() || "會") : "登";

  const sessionEl = document.querySelector("#session-state");
  if (sessionEl) {
    sessionEl.textContent = loggedIn ? `已登入（${username}）` : "目前未登入";
    sessionEl.classList.toggle("is-authenticated", loggedIn);
  }

  elements.avatarCircle.textContent = initial;
  elements.avatarCircle.classList.toggle("is-guest", !loggedIn);
  elements.avatarLabel.textContent = loggedIn ? username : "登入";

  elements.popoverAvatar.textContent = loggedIn ? initial : "訪";
  elements.popoverAvatar.classList.toggle("is-guest", !loggedIn);
  elements.popoverName.textContent = loggedIn ? username : "訪客模式";
  elements.popoverSub.textContent = loggedIn ? `使用者 ID：${userId || "—"}` : "登入以刊登、收藏與聯絡賣家";
  elements.popoverLogoutWrap.hidden = !loggedIn;
}

function showToast(message, isError = false) {
  elements.toast.textContent = message;
  elements.toast.className = `toast show${isError ? " error" : ""}`;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    elements.toast.className = "toast";
  }, 3000);
}

function formatError(payload, status) {
  if (typeof payload.detail === "string") return payload.detail;
  if (Array.isArray(payload.detail)) {
    return payload.detail.map((item) => item.msg).join("；");
  }
  return `請求失敗（HTTP ${status}）`;
}

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (getToken()) {
    headers.set("Authorization", `Bearer ${getToken()}`);
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (error) {
    throw new Error(`無法連線到伺服器：${error.message}`);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(formatError(payload, response.status));
  }
  return payload;
}

/* --- 非負數價格防呆：禁止負號與科學記號，並自動歸零修正 --- */
function bindNonNegativeInput(input) {
  if (!input) return;
  input.addEventListener("keydown", (event) => {
    if (["-", "+", "e", "E"].includes(event.key)) {
      event.preventDefault();
    }
  });
  input.addEventListener("input", () => {
    if (input.value === "") return;
    const numeric = Number(input.value);
    if (Number.isNaN(numeric) || numeric < 0) {
      input.value = "0";
    }
  });
}

bindNonNegativeInput(elements.minPrice);
bindNonNegativeInput(elements.maxPrice);
bindNonNegativeInput(document.querySelector('#publish-form input[name="price"]'));
bindNonNegativeInput(document.querySelector('#publish-form input[name="quantity"]'));

/* --- 頭像收合選單與頁面切換 --- */
function closeAccountPopover() {
  elements.accountPopover.classList.remove("is-open");
  elements.avatarTrigger.setAttribute("aria-expanded", "false");
}

function toggleAccountPopover() {
  const willOpen = !elements.accountPopover.classList.contains("is-open");
  elements.accountPopover.classList.toggle("is-open", willOpen);
  elements.avatarTrigger.setAttribute("aria-expanded", String(willOpen));
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".tab-content").forEach((section) => {
    section.classList.toggle("active", section.id === tabName);
  });
  document.querySelectorAll(".account-menu-item[data-tab]").forEach((item) => {
    item.classList.toggle("active", item.dataset.tab === tabName);
  });
  closeAccountPopover();

  if (tabName === "favorites" && getToken()) {
    loadFavorites();
  } else if (tabName === "transactions" && getToken()) {
    loadTransactions();
  }
}

elements.avatarTrigger.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleAccountPopover();
});

elements.brandHome.addEventListener("click", () => switchTab("goods"));

document.querySelectorAll(".account-menu-item[data-tab]").forEach((item) => {
  item.addEventListener("click", () => switchTab(item.dataset.tab));
});

document.querySelectorAll("[data-back-home]").forEach((btn) => {
  btn.addEventListener("click", () => switchTab("goods"));
});

/* --- 自訂綠色互動文字排序下拉選單 --- */
function closeSortMenu() {
  elements.sortDropdown.classList.remove("is-open");
  elements.sortTrigger.setAttribute("aria-expanded", "false");
}

elements.sortTrigger.addEventListener("click", (event) => {
  event.stopPropagation();
  const willOpen = !elements.sortDropdown.classList.contains("is-open");
  elements.sortDropdown.classList.toggle("is-open", willOpen);
  elements.sortTrigger.setAttribute("aria-expanded", String(willOpen));
});

document.querySelectorAll(".sort-option").forEach((option) => {
  option.addEventListener("click", () => {
    const value = option.dataset.value;
    elements.sortInput.value = value;
    elements.sortLabel.textContent = option.textContent.trim();
    document.querySelectorAll(".sort-option").forEach((item) => {
      const selected = item === option;
      item.classList.toggle("is-selected", selected);
      item.setAttribute("aria-selected", String(selected));
    });
    closeSortMenu();
    state.page = 1;
    loadGoods();
  });
});

document.addEventListener("click", (event) => {
  if (!elements.accountPopover.contains(event.target) && !elements.avatarTrigger.contains(event.target)) {
    closeAccountPopover();
  }
  if (!elements.sortDropdown.contains(event.target)) {
    closeSortMenu();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeAccountPopover();
    closeSortMenu();
  }
});

/* --- 骨架屏與商品卡片渲染 --- */
function renderSkeletons(container, count = 6) {
  container.replaceChildren();
  for (let i = 0; i < count; i += 1) {
    const skel = document.createElement("div");
    skel.className = "skeleton-card";
    skel.innerHTML = `
      <div class="skeleton skeleton-media"></div>
      <div class="skeleton-body">
        <div class="skeleton skeleton-line title"></div>
        <div class="skeleton skeleton-line price"></div>
        <div class="skeleton skeleton-line short"></div>
        <div class="skeleton skeleton-btn"></div>
      </div>
    `;
    container.append(skel);
  }
}

function updateScrollSentinel(mode) {
  if (!elements.scrollSentinel) return;
  if (mode === "loading") {
    elements.scrollSentinel.innerHTML = `
      <div class="feed-status">
        <span class="loading-dots" aria-hidden="true"><span></span><span></span><span></span></span>
        <span>載入更多商品中…</span>
      </div>
    `;
  } else if (mode === "end" && state.loadedCount > 0) {
    elements.scrollSentinel.innerHTML = `<div class="feed-end">已經滑到底了 · 共顯示 ${state.loadedCount} 件推薦商品</div>`;
  } else {
    elements.scrollSentinel.replaceChildren();
  }
}

function renderGoods(container, goods, allowFavoriteActions = true, append = false) {
  if (!append) {
    container.replaceChildren();
  }

  if (!append && !goods.length) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "目前沒有符合條件的商品";
    container.append(empty);
    return;
  }

  for (const good of goods) {
    const card = document.createElement("article");
    card.className = "good-card";

    if (good.image_urls && good.image_urls.length) {
      const image = document.createElement("img");
      image.src = good.image_urls[0];
      image.alt = good.name;
      image.loading = "lazy";
      card.append(image);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "placeholder";
      placeholder.textContent = "無商品圖片";
      card.append(placeholder);
    }

    const body = document.createElement("div");
    body.className = "good-card-body";
    body.innerHTML = `
      <h3></h3>
      <p class="price"></p>
      <p></p>
      <p></p>
    `;
    body.querySelector("h3").textContent = good.name;
    body.querySelector(".price").textContent = `NT$ ${Number(good.price).toLocaleString()}`;
    body.children[2].textContent = `地點：${good.location}`;
    body.children[3].textContent = `庫存：${good.quantity}`;

    if (allowFavoriteActions) {
      const actions = document.createElement("div");
      actions.className = "good-card-actions";
      const favoriteButton = document.createElement("button");
      favoriteButton.type = "button";
      favoriteButton.className = "favorite-btn";
      favoriteButton.textContent = "收藏";
      favoriteButton.addEventListener("click", () => addFavorite(good.id, favoriteButton));
      actions.append(favoriteButton);
      body.append(actions);
    }

    card.append(body);
    container.append(card);
  }
}

async function loadGoods({ reset = true } = {}) {
  if (state.isLoading) return;
  if (!reset && !state.hasNext) return;

  const minPriceRaw = elements.minPrice.value;
  const maxPriceRaw = elements.maxPrice.value;
  if (minPriceRaw !== "" && Number(minPriceRaw) < 0) {
    elements.minPrice.value = "0";
  }
  if (maxPriceRaw !== "" && Number(maxPriceRaw) < 0) {
    elements.maxPrice.value = "0";
  }
  if (minPriceRaw !== "" && maxPriceRaw !== "" && Number(minPriceRaw) > Number(maxPriceRaw)) {
    showToast("最低價格不可大於最高價格", true);
    return;
  }

  if (reset) {
    state.page = 1;
    state.loadedCount = 0;
    state.hasNext = false;
  } else {
    state.page += 1;
  }

  const params = new URLSearchParams({
    page: String(state.page),
    page_size: String(state.pageSize),
  });

  const search = document.querySelector("#search").value.trim();
  const location = document.querySelector("#location").value.trim();
  const sort = elements.sortInput.value;

  if (search) params.set("q", search);
  if (location) params.set("location", location);
  if (elements.minPrice.value !== "") params.set("min_price", elements.minPrice.value);
  if (elements.maxPrice.value !== "") params.set("max_price", elements.maxPrice.value);
  if (state.tag) params.set("tag", state.tag);
  params.set("sort_by", sort);

  state.isLoading = true;
  const searchBtn = document.querySelector("#load-goods");
  if (reset) {
    searchBtn.classList.add("is-loading");
    setLoadingBar(true);
    renderSkeletons(elements.goodsGrid, 6);
    updateScrollSentinel("idle");
  } else {
    updateScrollSentinel("loading");
  }

  try {
    const payload = await apiRequest(`/goods?${params}`);
    const items = payload.items || [];
    state.hasNext = Boolean(payload.has_next);
    state.loadedCount += items.length;
    renderGoods(elements.goodsGrid, items, true, !reset);
    updateScrollSentinel(state.hasNext ? "idle" : "end");
  } catch (error) {
    if (reset) {
      elements.goodsGrid.replaceChildren();
    } else {
      state.page = Math.max(1, state.page - 1);
    }
    updateScrollSentinel("idle");
    showToast(error.message, true);
  } finally {
    state.isLoading = false;
    searchBtn.classList.remove("is-loading");
    setLoadingBar(false);
  }
}

async function addFavorite(goodId, button) {
  if (!getToken()) {
    showToast("請先點擊右上角登入後再收藏商品", true);
    switchTab("account");
    return;
  }

  button.classList.add("is-loading");
  try {
    await apiRequest(`/favorites/${goodId}`, { method: "POST" });
    button.classList.add("is-favorited");
    button.textContent = "已收藏 ✓";
    showToast("已加入收藏");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.classList.remove("is-loading");
  }
}

async function loadFavorites() {
  if (!getToken()) {
    elements.favoritesGrid.innerHTML = '<p class="empty-state">請先登入後查看收藏紀錄</p>';
    return;
  }

  setLoadingBar(true);
  renderSkeletons(elements.favoritesGrid, 3);
  try {
    const payload = await apiRequest("/favorites?page=1&page_size=50");
    renderGoods(elements.favoritesGrid, payload.items, false);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setLoadingBar(false);
  }
}

async function loadTransactions() {
  if (!getToken()) {
    elements.transactionsList.innerHTML = '<p class="empty-state">請先登入後查看交易管理</p>';
    return;
  }

  setLoadingBar(true);
  try {
    const payload = await apiRequest("/transactions");
    const items = payload.items || payload || [];
    elements.transactionsList.replaceChildren();
    if (!items.length) {
      elements.transactionsList.innerHTML = '<p class="empty-state">目前尚無交易紀錄</p>';
      return;
    }
    for (const tx of items) {
      const card = document.createElement("article");
      card.className = "transaction-card";
      card.innerHTML = `
        <div>
          <div class="tx-header">
            <h3 class="tx-title"></h3>
            <span class="tx-status"></span>
          </div>
          <div class="tx-meta">
            <span class="tx-amount"></span>
            <span class="tx-qty"></span>
          </div>
        </div>
      `;
      card.querySelector(".tx-title").textContent = `商品 #${tx.good_id}`;
      const statusBadge = card.querySelector(".tx-status");
      statusBadge.classList.add(tx.status || "pending");
      statusBadge.textContent = tx.status === "completed" ? "已完成" : tx.status === "cancelled" ? "已取消" : "待處理";
      card.querySelector(".tx-amount").textContent = `單價 NT$ ${Number(tx.price).toLocaleString()}`;
      card.querySelector(".tx-qty").textContent = `數量：${tx.quantity || 1}`;
      elements.transactionsList.append(card);
    }
  } catch (error) {
    showToast(error.message, true);
  } finally {
    setLoadingBar(false);
  }
}

/* --- 事件綁定 --- */
document.querySelector("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  state.page = 1;
  loadGoods();
});

document.querySelectorAll(".tag-filter-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tag-filter-btn").forEach((item) => item.classList.remove("active"));
    btn.classList.add("active");
    state.tag = btn.dataset.tag || "";
    state.page = 1;
    loadGoods();
  });
});

/* --- 無限捲動偵測：捲動接近底部自動載入下一批商品 --- */
if (elements.scrollSentinel && "IntersectionObserver" in window) {
  const infiniteObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[0];
      if (entry && entry.isIntersecting && state.activeTab === "goods" && state.hasNext && !state.isLoading) {
        loadGoods({ reset: false });
      }
    },
    { rootMargin: "220px 0px" }
  );
  infiniteObserver.observe(elements.scrollSentinel);
}

document.querySelector("#load-favorites").addEventListener("click", loadFavorites);
document.querySelector("#load-transactions").addEventListener("click", loadTransactions);

document.querySelector("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitBtn = event.currentTarget.querySelector('button[type="submit"]');
  const data = Object.fromEntries(new FormData(event.currentTarget));
  submitBtn.classList.add("is-loading");
  try {
    await apiRequest("/users/register", {
      method: "POST",
      body: JSON.stringify(data),
    });
    document.querySelector("#login-form").elements.namedItem("identifier").value = data.username;
    document.querySelector("#login-form").elements.namedItem("password").value = data.password;
    showToast("註冊成功，現在可以登入");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    submitBtn.classList.remove("is-loading");
  }
});

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitBtn = event.currentTarget.querySelector('button[type="submit"]');
  const data = Object.fromEntries(new FormData(event.currentTarget));
  submitBtn.classList.add("is-loading");
  try {
    const payload = await apiRequest("/auth/login", {
      method: "POST",
      body: JSON.stringify(data),
    });
    setSession(payload.access_token, payload.user_id, data.identifier);
    showToast("登入成功");
    switchTab("goods");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    submitBtn.classList.remove("is-loading");
  }
});

function handleLogout() {
  setSession(null, null, "");
  closeAccountPopover();
  showToast("已登出");
}

document.querySelector("#logout").addEventListener("click", handleLogout);
document.querySelector("#menu-logout").addEventListener("click", handleLogout);

document.querySelector("#publish-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!getToken()) {
    showToast("請先登入後再刊登商品", true);
    switchTab("account");
    return;
  }

  const form = event.currentTarget;
  const submitBtn = form.querySelector('button[type="submit"]');
  const data = Object.fromEntries(new FormData(form));
  data.price = Number(data.price);
  data.quantity = Number(data.quantity);
  if (data.price <= 0 || data.quantity < 1) {
    showToast("價格與數量必須大於 0", true);
    return;
  }
  if (!data.description) delete data.description;

  submitBtn.classList.add("is-loading");
  try {
    const payload = await apiRequest("/goods", {
      method: "POST",
      body: JSON.stringify(data),
    });
    form.reset();
    state.page = 1;
    switchTab("goods");
    await loadGoods();
    showToast(`商品刊登成功（編號：${payload.id}）`);
  } catch (error) {
    showToast(error.message, true);
  } finally {
    submitBtn.classList.remove("is-loading");
  }
});

updateSessionState();
loadGoods();
