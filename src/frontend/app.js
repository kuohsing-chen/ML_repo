const storage = {
  token: "marketplace_access_token",
  userId: "marketplace_user_id",
  apiUrl: "marketplace_api_url",
};

const state = {
  page: 1,
  pageSize: 20,
  hasNext: false,
};

const elements = {
  apiUrl: document.querySelector("#api-url"),
  goodsGrid: document.querySelector("#goods-grid"),
  favoritesGrid: document.querySelector("#favorites-grid"),
  pageLabel: document.querySelector("#page-label"),
  prevPage: document.querySelector("#prev-page"),
  nextPage: document.querySelector("#next-page"),
  toast: document.querySelector("#toast"),
  healthDot: document.querySelector("#health-dot"),
  healthLabel: document.querySelector("#health-label"),
};

function getApiUrl() {
  return elements.apiUrl.value.trim().replace(/\/$/, "");
}

function getToken() {
  return localStorage.getItem(storage.token);
}

function setSession(token, userId) {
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

  updateSessionState();
}

function updateSessionState() {
  const userId = localStorage.getItem(storage.userId);
  document.querySelector("#session-state").textContent =
    getToken() ? `已登入（使用者 ID：${userId || "未知"}）` : "目前未登入";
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
    response = await fetch(`${getApiUrl()}${path}`, {
      ...options,
      headers,
    });
  } catch (error) {
    throw new Error(`無法連線到 API：${error.message}`);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(formatError(payload, response.status));
  }
  return payload;
}

function setHealth(ok, label) {
  elements.healthDot.className = `status-dot ${ok ? "ok" : "error"}`;
  elements.healthLabel.textContent = label;
}

async function checkHealth(checkDatabase = false) {
  try {
    const payload = await apiRequest(checkDatabase ? "/health/db" : "/health");
    setHealth(true, payload.status === "connected" ? "資料庫已連線" : "API 正常");
    showToast(checkDatabase ? "資料庫連線正常" : "後端服務正常");
  } catch (error) {
    setHealth(false, "連線失敗");
    showToast(error.message, true);
  }
}

function renderGoods(container, goods, allowFavoriteActions = true) {
  container.replaceChildren();

  if (!goods.length) {
    const empty = document.createElement("p");
    empty.className = "panel";
    empty.style.padding = "20px";
    empty.textContent = "沒有找到商品";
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
      card.append(image);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className = "placeholder";
      placeholder.textContent = "無圖片";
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
      favoriteButton.textContent = "收藏";
      favoriteButton.addEventListener("click", () => addFavorite(good.id));
      actions.append(favoriteButton);
      body.append(actions);
    }

    card.append(body);
    container.append(card);
  }
}

async function loadGoods() {
  const params = new URLSearchParams({
    page: String(state.page),
    page_size: String(state.pageSize),
  });

  const search = document.querySelector("#search").value.trim();
  const location = document.querySelector("#location").value.trim();
  const minPrice = document.querySelector("#min-price").value;
  const maxPrice = document.querySelector("#max-price").value;
  const sort = document.querySelector("#sort").value;

  if (search) params.set("q", search);
  if (location) params.set("location", location);
  if (minPrice) params.set("min_price", minPrice);
  if (maxPrice) params.set("max_price", maxPrice);
  params.set("sort_by", sort);

  try {
    const payload = await apiRequest(`/goods?${params}`);
    state.hasNext = payload.has_next;
    renderGoods(elements.goodsGrid, payload.items);
    elements.pageLabel.textContent = `第 ${payload.page} 頁`;
    elements.prevPage.disabled = payload.page <= 1;
    elements.nextPage.disabled = !payload.has_next;
  } catch (error) {
    elements.goodsGrid.replaceChildren();
    showToast(error.message, true);
  }
}

async function addFavorite(goodId) {
  if (!getToken()) {
    showToast("請先登入後再收藏商品", true);
    return;
  }

  try {
    await apiRequest(`/favorites/${goodId}`, { method: "POST" });
    showToast("已加入收藏");
  } catch (error) {
    showToast(error.message, true);
  }
}

async function loadFavorites() {
  if (!getToken()) {
    elements.favoritesGrid.replaceChildren();
    showToast("請先登入後查看收藏", true);
    return;
  }

  try {
    const payload = await apiRequest("/favorites?page=1&page_size=50");
    renderGoods(elements.favoritesGrid, payload.items, false);
  } catch (error) {
    showToast(error.message, true);
  }
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((item) => item.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach((item) => item.classList.remove("active"));
    tab.classList.add("active");
    document.querySelector(`#${tab.dataset.tab}`).classList.add("active");
  });
});

document.querySelector("#check-health").addEventListener("click", () => checkHealth(false));
document.querySelector("#check-db").addEventListener("click", () => checkHealth(true));
document.querySelector("#load-goods").addEventListener("click", () => {
  state.page = 1;
  loadGoods();
});
elements.prevPage.addEventListener("click", () => {
  state.page = Math.max(1, state.page - 1);
  loadGoods();
});
elements.nextPage.addEventListener("click", () => {
  if (state.hasNext) {
    state.page += 1;
    loadGoods();
  }
});
document.querySelector("#load-favorites").addEventListener("click", loadFavorites);

const sampleSuffix = String(Date.now()).slice(-9).padStart(9, "0");
const sampleAccount = {
  student_id: sampleSuffix,
  college: "測試學院",
  grade: "U2",
  username: `api_test_${sampleSuffix}`,
  email: `api_test_${sampleSuffix}@example.com`,
  password: `TestPass-${sampleSuffix}`,
};

function fillForm(form, values) {
  for (const [name, value] of Object.entries(values)) {
    form.elements.namedItem(name).value = value;
  }
}

document.querySelector("#fill-register-sample").addEventListener("click", () => {
  fillForm(document.querySelector("#register-form"), sampleAccount);
});

document.querySelector("#fill-publish-sample").addEventListener("click", () => {
  fillForm(document.querySelector("#publish-form"), {
    name: `【API 測試】課本 ${sampleSuffix}`,
    description: "Marketplace API 測試商品，請勿購買。",
    price: "25.50",
    quantity: "2",
    location: "中央大學（測試）",
  });
});

document.querySelector("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  try {
    await apiRequest("/users/register", {
      method: "POST",
      body: JSON.stringify(data),
    });
    document.querySelector("#login-form").elements.namedItem("identifier").value =
      data.username;
    document.querySelector("#login-form").elements.namedItem("password").value =
      data.password;
    showToast("註冊成功，現在可以登入");
  } catch (error) {
    showToast(error.message, true);
  }
});

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  try {
    const payload = await apiRequest("/auth/login", {
      method: "POST",
      body: JSON.stringify(data),
    });
    setSession(payload.access_token, payload.user_id);
    showToast("登入成功");
  } catch (error) {
    showToast(error.message, true);
  }
});

document.querySelector("#logout").addEventListener("click", () => {
  setSession(null, null);
  showToast("已登出");
});

document.querySelector("#publish-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!getToken()) {
    showToast("請先登入後再刊登商品", true);
    return;
  }

  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  data.price = Number(data.price);
  data.quantity = Number(data.quantity);
  if (!data.description) delete data.description;

  try {
    const payload = await apiRequest("/goods", {
      method: "POST",
      body: JSON.stringify(data),
    });
    form.reset();
    state.page = 1;
    await loadGoods();
    showToast(`商品刊登成功（ID：${payload.id}）`);
  } catch (error) {
    showToast(error.message, true);
  }
});

elements.apiUrl.value = localStorage.getItem(storage.apiUrl) || elements.apiUrl.value;
elements.apiUrl.addEventListener("change", () => {
  localStorage.setItem(storage.apiUrl, getApiUrl());
});

updateSessionState();
loadGoods();
