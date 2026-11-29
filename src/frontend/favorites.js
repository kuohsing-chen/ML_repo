const DEFAULT_API_URL =
  "https://marketplace-api-production-153a0a25.up.railway.app";
const PAGE_SIZE = 20;
const $ = (id) => document.getElementById(id);
const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      toast("瀏覽器未允許儲存 API 設定。");
    }
  },
};

const requestedPage = Number.parseInt(
  new URLSearchParams(location.search).get("page") || "1",
  10,
);
let page = Number.isInteger(requestedPage) && requestedPage > 0
  ? requestedPage
  : 1;

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 2600);
}

function getApiUrl() {
  const value = $("apiUrl").value.trim();
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error();
    }
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    throw new Error("請輸入有效的 FastAPI 服務網址。");
  }
}

function getAccessToken() {
  try {
    return sessionStorage.getItem("marketplace_access_token");
  } catch {
    return null;
  }
}

function getLoginUrl() {
  const returnUrl = new URL(location.href);
  const loginUrl = new URL("login.html", location.href);
  loginUrl.searchParams.set(
    "next",
    `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`,
  );
  return loginUrl.href;
}

function setError(message) {
  $("favoritesError").textContent = message;
  $("favoritesError").hidden = false;
}

function apiError(payload, status) {
  if (payload && typeof payload.detail === "string") {
    return payload.detail;
  }
  if (payload && Array.isArray(payload.detail)) {
    return payload.detail.map((item) => item.msg).join("；");
  }
  return `收藏操作失敗（HTTP ${status}）。`;
}

function updatePageUrl() {
  const url = new URL(location.href);
  if (page === 1) url.searchParams.delete("page");
  else url.searchParams.set("page", String(page));
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function favoriteCard(good) {
  const article = document.createElement("article");
  article.className = "card";

  const cover = document.createElement("div");
  cover.className = "cover";
  if (good.image_urls?.[0]) {
    const image = document.createElement("img");
    image.src = good.image_urls[0];
    image.alt = good.name;
    image.loading = "lazy";
    cover.append(image);
  } else {
    cover.textContent = "📦";
  }
  if (good.status === "available") {
    const detailUrl = new URL("good.html", location.href);
    detailUrl.searchParams.set("good_id", String(good.id));
    detailUrl.searchParams.set(
      "return_to",
      `${location.pathname}${location.search}${location.hash}`,
    );
    const imageLink = document.createElement("a");
    imageLink.className = "good-card-image-link";
    imageLink.href = detailUrl.href;
    imageLink.setAttribute("aria-label", `查看商品詳情：${good.name}`);
    imageLink.append(cover);
    article.append(imageLink);
  } else {
    article.append(cover);
  }

  const body = document.createElement("div");
  body.className = "body";
  const title = document.createElement("h2");
  title.className = "name";
  if (good.status === "available") {
    const detailUrl = new URL("good.html", location.href);
    detailUrl.searchParams.set("good_id", String(good.id));
    detailUrl.searchParams.set(
      "return_to",
      `${location.pathname}${location.search}${location.hash}`,
    );
    const titleLink = document.createElement("a");
    titleLink.className = "good-card-name-link";
    titleLink.href = detailUrl.href;
    titleLink.textContent = good.name;
    title.append(titleLink);
  } else {
    title.textContent = good.name;
  }
  body.append(title);

  const price = Number(good.price);
  const priceNode = document.createElement("div");
  priceNode.className = price === 0 ? "price free" : "price";
  priceNode.textContent =
    price === 0 ? "免費" : `NT$ ${price.toLocaleString("zh-TW")}`;
  body.append(priceNode);

  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent =
    `📍 ${good.location}${good.quantity > 1 ? ` · 剩 ${good.quantity} 件` : ""}`;
  body.append(meta);

  if (good.description) {
    const description = document.createElement("p");
    description.className = "favorite-description";
    description.textContent = good.description;
    body.append(description);
  }

  const statusLabels = {
    available: "上架中",
    sold: "已售出",
    removed: "已下架",
  };
  const status = document.createElement("span");
  status.className = "favorite-status";
  status.textContent = statusLabels[good.status] || "狀態未知";
  body.append(status);

  if (good.status === "available") {
    if (good.quantity > 0) {
      const purchaseUrl = new URL("purchase.html", location.href);
      purchaseUrl.searchParams.set("good_id", String(good.id));
      const purchaseLink = document.createElement("a");
      purchaseLink.className = "purchase-button";
      purchaseLink.href = purchaseUrl.href;
      purchaseLink.textContent = "立即購買";
      body.append(purchaseLink);
    }

    const conversationUrl = new URL("messages.html", location.href);
    conversationUrl.searchParams.set("good_id", String(good.id));
    conversationUrl.searchParams.set("good_name", good.name);
    conversationUrl.searchParams.set("seller_id", String(good.seller_id));
    const contactLink = document.createElement("a");
    contactLink.className = "contact-button";
    contactLink.href = conversationUrl.href;
    contactLink.textContent = "聯絡賣家";
    body.append(contactLink);
  }

  const removeButton = document.createElement("button");
  removeButton.className = "favorite-remove";
  removeButton.type = "button";
  removeButton.textContent = "取消收藏";
  removeButton.setAttribute("aria-label", `取消收藏：${good.name}`);
  removeButton.addEventListener("click", () =>
    removeFavorite(good.id, removeButton),
  );
  body.append(removeButton);

  article.append(cover, body);
  return article;
}

async function loadFavorites() {
  const token = getAccessToken();
  if (!token) {
    location.replace(getLoginUrl());
    return;
  }

  $("favoritesError").hidden = true;
  $("favoritesEmpty").hidden = true;
  $("favoriteList").replaceChildren();
  $("favoritesStatus").textContent = "讀取收藏中…";
  try {
    const response = await fetch(
      `${getApiUrl()}/favorites?page=${page}&page_size=${PAGE_SIZE}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("伺服器回應格式錯誤，請稍後再試。");
    }
    if (response.status === 401) {
      try {
        sessionStorage.removeItem("marketplace_access_token");
      } catch {
        throw new Error("登入已失效，且瀏覽器未允許清除登入憑證。");
      }
      location.replace(getLoginUrl());
      return;
    }
    if (!response.ok) {
      throw new Error(apiError(data, response.status));
    }
    if (!data || !Array.isArray(data.items) || typeof data.has_next !== "boolean") {
      throw new Error("收藏清單資料格式不正確。");
    }
    if (data.items.length === 0 && page > 1) {
      page -= 1;
      updatePageUrl();
      await loadFavorites();
      return;
    }

    $("favoritesStatus").textContent = `第 ${page} 頁`;
    $("favoriteList").replaceChildren(...data.items.map(favoriteCard));
    $("favoritesEmpty").hidden = data.items.length > 0;
    $("favoritePagination").hidden = page === 1 && !data.has_next;
    $("previousPage").disabled = page <= 1;
    $("nextPage").disabled = !data.has_next;
    $("pageIndicator").textContent = `第 ${page} 頁`;
  } catch (error) {
    $("favoritesStatus").textContent = "";
    $("favoriteList").replaceChildren();
    setError(error instanceof Error ? error.message : "無法載入收藏清單。");
  }
}

async function removeFavorite(goodId, button) {
  const token = getAccessToken();
  if (!token) {
    location.replace(getLoginUrl());
    return;
  }

  button.disabled = true;
  button.textContent = "移除中…";
  try {
    const response = await fetch(`${getApiUrl()}/favorites/${goodId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("伺服器回應格式錯誤，請稍後再試。");
    }
    if (response.status === 401) {
      try {
        sessionStorage.removeItem("marketplace_access_token");
      } catch {
        throw new Error("登入已失效，且瀏覽器未允許清除登入憑證。");
      }
      location.replace(getLoginUrl());
      return;
    }
    if (!response.ok) {
      throw new Error(apiError(result, response.status));
    }
    toast("已從收藏移除。");
    await loadFavorites();
  } catch (error) {
    button.disabled = false;
    button.textContent = "取消收藏";
    setError(error instanceof Error ? error.message : "取消收藏失敗。");
  }
}

$("apiUrl").value =
  new URLSearchParams(location.search).get("api_url") ||
  store.get("marketplace_api_url") ||
  DEFAULT_API_URL;
if (new URLSearchParams(location.search).has("api_url")) {
  store.set("marketplace_api_url", $("apiUrl").value);
}
$("apiUrl").addEventListener("change", () => {
  store.set("marketplace_api_url", $("apiUrl").value.trim());
  loadFavorites();
});
$("previousPage").addEventListener("click", () => {
  if (page > 1) {
    page -= 1;
    updatePageUrl();
    loadFavorites();
  }
});
$("nextPage").addEventListener("click", () => {
  page += 1;
  updatePageUrl();
  loadFavorites();
});
$("logoutButton").addEventListener("click", () => {
  try {
    sessionStorage.removeItem("marketplace_access_token");
  } catch {
    setError("瀏覽器未允許清除登入憑證，無法登出。");
    return;
  }
  location.replace("index.html");
});

loadFavorites();
