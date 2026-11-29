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
      setCheckoutError("瀏覽器未允許儲存 API 設定。");
    }
  },
};

const requestedGoodId = Number(
  new URLSearchParams(location.search).get("good_id"),
);
let currentUser = null;
let currentGood = null;
let orderPage = 1;
let orderHasNext = false;
let orderItems = [];
let purchaseSubmitted = false;

function getAccessToken() {
  try {
    return sessionStorage.getItem("marketplace_access_token");
  } catch {
    return null;
  }
}

function getLoginUrl() {
  const loginUrl = new URL("login.html", location.href);
  loginUrl.searchParams.set(
    "next",
    `${location.pathname}${location.search}${location.hash}`,
  );
  return loginUrl.href;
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

function setCheckoutError(message) {
  $("checkoutError").textContent = message;
  $("checkoutError").hidden = false;
}

function setOrdersError(message) {
  $("ordersError").textContent = message;
  $("ordersError").hidden = false;
}

function formatApiError(payload, status) {
  if (payload && typeof payload.detail === "string") {
    return payload.detail;
  }
  if (payload && Array.isArray(payload.detail)) {
    return payload.detail.map((item) => item.msg).join("；");
  }
  return `購買操作失敗（HTTP ${status}）。`;
}

async function apiRequest(path, options = {}) {
  const token = getAccessToken();
  if (!token) {
    location.replace(getLoginUrl());
    return null;
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    ...options.headers,
  };
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch(`${getApiUrl()}${path}`, {
    ...options,
    headers,
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error("伺服器回應格式錯誤，請稍後再試。");
  }

  if (response.status === 401) {
    try {
      sessionStorage.removeItem("marketplace_access_token");
    } catch {
      setCheckoutError("登入已失效，且瀏覽器未允許清除登入憑證。");
    }
    location.replace(getLoginUrl());
    return null;
  }
  if (!response.ok) {
    throw new Error(formatApiError(payload, response.status));
  }
  return payload;
}

function formatPrice(value) {
  return Number(value).toLocaleString("zh-TW", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function renderGood(good) {
  const article = $("purchaseGood");
  article.replaceChildren();

  const details = document.createElement("div");
  details.className = "purchase-good-details";
  const title = document.createElement("h2");
  title.textContent = good.name;
  const price = document.createElement("p");
  price.className = "price";
  price.textContent = `NT$ ${formatPrice(good.price)}`;
  const location = document.createElement("p");
  location.className = "meta";
  location.textContent = `📍 ${good.location}`;
  const stock = document.createElement("p");
  stock.className = "meta";
  stock.textContent = `庫存：${good.quantity}`;
  details.append(title, price, location, stock);
  if (good.description) {
    const description = document.createElement("p");
    description.className = "favorite-description";
    description.textContent = good.description;
    details.append(description);
  }
  const imageUrl = good.image_urls?.[0];
  if (imageUrl) {
    const image = document.createElement("img");
    image.className = "purchase-good-image";
    image.src = imageUrl;
    image.alt = good.name;
    image.onerror = () => {
      image.hidden = true;
    };
    article.append(image);
  }
  article.append(details);
  article.hidden = false;
}

function updatePurchaseTotal() {
  if (!currentGood) return;
  const quantity = Number($("purchaseQuantity").value);
  $("purchaseTotal").textContent =
    Number.isInteger(quantity) && quantity > 0
      ? `小計：NT$ ${formatPrice(Number(currentGood.price) * quantity)}`
      : "請輸入有效的購買數量。";
}

async function loadGood() {
  if (!Number.isInteger(requestedGoodId) || requestedGoodId < 1) {
    $("checkoutStatus").textContent = "從搜尋結果選擇商品即可開始購買。";
    $("purchaseForm").hidden = true;
    return;
  }

  $("checkoutStatus").textContent = "讀取商品中…";
  $("checkoutError").hidden = true;
  try {
    const good = await apiRequest(`/goods/${requestedGoodId}`);
    if (!good) return;
    currentGood = good;
    renderGood(good);
    if (good.seller_id === currentUser.id) {
      $("checkoutStatus").textContent = "這是你刊登的商品，不能購買自己的商品。";
      $("purchaseForm").hidden = true;
      return;
    }
    if (good.status !== "available" || good.quantity < 1) {
      $("checkoutStatus").textContent = "此商品目前無法購買。";
      $("purchaseForm").hidden = true;
      return;
    }
    $("purchaseQuantity").max = String(good.quantity);
    $("purchaseQuantity").value = "1";
    $("checkoutStatus").textContent = "";
    $("purchaseForm").hidden = false;
    updatePurchaseTotal();
  } catch (error) {
    $("checkoutStatus").textContent = "";
    setCheckoutError(
      error instanceof Error ? error.message : "無法載入商品資料。",
    );
    $("purchaseForm").hidden = true;
  }
}

function renderOrders(items) {
  const list = $("purchaseOrders");
  list.replaceChildren();
  const purchases = items.filter(
    (transaction) => transaction.buyer_id === currentUser.id,
  );
  for (const transaction of purchases) {
    const article = document.createElement("article");
    article.className = "purchase-order";

    const heading = document.createElement("div");
    heading.className = "purchase-order-heading";
    const title = document.createElement("strong");
    title.textContent = `訂單 #${transaction.id} · 商品 #${transaction.goods_id}`;
    const status = document.createElement("span");
    status.className = `purchase-order-status ${transaction.status}`;
    status.textContent =
      {
        pending: "待處理",
        completed: "已完成",
        cancelled: "已取消",
      }[transaction.status] || transaction.status;
    heading.append(title, status);

    const summary = document.createElement("p");
    summary.className = "meta";
    const unitPrice = Number(transaction.price);
    summary.textContent =
      `數量 ${transaction.quantity} · 單價 NT$ ${formatPrice(unitPrice)} · ` +
      `小計 NT$ ${formatPrice(unitPrice * transaction.quantity)}`;
    const date = document.createElement("time");
    date.className = "meta";
    date.dateTime = transaction.transaction_time;
    const timestamp = new Date(transaction.transaction_time);
    date.textContent = Number.isNaN(timestamp.getTime())
      ? ""
      : timestamp.toLocaleString("zh-TW");
    article.append(heading, summary, date);

    if (transaction.status === "pending") {
      const cancelButton = document.createElement("button");
      cancelButton.className = "favorite-remove";
      cancelButton.type = "button";
      cancelButton.textContent = "取消訂單";
      cancelButton.addEventListener("click", () =>
        cancelPurchase(transaction.id, cancelButton),
      );
      article.append(cancelButton);
    }
    list.append(article);
  }
  $("ordersEmpty").hidden = purchases.length > 0 || orderHasNext;
  $("loadMoreOrders").hidden = !orderHasNext;
  $("ordersStatus").textContent = `第 ${orderPage} 頁`;
}

async function loadOrders(append = false) {
  const nextPage = append ? orderPage + 1 : 1;
  $("ordersError").hidden = true;
  try {
    const data = await apiRequest(
      `/transactions?page=${nextPage}&page_size=${PAGE_SIZE}`,
    );
    if (!data) return;
    if (!Array.isArray(data.items) || typeof data.has_next !== "boolean") {
      throw new Error("購買紀錄格式不正確。");
    }
    orderPage = data.page;
    orderHasNext = data.has_next;
    orderItems = append ? [...orderItems, ...data.items] : data.items;
    renderOrders(orderItems);
  } catch (error) {
    $("ordersStatus").textContent = "";
    setOrdersError(
      error instanceof Error ? error.message : "無法載入購買紀錄。",
    );
  }
}

async function submitPurchase(event) {
  event.preventDefault();
  if (!currentGood || purchaseSubmitted) return;
  if (!$("purchaseForm").reportValidity()) return;

  const quantity = Number($("purchaseQuantity").value);
  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > currentGood.quantity
  ) {
    setCheckoutError("購買數量超出目前庫存，請重新確認。");
    return;
  }

  $("checkoutError").hidden = true;
  $("purchaseButton").disabled = true;
  $("purchaseButton").textContent = "下單中…";
  try {
    const result = await apiRequest("/transactions", {
      method: "POST",
      body: JSON.stringify({ good_id: currentGood.id, quantity }),
    });
    if (!result) return;
    if (!Number.isInteger(result.id) || result.id < 1) {
      throw new Error("伺服器未回傳有效的訂單編號。");
    }
    purchaseSubmitted = true;
    $("purchaseForm").hidden = true;
    $("purchaseSuccess").textContent =
      `訂單 #${result.id} 已建立，目前為待處理狀態。請聯絡賣家安排交易；此頁未收取款項。`;
    $("purchaseSuccess").hidden = false;
    await loadOrders();
  } catch (error) {
    setCheckoutError(
      error instanceof Error ? error.message : "建立訂單失敗，請稍後再試。",
    );
    $("purchaseButton").disabled = false;
    $("purchaseButton").textContent = "確認下單";
  }
}

async function cancelPurchase(transactionId, button) {
  button.disabled = true;
  button.textContent = "取消中…";
  $("ordersError").hidden = true;
  try {
    await apiRequest(`/transactions/${transactionId}/cancel`, {
      method: "POST",
    });
    await loadOrders();
  } catch (error) {
    setOrdersError(
      error instanceof Error ? error.message : "取消訂單失敗，請稍後再試。",
    );
    button.disabled = false;
    button.textContent = "取消訂單";
  }
}

async function initialize() {
  const token = getAccessToken();
  if (!token) {
    location.replace(getLoginUrl());
    return;
  }

  try {
    const profile = await apiRequest("/users/me");
    if (!profile || !Number.isInteger(profile.id)) {
      throw new Error("使用者資料格式不正確。");
    }
    currentUser = profile;
    await Promise.all([loadGood(), loadOrders()]);
  } catch (error) {
    $("checkoutStatus").textContent = "";
    setCheckoutError(
      error instanceof Error ? error.message : "無法載入購買頁面。",
    );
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
  currentGood = null;
  orderPage = 1;
  orderHasNext = false;
  orderItems = [];
  purchaseSubmitted = false;
  $("purchaseSuccess").hidden = true;
  $("purchaseOrders").replaceChildren();
  initialize();
});
$("purchaseQuantity").addEventListener("input", updatePurchaseTotal);
$("purchaseForm").addEventListener("submit", submitPurchase);
$("loadMoreOrders").addEventListener("click", () => loadOrders(true));
$("logoutButton").addEventListener("click", () => {
  try {
    sessionStorage.removeItem("marketplace_access_token");
  } catch {
    setCheckoutError("瀏覽器未允許清除登入憑證，無法登出。");
    return;
  }
  location.replace("index.html");
});

initialize();
